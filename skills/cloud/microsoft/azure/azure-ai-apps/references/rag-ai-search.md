# Retrieval-augmented generation with Azure AI Search

Azure AI Search is the retrieval engine behind Foundry IQ, the managed knowledge layer in
Microsoft Foundry. You can use it directly (classic RAG) or through agentic retrieval
(knowledge sources and knowledge bases).

## Choose the retrieval approach

| Approach | How it works | Choose when |
|---|---|---|
| Agentic retrieval | An LLM plans the query, splits complex questions into subqueries run in parallel across knowledge sources, and returns structured results for agents | New implementations, agents and chatbots, conversational or multi-part questions, highest relevance needed |
| Classic RAG | Your app sends one hybrid query, optionally with semantic ranker, and passes results to the model | Simple requirements, existing orchestration code, fine-grained control of the pipeline, lowest latency |

Microsoft's RAG overview recommends agentic retrieval for new implementations. Planning and answer
synthesis are generally available in the 2026-10-01 REST API; some capabilities remain in preview.
Confirm feature status before depending on it.

## Index design

- **Chunking.** Split documents into passages that fit the embedding model and keep meaning intact (headings with their paragraphs, table rows with headers). Keep a parent document ID on each chunk.
- **Fields:**
  - Searchable text field(s) for the chunk content and title.
  - Vector field(s) with the embedding dimensions of your embedding model.
  - Filterable and facetable metadata (source, date, product, language).
  - Security fields (for example allowed group IDs) that are filterable but not retrievable.
  - Human-readable fields to `select` for the prompt (title, content, URL); do not send vectors to the model.
- **Integrated vectorization** can chunk and embed during indexing and vectorize text queries at query time using a vectorizer connected to an embedding deployment. It removes custom embedding code from the app.
- **Semantic configuration:** set a title field, keyword fields and content fields. The ranker uses a limited token budget for title and keywords (128 tokens each) and the rest for content, so put the most informative text first.

## Query strategy

- **Hybrid search** sends `search` (full text) and `vectorQueries` in one request. Both run in parallel and results are merged with Reciprocal Rank Fusion (RRF). Hybrid handles exact terms (product codes, names) and meaning together.
- **Semantic ranker** reranks the top 50 results of the initial query with Microsoft language models, and can return extractive captions and answers. Set `k` to 50 on vector queries in hybrid requests so the ranker gets a full candidate set.
- Semantic ranker is billed when `queryType` is `semantic` and the search string is not empty; a free monthly allowance and a standard plan exist (check current pricing).
- **Filters** apply security trimming and scoping. Apply them on every query; never rely on the prompt to hide documents.

## Python example (classic RAG, keyless)

```python
import os
from azure.identity import DefaultAzureCredential, get_bearer_token_provider
from azure.search.documents import SearchClient
from azure.search.documents.models import VectorizedQuery
from openai import OpenAI

credential = DefaultAzureCredential()
search = SearchClient(
    endpoint=os.environ["SEARCH_ENDPOINT"],      # https://<service>.search.windows.net
    index_name="kb-chunks",
    credential=credential,                       # Search Index Data Reader on the index or service
)
llm = OpenAI(
    base_url=f"{os.environ['FOUNDRY_ENDPOINT']}/openai/v1/",  # https://<resource>.openai.azure.com
    api_key=get_bearer_token_provider(credential, "https://ai.azure.com/.default"),
)

def answer(question: str, user_groups: list[str]) -> str:
    embedding = llm.embeddings.create(model="embeddings", input=question).data[0].embedding
    group_filter = " or ".join(f"allowed_groups/any(g: g eq '{g}')" for g in user_groups)

    results = search.search(
        search_text=question,
        vector_queries=[VectorizedQuery(vector=embedding, k_nearest_neighbors=50, fields="content_vector")],
        filter=group_filter,
        query_type="semantic",
        semantic_configuration_name="default",
        select=["title", "content", "url"],
        top=5,
    )
    sources = [f"[{i}] {r['title']} ({r['url']})\n{r['content']}" for i, r in enumerate(results, start=1)]

    response = llm.responses.create(
        model="chat",
        instructions=(
            "Answer only from the numbered sources. Cite sources as [n]. "
            "If the sources do not contain the answer, say you don't know."
        ),
        input=f"Question: {question}\n\nSources:\n" + "\n\n".join(sources),
    )
    return response.output_text
```

Notes on the example:

- `embeddings` and `chat` are deployment names on the Foundry resource.
- The group filter assumes an `allowed_groups` collection field marked filterable; group IDs come from the authenticated user's token, never from user input. Validate or escape values used in filters.
- With integrated vectorization configured, you can send the text instead of an embedding and let the service vectorize it.

## Keyless access and roles

| Role | Use |
|---|---|
| Search Service Contributor | Manage indexes, indexers, skillsets and knowledge bases (also can read admin keys; treat as privileged) |
| Search Index Data Contributor | Load documents and query (indexing pipelines, development) |
| Search Index Data Reader | Query only (production apps) |

- Enable role-based access on the service (API keys only, roles only, or both), then move to roles only and disable API keys when every client uses Microsoft Entra ID.
- Role assignments can take up to about 10 minutes to propagate.
- The search service's managed identity needs access to the embedding deployment (for integrated vectorization) and to data sources (for indexers).

## Quality loop

1. Build a test set of real questions with expected sources.
2. Measure retrieval first (are the right chunks in the top results?) before tuning prompts.
3. Tune chunking, fields in the semantic configuration, filters and vector weights; compare hybrid with and without semantic ranker.
4. Then evaluate generated answers for groundedness and relevance (see [safety-and-evaluation.md](safety-and-evaluation.md)).
5. Re-run after every index schema, embedding model or prompt change.
