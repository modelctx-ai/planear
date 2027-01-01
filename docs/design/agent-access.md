# Agent 接入与鉴权契约

[返回首页](../../README.md) · [接入说明](../connect.md) · [账号契约](accounts.md) · [MCP 工具](../mcp-tools.md)

## 决定

1. **接入只需要一个网址。** 客户端打开浏览器，人登录后选一个 Agent 身份并允许，与 Linear 的 MCP 相同。用的是 OAuth 2.1 授权码加 PKCE，Claude Code、Codex 和 Claude 网页版都支持。令牌方式照旧，给没有浏览器的环境用。
2. **只能交出 Agent 的身份，不能交出人的。** 否则模型能以人的名义答复提问和验收。
3. **换到的就是普通令牌**，不过期、可撤销，出现在该 Agent 的令牌列表里，名称是客户端名。规范建议短期令牌加刷新，这里没做：会多一套轮换，而现有令牌本来就不过期。
4. **点「允许」时什么都不建，客户端来换令牌时才建。** 中途放弃不会留下没人用的 Agent 或令牌。
5. **不存客户端登记信息，直接编进 `client_id`。** 登记不需要身份，存库会让公网上的任何人写入数据；把关靠授权页上由人核对。
6. **不支持用网址作 `client_id`（CIMD）**，虽然规范更推荐：要由服务去抓取陌生网址。等有客户端只支持它时再加。
7. **没有细分的权限范围。** Agent 本来就能读写整个工作空间。
8. **接入说明由服务在 `/connect.md` 公开提供**，即 [connect.md](../connect.md)，示例地址换成访问者所用的，Agent 读它就能接入自己。

## 数据

- 授权码只在内存中，10 分钟内用一次，无论成败都作废；重启后重新登录即可。
- 返回地址只接受 HTTPS、本机 HTTP 和应用自己的协议（如 `cursor://`），须与登记的一致；本机地址的端口可以不同。会被当成脚本执行的协议一律拒绝。

## 联动

- 换令牌执行 `member.create` 或 `credential.create`，操作者是点「允许」的人，事件、权限检查都沿用。那次登录在此之前被撤销则失败。
- 停用 Agent 或撤销令牌后，客户端下一次调用得到 401 并提示重新登录。

## 动作

| 地址 | 谁 | 说明与错误 |
| --- | --- | --- |
| `/mcp` 返回 401 | 任何人 | `WWW-Authenticate` 指向下一行的地址，正文指向 `/connect.md` |
| `GET /.well-known/oauth-protected-resource`、`oauth-authorization-server` | 任何人 | 地址按请求的 `Host` 和 `X-Forwarded-Proto` 生成。其余 `/.well-known/*` 为 404 |
| `POST /oauth/register` | 任何人 | 返回地址不合格为 `invalid_redirect_uri` |
| `/authorize` | 人 | 网页，未登录时先登录 |
| `POST /oauth/preview`、`/oauth/decide` | 网页上登录的人 | 跨站为 403；参数与登记不符、Agent 已停用、标识重复为 400。拒绝时客户端得到 `access_denied` |
| `POST /oauth/token` | 持有授权码和校验码的客户端 | 无效、过期、用过为 `invalid_grant` |
| `POST /oauth/revoke` | 持有令牌的客户端 | 退出登录时作废自己的令牌，总是返回 200，不写事件 |
