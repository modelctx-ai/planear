import type { LinkTarget } from "../contract/link-target.ts";
import type { Db } from "../db/open.ts";
import { createFinder, type LinkSettings, type Lookup } from "./platforms.ts";

const FRESH = 6 * 60 * 60 * 1000;
const RETRY = 10 * 60 * 1000;
const TIMEOUT = 5000;
const REMEMBERED = 5000;

export interface TitleOptions extends LinkSettings {
  /** 测试可代替网络请求和时钟。 */
  fetch?: typeof fetch;
  now?: () => number;
}

/** 查询并缓存链接的标题。查不到一律返回空，不抛错。 */
export function createTitles(
  db: Db,
  { fetch: request = fetch, now = Date.now, ...settings }: TitleOptions,
) {
  const find = createFinder(settings);
  /** 正在查的。同一项同时出现多次只查一次。 */
  const running = new Map<string, Promise<string | null>>();
  /** 查不到的，到这个时间之前不再查。 */
  const missing = new Map<string, number>();
  /** 被限流的主机。 */
  const paused = new Map<string, number>();

  /** 仓库改名后 API 会转到新地址。只跟随同一主机的跳转，令牌不会发往别处。 */
  async function send({ url, headers, body }: Lookup): Promise<Response> {
    const { origin } = new URL(url);
    const signal = AbortSignal.timeout(TIMEOUT);
    let to = url;
    for (let hop = 0; ; hop++) {
      const response = await request(to, {
        method: body ? "POST" : "GET",
        headers: { accept: "application/json", "content-type": "application/json", ...headers },
        redirect: "manual",
        signal,
        ...(body && { body: JSON.stringify(body) }),
      });
      const next = URL.parse(response.headers.get("location") ?? "", to);
      if (response.status < 300 || response.status > 399 || !next) return response;
      await response.body?.cancel();
      if (next.origin !== origin || hop === 3) return response;
      to = next.href;
    }
  }

  async function load(source: string, lookup: Lookup): Promise<string | null> {
    const { host } = new URL(lookup.url);
    if ((paused.get(host) ?? 0) > now()) return null;
    let title: string | null = null;
    try {
      const response = await send(lookup);
      if (response.ok) title = clean(lookup.title(await response.json()));
      else {
        await response.body?.cancel();
        const until = limitedUntil(response, now());
        if (until) paused.set(host, until);
      }
    } catch {
      // 网络不通、超时或返回的不是 JSON，稍后再试。
    }
    if (title === null) {
      if (missing.size >= REMEMBERED) missing.clear();
      missing.set(source, now() + RETRY);
      return null;
    }
    const row = { title, fetched_at: new Date(now()).toISOString() };
    await db
      .insertInto("link_title")
      .values({ source, ...row })
      .onConflict((c) => c.column("source").doUpdateSet(row))
      .execute();
    return title;
  }

  function loadOnce(source: string, lookup: Lookup): Promise<string | null> {
    if ((missing.get(source) ?? 0) > now()) return Promise.resolve(null);
    const pending =
      running.get(source) ?? load(source, lookup).finally(() => running.delete(source));
    running.set(source, pending);
    return pending;
  }

  return async (target: LinkTarget, url: URL): Promise<string | null> => {
    const lookup = find(target, url);
    if (!lookup) return null;
    const source = lookup.body ? `${lookup.url} ${JSON.stringify(lookup.body)}` : lookup.url;
    const cached = await db
      .selectFrom("link_title")
      .select(["title", "fetched_at"])
      .where("source", "=", source)
      .executeTakeFirst();
    if (!cached) return loadOnce(source, lookup);
    if (Date.parse(cached.fetched_at) + FRESH < now())
      loadOnce(source, lookup).catch((error) => console.error(error));
    return cached.title;
  };
}

/** 提交说明等取第一行。 */
function clean(title: unknown): string | null {
  if (typeof title !== "string") return null;
  return title.trim().split("\n", 1)[0]?.trim().slice(0, 300) || null;
}

/** 被限流时返回可以再试的时间。 */
function limitedUntil({ status, headers }: Response, now: number): number | null {
  if (status !== 429 && !(status === 403 && headers.get("x-ratelimit-remaining") === "0"))
    return null;
  const wait = Number(headers.get("retry-after")) * 1000;
  const reset = Number(headers.get("x-ratelimit-reset")) * 1000;
  return Math.max(now + 60_000, now + (wait || 0), reset || 0);
}
