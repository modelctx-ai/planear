import { Plus } from "lucide-react";
import { useRef, useState } from "react";
import type { IssueDetail } from "../../../src/contract/index.ts";
import { useIssues, write } from "../lib/api.ts";
import { plural, tr } from "../lib/i18n.ts";
import { IconButton } from "../ui/controls.tsx";
import { PhaseIcon } from "../ui/icons.tsx";
import { attempt, openMenu } from "../ui/overlay.tsx";
import { createIssue } from "./create.tsx";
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
        {writing && <AddSubIssue issue={issue} close={close} />}
      </div>
    </>
  );
}

/** 逐条新建：↵ 建好后接着写下一条，⇧↵ 改用完整的弹窗。 */
function AddSubIssue({ issue, close }: { issue: IssueDetail; close: () => void }) {
  const field = useRef<HTMLInputElement>(null);
  const create = (title: string) =>
    write("issue.create", { project: issue.projectId, parent: issue.id, title });
  const clear = () => {
    if (field.current) field.current.value = "";
  };
  return (
    <div className="row">
      <PhaseIcon phase="todo" />
      <input
        ref={field}
        className="inline"
        autoFocus
        aria-label={tr("子任务标题", "Sub-issue title")}
        placeholder={tr("标题", "Title")}
        onBlur={(event) => !event.target.value.trim() && event.relatedTarget && close()}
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
                    clear();
                  }),
              },
              {
                key: "one",
                label: tr("合成一条", "A single issue"),
                run: () => {
                  if (field.current) field.current.value = lines.join(" ");
                },
              },
            ],
          });
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") return close();
          if (event.key !== "Enter") return;
          event.preventDefault();
          const title = event.currentTarget.value.trim();
          if (event.shiftKey) {
            close();
            void createIssue({ project: issue.projectId, parent: issue.id, content: { title } });
          } else if (title) void attempt(() => create(title)).then((done) => done && clear());
        }}
      />
    </div>
  );
}
