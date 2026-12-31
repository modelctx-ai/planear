import type { Issue } from "../../../src/contract/index.ts";
import { read } from "../lib/api.ts";
import { PhaseIcon } from "../ui/icons.tsx";
import { type Anchor, attempt, type MenuItem, openMenu } from "../ui/overlay.tsx";

export const searchIssues =
  (run: (issue: Issue) => void) =>
  async (value: string): Promise<MenuItem[]> => {
    const { items } = await read("issue.list", {
      filter: { field: "text", op: "matches", value },
      limit: 20,
    });
    return items.map((issue) => ({
      key: issue.id,
      label: `${issue.identifier} ${issue.title}`,
      icon: <PhaseIcon phase={issue.phase} />,
      run: () => run(issue),
    }));
  };

export const pickIssue = (
  placeholder: string,
  anchor: Anchor,
  run: (issue: Issue) => Promise<unknown>,
) =>
  openMenu({
    anchor,
    placeholder,
    items: [],
    search: searchIssues((issue) => void attempt(() => run(issue))),
  });
