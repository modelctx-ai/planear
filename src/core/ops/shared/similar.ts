/** 判断两条反馈是否相同、相近，不读写数据。规则见 docs/design/feedback.md。 */

/** 只留文字和数字，忽略大小写、空白和标点。 */
export function matchKey(text: string): string {
  const key = text
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, "");
  return key || text;
}

const pairsOf = (key: string) =>
  new Set(Array.from({ length: Math.max(key.length - 1, 1) }, (_, i) => key.slice(i, i + 2)));

/** 提到的操作名，如 issue.list。 */
const namesIn = (text: string) =>
  new Set(Array.from(text.toLowerCase().matchAll(/[a-z_]+\.[a-z_]+/g), ([name]) => name));

const shared = (a: Set<string>, b: Set<string>) => [...a].filter((one) => b.has(one)).length;

const CLOSE = 0.25;

/** 两句话有多相近，不够相近时为 0。提到同一个操作也算。 */
export function closeness(a: string, b: string): number {
  const [left, right] = [pairsOf(matchKey(a)), pairsOf(matchKey(b))];
  const score = (2 * shared(left, right)) / (left.size + right.size);
  return shared(namesIn(a), namesIn(b)) ? score + CLOSE : score >= CLOSE ? score : 0;
}
