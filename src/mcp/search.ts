const STOP = new Set(
  "a an the to of for on in at by with and or how is it my me i do can".split(" "),
);

/** 英文按单词，中文按相邻两字。说明里写 Issue，用的人常说任务或 task。 */
function termsOf(given: string): string[] {
  const text = given.replaceAll(/任务|\btasks?\b/gi, " issue ");
  const words = (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((word) => !STOP.has(word));
  const pairs = (text.match(/\p{Script=Han}+/gu) ?? []).flatMap((run) =>
    run.length < 2 ? [run] : Array.from({ length: run.length - 1 }, (_, i) => run.slice(i, i + 2)),
  );
  return [...words, ...pairs];
}

/** 单复数、时态等只差词尾的算同一个词。 */
function same(a: string, b: string): boolean {
  if (a === b) return true;
  if (!/^[a-z]/.test(a)) return false;
  let shared = 0;
  while (shared < a.length && a[shared] === b[shared]) shared += 1;
  const [short, long] = [Math.min(a.length, b.length), Math.max(a.length, b.length)];
  return shared >= 5 || (shared === short && short >= 3 && long - short <= 2);
}

/** 可检索的一项。texts 按重要程度从高到低排列。 */
export interface Indexed<T> {
  item: T;
  texts: Set<string>[];
}
export const indexed = <T>(item: T, texts: string[]): Indexed<T> => ({
  item,
  texts: texts.map((text) => new Set(termsOf(text))),
});

/** 按命中的词排序，少见的词分量更重。只留下与最佳结果相差不远的。 */
export function search<T>(items: Indexed<T>[], query: string): T[] {
  const scores = items.map(() => 0);
  for (const term of new Set(termsOf(query))) {
    const weights = items.map(({ texts }) => {
      const level = texts.findIndex((terms) => [...terms].some((own) => same(term, own)));
      return level < 0 ? 0 : 1 / 2 ** level;
    });
    const hits = weights.filter(Boolean).length;
    if (!hits) continue;
    const rarity = Math.log(1 + items.length / hits);
    weights.forEach((weight, i) => {
      scores[i] = (scores[i] ?? 0) + weight * rarity;
    });
  }
  const best = Math.max(...scores);
  return items
    .map(({ item }, i) => ({ item, score: scores[i] ?? 0 }))
    .filter(({ score }) => score > 0 && score >= best / 3)
    .sort((a, b) => b.score - a.score)
    .map(({ item }) => item);
}
