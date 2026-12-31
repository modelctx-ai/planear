import {
  AlarmClock,
  Archive,
  Calendar,
  CheckCheck,
  ChevronLeft,
  CircleDot,
  Ellipsis,
  Inbox,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import type { InboxReason, InboxTopic, Project } from "../../../src/contract/index.ts";
import { laterMenu } from "../common/later.tsx";
import { MarkdownLine } from "../common/markdown.tsx";
import { useRead, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { Thread } from "../project/discussion.tsx";
import { Avatar, sessionName, Time } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { HealthIcon, PhaseIcon } from "../ui/icons.tsx";
import { keyText, useKeys } from "../ui/keys.ts";
import { type Anchor, attempt, type MenuItem, openMenu, pointOf } from "../ui/overlay.tsx";
import { Empty, Failed, PageHeader } from "../ui/page.tsx";
import { DocumentPage } from "./documents.tsx";
import { IssuePage } from "./issue.tsx";
import { ProjectOverview } from "./project.tsx";

const REASONS: Record<InboxReason, string> = {
  mention: tr("提到了你", "mentioned you"),
  reply: tr("回复了你", "replied to you"),
  question: tr("向你提问", "asked you"),
  follow: tr("有更新", "posted an update"),
  assignment: tr("交给你", "assigned you"),
  update: tr("发布了项目动态", "posted a project update"),
  due: tr("到了截止日", "is due"),
  reminder: tr("你设的提醒", "your reminder"),
};
/** 到时间自动发出的，没有人，摘要也只是任务标题。 */
const SYSTEM: Partial<Record<InboxReason, ReactNode>> = {
  due: <Calendar />,
  reminder: <AlarmClock />,
};
const keyOf = (topic: InboxTopic) =>
  (topic.issue ?? topic.discussion ?? topic.document ?? topic.projectUpdate)?.id;
const idsOf = (topic: InboxTopic) => topic.items.map((item) => item.id);

function titleOf(topic: InboxTopic, projects: Project[]) {
  if (topic.issue) return `${topic.issue.identifier} ${topic.issue.title}`;
  const update = topic.projectUpdate;
  if (update) return projects.find((p) => p.id === update.projectId)?.name;
  return (topic.discussion ?? topic.document)?.title;
}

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
  const topics = data?.topics ?? [];
  const selected = topics.find((t) => keyOf(t) === chosen);
  const open = (topic: InboxTopic | undefined) => {
    if (!topic) return;
    setChosen(keyOf(topic));
    const items = topic.items.filter((i) => !i.read).map((i) => i.id);
    if (items.length) void attempt(() => write("inbox.mark_read", { items }));
  };
  const step = (by: number) => {
    const index = topics.findIndex((t) => keyOf(t) === chosen);
    open(topics[index < 0 ? 0 : Math.max(0, Math.min(topics.length - 1, index + by))]);
  };
  const toggleRead = (topic: InboxTopic) =>
    attempt(() =>
      write(topic.unread ? "inbox.mark_read" : "inbox.mark_unread", { items: idsOf(topic) }),
    );
  /** 移除正在看的那条后，接着看下一条。 */
  const remove = (topic: InboxTopic) =>
    attempt(async () => {
      const index = topics.indexOf(topic);
      await write("inbox.remove", { items: idsOf(topic) });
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
  const removeRead = () => void attempt(() => write("inbox.remove", { allRead: true }));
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
  const project = projects.find((p) => p.id === selected?.projectUpdate?.projectId);
  return (
    <div className={selected ? "split chosen" : "split"}>
      <div className="split-list">
        <PageHeader
          title={<h1>{snoozed ? tr("稍后提醒", "Snoozed") : tr("收件箱", "Inbox")}</h1>}
          actions={
            <>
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
        <Failed error={error} />
        {data && topics.length === 0 && <Empty>{tr("没有消息", "No notifications")}</Empty>}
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
                      <Time at={latest.at} />
                    </span>
                  )}
                </span>
              </button>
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
