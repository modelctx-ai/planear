import type { Db } from "../db/open.ts";

const LOOPBACK = /^(localhost|127\.[\d.]+|\[::1\])$/;

/**
 * 记下成员访问本服务用过的网址，网页据此认出正文里用别的地址写的站内链接。
 * 只指向访问者自己电脑的不记，换个人打开就是别的服务。
 */
export function rememberAddresses(db: Db) {
  const seen = new Set<string>();
  return async (origin: string) => {
    if (seen.has(origin) || LOOPBACK.test(new URL(origin).hostname)) return;
    seen.add(origin);
    await db
      .insertInto("address")
      .values({ origin, created_at: new Date().toISOString() })
      .onConflict((conflict) => conflict.doNothing())
      .execute();
  };
}
