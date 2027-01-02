# 代码结构

[返回首页](../README.md) · [协作对象与操作](operations.md)

TypeScript 运行在 Node.js 22.18 以上，直接执行源码，无需构建。数据库为 SQLite，经 Kysely 访问。图谱的 Cypher 查询由嵌入式引擎 Relate 在内存中执行，见[图谱契约](design/graph.md)。

```text
src/contract/   操作与查询的入参、返回、错误码、事件、筛选条件、能力分域
src/db/         表结构与迁移
src/core/       业务规则，index.ts 是唯一入口
  service.ts    执行操作与查询：校验、写事务、幂等、返回
  read/         读取
  ops/          操作；多个对象共用的步骤在 ops/shared/
  filter/       筛选条件编译、排序与分页，见 design/filter.md
src/files/      附件内容的存储：本地目录与 S3，见 design/files.md
src/graphql/    GraphQL 接口
src/mcp/        MCP 工具、等待、Skills 与资源，约定见 mcp-tools.md
src/events/     视图进出、增量读取与订阅，见 design/events.md
src/links/      查询外部链接的标题，见 design/links.md
src/server/     进程入口、HTTP、注册与登录、客户端授权、凭据认证、附件下载、图谱导入与网页文件
web/            网页，见 web.md
```

依赖方向：`graphql`、`mcp`、`events`、`files`、`links`、`server` → `core` → `db` → `contract`。反向引用、绕过 `core/index.ts` 和循环引用会使 `test/architecture.test.ts` 失败。

一个对象的代码按同名文件分在三处，如里程碑：

| 文件 | 内容 |
| --- | --- |
| `contract/milestone.ts` | 操作与查询的定义，在 `contract/operations.ts` 汇总 |
| `core/read/milestone.ts` | 读出对象的函数与 `milestoneReaders`，在 `core/read/index.ts` 汇总 |
| `core/ops/milestone.ts` | `milestoneOps`，在 `core/ops/index.ts` 汇总 |

## 约定

- 接口层只调用 `SignalService` 的 `execute` 和 `query`，遍历 `operations`、`queries` 生成接口，不写业务规则，不直接改表。MCP 的工具清单固定，新操作经 `signal_find` 查到，不要为它另加工具，见 [MCP 工具](mcp-tools.md#新增功能时)。
- 注册、登录与密码在 `core/accounts.ts`，不经 `execute`：那时还没有操作者，密码也不能写进幂等记录。
- Agent 的每次调用经 `record` 交给 `core/traces.ts` 记成轨迹。新增接口入口时同样要记，见 [轨迹契约](design/traces.md)。
- `Actor` 由认证层给出。成员身份来自凭据，不能来自参数。人的会话标识固定为 `web`。
- `contract/index.ts` 导出的 zod 结构会以导出名成为 GraphQL 类型名，改名就是改接口。只在契约内部共用的放在 `contract/results.ts`，不从 `index.ts` 导出。
- 事件的 `payload` 和错误的 `facts` 按类型写在 `src/contract/events.ts`、`errors.ts`，新增一种时先在那里定义结构。
- 给人和 Agent 看的文字写成 `tr("中文", "English")`，服务端在 `src/contract/locale.ts`，网页在 `web/src/lib/i18n.ts`。遗漏英文会使 `test/locale.test.ts` 失败。只进日志的 `new Error` 用中文。
- 报错在请求期间确定语言，不要存成模块级常量；zod 的提示写成 `{ error: () => tr(…) }`。工具与参数说明在启动时确定。
- 网页只从 `src/contract` 引入类型。需要运行的代码放在不依赖 Node 的单独文件里直接引入，如 `day.ts`。
- 业务拒绝抛出 `SignalError`，接口层原样返回 `code`、`message`、`facts`。
- 一次操作是一个写事务。业务数据和 `event` 记录一起提交，`seq` 与提交顺序一致，可作游标。
- 依赖是否满足、是否可领取只在数据库视图 `dependency_fact` 和 `issue_fact` 中判断，其他代码读取结果。
- 写入正文的操作调用 `core/ops/shared/publish.ts`，由它处理提及、引用、关注和收件箱。
- 新增迁移时在 `src/db/migrations/` 加一个文件，不改已合并的迁移。
- 只用 SQLite 和 PostgreSQL 都支持的 SQL。迁往 PG 时替换 `src/db/open.ts` 的驱动和写事务的加锁方式。

`test/e2e/` 启动真实进程，混用 GraphQL、HTTP MCP 和 stdio MCP 走完整流程。

## 命令

```sh
npm ci
npm run check
npm run build       # 网页，输出到 dist/web，由服务进程提供
npm run test:web    # 真实浏览器，须先 build；CHROMIUM_PATH 指定浏览器，默认用系统 Chrome
npm run signal -- member create lead --kind human
npm start
```

创建成员时显示令牌。请求格式见 [GraphQL 与服务入口](graphql.md)。
