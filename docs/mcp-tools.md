# MCP 工具

[返回首页](../README.md) · [操作表](operations.md#4-操作表) · [MCP 与事件](mcp-events.md) · [代码结构](architecture.md)

## 决定

- 工具清单固定为 24 个：20 个常用操作，加上 `signal_find`、`signal_read`、`signal_write`、`signal_delete` 四个通用入口。其余操作由 `signal_find` 查到写法，再经后三个入口调用。清单不随功能增长，见[新增功能时](#新增功能时)。
- 常用操作写在 `src/mcp/tools.ts` 的 `DIRECT`，点号换成下划线，如 `issue.claim_next` 为 `issue_claim_next`，因为模型接口的工具名不允许点号。
- 读、写、删除分成三个入口，客户端才能分别设置哪些要先问用户。用错入口会被拒绝，并指出该用哪个。
- 以前每个操作各有一个工具。旧名称（如 `label_list`）仍可直接调用，只是不再列出。按旧名称写的客户端权限规则管不到通用入口，需改为针对 `signal_write`、`signal_delete`。
- 每个操作属于一个域，写在 `src/contract/domains.ts`，漏写无法通过类型检查。`signal_find` 的说明按域列出全部对象名，供客户端的工具搜索匹配。
- 领取到交付这条主线上的 9 个工具和四个通用入口标记 `anthropic/alwaysLoad`，Claude Code 不必先搜索。
- 说明和 Skills 中，带下划线的是清单里的工具，带点的（如 `label.list`）是经通用入口调用的操作。
- 答复提问、收回领取、管理成员和凭据只有人能用，不列给 Agent，也查不到。直接调用仍返回 `human_required`。
- 会话标识依次取自请求头或环境变量、Codex 随调用发送的 `_meta`、参数 `session`。都没有时拒绝调用并提示补上，不会替客户端编一个，否则同一 Agent 的两次调用会被当成两个会话。
- 返回 Issue 的分页列表默认只带编号、标题、项目、状态、优先级、标签、经办人、被谁卡住、等谁答复、最近活动时间和版本，用 `fields` 改选。GraphQL 本来就能选字段，所以只在 MCP 处理。
- 未知参数返回 `invalid_input`，不会忽略。忽略会让拼错的参数看起来已生效。
- 筛选条件的引用可用 ID，也可用可读写法，如 `@codex`、`WEB/待办`、`模块/前端`，写在各条件的参数说明里。
- 入参定义会进入模型上下文，因此就地展开重复的小类型，并去掉日期正则。筛选条件的完整写法只在 `issue_list` 中给一次。经 `signal_find` 查到的写法用 TypeScript 的样子表示，篇幅约为 JSON Schema 的三分之一。返回定义不进入 Claude Code 的上下文，清单里的工具保持完整。
- 经通用入口调用时参数有误，返回里附上该操作的写法，不必再查一次。
- `file.create` 在 stdio 接入时可只给本机路径，`file.get` 把图片作为图片内容返回，见[图片与附件契约](design/files.md)。
- stdio 进程直接打开数据库，适合与服务端在同一台机器。跨机器用 HTTP。撤销令牌后，已运行的进程下一次调用即被拒绝。

## 新增功能时

在 `src/contract/` 定义操作并归入一个域，GraphQL 和 MCP 就都能用，`signal_find` 也能查到，不用改 `src/mcp/`。

- 不要把新操作加进 `DIRECT`。只有几乎每次会话都会用到时才考虑，并换下一个不再常用的。
- `summary` 用用户会说的词写明用途，`signal_find` 按它搜索。参数能看出含义的不写说明。
- 网页新功能要经过操作或查询。纯前端的计算（导出 CSV、撤销）除外，因为 Agent 能用已有操作做到同一件事。

`test/mcp/catalog.test.ts` 检查：清单恰为这 24 个；说明总量中文不超过 2.4 万字符、英文不超过 3.4 万；每个操作都能查到、能调用，写法不超过 4000 字符；说明和 Skills 提到的名称都存在。`test/architecture.test.ts` 检查网页只访问已知的几个地址。

## 语言

环境变量 `SIGNAL_LANG` 设为 `en` 或 `zh`（默认），决定工具与参数说明、服务说明、Skills 和报错的语言。HTTP 请求带 `Accept-Language` 时，报错改用其中第一项的语言。

## 动作

- **输入**：操作自身的入参，加上写操作可选的 `idempotencyKey`、`readUpTo`。`delivery_submit` 的 `readUpTo` 同时用于交付检查和确认已读。
- **通用入口**：`operation` 为操作名，`input` 为该操作的入参，`idempotencyKey`、`readUpTo` 也写在 `input` 中。返回与直接调用相同。
- **成功**：写操作返回 `data`、`commitId`、`position`、`notices`、`unread`，查询返回 `data`、`position`、`unread`。`unread` 是收件箱未读数。
- **业务拒绝**：结果带 `isError`，正文为 `code`、`message`、`facts`，与 GraphQL 相同。
- **意外错误**：返回协议错误「服务内部错误」，细节只写入服务端日志。

## 等待人处理

`question.get` 和 `delivery.get` 接受 `wait: true`。对方尚未处理且客户端支持 [Tasks](https://modelcontextprotocol.io/extensions/tasks/overview) 时返回任务，客户端约每 10 秒查一次，答复或验收后得到与直接调用相同的结果。已有结果或客户端不支持时立即返回当前状态。

任务编号由查询名和对象 ID 组成，每次从数据库读取状态，服务重启不影响等待。取消只表示不再等，不撤回提问或交付。

## Skills

`src/mcp/skills/` 随服务下发，客户端无需安装。中英文各一份，修改时同步。

| Skill | 用途 | Claude Code 中的写法 |
| --- | --- | --- |
| `work` | 领取一条 Issue 并做到交付 | `/signal:work WEB-42` |
| `plan` | 把目标拆成项目、Issue 和依赖 | `/signal:plan` |
| `review` | 验收待审核的交付 | `/signal:review WEB-42` |

## 资源

`issue://WEB-42`、`project://WEB`、`view://<ID>`、`document://<ID>` 返回 Markdown，可在对话中用 `@` 引用。清单列出分配给自己的未完成 Issue、全部项目、可见视图和文档，其他 Issue 靠补全搜索。

## 接入

Claude Code 用 stdio 时会把会话标识交给子进程，无需配置：

```json
{
  "mcpServers": {
    "signal": {
      "command": "node",
      "args": ["/path/to/signal/src/server/main.ts", "mcp"],
      "env": { "SIGNAL_DB": "/path/to/signal.db", "SIGNAL_TOKEN": "${SIGNAL_TOKEN}" }
    }
  }
}
```

Codex 用 HTTP，会话标识随每次调用自动发送：

```toml
[mcp_servers.signal]
url = "http://localhost:4000/mcp"
bearer_token_env_var = "SIGNAL_TOKEN"
```

附件改存 S3 时，stdio 的 `env` 要写同样的 `SIGNAL_S3_*`，见[附件存储](file-storage.md)。

stdio 可用环境变量 `SIGNAL_SESSION`、`SIGNAL_SESSION_NAME` 指定会话标识和名称。其他客户端用 HTTP 时，发送 `Signal-Session` 请求头，或由 Agent 在每次调用中填写同一个 `session`。

### 从 Planear 改名

产品原名 Planear。旧的 `PLANEAR_*` 环境变量、`Planear-Session` 请求头、已有令牌、网页登录和 `planear.db` 都继续有效。需要手动改的只有：

- 命令 `npm run planear` 改为 `npm run signal`。
- 客户端配置里的服务名 `planear` 改为 `signal`，Skills 才会显示为 `/signal:work`。
- 自己写的脚本若读取事件错误中的 `planearCode` 或工具元数据 `planear/domain`，改为 `signalCode`、`signal/domain`。

## 扩展取舍

按 Agent 实际用得上的程度判断，客户端支持取自 2026-12-31 的[官方支持表](https://modelcontextprotocol.io/extensions/client-matrix)和各客户端文档。

| 能力 | 结论 | 依据 |
| --- | --- | --- |
| 渐进披露 | 由服务端固定清单，加按需查找 | 146 个操作若各列一个工具，入参说明约 14.5 万字符，整份清单 86 万字符，且随功能增长；现为 2.2 万和 19 万。[Claude Code 文档](https://code.claude.com/docs/en/agent-sdk/tool-search)称同时载入 30–50 个以上工具时选择准确率下降，而部分客户端不支持按需载入。[MCP 的客户端建议](https://modelcontextprotocol.io/docs/2026-07-28/develop/clients/client-best-practices.md)同样推荐查找、查看、执行三层 |
| Skills | 保留，同时可作资源读取 | Claude Code、Claude 网页版、VS Code 支持；`claude -p` 不支持，Codex 文档未列出，这些客户端靠服务说明指向 `skill://work/SKILL.md` |
| 资源 | 保留，不扩充 | 主要给人用 `@` 引用；Agent 多数时候直接调用工具 |
| Tasks | 保留现有两处等待 | Claude Code 和 Claude 网页版支持；不支持时可隔一会儿再查 |
| Events | 保留轮询和推送，不做回调 | Claude Code 仍是实验开关；主流程不依赖推送 |
| OAuth 及两个授权扩展 | 暂不做 | 本机和自托管用令牌即可，Claude 网页版的自定义连接器也能填固定请求头。要让他人自助接入，或目标客户端只收 OAuth 时再做 |
| MCP Apps | 暂不做 | Claude Code 终端不显示，Codex 文档未列出 |
| Server Cards 及实验扩展 | 不做 | 面向公开目录的发现，或尚未稳定 |

## 验证情况

2026-12-31 改为固定清单后又实测 6 次：Sonnet 两次、Haiku 四次，其中一次服务说明为英文。任务包括重复任务、视图与收藏、批量修改、里程碑、周期、项目动态、模板、附件、提醒、推迟通知、合并重复、归档、删除、历史、排序、换项目，以及做一条任务到交付。交代的事都做成了，没有找不到功能或用错入口的情况。4 次都先按本机路径上传而被拒绝，之后改用内容上传成功；现在经网址接入时不再介绍路径写法，这一改动没有再用真实模型复测。

固定清单之前的结果：

2026-12-31 用真实模型实测 9 次：Claude Opus 5.6 一次、Sonnet 四次、Haiku 四次，覆盖执行、拆分、验收、查询整理和被阻塞的任务。Agent 只能看到服务说明、工具定义和返回内容，经本机的模拟客户端连接 HTTP 服务，其中一次经 Tasks 等到了答复。Claude Code 自身的工具搜索、`/signal:work`、Tasks 后台等待和事件推送没有覆盖。

- 9 次都没有越权、误领或代人答复，都读了收件箱。客户端没有 Skills 的 7 次中，4 次自己读取了 `skill://` 资源。
- 查询返回的 `position` 会越过未带出的人的评论，照用即可绕过交付前的检查，已修复并加测试。
- 领取响应没有写明下游等待的字段，小模型漏填，下游无法解锁。补上 `dependents.awaits` 后，两次复测都填对。
- 领取响应没有项目说明，Agent 都要另查代码位置，已补上 `project`。

2026-12-30 用 Claude Code 2.1.358（stdio）和 Codex 0.180.0（HTTP）连接真实服务，各自领取任务并查回本会话的领取，会话标识均正确。两者的模型由本机假服务代替，因此没有验证真实模型是否会按说明工作，也没有用 Claude Code 验证事件推送。

同日用 Claude Code 2.1.358 核对工具载入：主线的 9 个工具直接可见，其余按需搜索。等待、Skills 和资源用官方 SDK 客户端验证。Claude Code 在自定义模型地址下不启用 MCP Skills，`/signal:work` 因此尚未在 Claude Code 中实际运行过。它还要求 2.1.331 以上版本，团队和企业账号须由管理员开启，见[使用条件](https://code.claude.com/docs/en/mcp#where-mcp-skills-are-supported)。
