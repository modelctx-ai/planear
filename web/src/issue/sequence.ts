import { useContext, useEffect } from "react";
import type { Issue } from "../../../src/contract/index.ts";
import { perTab, TabId } from "../lib/tabs.ts";

/** 本标签页刚才那个列表中的任务与次序，详情页照着它切换上下条。刷新页面后没有。 */
const lists = perTab<Pick<Issue, "id" | "identifier">[]>();

export function useSequence(order: Issue[]) {
  const tab = useContext(TabId);
  useEffect(() => {
    const items = order.map(({ id, identifier }) => [id, { id, identifier }] as const);
    // 按标签分组时同一条会出现多次。
    lists.set(tab, [...new Map(items).values()]);
  });
}

export function usePlace(id: string) {
  const listed = lists.get(useContext(TabId)) ?? [];
  const index = listed.findIndex((issue) => issue.id === id);
  if (index < 0) return null;
  return {
    number: index + 1,
    total: listed.length,
    previous: listed[index - 1],
    next: listed[index + 1],
  };
}
