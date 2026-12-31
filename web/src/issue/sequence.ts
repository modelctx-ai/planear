import { useEffect } from "react";
import type { Issue } from "../../../src/contract/index.ts";

/** 刚才那个列表中的任务与次序，详情页照着它切换上下条。刷新页面后没有。 */
let listed: Pick<Issue, "id" | "identifier">[] = [];

export function useSequence(order: Issue[]) {
  useEffect(() => {
    // 按标签分组时同一条会出现多次。
    listed = [...new Map(order.map(({ id, identifier }) => [id, { id, identifier }])).values()];
  });
}

export function placeOf(id: string) {
  const index = listed.findIndex((issue) => issue.id === id);
  if (index < 0) return null;
  return {
    number: index + 1,
    total: listed.length,
    previous: listed[index - 1],
    next: listed[index + 1],
  };
}
