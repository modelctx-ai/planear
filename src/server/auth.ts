import { randomUUID } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { type Actor, type MemberKind, SignalError, type SignalService } from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import { hashToken, issueCredential } from "../core/credentials.ts";
import type { Db } from "../db/open.ts";

/** 已认证的调用者。Agent 没有声明会话时 session 为空，由接口层补充或拒绝。 */
export interface Caller {
  memberId: string;
  handle: string;
  kind: MemberKind;
  credentialId: string;
  session: Actor["session"] | null;
}

/** 令牌错误或已撤销时返回空。 */
export async function verifyToken(db: Db, token: string): Promise<Omit<Caller, "session"> | null> {
  const member = await db
    .selectFrom("credential")
    .innerJoin("member", "member.id", "credential.member_id")
    .select(["member.id as memberId", "member.handle", "member.kind"])
    .select("credential.id as credentialId")
    .where("credential.token_hash", "=", hashToken(token))
    .where("credential.revoked_at", "is", null)
    .executeTakeFirst();
  return member ?? null;
}

/** 长期连接的每次读写都复核凭据。已建立的推送和 stdio 进程因此随撤销停止。 */
export function withCredentials(db: Db, service: SignalService): SignalService {
  async function check({ credentialId }: Actor) {
    if (credentialId === undefined) return;
    const valid = await db
      .selectFrom("credential")
      .select("id")
      .where("id", "=", credentialId)
      .where("revoked_at", "is", null)
      .executeTakeFirst();
    if (!valid)
      throw new SignalError("not_allowed", tr("凭据已撤销", "The credential has been revoked"));
  }
  return {
    async execute(actor, ...rest) {
      await check(actor);
      return service.execute(actor, ...rest);
    },
    async query(actor, ...rest) {
      await check(actor);
      return service.query(actor, ...rest);
    },
  };
}

const COOKIE = "signal_token";
/** 改名前登录留下的 Cookie，继续有效，退出时一并清除。 */
const OLD_COOKIE = "planear_token";
const COOKIE_ATTRIBUTES = "Path=/; HttpOnly; SameSite=Strict";
const COOKIE_SECONDS = 365 * 24 * 60 * 60;

/** 网页登录。Cookie 存放令牌本身，因此撤销令牌即退出。Agent 的令牌返回空。 */
export async function login(db: Db, token: string, secure: boolean): Promise<string | null> {
  const member = await verifyToken(db, token);
  if (member?.kind !== "human") return null;
  const flags = secure ? `${COOKIE_ATTRIBUTES}; Secure` : COOKIE_ATTRIBUTES;
  return `${COOKIE}=${token}; ${flags}; Max-Age=${COOKIE_SECONDS}`;
}
export const LOGOUT_COOKIES = [COOKIE, OLD_COOKIE].map(
  (name) => `${name}=; ${COOKIE_ATTRIBUTES}; Max-Age=0`,
);

const bearerToken = (headers: IncomingHttpHeaders) =>
  /^Bearer +(\S+)$/i.exec(headers.authorization ?? "")?.[1];
function cookieToken(headers: IncomingHttpHeaders) {
  const pairs = headers.cookie?.split(/; */) ?? [];
  const read = (name: string) =>
    pairs.find((pair) => pair.startsWith(`${name}=`))?.slice(name.length + 1);
  return read(COOKIE) || read(OLD_COOKIE);
}

/** 浏览器对跨站请求会带上 Origin。只有依靠 Cookie 的请求需要检查。 */
export function sameOrigin({ origin, host }: IncomingHttpHeaders): boolean {
  return origin !== undefined && URL.canParse(origin) && new URL(origin).host === host;
}

export type CredentialSource = "bearer" | "cookie";

export async function authenticate(
  db: Db,
  headers: IncomingHttpHeaders,
  accepts: readonly CredentialSource[] = ["bearer"],
  /** 浏览器加载图片时不带 Origin。只读请求改由 SameSite Cookie 防跨站。 */
  readOnly = false,
): Promise<Caller | null> {
  let token = bearerToken(headers);
  if (!token && accepts.includes("cookie") && (readOnly || sameOrigin(headers)))
    token = cookieToken(headers);
  const member = token ? await verifyToken(db, token) : null;
  if (!member) return null;
  return { ...member, session: member.kind === "human" ? { key: "web" } : sessionFrom(headers) };
}

function sessionFrom(headers: IncomingHttpHeaders): Actor["session"] | null {
  const key = headerText(headers["signal-session"] ?? headers["planear-session"]);
  if (!key) return null;
  const name = headerText(headers["signal-session-name"] ?? headers["planear-session-name"]);
  return name ? { key, name } : { key };
}

/** Node 按 latin1 解析请求头，还原成 UTF-8 才能使用中文名称。 */
function headerText(value: string | string[] | undefined): string | undefined {
  return typeof value === "string"
    ? Buffer.from(value, "latin1").toString("utf8").trim()
    : undefined;
}

export interface IssuedCredential {
  id: string;
  /** 只在此时可见，库中只存哈希。 */
  token: string;
}

export async function createMember(
  db: Db,
  input: { handle: string; kind: MemberKind; name?: string; scope?: string },
): Promise<IssuedCredential> {
  const { handle, kind, name = handle, scope = "" } = input;
  if (!/^[a-z][a-z0-9_-]*$/.test(handle) || handle === "me") {
    throw new Error(
      tr(
        "handle 须以小写字母开头，只含小写字母、数字、- 和 _，且不能是 me",
        "A handle must start with a lowercase letter, contain only lowercase letters, digits, - and _, and not be me",
      ),
    );
  }
  return db.transaction().execute(async (trx) => {
    if (await findMember(trx, handle))
      throw new Error(tr(`@${handle} 已存在`, `@${handle} already exists`));
    const id = randomUUID();
    await trx
      .insertInto("member")
      .values({ id, handle, name, kind, scope, created_at: new Date().toISOString() })
      .execute();
    return issue(trx, id, "default");
  });
}

/** 修改显示名或工作范围。handle 和身份类型不能改。 */
export async function updateMember(
  db: Db,
  handle: string,
  changes: { name?: string; scope?: string },
): Promise<void> {
  const member = await findMember(db, handle);
  if (!member) throw new Error(tr(`没有成员 @${handle}`, `No member @${handle}`));
  await db.updateTable("member").set(changes).where("id", "=", member.id).execute();
}

export async function createCredential(
  db: Db,
  handle: string,
  name: string,
): Promise<IssuedCredential> {
  const member = await findMember(db, handle);
  if (!member) throw new Error(tr(`没有成员 @${handle}`, `No member @${handle}`));
  if (member.disabled_at) throw new Error(tr(`@${handle} 已停用`, `@${handle} is disabled`));
  return issue(db, member.id, name);
}

export async function revokeCredential(db: Db, id: string): Promise<void> {
  const result = await db
    .updateTable("credential")
    .set({ revoked_at: new Date().toISOString() })
    .where("id", "=", id)
    .where("revoked_at", "is", null)
    .executeTakeFirst();
  if (result.numUpdatedRows === 0n)
    throw new Error(tr(`没有可撤销的凭据 ${id}`, `No credential to revoke: ${id}`));
}

export function listMembers(db: Db) {
  return db
    .selectFrom("member")
    .leftJoin("credential", "credential.member_id", "member.id")
    .select([
      "member.handle",
      "member.kind",
      "member.name",
      "member.scope",
      "credential.id as credential",
      "credential.name as credentialName",
      "credential.revoked_at as revokedAt",
    ])
    .orderBy("member.created_at")
    .orderBy("credential.created_at")
    .execute();
}

const findMember = (db: Db, handle: string) =>
  db
    .selectFrom("member")
    .select(["id", "disabled_at"])
    .where("handle", "=", handle)
    .executeTakeFirst();

async function issue(db: Db, memberId: string, name: string): Promise<IssuedCredential> {
  const { credential, token } = await issueCredential(db, memberId, name, new Date().toISOString());
  return { id: credential.id, token };
}
