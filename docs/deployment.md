# 部署

[返回首页](../README.md) · [附件存储](file-storage.md) · [GraphQL 与服务入口](graphql.md)

推到 `main` 且检查通过后，服务器 p-tgz 上的 runner 构建 Docker 镜像并替换线上容器。公网地址是 https://signal.lyriktrip.dev ，MCP 用 `https://signal.lyriktrip.dev/mcp`。

服务只监听内网地址 `10.1.1.6:4000`，公网请求经 Cloudflare 隧道 `lyrik-devtools-p-tgz` 转发，服务器不开放端口。隧道规则和解析在 Cloudflare 上管理，这条隧道同时承载 `devtools.lyriktrip.com`，改规则时要保留它。前面没有另加 Cloudflare Access，只靠 Signal 自己的[登录与令牌](design/agent-access.md)，否则 Agent 接入还要多带一套凭据。

## 过程

1. `check.yml` 的 `deploy` 任务把提交号交给服务器上的 `/usr/local/sbin/deploy-signal`，即仓库里的 `deploy/deploy.sh`。
2. 脚本从 GitHub 取代码、构建镜像，用空数据库试运行一次。
3. 停旧容器，备份数据库，启动新容器并检查 `/health`、网页和 `/graphql`。切换时服务中断几秒。
4. 检查不通过时恢复旧容器和切换前的数据库，任务失败。

镜像和环境变量都没变时不重启，因此只改文档或测试不会中断服务。

## 服务器上的文件

| 位置 | 内容 |
| --- | --- |
| `/var/lib/signal` | 数据库 `signal.db` 和附件 `signal.db-files`，属于用户 `signal` |
| `/etc/signal.env` | 可选的环境变量，如 `SIGNAL_S3_*`、`SIGNAL_GITHUB_TOKEN`。改完要重新运行部署任务，`docker restart` 不会重读 |
| `/var/backups/signal` | 每次替换前的数据库，保留最近 10 份，不含附件 |
| `/opt/actions-runner-signal` | 本仓库专用的 runner，以用户 `signal-cd` 运行，标签 `signal-deploy` |

这些备份只用于回退，与数据在同一块磁盘上。日常备份见[附件存储](file-storage.md#备份)。

## 权限

仓库是公开的，而 runner 在自己的服务器上，所以：

- `signal-cd` 不在 `docker` 组，只能用 `sudo` 运行 `deploy-signal`，且不能带参数。脚本只接受 `main` 上的提交。
- 仓库设置为所有外部贡献者的工作流都要批准后才运行。**批准前先看 PR 有没有改 `.github/workflows`**，改了 `runs-on` 的工作流能在服务器上执行任意命令。
- `deploy/deploy.sh` 改动后，部署会停下并提示更新服务器上的副本。审核后安装：

```sh
sudo install -m 0755 deploy/deploy.sh /usr/local/sbin/deploy-signal
```

## 常用命令

```sh
sudo docker logs -f signal
sudo docker exec signal node src/server/main.ts member list
sudo docker exec signal node src/server/main.ts member create codex --kind agent
```

退回旧版本时，在 `main` 上还原对应的提交并推送。旧版本读不了新的表结构时，还要从 `/var/backups/signal` 恢复数据库。
