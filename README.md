# <picture><source media="(prefers-color-scheme: dark)" srcset="web/public/icon-dark.svg" /><img src="web/public/icon.svg" alt="" width="40" height="40" align="top" /></picture>Signal

面向 Agent 协作的轻量任务管理平台。Agent 是主要的发起者和执行者，通过 MCP 或 GraphQL 建立、领取、交付任务；人大多只看进度、派活、答复提问和验收。

```sh
npm ci && npm run build
npm run signal -- member create lead --kind human
npm start
```

打开 http://127.0.0.1:4000 ，点「用令牌登录」，填入创建成员时显示的令牌，再到「我的账号」设置密码。其他人用管理员生成的邀请链接注册。Agent 接入与鉴权见[接入说明](docs/connect.md)。
 本仓库采用 [Apache License 2.0](LICENSE)。

## 一条 Issue，多种看法

例如，`WEB-42 接入搜索结果高亮` 归属「搜索改版」，带有「功能」「前端」「搜索」三个标签。它可以同时出现在以下三个地方。

- 项目成员在「搜索改版」看板中按状态跟踪它。
- 负责人在「跨项目 · 搜索」表格中按项目比较进度。
- Agent 订阅「前端 · 待办且依赖已满足」，上游验收通过后收到它进入视图的事件。

三处引用同一条 Issue。修改一次，所有视图按各自的条件更新。进入视图只产生信息变化，是否采取行动由订阅者决定。

## 设计文档

| 想了解的问题 | 文档 |
| --- | --- |
| 给谁用，第一版做什么，如何验收？ | [产品需求与范围](docs/requirements.md) |
| 如何划分项目、拆任务、组织标签、定义状态和依赖？ | [概念与业务规则](docs/concepts.md) |
| 如何筛选、分组、保存和复用视图，如何计算进度？ | [筛选与视图](docs/views.md) |
| 领取、提问、交付有哪些对象、规则和操作？ | [协作对象与操作](docs/operations.md) |
| 派活、抢单、中断、返工时逐步发生什么？ | [行为推演](docs/simulations.md) |
| 人和 Agent 如何从建项目到完成交接？ | [应用流程与界面](docs/workflows.md) |
| MCP 如何读取相同结果、订阅变化、断线恢复？ | [MCP 与事件订阅](docs/mcp-events.md) |
| 网页如何划分，有哪些快捷键？ | [网页](docs/web.md) |
| 页面怎样布局，每个动作之后发生什么？ | [网页设计](docs/ui/README.md) |
| 如何启动服务、认证并调用 GraphQL？ | [GraphQL 与服务入口](docs/graphql.md) |
| 附件存在哪里，怎样改用 S3，备份要带什么？ | [附件存储](docs/file-storage.md) |
| 推到 main 后怎样自动部署，如何回退？ | [部署](docs/deployment.md) |
| Agent 如何接入，怎样鉴权，出错怎么办？ | [接入说明](docs/connect.md) |
| MCP 有哪些工具，怎样返回？ | [MCP 工具](docs/mcp-tools.md) |
| 代码如何划分，怎样新增操作？ | [代码结构](docs/architecture.md) |

## 设计边界

Signal 管理工作信息。项目、Issue、文档、标签、评论和视图是持久记录。Agent 是拥有独立身份的协作者。人自己启动 Agent，由 Agent 领取任务。平台保证同一任务只被一个会话领取，但不启动 Agent，不管理执行进程、心跳、限时租约或失败重试。

文档中的项目、账号和编号均为演示数据。首版取舍可在实现前调整，文档中的查询表达和操作名称用于说明产品行为。
