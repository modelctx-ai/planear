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
- `source` 填文件名或网址。从数据里读到的才写，推测的不要写成事实。
- `graph.apply` 一次至多 500 个节点和 1,000 条关系，同一批里先写节点再写关系，中断后重跑即可。数据多时分批，先写完全部节点。
- 返回的 `unchanged` 表示内容没变，只更新了确认时间。

## 同步

1. 记下开始时间，把现有数据按同一个 `source` 全部写一遍。
2. 用 `graph.nodes` 取 `source` 相同且 `confirmedBefore` 为开始时间的节点，它们在来源里已经没有了。
3. 数量合理才用 `graph_node.delete` 删除。突然少了很多时先停下问用户，可能是数据没导全。

## 检查

`graph.problems` 列出要处理的：

| 种类            | 处理                                                      |
| --------------- | --------------------------------------------------------- |
| `stale`         | 回到来源核对，用 `graph.apply` 再写一次。核对不了的不要写 |
| `missing_field` | 补上属性，查不到就留着                                    |
| `unknown_field` | 写错的改正，确实需要的用 `graph.define` 加进类型          |
| `duplicate`     | 确认是同一个才用 `graph_node.merge`，同名的可能是两样东西 |
| `isolated`      | 补关系，没有用处的删除                                    |
| `wrong_ends`    | 改关系，或放宽关系两端的类型                              |

需要定期维护时，用 `recurrence.create` 建定时任务，描述里写图谱名称和数据来源。

## 引用

任务、评论、文档里写 `[名称](/node/<ID>)`，ID 取自 `graph.node` 或 `graph.nodes`。领取响应的 `nodes` 就是任务引用的节点，用 `graph.query` 看它们周围。

要引用一片画面，写 `[名称](/graph/<图谱 ID>?q=<Cypher>)`，语句须做 URL 编码，括号写成 `%28`、`%29`。在正文里看到这样的链接时，把 `q` 解码后交给 `graph.query`，得到的就是人看到的那些。

## 查询

`graph.query` 执行一条只读的 Cypher。类型是标签，关系是关系类型，名称含空格或符号时用反引号括起来。

- 展开周围：`MATCH p = (n {key: $key})-[*1..2]-() RETURN p`，`parameters` 为 `{"key": "S1"}`
- 受影响的产品：`MATCH (s:供应商 {key: 'S1'})-[*1..4]->(p:产品) RETURN DISTINCT p`
- 统计：`MATCH (s:供应商)-[:供应]->(p) RETURN s.name, count(p) AS n ORDER BY n DESC`

`warnings` 不为空时，多半是类型、关系或属性的名称写错了，先用 `graph.get` 核对。`truncated` 为真时缩小范围再查。
