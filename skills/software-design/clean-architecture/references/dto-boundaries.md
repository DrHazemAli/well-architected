# DTO boundaries: where data structures live and what they may carry

A DTO is a boundary data structure, not a layer. It exists because data crosses from a shape that
is convenient on one side to a shape that is convenient on the other. The Dependency Rule decides
which direction the mapping may go; the boundary decides which DTO you need.

## The placement table

| DTO kind | Typical location | Boundary it crosses | May carry | Must not carry |
|---|---|---|---|---|
| Published command / query / event | `api/` or the module's public entry | Module to module, or module to broker | Primitives, plain objects, stable shared-kernel types | Entities, ORM rows, framework types |
| Use-case request / response | Beside the use case (`place-order/place-order.dto.ts`) or `application/dtos/` | Inbound adapter to use case | Primitives, plain data, no framework | Entities, ORM rows, HTTP request types |
| HTTP request / response | `interface/http/dto/` | Network to process | JSON-serializable values, validation metadata | Entities, ORM rows, domain behaviour |
| Persistence row / ORM model | `infrastructure/persistence/` | Application to database | Columns and ORM mappings | Domain logic, published contracts |
| View model | The view or presenter | Application to UI | Formatted strings and flags | Domain behaviour, persistence types |

## The mapping chain

```text
HTTP JSON
  -> controller maps to wire DTO (validation, status codes)
    -> mapper maps wire DTO to use-case command DTO
      -> handler loads the aggregate, calls domain behaviour
        -> handler maps the aggregate to a use-case response DTO
          -> presenter/controller maps response DTO to wire DTO
            -> HTTP JSON
```

Each arrow is a boundary. Each boundary may need its own shape. If two adjacent shapes are truly
identical, collapse them; do not create a duplicate class just to satisfy a diagram.

## What the sources say

- Clean Architecture: "Typically the data that crosses the boundaries is simple data structures.
  You can use basic structs or simple Data Transfer objects if you like... We don't want to cheat
  and pass Entities or Database rows... when we pass data across a boundary, it is always in the
  form that is most convenient for the inner circle." The outer format must not be imported by an
  inner circle.
- Microsoft, Common web application architectures: application-core services may need
  "non-entity types that have no dependencies on UI or Infrastructure. These can be defined as
  simple Data Transfer Objects (DTOs)." `application/dtos/` is therefore valid.
- Microsoft, Pros and Cons of DTOs: "A DTO is nothing more than a container class that exposes
  properties but no methods." A DTO "is not simply a lightweight copy of every entity"; distinct
  use cases often need distinct DTOs.
- Microsoft, Create DTOs: "A DTO is an object that defines how the data will be sent over the
  network."
- Fowler, Data Transfer Object: "An object that carries data between processes in order to reduce
  the number of method calls... It needs to be serializable to go across the connection. Usually an
  assembler is used on the server side to transfer data between the DTO and any domain objects."

## Rules that follow

1. **A DTO belongs to the boundary it crosses.** A global `dtos/` folder is not wrong, but it
   invites one shape to serve every boundary. Prefer colocating a use-case DTO with its use case.
2. **The Dependency Rule decides the direction.** An HTTP DTO is an outer-circle format, so
   `application` must not import it. The interface maps wire DTO to application DTO.
3. **Do not put entities or ORM rows in a DTO.** If the response needs a subset, map it. If the
   request needs validation, validate the wire DTO.
4. **Do not put framework types in an application DTO.** No `Request`, `Response`, `Session`,
   `EntityManager`, `QueryBuilder` or HTTP status code.
5. **DTOs have no behaviour.** A value object has invariants and behaviour and belongs to the
   domain. A DTO is a carrier; if it grows methods that enforce rules, it is a domain object in the
   wrong place.
6. **Reuse only when the shape and the change reason are the same.** Two use cases that return an
   "order" may need different fields and different changes. Duplicate the DTO and map.
7. **Map at the boundary, not in the domain.** The domain should not know that JSON, gRPC or a
   spreadsheet exists.

## Common mistakes

| Mistake | Symptom | Fix |
|---|---|---|
| Returning the entity from the controller | A persistence or domain field appears in the API by accident | Add a response DTO and a mapper |
| Importing the HTTP request into the handler | The use case needs a web framework to compile | Define a command DTO; map in the controller |
| One `OrderDto` for create, update and read | Optional fields multiply and validation becomes conditional | Split by use case |
| DTO with `save()` or `total()` | Business rules live at the edge | Move behaviour to the entity or value object |
| ORM row used as the API contract | A schema migration breaks clients | Map row to DTO at the edge |
| `application/dtos/` shared by every module | A change for one module breaks another | Move the DTO back to its module or use case |

## A compact example

```python
# interface/http/dto.py
from dataclasses import dataclass

@dataclass(frozen=True)
class PlaceOrderRequest:
    order_id: str
    total_cents: int

# application/place_order.py
@dataclass(frozen=True)
class PlaceOrderCommand:
    order_id: str
    total_cents: int

@dataclass(frozen=True)
class PlaceOrderResult:
    order_id: str
    accepted: bool

# interface/http/controller.py
def post(body: PlaceOrderRequest) -> dict[str, object]:
    result = PlaceOrder(...).execute(PlaceOrderCommand(body.order_id, body.total_cents))
    return {"orderId": result.order_id, "accepted": result.accepted}
```

The request, command and response are three shapes because they cross three boundaries. If the
request and command are identical today, the mapper can be a one-liner; it still marks the boundary
that will change later.

## Sources

- [Clean Architecture, Robert C. Martin](https://blog.cleancoder.com/uncle-bob/2012/08/13/the-clean-architecture.html)
- [Common web application architectures, Microsoft](https://learn.microsoft.com/en-us/dotnet/architecture/modern-web-apps-azure/common-web-application-architectures)
- [Pros and Cons of Data Transfer Objects, Microsoft](https://learn.microsoft.com/en-us/archive/msdn-magazine/2009/august/pros-and-cons-of-data-transfer-objects)
- [Create Data Transfer Objects, Microsoft](https://learn.microsoft.com/en-us/aspnet/web-api/overview/data/using-web-api-with-entity-framework/part-5)
- [Data Transfer Object, Martin Fowler](https://martinfowler.com/eaaCatalog/dataTransferObject.html)
