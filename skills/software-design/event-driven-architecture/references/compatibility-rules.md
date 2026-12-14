# Schema compatibility rules

How `scripts/schema_compat.py` decides BW (backward) and FW (forward) for each JSON Schema change,
and what each compatibility mode means for rollout.

## Modes (Confluent Schema Registry)

| Mode | Guarantee | Checked against | Upgrade first |
|---|---|---|---|
| BACKWARD (registry default) | Consumers on the new schema read data written with the last schema | Last version | Consumers |
| BACKWARD_TRANSITIVE | Same, for every earlier version | All earlier versions | Consumers |
| FORWARD | Consumers on the last schema read data written with the new schema | Last version | Producers |
| FORWARD_TRANSITIVE | Same, for every earlier version | All earlier versions | Producers |
| FULL | Both | Last version | Either, independently |
| FULL_TRANSITIVE | Both, for every earlier version | All earlier versions | Either, independently |
| NONE | No check | — | Coordinate by hand |

The tool reads BW as "every instance valid under the old schema is valid under the new one" and
FW as the reverse, which is what reading data with a schema means for JSON Schema validation.

## Object changes

Content model: closed when `additionalProperties: false`; open when it is `true` or absent;
partially open when it is a schema. Under the strict policy (the registry default for JSON
Schema), an open object may already carry any undeclared property with any value.

| Change | Strict, open | Strict, closed | Lenient (any model) |
|---|---|---|---|
| Add optional property | FW | BW | BW, FW |
| Remove optional property | BW | FW | BW, FW |
| Add required property | FW | none | FW |
| Remove required property | BW | none | BW |
| Make an existing property required | FW | FW | FW |
| Make an existing property optional | BW | BW | BW |
| Close the model (`true` → `false`) | FW | — | FW |
| Open the model (`false` → `true`) | BW | — | BW |

The first four rows are Confluent's published tables. The rest follow from the definitions. When
the added or removed property's schema is `{}` or `true`, the open-model penalty does not apply.
Adding or removing properties on a partially open object is reported as not analysed under the
strict policy.

## Value changes

| Change | Result | Why |
|---|---|---|
| Type widened (`integer` → `number`, `string` → `["string","null"]`) | BW | The new schema accepts more |
| Type narrowed | FW | The new schema accepts less |
| Type changed otherwise (`number` → `string`) | none | Neither accepts the other's data |
| Enum value added / const relaxed to an enum | BW | |
| Enum value removed | FW | |
| Bound loosened or removed (`maxLength` 32 → 64) | BW | |
| Bound tightened or added (`minimum` added) | FW | |
| `anyOf`/`oneOf` variant added | BW | Confluent: adding a union variant is BW |
| `anyOf`/`oneOf` variant removed | FW | |
| `pattern`, `format`, `multipleOf`, `uniqueItems` added / removed / changed | FW / BW / none | A new constraint can only reject more |

## Not analysed (always reported as NONE when changed)

`$ref` targets and `$defs`/`definitions` (no reference resolution), `allOf`, `not`,
`if`/`then`/`else`, `patternProperties`, `dependentRequired`, `dependentSchemas`,
`propertyNames`, `prefixItems`, tuple-form `items`, `contains`, `unevaluatedProperties`, `$schema`
and any other keyword not listed above. Annotations (`title`, `description`, `$comment`,
`examples`, `default`, `deprecated`, `readOnly`, `writeOnly`, `$id`) are ignored.

## Safe evolution recipes

| Goal | Steps |
|---|---|
| Add a field | Add it optional; consumers that need it handle its absence |
| Rename a field | Add the new field (optional), populate both, migrate consumers, then remove the old one in a later version, each step checked |
| Change a field's type | Add a new field with the new type; never retype in place |
| Remove a field | Make sure no consumer needs it; under FORWARD remove only optional fields |
| Incompatible redesign | New event type or new topic; run old and new side by side until consumers move |
