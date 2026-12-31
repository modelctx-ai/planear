import { AsyncLocalStorage } from "node:async_hooks";

export type Locale = "zh" | "en";

const DEFAULT = process.env.SIGNAL_LANG || "zh";
if (DEFAULT !== "zh" && DEFAULT !== "en") throw new Error("SIGNAL_LANG: zh | en");
/** 工具与参数说明、服务说明和 Skills 在启动时确定，只用这一种语言。 */
export const DEFAULT_LOCALE: Locale = DEFAULT;

const current = new AsyncLocalStorage<Locale>();

/** 处理请求期间的报错等文字使用请求的语言。 */
export const withLocale = <T>(locale: Locale, run: () => T): T => current.run(locale, run);

/** 取 Accept-Language 的第一项，中英文以外用默认语言。 */
export function localeOf(header: string | undefined): Locale {
  const first = header?.trim().slice(0, 2).toLowerCase();
  return first === "zh" || first === "en" ? first : DEFAULT_LOCALE;
}

/** 同一句文案的中英文写在一处。 */
export const tr = <T>(zh: T, en: T): T =>
  (current.getStore() ?? DEFAULT_LOCALE) === "zh" ? zh : en;
