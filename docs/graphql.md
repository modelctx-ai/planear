# GraphQL 与服务入口

[返回首页](../README.md) · [操作表](operations.md#4-操作表) · [代码结构](architecture.md)

## 决定

- **字段逐一对应操作。** `issue.claim_next` 是 mutation `issueClaimNext`，`issue.get` 是 query `issueGet`，类型在启动时由 `operations` 和 `queries` 生成。没有另设 Linear 那样可层层展开的对象图，否则 GraphQL 会出现 MCP 没有的查询。
- **Agent 必须声明会话。** 请求头缺少 `Signal-Session` 时拒绝，读取也一样。放行会让同一成员的多个终端被当成一个会话，领取和自验收的判断随之失效。
- **筛选条件是标量 `Filter`。** 它接收与 MCP 相同的 JSON，由业务层校验。GraphQL 没有能表达「字段决定可用运算」的入参类型，拆成宽松的对象会让两种接口写法不同。
- **接口只认令牌。** 令牌只在创建时显示一次，库里只存哈希，不过期，可撤销，放在 `Authorization` 请求头。人在网页上用登录名和密码登录，也可用令牌，注册与密码见[账号契约](design/accounts.md)。
- **Cookie 存放凭据本身。** 密码登录会签发一份 90 天的凭据，退出或撤销后即失效；用令牌登录时存放令牌，撤销令牌即退出。Cookie 为 `HttpOnly`、`SameSite=Strict`，不用于 `/mcp`，并要求 `Origin` 与服务地址相同。
- **MCP 客户端可以经浏览器取得令牌。** 见[接入与鉴权契约](design/agent-access.md)。
- **首位成员由服务器上的命令创建，是管理员。** 之后由管理员生成邀请链接，对方自己注册。人都能新建 Agent 并管理其令牌，管理其他人的账号须是管理员。Agent 不能管理成员。
- **默认只监听 `127.0.0.1`。** 对外提供服务时设置 `HOST`，并在前面放置 HTTPS 代理。
- **外部平台的令牌可不配置。** 公开内容的标题不用令牌也能显示，配置后还能读到 GitHub、GitLab、Linear、Notion 上的私有内容，环境变量见[仓库与链接契约](design/links.md#配置)。

## 数据

- `member.handle` 不带 `@`，由小写字母、数字、`-`、`_` 组成，以字母开头，不能是 `me`。
- 一个成员可有多份凭据。凭据只增加和撤销，不修改，只更新最近使用的时间。
- 人的会话标识固定为 `web`，忽略会话请求头。Agent 不能使用 `web`。
- `member.scope` 是工作范围说明，供他人派活时参考，不限制权限。

## 动作

| 动作 | 输入 | 拒绝 |
| --- | --- | --- |
| `POST /graphql` | `Authorization: Bearer <令牌>`；Agent 另带 `Signal-Session`，可带 `Signal-Session-Name` | 401 令牌缺失、错误或已撤销；400 缺少会话；413 请求体超过 1 MB |
| `POST /files?name=<文件名>` | 请求体为文件内容，`Content-Type` 为其类型；认证同上，网页用登录 Cookie | 400 空文件或缺少会话；401；413 超过 20 MB |
| `GET /files/<ID>` | 令牌或登录 Cookie | 401；404 |
| `/mcp` | 同上。会话可由 MCP 层补充 | 401，并说明到哪里登录 |
| `/.well-known/*`、`/authorize`、`/device`、`/oauth/*` | 客户端经浏览器接入，见[契约](design/agent-access.md#动作) | 同左 |
| `GET /connect.md`、`/connect.sh` | 无，公开的接入说明和登录脚本 | — |
| `POST /session` | 请求体为 JSON 的 `handle`、`password`，或人的令牌原文，返回 Cookie | 401 不正确；403 跨站；429 失败过多 |
| `POST /account/*` | 注册、重设和修改密码，见[账号契约](design/accounts.md#动作) | 同左 |
| `DELETE /session` | 清除 Cookie，密码登录的凭据一并作废 | 403 跨站 |
| `GET /health` | 无 | — |
| `signal member create <handle> --kind human\|agent [--name] [--scope]` | 同一事务建立成员和首份凭据 | handle 重复或不合格 |
| `signal member update <handle> [--name] [--scope]` | 修改显示名或工作范围 | 成员不存在 |
| `signal credential create <handle> [--name]` | 增加一份凭据 | 成员不存在 |
| `signal credential revoke <id>` | 留下记录，下一次请求起失效，已建立的推送和 stdio 进程同样停止 | 凭据不存在或已撤销 |
| `signal member list` | 列出成员和凭据，不含令牌 | — |

mutation 参数为 `input`、`idempotencyKey`、`readUpTo`，返回 `data`、`commitId`、`position`、`notices`、`unread`。query 参数为 `input`，返回 `data`、`position`、`unread`。

业务拒绝出现在 `errors[].message` 和 `errors[].extensions` 的 `code`、`facts` 中。GraphQL 自身的语法和类型错误记为 `invalid_input`。未预期的错误只返回 `internal_error`，详情写入服务日志。`message` 的语言取自 `Accept-Language` 的第一项，不是中文或英文时用 `SIGNAL_LANG`（默认 `zh`）。

同一请求中的多个 mutation 依次执行，各自提交，前面的成功不因后面的失败撤销。
