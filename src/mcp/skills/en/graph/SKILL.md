---

name: graph
description: Organize business data into a Signal graph, or maintain an existing one. Use when the user says "build a graph", "map the relationships", "sync the data" or "check the graph".
---

# Build and maintain a graph

Names such as `graph.list` are operations. Look up their input with `signal_find` and run them with `signal_read`, `signal_write` and `signal_delete`.

## Create

1. Look for a suitable graph with `graph.list`. If there is one, read its description, types and relations with `graph.get` and work within them.
2. Start from the questions the user wants answered and define only a few types and relations. Make something a node if people look it up on its own or it connects to several things. Make it a field if it only describes one object.
3. Name relations with a verb that reads from start to end, e.g. Supplier `supplies` Part. Record one direction only, and limit both ends with `from` and `to`.
4. Create it with `graph.create`. In `description`, say what it holds, where the data comes from, and how often and how to update it. Set `staleDays` on types that go out of date.
5. When unsure about the definitions, write about ten nodes and show the user before writing everything.

## Write

- Use the identifier from the business system as `key`. Without one, use a name that does not change, never a row number.
- Put the file name or URL in `source`. Write only what the data says. Do not record guesses as facts.
- `graph.apply` takes up to 500 nodes and 1,000 links, nodes first, and can be repeated after an interruption. Split larger data into batches and write all nodes before the links.
- `unchanged` in the response means only the confirmation time was updated.

## Sync

1. Note the start time, then write all current data with the same `source`.
2. Read `graph.nodes` with that `source` and the start time as `confirmedBefore`. These nodes no longer exist in the source.
3. Remove them with `graph_node.delete` only if the number is plausible. If many are missing at once, stop and ask the user, because the export may be incomplete.

## Check

`graph.problems` lists what needs attention:

| Kind            | What to do                                                                                     |
| --------------- | ---------------------------------------------------------------------------------------------- |
| `stale`         | Check the source and write it again with `graph.apply`. Leave it if you cannot check           |
| `missing_field` | Fill it in, or leave it if the value cannot be found                                           |
| `unknown_field` | Fix typos. Add fields that are really needed to the type with `graph.define`                   |
| `duplicate`     | Merge with `graph_node.merge` only when they are the same thing. Equal names can be two things |
| `isolated`      | Add links, or delete it if it has no use                                                       |
| `wrong_ends`    | Fix the link, or allow more types at its ends                                                  |

For regular maintenance, create a recurring issue with `recurrence.create` and put the graph name and data source in its description.

## Refer to nodes

Write `[name](/node/<ID>)` in issues, comments and documents, with the ID from `graph.node` or `graph.nodes`. `nodes` in a claim response are the nodes the issue refers to. Use `graph.query` to see what surrounds them.

To refer to a view, write `[name](/graph/<graph ID>?q=<Cypher>)` with the query URL-encoded, including `%28` and `%29` for parentheses. When you find such a link in a text, decode `q` and pass it to `graph.query` to get what people see.

## Query

`graph.query` runs one read-only Cypher statement. Types are labels and relations are relationship types. Put names with spaces or symbols in backticks.

- Surroundings: `MATCH p = (n {key: $key})-[*1..2]-() RETURN p` with `parameters` `{"key": "S1"}`
- Affected products: `MATCH (s:Supplier {key: 'S1'})-[*1..4]->(p:Product) RETURN DISTINCT p`
- Counts: `MATCH (s:Supplier)-[:supplies]->(p) RETURN s.name, count(p) AS n ORDER BY n DESC`

If `warnings` is not empty, a type, relation or field name is probably misspelled, so check it with `graph.get`. If `truncated` is true, narrow the query.
