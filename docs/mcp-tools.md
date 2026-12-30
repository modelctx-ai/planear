# MCP 工具

[返回首页](../README.md) · [操作表](operations.md#4-操作表) · [MCP 与事件](mcp-events.md) · [代码结构](architecture.md)

## 决定

- 每个操作和查询对应一个工具，由 `src/contract/operations.ts` 生成，新增操作自动出现。点号换成下划线，如 `issue.claim_next` 为 `issue_claim_next`，因为模型接口的工具名不允许点号。
- 会话标识依次取自请求头或环境变量、Codex 随调用发送的 `_meta`、参数 `session`。都没有时拒绝调用并提示补上，不会替客户端编一个，否则同一 Agent 的两次调用会被当成两个会话。
- 返回 Issue 的分页列表默认只带编号、标题、项目、状态、优先级、标签、经办人、是否阻塞、最近活动时间和版本，用 `fields` 改选。GraphQL 本来就能选字段，所以只在 MCP 处理。
- 未知参数返回 `invalid_input`，不会忽略。忽略会让拼错的参数看起来已生效。
- stdio 进程直接打开数据库，适合与服务端在同一台机器。跨机器用 HTTP。撤销令牌后，已运行的进程下一次调用即被拒绝。

## 动作

- **输入**：操作自身的入参，加上写操作可选的 `idempotencyKey`、`readUpTo`。`delivery_submit` 的 `readUpTo` 同时用于交付检查和确认已读。
- **成功**：写操作返回 `data`、`commitId`、`position`、`notices`，查询返回 `data`、`position`。
- **业务拒绝**：结果带 `isError`，正文为 `code`、`message`、`facts`，与 GraphQL 相同。
- **意外错误**：返回协议错误「服务内部错误」，细节只写入服务端日志。

## 接入

Claude Code 用 stdio 时会把会话标识交给子进程，无需配置：

```json
{
  "mcpServers": {
    "planear": {
      "command": "node",
      "args": ["/path/to/planear/src/server/main.ts", "mcp"],
      "env": { "PLANEAR_DB": "/path/to/planear.db", "PLANEAR_TOKEN": "${PLANEAR_TOKEN}" }
    }
  }
}
```

Codex 用 HTTP，会话标识随每次调用自动发送：

```toml
[mcp_servers.planear]
url = "http://localhost:4000/mcp"
bearer_token_env_var = "PLANEAR_TOKEN"
```

stdio 可用环境变量 `PLANEAR_SESSION`、`PLANEAR_SESSION_NAME` 指定会话标识和名称。其他客户端用 HTTP 时，发送 `Planear-Session` 请求头，或由 Agent 在每次调用中填写同一个 `session`。

## 验证情况

2026-12-30 用 Claude Code 2.1.358（stdio）和 Codex 0.180.0（HTTP）连接真实服务，各自领取任务并查回本会话的领取，会话标识均正确。两者的模型由本机假服务代替，因此没有验证真实模型是否会按说明工作，也没有用 Claude Code 验证事件推送。
