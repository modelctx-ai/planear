import {
  AlarmClock,
  BadgeCheck,
  Box,
  Calendar,
  FileText,
  GitBranch,
  Hash,
  Link2,
  Milestone,
  Plus,
  RefreshCw,
  Repeat,
  Tag,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "wouter";
import type {
  DependencyCondition,
  IssueDetail,
  IssueRef,
  LinkChange,
  LinkItem,
} from "../../../src/contract/index.ts";
import { timeText } from "../common/later.tsx";
import { LinkEditor } from "../common/link-editor.tsx";
import { ItemLink, isUntitled, titleOr } from "../common/links.tsx";
import { Markdown } from "../common/markdown.tsx";
import { pasteLink } from "../common/pasted.ts";
import { useRead, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { cycleName, everyName, PRIORITIES, REVIEW_MODES, UNMET } from "../lib/names.ts";
import { Avatar, LabelChip, sessionName, Time } from "../ui/bits.tsx";
import { DateInput, IconButton } from "../ui/controls.tsx";
import { Dialog, textOf } from "../ui/dialog.tsx";
import { PhaseIcon, PriorityIcon } from "../ui/icons.tsx";
import { openDialog, showMenu } from "../ui/overlay.tsx";
import { reminderMenu } from "./actions.tsx";
import { updateIssue } from "./change.ts";
import { copies } from "./copies.ts";
import { pickIssue } from "./pick.tsx";
import {
  assigneeMenu,
  cycleMenu,
  labelsMenu,
  milestoneMenu,
  priorityMenu,
  reviewModeMenu,
} from "./property-menus.tsx";
import { recurMenu } from "./recurrence.tsx";
import { statusMenu } from "./status.tsx";

export const RefRow = ({ issue }: { issue: IssueRef }) => (
  <Link href={`/issue/${issue.identifier}`} className="ref">
    <PhaseIcon phase={issue.phase} />
    <span className="identifier">{issue.identifier}</span>
    <span className="truncate">{issue.title}</span>
  </Link>
);

/** 还没填的属性，写出点它会做什么。 */
const Unset = ({ children }: { children: ReactNode }) => <span className="muted">{children}</span>;

export function Properties({ issue }: { issue: IssueDetail }) {
  const { claim: held, progress } = issue;
  const conditions = issue.dependencies.conditions;
  const { data: project } = useRead("project.get", { project: issue.projectId });
  const { data: reminders } = useRead("reminder.list", {});
  const reminder = reminders?.find((r) => r.issue.id === issue.id);
  const replace = (next: DependencyCondition[], added: { upstream: string }[] = []) =>
    updateIssue(issue, {
      dependencies: {
        mode: issue.dependencies.mode,
        conditions: [
          ...next.map((c) => ({
            upstream: c.upstream.id,
            ...(c.field !== null && c.equals !== null && { field: c.field, equals: c.equals }),
          })),
          ...added,
        ],
      },
    });
  return (
    <aside className="properties">
      <div className="copies">
        <IconButton label={tr("复制链接", "Copy link")} onClick={() => copies.link(issue)}>
          <Link2 />
        </IconButton>
        <IconButton label={tr("复制编号", "Copy ID")} onClick={() => copies.id(issue)}>
          <Hash />
        </IconButton>
        <IconButton
          label={tr("复制分支名", "Copy branch name")}
          onClick={() => copies.branch(issue)}
        >
          <GitBranch />
        </IconButton>
      </div>
      <section className="values">
        <h3>{tr("属性", "Properties")}</h3>
        <button type="button" onClick={(e) => void showMenu(statusMenu(issue), e.currentTarget)}>
          <PhaseIcon phase={issue.phase} /> {issue.status.name}
        </button>
        <button type="button" onClick={(e) => void showMenu(priorityMenu(issue), e.currentTarget)}>
          <PriorityIcon priority={issue.priority} />
          {issue.priority === "none" ? (
            <Unset>{tr("设置优先级", "Set priority")}</Unset>
          ) : (
            PRIORITIES[issue.priority]
          )}
        </button>
        <button type="button" onClick={(e) => void showMenu(assigneeMenu(issue), e.currentTarget)}>
          <Avatar member={issue.assignee} />
          {issue.assignee?.name ?? <Unset>{tr("指派给", "Assign")}</Unset>}
        </button>
        {Boolean(issue.milestone || project?.milestones.length) && (
          <button
            type="button"
            aria-label={tr("里程碑", "Milestone")}
            onClick={(e) => void showMenu(milestoneMenu(issue), e.currentTarget)}
          >
            <Milestone />
            {issue.milestone?.name ?? <Unset>{tr("归入里程碑", "Add to milestone")}</Unset>}
          </button>
        )}
        {Boolean(issue.cycle || project?.team) && (
          <button
            type="button"
            aria-label={tr("周期", "Cycle")}
            onClick={(e) => void showMenu(cycleMenu(issue), e.currentTarget)}
          >
            <RefreshCw />
            {issue.cycle ? cycleName(issue.cycle) : <Unset>{tr("排入周期", "Add to cycle")}</Unset>}
          </button>
        )}
        <span className="due-value">
          <Calendar />
          <DateInput
            label={tr("截止日期", "Due date")}
            empty={tr("设置截止日期", "Set due date")}
            value={issue.dueDate ?? ""}
            onChange={(date) => void updateIssue(issue, { dueDate: date || null })}
          />
        </span>
        <button
          type="button"
          onClick={(e) => void showMenu(reviewModeMenu(issue), e.currentTarget)}
        >
          <BadgeCheck /> {REVIEW_MODES[issue.reviewMode.effective]}
        </button>
        {issue.recurrence && (
          <button
            type="button"
            aria-label={tr("定时重复", "Repeat")}
            onClick={(e) => void showMenu(recurMenu(issue), e.currentTarget)}
          >
            <Repeat /> {everyName(issue.recurrence.every)}
          </button>
        )}
        {reminder && (
          <button
            type="button"
            aria-label={tr("提醒", "Reminder")}
            onClick={(e) => void showMenu(reminderMenu(issue), e.currentTarget)}
          >
            <AlarmClock /> {timeText(new Date(reminder.at))}
          </button>
        )}
      </section>
      <section className="values">
        <h3>{tr("标签", "Labels")}</h3>
        <button
          type="button"
          aria-label={tr("标签", "Labels")}
          onClick={(e) => void showMenu(labelsMenu(issue), e.currentTarget)}
        >
          {issue.labels.map((label) => (
            <LabelChip key={label.id} label={label} />
          ))}
          {issue.labels.length === 0 && (
            <>
              <Tag /> <Unset>{tr("添加标签", "Add label")}</Unset>
            </>
          )}
        </button>
      </section>
      <section className="values">
        <h3>{tr("项目", "Project")}</h3>
        <Link href={`/project/${issue.projectKey}`}>
          <Box /> <span className="truncate">{project?.name ?? issue.projectKey}</span>
        </Link>
      </section>
      {held && (
        <section className={issue.stalled ? "holder stalled" : "holder"}>
          <header>
            <Avatar member={held.session.member} />
            <b className="truncate">{sessionName(held.session)}</b>
            <span className="grow" />
            <Time at={progress?.at ?? held.startedAt} />
          </header>
          {progress && <Markdown text={progress.text} />}
        </section>
      )}
      <section>
        <h3>
          {tr("依赖", "Dependencies")}
          <IconButton
            label={tr("添加依赖", "Add dependency")}
            onClick={(e) =>
              pickIssue(
                tr("要等哪条任务", "Which issue must finish first"),
                e.currentTarget,
                (upstream) => replace(conditions, [{ upstream: upstream.id }]),
              )
            }
          >
            <Plus />
          </IconButton>
        </h3>
        {conditions.map((c) => (
          <Condition
            key={`${c.upstream.id} ${c.field}`}
            condition={c}
            remove={() => void replace(conditions.filter((other) => other !== c))}
          />
        ))}
      </section>
      <section>
        <h3>
          {tr("链接", "Links")}
          <IconButton label={tr("添加链接", "Add link")} onClick={() => addLink(issue)}>
            <Plus />
          </IconButton>
        </h3>
        {issue.links.map((link) => (
          <div key={link.url} className="condition">
            <LinkEditor
              url={link.url}
              text={isUntitled(link) ? "" : link.title}
              save={(change) => editLink(issue, link, change)}
            >
              <ItemLink link={link} className="ref" icon={<Link2 />} />
            </LinkEditor>
            <IconButton
              label={tr("移除链接", "Remove link")}
              onClick={() => void updateIssue(issue, { removeLinks: [link.url] })}
            >
              <X />
            </IconButton>
          </div>
        ))}
      </section>
      {issue.documents.length > 0 && (
        <section>
          <h3>{tr("文档", "Documents")}</h3>
          {issue.documents.map((d) => (
            <Link key={d.id} href={`/document/${d.id}`} className="ref">
              <FileText className="muted" />
              <span className="truncate">{d.title}</span>
            </Link>
          ))}
        </section>
      )}
      {issue.dependents.length > 0 && (
        <section>
          <h3>{tr("影响", "Blocking")}</h3>
          {issue.dependents.map((d) => (
            <RefRow key={d.id} issue={d} />
          ))}
        </section>
      )}
      {(issue.duplicateOf || issue.duplicates.length > 0) && (
        <section>
          <h3>
            {issue.duplicateOf ? tr("重复，以此为准", "Duplicate of") : tr("重复", "Duplicates")}
          </h3>
          {issue.duplicateOf && <RefRow issue={issue.duplicateOf} />}
          {issue.duplicates.map((d) => (
            <RefRow key={d.id} issue={d} />
          ))}
        </section>
      )}
      <section>
        <h3>
          {tr("相关", "Related")}
          <IconButton
            label={tr("添加相关任务", "Add related issue")}
            onClick={(e) =>
              pickIssue(tr("相关任务", "Related issues"), e.currentTarget, (other) =>
                updateIssue(issue, { related: [...issue.related.map((r) => r.id), other.id] }),
              )
            }
          >
            <Plus />
          </IconButton>
        </h3>
        {issue.related.map((r) => (
          <RefRow key={r.id} issue={r} />
        ))}
        {issue.discoveredFrom && <RefRow issue={issue.discoveredFrom} />}
      </section>
    </aside>
  );
}

const editLink = (issue: IssueDetail, link: LinkItem, change: LinkChange) => {
  const url = new URL(change.url ?? link.url, location.origin).href;
  const text = change.text ?? (isUntitled(link) ? "" : link.title);
  return write("issue.update", {
    issue: issue.id,
    version: issue.version,
    ...(url !== link.url && { removeLinks: [link.url] }),
    addLinks: [{ title: titleOr(text, url), url }],
  });
};

const addLink = (issue: IssueDetail) =>
  openDialog(
    <Dialog
      title={tr("添加链接", "Add link")}
      submit={tr("添加", "Add")}
      onSubmit={(form) => {
        const url = textOf(form, "url");
        const title = titleOr(textOf(form, "title"), url);
        return write("issue.update", {
          issue: issue.id,
          version: issue.version,
          addLinks: [{ title, url }],
        });
      }}
    >
      <input
        type="url"
        name="url"
        required
        data-focus
        aria-label={tr("网址", "URL")}
        placeholder="https://"
        onPaste={pasteLink("title")}
      />
      <input
        name="title"
        aria-label={tr("标题", "Title")}
        placeholder={tr("标题（可不填）", "Title (optional)")}
      />
    </Dialog>,
  );

function Condition({
  condition: c,
  remove,
}: {
  condition: DependencyCondition;
  remove: () => void;
}) {
  const text = c.reason && c.reason !== "not_done" ? UNMET[c.reason] : null;
  return (
    <div className={c.satisfied ? "condition" : "condition unmet"}>
      <RefRow issue={c.upstream} />
      <IconButton label={tr("移除依赖", "Remove dependency")} onClick={remove}>
        <X />
      </IconButton>
      {c.field !== null && (
        <p className="muted">
          {c.field} = {String(c.equals)}
          {c.actual !== null &&
            !c.satisfied &&
            tr(`，实际为 ${String(c.actual)}`, `, got ${String(c.actual)}`)}
        </p>
      )}
      {text && !(c.actual !== null) && <p className="muted">{text}</p>}
    </div>
  );
}
