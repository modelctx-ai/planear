/** 写进轨迹之前的处理：隐去密钥，截短长文字。规则见 docs/design/traces.md。 */

const HIDDEN = "***";
const TEXT = 200;
const MESSAGE = 500;

const SECRET_NAME = /token|passw|secret|authorization|cookie|api[-_]?key|private[-_]?key/i;
const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*/g,
  /(?<=\/(?:join|reset)#)\S+/g,
  /(?<=\bBearer\s+)\S+/gi,
  /(?<=:\/\/[^\s/:@]*:)[^\s/@]+(?=@)/g,
  /(?<=(?:token|passw(?:or)?d|secret|api[-_]?key|密码|口令|令牌|密钥)["']?\s*[:=：]\s*["']?)[^\s"',，。]{4,}/gi,
  /\b(?:sk|rk|pk|ghp|gho|ghs|ghu|github_pat|glpat|xox[a-z]|lin_api|ntn|sgn|inv|rst)[-_][\w-]{8,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
];
/** 随机串：够长，且大小写和数字都有。本站的 ID 只含小写，不会误伤。 */
const RANDOM = /[\w-]{32,}/g;
const isRandom = (word: string) => /[a-z]/.test(word) && /[A-Z]/.test(word) && /\d/.test(word);

const hide = (text: string) =>
  SECRETS.reduce((left, pattern) => left.replace(pattern, HIDDEN), text).replace(RANDOM, (word) =>
    isRandom(word) ? HIDDEN : word,
  );

/** 先粗截再查找，几十 MB 的附件也不会拖慢；多留一段，免得密钥被截断后认不出来。 */
function clip(text: string, limit: number): string {
  const safe = hide(text.slice(0, limit * 5));
  if (safe.length <= limit && text.length <= limit * 5) return safe;
  return `${safe.slice(0, limit).toWellFormed()}… (${text.length})`;
}

export const safeMessage = (text: string) => clip(text, MESSAGE);
export const safeText = (text: string) => clip(text, TEXT);

/** 游标是随机串的样子，隐去后翻页会被看成重复查询。 */
const OPAQUE = new Set(["cursor", "page"]);

/** 入参的缩略。budget 为大致的字符上限，用完后其余写成省略号。 */
export function safeInput(input: unknown, budget: number): unknown {
  let left = budget;
  const visit = (value: unknown, name: string): unknown => {
    if (typeof value === "string") {
      const text = SECRET_NAME.test(name)
        ? HIDDEN
        : OPAQUE.has(name)
          ? value.slice(0, TEXT)
          : safeText(value);
      left -= text.length;
      return text;
    }
    if (typeof value !== "object" || value === null) {
      left -= 4;
      return value;
    }
    if (SECRET_NAME.test(name)) return HIDDEN;
    const kept: [string, unknown][] = [];
    const all = Object.entries(value);
    for (const [key, one] of all) {
      if (left <= 0) break;
      left -= Array.isArray(value) ? 1 : key.length;
      kept.push([safeText(key), visit(one, Array.isArray(value) ? name : key)]);
    }
    const rest = all.length - kept.length;
    if (Array.isArray(value)) {
      return [...kept.map(([, one]) => one), ...(rest ? [`… (+${rest})`] : [])];
    }
    return Object.fromEntries([...kept, ...(rest ? [["…", `+${rest}`] as const] : [])]);
  };
  return visit(input, "");
}

/** 只留字段名。 */
export const namesOnly = (input: unknown): unknown =>
  typeof input === "object" && input !== null && !Array.isArray(input)
    ? Object.fromEntries(Object.keys(input).map((key) => [safeText(key), "…"]))
    : "…";
