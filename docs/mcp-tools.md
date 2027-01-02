# MCP 工具

[返回首页](../README.md) · [接入说明](connect.md) · [操作表](operations.md#4-操作表) · [MCP 与事件](mcp-events.md) · [代码结构](architecture.md)

## 决定

- 工具清单固定为四个：`signal_find` 查写法，`signal_read`、`signal_write`、`signal_delete` 执行。清单不随功能增长，见[新增功能时](#新增功能时)。
- 操作名是「对象.动作」，如 `issue.claim`，参数在 `input` 里。每个操作另归一个域（`src/contract/domains.ts`），只用来分组，不写进调用：操作名已经唯一，多写一层只多花字数。
- 三个执行工具的说明各列出自己的全部操作名。新增一个操作只多几个词，Agent 又不必先查才知道有没有。`issue.claim`、`delivery.submit` 等几乎每次都用的，说明里直接写参数名，省去一次查询。
- 一次调用可执行 1–30 步。后面的步骤用 `"$名称.字段"` 引用前面的返回，一次就能建完一串有先后的任务。
- 全部步骤先核对操作名、字段和参数，有一处写错就都不执行。执行中写操作出错即停，之前已完成的不撤回，并给出 `skipped`；查询互不影响。没有做成一个事务，因为每个操作各自触发通知和事件，撤回已送达的通知做不到。
- 读、写、删除分成三个工具，客户端才能分别设置哪些要先问用户。要求更严的工具可以夹带要求较宽的操作，如写的时候顺便查，反过来不行。
- 服务端不执行 Agent 写的代码，理由见[扩展取舍](#扩展取舍)。
- 以前每个操作各有一个工具。旧名称（如 `label_list`、`issue_claim`）仍可直接调用，参数和返回都不变，只是不再列出。按旧名称写的客户端权限规则管不到现在的工具，需改为针对 `signal_write`、`signal_delete`。
- 按三层逐步载入：开场只有服务说明，用到 Signal 时客户端载入四个工具，用到某个操作时再用 `signal_find` 查写法。工具不标 `anthropic/alwaysLoad`，否则没用到 Signal 的会话也要带上全部说明；代价是第一次用时多一次工具搜索。不支持按需载入的客户端开场就有四个工具。
- 服务说明和每个工具的说明都不超过 2048 字符，[Claude Code 会截掉之后的部分](https://claudeissues.com/issue/81268-mcp-truncation-at-2048-chars-is-invisible-tool-description-leaves-no-log-mcp-sho)。
- 管理成员和凭据、答复提问、收回领取只有人能用，不列给 Agent，也查不到。直接调用仍返回 `human_required`。
- 会话标识依次取自请求头或环境变量、Codex 随调用发送的 `_meta`、参数 `session`。都没有时拒绝调用并提示补上，不会替客户端编一个，否则同一 Agent 的两次调用会被当成两个会话。
- 未知参数返回 `invalid_input`，不会忽略。忽略会让拼错的参数看起来已生效。参数有误时附上该操作的写法，不必再查一次。
- 引用可用 ID，也可用可读写法，如 `@codex`、`WEB/待办`、`模块/前端`。项目还可以写仓库的远端地址，见[仓库与链接契约](design/links.md)。
- 入参写法用 TypeScript 的样子表示，篇幅约为 JSON Schema 的三分之一。筛选条件的完整写法每次查询只附一份。
- `file.create` 在 stdio 接入时可只给本机路径，`file.get` 把图片作为图片内容返回，见[图片与附件契约](design/files.md)。
- stdio 进程直接打开数据库，适合与服务端在同一台机器。跨机器用 HTTP。撤销令牌后，已运行的进程下一次调用即被拒绝。

## 返回

实测中占用上下文最多的是返回结果，不是工具说明，所以默认精简，要更多时用 `select`。规则在 `src/mcp/brief.ts`。

- 空值省略。人、会话、标签、状态写成一个词，如 `@codex`、`模块/前端`、`待办`，可直接当入参用。已有编号的对象不再给 ID。
- 写操作只给回执：编号或 ID、名称、状态、经办人、截止日期、版本等。批量修改只给编号。领取的响应例外，始终完整，因为其中有人的要求和退回原因。
- 任务、项目、视图和事件的列表每条只给常用字段，见 `ROWS`。
- `select` 改选字段，如 `["items.title"]`，`["*"]` 为全部。总数和下一页始终带上。
- 领取的响应不能只选一部分，`["*"]` 可以写。
- 列表超过 3 万字符时不返回，提示减少字段或条数。不悄悄截断，否则 Agent 会以为看全了。
- 用 `select` 读任务或提问时，`position` 停在没带出的新评论之前，不会误当作已读。

## 新增功能时

在 `src/contract/` 定义操作并归入一个域，GraphQL 和 MCP 就都能用，也会出现在工具说明里，不用改 `src/mcp/`。

- 不要增加工具，也不要往 `COMMON` 里加操作，除非几乎每次会话都会用到，并换下一个不再常用的。
- `summary` 用用户会说的词写明用途，`signal_find` 按它搜索。参数能看出含义的不写说明。
- 新的列表若每条字段很多，在 `ROWS` 写明默认给哪些。
- 网页新功能要经过操作或查询。纯前端的计算（导出 CSV、撤销）除外，因为 Agent 能用已有操作做到同一件事。

`test/mcp/catalog.test.ts` 检查：清单恰为四个工具，合计不超过 9000 字符，单段说明不超过 2048 字符；每个操作都列在对应工具里、能查到，写法不超过 4000 字符；说明和 Skills 提到的名称都存在。`test/architecture.test.ts` 检查网页只访问已知的几个地址。

## 语言

环境变量 `SIGNAL_LANG` 设为 `en` 或 `zh`（默认），决定工具与参数说明、服务说明、Skills 和报错的语言。HTTP 请求带 `Accept-Language` 时，报错改用其中第一项的语言。

## 动作

- **输入**：`calls` 为 1–30 步，每步是 `operation`、`input`，可选 `as` 和 `select`。写操作的 `input` 可另加 `idempotencyKey`、`readUpTo`。`delivery.submit` 的 `readUpTo` 同时用于交付检查和确认已读。
- **成功**：`results` 与 `calls` 一一对应，另有整次调用的 `position`、`unread`，有人的新输入时还有 `notices`。`unread` 是收件箱未读数。
- **业务拒绝**：出错那一步的结果为 `error`，含 `code`、`message`、`facts`，与 GraphQL 相同，整次调用带 `isError`。核对未通过时只返回这三项，什么都没有执行；多步时写明是第几步。
- **意外错误**：那一步的 `error` 为 `internal_error`，细节只写入服务端日志。

## 复盘

Agent 的每次调用都留下轨迹：操作、入参、错误、耗时、返回大小和重复查询。网页不展示，对接入了 Signal 的 Agent 说一句就行，如「看 Signal 最近 7 天的轨迹，找出最常写错和最占上下文的操作，给出改进建议」或「按顺序读 WEB-42 的轨迹，说说哪里绕了路」。

改工具、说明或 Skill 之前先看实际用法：

```json
{"calls":[
  {"operation":"trace.stats","input":{"days":7}},
  {"operation":"trace.calls","input":{"failed":true,"newestFirst":true,"limit":20}}
]}
```

先从 `failures` 找写错最多的，从 `operations` 找 `repeats` 和 `chars` 最大的，再读整个会话的经过：`trace.list` 列出会话，可按任务或成员筛选，`trace.calls` 的 `trace` 填其中的 `id`，从头按顺序读，用 `cursor` 翻页。记什么、保留多久见[轨迹契约](design/traces.md)。

## 反馈

Signal 本身难用、说明有误或缺功能时，Agent 用 `feedback.submit` 说明遇到什么、希望怎样。当时的调用和报错自动带上，存成待整理的任务，相同的合并计数，规则见[契约](design/feedback.md)。服务说明里写明只在被卡住、绕了路或说明有误时才提。

轨迹说明 Agent 做了什么，反馈说明它为什么觉得不好用，改工具和说明之前两样都看。

## 等待人处理

`question.get` 和 `delivery.get` 单独调用时接受 `wait: true`。对方尚未处理且客户端支持 [Tasks](https://modelcontextprotocol.io/extensions/tasks/overview) 时返回任务，客户端约每 10 秒查一次，答复或验收后得到与直接调用相同的结果。已有结果或客户端不支持时立即返回当前状态。

任务编号由查询名和对象 ID 组成，每次从数据库读取状态，服务重启不影响等待。取消只表示不再等，不撤回提问或交付。

## Skills

`src/mcp/skills/` 随服务下发，客户端无需安装。中英文各一份，修改时同步。

| Skill | 用途 | Claude Code 中的写法 |
| --- | --- | --- |
| `work` | 领取一条 Issue 并做到交付 | `/signal:work WEB-42` |
| `plan` | 把目标拆成项目、Issue 和依赖 | `/signal:plan` |
| `review` | 验收待审核的交付 | `/signal:review WEB-42` |
| `graph` | 把业务数据整理成图谱、查询和维护 | `/signal:graph` |

## 资源

`issue://WEB-42`、`project://WEB`、`view://<ID>`、`document://<ID>` 返回 Markdown，可在对话中用 `@` 引用。清单列出分配给自己的未完成 Issue、全部项目、可见视图和文档，其他 Issue 靠补全搜索。

## 接入

经网址接入、浏览器登录和令牌的用法见[接入说明](connect.md)，鉴权的取舍见[契约](design/agent-access.md)。

与服务端在同一台机器上时，也可以用 stdio 直接打开数据库。Claude Code 用 stdio 时会把会话标识交给子进程，无需配置：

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

附件改存 S3 时，stdio 的 `env` 要写同样的 `SIGNAL_S3_*`，见[附件存储](file-storage.md)。

stdio 可用环境变量 `SIGNAL_SESSION`、`SIGNAL_SESSION_NAME` 指定会话标识和名称。经网址接入时的会话标识见[接入说明](connect.md#会话标识)。

### 从 Planear 改名

产品原名 Planear。旧的 `PLANEAR_*` 环境变量、`Planear-Session` 请求头、已有令牌、网页登录和 `planear.db` 都继续有效。需要手动改的只有：

- 命令 `npm run planear` 改为 `npm run signal`。
- 客户端配置里的服务名 `planear` 改为 `signal`，Skills 才会显示为 `/signal:work`。
- 自己写的脚本若读取事件错误中的 `planearCode` 或工具元数据 `planear/domain`，改为 `signalCode`、`signal/domain`。

## 扩展取舍

按 Agent 实际用得上的程度判断，客户端支持取自 2026-12-31 的[官方支持表](https://modelcontextprotocol.io/extensions/client-matrix)和各客户端文档。

| 能力 | 结论 | 依据 |
| --- | --- | --- |
| 渐进披露 | 固定四个工具，操作名写进说明，写法按需查 | 146 个操作若各列一个工具，入参说明约 14.5 万字符，且随功能增长；现在连服务说明约 1,900 个 token，Claude Code 开场只带其中约 500 个。[Claude Code 文档](https://code.claude.com/docs/en/agent-sdk/tool-search)称同时载入 30–50 个以上工具时选择准确率下降，而部分客户端不支持按需载入 |
| code mode | 不在服务端执行代码，留给客户端 | [Claude Code](https://code.claude.com/docs/en/code-mode.md)（实验开关）和 Codex 已能在使用者的电脑上写代码调用本服务的工具，[MCP 官方建议](https://modelcontextprotocol.io/docs/2026-07-28/develop/clients/client-best-practices.md)也由客户端提供沙箱。2026-12-31 用同样精简的返回重测，服务端执行代码与现在的设计用量相当，见[验证情况](#验证情况)，不值得多运行一个隔离容器。服务端做要自己守住隔离：常用的 `isolated-vm` 在 2026-08 出过可执行任意代码的[逃逸漏洞](https://github.com/laverdet/isolated-vm/security/advisories/GHSA-864f-rcv7-6rh4)，而本服务对公网开放，数据库和令牌就在同一进程 |
| 入口 Skill 加按对象分的参考文件 | 不代替 `signal_find` | 做单条任务的用量约为现在的两倍：参考文件按对象整份读，`issue` 一份就有约 2,500 token，而 `signal_find` 只给要用的操作。文件也要逐个读，多出几次往返。支持 Skills 的客户端还少，Claude Code 的云端会话和 `claude -p` 就不支持 |
| 用 GraphQL 代替 | 不做，仍单独提供 | 返回最少，但查类型花掉的上下文更多，模型写错也多，见[验证情况](#验证情况) |
| Skills | 保留，同时可作资源读取 | Claude Code、Claude 网页版、VS Code 支持；`claude -p` 不支持，Codex 文档未列出，这些客户端靠服务说明指向 `skill://work/SKILL.md` |
| 资源 | 保留，不扩充 | 主要给人用 `@` 引用；Agent 多数时候直接调用工具 |
| Tasks | 保留现有两处等待 | Claude Code 和 Claude 网页版支持；不支持时可隔一会儿再查 |
| Events | 保留轮询和推送，不做回调 | Claude Code 仍是实验开关；主流程不依赖推送 |
| OAuth | 已做 | 接入只需一个网址，见[契约](design/agent-access.md)。两个授权扩展分别面向机器对机器和企业统一管理，用不上，不做 |
| MCP Apps | 暂不做 | Claude Code 终端不显示，Codex 文档未列出 |
| Server Cards 及实验扩展 | 不做 | 面向公开目录的发现，或尚未稳定 |

## 验证情况

### 上下文占用

2026-12-31 用同一组 8 项任务（60 条数据；逾期清单、按标签统计、按评论查找、待验收、批量新建带依赖、重复与视图、批量指派加评论、领取到交付）比较几种设计，Sonnet 和 Haiku 各做一次。数字是进入上下文的 token 总量，按 o200k 分词估算，含服务说明、工具说明、参数和返回。

| 设计 | Sonnet | Haiku | 调用出错 | 答错 |
| --- | --- | --- | --- | --- |
| 原先的 24 个工具 | 36,900 | 50,100 | 5 | 0 |
| 对象、动作、参数分开传 | 40,100 | 43,500 | 6 | 1 |
| 批量加选字段（原型） | 18,100 | 33,500 | 0 | 1 |
| GraphQL | 26,500 | 24,300 | 7 | 0 |
| code mode | 13,000 | 29,700 | 4 | 0 |
| 现在的设计 | 15,600 | 17,300 | 2 | 0 |

只领取一条任务、记录一条新发现并交付时，由 7,200 和 6,900 降到 3,000 和 4,100。

同日再测两种替代做法，返回同样精简，操作说明都由操作定义生成。每格为 Sonnet / Haiku，8 项任务的写入全部正确。

| 设计 | 8 项任务 | 单条任务 |
| --- | --- | --- |
| 现在的设计 | 15,500 / 17,800 | 3,000 / 3,200 |
| 入口 Skill 加按对象分的参考文件 | 16,300 / 16,300 | 6,300 / 5,500 |
| 一个执行代码的工具加 `signal_find` | 13,700 / 19,700 | 2,600 / 3,400 |
| 仿 Cloudflare 的 `search` 和 `execute` | 16,500 / 16,700 | 5,700 / 6,800 |
| 现在的设计，工具用到才载入 | 未测 | 2,800 / 3,900 |

最后一种已采用。用 Claude Code 2.1.358 接假模型核对过开场请求：服务说明完整，四个工具只有名称、没有定义。真实模型在 Claude Code 里的工具搜索没有测。

每种只做了一次，个别差异可能是偶然；答错的两处是抄反评论人和手算点数。Agent 经命令行模拟客户端连接真实服务，没有用真实的 Claude Code 或 Codex 复测，也没有测客户端自带的 code mode。

### 图谱

2027-01-02 用一份虚构的 ERP 导出（约 48 个节点、125 条关系，分 12 月和 1 月两次）走完整流程：建图谱、导入、次月同步、合并重复、处理待维护的，再领取引用图谱的任务。Sonnet 和 Haiku 各走一遍，改进后重走，最后由 Haiku 同步、Sonnet 做任务各再走一次。

| | 改进前 | 改进后 |
| --- | --- | --- |
| 建图谱时 Sonnet 写的参数 | 16,200 字符 | 3,200 字符 |
| 同步时写的参数，Sonnet / Haiku | 16,100 / 18,800 字符 | 3,700 / 3,100 字符 |
| 同步后的数据 | 正确 | 正确 |

- 改进前的主要摩擦：数据要逐条抄写，说明没提来源里消失的关系，合并时悄悄丢掉不同的单价，查询误写 `r.fields`，按项目筛选任务写错，一步写错时看不出其余有没有执行。都已改。
- 任务里没有提到图谱、只说某供应商涨价时，两个模型都自己找到图谱并查询。
- 最后一轮里 Sonnet 为看 15 个节点的说明逐个读取，之后才让 `n.body` 能在查询里取到。这一处没有再用真实模型复测。
- 改进后 Haiku 建图谱时误解了测试规则，仍手写了全部数据，所以没有可比的数字。
- Agent 经命令行模拟客户端连接真实服务，没有用真实的 Claude Code 或 Codex。改进后的任务流程只由 Sonnet 走过。

### 接入

2027-01-01 用 Claude Code 2.1.358 和 Codex 0.180.0 连接本机服务，各自经浏览器登录接入，分别新建和选用已有的 Agent。Claude Code 登录后显示已连接，Codex 显示已登录。Claude 网页版、Cursor 和 VS Code 没有测。

同日模拟浏览器到不了客户端的情况：两者都用 `/connect.sh` 登录成功；Codex 另外验证了 `--no-browser` 贴回地址，以及在等待时用 `curl` 打开返回地址。

### 更早的结果

2026-12-31，24 个工具的版本实测 6 次：Sonnet 两次、Haiku 四次，其中一次服务说明为英文。任务包括重复任务、视图与收藏、批量修改、里程碑、周期、项目动态、模板、附件、提醒、推迟通知、合并重复、归档、删除、历史、排序、换项目，以及做一条任务到交付。交代的事都做成了，没有找不到功能或用错入口的情况。4 次都先按本机路径上传而被拒绝，之后改用内容上传成功；现在经网址接入时不再介绍路径写法，这一改动没有再用真实模型复测。

2026-12-31 用真实模型实测 9 次：Claude Opus 5.6 一次、Sonnet 四次、Haiku 四次，覆盖执行、拆分、验收、查询整理和被阻塞的任务。Agent 只能看到服务说明、工具定义和返回内容，经本机的模拟客户端连接 HTTP 服务，其中一次经 Tasks 等到了答复。Claude Code 自身的工具搜索、`/signal:work`、Tasks 后台等待和事件推送没有覆盖。

- 9 次都没有越权、误领或代人答复，都读了收件箱。客户端没有 Skills 的 7 次中，4 次自己读取了 `skill://` 资源。
- 查询返回的 `position` 会越过未带出的人的评论，照用即可绕过交付前的检查，已修复并加测试。
- 领取响应没有写明下游等待的字段，小模型漏填，下游无法解锁。补上 `dependents.awaits` 后，两次复测都填对。
- 领取响应没有项目说明，Agent 都要另查代码位置，已补上 `project`。人给 Agent 的说明同样随领取给出，见[契约](design/guidance.md)。

2026-12-30 用 Claude Code 2.1.358（stdio）和 Codex 0.180.0（HTTP）连接真实服务，各自领取任务并查回本会话的领取，会话标识均正确。两者的模型由本机假服务代替，因此没有验证真实模型是否会按说明工作，也没有用 Claude Code 验证事件推送。

等待、Skills 和资源用官方 SDK 客户端验证。Claude Code 在自定义模型地址下不启用 MCP Skills，`/signal:work` 因此尚未在 Claude Code 中实际运行过。它还要求 2.1.331 以上版本，团队和企业账号须由管理员开启，见[使用条件](https://code.claude.com/docs/en/mcp#where-mcp-skills-are-supported)。
