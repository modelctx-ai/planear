import {
  AlarmClock,
  BadgeCheck,
  Calendar,
  Eye,
  FileText,
  Link2,
  Milestone,
  Plus,
  RefreshCw,
  Repeat,
  Tag,
  Triangle,
  Waypoints,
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
import { useRead } from "../lib/api.ts";
import { shortDate } from "../lib/date.ts";
import { list, tr } from "../lib/i18n.ts";
import { cycleName, everyName, PRIORITIES, REVIEW_MODES, UNMET } from "../lib/names.ts";
import { issuePath } from "../lib/paths.ts";
import { Avatar, LabelChip, sessionName, Time } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { Dialog, textOf } from "../ui/dialog.tsx";
import { PhaseIcon, PriorityIcon } from "../ui/icons.tsx";
import { ObjectIcon } from "../ui/object-icon.tsx";
import { type Menu, type MenuItem, openDialog, openMenu, showMenu } from "../ui/overlay.tsx";
import { Value } from "../ui/value.tsx";
import { followersMenu, reminderMenu } from "./actions.tsx";
import { commit, inputOf, updateIssue } from "./change.ts";
import { estimateMenu, pointsName, useEstimated } from "./estimate.tsx";
import { groupMenu } from "./menu.tsx";
import {
  assigneeMenu,
  cycleMenu,
  dueMenu,
  labelsMenu,
  milestoneMenu,
  priorityMenu,
  reviewModeMenu,
} from "./property-menus.tsx";
import { recurMenu } from "./recurrence.tsx";
import { blockedByMenu, blocksMenu, relatedMenu } from "./relations.tsx";
import { endClaim, statusMenu } from "./status.tsx";

export const RefRow = ({ issue }: { issue: IssueRef }) => (
  <Link href={issuePath(issue)} className="ref">
    <PhaseIcon phase={issue.phase} />
    <span className="identifier">{issue.identifier}</span>
    <span className="truncate">{issue.title}</span>
  </Link>
);

export function Properties({ issue }: { issue: IssueDetail }) {
  const { claim: held, progress } = issue;
  const conditions = issue.dependencies.conditions;
  const { data: me } = useRead("member.me", {});
  const { data: project } = useRead("project.get", { project: issue.projectId });
  const estimated = useEstimated().has(issue.projectId);
  const { data: reminders } = useRead("reminder.list", {});
  const reminder = reminders?.find((r) => r.issue.id === issue.id);
  const remove = (gone: DependencyCondition) =>
    updateIssue(issue, {
      dependencies: {
        mode: issue.dependencies.mode,
        conditions: conditions.filter((c) => c !== gone).map(inputOf),
      },
    });
  const reviewMode = REVIEW_MODES[issue.reviewMode.effective];
  return (
    <aside className="properties">
      {held && (
        <section className={issue.stalled ? "holder stalled" : "holder"}>
          <header>
            <Avatar member={held.session.member} />
            <b className="truncate">{sessionName(held.session)}</b>
            <span className="grow" />
            <Time at={progress?.at ?? held.startedAt} />
          </header>
          {progress && <Markdown text={progress.text} />}
          {issue.stalled && held.session.member.id !== me?.id && (
            <button type="button" onClick={() => void endClaim(issue)}>
              {tr("收回", "Revoke")}
            </button>
          )}
        </section>
      )}
      <section className="values">
        <Value
          id="status"
          name={tr("状态", "Status")}
          value={issue.status.name}
          icon={<PhaseIcon phase={issue.phase} />}
          menu={() => statusMenu(issue)}
        />
        <Value
          id="priority"
          name={tr("优先级", "Priority")}
          value={issue.priority === "none" ? null : PRIORITIES[issue.priority]}
          icon={<PriorityIcon priority={issue.priority} />}
          menu={() => priorityMenu(issue)}
        />
        <Value
          id="assignee"
          name={tr("经办人", "Assignee")}
          value={issue.assignee?.name}
          icon={<Avatar member={issue.assignee} />}
          menu={() => assigneeMenu(issue)}
        />
        <Value
          id="due"
          name={tr("截止日期", "Due date")}
          value={issue.dueDate && shortDate(new Date(`${issue.dueDate}T00:00:00`))}
          icon={<Calendar />}
          menu={() => dueMenu(issue)}
        />
        {estimated && (
          <Value
            id="estimate"
            name={tr("预估", "Estimate")}
            value={issue.estimate ? pointsName(issue.estimate) : null}
            icon={<Triangle />}
            menu={() => estimateMenu(issue)}
          />
        )}
        <Value
          id="review"
          name={tr("验收方式", "Review mode")}
          value={reviewMode}
          icon={<BadgeCheck />}
          menu={() => reviewModeMenu(issue)}
        />
      </section>
      <section className="values">
        <Value
          id="labels"
          name={tr("标签", "Labels")}
          value={issue.labels.map((label) => label.name).join(tr("、", ", ")) || null}
          icon={<Tag />}
          menu={() => labelsMenu(issue)}
        >
          {issue.labels.length > 0 &&
            issue.labels.map((label) => <LabelChip key={label.id} label={label} />)}
        </Value>
      </section>
      <section className="values">
        <Link href={`/project/${issue.projectKey}`} data-value="project">
          <ObjectIcon kind="project" of={project} />
          <span className="truncate">{project?.name ?? issue.projectKey}</span>
        </Link>
        {Boolean(issue.milestone || project?.milestones.length) && (
          <Value
            id="milestone"
            name={tr("里程碑", "Milestone")}
            value={issue.milestone?.name}
            icon={<Milestone />}
            menu={() => milestoneMenu(issue)}
          />
        )}
        {Boolean(issue.cycle || project?.team) && (
          <Value
            id="cycle"
            name={tr("周期", "Cycle")}
            value={issue.cycle && cycleName(issue.cycle)}
            icon={<RefreshCw />}
            menu={() => cycleMenu(issue)}
          />
        )}
      </section>
      {(issue.recurrence || reminder) && (
        <section className="values">
          {issue.recurrence && (
            <Value
              name={tr("定时重复", "Repeat")}
              value={everyName(issue.recurrence.every)}
              icon={<Repeat />}
              menu={() => recurMenu(issue)}
            />
          )}
          {reminder && (
            <Value
              name={tr("提醒", "Reminder")}
              value={timeText(new Date(reminder.at))}
              icon={<AlarmClock />}
              menu={() => reminderMenu(issue)}
            />
          )}
        </section>
      )}
      <Relation
        name={tr("依赖", "Dependencies")}
        add={[tr("添加依赖", "Add dependency"), () => blockedByMenu(issue)]}
      >
        {conditions.map((c) => (
          <Condition
            key={`${c.upstream.id} ${c.field}`}
            condition={c}
            remove={() => void remove(c)}
          />
        ))}
      </Relation>
      <Relation
        name={tr("阻塞", "Blocking")}
        add={[tr("添加被它阻塞的任务", "Add blocked issue"), () => blocksMenu(issue)]}
      >
        {issue.dependents.map((d) => (
          <RefRow key={d.id} issue={d} />
        ))}
      </Relation>
      <Relation
        name={tr("相关", "Related")}
        add={[tr("添加相关任务", "Add related issue"), () => relatedMenu(issue)]}
      >
        {[...issue.related, ...(issue.discoveredFrom ? [issue.discoveredFrom] : [])].map((r) => (
          <RefRow key={r.id} issue={r} />
        ))}
      </Relation>
      <Relation
        name={issue.duplicateOf ? tr("重复，以此为准", "Duplicate of") : tr("重复", "Duplicates")}
      >
        {[...(issue.duplicateOf ? [issue.duplicateOf] : []), ...issue.duplicates].map((d) => (
          <RefRow key={d.id} issue={d} />
        ))}
      </Relation>
      <Relation
        name={tr("链接", "Links")}
        add={[
          tr("添加链接", "Add link"),
          () => {
            addLink(issue);
            return undefined;
          },
        ]}
      >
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
      </Relation>
      <Relation name={tr("文档", "Documents")}>
        {issue.documents.map((d) => (
          <Link key={d.id} href={`/document/${d.id}`} className="ref">
            <FileText className="muted" />
            <span className="truncate">{d.title}</span>
          </Link>
        ))}
      </Relation>
      <Relation name={tr("图谱", "Graphs")}>
        {issue.nodes.map((node) => (
          <Link key={node.id} href={`/node/${node.id}`} className="ref">
            <Waypoints className="muted" />
            <span className="truncate">{node.name}</span>
          </Link>
        ))}
      </Relation>
      <button
        type="button"
        className="quiet add-relation"
        onClick={(event) =>
          openMenu({ anchor: event.currentTarget, ...relationsMenu(issue), plain: true })
        }
      >
        <Plus /> {tr("添加关系", "Add relation")}
      </button>
      {issue.followers.length > 0 && (
        <button
          type="button"
          className="quiet followers"
          aria-label={tr(
            `关注者：${list(issue.followers.map((m) => m.name))}`,
            `Followers: ${list(issue.followers.map((m) => m.name))}`,
          )}
          onClick={(event) => void showMenu(followersMenu(issue), event.currentTarget)}
        >
          <Eye />
          {issue.followers.map((member) => (
            <Avatar key={member.id} member={member} />
          ))}
        </button>
      )}
    </aside>
  );
}

const relationsMenu = (issue: IssueDetail): Menu => {
  const relations = groupMenu(
    tr("添加关系", "Add relation"),
    ["parent", "blocked-by", "blocks", "related", "duplicate"],
    [issue],
  );
  return {
    ...relations,
    items: [
      ...(relations.items as MenuItem[]),
      {
        key: "link",
        label: tr("链接…", "Link…"),
        icon: <Link2 />,
        run: () => addLink(issue),
      },
    ],
  };
};

/** 一类关系，没有内容时整段不出现。 */
function Relation({
  name,
  add,
  children,
}: {
  name: string;
  add?: [label: string, open: () => Menu | undefined];
  children: ReactNode[];
}) {
  if (!children.length) return null;
  return (
    <section>
      <h3>
        {name}
        {add && (
          <IconButton
            label={add[0]}
            onClick={(event) => {
              const menu = add[1]();
              if (menu) void showMenu(menu, event.currentTarget);
            }}
          >
            <Plus />
          </IconButton>
        )}
      </h3>
      {children}
    </section>
  );
}

const editLink = (issue: IssueDetail, link: LinkItem, change: LinkChange) => {
  const url = new URL(change.url ?? link.url, location.origin).href;
  const text = change.text ?? (isUntitled(link) ? "" : link.title);
  return commit(issue, {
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
        return commit(issue, { addLinks: [{ title, url }] });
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
  const text =
    c.reason && c.reason !== "not_done"
      ? UNMET[c.reason]
      : c.answersChangedSince
        ? tr("答复在交付后有变", "An answer changed after the delivery")
        : null;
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
