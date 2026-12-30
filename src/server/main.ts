import type { AddressInfo } from "node:net";
import { parseArgs } from "node:util";
import { MemberKind } from "../contract/index.ts";
import { createService } from "../core/index.ts";
import { type Db, openDatabase } from "../db/open.ts";
import {
  createCredential,
  createMember,
  type IssuedCredential,
  listMembers,
  revokeCredential,
} from "./auth.ts";
import { createHttpServer } from "./http.ts";

const USAGE = `用法：
  planear serve
  planear member create <handle> --kind human|agent [--name 显示名]
  planear member list
  planear credential create <handle> [--name 用途]
  planear credential revoke <id>

环境变量：PLANEAR_DB（默认 planear.db）、HOST（默认 127.0.0.1）、PORT（默认 4000）`;

async function serve(db: Db) {
  const host = process.env.HOST ?? "127.0.0.1";
  const port = Number(process.env.PORT ?? 4000);
  const server = createHttpServer({ db, service: createService({ db }) });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });
  const address = server.address() as AddressInfo;
  console.log(`Planear 已启动：http://${host}:${address.port}/graphql`);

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

function printCredential({ id, token }: IssuedCredential) {
  console.log(`凭据 ${id}\n令牌 ${token}\n令牌只显示这一次。`);
}

/** 返回空表示命令不成立。 */
function parseCommand(): ((db: Db) => Promise<void>) | null {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { name: { type: "string" }, kind: { type: "string" } },
  });
  const [group, action, target, ...rest] = positionals;
  if (rest.length > 0) return null;
  const command = [group, action].filter(Boolean).join(" ");
  if (command === "serve") return serve;
  if (command === "member list" && !target) {
    return async (db) => console.table(await listMembers(db));
  }
  if (!target) return null;
  if (command === "member create") {
    const kind = MemberKind.safeParse(values.kind);
    if (!kind.success) return null;
    return async (db) =>
      printCredential(
        await createMember(db, { handle: target, kind: kind.data, name: values.name }),
      );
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
