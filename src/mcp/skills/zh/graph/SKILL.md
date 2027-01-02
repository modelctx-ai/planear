---

name: graph
description: 把业务数据整理成 Signal 图谱，或维护已有的图谱。用户说“整理成图谱”“梳理关系”“同步数据”“检查图谱”时使用。
---

# 整理与维护图谱

`graph.list` 这样的名称是操作名，用 `signal_find` 查写法，用 `signal_read`、`signal_write`、`signal_delete` 执行。

## 新建

1. 先用 `graph.list` 看有没有合适的，有就用 `graph.get` 读它的说明、类型和关系，在原有定义里写。
2. 从用户要回答的问题倒推要哪些类型和关系，先定少数几种。会单独查看、会和多种东西相连的做成节点；只描述一个对象的做成属性。
3. 关系用动词命名，起点到终点读得通，如 供应商 `供应` 零件。只写一个方向，并用 `from`、`to` 限定两端的类型。
4. 用 `graph.create` 建好，`description` 写明放什么、数据从哪来、多久更新一次、怎样更新。会过期的类型填 `staleDays`。
5. 定义拿不准时，先写十来个节点给用户看过，再写全部。

## 写入

- `key` 填业务系统里的编号。没有编号时用不会变的名称，不要用行号。
- `source` 写表名，如 `供应商.csv`，每次同步都用同一个，不带日期和目录。节点和关系可以各写各的，不必为此分批。从数据里读到的才写，推测的不要写成事实。
- 数据在文件里、超过二三十条时不要抄写：用 `graph.import` 取得网址，写脚本把文件转成 `graph.apply` 的入参存为 JSON，再用 `curl --data-binary @data.json` 上传。脚本留在数据旁边，下次同步再用。不能运行命令时才用 `graph.apply` 分批写，先写完全部节点。
- 空单元格写 `null`：原来有值的会清掉，原来没有的不受影响。
- 关系也能带属性，如单价，不用事先定义，含义写在关系的 `description` 里。
- 返回的 `unchanged` 表示内容没变，只更新了确认时间。

## 同步

1. 先读图谱的说明，按上面写的办法做。做法有变就用 `graph.update` 改说明，下次接手的人只看得到它。
2. 把来源里现有的数据一次写全，并设 `complete: true`。只写有变化的会让其余的过期。
3. `added` 是新建的，`changed` 是改动的前后值，`missing` 是来源里已没有的节点和关系，关系也要看：供应商还在、只是不再供某个零件时，只有关系消失。
4. 数量合理就用 `graph_node.delete` 和 `graph_link.delete` 删掉 `missing` 里的。突然少了很多时先停下问用户，可能是数据没导全。

合并过的节点照常写。旧 `key` 会找到保留的节点，只补空缺的，不会改掉它的名称和已有的值。

手工改了来源里也有的属性，下次同步会被改回去。告诉用户去改来源，并在节点的 `body` 里写明。来源没有的事，如催货找谁，写进 `body` 或另设属性，同步不会动。某天才生效的变化，到那天再改值，在此之前写进 `body`。

## 检查

`graph.problems` 列出要处理的：

| 种类            | 处理                                                                                                |
| --------------- | --------------------------------------------------------------------------------------------------- |
| `stale`         | 回到来源核对，用 `graph.apply` 再写一次。核对不了的不要写                                           |
| `missing_field` | 补上属性，查不到就留着                                                                              |
| `unknown_field` | 写错的改正，确实需要的用 `graph.define` 加进类型                                                    |
| `duplicate`     | 确认是同一个才用 `graph_node.merge`，拿不准就问用户。`dropped` 是两边不同、没有保留的值，要告诉用户 |
| `isolated`      | 补关系，没有用处的删除                                                                              |
| `wrong_ends`    | 改关系，或放宽关系两端的类型                                                                        |

需要定期维护时，用 `recurrence.create` 建定时任务，描述里写图谱名称和数据来源。它要放在一个项目里，用户没说哪个就问。

## 引用

任务、评论、文档里写 `[名称](/node/<ID>)`，ID 取自 `graph.node` 或 `graph.nodes`，`graph.query` 也可用 `select` 取 `nodes.id`。领取响应的 `nodes` 就是任务引用的节点，用 `graph.query` 看它们周围。

要引用一片画面，写 `[名称](/graph/<图谱 ID>?q=<Cypher>)`，语句须做 URL 编码，括号写成 `%28`、`%29`。在正文里看到这样的链接时，把 `q` 解码后交给 `graph.query`，得到的就是人看到的那些。

## 查询

`graph.query` 执行一条只读的 Cypher。类型是标签，关系是关系类型，属性直接写，如 `n.城市`、`r.单价`。名称含空格或符号时用反引号括起来。

- 先看个大概，或某个节点周围：用 `graph.view`，不用写语句，图谱很大时也快。觉得查询慢时，用 `graph.queries` 看各次耗时
- 展开周围：`MATCH p = (n {key: $key})-[*1..2]-() RETURN p`，`parameters` 为 `{"key": "S1"}`
- 受影响的产品：`MATCH (s:供应商 {key: 'S1'})-[*1..4]->(p:产品) RETURN DISTINCT p`
- 只有一家能供的零件：`MATCH (s:供应商)-[:供应]->(p) WITH p, collect(s.name) AS s WHERE size(s) = 1 RETURN p.key, p.name, s`
- 统计：`MATCH (s:供应商)-[:供应]->(p) RETURN s.name, count(p) AS n ORDER BY n DESC`

节点的说明只在写了 `n.body` 时返回，如 `MATCH (n) WHERE n.body IS NOT NULL RETURN n.key, n.body`。`warnings` 不为空时，多半是类型、关系或属性的名称写错了，先用 `graph.get` 核对。`truncated` 为真时缩小范围再查。
