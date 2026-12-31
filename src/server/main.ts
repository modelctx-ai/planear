import { existsSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { MemberKind } from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import {
  createCredential,
  createMember,
  createService,
  type IssuedCredential,
  listMembers,
  revokeCredential,
  updateMember,
  verifyToken,
} from "../core/index.ts";
import { type Db, openDatabase } from "../db/open.ts";
import { createEventsExtension, projectViews, withEvents } from "../events/index.ts";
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
  const gitlabUrl = process.env.SIGNAL_GITLAB_URL || undefined;
  if (gitlabUrl && !/^https?:$/.test(URL.parse(gitlabUrl)?.protocol ?? ""))
    throw new Error(
      tr(
        "SIGNAL_GITLAB_URL 须为 https://gitlab.example.com 的形式",
        "SIGNAL_GITLAB_URL must look like https://gitlab.example.com",
      ),
    );
  return {
    gitlabUrl,
    gitlabToken: process.env.SIGNAL_GITLAB_TOKEN || undefined,
    githubToken: process.env.SIGNAL_GITHUB_TOKEN || undefined,
    linearToken: process.env.SIGNAL_LINEAR_TOKEN || undefined,
    notionToken: process.env.SIGNAL_NOTION_TOKEN || undefined,
  };
}

/** 接口层使用的完整服务。 */
const createSignalService = (db: Db) =>
  withCredentials(
    db,
    withLinks(db, withEvents(db, createService({ db, onCommit: projectViews })), linkSettings()),
  );

async function serve(db: Db) {
  const host = process.env.HOST ?? "127.0.0.1";
  const port = Number(process.env.PORT ?? 4000);
  const service = createSignalService(db);
  const server = createHttpServer({
    db,
    service,
    mcp: createMcpHandler({
      service,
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

  await new Promise<void>((resolve) => {
    const stop = () => {
      server.close(() => resolve());
      // 长连接不会自行结束，最多等 5 秒。
      setTimeout(() => server.closeAllConnections(), 5000).unref();
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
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
  // Claude Code 会把会话标识放进子进程的环境变量。
  const key = setting("SESSION") || process.env.CLAUDE_CODE_SESSION_ID;
  const name = setting("SESSION_NAME");
  const session =
    member.kind === "human" ? { key: "web" } : key ? { key, ...(name && { name }) } : null;
  const closed = new Promise((resolve) => process.stdin.once("close", resolve));
  const service = createSignalService(db);
  const { memberId, credentialId, kind } = member;
  const caller = { memberId, credentialId, kind, session };
  const handle = serveMcpStdio({
    service,
    caller,
    extensions: [createEventsExtension({ service, caller }), await loadSignalSkills()],
    waits: createWaits(service, caller),
    localFiles: true,
  });
  await closed;
  await handle.close();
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
