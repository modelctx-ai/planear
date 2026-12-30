import { FolderKanban, MessageSquare, MessagesSquare, SquarePen, Trash2 } from "lucide-react";
import { navigate } from "wouter/use-browser-location";
import type { Draft, DraftKind, Project } from "../../../src/contract/index.ts";
import { createIssue } from "../actions.tsx";
import { useRead, write } from "../api.ts";
import { Time } from "../bits.tsx";
import { attempt, Empty, Failed, IconButton, PageHeader } from "../ui.tsx";
import { createDiscussion } from "./discussions.tsx";

const KINDS: Record<DraftKind, [name: string, icon: typeof SquarePen]> = {
  issue: ["任务", SquarePen],
  comment: ["评论", MessageSquare],
  discussion: ["讨论", FolderKanban],
  reply: ["回复", MessagesSquare],
};

/** 回到写它的地方继续。 */
function resume(draft: Draft, projects: Project[]) {
  const key = projects.find((p) => p.id === (draft.discussion?.projectId ?? draft.projectId))?.key;
  if (draft.kind === "issue") return void createIssue({ draft });
  if (draft.kind === "discussion") return key && createDiscussion(key, draft);
  if (draft.issue) return navigate(`/issue/${draft.issue.identifier}`);
  if (draft.discussion) navigate(`/project/${key}/discussions/${draft.discussion.id}`);
}

export function Drafts() {
  const { data: drafts, error } = useRead("draft.list", {});
  const { data: projects = [] } = useRead("project.list", {});
  return (
    <>
      <PageHeader title={<h1>草稿</h1>} />
      <Failed error={error} />
      {drafts?.length === 0 && <Empty>没有草稿</Empty>}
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
              <span className="truncate">{draft.title || draft.body}</span>
              <span className="muted truncate">{target ?? (draft.title && draft.body)}</span>
            </button>
            <IconButton
              label="丢弃草稿"
              onClick={() => void attempt(() => write("draft.delete", { draft: draft.id }))}
            >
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
