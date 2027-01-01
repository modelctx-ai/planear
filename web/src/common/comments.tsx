import { Check, ChevronRight, Ellipsis, SmilePlus } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useLocationProperty } from "wouter/use-browser-location";
import type { CommentState, Reaction, SessionRef } from "../../../src/contract/index.ts";
import { useRead, write } from "../lib/api.ts";
import { list, tr } from "../lib/i18n.ts";
import { Avatar, sessionName, Time } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import {
  type Anchor,
  attempt,
  confirmMenu,
  copy,
  type MenuItem,
  openMenu,
} from "../ui/overlay.tsx";
import { Composer } from "./composer.tsx";
import { MarkdownField } from "./field.tsx";
import { Markdown, MarkdownLine } from "./markdown.tsx";

/** 评论、讨论回复和项目动态共用的正文、表情与操作。 */

const EMOJI: [emoji: string, name: string][] = [
  ["👍", tr("赞同", "thumbs up")],
  ["👀", tr("在看", "eyes")],
  ["✅", tr("完成", "done")],
  ["🎉", tr("庆祝", "tada")],
  ["❤️", tr("喜欢", "heart")],
  ["🚀", tr("上线", "rocket")],
  ["👎", tr("不赞同", "thumbs down")],
  ["🙏", tr("感谢", "thanks")],
  ["😄", tr("笑", "smile")],
  ["🤔", tr("思考", "thinking")],
  ["😕", tr("困惑", "confused")],
  ["👏", tr("鼓掌", "clap")],
  ["🔥", tr("很棒", "fire")],
  ["💯", tr("满分", "hundred")],
  ["❌", tr("不行", "cross")],
  ["⚠️", tr("注意", "warning")],
];

const react = (target: string, emoji: string, on: boolean) =>
  void attempt(() => write("reaction.set", { target, emoji, on }));

/** 输入框里可直接输入列表以外的表情。 */
const openEmojiMenu = (target: string, anchor: Anchor) =>
  openMenu({
    anchor,
    placeholder: tr("添加表情", "Add reaction"),
    items: EMOJI.map(([emoji, name]) => ({
      key: emoji,
      label: `${emoji} ${name}`,
      run: () => react(target, emoji, true),
    })),
    search: async (text) =>
      /^\p{RGI_Emoji}$/v.test(text) && !EMOJI.some(([emoji]) => emoji === text)
        ? [{ key: text, label: text, run: () => react(target, text, true) }]
        : [],
  });

const ReactButton = ({ target }: { target: string }) => (
  <IconButton
    label={tr("添加表情", "Add reaction")}
    onClick={(event) => openEmojiMenu(target, event.currentTarget)}
  >
    <SmilePlus />
  </IconButton>
);

/** 已有的表情，点击加入或取消。always 时没有表情也留出添加按钮。 */
export function Reactions({
  target,
  reactions,
  always = false,
}: {
  target: string;
  reactions: Reaction[];
  always?: boolean;
}) {
  const { data: me } = useRead("member.me", {});
  if (!reactions.length && !always) return null;
  return (
    <div className="reactions">
      {reactions.map(({ emoji, members }) => {
        const mine = members.some((m) => m.id === me?.id);
        const names = list(members.map((m) => m.name));
        return (
          <button
            key={emoji}
            type="button"
            className="chip"
            aria-pressed={mine}
            aria-label={`${emoji} ${names}`}
            title={names}
            onClick={() => react(target, emoji, !mine)}
          >
            {emoji} {members.length}
          </button>
        );
      })}
      <ReactButton target={target} />
    </div>
  );
}

interface PostData {
  id: string;
  by: SessionRef;
  body: string;
  createdAt: string;
  editedAt: string | null;
  reactions: Reaction[];
  deleted?: boolean;
}

/** 一段署名的正文。作者可编辑和删除。 */
export function Post({
  post,
  save,
  remove,
  lead,
  mark,
  actions,
  link,
  more = [],
}: {
  post: PostData;
  save: (body: string) => Promise<unknown>;
  remove?: () => Promise<unknown>;
  /** 名字之前的图标。 */
  lead?: ReactNode;
  /** 排在右端，始终显示。 */
  mark?: ReactNode;
  actions?: ReactNode;
  /** 所在页面的路径，用来复制链接。 */
  link?: string | undefined;
  /** 「⋯」中的其他操作。 */
  more?: MenuItem[] | undefined;
}) {
  const { data: me } = useRead("member.me", {});
  const [draft, setDraft] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const aimed = useLocationProperty(() => location.hash) === `#${post.id}`;
  useEffect(() => {
    if (aimed) box.current?.scrollIntoView({ block: "center" });
  }, [aimed]);
  if (post.deleted) return <p className="comment-body muted">{tr("已删除", "Deleted")}</p>;

  const own = post.by.member.id === me?.id;
  const items = (anchor: Element): (MenuItem | false | undefined)[] => [
    own && { key: "edit", label: tr("编辑", "Edit"), run: () => setDraft(post.body) },
    ...more,
    link !== undefined && {
      key: "copy",
      label: tr("复制链接", "Copy link"),
      run: () => void copy(`${location.origin}${link}#${post.id}`),
    },
    own &&
      remove && {
        key: "delete",
        label: tr("删除", "Delete"),
        run: () =>
          confirmMenu(
            tr("删除后不能恢复", "This cannot be undone"),
            tr("确认删除", "Delete"),
            remove,
            anchor,
          ),
      },
  ];
  const submit = async () => {
    if (await attempt(() => save(draft ?? ""))) setDraft(null);
  };
  return (
    <div className={aimed ? "comment-body aimed" : "comment-body"} id={post.id} ref={box}>
      <header>
        {lead}
        <Avatar member={post.by.member} />
        <b className="truncate">{sessionName(post.by)}</b>
        <Time at={post.createdAt} />
        {post.editedAt && <span className="muted">{tr("已编辑", "Edited")}</span>}
        <span className="grow" />
        {draft === null && (
          <span className="comment-actions">
            <ReactButton target={post.id} />
            {actions}
            {(own || link !== undefined) && (
              <IconButton
                label={tr("更多操作", "More actions")}
                onClick={({ currentTarget: anchor }) =>
                  openMenu({
                    anchor,
                    placeholder: tr("更多操作", "More actions"),
                    items: items(anchor).filter((item) => item !== false && item !== undefined),
                  })
                }
              >
                <Ellipsis />
              </IconButton>
            )}
          </span>
        )}
        {mark}
      </header>
      {draft === null ? (
        <>
          <Markdown text={post.body} place={own ? { target: post.id } : undefined} />
          <Reactions target={post.id} reactions={post.reactions} />
        </>
      ) : (
        <>
          <MarkdownField
            autoFocus
            className="editing"
            aria-label={tr("编辑评论", "Edit comment")}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              // Esc 留住写的内容，想放弃用下面的按钮。
              const enter = event.key === "Enter" && (event.metaKey || event.ctrlKey);
              if (event.key === "Escape" && draft.trim() === post.body.trim()) setDraft(null);
              else if (enter || event.key === "Escape") void submit();
            }}
          />
          <div className="buttons">
            <button type="button" className="primary" onClick={() => void submit()}>
              {tr("保存", "Save")}
            </button>
            <button type="button" onClick={() => setDraft(null)}>
              {tr("放弃", "Discard")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** 任务评论与讨论回复共有的字段。 */
type AnyComment = PostData & CommentState & { parentId: string | null };

/** 顶层评论及其下的全部回复。 */
export function threadsOf<C extends AnyComment>(comments: C[]) {
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  const rootOf = (comment: C): string => {
    const parent = comment.parentId ? byId.get(comment.parentId) : undefined;
    return parent ? rootOf(parent) : comment.id;
  };
  return comments
    .filter((comment) => rootOf(comment) === comment.id)
    .map((root) => ({
      root,
      replies: comments.filter((c) => c !== root && rootOf(c) === root.id),
    }));
}

/** 一个话题。解决后收成一行，点开可再看。 */
export function Thread({
  root,
  replies,
  link,
  reply,
  moreOf,
}: {
  root: AnyComment;
  replies: AnyComment[];
  link?: string;
  reply: (body: string) => Promise<unknown>;
  /** 每条评论「⋯」中的其他操作。 */
  moreOf?: (comment: AnyComment) => MenuItem[];
}) {
  const all = [root, ...replies];
  const [open, setOpen] = useState(() => all.some(({ id }) => location.hash === `#${id}`));
  const { resolved } = root;
  const answer = resolved?.replyId ? replies.find((r) => r.id === resolved.replyId) : undefined;
  const resolve = (by?: string) => {
    setOpen(false);
    void attempt(() =>
      write("comment.resolve", {
        comment: root.id,
        resolved: by !== undefined || resolved === null,
        ...(by && { reply: by }),
      }),
    );
  };
  const body = (comment: AnyComment) => (
    <Post
      key={comment.id}
      post={comment}
      link={link}
      save={(text) => write("comment.update", { comment: comment.id, body: text })}
      remove={() => write("comment.delete", { comment: comment.id })}
      mark={
        comment.id === answer?.id && (
          <span className="conclusion">
            <Check /> {tr("结论", "Resolution")}
          </span>
        )
      }
      actions={
        comment.id === root.id && (
          <IconButton
            label={
              resolved ? tr("重新打开话题", "Reopen thread") : tr("解决话题", "Resolve thread")
            }
            pressed={resolved !== null}
            onClick={() => resolve()}
          >
            <Check />
          </IconButton>
        )
      }
      more={[
        ...(comment.id !== root.id && !resolved
          ? [
              {
                key: "resolve",
                label: tr("用这条回复解决", "Resolve with this reply"),
                run: () => resolve(comment.id),
              },
            ]
          : []),
        ...(moreOf?.(comment) ?? []),
      ]}
    />
  );
  if (!resolved)
    return (
      <li className="comment">
        {all.map(body)}
        <Composer compact label={tr("回复", "Reply")} send={reply} />
      </li>
    );
  // 由某条回复解决的，留下第一条和它，其余收起。
  if (answer && !open) {
    const others = replies.length - 1;
    return (
      <li className="comment">
        {body(root)}
        {others > 0 && (
          <button type="button" className="quiet" onClick={() => setOpen(true)}>
            {tr(`另外 ${others} 条`, `${others} more`)}
          </button>
        )}
        {body(answer)}
      </li>
    );
  }
  const summary = !answer && (
    <button
      type="button"
      className="resolution"
      aria-expanded={open}
      onClick={() => setOpen(!open)}
    >
      <ChevronRight className="chevron" />
      <Check />
      <span className="truncate grow">
        {tr(
          `${sessionName(resolved.by)} 解决了话题`,
          `${sessionName(resolved.by)} resolved this thread`,
        )}
        {!open && (
          <span className="muted">
            {" · "}
            <MarkdownLine text={root.body} />
          </span>
        )}
      </span>
      <Time at={resolved.at} />
    </button>
  );
  if (!open) return <li className="comment resolved">{summary}</li>;
  return (
    <li className="comment">
      {summary}
      {all.map(body)}
    </li>
  );
}
