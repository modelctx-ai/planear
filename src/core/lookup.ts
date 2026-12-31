/** 去掉空值和重复，用于按 ID 批量读取。 */
export const unique = (values: (string | null | undefined)[]) => [
  ...new Set(values.filter((v): v is string => Boolean(v))),
];

/** 外键保证记录存在，取不到说明查询漏读。 */
export function required<T>(map: ReadonlyMap<string, T>, id: string): T {
  const value = map.get(id);
  if (value === undefined) throw new Error(`缺少引用的记录：${id}`);
  return value;
}
