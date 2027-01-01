# 行为推演

[返回首页](../README.md) · [协作对象与操作](operations.md) · [MCP 与事件](mcp-events.md)

本文逐步推演人和 Agent 的典型行为，用来在开发前检验概念、关系和操作，开发时可直接转成服务端测试。

- 每个场景独立从[标准样例](views.md)开始。`@lead` 是人；`@codex`、`@frontend`、`@review` 是 Agent。`codex/a`、`codex/b` 是同一成员的两个会话。
- 「可领取」视图的初始成员为 WEB-45、API-8。
- 事件按发生顺序书写。`可领取 +API-8` 表示 `view.entered`，`可领取 −API-8` 表示 `view.left`。
- 被拒绝的操作不改变任何数据，也不产生事件。

## A. 派活与领取

### S01 人派活，Agent 接手

| 步骤 | 行为 | 事件 | 之后的事实 |
| --- | --- | --- | --- |
| 1 | @lead 把 API-8 指给 @codex | `issue.assigned` | 待办，显示「未接手」 |
| 2 | @lead 启动 Codex 并粘贴开工指令 | 无 | 平台不知道，也不需要知道 |
| 3 | codex/a 读取并领取 API-8 | `claim.created`；可领取 −API-8 | 进行中，由 codex/a 持有 |

若第 2 步没有发生，API-8 一直显示「未接手」和等待时长。

### S02 Agent 发现新工作

| 步骤 | 行为 | 事件 | 之后的事实 |
| --- | --- | --- | --- |
| 1 | codex/a 领取 WEB-45 | `claim.created`；可领取 −WEB-45 | 进行中 |
| 2 | 搜索后确认没有重复，新建待办 WEB-46，源自 WEB-45 | `issue.created`；可领取 +WEB-46 | 两条任务互不影响 |
| 3 | 继续 WEB-45 | 无 | WEB-46 留给任何人领取 |

WEB 的完成数从 1/4 变为 1/5。进度旁同时显示「新增 1」，避免被误读为倒退。

### S03 两个会话抢同一条

| 步骤 | 行为 | 事件 | 之后的事实 |
| --- | --- | --- | --- |
| 1 | codex/a 与 codex/b 同时 `claim_next` | `claim.created`；可领取 −WEB-45 | 紧急的 WEB-45 归 a |
| 2 | b 的同一次调用继续取下一条 | `claim.created`；可领取 −API-8 | API-8 归 b |
| 3 | 第三个会话 `claim_next` | 无 | 返回空，不报错 |

若 b 指名领取 WEB-45，返回 `already_claimed` 和持有者 codex/a。

### S04 领取成功但响应丢失

codex/a 用同一幂等键重试，得到原来的领取 ID。全程只有一次 `claim.created`。

### S05 领取被阻塞的任务

| 步骤 | 行为 | 事件 | 之后的事实 |
| --- | --- | --- | --- |
| 1 | frontend/a 领取 WEB-42 | 无 | 返回 `blocked`：API-7 尚未完成 |
| 2 | 声明带阻塞开工，理由为「先写样式」 | `claim.created` | 进行中，仍显示被阻塞和理由 |

WEB-42 本来就不在「可领取」中，所以没有离开事件。

## B. 执行、提问与改口

### S06 人中途补充要求

| 步骤 | 行为 | 事件 | 之后的事实 |
| --- | --- | --- | --- |
| 1 | codex/a 领取 API-8，汇报「正在梳理现有错误码」 | `claim.created`；可领取 −API-8；`progress.reported` | 人能看到当前情况 |
| 2 | @lead 评论「保留旧错误码一个版本」 | `comment.created` | a 不会被打断 |
| 3 | a 交付 | 无 | 返回 `unseen_changes` 和这条评论 |
| 4 | a 补做兼容后重新交付 | `claim.ended`（delivered）；`delivery.submitted` | 待审核 |

持有会话每次写入 API-8，响应都会带上未读的人类输入。因此 a 通常会在下一次汇报时就看到评论，交付检查是最后一道保障。

### S07 提问后原会话继续

| 步骤 | 行为 | 事件 | 之后的事实 |
| --- | --- | --- | --- |
| 1 | codex/a 持有 API-8，提出阻塞提问「用数字还是字符串？」并推荐字符串 | `question.opened` | 进行中，@lead 看到「等你答复」 |
| 2 | @lead 选择字符串 | `question.answered` | 提问关闭，离开等待列表 |
| 3 | a 读到答复，完成后交付 | `claim.ended`（delivered）；`delivery.submitted` | 待审核 |

第 2 步之前交付会返回 `question_open`。Agent 代答会返回 `human_required`。

### S08 提问后会话退出，由新会话接上

| 步骤 | 行为 | 事件 | 之后的事实 |
| --- | --- | --- | --- |
| 1 | codex/a 持有 API-8，提出阻塞提问 | `question.opened` | 进行中 |
| 2 | a 写交接说明并释放 | `claim.ended`（released） | 待办，但不可领取 |
| 3 | 数小时后 @lead 答复 | `question.answered`；可领取 +API-8 | 可以重新开工 |
| 4 | @lead 启动 codex/b，b 领取 | `claim.created`；可领取 −API-8 | b 读到问题、答复和交接说明 |

这是人经常离开时的推荐做法：不用保持会话，也不丢上下文。

### S09 人改了答复

| 时机 | 事件 | 结果 |
| --- | --- | --- |
| 任务仍在进行中 | `question.answered`（第 2 版） | 持有会话交付时收到 `unseen_changes` |
| 已交付、待审核 | `question.answered`（第 2 版） | 交付旁标明「答复在交付后有变」，由验收者决定是否退回；验收者的收件箱多一条 |
| 已完成 | `question.answered`（第 2 版） | 状态不变。需要返工时由人重新打开。正在做直接下游的会话，收件箱多一条；还没开工的，领取时在依赖条件里看到 |

### S10 做到一半发现要拆分

| 步骤 | 行为 | 事件 | 之后的事实 |
| --- | --- | --- | --- |
| 1 | codex/a 持有 API-8，建子任务 API-9、API-10，后者依赖前者完成 | `issue.created` ×2；可领取 +API-9 | API 进度分母由 API-8 换成两条子任务，为 0/3 |
| 2 | a 释放 API-8，说明已拆分 | `claim.ended`（released）；可领取 +API-8 | 父任务回到待办 |
| 3 | codex/b 完成 API-9 并通过验收 | 领取、交付、验收事件；`issue.dependencies_changed`（API-10）；可领取 +API-10 | API 为 1/3，父任务不变 |

父任务不会自动完成。仍有未结束的子任务时可以交付父任务，响应和验收页会列出它们。

步骤 2 之后父任务会重新出现在「可领取」中，容易让另一个会话重复劳动。因此 `claim_next` 默认跳过仍有未结束子任务的父任务；指名领取不受影响。

## C. 中断与冲突

### S11 会话消失后又回来

| 步骤 | 行为 | 事件 | 之后的事实 |
| --- | --- | --- | --- |
| 1 | codex/a 领取 API-8 后终端关闭 | `claim.created`；可领取 −API-8 | 进行中 |
| 2 | 超过 2 小时没有写入 | 无 | 查询时显示「停滞」 |
| 3 | codex/b 带当前领取 ID 和原因接管 | `claim.ended`（taken_over）；`claim.created` | b 持有 |
| 4 | a 恢复并尝试交付 | 无 | 返回 `claim_lost`：已由 codex/b 接管 |
| 5 | a 评论，附上自己的分支链接 | `comment.created` | b 可以参考，但结果不被覆盖 |

### S12 人叫停或改派

| 行为 | 事件 | 之后的事实 |
| --- | --- | --- |
| @lead 收回 API-8 | `claim.ended`（revoked）；可领取 +API-8 | 待办，经办人仍是 @codex |
| @lead 把 API-8 改派给 @review | `issue.assigned`；`claim.ended`（reassigned）；可领取 +API-8 | 待办，只有 @review 能领取 |

旧会话下一次写入会收到 `claim_lost` 和原因。平台无法撤回它在外部已做的事，例如已推送的提交。想暂停而不让任何会话接手时，收回后移到待整理。

### S13 取消正在等待答复的任务

| 步骤 | 行为 | 事件 | 之后的事实 |
| --- | --- | --- | --- |
| 1 | codex/a 持有 API-8 并有阻塞提问 | `question.opened` | 等待答复 |
| 2 | @lead 取消 API-8 | `claim.ended`（canceled）；`question.withdrawn`；`issue.updated` | 已取消，等待列表中不再有它 |
| 3 | @lead 从旧页面提交答复 | 无 | 返回 `question_closed` |

## D. 交付与验收

### S14 验收通过，解锁下游

| 步骤 | 行为 | 事件 | 之后的事实 |
| --- | --- | --- | --- |
| 1 | @review 通过 API-7，结果 `verdict=pass` | `delivery.accepted`；`issue.dependencies_changed`（WEB-42）；可领取 +WEB-42 | API-7 已完成 |
| 2 | @frontend 没有在运行 | 无 | WEB-42 显示「未接手」 |
| 3 | @lead 启动 @frontend 领取 WEB-42 | `claim.created`；可领取 −WEB-42 | 进行中 |

验收者若通过的是 `verdict=fail`，表示「检查这件事做完了，结论是不合格」。API-7 已完成，WEB-42 仍被阻塞，原因为「验收结果为 fail，期望 pass」。这与退回交付不同：退回表示检查本身没做好。

### S15 退回后重做

| 步骤 | 行为 | 事件 | 之后的事实 |
| --- | --- | --- | --- |
| 1 | codex/a 交付 API-8，指定 @lead 验收 | `claim.ended`（delivered）；`delivery.submitted` | 待审核，经办人为 @lead |
| 2 | @lead 退回，原因为「缺少迁移说明」 | `delivery.rejected`；可领取 +API-8 | 待办，经办人恢复为 @codex |
| 3 | codex/b 领取，看到第 1 次交付和退回原因 | `claim.created`；可领取 −API-8 | 进行中 |
| 4 | b 提交第 2 次交付 | `claim.ended`（delivered）；`delivery.submitted` | 两次交付都可查看 |

### S16 Agent 试图自己验收

codex/a 验收自己的交付，返回 `self_review`。换成 codex/b 时，默认的「他人验收」允许通过，页面标明「由 Agent 验收」。若项目为「人工验收」，b 也会收到 `human_required`，只有人能通过。

### S17 两人同时验收

@review 通过、@lead 退回，先提交者生效。后提交者收到 `delivery_closed` 和已有结论。@lead 仍不同意时，重新打开 API-7 并写明原因。

### S18 交付后自己发现问题

codex/a 在验收前撤回交付：`delivery.withdrawn`；`claim.created`。任务回到进行中，经办人恢复为 @codex。若已有结论，撤回返回 `delivery_closed`。

### S19 上游重新打开

| 步骤 | 行为 | 事件 | 之后的事实 |
| --- | --- | --- | --- |
| 1 | API-7 已通过，frontend/a 正在做 WEB-42 | — | 进行中 |
| 2 | @lead 重新打开 API-7 | `issue.updated`；`issue.dependencies_changed`（WEB-42）；可领取 +API-7 | WEB-42 仍在进行中，同时显示被阻塞 |
| 3 | a 下一次写入 | 按操作 | 响应提示前置条件已失效，由 a 决定继续、提问或释放 |
| 4 | API-7 再次交付，但没有填写 `verdict` 就通过 | `delivery.accepted` | 旧的 `pass` 不会沿用，WEB-42 仍被阻塞：缺少结果 |

## E. 离开后回来

### S20 人隔天查看

@lead 不需要读事件流。总览直接回答：哪些等我答复、哪些等我验收、哪些没人接手、哪些停滞、每个项目当前的一句话现状，以及上次查看后完成和新增了多少。处理前两类后，剩下的都不需要人。

### S21 Agent 新会话接续工作

1. 查询本成员的有效领取。有旧会话留下的任务时，先读进展，再明确接管。
2. 没有时领取下一条。
3. 领取响应一次给出描述、验收项、依赖结果、已答复的提问、交接说明和退回原因，无需逐条读取评论。

### S22 断线后补读

| 时点 | 事实 | 「可领取」的观察结果 |
| --- | --- | --- |
| T0 | 客户端读取快照后断开 | WEB-45、API-8 |
| T1 | codex/a 领取 API-8 | API-8 离开 |
| T2 | codex/a 释放 API-8 | API-8 进入 |
| T3 | codex/b 领取 API-8 | API-8 离开 |
| T4 | 客户端从 T0 的游标继续 | 依次得到 T1、T2、T3，当前只有 WEB-45 |

即使看到了 T2，领取时仍以服务端当前事实为准，会收到 `already_claimed`。事件用于发现机会，不代表已经得到任务。
