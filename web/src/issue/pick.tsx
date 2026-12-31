import type { Issue } from "../../../src/contract/index.ts";
import { read } from "../lib/api.ts";
import { issuePath } from "../lib/paths.ts";
import { recents } from "../lib/recent.ts";
import { PhaseIcon } from "../ui/icons.tsx";
import { type Anchor, attempt, type Menu, type MenuItem, openMenu } from "../ui/overlay.tsx";

export const issueItem = (issue: Issue, run: (issue: Issue) => void): MenuItem => ({
  key: issue.id,
  label: `${issue.identifier} ${issue.title}`,
  icon: <PhaseIcon phase={issue.phase} />,
  href: issuePath(issue),
  run: () => run(issue),
});

export const searchIssues =
  (run: (issue: Issue) => void, except: Issue[] = []) =>
  async (value: string): Promise<MenuItem[]> => {
    const { items } = await read("issue.list", {
      filter: { field: "text", op: "matches", value },
      limit: 20,
    });
    return items
      .filter((issue) => !except.some(({ id }) => id === issue.id))
      .map((issue) => issueItem(issue, run));
  };

/** 选一条任务。没有输入时列出最近打开过的。 */
export function issueMenu(
  placeholder: string,
  run: (issue: Issue) => Promise<unknown>,
  {
    except = [],
    hint,
    none,
  }: { except?: Issue[]; hint?: string; none?: { label: string; run: () => void } } = {},
): Menu {
  const pick = (issue: Issue) => void attempt(() => run(issue));
  const search = searchIssues(pick, except);
  const visited = recents().filter(
    ({ kind, id }) => kind === "issue" && !except.some((issue) => issue.id === id),
  );
  return {
    placeholder,
    hint,
    items: [
      ...(none ? [{ key: "", ...none }] : []),
      ...visited.slice(0, 8).map(({ id, name, phase, href }) => ({
        key: id,
        label: name,
        icon: phase && <PhaseIcon phase={phase} />,
        href,
        run: () => void attempt(async () => run(await read("issue.get", { issue: id }))),
      })),
    ],
    // 本地已列出的不重复。
    search: async (text) => {
      const words = text.toLowerCase().split(/\s+/);
      const listed = visited
        .slice(0, 8)
        .filter(({ name }) => words.every((word) => name.toLowerCase().includes(word)));
      return (await search(text)).filter((item) => !listed.some(({ id }) => id === item.key));
    },
  };
}

export const pickIssue = (
  placeholder: string,
  anchor: Anchor,
  run: (issue: Issue) => Promise<unknown>,
) => openMenu({ anchor, ...issueMenu(placeholder, run) });
