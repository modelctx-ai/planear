import { FileText, Link2, Plus, X } from "lucide-react";
import { Link } from "wouter";
import type {
  DependencyCondition,
  IssueDetail,
  IssueRef,
  LinkChange,
  LinkItem,
} from "../../../src/contract/index.ts";
import { LinkEditor } from "../common/link-editor.tsx";
import { ItemLink, isUntitled, titleOr } from "../common/links.tsx";
import { Markdown } from "../common/markdown.tsx";
import { pasteLink } from "../common/pasted.ts";
import { useRead, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { cycleName, PRIORITIES, REVIEW_MODES, UNMET } from "../lib/names.ts";
import { Avatar, LabelChip, None, sessionName, Time } from "../ui/bits.tsx";
import { DateInput, IconButton } from "../ui/controls.tsx";
import { Dialog, textOf } from "../ui/dialog.tsx";
import { PhaseIcon, PriorityIcon } from "../ui/icons.tsx";
import { openDialog } from "../ui/overlay.tsx";
import { updateIssue } from "./change.ts";
import { pickIssue } from "./pick.tsx";
import {
  openAssigneeMenu,
  openCycleMenu,
  openIssueLabelMenu,
  openMilestoneMenu,
  openPriorityMenu,
  openReviewModeMenu,
} from "./property-menus.tsx";
import { openStatusMenu } from "./status.tsx";

export const RefRow = ({ issue }: { issue: IssueRef }) => (
  <Link href={`/issue/${issue.identifier}`} className="ref">
    <PhaseIcon phase={issue.phase} />
    <span className="identifier">{issue.identifier}</span>
    <span className="truncate">{issue.title}</span>
  </Link>
);

export function Properties({ issue }: { issue: IssueDetail }) {
  const { claim: held, progress } = issue;
  const conditions = issue.dependencies.conditions;
  const { data: project } = useRead("project.get", { project: issue.projectId });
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
      <dl>
        <dt>{tr("状态", "Status")}</dt>
        <dd>
          <button type="button" onClick={(e) => void openStatusMenu(issue, e.currentTarget)}>
            <PhaseIcon phase={issue.phase} /> {issue.status.name}
          </button>
        </dd>
        <dt>{tr("优先级", "Priority")}</dt>
        <dd>
          <button type="button" onClick={(e) => openPriorityMenu(issue, e.currentTarget)}>
            <PriorityIcon priority={issue.priority} /> {PRIORITIES[issue.priority]}
          </button>
        </dd>
        <dt>{tr("经办人", "Assignee")}</dt>
        <dd>
          <button type="button" onClick={(e) => void openAssigneeMenu(issue, e.currentTarget)}>
            <Avatar member={issue.assignee} /> {issue.assignee?.name ?? <None />}
          </button>
        </dd>
        <dt>{tr("标签", "Labels")}</dt>
        <dd>
          <button
            type="button"
            aria-label={tr("标签", "Labels")}
            onClick={(e) => void openIssueLabelMenu(issue, e.currentTarget)}
          >
            {issue.labels.map((label) => (
              <LabelChip key={label.id} label={label} />
            ))}
            {issue.labels.length === 0 && <None />}
          </button>
        </dd>
        {Boolean(issue.milestone || project?.milestones.length) && (
          <>
            <dt>{tr("里程碑", "Milestone")}</dt>
            <dd>
              <button
                type="button"
                aria-label={tr("里程碑", "Milestone")}
                onClick={(e) => void openMilestoneMenu(issue, e.currentTarget)}
              >
                {issue.milestone?.name ?? <None />}
              </button>
            </dd>
          </>
        )}
        {Boolean(issue.cycle || project?.team) && (
          <>
            <dt>{tr("周期", "Cycle")}</dt>
            <dd>
              <button
                type="button"
                aria-label={tr("周期", "Cycle")}
                onClick={(e) => void openCycleMenu(issue, e.currentTarget)}
              >
                {issue.cycle ? cycleName(issue.cycle) : <None />}
              </button>
            </dd>
          </>
        )}
        <dt>{tr("截止", "Due")}</dt>
        <dd>
          <DateInput
            label={tr("截止日期", "Due date")}
            empty={tr("无", "None")}
            value={issue.dueDate ?? ""}
            onChange={(date) => void updateIssue(issue, { dueDate: date || null })}
          />
        </dd>
        <dt>{tr("验收", "Review")}</dt>
        <dd>
          <button type="button" onClick={(e) => openReviewModeMenu(issue, e.currentTarget)}>
            {REVIEW_MODES[issue.reviewMode.effective]}
          </button>
        </dd>
      </dl>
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
