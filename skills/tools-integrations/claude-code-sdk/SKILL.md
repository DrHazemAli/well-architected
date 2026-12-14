---
name: claude-code-sdk
description: Claude Code SDK integration for building AI-powered applications with OAuth and API Key authentication
domain: tools-integrations
subdomain: ai-agent-integration
version: 1.0.0
tags: [claude, anthropic, sdk, ai-agent, oauth, fastapi, streaming, sse]
triggers:
  keywords:
    primary: [claude-code-sdk, claude sdk, claude agent, anthropic sdk, claude integration]
    secondary: [ai agent, claude api, claude oauth, claude login, max plan]
  context_boost: [python, fastapi, backend, streaming, sse, authentication]
  context_penalty: [frontend only, browser direct]
  priority: high
---

# Claude Code SDK Integration

## Overview

Claude Code SDK (`claude-code-sdk`) is the official Python package from Anthropic for integrating Claude AI Agent capabilities into applications. It supports OAuth authentication (via `claude login`) and API Key authentication, letting developers use a Claude Max/Pro subscription or the API billing plan. This SDK is a key tool for building AI-powered applications, and is especially suited to scenarios that need code generation, file operations, or multi-turn conversations.

## Key Concepts

### Authentication Methods

**Description**: Claude Code SDK supports two authentication methods
**Key Features**:
- **OAuth authentication**: Credentials stored in `~/.claude/` after running `claude login`
- **API Key authentication**: Via the `ANTHROPIC_API_KEY` environment variable

**Use Cases**:
- OAuth: personal development, users with a Max/Pro subscription
- API Key: production environments, services that need usage-based billing

### SDK Core API

**Description**: `query()` function is the main asynchronous interface
**Key Features**:
- Returns messages via an async iterator
- Supports streaming and complete responses
- Configurable tool permissions and execution limits

**Use Cases**: Code generation, file operations, research tasks, read-only analysis

### Tool Types (ToolType)

**Description**: SDK supports several built-in tools
**Key Features**:
- `READ`, `WRITE`, `EDIT` - File operations
- `BASH` - Terminal command execution
- `GLOB`, `GREP` - File search
- `WEB_FETCH` - Web page fetching

## Best Practices

1. **Dual Authentication Check**
   - Supports both OAuth and API Key
   - Prefer OAuth (uses the Max/Pro quota at no extra cost)
   - API Key as the fallback

```python
def check_auth_status() -> dict:
    status = {
        'api_key_set': bool(os.environ.get('ANTHROPIC_API_KEY')),
        'oauth_logged_in': False,
    }

    # Check OAuth login status
    claude_dir = os.path.expanduser('~/.claude')
    if os.path.exists(claude_dir):
        auth_files = ['credentials.json', 'settings.json', '.credentials.json']
        for auth_file in auth_files:
            if os.path.exists(os.path.join(claude_dir, auth_file)):
                status['oauth_logged_in'] = True
                break

    # Only one of the authentication methods is needed
    status['auth_available'] = status['api_key_set'] or status['oauth_logged_in']
    return status
```

2. **Increase the Buffer Size**
   - The default buffer is too small; handling large responses will cause errors
   - Recommended: increase it to 50MB

```python
try:
    from claude_code_sdk._internal.transport import subprocess_cli
    subprocess_cli._MAX_BUFFER_SIZE = 50 * 1024 * 1024  # 50MB
except Exception as e:
    print(f"Failed to patch SDK buffer size: {e}")
```

3. **Use the Singleton Pattern**
   - Avoid repeated initialization
   - Share state and configuration

```python
_claude_service: Optional['ClaudeCodeService'] = None

def get_claude_code() -> 'ClaudeCodeService':
    global _claude_service
    if _claude_service is None:
        _claude_service = ClaudeCodeService()
    return _claude_service
```

4. **Preset Configuration Modes**
   - Restrict tool permissions based on the use case
   - Reduce risk and improve security

```python
@dataclass
class AgentConfig:
    allowed_tools: List[str]
    max_turns: int = 30
    cwd: Optional[str] = None

    @classmethod
    def coding(cls) -> 'AgentConfig':
        """Development mode: full permissions"""
        return cls(
            allowed_tools=['Read', 'Write', 'Edit', 'Bash', 'Glob', 'Grep'],
            max_turns=50
        )

    @classmethod
    def research(cls) -> 'AgentConfig':
        """Research mode: internet access"""
        return cls(
            allowed_tools=['Read', 'Glob', 'Grep', 'WebFetch'],
            max_turns=20
        )

    @classmethod
    def readonly(cls) -> 'AgentConfig':
        """Read-only mode: safest"""
        return cls(
            allowed_tools=['Read', 'Glob', 'Grep'],
            max_turns=10
        )
```

## Common Pitfalls

### Pitfall 1: Calling the SDK Directly from the Frontend

- **Problem**: claude-code-sdk is a Python package and cannot run in the browser
- **Solution**: You must build a backend API service
- **Example**:

```python
# ❌ Wrong: trying to use it in the frontend
# JavaScript cannot use the Python SDK directly

# ✅ Correct: build a FastAPI backend
from fastapi import FastAPI
from claude_code_sdk import query

app = FastAPI()

@app.post("/api/generate")
async def generate(prompt: str):
    result = []
    async for msg in query(prompt=prompt):
        result.append(msg)
    return {"result": result}
```

### Pitfall 2: Forgetting to Handle Async

- **Problem**: The SDK is asynchronous; forgetting await causes errors
- **Solution**: Use async/await or asyncio

```python
# ❌ Wrong
def run_sync():
    for msg in query(prompt="Hello"):  # TypeError
        print(msg)

# ✅ Correct
async def run_async():
    async for msg in query(prompt="Hello"):
        print(msg)
```

### Pitfall 3: Confusing the Claude API with the Claude Code SDK

- **Problem**:
  - Claude API (`anthropic` package) - Direct HTTP API, requires an API Key
  - Claude Code SDK (`claude-code-sdk`) - Agent capabilities, supports OAuth
- **Solution**: Choose the right package for your needs

| Feature | Claude API | Claude Code SDK |
|------|-----------|-----------------|
| Authentication | API Key only | OAuth + API Key |
| Capabilities | Conversation only | Agent (file/terminal operations) |
| Billing | API usage-based billing | Max/Pro subscription usable |
| Package | `anthropic` | `claude-code-sdk` |

## Patterns & Anti-Patterns

### Patterns (Do This)

**Complete service wrapper**:

```python
from dataclasses import dataclass, field
from typing import AsyncIterator, Optional, List, Dict, Any
from claude_code_sdk import query, ClaudeCodeOptions, AssistantMessage, TextBlock

@dataclass
class ClaudeCodeService:
    """Claude Code service wrapper"""

    async def run(self, prompt: str, config: Optional[AgentConfig] = None) -> Dict[str, Any]:
        """Run and collect the complete result"""
        options = ClaudeCodeOptions(
            allowed_tools=config.allowed_tools if config else None,
            max_turns=config.max_turns if config else 30,
            cwd=config.cwd
        )

        result_texts = []
        tool_calls = []

        async for message in query(prompt=prompt, options=options):
            if isinstance(message, AssistantMessage):
                for block in message.content:
                    if isinstance(block, TextBlock):
                        result_texts.append(block.text)

        return {
            'status': 'success',
            'result': '\n'.join(result_texts),
            'tool_calls': tool_calls
        }

    async def stream(self, prompt: str, config: Optional[AgentConfig] = None) -> AsyncIterator[dict]:
        """Run in streaming mode, returning results in real time"""
        options = ClaudeCodeOptions(
            allowed_tools=config.allowed_tools if config else None,
            max_turns=config.max_turns if config else 30
        )

        async for message in query(prompt=prompt, options=options):
            if isinstance(message, AssistantMessage):
                for block in message.content:
                    if isinstance(block, TextBlock):
                        yield {'type': 'text', 'content': block.text}
```

**FastAPI streaming endpoint**:

```python
from fastapi import FastAPI
from fastapi.responses import StreamingResponse
import json

app = FastAPI()

@app.post("/api/agent/stream")
async def agent_stream(prompt: str):
    async def event_generator():
        service = ClaudeCodeService()
        async for msg in service.stream(prompt):
            yield f"data: {json.dumps(msg)}\n\n"
        yield "data: [DONE]\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream"
    )
```

### Anti-Patterns (Avoid This)

```python
# ❌ Don't create a new service on every request
@app.post("/api/generate")
async def bad_generate(prompt: str):
    service = ClaudeCodeService()  # Created anew every time
    return await service.run(prompt)

# ❌ Don't ignore error handling
async def bad_run(prompt: str):
    async for msg in query(prompt=prompt):  # May raise an exception
        print(msg)

# ❌ Don't grant too many permissions
config = AgentConfig(
    allowed_tools=['Read', 'Write', 'Edit', 'Bash', 'WebFetch'],  # Everything enabled
    max_turns=100  # Too many
)
```

## Tools & Resources

| Tool | Purpose | Link |
|------|---------|------|
| claude-code-sdk | Official Python SDK | `pip install claude-code-sdk` |
| Claude Code CLI | Command-line tool | `npm install -g @anthropic-ai/claude-code` |
| FastAPI | Backend framework | [fastapi.tiangolo.com](https://fastapi.tiangolo.com) |

## Decision Guide

Use Claude Code SDK when:
- [x] Need Agent capabilities (file operations, terminal commands)
- [x] Want to use a Max/Pro subscription instead of API billing
- [x] Building AI apps that need multi-turn interaction
- [x] Need real-time streaming responses

Consider alternatives when:
- [ ] Only need simple conversation → use `anthropic` package
- [ ] Frontend-only app → use `anthropic` + `anthropic-dangerous-direct-browser-access`
- [ ] Don't need Agent capabilities → use the standard Claude API

## Examples

### Example 1: Complete Backend Service

**Context**: Build a backend API that can use a Claude Max subscription

**Implementation**:

```python
# backend/main.py
import os
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
import json

from claude_code_sdk import query, ClaudeCodeOptions, AssistantMessage, TextBlock

app = FastAPI()

# CORS settings
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

class GenerateRequest(BaseModel):
    prompt: str
    max_turns: int = 30

def check_auth():
    """Check authentication status"""
    api_key = bool(os.environ.get('ANTHROPIC_API_KEY'))
    oauth = os.path.exists(os.path.expanduser('~/.claude/credentials.json'))
    return api_key or oauth

@app.get("/api/health")
async def health():
    return {
        "status": "ok",
        "auth_available": check_auth()
    }

@app.post("/api/generate")
async def generate(request: GenerateRequest):
    if not check_auth():
        raise HTTPException(401, "Please run claude login or set ANTHROPIC_API_KEY first")

    options = ClaudeCodeOptions(max_turns=request.max_turns)
    results = []

    async for message in query(prompt=request.prompt, options=options):
        if isinstance(message, AssistantMessage):
            for block in message.content:
                if isinstance(block, TextBlock):
                    results.append(block.text)

    return {"result": "\n".join(results)}

@app.post("/api/stream")
async def stream(request: GenerateRequest):
    if not check_auth():
        raise HTTPException(401, "Not authenticated")

    async def event_generator():
        options = ClaudeCodeOptions(max_turns=request.max_turns)
        async for message in query(prompt=request.prompt, options=options):
            if isinstance(message, AssistantMessage):
                for block in message.content:
                    if isinstance(block, TextBlock):
                        yield f"data: {json.dumps({'text': block.text})}\n\n"
        yield "data: [DONE]\n\n"

    return StreamingResponse(event_generator(), media_type="text/event-stream")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
```

**requirements.txt**:
```
fastapi>=0.100.0
uvicorn>=0.23.0
claude-code-sdk>=0.1.0
python-dotenv>=1.0.0
```

**Explanation**: This backend automatically detects OAuth or API Key authentication and supports both regular requests and streaming responses.

### Example 2: Frontend Integration

**Context**: The frontend calls the backend API

**Implementation**:

```javascript
// Regular request
async function generate(prompt) {
    const response = await fetch('http://localhost:8000/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt })
    });
    const data = await response.json();
    return data.result;
}

// Streaming request
async function streamGenerate(prompt, onChunk) {
    const response = await fetch('http://localhost:8000/api/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt })
    });

    const reader = response.body.getReader();
    const decoder = new TextDecoder();

    while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value);
        const lines = chunk.split('\n');

        for (const line of lines) {
            if (line.startsWith('data: ') && line !== 'data: [DONE]') {
                const data = JSON.parse(line.slice(6));
                onChunk(data.text);
            }
        }
    }
}
```

### Example 3: Docker Deployment

**Context**: Containerized deployment that includes the Claude Code CLI

**Implementation**:

```dockerfile
# Dockerfile
FROM python:3.11-slim

# Install Node.js (required by Claude Code CLI)
RUN apt-get update && apt-get install -y curl && \
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash - && \
    apt-get install -y nodejs && \
    rm -rf /var/lib/apt/lists/*

# Install Claude Code CLI
RUN npm install -g @anthropic-ai/claude-code

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
```

```yaml
# docker-compose.yml
version: '3.8'
services:
  backend:
    build: .
    ports:
      - "8000:8000"
    environment:
      - ANTHROPIC_API_KEY=${ANTHROPIC_API_KEY}
    volumes:
      - ~/.claude:/root/.claude:ro  # Mount OAuth credentials
```

## Related Skills

- [[api-design]] - Designing REST API endpoints
- [[backend]] - Python/FastAPI backend development
- [[devops-cicd]] - Docker deployment and CI/CD
- [[security-practices]] - API authentication and security

## References

- [Claude Code SDK GitHub](https://github.com/anthropics/claude-code)
- [Anthropic API Documentation](https://docs.anthropic.com)
- [FastAPI Documentation](https://fastapi.tiangolo.com)
