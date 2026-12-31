# 附件存储

[返回首页](../README.md) · [图片与附件契约](design/files.md) · [代码结构](architecture.md)

附件内容默认存在数据库旁的 `<数据库文件>-files` 目录，如 `signal.db-files`，不用配置。

## 改用 S3

RustFS、Cloudflare R2、AWS S3 等兼容 S3 的服务都用同一组环境变量。先建好一个专用的桶，密钥需要读、写、删除对象的权限。

| 变量 | 内容 |
| --- | --- |
| `SIGNAL_S3_BUCKET` | 桶名。设置后附件改存 S3 |
| `SIGNAL_S3_ENDPOINT` | 服务地址，AWS 不用填 |
| `SIGNAL_S3_REGION` | 默认 `us-east-1`，RustFS 和 R2 用默认值即可 |
| `SIGNAL_S3_ACCESS_KEY_ID`、`SIGNAL_S3_SECRET_ACCESS_KEY` | 密钥。不填时按 AWS SDK 的惯例查找，如实例角色 |
| `SIGNAL_STORAGE` | 设为 `local` 时改回本地，见下 |

```sh
# RustFS
SIGNAL_S3_BUCKET=signal SIGNAL_S3_ENDPOINT=http://127.0.0.1:9000 \
SIGNAL_S3_ACCESS_KEY_ID=… SIGNAL_S3_SECRET_ACCESS_KEY=… npm start

# R2 的地址
SIGNAL_S3_ENDPOINT=https://<账号 ID>.r2.cloudflarestorage.com
```

启动后日志写明附件存在哪里，以及能否读写。S3 连不上时服务照常运行，新附件暂存在数据库中，每 10 分钟重试；已在 S3 中的附件此时打不开。

以 stdio 接入的 `signal mcp` 自己读写附件，客户端配置里要写同样的 `SIGNAL_S3_*`。没写时它上传的附件会先放在本地目录，由 `signal serve` 搬到 S3，但它读不到 S3 中的附件。

## 换存储

改好环境变量后重启 `signal serve`，旧附件自动搬到新位置，读回比对一致后删除原处的内容。搬运时可以照常使用；中断后再次启动会接着搬。

| 从 | 到 | 做法 |
| --- | --- | --- |
| 本地 | S3 | 设置 `SIGNAL_S3_*` |
| S3 | 本地 | 保留 `SIGNAL_S3_*`，加上 `SIGNAL_STORAGE=local`；搬完后再一起去掉 |
| S3 | 另一个 S3 | 先搬回本地，再换成新的 `SIGNAL_S3_*` |

日志中的“已处理 N 个附件”之后没有报告未处理完的，就是搬完了。

## 从旧版本升级

旧版本把附件存在数据库里。先备份数据库，停掉所有旧进程，包括 stdio 接入的，再启动新版本。附件会自动搬出，数据库文件随之变小。搬出后旧版本打不开这些附件。

## 备份

存在本地时，备份要带上数据库文件和 `<数据库文件>-files` 目录。先备份数据库，再复制目录，这样数据库里记录的附件都在目录中：

```sh
sqlite3 signal.db ".backup 'backup/signal.db'"
cp -r signal.db-files backup/
```

恢复时两者放在一起，数据库改名时目录也要改名。存在 S3 时，目录换成桶，由存储服务备份。

用数据库副本另开一套服务时，不要连同一个桶，否则在副本中删除附件会删掉原来的内容。
