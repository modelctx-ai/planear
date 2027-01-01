import {
  AlarmClock,
  Archive,
  Calendar,
  CheckCheck,
  ChevronLeft,
  CircleDot,
  Ellipsis,
  Inbox,
  ListFilter,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import type { InboxReason, InboxTopic, Project } from "../../../src/contract/index.ts";
import { laterMenu } from "../common/later.tsx";
import { MarkdownLine } from "../common/markdown.tsx";
import { useRead, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { issuePath } from "../lib/paths.ts";
import { useStored } from "../lib/stored.ts";
import { Thread } from "../project/discussion.tsx";
import { Avatar, sessionName, Time } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { HealthIcon, PhaseIcon } from "../ui/icons.tsx";
import { keyText, useKeys } from "../ui/keys.ts";
import { ObjectIcon } from "../ui/object-icon.tsx";
import { type Anchor, attempt, type MenuItem, openMenu, pointOf, toast } from "../ui/overlay.tsx";
import { Empty, Loading, PageHeader } from "../ui/page.tsx";
import { remember } from "../ui/undo.ts";
import { DocumentPage } from "./documents.tsx";
import { IssuePage } from "./issue.tsx";
import { ProjectOverview } from "./project.tsx";

const REASONS: Record<InboxReason, string> = {
  mention: tr("提到了你", "mentioned you"),
  reply: tr("回复了你", "replied to you"),
  question: tr("向你提问", "asked you"),
  answer: tr("改了答复", "changed an answer"),
  follow: tr("有更新", "posted an update"),
  assignment: tr("交给你", "assigned you"),
  update: tr("发布了项目动态", "posted a project update"),
  due: tr("到了截止日", "is due"),
  reminder: tr("你设的提醒", "your reminder"),
};
const KINDS: Record<InboxReason, string> = {
  question: tr("提问", "Questions"),
  answer: tr("答复有变", "Changed answers"),
  mention: tr("提及", "Mentions"),
  reply: tr("回复", "Replies"),
  assignment: tr("指派", "Assignments"),
  follow: tr("关注的更新", "Followed"),
  update: tr("项目动态", "Project updates"),
  due: tr("到期", "Due"),
  reminder: tr("提醒", "Reminders"),
};
/** 到时间自动发出的，没有人，摘要也只是任务标题。 */
const SYSTEM: Partial<Record<InboxReason, ReactNode>> = {
  due: <Calendar />,
  reminder: <AlarmClock />,
};
const keyOf = (topic: InboxTopic) =>
  (topic.issue ?? topic.discussion ?? topic.document ?? topic.projectUpdate)?.id;
/** 答复改了之后要核对的任务。 */
const affectedBy = ({ items }: InboxTopic) => [
  ...new Map(items.flatMap(({ affects }) => affects).map((issue) => [issue.id, issue])).values(),
];
const idsOf = (topic: InboxTopic) => topic.items.map((item) => item.id);

function titleOf(topic: InboxTopic, projects: Project[]) {
  if (topic.issue) return `${topic.issue.identifier} ${topic.issue.title}`;
  const update = topic.projectUpdate;
  if (update) return projects.find((p) => p.id === update.projectId)?.name;
  return (topic.discussion ?? topic.document)?.title;
}

const isIn = (
  { id, key }: Project,
  { issue, discussion, document, projectUpdate }: InboxTopic,
): boolean =>
  issue
    ? issue.identifier.startsWith(`${key}-`)
    : (discussion ?? document ?? projectUpdate)?.projectId === id;

/** 移除后可用 ⌘Z 放回。unread 为原来未读的。 */
const undoable = (items: string[], unread: string[] = []) =>
  remember({
    versions: new Map(),
    revert: async () => {
      await write("inbox.restore", { items });
      if (unread.length) await write("inbox.mark_unread", { items: unread });
      return [];
    },
  });

const snooze = (topic: InboxTopic, until: Date | null) =>
  attempt(() =>
    write("inbox.snooze", { items: idsOf(topic), until: until?.toISOString() ?? null }),
  );

const openSnoozeMenu = (topic: InboxTopic, anchor?: Anchor) =>
  openMenu({
    anchor,
    ...laterMenu(tr("稍后提醒", "Snooze until"), (until) => snooze(topic, until), { hint: "H" }),
  });

/** 打开即标已读。 */
export function InboxPage() {
  const [snoozed, setSnoozed] = useState(false);
  const { data, error } = useRead("inbox.list", { unreadOnly: false, limit: 100, snoozed });
  const { data: projects = [] } = useRead("project.list", {});
  const [chosen, setChosen] = useState<string>();
  const [unreadOnly, setUnreadOnly] = useStored<true>("inbox unread");
  const [reason, setReason] = useState<InboxReason | null>(null);
  const [within, setWithin] = useState<string | null>(null);
  const all = data?.topics ?? [];
  /** 有消息的项目，正在按它筛选的一直列出。 */
  const sources = projects.filter(
    (project) => project.id === within || all.some((topic) => isIn(project, topic)),
  );
  const chosenProject = projects.find(({ id }) => id === within);
  // 正在看的已标为已读，仍留在列表里。
  const topics = all.filter(
    (topic) =>
      (!unreadOnly || topic.unread > 0 || keyOf(topic) === chosen) &&
      (!reason || topic.items.some((item) => item.reason === reason)) &&
      (!chosenProject || isIn(chosenProject, topic)),
  );
  const selected = topics.find((t) => keyOf(t) === chosen);
  const dwell = useRef(0);
  useEffect(() => () => clearTimeout(dwell.current), []);
  /** 用键盘快速经过的不算看过。 */
  const open = (topic: InboxTopic | undefined, wait = 0) => {
    clearTimeout(dwell.current);
    if (!topic) return;
    setChosen(keyOf(topic));
    const items = topic.items.filter((i) => !i.read).map((i) => i.id);
    if (!items.length) return;
    dwell.current = window.setTimeout(
      () => void attempt(() => write("inbox.mark_read", { items })),
      wait,
    );
  };
  const step = (by: number) => {
    const index = topics.findIndex((t) => keyOf(t) === chosen);
    open(topics[index < 0 ? 0 : Math.max(0, Math.min(topics.length - 1, index + by))], 500);
  };
  const toggleRead = (topic: InboxTopic) =>
    attempt(() =>
      write(topic.unread ? "inbox.mark_read" : "inbox.mark_unread", { items: idsOf(topic) }),
    );
  /** 移除正在看的那条后，接着看下一条。 */
  const remove = (topic: InboxTopic) =>
    attempt(async () => {
      const index = topics.indexOf(topic);
      clearTimeout(dwell.current);
      const { items } = await write("inbox.remove", { items: idsOf(topic) });
      undoable(
        items,
        topic.items.filter((item) => !item.read).map((item) => item.id),
      );
      if (topic === selected) open(topics[index + 1] ?? topics[index - 1]);
    });

  const itemsOf = (topic: InboxTopic, anchor: Anchor): MenuItem[] => [
    {
      key: "read",
      label: topic.unread ? tr("标为已读", "Mark as read") : tr("标为未读", "Mark as unread"),
      icon: <CircleDot />,
      hint: "U",
      run: () => void toggleRead(topic),
    },
    snoozed
      ? {
          key: "wake",
          label: tr("取消稍后提醒", "Unsnooze"),
          icon: <AlarmClock />,
          run: () => void snooze(topic, null),
        }
      : {
          key: "snooze",
          label: tr("稍后提醒", "Snooze"),
          icon: <AlarmClock />,
          hint: "H",
          run: () => openSnoozeMenu(topic, anchor),
        },
    {
      key: "remove",
      label: tr("移除", "Remove"),
      icon: <Archive />,
      hint: "E",
      run: () => void remove(topic),
    },
  ];
  const toolsOf = (topic: InboxTopic) =>
    itemsOf(topic, null).map((item) => (
      <IconButton
        key={item.key}
        label={item.label}
        onClick={(event) =>
          item.key === "snooze" ? openSnoozeMenu(topic, event.currentTarget) : item.run?.()
        }
      >
        {item.icon}
      </IconButton>
    ));
  const openTopicMenu = (topic: InboxTopic, anchor: Anchor) =>
    openMenu({
      anchor,
      placeholder: tr("更多操作", "More actions"),
      items: itemsOf(topic, anchor),
    });
  const markAllRead = () => void attempt(() => write("inbox.mark_read", {}));
  const removeRead = () =>
    void attempt(async () => {
      const { items } = await write("inbox.remove", { allRead: true });
      if (items.length)
        toast(tr("已移除全部已读", "Removed all read"), false, {
          label: tr("撤销", "Undo"),
          run: undoable(items),
        });
    });
  const openReasons = (anchor: Anchor) =>
    openMenu({
      anchor,
      placeholder: tr("筛选", "Filter"),
      items: [
        {
          key: "",
          label: tr("全部", "All"),
          selected: !reason && !within,
          run: () => {
            setReason(null);
            setWithin(null);
          },
        },
        ...(Object.keys(KINDS) as InboxReason[]).map((key) => ({
          key,
          label: KINDS[key],
          section: tr("类型", "Type"),
          selected: key === reason,
          run: () => setReason(key === reason ? null : key),
        })),
        ...sources.map((project) => ({
          key: project.id,
          label: project.name,
          icon: <ObjectIcon kind="project" of={project} />,
          section: tr("项目", "Project"),
          selected: project.id === within,
          run: () => setWithin(project.id === within ? null : project.id),
        })),
      ],
    });
  const openListMenu = (anchor: Anchor) =>
    openMenu({
      anchor,
      placeholder: tr("收件箱", "Inbox"),
      items: [
        {
          key: "read",
          label: tr("全部标为已读", "Mark all as read"),
          icon: <CheckCheck />,
          run: markAllRead,
          hint: keyText("alt+u"),
        },
        {
          key: "clear",
          label: tr("移除全部已读", "Remove all read"),
          icon: <Archive />,
          run: removeRead,
          hint: keyText("shift+Backspace"),
        },
        {
          key: "unread",
          label: tr("只看未读", "Unread only"),
          icon: <ListFilter />,
          selected: unreadOnly === true,
          run: () => setUnreadOnly(unreadOnly ? null : true),
        },
      ],
    });

  const on = (run: (topic: InboxTopic) => unknown) => () => {
    if (selected) void run(selected);
  };
  useKeys({
    j: () => step(1),
    k: () => step(-1),
    ArrowDown: () => step(1),
    ArrowUp: () => step(-1),
    Escape: () => setChosen(undefined),
    u: on(toggleRead),
    h: on((topic) => (snoozed ? snooze(topic, null) : openSnoozeMenu(topic))),
    Backspace: on(remove),
    e: on(remove),
    "alt+u": markAllRead,
    "shift+Backspace": removeRead,
  });
  const narrowed = [
    ...(reason ? [KINDS[reason]] : []),
    ...(chosenProject ? [chosenProject.name] : []),
  ];
  const project = projects.find((p) => p.id === selected?.projectUpdate?.projectId);
  return (
    <div className={selected ? "split chosen" : "split"}>
      <div className="split-list">
        <PageHeader
          title={<h1>{snoozed ? tr("稍后提醒", "Snoozed") : tr("收件箱", "Inbox")}</h1>}
          actions={
            <>
              <IconButton
                label={
                  narrowed.length
                    ? tr(`只看${narrowed.join("、")}`, `Only ${narrowed.join(", ")}`)
                    : tr("筛选", "Filter")
                }
                pressed={narrowed.length > 0}
                onClick={(event) => openReasons(event.currentTarget)}
              >
                <ListFilter />
              </IconButton>
              <IconButton
                label={tr("稍后提醒的消息", "Snoozed notifications")}
                pressed={snoozed}
                onClick={() => {
                  setSnoozed(!snoozed);
                  setChosen(undefined);
                }}
              >
                <AlarmClock />
              </IconButton>
              <IconButton
                label={tr("更多操作", "More actions")}
                onClick={(event) => openListMenu(event.currentTarget)}
              >
                <Ellipsis />
              </IconButton>
            </>
          }
        />
        <Loading error={error} done={data !== undefined} />
        {data && topics.length === 0 && (
          <Empty
            icon={<Inbox />}
            {...((reason || within) && {
              action: {
                name: tr("清除筛选", "Clear filters"),
                run: () => {
                  setReason(null);
                  setWithin(null);
                },
              },
            })}
          >
            {tr("没有消息", "No notifications")}
          </Empty>
        )}
        {topics.map((topic) => {
          const [latest] = topic.items;
          return (
            <div key={keyOf(topic)} className="topic-line">
              <button
                type="button"
                className={topic.unread ? "topic unread" : "topic"}
                aria-current={topic === selected ? "true" : undefined}
                onClick={() => open(topic)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  openTopicMenu(topic, pointOf(event));
                }}
              >
                {latest && SYSTEM[latest.reason] ? (
                  <span className="avatar system">{SYSTEM[latest.reason]}</span>
                ) : (
                  <Avatar member={latest?.by?.member ?? null} />
                )}
                <span className="grow">
                  <span className="topic-title">
                    <span className="truncate grow">{titleOf(topic, projects)}</span>
                    {topic.issue && <PhaseIcon phase={topic.issue.phase} />}
                    {topic.projectUpdate && <HealthIcon health={topic.projectUpdate.health} />}
                  </span>
                  {latest && (
                    <span className="topic-title muted">
                      <span className="truncate grow">
                        {latest.by && sessionName(latest.by)} {REASONS[latest.reason]}
                        {!SYSTEM[latest.reason] && (
                          <>
                            {tr("：", ": ")}
                            <MarkdownLine text={latest.excerpt} />
                          </>
                        )}
                      </span>
                      {topic.unread > 1 && <span className="count">{topic.unread}</span>}
                      <Time at={latest.at} />
                    </span>
                  )}
                </span>
              </button>
              {affectedBy(topic).map((issue) => (
                <Link key={issue.id} href={issuePath(issue)} className="topic-affected">
                  <PhaseIcon phase={issue.phase} />
                  <span className="truncate">
                    {issue.identifier} {issue.title}
                  </span>
                </Link>
              ))}
              <span className="topic-actions">{toolsOf(topic)}</span>
            </div>
          );
        })}
      </div>
      {!selected && topics.length > 0 && (
        <div className="split-blank">
          <Inbox />
        </div>
      )}
      {selected && (
        <div className="split-detail">
          <div className="topic-tools">
            <IconButton label={tr("返回", "Back")} onClick={() => setChosen(undefined)}>
              <ChevronLeft />
            </IconButton>
            <span className="grow" />
            {toolsOf(selected)}
          </div>
          {selected.issue && <IssuePage key={selected.issue.id} id={selected.issue.id} />}
          {selected.discussion && <Thread id={selected.discussion.id} />}
          {selected.document && (
            <DocumentPage key={selected.document.id} id={selected.document.id} />
          )}
          {project && <ProjectOverview project={project.key} />}
        </div>
      )}
    </div>
  );
}
