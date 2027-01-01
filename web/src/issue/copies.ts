import type { Issue, IssueDetail } from "../../../src/contract/index.ts";
import { read } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { cycleName, PRIORITIES } from "../lib/names.ts";
import { issuePath } from "../lib/paths.ts";
import { attempt, copy, toast } from "../ui/overlay.tsx";
import { listOf, type Targets } from "./change.ts";

/** 复制任务的编号、链接、分支名和正文。 */

const urlOf = (issue: Pick<Issue, "identifier">) => location.origin + issuePath(issue);
const joined = (issues: Targets, text: (issue: Issue) => string) =>
  listOf(issues).map(text).join("\n");
/** 编号加标题中的英文与数字，如 web-42-search-api。 */
function branchName({ identifier, title }: Pick<Issue, "identifier" | "title">) {
  const words = title.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return [identifier.toLowerCase(), ...words].join("-").slice(0, 60).replace(/-+$/, "");
}
const escaped = (text: string) => text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);
const nameOf = (issue: Issue) => `${issue.identifier} ${issue.title}`;

export const copies = {
  id: (issues: Targets) => copy(joined(issues, (issue) => issue.identifier)),
  /** 多条的链接打开只含它们的列表。 */
  link: (issues: Targets) => {
    const [first, ...rest] = listOf(issues);
    const ids = listOf(issues).map(({ identifier }) => identifier);
    return copy(first && !rest.length ? urlOf(first) : `${location.origin}/issues/${ids}`);
  },
  branch: (issues: Targets) => copy(joined(issues, branchName)),
  /** 粘贴到富文本处是带链接的标题，粘贴到纯文本处是 Markdown。 */
  title: (issues: Targets) =>
    attempt(async () => {
      const text = joined(issues, (issue) => `[${nameOf(issue)}](${urlOf(issue)})`);
      const html = listOf(issues)
        .map((issue) => `<a href="${urlOf(issue)}">${escaped(nameOf(issue))}</a>`)
        .join("<br>");
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": new Blob([text], { type: "text/plain" }),
          "text/html": new Blob([html], { type: "text/html" }),
        }),
      ]);
      toast(tr("已复制", "Copied"));
    }),
  markdown: (issues: Targets) =>
    attempt(async () => {
      const details = await Promise.all(
        listOf(issues).map(({ id }) => read("issue.get", { issue: id })),
      );
      await navigator.clipboard.writeText(details.map(markdownOf).join("\n\n---\n\n"));
      toast(tr("已复制", "Copied"));
    }),
};

/** 标题、链接、属性、描述、验收标准、提问与答复。 */
function markdownOf(issue: IssueDetail) {
  const facts: [string, string | null | undefined][] = [
    [tr("状态", "Status"), issue.status.name],
    [tr("优先级", "Priority"), issue.priority === "none" ? null : PRIORITIES[issue.priority]],
    [tr("经办人", "Assignee"), issue.assignee?.name],
    [tr("标签", "Labels"), issue.labels.map((label) => label.name).join(tr("、", ", "))],
    [tr("截止日期", "Due date"), issue.dueDate],
    [tr("周期", "Cycle"), issue.cycle && cycleName(issue.cycle)],
    [tr("里程碑", "Milestone"), issue.milestone?.name],
  ];
  const colon = tr("：", ": ");
  const section = (name: string, text: string) => (text ? `## ${name}\n\n${text}` : "");
  const questions = issue.questions
    .filter((question) => question.state !== "withdrawn")
    .map(({ body, options, answers }) => {
      const answer = answers.at(-1);
      const option = answer?.option != null ? options[answer.option] : null;
      return [`**${body}**`, option, answer?.text].filter(Boolean).join("\n\n");
    });
  return [
    `# [${nameOf(issue)}](${urlOf(issue)})`,
    facts.flatMap(([name, value]) => (value ? [`- ${name}${colon}${value}`] : [])).join("\n"),
    issue.description,
    section(tr("验收标准", "Acceptance criteria"), issue.acceptance),
    section(tr("提问", "Questions"), questions.join("\n\n")),
  ]
    .filter(Boolean)
    .join("\n\n");
}
