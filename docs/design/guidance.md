# 给 Agent 的说明契约

[返回首页](../../README.md) · [Agent 在网页中](../ui/agents.md) · [操作与状态](../operations.md)

人把反复要交代的事写一次，例如分支怎么起名、改完跑哪些检查、什么情况必须先问。以后每个领取任务的 Agent 都会拿到。

## 决定

1. **分工作空间和项目两级。** Linear 分工作空间和团队，是因为它的流程挂在团队上；这里状态、仓库、验收方式都在项目上。两级都给，项目的排在后面，并写明冲突时以它为准。
2. **随领取下发，不另发通知。** 放在 `issue.claim`、`issue.claim_next`、`claim.takeover` 的返回里，Agent 不必多调用一次。已在进行的会话不会收到之后的修改，下次领取才生效。
3. **只有人能改。** 否则 Agent 能放宽对自己的要求，其他 Agent 也会照做。Agent 想改时在任务里提问。
4. **是 Markdown 文字，不做成规则引擎。** 平台不检查有没有照做，验收时由人判断。
5. 与已有的文字各管各的：项目的目标和说明讲做什么，成员的工作范围讲谁做什么，这里讲怎么做。

## 数据

- 工作空间和项目各有一份 `guidance`，默认为空，至多 8,000 字。超出时拒绝，因为每次领取都要带上它。
- 每次修改记一条历史，与描述的历史同样查看和恢复。

## 联动

- 修改与事件在同一事务中写入：工作空间为 `settings.updated`，项目为 `project.updated`。
- 领取的返回增加 `guidance`，为工作空间和项目两项中非空的，按此顺序。

## 动作

| 操作 | 谁 | 错误 |
| --- | --- | --- |
| `workspace.update`、`project.update` 的 `guidance` | 人 | Agent 为 `human_required`；过长为 `invalid_input` |
| `workspace.get`、`project.get` 的 `guidance` | 任何成员 | |
