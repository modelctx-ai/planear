import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { MemberKind } from "../contract/index.ts";
import { createService } from "../core/index.ts";
import { type Db, openDatabase } from "../db/open.ts";
import { createEventsExtension, projectViews, withEvents } from "../events/index.ts";
import { createMcpHandler, createWaits, loadPlanearSkills, serveMcpStdio } from "../mcp/index.ts";
import {
  createCredential,
  createMember,
  type IssuedCredential,
  listMembers,
  revokeCredential,
  updateMember,
  verifyToken,
  withCredentials,
} from "./auth.ts";
import { createHttpServer } from "./http.ts";

const USAGE = `用法：
  planear serve
  planear mcp
  planear member create <handle> --kind human|agent [--name 显示名] [--scope 工作范围]
  planear member update <handle> [--name 显示名] [--scope 工作范围]
  planear member list
  planear credential create <handle> [--name 用途]
  planear credential revoke <id>

环境变量：PLANEAR_DB（默认 planear.db）、HOST（默认 127.0.0.1）、PORT（默认 4000）
planear mcp 以 stdio 提供 MCP，用 PLANEAR_TOKEN 指定身份，
用 PLANEAR_SESSION 和 PLANEAR_SESSION_NAME 指定会话标识和名称`;

/** 接口层使用的完整服务。 */
const createPlanear = (db: Db) =>
  withCredentials(db, withEvents(db, createService({ db, onCommit: projectViews })));

async function serve(db: Db) {
  const host = process.env.HOST ?? "127.0.0.1";
  const port = Number(process.env.PORT ?? 4000);
  const service = createPlanear(db);
  const server = createHttpServer({
    db,
    service,
    mcp: createMcpHandler({
      service,
      extensions: [createEventsExtension({ service }), await loadPlanearSkills()],
      waits: createWaits(service),
    }),
    web: fileURLToPath(new URL("../../dist/web", import.meta.url)),
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });
  const address = server.address() as AddressInfo;
  console.log(`Planear 已启动：http://${host}:${address.port}`);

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
  const member = await verifyToken(db, process.env.PLANEAR_TOKEN ?? "");
  if (!member) throw new Error("环境变量 PLANEAR_TOKEN 缺失、错误或已撤销");
  // Claude Code 会把会话标识放进子进程的环境变量。
  const key = process.env.PLANEAR_SESSION || process.env.CLAUDE_CODE_SESSION_ID;
  const name = process.env.PLANEAR_SESSION_NAME;
  const session =
    member.kind === "human" ? { key: "web" } : key ? { key, ...(name && { name }) } : null;
  const closed = new Promise((resolve) => process.stdin.once("close", resolve));
  const service = createPlanear(db);
  const { memberId, credentialId, kind } = member;
  const caller = { memberId, credentialId, kind, session };
  const handle = serveMcpStdio({
    service,
    caller,
    extensions: [createEventsExtension({ service, caller }), await loadPlanearSkills()],
    waits: createWaits(service, caller),
  });
  await closed;
  await handle.close();
}

function printCredential({ id, token }: IssuedCredential) {
  console.log(`凭据 ${id}\n令牌 ${token}\n令牌只显示这一次。`);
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
  const db = await openDatabase(process.env.PLANEAR_DB ?? "planear.db");
  try {
    await run(db);
  } finally {
    await db.destroy();
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
