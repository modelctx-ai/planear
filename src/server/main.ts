import { existsSync } from "node:fs";
import { realpath } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { MemberKind } from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import {
  createAutomation,
  createCredential,
  createMember,
  createService,
  createTraces,
  type IssuedCredential,
  listMembers,
  revokeCredential,
  updateMember,
  verifyToken,
  withTraces,
} from "../core/index.ts";
import { type Db, openDatabase } from "../db/open.ts";
import { createEventsExtension, projectViews, withEvents } from "../events/index.ts";
import {
  createFiles,
  type FileStore,
  keepFilesSettled,
  localStore,
  probe,
  withFiles,
} from "../files/index.ts";
import { type LinkSettings, withLinks } from "../links/index.ts";
import { createMcpHandler, createWaits, loadSignalSkills, serveMcpStdio } from "../mcp/index.ts";
import { withCredentials } from "./auth.ts";
import { createHttpServer } from "./http.ts";

const USAGE = tr(
  `用法：
  signal serve
  signal mcp
  signal member create <handle> --kind human|agent [--name 显示名] [--scope 工作范围]
  signal member update <handle> [--name 显示名] [--scope 工作范围]
  signal member list
  signal credential create <handle> [--name 用途]
  signal credential revoke <id>

环境变量：SIGNAL_DB（默认 signal.db）、HOST（默认 127.0.0.1）、PORT（默认 4000）、
SIGNAL_LANG（zh 或 en，默认 zh）
查询链接标题的令牌见 docs/design/links.md
附件默认存在 <数据库文件>-files，设置 SIGNAL_S3_BUCKET 后改存 S3，见 docs/file-storage.md
signal mcp 以 stdio 提供 MCP，用 SIGNAL_TOKEN 指定身份，
用 SIGNAL_SESSION 和 SIGNAL_SESSION_NAME 指定会话标识和名称`,
  `Usage:
  signal serve
  signal mcp
  signal member create <handle> --kind human|agent [--name display-name] [--scope scope]
  signal member update <handle> [--name display-name] [--scope scope]
  signal member list
  signal credential create <handle> [--name purpose]
  signal credential revoke <id>

Environment: SIGNAL_DB (default signal.db), HOST (default 127.0.0.1), PORT (default 4000),
SIGNAL_LANG (zh or en, default zh)
For the tokens used to look up link titles, see docs/design/links.md
Attachments are kept in <database file>-files, or in S3 once SIGNAL_S3_BUCKET is set.
See docs/file-storage.md
signal mcp serves MCP over stdio. SIGNAL_TOKEN sets the identity,
SIGNAL_SESSION and SIGNAL_SESSION_NAME set the session key and name`,
);

/** 产品原名 Planear。按旧名写的配置继续有效。 */
const setting = (name: string) =>
  process.env[`SIGNAL_${name}`] || process.env[`PLANEAR_${name}`] || undefined;

/** 没有指定时用 signal.db；目录里只有改名前的 planear.db 时继续用它，不新建空库。 */
function databaseFile(): string {
  const old = !existsSync("signal.db") && existsSync("planear.db");
  return setting("DB") ?? (old ? "planear.db" : "signal.db");
}

/** 查询链接标题用的令牌，说明见 docs/design/links.md。 */
function linkSettings(): LinkSettings {
  const gitlabUrl = setting("GITLAB_URL");
  if (gitlabUrl && !/^https?:$/.test(URL.parse(gitlabUrl)?.protocol ?? ""))
    throw new Error(
      tr(
        "SIGNAL_GITLAB_URL 须为 https://gitlab.example.com 的形式",
        "SIGNAL_GITLAB_URL must look like https://gitlab.example.com",
      ),
    );
  return {
    gitlabUrl,
    gitlabToken: setting("GITLAB_TOKEN"),
    githubToken: setting("GITHUB_TOKEN"),
    linearToken: setting("LINEAR_TOKEN"),
    notionToken: setting("NOTION_TOKEN"),
  };
}

/** 设置了存储桶就用 S3；SIGNAL_STORAGE=local 时仍连着 S3，但把附件搬回本地。 */
async function fileStores(): Promise<{ target: FileStore; others: FileStore[] }> {
  const local = localStore(`${await realpath(databaseFile())}-files`);
  const bucket = setting("S3_BUCKET");
  const choice = setting("STORAGE") ?? (bucket ? "s3" : "local");
  if (choice !== "local" && choice !== "s3")
    throw new Error(tr("SIGNAL_STORAGE 只能是 local 或 s3", "SIGNAL_STORAGE must be local or s3"));
  if (!bucket) {
    if (choice === "local") return { target: local, others: [] };
    throw new Error(
      tr("使用 S3 须设置 SIGNAL_S3_BUCKET", "SIGNAL_S3_BUCKET is required to use S3"),
    );
  }
  const accessKeyId = setting("S3_ACCESS_KEY_ID");
  const secretAccessKey = setting("S3_SECRET_ACCESS_KEY");
  if (!accessKeyId !== !secretAccessKey)
    throw new Error(
      tr(
        "SIGNAL_S3_ACCESS_KEY_ID 和 SIGNAL_S3_SECRET_ACCESS_KEY 须同时设置",
        "SIGNAL_S3_ACCESS_KEY_ID and SIGNAL_S3_SECRET_ACCESS_KEY must be set together",
      ),
    );
  const endpoint = setting("S3_ENDPOINT");
  if (endpoint && !/^https?:$/.test(URL.parse(endpoint)?.protocol ?? ""))
    throw new Error(
      tr(
        "SIGNAL_S3_ENDPOINT 须为 http:// 或 https:// 开头的地址",
        "SIGNAL_S3_ENDPOINT must be an http:// or https:// address",
      ),
    );
  // 只在用到时加载 SDK，不拖慢 stdio 进程启动。
  const { s3Store } = await import("../files/s3.ts");
  const s3 = s3Store({
    bucket,
    endpoint,
    region: setting("S3_REGION"),
    credentials: accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey } : undefined,
  });
  return choice === "s3" ? { target: s3, others: [local] } : { target: local, others: [s3] };
}

/** 接口层使用的完整服务。 */
async function createSignalService(db: Db) {
  const { target, others } = await fileStores();
  const files = createFiles(db, target, others);
  const traces = createTraces(db);
  const core = withTraces(createService({ db, onCommit: projectViews }), traces);
  return {
    files,
    traces,
    target,
    automate: createAutomation({ db, onCommit: projectViews }),
    service: withCredentials(
      db,
      withLinks(db, withFiles(files, withEvents(db, core)), linkSettings()),
    ),
  };
}

/** 立即执行一次，之后每分钟一次，不重叠。返回的函数停止并等待手头的一次结束。 */
function everyMinute(task: () => Promise<void>): () => Promise<void> {
  let running = Promise.resolve();
  const run = () => {
    running = running.then(task).catch((error) => console.error(error));
  };
  run();
  const timer = setInterval(run, 60_000);
  return () => {
    clearInterval(timer);
    return running;
  };
}

async function serve(db: Db) {
  const host = process.env.HOST ?? "127.0.0.1";
  const port = Number(process.env.PORT ?? 4000);
  const { service, files, target, automate, traces } = await createSignalService(db);
  const server = createHttpServer({
    db,
    service,
    record: traces.record,
    mcp: createMcpHandler({
      service,
      record: traces.record,
      extensions: [createEventsExtension({ service }), await loadSignalSkills()],
      waits: createWaits(service),
    }),
    web: fileURLToPath(new URL("../../dist/web", import.meta.url)),
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });
  const address = server.address() as AddressInfo;
  console.log(
    tr(
      `Signal 已启动：http://${host}:${address.port}`,
      `Signal is running at http://${host}:${address.port}`,
    ),
  );
  console.log(tr(`附件存储：${target.location}`, `Attachments: ${target.location}`));
  probe(target).catch((error) =>
    console.error(
      tr(
        `附件存储不可用，新附件暂存在数据库中：${error.message}`,
        `Attachment storage is unavailable. New attachments stay in the database: ${error.message}`,
      ),
    ),
  );
  const stopSettling = keepFilesSettled(files, target.location);
  const stopAutomation = everyMinute(automate);
  const stopPruning = everyMinute(traces.prune);

  await new Promise<void>((resolve) => {
    const stop = () => {
      server.close(() => resolve());
      // 长连接不会自行结束，最多等 5 秒。
      setTimeout(() => server.closeAllConnections(), 5000).unref();
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  await stopSettling();
  await stopAutomation();
  await stopPruning();
  await traces.flush();
}

/** 标准输出只能放协议消息。标准输入关闭即结束。 */
async function serveMcp(db: Db) {
  const member = await verifyToken(db, setting("TOKEN") ?? "");
  if (!member)
    throw new Error(
      tr(
        "环境变量 SIGNAL_TOKEN 缺失、错误或已撤销",
        "The SIGNAL_TOKEN environment variable is missing, wrong or revoked",
      ),
    );
  if (member.kind === "human")
    throw new Error(
      tr(
        "SIGNAL_TOKEN 是人的令牌，MCP 只接受 Agent 的令牌",
        "SIGNAL_TOKEN belongs to a human. MCP only accepts an agent's token",
      ),
    );
  // Claude Code 会把会话标识放进子进程的环境变量。
  const key = setting("SESSION") || process.env.CLAUDE_CODE_SESSION_ID;
  const name = setting("SESSION_NAME");
  const session = key ? { key, ...(name && { name }) } : null;
  const closed = new Promise((resolve) => process.stdin.once("close", resolve));
  const { service, traces } = await createSignalService(db);
  const { memberId, credentialId, kind } = member;
  const caller = { memberId, credentialId, kind, session };
  const handle = serveMcpStdio({
    service,
    caller,
    record: traces.record,
    extensions: [createEventsExtension({ service, caller }), await loadSignalSkills()],
    waits: createWaits(service, caller),
    localFiles: true,
  });
  await closed;
  await handle.close();
  await traces.flush();
}

function printCredential({ id, token }: IssuedCredential) {
  console.log(
    tr(
      `凭据 ${id}\n令牌 ${token}\n令牌只显示这一次。`,
      `Credential ${id}\nToken ${token}\nThe token is shown only once.`,
    ),
  );
}

/** 返回空表示命令不成立。 */
function parseCommand(): ((db: Db) => Promise<void>) | null {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { name: { type: "string" }, kind: { type: "string" }, scope: { type: "string" } },
  });
  const [group, action, target, ...rest] = positionals;
  if (rest.length > 0) return null;
  const command = [group, action].filter(Boolean).join(" ");
  if (command === "serve") return serve;
  if (command === "mcp") return serveMcp;
  if (command === "member list" && !target) {
    return async (db) => console.table(await listMembers(db));
  }
  if (!target) return null;
  if (command === "member create") {
    const kind = MemberKind.safeParse(values.kind);
    if (!kind.success) return null;
    return async (db) =>
      printCredential(
        await createMember(db, {
          handle: target,
          kind: kind.data,
          name: values.name,
          scope: values.scope,
        }),
      );
  }
  if (command === "member update") {
    const { name, scope } = values;
    if (name === undefined && scope === undefined) return null;
    return (db) => updateMember(db, target, { name, scope });
  }
  if (command === "credential create") {
    return async (db) => printCredential(await createCredential(db, target, values.name ?? ""));
  }
  if (command === "credential revoke") return (db) => revokeCredential(db, target);
  return null;
}

try {
  const run = parseCommand();
  if (!run) throw new Error(USAGE);
  const db = await openDatabase(databaseFile());
  try {
    await run(db);
  } finally {
    await db.destroy();
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
