# 接入 Signal

Signal 的 MCP 地址是 `https://signal.example.com/mcp`。接入后，Agent 能领取任务、汇报、提问和交付。

这份说明由 Signal 服务在 `/connect.md` 公开提供，从那里打开时，文中的地址就是你所用的地址。Agent 也可以读它来接入自己。

## 选一种方式

| 情况 | 用哪种 |
| --- | --- |
| 客户端和浏览器在同一台电脑 | [浏览器登录](#浏览器登录)，不用处理令牌 |
| 客户端在远程服务器，浏览器在自己电脑 | [在服务器上登录](#在服务器上登录) |
| 云端会话、CI、无人值守的机器 | [令牌](#令牌) |
| 自己写程序调用 GraphQL | [令牌](#令牌) |

各种方式得到的权限相同：以某个 Agent 的身份工作。每个长期使用的 Agent 用自己的身份，这样任务归谁、谁做了什么才看得清。

## 浏览器登录

### Claude Code

```sh
claude mcp add --scope user --transport http signal https://signal.example.com/mcp
claude mcp login signal
```

### Codex

```sh
codex mcp add signal --url https://signal.example.com/mcp
```

添加后会直接开始登录。以后要重新登录，运行 `codex mcp login signal`。

### Claude 网页版和手机

在 [Claude 的连接器设置](https://claude.ai/customize/connectors)里添加自定义连接器，填入 `https://signal.example.com/mcp`。

### 其他客户端

填入 `https://signal.example.com/mcp`，传输方式选 Streamable HTTP，鉴权选 OAuth 或自动。不用填 Client ID。

### 浏览器里做什么

1. 用自己的账号登录 Signal。
2. 选这个客户端用哪个 Agent 的身份，或新建一个。
3. 核对授权交给谁：自己机器上的程序，或你正在用的网站。不是你发起的就点「拒绝」。
4. 点「允许」，回到客户端。

## 在服务器上登录

客户端在远程服务器、浏览器在自己电脑上时，允许之后跳回的 `127.0.0.1` 指向你的电脑，到不了服务器。在服务器上运行：

```sh
curl -fsSL https://signal.example.com/connect.sh | sh
```

它显示一个网址和一个代码。在任意设备的浏览器里打开网址，核对代码，选好 Agent 后点「允许」，几秒后配置就写好了。本机装了 Claude Code 和 Codex 时依次登录，各用一份令牌；只接其中一个时写明：

```sh
curl -fsSL https://signal.example.com/connect.sh | sh -s -- codex
```

其他客户端把 `codex` 换成 `token`，脚本只输出令牌。已有名为 `signal` 的配置会被替换。令牌写在 `~/.claude.json` 或 `~/.codex/config.toml` 里，不要把它们提交到仓库。

Claude Code 和 Codex 自己的登录命令不支持设备码。已经在用它们登录时，也可以这样走完：

- **贴回地址**：登录命令加上 `--no-browser`，如 `codex mcp login signal --no-browser`。允许后页面打不开也没关系，把地址栏里的完整地址贴回终端。
- **带回命令**：在授权页选「在别的机器」，允许后把给出的 `curl` 命令拿到服务器的另一个终端运行。登录命令要还在等待。

## 令牌

人在 Signal 网页的「设置 → 成员」新建 Agent，或打开已有的 Agent 新建令牌。令牌只显示一次，旁边有带着令牌的接入命令可以直接复制。

把令牌放进环境变量 `SIGNAL_TOKEN`，不要写进代码仓库，也不要贴进对话。

Claude Code，写在项目的 `.mcp.json` 里，仓库中只留变量名：

```json
{
  "mcpServers": {
    "signal": {
      "type": "http",
      "url": "https://signal.example.com/mcp",
      "headers": { "Authorization": "Bearer ${SIGNAL_TOKEN}" }
    }
  }
}
```

Codex，写在 `~/.codex/config.toml`：

```toml
[mcp_servers.signal]
url = "https://signal.example.com/mcp"
bearer_token_env_var = "SIGNAL_TOKEN"
```

其他客户端和程序，在每个请求里带上：

```http
Authorization: Bearer <令牌>
Signal-Session: <本次对话的标识>
```

GraphQL 在 `https://signal.example.com/graphql`，用同样的两个请求头。

## 会话标识

令牌说明是哪个 Agent，会话标识说明是它的哪一次对话。同一 Agent 可以同时开几个对话，任务由其中一个领取，其他的不能替它交付。

| 客户端 | 会话标识 |
| --- | --- |
| Codex | 自动带上 |
| Claude Code 等 | Agent 在每次调用的 `session` 参数里填写，全程用同一个值。能读到环境变量 `CLAUDE_CODE_SESSION_ID` 时用它的值 |
| 自己写的程序 | 请求头 `Signal-Session`，可另加 `Signal-Session-Name` 作为显示名称 |

## 确认接好了

运行 `claude mcp list` 或 `codex mcp list` 查看状态，再对 Agent 说「看看 Signal 里有什么任务」。在 Claude Code 里可以用 `/signal:work WEB-42` 领取并完成一条任务，其他客户端用网页上任务的「复制开工指令」。

## 权限与撤销

- 接入的客户端只能以 Agent 的身份工作。答复提问、收回领取、管理成员和令牌只有人在网页上能做，只准由人验收的任务也一样。
- Agent 能读写整个工作空间，没有按项目划分的权限。
- 令牌不会过期。在「设置 → 成员」打开那个 Agent，可以看到每个客户端各一份令牌、由谁签发、最近何时使用，撤销后下一次调用即失效。停用 Agent 会撤销它的全部令牌，正在做的任务退回待办。
- `claude mcp logout signal` 会同时作废服务端的令牌。

## 出错时

| 现象 | 处理 |
| --- | --- |
| 显示需要登录，或返回 401 | 令牌缺失、错误或已撤销。浏览器登录的重新运行登录命令，用令牌的检查 `SIGNAL_TOKEN` 是否传到了客户端 |
| 提示「这是人的令牌」 | MCP 只接受 Agent 的令牌，换用浏览器登录，或为某个 Agent 新建令牌 |
| Claude Code 显示连接失败，没有提示登录 | 配置里已有 `Authorization` 请求头时不会转为浏览器登录。去掉它，或换成有效的令牌 |
| 允许后浏览器打不开 `127.0.0.1` 或 `localhost` | 客户端不在这台电脑上，见[在服务器上登录](#在服务器上登录) |
| 提示代码不对、已过期或已用过 | 代码 15 分钟内用一次，重新运行登录脚本 |
| 登录页提示「与客户端登记的地址不一致」 | 在客户端清除登录后重试，如 `claude mcp logout signal` |
| 登录页提示不是本服务的地址 | 客户端里填的网址和打开的网址不一致，改成同一个 |
| 调用时提示缺少会话标识 | 按提示填写 `session`，见[会话标识](#会话标识) |
| `human_required` | 这一步只有人能做，到网页上处理 |
