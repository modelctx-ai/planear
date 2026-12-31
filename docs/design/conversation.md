# 评论、收件箱、项目动态与搜索契约

[返回首页](../../README.md) · [协作对象与操作](../operations.md) · [讨论与收件箱](exchange.md) · [网页](../web.md)

## 决定

1. **话题可以标为已解决。** 作用于顶层评论及其全部回复，可指明由哪条回复解决。有人再回复就自动恢复为未解决，否则新内容会被折叠掉。任何人都能操作。讨论的回复同样适用。
2. **表情不算新的输入，也不进收件箱。** 用于「看到了」「同意」，不会挡住交付。需要 Agent 照做的事仍写评论。
3. **作者可以删除自己的评论。** 正文、旧文、表情、引用和他人收件箱中的消息一并删除。仍有回复时保留一个空位，以免回复失去上文。人删除一条 Agent 已读过的评论，等于撤回要求，持有会话交付前须得知。
4. **收件箱可以标回未读、移除、稍后提醒。** 稍后提醒期间不列出、不计未读，到时间重新出现；同一话题有新消息时提前出现。移除只影响本人的列表，事件流不变。
5. **项目动态记录项目走到哪一步。** 每条含健康度和正文，可附一句话现状，发布时同时更新项目的这两项，项目页只显示最新的。通知项目负责人和被提及的人。旧动态保留，用来回看健康度如何变化。
6. **一次搜索覆盖任务、评论、文档、讨论、项目和动态。** 编号完全一致的排最前，其次标题命中，再按最近活动。只做关键词匹配，不引入搜索引擎。

## 数据

- `comment`、`discussion_comment`：`resolved_at`、`resolved_by`、`resolution_id`、`deleted_at`。
- `reaction`：对象、成员、表情，三者唯一。
- `project_update`：项目、健康度、现状、正文、作者、时间。
- `inbox_item`：`snoozed_until`、`removed_at`，话题增加项目动态。

始终成立：只有顶层评论带「已解决」；已删除的评论没有正文，且一定有回复。

## 联动

都在同一事务内。

- 解决写 `comment.resolved`，表情写 `reaction.updated`，删除写 `comment.deleted`，动态写 `project_update.updated`。
- 发布动态若改变健康度或现状，另写 `project.updated`，项目版本加一。
- 收件箱的操作不写事件。

## 动作

| 动作 | 谁 | 前置条件与错误 |
| --- | --- | --- |
| `comment.resolve` | 所有人 | 顶层评论，否则 `invalid_input`；指明的回复须在同一话题 |
| `comment.delete` | 作者 | 他人为 `not_allowed`；已删除为 `not_found` |
| `reaction.set` | 所有人 | 一个表情字符，否则 `invalid_input` |
| `inbox.mark_unread`、`inbox.remove`、`inbox.restore`、`inbox.snooze` | 本人 | 提醒时间须在将来 |
| `project_update.create` | 所有人 | 项目存在 |
| `project_update.update`、`project_update.delete` | 作者 | 他人为 `not_allowed`；删除不改项目的健康度 |
