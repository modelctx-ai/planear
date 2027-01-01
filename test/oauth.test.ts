import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { get } from "node:http";
import type { AddressInfo } from "node:net";
import { type TestContext, test } from "node:test";
import { createMember, createService, verifyToken } from "../src/core/index.ts";
import { openDatabase } from "../src/db/open.ts";
import { withCredentials } from "../src/server/auth.ts";
import { createHttpServer } from "../src/server/http.ts";

const getJson = async (url: string, init?: RequestInit) =>
  JSON.parse(await (await fetch(url, init)).text());

const CALLBACK = "http://localhost:5000/callback";

/** 管理员 lead、Agent codex 和真实的 HTTP 服务。 */
async function start(t: TestContext) {
  const db = await openDatabase(":memory:");
  const lead = await createMember(db, { handle: "lead", kind: "human" });
  const codex = await createMember(db, { handle: "codex", kind: "agent" });
  const service = withCredentials(db, createService({ db }));
  const mcp = async (_: unknown, res: { end: (text: string) => void }) => res.end("ok");
  const server = createHttpServer({ db, service, mcp: mcp as never });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await db.destroy();
  });
  const post = async (path: string, body: object, headers: Record<string, string> = {}) => {
    const form = body instanceof URLSearchParams;
    const response = await fetch(base + path, {
      method: "POST",
      headers: { ...(!form && { "content-type": "application/json" }), ...headers },
      body: form ? body : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };
  const signedIn = { origin: base, cookie: `signal_token=${lead.token}` };
  const register = (redirect_uris: string[], client_name = "Claude Code (signal)") =>
    post("/oauth/register", { redirect_uris, client_name });
  const verifier = randomBytes(32).toString("base64url");
  const request = async (changes = {}) => ({
    response_type: "code",
    client_id: (await register([CALLBACK])).body.client_id,
    redirect_uri: CALLBACK,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    state: "s",
    resource: `${base}/mcp`,
    ...changes,
  });
  type Request = Awaited<ReturnType<typeof request>>;
  const decide = async (body: object, headers = signedIn) => {
    const answer = await post("/oauth/decide", body, headers);
    return { ...answer, back: URL.parse(answer.body?.redirect)?.searchParams };
  };
  const exchange = (given: Request, code: string, changes = {}) =>
    post(
      "/oauth/token",
      new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: given.client_id,
        redirect_uri: given.redirect_uri,
        code_verifier: verifier,
        ...changes,
      }),
    );
  const members = () => db.selectFrom("member").selectAll().execute();
  const idOf = async (handle: string) =>
    (await members()).find((member) => member.handle === handle)?.id ?? "";
  const credentials = () => db.selectFrom("credential").selectAll().execute();
  return {
    ...{ db, base, codex, post, signedIn, register, request, decide, exchange },
    ...{ members, idOf, credentials },
  };
}

test("未认证的客户端能一路找到登录入口，其余地址明确回答没有", async (t) => {
  const { base } = await start(t);
  const refused = await fetch(`${base}/mcp`, { method: "POST" });
  assert.equal(refused.status, 401);
  const [, where = ""] =
    /resource_metadata="([^"]+)"/.exec(refused.headers.get("www-authenticate") ?? "") ?? [];
  const resource = await getJson(where);
  assert.equal(resource.resource, `${base}/mcp`);
  const [issuer] = resource.authorization_servers;
  const found = await getJson(`${issuer}/.well-known/oauth-authorization-server`);
  assert.equal(found.issuer, base);
  assert.deepEqual(found.code_challenge_methods_supported, ["S256"]);
  assert.equal((await fetch(`${base}/.well-known/openid-configuration`)).status, 404);
  // 经 HTTPS 代理访问时，给出的也是 HTTPS 地址。
  const proxied = { headers: { "x-forwarded-proto": "https" } };
  const outside = await getJson(where, proxied);
  assert.equal(outside.resource, `${base.replace("http:", "https:")}/mcp`);
});

test("选已有的 Agent：换到的是它的令牌，只能换一次，退出后失效", async (t) => {
  const app = await start(t);
  const request = await app.request();
  const preview = await app.post("/oauth/preview", request, app.signedIn);
  assert.deepEqual(preview.body, { client: "Claude Code", host: null, code: null });
  const { back } = await app.decide({ request, member: await app.idOf("codex") });
  assert.deepEqual([back?.get("state"), back?.get("iss")], ["s", app.base]);
  const before = (await app.credentials()).length;
  const code = back?.get("code") ?? "";
  const { status, body } = await app.exchange(request, code);
  assert.deepEqual([status, body.token_type], [200, "Bearer"]);
  assert.equal((await verifyToken(app.db, body.access_token))?.kind, "agent");
  const issued = (await app.credentials()).slice(before);
  assert.deepEqual(
    issued.map(({ name, login }) => [name, login]),
    [["Claude Code", 0]],
  );
  assert.equal((await app.exchange(request, code)).body.error, "invalid_grant");

  await app.post("/oauth/revoke", new URLSearchParams({ token: body.access_token }));
  assert.equal(await verifyToken(app.db, body.access_token), null);
});

test("新建 Agent：换令牌时才建立，不留多余的凭据", async (t) => {
  const app = await start(t);
  const request = await app.request();
  const create = { handle: "claude-code", name: "Claude Code" };
  const taken = await app.decide({ request, create: { ...create, handle: "codex" } });
  assert.equal(taken.status, 400);
  const { back } = await app.decide({ request, create });
  assert.equal(await app.idOf("claude-code"), "");
  const { body } = await app.exchange(request, back?.get("code") ?? "");
  const id = await app.idOf("claude-code");
  assert.equal((await verifyToken(app.db, body.access_token))?.memberId, id);
  const own = (await app.credentials()).filter((c) => c.member_id === id);
  assert.deepEqual(
    own.map(({ name }) => name),
    ["Claude Code"],
  );
});

test("只有网页上登录的人能授权，且只能交出 Agent 的身份", async (t) => {
  const app = await start(t);
  const request = await app.request();
  const member = await app.idOf("codex");
  const agent = { origin: app.base, cookie: `signal_token=${app.codex.token}` };
  assert.equal((await app.decide({ request, member }, agent)).status, 401);
  const elsewhere = { ...app.signedIn, origin: "https://evil.example" };
  assert.equal((await app.decide({ request, member }, elsewhere)).status, 403);
  assert.equal((await app.decide({ request, member: await app.idOf("lead") })).status, 400);
  const denied = await app.decide({ request });
  assert.equal(denied.back?.get("error"), "access_denied");
  assert.equal(denied.back?.get("code"), null);

  // 授权之后、换令牌之前，那次登录被撤销。
  const { back } = await app.decide({ request, member });
  await app.db.updateTable("credential").set({ revoked_at: "2026-01-01" }).execute();
  const late = await app.exchange(request, back?.get("code") ?? "");
  assert.deepEqual([late.status, late.body.error], [400, "invalid_grant"]);
});

test("返回地址、校验码和目标服务不符时拒绝", async (t) => {
  const app = await start(t);
  for (const uri of [
    "http://evil.example/callback",
    "javascript://x/%0aalert(1)",
    "data:text/html,x",
    "/callback",
  ])
    assert.equal((await app.register([uri])).body.error, "invalid_redirect_uri", uri);
  for (const uri of ["https://claude.ai/api/mcp/auth_callback", "cursor://anysphere.cursor-mcp/cb"])
    assert.equal((await app.register([uri])).status, 201, uri);

  const member = await app.idOf("codex");
  const wrong = [
    { redirect_uri: "https://evil.example/callback" },
    { redirect_uri: "http://localhost:5000/other" },
    { client_id: "x" },
    { code_challenge_method: "plain" },
    { resource: "https://other.example/mcp" },
  ];
  for (const changes of wrong) {
    const { status } = await app.decide({ request: await app.request(changes), member });
    assert.equal(status, 400, JSON.stringify(changes));
  }
  // 本机程序每次监听的端口不同。
  const moved = await app.request({ redirect_uri: "http://localhost:6001/callback" });
  assert.equal((await app.decide({ request: moved, member })).status, 200);

  const request = await app.request();
  const other = await app.request({
    client_id: (await app.register([CALLBACK], "B")).body.client_id,
  });
  for (const changes of [
    { code_verifier: "wrong" },
    { client_id: other.client_id },
    { redirect_uri: "http://localhost:6001/callback" },
  ]) {
    const { back } = await app.decide({ request, member });
    const { body } = await app.exchange(request, back?.get("code") ?? "", changes);
    assert.equal(body.error, "invalid_grant", JSON.stringify(changes));
  }
});

const DEVICE = "urn:ietf:params:oauth:grant-type:device_code";

/** 没有浏览器的机器申请一个代码，返回它和查询结果的函数。 */
async function askForCode(app: Awaited<ReturnType<typeof start>>) {
  const input = { client_name: "Codex · p-mini", grant_types: [DEVICE] };
  const { client_id } = (await app.post("/oauth/register", input)).body;
  const { status, body } = await app.post("/oauth/device", new URLSearchParams({ client_id }));
  const poll = (changes = {}) =>
    app.post(
      "/oauth/token",
      new URLSearchParams({
        ...{ grant_type: DEVICE, device_code: body.device_code, client_id },
        ...changes,
      }),
    );
  return { status, body, poll };
}

test("设备码：在别处输入代码并允许后，那台机器换到令牌，代码只能用一次", async (t) => {
  const app = await start(t);
  const { body, poll } = await askForCode(app);
  assert.match(body.user_code, /^[A-Z]{4}-[A-Z]{4}$/);
  assert.equal(body.verification_uri_complete, `${app.base}/device?code=${body.user_code}`);
  assert.equal((await poll()).body.error, "authorization_pending");
  assert.equal((await poll()).body.error, "slow_down");

  // 大小写和分隔符怎么输都行。
  const request = { user_code: body.user_code.toLowerCase().replace("-", " ") };
  const preview = await app.post("/oauth/preview", request, app.signedIn);
  assert.deepEqual(preview.body, { client: "Codex · p-mini", host: null, code: body.user_code });
  const member = await app.idOf("codex");
  assert.deepEqual((await app.decide({ request, member })).body, { redirect: null });
  assert.equal((await app.decide({ request, member })).status, 400);

  assert.equal((await poll({ client_id: "x" })).body.error, "expired_token");
  const { body: issued } = await poll();
  assert.equal((await verifyToken(app.db, issued.access_token))?.memberId, member);
  assert.equal((await poll()).body.error, "expired_token");
});

test("设备码：拒绝后那台机器得知，申请过多时暂停", async (t) => {
  const app = await start(t);
  const { body, poll } = await askForCode(app);
  await app.decide({ request: { user_code: body.user_code } });
  assert.equal((await poll()).body.error, "access_denied");
  const wrong = { request: { user_code: "AAAA-AAAA" }, member: await app.idOf("codex") };
  assert.equal((await app.decide(wrong)).status, 400);
  let last = 200;
  for (let i = 0; i < 30; i++) last = (await askForCode(app)).status;
  assert.equal(last, 429);
});

test("登录脚本：给出网址和代码，允许后把令牌写到标准输出", async (t) => {
  const app = await start(t);
  const script = await (await fetch(`${app.base}/connect.sh`)).text();
  assert.ok(script.includes(`server='${app.base}'`));
  const run = spawn("sh", ["-s", "--", "token"], { stdio: ["pipe", "pipe", "pipe"] });
  t.after(() => run.kill());
  run.stdin.end(script);
  let output = "";
  run.stdout.on("data", (chunk) => {
    output += chunk;
  });
  let code: string | undefined;
  for await (const chunk of run.stderr) {
    code ??= /\/device\?code=(\S+)/.exec(String(chunk))?.[1];
    if (code) break;
  }
  const member = await app.idOf("codex");
  await app.decide({ request: { user_code: code }, member });
  await once(run, "close");
  assert.equal((await verifyToken(app.db, output.trim()))?.memberId, member);
});

test("请求头里的主机名混入命令时，不写进脚本", async (t) => {
  const { base } = await start(t);
  const { port } = new URL(base);
  const text = await new Promise<string>((resolve) => {
    get({ port, path: "/connect.sh", headers: { host: "x';id;'" } }, async (res) => {
      let body = "";
      for await (const chunk of res) body += chunk;
      resolve(body);
    });
  });
  assert.ok(text.includes("server='https://signal.example.com'"));
});

test("接入说明公开，示例地址换成访问者所用的", async (t) => {
  const { base } = await start(t);
  const text = await (await fetch(`${base}/connect.md`)).text();
  const source = await readFile(new URL("../docs/connect.md", import.meta.url), "utf8");
  assert.ok(source.includes("https://signal.example.com/mcp"));
  assert.equal(text, source.replaceAll("https://signal.example.com", base));
  // 服务单独提供这一份，相对链接会失效。
  assert.doesNotMatch(source, /\]\((?!https:|#)/);
});
