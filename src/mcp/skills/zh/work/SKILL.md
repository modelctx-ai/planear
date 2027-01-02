---

name: work
description: 在 Signal 领取一条 Issue 并做到交付。用户给出编号（如 WEB-42）、说“领一条任务”或“继续做”时使用。
---

# 领取到交付

参数是 Issue 编号。没有编号就领取下一条可做的任务。

`claim.mine` 这样的名称是操作名，用 `signal_read` 或 `signal_write` 执行。工具说明里没给写法的，先用 `signal_find` 查，可一次查多个。

1. 调用 `claim.mine`。`unread` 大于 0 时先用 `inbox.list` 看别人给你的消息。本会话已有领取时继续做它，不再领新的。
2. 有编号用 `issue.claim`，没有用 `issue.claim_next`。在代码仓库里工作时，`project` 填 `git remote get-url origin` 的结果（去掉账号密码），否则可能领到别的项目；用户指定了项目、视图或筛选条件就用指定的；要求依次领取的，交付一条后在同一范围再领，直到返回空。返回空表示这个项目没有可领取的，告诉用户，不要改领别的项目。被拒绝时：
   - `ambiguous_project`：把 `candidates` 列给用户选，用选中的短码重试。
   - `not_found`：没有项目绑定这个仓库，问用户用哪个项目。
   - `already_claimed`、`assigned_to_other`：告诉用户，换一条或停下。用户明确要求才用 `claim.takeover`。
   - `blocked`：列出缺少的条件，换一条或停下。
3. 领取响应已含描述、验收标准、依赖（`answersChangedSince` 为真表示上游验收后改过答复，先用 `issue.get` 读上游）、历次交付、人的评论和上次的交接说明，`project` 是项目说明，其中 `repositories` 是代码仓库的地址。`guidance` 是人给 Agent 的说明，须照做，工作空间的与项目的冲突时以项目为准；做不到就提问，不要略过。逐条读完再动手。`documents` 列出提到这条任务的文档，与当前工作有关的用 `document.get` 读。`nodes` 是任务引用的图谱节点及其属性，要看它们的关系时用 `graph.query`。正文中的 `/files/<ID>` 是图片或附件，用 `file.get` 看。上次交付被退回时，先处理退回原因。约定没写清、只知道字段名之类的关键词时用 `search`：`answer` 是当前答复，`delivery` 中 `effective` 的是已验收的结果，`answersChangedSince` 表示交付后又改了答复；评论里的说法只是提议。
4. 进展有实质变化时用 `progress.report` 写一句现状。按评论改完后回复该评论，并用 `comment.resolve` 标为已解决。
5. 每次写操作后看 `notices.unseen`，那是人的新输入，优先处理；其中 `deleted` 表示对方撤回了那条评论。`unread` 大于 0 时看 `inbox.list`，处理或回复后用 `inbox.mark_read` 标已读。原因为 `answer` 的消息表示别的任务改了答复，核对 `affects` 里你的任务是否受影响，要返工或拿不准就提问。与当前任务无关的不必立刻动手，也不要因此中断当前任务。
6. 做事时发现范围外的工作，用 `issue.create` 记录并填 `discoveredFrom`，不顺手做掉。

## 需要人拍板

用 `question.ask`，写清背景，给 2–4 个选项和推荐项。答案会改变接下来做法的设 `blocking: true`。

- 还有不受影响的部分就先做。
- 没有可做的了，调用 `question.get` 并设 `wait: true`。人在网页答复后会得到结果。
- 立即返回且 `state` 仍是 `open`，说明客户端不支持等待：告诉用户问题已提交，然后停下，保留领取。

不要自己代答，也不要在对话里得到口头答案后当作正式答复。

## 交付

1. 对照验收标准逐条自查。
2. `delivery.submit`：`readUpTo` 填最近一次响应的 `position`，`note` 写做了什么和如何验证，`evidence` 放 PR、报告等链接，`title` 填它们的真实标题，没有网址的分支和提交写进 `note`。界面改动用 `file.create` 上传截图，写成 `![说明](/files/<ID>)` 放进 `note`。`dependents` 的 `awaits` 列出下游等待的字段和值，按实际结论填进 `result`，不填下游就不会解锁。
3. 返回 `unseen_changes` 时先处理其中的内容，再重新交付。
4. 需要根据验收结论继续时，调用 `delivery.get` 并设 `wait: true`。被退回就重新领取，处理退回原因。

做不完时用 `claim.release` 写明做到哪里、卡在哪里、下一步是什么。`claim_lost` 表示领取已结束，立即停止写入。
