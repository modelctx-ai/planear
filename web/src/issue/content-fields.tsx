import { type ReactNode, useState } from "react";
import type { Issue, IssueTemplate, Label, Member, Priority } from "../../../src/contract/index.ts";
import { LabelChips } from "../common/choices.tsx";
import { MarkdownField } from "../common/field.tsx";
import { read } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { PRIORITIES } from "../lib/names.ts";
import { textOf } from "../ui/dialog.tsx";

/** 模板与定时任务共用：新任务的内容。 */
export type Content = Partial<
  Pick<IssueTemplate, "title" | "description" | "acceptance" | "priority" | "labels" | "assignee"> &
    Pick<Issue, "estimate">
>;
export interface Choices {
  labels: Label[];
  members: Member[];
}

/** 可选的标签与成员。已停用但正在用的仍列出。 */
export async function choicesFor({ labels: used, assignee }: Content): Promise<Choices> {
  const [labels, members] = await Promise.all([read("label.list", {}), read("member.list", {})]);
  return {
    labels: labels.filter((l) => !l.disabled || used?.some((own) => own.id === l.id)),
    members: members.filter((m) => !m.disabled || m.id === assignee?.id),
  };
}

export const contentOf = (form: FormData) => ({
  title: textOf(form, "title"),
  description: textOf(form, "description"),
  acceptance: textOf(form, "acceptance"),
  priority: textOf(form, "priority") as Priority,
  assignee: textOf(form, "assignee") || null,
  labels: form.getAll("label").map(String),
});

export function ContentFields({
  initial,
  labels,
  members,
  titled = false,
  children,
}: Choices & {
  initial: Content;
  /** 标题必填。 */
  titled?: boolean;
  /** 排在属性最前的选项。 */
  children?: ReactNode;
}) {
  const [chosen, setChosen] = useState(initial.labels?.map((l) => l.id) ?? []);
  return (
    <>
      <input
        name="title"
        className="title"
        required={titled}
        data-focus={titled || undefined}
        aria-label={tr("标题", "Title")}
        placeholder={tr("标题", "Title")}
        defaultValue={initial.title}
      />
      <MarkdownField
        name="description"
        rows={5}
        aria-label={tr("描述", "Description")}
        placeholder={tr("描述", "Description")}
        defaultValue={initial.description}
      />
      <MarkdownField
        name="acceptance"
        rows={3}
        aria-label={tr("验收标准", "Acceptance criteria")}
        placeholder={tr("验收标准", "Acceptance criteria")}
        defaultValue={initial.acceptance}
      />
      <div className="properties-row">
        {children}
        <select
          name="priority"
          aria-label={tr("优先级", "Priority")}
          defaultValue={initial.priority ?? "none"}
        >
          {(Object.keys(PRIORITIES) as Priority[]).map((p) => (
            <option key={p} value={p}>
              {PRIORITIES[p]}
            </option>
          ))}
        </select>
        <select
          name="assignee"
          aria-label={tr("经办人", "Assignee")}
          defaultValue={initial.assignee?.id ?? ""}
        >
          <option value="">{tr("无经办人", "No assignee")}</option>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </div>
      {chosen.map((label) => (
        <input key={label} type="hidden" name="label" value={label} />
      ))}
      <LabelChips labels={labels} chosen={chosen} onChange={setChosen} />
    </>
  );
}
