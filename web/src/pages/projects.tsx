import { useState } from "react";
import { tr } from "../lib/i18n.ts";
import { ProjectBrowser } from "../project/browser.tsx";
import { DEFAULT_DISPLAY, NO_FILTER, type ProjectQuery } from "../project/query.ts";

const STORED = "projects-display";
/** 没有存成视图的条件与显示选项留在本浏览器，下次打开沿用。 */
function stored(): ProjectQuery {
  try {
    const { filter, ...display } = JSON.parse(localStorage.getItem(STORED) ?? "{}");
    const own = Object.entries(filter ?? {}).map(([field, keys]) => [
      field,
      (keys as string[]).map((key) => key || "none"),
    ]);
    return {
      filter: { ...NO_FILTER, ...Object.fromEntries(own) },
      display: { ...DEFAULT_DISPLAY, ...display },
    };
  } catch {
    return { filter: NO_FILTER, display: DEFAULT_DISPLAY };
  }
}

export function ProjectsPage() {
  const [query, setQuery] = useState(stored);
  return (
    <ProjectBrowser
      title={<h1>{tr("项目", "Projects")}</h1>}
      query={query}
      changed={
        JSON.stringify(query) !== JSON.stringify({ filter: NO_FILTER, display: DEFAULT_DISPLAY })
      }
      setQuery={(next) => {
        localStorage.setItem(STORED, JSON.stringify({ ...next.display, filter: next.filter }));
        setQuery(next);
      }}
    />
  );
}
