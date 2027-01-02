import { useEffect } from "react";
import type { Phase } from "../../../src/contract/index.ts";

/** 最近打开过的，只存本浏览器。 */
export interface Recent {
  kind: "issue" | "project" | "document" | "view" | "graph" | "graph_node";
  id: string;
  name: string;
  href: string;
  phase?: Phase;
}
const KEY = "signal.recent";
const KEPT = 30;

export function recents(): Recent[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]");
  } catch {
    return [];
  }
}

/** 打开某个对象的页面时记下来，读到之前传空。 */
export function useVisited(visited: Recent | undefined | false) {
  const text = visited ? JSON.stringify(visited) : "";
  useEffect(() => {
    if (!text) return;
    const now: Recent = JSON.parse(text);
    const rest = recents().filter(({ id }) => id !== now.id);
    localStorage.setItem(KEY, JSON.stringify([now, ...rest].slice(0, KEPT)));
  }, [text]);
}
