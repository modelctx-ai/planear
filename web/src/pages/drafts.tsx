import {
  FolderKanban,
  MessageSquare,
  MessagesSquare,
  PencilLine,
  SquarePen,
  Trash2,
} from "lucide-react";
import { navigate } from "wouter/use-browser-location";
import type { Draft, DraftKind, Project } from "../../../src/contract/index.ts";
import { MarkdownLine } from "../common/markdown.tsx";
import { createIssue } from "../issue/create.tsx";
import { useRead, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { issuePath } from "../lib/paths.ts";
import { createDiscussion } from "../project/discussion.tsx";
import { Time } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { attempt, toast } from "../ui/overlay.tsx";
import { Empty, Loading, PageHeader } from "../ui/page.tsx";
import { remember } from "../ui/undo.ts";

const KINDS: Record<DraftKind, [name: string, icon: typeof SquarePen]> = {
  issue: [tr("任务", "Issue"), SquarePen],
  comment: [tr("评论", "Comment"), MessageSquare],
  discussion: [tr("讨论", "Discussion"), FolderKanban],
  reply: [tr("回复", "Reply"), MessagesSquare],
};

/** 回到写它的地方继续。 */
function resume(draft: Draft, projects: Project[]) {
  const key = projects.find((p) => p.id === (draft.discussion?.projectId ?? draft.projectId))?.key;
  if (draft.kind === "issue") return void createIssue({ draft });
  if (draft.kind === "discussion") return key && createDiscussion(key, draft);
  if (draft.issue) return navigate(issuePath(draft.issue));
  if (draft.discussion) navigate(`/project/${key}/discussions/${draft.discussion.id}`);
}

const discard = (draft: Draft) =>
  void attempt(async () => {
    const { id, kind, title, body, projectId, issue, discussion, fields } = draft;
    await write("draft.delete", { draft: id });
    const undo = remember({
      versions: new Map(),
      revert: async () => {
        await write("draft.save", {
          kind,
          title,
          body,
          // GraphQL 把没填的属性返回为 null。
          fields: Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null)),
          ...(kind !== "comment" && kind !== "reply" && projectId && { project: projectId }),
          ...(issue && { issue: issue.id }),
          ...(discussion && { discussion: discussion.id }),
        });
        return [];
      },
    });
    toast(tr("已丢弃草稿", "Draft discarded"), false, { label: tr("撤销", "Undo"), run: undo });
  });

export function Drafts() {
  const { data: drafts, error } = useRead("draft.list", {});
  const { data: projects = [] } = useRead("project.list", {});
  return (
    <>
      <PageHeader title={<h1>{tr("草稿", "Drafts")}</h1>} />
      <Loading error={error} done={drafts !== undefined} />
      {drafts?.length === 0 && <Empty icon={<PencilLine />}>{tr("没有草稿", "No drafts")}</Empty>}
      {drafts?.map((draft) => {
        const [name, Icon] = KINDS[draft.kind];
        const target = draft.issue
          ? `${draft.issue.identifier} ${draft.issue.title}`
          : draft.discussion?.title;
        return (
          <div key={draft.id} className="row">
            <span className="muted" role="img" aria-label={name} title={name}>
              <Icon />
            </span>
            <button
              type="button"
              className="bare row-title grow"
              onClick={() => resume(draft, projects)}
            >
              <span className="truncate">{draft.title || <MarkdownLine text={draft.body} />}</span>
              <span className="muted truncate">
                {target ?? (draft.title && <MarkdownLine text={draft.body} />)}
              </span>
            </button>
            <IconButton label={tr("丢弃草稿", "Discard draft")} onClick={() => discard(draft)}>
              <Trash2 />
            </IconButton>
            <span className="updated">
              <Time at={draft.updatedAt} />
            </span>
          </div>
        );
      })}
    </>
  );
}
