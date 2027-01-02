export type Language = "system" | "zh" | "en";

const KEY = "language";
const saved = localStorage.getItem(KEY);
export const language: Language = saved === "zh" || saved === "en" ? saved : "system";

/** 页面加载时确定，切换后重新加载，因此模块级的文案也会更新。 */
export const locale: "zh" | "en" =
  language === "system" ? (navigator.language.startsWith("zh") ? "zh" : "en") : language;
/** 日期与排序使用的地区。 */
export const REGION = { zh: "zh-CN", en: "en-US" }[locale];

/** 同一句文案的中英文写在一处。 */
export const tr = <T>(zh: T, en: T): T => (locale === "zh" ? zh : en);

/** 英文的数量，如 1 issue、2 issues。 */
export const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;
/** 大数目分节，如 48,301。 */
export const number = (count: number) => count.toLocaleString("en-US");
export const duration = (ms: number) =>
  ms < 1000
    ? tr(`${ms} 毫秒`, `${ms} ms`)
    : tr(`${(ms / 1000).toFixed(1)} 秒`, `${(ms / 1000).toFixed(1)} s`);
export const list = (names: string[]) => names.join(tr("、", ", "));

export const LANGUAGES: Record<Language, string> = {
  system: tr("跟随系统", "System"),
  zh: "中文",
  en: "English",
};

export function setLanguage(next: Language) {
  localStorage.setItem(KEY, next);
  location.reload();
}
