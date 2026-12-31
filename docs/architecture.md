# 代码结构

[返回首页](../README.md) · [协作对象与操作](operations.md)

TypeScript 运行在 Node.js 22.18 以上，直接执行源码，无需构建。数据库为 SQLite，经 Kysely 访问。

```text
src/contract/   操作与查询的入参、返回、错误码、事件、筛选条件、能力分域
src/db/         表结构与迁移
src/core/       业务规则，GraphQL、MCP 和测试的唯一入口
  filter/       筛选条件编译、排序与分页，见 design/filter.md
  views/        保存视图、分组、完成率与总览，见 design/classification-and-views.md
  documents/    文档与草稿，见 design/documents-and-drafts.md
  teams/        团队、周期与项目视图，见 design/teams-and-cycles.md
  exchange/     提及、引用、讨论与收件箱，见 design/exchange.md
src/graphql/    GraphQL 接口
src/mcp/        MCP 工具、等待、Skills 与资源，约定见 mcp-tools.md
src/events/     视图进出、增量读取与订阅，见 design/events.md
src/server/     进程入口、HTTP、凭据认证、附件与网页文件
web/            网页，见 web.md
```

依赖方向：`graphql`、`mcp`、`events`、`server` → `core` → `db` → `contract`。

## 约定

- 接口层只调用 `SignalService` 的 `execute` 和 `query`，遍历 `operations`、`queries` 生成接口，不写业务规则，不直接改表。
- `Actor` 由认证层给出。成员身份来自凭据，不能来自参数。人的会话标识固定为 `web`。
- 事件的 `payload` 和错误的 `facts` 按类型写在 `src/contract/events.ts`、`errors.ts`，新增一种时先在那里定义结构。
- 给人和 Agent 看的文字写成 `tr("中文", "English")`，服务端在 `src/contract/locale.ts`，网页在 `web/src/i18n.ts`。遗漏英文会使 `test/locale.test.ts` 失败。只进日志的 `new Error` 用中文。
- 报错在请求期间确定语言，不要存成模块级常量；zod 的提示写成 `{ error: () => tr(…) }`。工具与参数说明在启动时确定。
- 网页只从 `src/contract` 引入类型。需要运行的代码放在不依赖 Node 的单独文件里直接引入，如 `day.ts`。
- 业务拒绝抛出 `SignalError`，接口层原样返回 `code`、`message`、`facts`。
- 一次操作是一个写事务。业务数据和 `event` 记录一起提交，`seq` 与提交顺序一致，可作游标。
- 依赖是否满足、是否可领取只在数据库视图 `dependency_fact` 和 `issue_fact` 中判断，其他代码读取结果。
- 写入正文的操作调用 `core/exchange/publish.ts`，由它处理提及、引用、关注和收件箱。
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
