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
- Put the table name in `source`, e.g. `suppliers.csv`, and use the same one for every sync, without a date or folder. Nodes and links can each have their own, so there is no need to split a call for it. Write only what the data says. Do not record guesses as facts.
- When the data is in files and has more than twenty or thirty rows, do not copy it out. Get a URL with `graph.import`, write a script that converts the files to the input of `graph.apply` as JSON, and upload it with `curl --data-binary @data.json`. Keep the script next to the data for the next sync. Only when you cannot run commands, write batches with `graph.apply`, all nodes first.
- Write `null` for an empty cell. It clears an old value and does nothing when there was none.
- Links can have fields too, such as a price. They need no definition, so explain them in the `description` of the relation.
- `unchanged` in the response means only the confirmation time was updated.

## Sync

1. Read the description of the graph and follow it. When the method changes, update it with `graph.update`, because it is all the next one to sync will see.
2. Write everything the source holds now in one go, with `complete: true`. Writing only the changes lets the rest go stale.
3. `added` has what was created, `changed` the values before and after. `missing` has the nodes and links the source no longer has. Look at the links too: when a supplier only stops supplying one part, just the link disappears.
4. If the numbers are plausible, delete what is in `missing` with `graph_node.delete` and `graph_link.delete`. If a lot is missing at once, stop and ask the user, because the export may be incomplete.

Write merged nodes as usual. The old `key` finds the node that was kept and only fills in empty fields. It does not change its name or existing values.

If you change a field by hand that the source also has, the next sync changes it back. Tell the user to fix the source, and note it in the `body` of the node. Put things the source does not have, such as who to call, in `body` or in a field of their own, which a sync leaves alone. For a change that takes effect later, change the value on that day and keep it in `body` until then.

## Check

`graph.problems` lists what needs attention:

| Kind            | What to do                                                                                                                                                                 |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `stale`         | Check the source and write it again with `graph.apply`. Leave it if you cannot check                                                                                       |
| `missing_field` | Fill it in, or leave it if the value cannot be found                                                                                                                       |
| `unknown_field` | Fix typos. Add fields that are really needed to the type with `graph.define`                                                                                               |
| `duplicate`     | Merge with `graph_node.merge` only when they are the same thing, and ask the user when unsure. Tell the user what is in `dropped`, the differing values that were not kept |
| `isolated`      | Add links, or delete it if it has no use                                                                                                                                   |
| `wrong_ends`    | Fix the link, or allow more types at its ends                                                                                                                              |

For regular maintenance, create a recurring issue with `recurrence.create` and put the graph name and data source in its description. It belongs to a project, so ask which one if the user did not say.

## Refer to nodes

Write `[name](/node/<ID>)` in issues, comments and documents, with the ID from `graph.node` or `graph.nodes`, or from `graph.query` with `nodes.id` in `select`. `nodes` in a claim response are the nodes the issue refers to. Use `graph.query` to see what surrounds them.

To refer to a view, write `[name](/graph/<graph ID>?q=<Cypher>)` with the query URL-encoded, including `%28` and `%29` for parentheses. When you find such a link in a text, decode `q` and pass it to `graph.query` to get what people see.

## Query

`graph.query` runs one read-only Cypher statement. Types are labels and relations are relationship types. Write fields directly, such as `n.city` or `r.price`. Put names with spaces or symbols in backticks.

- An overview, or what surrounds one node: use `graph.view`. It needs no statement and stays fast on large graphs. When queries feel slow, `graph.queries` shows how long each took
- Surroundings: `MATCH p = (n {key: $key})-[*1..2]-() RETURN p` with `parameters` `{"key": "S1"}`
- Affected products: `MATCH (s:Supplier {key: 'S1'})-[*1..4]->(p:Product) RETURN DISTINCT p`
- Parts with a single supplier: `MATCH (s:Supplier)-[:supplies]->(p) WITH p, collect(s.name) AS s WHERE size(s) = 1 RETURN p.key, p.name, s`
- Counts: `MATCH (s:Supplier)-[:supplies]->(p) RETURN s.name, count(p) AS n ORDER BY n DESC`

Descriptions of nodes are returned only when you write `n.body`, such as `MATCH (n) WHERE n.body IS NOT NULL RETURN n.key, n.body`. If `warnings` is not empty, a type, relation or field name is probably misspelled, so check it with `graph.get`. If `truncated` is true, narrow the query.
