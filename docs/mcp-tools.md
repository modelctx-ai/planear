# MCP 工具

[返回首页](../README.md) · [操作表](operations.md#4-操作表) · [MCP 与事件](mcp-events.md) · [代码结构](architecture.md)

## 决定

- 每个操作和查询对应一个工具，由 `src/contract/operations.ts` 生成，新增操作自动出现。点号换成下划线，如 `issue.claim_next` 为 `issue_claim_next`，因为模型接口的工具名不允许点号。
- 每个操作属于一个域，写在 `src/contract/domains.ts`，漏写无法通过类型检查。清单按域排列，说明以域名开头，供客户端的工具搜索匹配。
- 领取到交付这条主线上的工具标记 `anthropic/alwaysLoad`，Claude Code 不必先搜索。其余工具由客户端按需载入，服务端不提供通用的 `call` 工具。
- 答复提问、收回领取、管理成员和凭据只有人能用，不列给 Agent。直接调用仍返回 `human_required`。
- 会话标识依次取自请求头或环境变量、Codex 随调用发送的 `_meta`、参数 `session`。都没有时拒绝调用并提示补上，不会替客户端编一个，否则同一 Agent 的两次调用会被当成两个会话。
- 返回 Issue 的分页列表默认只带编号、标题、项目、状态、优先级、标签、经办人、是否阻塞、最近活动时间和版本，用 `fields` 改选。GraphQL 本来就能选字段，所以只在 MCP 处理。
- 未知参数返回 `invalid_input`，不会忽略。忽略会让拼错的参数看起来已生效。
- stdio 进程直接打开数据库，适合与服务端在同一台机器。跨机器用 HTTP。撤销令牌后，已运行的进程下一次调用即被拒绝。

## 动作

- **输入**：操作自身的入参，加上写操作可选的 `idempotencyKey`、`readUpTo`。`delivery_submit` 的 `readUpTo` 同时用于交付检查和确认已读。
- **成功**：写操作返回 `data`、`commitId`、`position`、`notices`、`unread`，查询返回 `data`、`position`、`unread`。`unread` 是收件箱未读数。
- **业务拒绝**：结果带 `isError`，正文为 `code`、`message`、`facts`，与 GraphQL 相同。
- **意外错误**：返回协议错误「服务内部错误」，细节只写入服务端日志。

## 等待人处理

`question_get` 和 `delivery_get` 接受 `wait: true`。对方尚未处理且客户端支持 [Tasks](https://modelcontextprotocol.io/extensions/tasks/overview) 时返回任务，客户端约每 10 秒查一次，答复或验收后得到与直接调用相同的结果。已有结果或客户端不支持时立即返回当前状态。

任务编号由查询名和对象 ID 组成，每次从数据库读取状态，服务重启不影响等待。取消只表示不再等，不撤回提问或交付。

## Skills

`src/mcp/skills/` 随服务下发，客户端无需安装。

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

stdio 可用环境变量 `SIGNAL_SESSION`、`SIGNAL_SESSION_NAME` 指定会话标识和名称。其他客户端用 HTTP 时，发送 `Signal-Session` 请求头，或由 Agent 在每次调用中填写同一个 `session`。

### 从 Planear 改名

产品原名 Planear。旧的 `PLANEAR_*` 环境变量、`Planear-Session` 请求头、已有令牌、网页登录和 `planear.db` 都继续有效。需要手动改的只有：

- 命令 `npm run planear` 改为 `npm run signal`。
- 客户端配置里的服务名 `planear` 改为 `signal`，Skills 才会显示为 `/signal:work`。
- 自己写的脚本若读取事件错误中的 `planearCode` 或工具元数据 `planear/domain`，改为 `signalCode`、`signal/domain`。

## 验证情况

2026-12-30 用 Claude Code 2.1.358（stdio）和 Codex 0.180.0（HTTP）连接真实服务，各自领取任务并查回本会话的领取，会话标识均正确。两者的模型由本机假服务代替，因此没有验证真实模型是否会按说明工作，也没有用 Claude Code 验证事件推送。

同日用 Claude Code 2.1.358 核对工具载入：主线的 9 个工具直接可见，其余按需搜索。等待、Skills 和资源用官方 SDK 客户端验证。Claude Code 在自定义模型地址下不启用 MCP Skills，`/signal:work` 因此尚未在 Claude Code 中实际运行过。它还要求 2.1.331 以上版本，团队和企业账号须由管理员开启，见[使用条件](https://code.claude.com/docs/en/mcp#where-mcp-skills-are-supported)。
