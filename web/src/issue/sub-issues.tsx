import { Plus, Tag } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import type { IssueDetail, LabelRef, MemberRef, Priority } from "../../../src/contract/index.ts";
import { labelMenu, memberItems, priorityItems } from "../common/choices.tsx";
import { MarkdownField } from "../common/field.tsx";
import { read, useIssues, write } from "../lib/api.ts";
import { plural, tr } from "../lib/i18n.ts";
import { PRIORITIES } from "../lib/names.ts";
import { Avatar, Dot, labelColor } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { PriorityIcon } from "../ui/icons.tsx";
import { keyName, keyText } from "../ui/keys.ts";
import { attempt, type Menu, openMenu, showMenu } from "../ui/overlay.tsx";
import { relabel } from "./create.tsx";
import { DISPLAY, propertiesOf } from "./display.tsx";
import { useDrag } from "./drag.ts";
import { IssueRow } from "./row.tsx";

const SHOWN = new Set([...propertiesOf(DISPLAY)].filter((name) => name !== "project"));

export function SubIssues({
  issue,
  adding = false,
  onClose,
}: {
  issue: IssueDetail;
  adding?: boolean;
  /** 不再继续新建。 */
  onClose: () => void;
}) {
  const [writing, setWriting] = useState(adding);
  const close = () => {
    setWriting(false);
    onClose();
  };
  const { items } = useIssues(
    { field: "parent", op: "in", values: [issue.id] },
    [{ field: "manual", direction: "asc" }],
    issue.children.length > 0,
  );
  const { done, total } = issue.subIssues;
  const drag = useDrag(null, null, "asc");
  return (
    <>
      <h2>
        {tr("子任务", "Sub-issues")}
        {total > 0 && (
          <span className="count">
            {done}/{total}
          </span>
        )}
        <span className="grow" />
        <IconButton
          label={tr("新建子任务", "New sub-issue")}
          pressed={writing}
          onClick={() => (writing ? close() : setWriting(true))}
        >
          <Plus />
        </IconButton>
      </h2>
      <div className="sub-list" {...drag.group(null)}>
        {items.map((child) => (
          <IssueRow key={child.id} issue={child} shown={SHOWN} drag={drag.item(child, null)} />
        ))}
      </div>
      {writing && <AddSubIssue issue={issue} close={close} />}
    </>
  );
}

interface SubDraft {
  title: string;
  description: string;
  priority: Priority;
  assignee: MemberRef | null;
  labels: LabelRef[];
}
const BLANK: SubDraft = {
  title: "",
  description: "",
  priority: "none",
  assignee: null,
  labels: [],
};
/** 收起后留着写过的内容，再打开时还在。 */
const drafts = new Map<string, SubDraft>();

/** 就地新建：标题里 ↵ 转到描述，⌘↵ 建好后接着写下一条，属性保留。 */
function AddSubIssue({ issue, close }: { issue: IssueDetail; close: () => void }) {
  const [draft, setDraft] = useState(() => drafts.get(issue.id) ?? BLANK);
  const patch = (next: Partial<SubDraft>) =>
    setDraft((now) => {
      const merged = { ...now, ...next };
      drafts.set(issue.id, merged);
      return merged;
    });
  const { title, description, priority, assignee, labels } = draft;
  const heading = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLTextAreaElement>(null);
  const properties = useRef<HTMLDivElement>(null);
  const create = (name: string, text = "") =>
    write("issue.create", {
      project: issue.projectId,
      parent: issue.id,
      title: name,
      description: text,
      priority,
      labels: labels.map((label) => label.id),
      ...(assignee && { assignee: assignee.id }),
    });
  const submit = async () => {
    if (!title.trim()) return heading.current?.focus();
    if (!(await attempt(() => create(title.trim(), description.trim())))) return;
    patch({ title: "", description: "" });
    heading.current?.focus();
  };
  const menus = {
    priority: (): Menu => ({
      placeholder: tr("优先级", "Priority"),
      hint: keyText("alt+p"),
      items: priorityItems(priority, (next) => patch({ priority: next })),
    }),
    assignee: async (): Promise<Menu> => {
      const members = await read("member.list", {});
      return {
        placeholder: tr("指派给", "Assign to"),
        hint: keyText("alt+a"),
        items: await memberItems(assignee?.id ?? null, (id) =>
          patch({ assignee: members.find((member) => member.id === id) ?? null }),
        ),
      };
    },
    labels: () =>
      labelMenu(
        labels,
        async (change) => {
          const all = await read("label.list", {});
          const added = "addLabels" in change ? change.addLabels : [];
          const dropped = "removeLabels" in change ? change.removeLabels : [];
          const now = drafts.get(issue.id)?.labels ?? [];
          patch({ labels: relabel(now, all, added, dropped) });
        },
        keyText("alt+l"),
      ),
  };
  const chip = (of: keyof typeof menus, name: string, icon: ReactNode, value?: string) => (
    <button
      type="button"
      className={value ? "chip" : "chip unset"}
      data-property={of}
      aria-label={value ? tr(`${name}：${value}`, `${name}: ${value}`) : name}
      onClick={(event) => void showMenu(menus[of](), event.currentTarget)}
    >
      {icon}
      {value ?? name}
    </button>
  );
  const byKey: Record<string, keyof typeof menus> = {
    "alt+p": "priority",
    "alt+a": "assignee",
    "alt+l": "labels",
  };
  return (
    <form
      className="sub-form"
      aria-label={tr("新建子任务", "New sub-issue")}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        const of = byKey[keyName(event.nativeEvent)];
        if (of)
          void showMenu(menus[of](), properties.current?.querySelector(`[data-property="${of}"]`));
        else if (event.key === "Escape") close();
        else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void submit();
        else return;
        event.preventDefault();
      }}
    >
      <input
        ref={heading}
        className="title"
        autoFocus
        autoComplete="off"
        aria-label={tr("子任务标题", "Sub-issue title")}
        placeholder={tr("标题", "Title")}
        value={title}
        onChange={(event) => patch({ title: event.target.value })}
        onPaste={(event) => {
          const lines = event.clipboardData
            .getData("text/plain")
            .split(/\r?\n/)
            .map((line) => line.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ x]\]\s+)?/, "").trim())
            .filter(Boolean);
          if (lines.length < 2) return;
          event.preventDefault();
          openMenu({
            anchor: event.currentTarget,
            placeholder: tr("粘贴了多行", "Pasted several lines"),
            items: [
              {
                key: "each",
                label: tr(
                  `每行一条，共 ${lines.length} 条`,
                  `One each, ${plural(lines.length, "issue")}`,
                ),
                run: () =>
                  void attempt(async () => {
                    for (const line of lines) await create(line);
                  }),
              },
              {
                key: "one",
                label: tr("合成一条", "A single issue"),
                run: () => patch({ title: lines.join(" ") }),
              },
            ],
          });
        }}
        onKeyDown={(event) => {
          const plain = !event.metaKey && !event.ctrlKey && !event.nativeEvent.isComposing;
          if (event.key !== "Enter" || !plain) return;
          event.preventDefault();
          body.current?.focus();
        }}
      />
      <MarkdownField
        ref={body}
        rows={1}
        aria-label={tr("子任务描述", "Sub-issue description")}
        placeholder={tr("描述", "Description")}
        value={description}
        onChange={(event) => patch({ description: event.target.value })}
      />
      <div className="properties-row" ref={properties}>
        {chip(
          "priority",
          tr("优先级", "Priority"),
          <PriorityIcon priority={priority} />,
          priority === "none" ? undefined : PRIORITIES[priority],
        )}
        {chip("assignee", tr("经办人", "Assignee"), <Avatar member={assignee} />, assignee?.name)}
        {chip(
          "labels",
          tr("标签", "Labels"),
          labels.length ? (
            labels.map((label) => <Dot key={label.id} color={labelColor(label)} />)
          ) : (
            <Tag />
          ),
          labels.map((label) => label.name).join(tr("、", ", ")) || undefined,
        )}
        <span className="grow" />
        <button type="button" className="quiet" onClick={close}>
          {tr("取消", "Cancel")}
        </button>
        <button
          type="submit"
          className="primary"
          disabled={!title.trim()}
          title={tr(`新建 ${keyText("mod+Enter")}`, `Create ${keyText("mod+Enter")}`)}
        >
          {tr("新建", "Create")}
        </button>
      </div>
    </form>
  );
}
