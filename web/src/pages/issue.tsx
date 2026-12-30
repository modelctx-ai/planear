import { Clipboard, Ellipsis, Eye, EyeOff, FileText, Plus, X } from "lucide-react";
import { useState } from "react";
import { Link } from "wouter";
import type {
  Comment,
  DependencyCondition,
  IssueDetail,
  IssueRef,
} from "../../../src/contract/index.ts";
import {
  claim,
  createIssue,
  deliver,
  openAssigneeMenu,
  openCycleMenu,
  openIssueLabelMenu,
  openMilestoneMenu,
  openMoreMenu,
  openPriorityMenu,
  openReviewModeMenu,
  openStartMenu,
  openStatusMenu,
  pickIssue,
  updateIssue,
} from "../actions.tsx";
import { EventLine, TIMELINE } from "../activity.tsx";
import { useRead, write } from "../api.ts";
import {
  Avatar,
  LabelChip,
  Markdown,
  PhaseIcon,
  PriorityIcon,
  sessionName,
  Time,
} from "../bits.tsx";
import { Composer } from "../composer.tsx";
import { DeliveryCard } from "../delivery.tsx";
import { Editable } from "../editable.tsx";
import { cycleName, PRIORITIES, REVIEW_MODES, UNMET } from "../names.ts";
import { QuestionCard } from "../question.tsx";
import { attempt, Failed, IconButton, PageHeader, useKeys } from "../ui.tsx";

export function IssuePage({ id }: { id: string }) {
  const { data: issue, error } = useRead("issue.get", { issue: id });
  return issue ? <Detail issue={issue} /> : <Failed error={error} />;
}

function Detail({ issue }: { issue: IssueDetail }) {
  const { data: me } = useRead("member.me", {});
  const following = issue.followers.some((m) => m.id === me?.id);
  useKeys({
    s: () => void openStatusMenu(issue),
    p: () => openPriorityMenu(issue),
    a: () => void openAssigneeMenu(issue),
    l: () => void openIssueLabelMenu(issue),
  });
  const save =
    (field: "title" | "description" | "acceptance") => (value: string, version: number) =>
      write("issue.update", { issue: issue.id, version, [field]: value });

  const open = issue.questions.filter((q) => q.state === "open");
  const pending = issue.deliveries.filter((d) => d.state === "pending");
  const settledQuestions = issue.questions.filter((q) => q.state !== "open");
  const settledDeliveries = issue.deliveries.filter((d) => d.state !== "pending");
  const isOpen = issue.phase === "todo" || issue.phase === "backlog";
  const mine = issue.claim && issue.claim.session.member.id === me?.id;
  return (
    <>
      <PageHeader
        title={
          <>
            <nav className="crumbs" aria-label="位置">
              <Link href={`/project/${issue.projectKey}/issues`}>{issue.projectKey}</Link>
              {issue.ancestors.map((a) => (
                <Link key={a.id} href={`/issue/${a.identifier}`} title={a.title}>
                  {a.identifier}
                </Link>
              ))}
              <span>{issue.identifier}</span>
            </nav>
            {issue.archivedAt && <span className="muted">已归档</span>}
          </>
        }
        actions={
          <>
            <IconButton
              label={following ? "取消关注" : "关注"}
              onClick={() =>
                void attempt(() => write("follow.set", { issue: issue.id, follow: !following }))
              }
            >
              {following ? <Eye /> : <EyeOff />}
            </IconButton>
            <IconButton label="更多操作" onClick={(e) => openMoreMenu(issue, e.currentTarget)}>
              <Ellipsis />
            </IconButton>
            {isOpen && (
              <button type="button" onClick={() => void claim(issue)}>
                领取
              </button>
            )}
            {mine && (
              <button type="button" className="primary" onClick={() => void deliver(issue)}>
                交付
              </button>
            )}
            {isOpen && (
              <button
                type="button"
                className="primary"
                onClick={(e) => openStartMenu(issue, e.currentTarget)}
              >
                <Clipboard /> 复制开工指令
              </button>
            )}
          </>
        }
      />
      <div className="detail">
        <article className="content">
          <Editable
            label="标题"
            value={issue.title}
            version={issue.version}
            save={save("title")}
            title
          />
          {open.map((q) => (
            <QuestionCard key={q.id} question={q} />
          ))}
          {pending.map((d) => (
            <DeliveryCard key={d.id} issue={issue} delivery={d} />
          ))}
          <Editable
            label="描述"
            value={issue.description}
            version={issue.version}
            save={save("description")}
          />
          <h2>验收标准</h2>
          <Editable
            label="验收标准"
            value={issue.acceptance}
            version={issue.version}
            save={save("acceptance")}
          />
          <h2>
            子任务
            <IconButton
              label="新建子任务"
              onClick={() => void createIssue({ project: issue.projectId, parent: issue.id })}
            >
              <Plus />
            </IconButton>
          </h2>
          {issue.children.map((child) => (
            <RefRow key={child.id} issue={child} />
          ))}
          {settledQuestions.length > 0 && <h2>提问</h2>}
          {settledQuestions.map((q) => (
            <QuestionCard key={q.id} question={q} />
          ))}
          {settledDeliveries.length > 0 && <h2>交付</h2>}
          {settledDeliveries.map((d) => (
            <DeliveryCard key={d.id} issue={issue} delivery={d} />
          ))}
          <h2>活动</h2>
          <Timeline issue={issue} />
          <Composer
            label="评论"
            draftOf={{ kind: "comment", issue: issue.id }}
            send={(body, draft) =>
              write("comment.create", { issue: issue.id, body, ...(draft && { draft }) })
            }
          />
        </article>
        <Properties issue={issue} />
      </div>
    </>
  );
}

const RefRow = ({ issue }: { issue: IssueRef }) => (
  <Link href={`/issue/${issue.identifier}`} className="ref">
    <PhaseIcon phase={issue.phase} />
    <span className="identifier">{issue.identifier}</span>
    <span className="truncate">{issue.title}</span>
  </Link>
);

function Properties({ issue }: { issue: IssueDetail }) {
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
        <dt>状态</dt>
        <dd>
          <button type="button" onClick={(e) => void openStatusMenu(issue, e.currentTarget)}>
            <PhaseIcon phase={issue.phase} /> {issue.status.name}
          </button>
        </dd>
        <dt>优先级</dt>
        <dd>
          <button type="button" onClick={(e) => openPriorityMenu(issue, e.currentTarget)}>
            <PriorityIcon priority={issue.priority} /> {PRIORITIES[issue.priority]}
          </button>
        </dd>
        <dt>经办人</dt>
        <dd>
          <button type="button" onClick={(e) => void openAssigneeMenu(issue, e.currentTarget)}>
            <Avatar member={issue.assignee} /> {issue.assignee?.name ?? "无"}
          </button>
        </dd>
        <dt>标签</dt>
        <dd>
          <button
            type="button"
            aria-label="标签"
            onClick={(e) => void openIssueLabelMenu(issue, e.currentTarget)}
          >
            {issue.labels.map((label) => (
              <LabelChip key={label.id} label={label} />
            ))}
            {issue.labels.length === 0 && <Plus />}
          </button>
        </dd>
        {Boolean(issue.milestone || project?.milestones.length) && (
          <>
            <dt>里程碑</dt>
            <dd>
              <button
                type="button"
                aria-label="里程碑"
                onClick={(e) => void openMilestoneMenu(issue, e.currentTarget)}
              >
                {issue.milestone?.name ?? "无"}
              </button>
            </dd>
          </>
        )}
        {Boolean(issue.cycle || project?.team) && (
          <>
            <dt>周期</dt>
            <dd>
              <button
                type="button"
                aria-label="周期"
                onClick={(e) => void openCycleMenu(issue, e.currentTarget)}
              >
                {issue.cycle ? cycleName(issue.cycle) : "无"}
              </button>
            </dd>
          </>
        )}
        <dt>截止</dt>
        <dd>
          <input
            type="date"
            aria-label="截止日期"
            className={issue.dueDate ? undefined : "unset"}
            value={issue.dueDate ?? ""}
            onChange={(e) => void updateIssue(issue, { dueDate: e.target.value || null })}
          />
        </dd>
        <dt>验收</dt>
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
          {progress && <p>{progress.text}</p>}
        </section>
      )}
      <section>
        <h3>
          依赖
          <IconButton
            label="添加依赖"
            onClick={(e) =>
              pickIssue("要等哪条任务", e.currentTarget, (upstream) =>
                replace(conditions, [{ upstream: upstream.id }]),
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
      {issue.documents.length > 0 && (
        <section>
          <h3>文档</h3>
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
          <h3>影响</h3>
          {issue.dependents.map((d) => (
            <RefRow key={d.id} issue={d} />
          ))}
        </section>
      )}
      <section>
        <h3>
          相关
          <IconButton
            label="添加相关任务"
            onClick={(e) =>
              pickIssue("相关任务", e.currentTarget, (other) =>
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
      <IconButton label="移除依赖" onClick={remove}>
        <X />
      </IconButton>
      {c.field !== null && (
        <p className="muted">
          {c.field} = {String(c.equals)}
          {c.actual !== null && !c.satisfied && `，实际为 ${String(c.actual)}`}
        </p>
      )}
      {text && !(c.actual !== null) && <p className="muted">{text}</p>}
    </div>
  );
}

const LATEST = 2 ** 31 - 1;

/** 事件与评论按发生顺序合并。只先读最近一段事件。 */
function Timeline({ issue }: { issue: IssueDetail }) {
  const [limit, setLimit] = useState(40);
  const { data: history } = useRead("event.list", {
    issue: issue.id,
    before: LATEST,
    types: TIMELINE,
    limit,
  });
  const { data: comments = [] } = useRead("comment.list", { issue: issue.id });
  const { data: members = [] } = useRead("member.list", {});
  const top = comments.filter((c) => c.parentId === null);
  const entries = [
    ...(history?.events ?? []).map((event) => ({
      seq: event.seq,
      node: <EventLine key={event.id} event={event} members={members} />,
    })),
    ...top.map((comment) => ({
      seq: comment.seq,
      node: (
        <CommentCard
          key={comment.id}
          comment={comment}
          replies={comments.filter((c) => rootOf(c, comments) === comment.id && c !== comment)}
        />
      ),
    })),
  ].toSorted((a, b) => a.seq - b.seq);
  return (
    <ol className="activity">
      {history?.hasMore && limit < 200 && (
        <li>
          <button type="button" className="quiet" onClick={() => setLimit(200)}>
            更早
          </button>
        </li>
      )}
      {entries.map((entry) => entry.node)}
    </ol>
  );
}

function rootOf(comment: Comment, all: Comment[]): string {
  const parent = all.find((c) => c.id === comment.parentId);
  return parent ? rootOf(parent, all) : comment.id;
}

function CommentCard({ comment, replies }: { comment: Comment; replies: Comment[] }) {
  const [replying, setReplying] = useState(false);
  return (
    <li className="comment">
      <CommentBody comment={comment} />
      {replies.map((reply) => (
        <CommentBody key={reply.id} comment={reply} />
      ))}
      {replying ? (
        <Composer
          autoFocus
          label="回复"
          send={async (body) => {
            await write("comment.create", { issue: comment.issueId, parent: comment.id, body });
            setReplying(false);
          }}
        />
      ) : (
        <button type="button" className="quiet" onClick={() => setReplying(true)}>
          回复
        </button>
      )}
    </li>
  );
}

export function CommentBody({
  comment,
}: {
  comment: Pick<Comment, "id" | "by" | "body" | "createdAt" | "editedAt">;
}) {
  const { data: me } = useRead("member.me", {});
  const [draft, setDraft] = useState<string | null>(null);
  const save = async () => {
    const saved = await attempt(() =>
      write("comment.update", { comment: comment.id, body: draft ?? "" }),
    );
    if (saved) setDraft(null);
  };
  return (
    <div className="comment-body" id={comment.id}>
      <header>
        <Avatar member={comment.by.member} />
        <b>{sessionName(comment.by)}</b>
        <Time at={comment.createdAt} />
        {comment.editedAt && <span className="muted">已编辑</span>}
        <span className="grow" />
        {comment.by.member.id === me?.id && draft === null && (
          <button type="button" className="quiet" onClick={() => setDraft(comment.body)}>
            编辑
          </button>
        )}
      </header>
      {draft === null ? (
        <Markdown text={comment.body} />
      ) : (
        <>
          <textarea
            autoFocus
            className="editing"
            aria-label="编辑评论"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="buttons">
            <button type="button" className="primary" onClick={() => void save()}>
              保存
            </button>
            <button type="button" onClick={() => setDraft(null)}>
              放弃
            </button>
          </div>
        </>
      )}
    </div>
  );
}
