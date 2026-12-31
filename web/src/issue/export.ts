import type { Filter, Issue, Sort } from "../../../src/contract/index.ts";
import { read } from "../lib/api.ts";
import { dateOf } from "../lib/date.ts";
import { tr } from "../lib/i18n.ts";
import { cycleName, PRIORITIES } from "../lib/names.ts";
import { attempt, toast } from "../ui/overlay.tsx";

const day = (at: string | null) => (at ? dateOf(new Date(at)) : "");
const COLUMNS: [name: string, value: (issue: Issue, project: string) => string | number | null][] =
  [
    [tr("编号", "ID"), (issue) => issue.identifier],
    [tr("标题", "Title"), (issue) => issue.title],
    [tr("状态", "Status"), (issue) => issue.status.name],
    [
      tr("优先级", "Priority"),
      ({ priority }) => (priority === "none" ? null : PRIORITIES[priority]),
    ],
    [tr("预估", "Estimate"), (issue) => issue.estimate],
    [tr("经办人", "Assignee"), (issue) => issue.assignee?.name ?? null],
    [tr("标签", "Labels"), (issue) => issue.labels.map((label) => label.name).join(", ")],
    [tr("项目", "Project"), (_, project) => project],
    [tr("里程碑", "Milestone"), (issue) => issue.milestone?.name ?? null],
    [tr("周期", "Cycle"), (issue) => issue.cycle && cycleName(issue.cycle)],
    [tr("截止日期", "Due date"), (issue) => issue.dueDate],
    [tr("创建者", "Creator"), (issue) => issue.creator.name],
    [tr("创建时间", "Created"), (issue) => day(issue.createdAt)],
    [tr("更新时间", "Updated"), (issue) => day(issue.updatedAt)],
    [tr("结束时间", "Closed"), (issue) => day(issue.endedAt)],
  ];

/** 表格软件会把 = + - @ 开头的当公式执行，前面加撇号当文字。 */
function cell(value: string | number | null): string {
  const text = String(value ?? "");
  const safe = typeof value === "string" && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** 把条件内的全部任务存成 CSV 文件。 */
export const exportIssues = (filter: Filter, sort: Sort[], name: string) =>
  attempt(async () => {
    const projects = await read("project.list", {});
    const names = new Map(projects.map((project) => [project.id, project.name]));
    const issues: Issue[] = [];
    let cursor: string | null = null;
    do {
      const page: { items: Issue[]; nextCursor: string | null } = await read("issue.list", {
        filter,
        sort,
        limit: 200,
        ...(cursor && { cursor }),
      });
      issues.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    const rows = [
      COLUMNS.map(([title]) => cell(title)),
      ...issues.map((issue) =>
        COLUMNS.map(([, value]) =>
          cell(value(issue, names.get(issue.projectId) ?? issue.projectKey)),
        ),
      ),
    ];
    // 开头的标记让 Excel 按 UTF-8 打开。
    const text = `\uFEFF${rows.map((row) => row.join(",")).join("\r\n")}\r\n`;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
    link.download = `${name} ${dateOf(new Date())}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
    toast(tr(`已导出 ${issues.length} 条`, `Exported ${issues.length}`));
  });
