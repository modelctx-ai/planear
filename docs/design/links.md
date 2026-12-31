# 仓库与链接契约

[返回首页](../../README.md) · [协作对象与操作](../operations.md) · [网页](../web.md) · [GraphQL 与服务入口](../graphql.md)

## 决定

1. **仓库是项目的属性，可以有多个。** 只记地址，领取任务时随 `project.repositories` 给出。不克隆，不同步 Issue 状态，不收 Webhook。
2. **正文不改写。** 数据库和 Agent 看到的仍是原网址，只在网页显示时换成图标、类型、编号和标题。作者自己写了链接文字的，保留他的文字，只加平台图标。
3. **先显示能从网址读出的部分，再补标题。** 类型和编号由网址得出，不必等待；标题查不到时就停在这里，GitHub 和 GitLab 另写出仓库，如 `issue: acme/shop#23`。
4. **查到的标题所有成员可见。** 令牌能读到的私有标题会显示给没有该平台权限的成员。不愿意公开就不要配置令牌，或只给令牌少量仓库的权限。
5. **服务端只访问固定的几个地址**：GitHub、GitLab、Linear、Notion 的 API 和 `SIGNAL_GITLAB_URL` 指定的主机，不会按正文里的网址发请求。其他自建 GitLab 的链接照样识别，但不查标题。
6. **标题缓存 6 小时。** 过期后先给旧标题，同时在后台更新，因此改名最多晚一次显示。

## 平台

| 平台 | 识别 | 标题来源 |
| --- | --- | --- |
| GitHub | issue、PR、讨论、项目、里程碑、仓库、提交、分支、目录、文件、发布、运行 | API；公开内容不需要令牌，讨论需要 |
| GitLab，含自建 | issue、MR、史诗、里程碑、仓库、提交、分支、目录、文件、发布、流水线 | API；公开内容不需要令牌，里程碑需要 |
| Linear | issue、项目、文档、Initiative、视图 | 有令牌时查，否则取网址中的名称 |
| Notion | 页面、数据库 | 同上 |
| Figma、Confluence | 设计、白板、幻灯片、原型；文档 | 网址中的名称 |
| Jira | issue、项目 | 只有编号 |
| 飞书、Lark | 文档、表格、多维表格、知识库、幻灯片、画板、思维笔记、妙记、表单、文件、文件夹 | 只有类型 |
| Google 文档、Slack | 文档、表格、幻灯片、表单、文件、文件夹；消息、频道 | 只有类型 |

增加一个平台：在 `src/contract/link-target.ts` 写怎样识别网址，把官方图标文件放进 `web/src/ui/platforms/` 并在 `web/src/ui/platforms.tsx` 登记，来源和品牌要求见[图标说明](../../web/src/ui/platforms/README.md)；要查标题再在 `src/links/platforms.ts` 写怎样查。漏写图标无法通过类型检查。

## 数据

- `project.repositories`：仓库主页的地址，不重复。写入时去掉 `.git`、账号密码和仓库以外的路径，`git@host:组/仓库.git` 换成 `https`。
- `link_title`：查询地址、标题、查询时间，只作缓存，删掉不影响任何数据。
- 失败不入库，10 分钟内不再查同一项；平台限流时，到它给出的时间之前不再访问。

## 动作

| 动作 | 谁 | 前置条件与错误 |
| --- | --- | --- |
| `project.create`、`project.update` 的 `repositories` | 所有人 | 不是仓库地址为 `invalid_input` |
| `link.preview` | 所有人 | 一次最多 50 个网址。认不出的不返回，查不到标题不报错 |

## 配置

| 环境变量 | 用途 |
| --- | --- |
| `SIGNAL_GITHUB_TOKEN` | 读取私有仓库和讨论。不设时每小时最多查 60 次 |
| `SIGNAL_GITLAB_URL`、`SIGNAL_GITLAB_TOKEN` | 自建 GitLab 的地址，默认 `https://gitlab.com`；令牌只发往这个地址 |
| `SIGNAL_LINEAR_TOKEN`、`SIGNAL_NOTION_TOKEN` | 查 Linear 和 Notion 的标题 |

令牌给只读权限即可，不会出现在日志、响应和网页中。服务需要经代理访问外网时，另设 `NODE_USE_ENV_PROXY=1` 和 `HTTPS_PROXY`。
