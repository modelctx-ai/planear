# 筛选契约

[返回首页](../../README.md) · [筛选与视图](../views.md) · [代码结构](../architecture.md)

## 决定

- 「排除」取整个集合的补集，空值也算在内：排除 WEB 的某个状态时，其他项目的 Issue 仍会命中。只想看 WEB 时另加项目条件。
- 失效引用使整次查询报 `not_found`，并给出条件路径。若忽略失效条件，结果集会悄悄变大。
- 关键词按空白拆开，每个词都要出现在标题或描述中。形如 `WEB-42` 且项目存在时只按编号匹配；`UTF-8` 之类按普通文字搜索。
- 评论用单独的条件 `comment` 搜索，各词须出现在同一条评论中。项目讨论不在其内。
- 「停滞」看持有会话最后一次写入，写在哪条 Issue 都算。
- `question_addressee` 按成员只命中明确指定的对象；任何人都可答复的提问用它的 `empty` 判断。「等你答复」取两者之和。
- 自然日按 `workspace.time_zone` 解释，默认 UTC。
- 条件里任何位置出现 `archived`，就不再默认排除归档。
- 翻页游标记录上一页最后一条的排序值。翻页期间被改动的 Issue 可能换页，未改动的不重不漏。

## 数据

- `workspace` 只有一行：名称与 IANA 时区。
- 引用解析后均为稳定 ID，`me` 保留到执行时再代入，因此保存的条件不受改名影响。
- 引用写法：ID；项目短码；`@handle`；Issue 编号；`WEB/进行中`；`领域/搜索`，无组标签直接写名称；会话 `@codex/a`。

## 联动

- `issue.list`、`issue.claim_next`、视图和事件都用同一个 `compileFilter`，在调用方的事务内读取当前事实。
- 依赖、可领取、叶子只读 `issue_fact`，这里不重新判断。

## 动作

| 函数 | 结果 | 错误 |
| --- | --- | --- |
| `resolveFilter` | 引用换成稳定 ID，用于保存 | `not_found`、`invalid_input` |
| `compileFilter` | 可放进任何 `from issue` 查询的条件 | 同上 |
| `pageIssues` | 一页 ID、总数、下一页游标 | 同上，游标与排序不符时为 `invalid_input` |
