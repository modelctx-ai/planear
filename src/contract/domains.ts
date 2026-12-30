import type { OperationName, QueryName } from "./operations.ts";

/** 能力分域。顺序即 MCP 工具清单和文档的顺序。 */
export const DOMAINS = {
  work: "执行",
  plan: "规划",
  review: "把关",
  organize: "归类",
  exchange: "交流",
  observe: "观察",
} as const;
export type Domain = keyof typeof DOMAINS;

/** 每个操作和查询恰好属于一个域。漏写或多写无法通过类型检查。 */
export const domainOf: Record<OperationName | QueryName, Domain> = {
  "claim.mine": "work",
  "issue.claim_next": "work",
  "issue.claim": "work",
  "issue.get": "work",
  "progress.report": "work",
  "question.ask": "work",
  "question.get": "work",
  "question.withdraw": "work",
  "delivery.submit": "work",
  "delivery.get": "work",
  "delivery.withdraw": "work",
  "claim.release": "work",
  "claim.takeover": "work",

  "issue.list": "plan",
  "issue.create": "plan",
  "issue.update": "plan",
  "issue.assign": "plan",
  "issue.cancel": "plan",
  "issue.reopen": "plan",
  "issue.archive": "plan",
  "issue.restore": "plan",
  "project.list": "plan",
  "project.get": "plan",
  "project.create": "plan",
  "project.update": "plan",
  "member.me": "plan",
  "member.list": "plan",

  "review.accept": "review",
  "review.reject": "review",
  "question.answer": "review",
  "claim.revoke": "review",

  "label.list": "organize",
  "label.create": "organize",
  "label.update": "organize",
  "label_group.list": "organize",
  "label_group.create": "organize",
  "label_group.update": "organize",
  "status.create": "organize",
  "status.update": "organize",
  "status.delete": "organize",
  "view.list": "organize",
  "view.get": "organize",
  "view.issues": "organize",
  "view.explain": "organize",
  "view.create": "organize",
  "view.update": "organize",
  "view.copy": "organize",
  "view.delete": "organize",
  "view.favorite": "organize",
  "workspace.get": "organize",
  "workspace.update": "organize",

  "comment.list": "exchange",
  "comment.create": "exchange",
  "comment.update": "exchange",
  "discussion.list": "exchange",
  "discussion.get": "exchange",
  "discussion.create": "exchange",
  "discussion.update": "exchange",
  "discussion.reply": "exchange",
  "inbox.list": "exchange",
  "inbox.mark_read": "exchange",
  "follow.list": "exchange",
  "follow.set": "exchange",
  "issue.references": "exchange",
  "text.revisions": "exchange",

  overview: "observe",
  "issue.groups": "observe",
  "issue.history": "observe",
  "event.list": "observe",
  "view.snapshot": "observe",
  "view.changes": "observe",
};

/** 只有人能成功调用。不列给 Agent，直接调用仍由业务层拒绝。 */
export const HUMAN_ONLY: ReadonlySet<string> = new Set<OperationName>([
  "question.answer",
  "claim.revoke",
]);
