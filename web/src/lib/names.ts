import type {
  ClaimEndReason,
  CycleRef,
  DisplayProperty,
  EndedRange,
  Every,
  Filter,
  FilterCondition,
  GroupBy,
  Phase,
  Priority,
  ProjectHealth,
  ProjectState,
  ReviewMode,
  Sort,
  UnmetReason,
} from "../../../src/contract/index.ts";
import type { LinkKind } from "../../../src/contract/link-target.ts";
import { tr } from "./i18n.ts";

export const PHASES: Record<Phase, string> = {
  backlog: tr("待整理", "Backlog"),
  todo: tr("待办", "Todo"),
  in_progress: tr("进行中", "In Progress"),
  in_review: tr("待审核", "In Review"),
  done: tr("已完成", "Done"),
  canceled: tr("已取消", "Canceled"),
};
export const PRIORITIES: Record<Priority, string> = {
  urgent: tr("紧急", "Urgent"),
  high: tr("高", "High"),
  normal: tr("普通", "Medium"),
  low: tr("低", "Low"),
  none: tr("无优先级", "No priority"),
};
export const REVIEW_MODES: Record<ReviewMode, string> = {
  peer: tr("他人验收", "Peer review"),
  human: tr("人工验收", "Human review"),
  none: tr("免验收", "No review"),
};
export const PROJECT_STATES: Record<ProjectState, string> = {
  planned: tr("计划中", "Planned"),
  active: tr("进行中", "In Progress"),
  paused: tr("已暂停", "Paused"),
  completed: tr("已完成", "Completed"),
  canceled: tr("已取消", "Canceled"),
};
export const HEALTH: Record<ProjectHealth, string> = {
  on_track: tr("正常", "On track"),
  at_risk: tr("有风险", "At risk"),
  off_track: tr("偏离", "Off track"),
};
export const CLAIM_ENDS: Record<ClaimEndReason, string> = {
  released: tr("释放了领取", "released the claim"),
  revoked: tr("收回了领取", "revoked the claim"),
  taken_over: tr("接管了领取", "took over the claim"),
  reassigned: tr("改派，领取结束", "reassigned the issue, ending the claim"),
  delivered: tr("交付，领取结束", "delivered, ending the claim"),
  canceled: tr("取消，领取结束", "canceled, ending the claim"),
};
export const UNMET: Record<UnmetReason, string> = {
  not_done: tr("未完成", "Not done"),
  canceled: tr("已取消", "Canceled"),
  result_missing: tr("缺少结果", "Result missing"),
  result_mismatch: tr("结果不符", "Result does not match"),
};
export const GROUPS: Record<GroupBy["field"], string> = {
  status: tr("状态", "Status"),
  phase: tr("阶段", "Phase"),
  project: tr("项目", "Project"),
  assignee: tr("经办人", "Assignee"),
  priority: tr("优先级", "Priority"),
  label: tr("标签", "Label"),
  label_group: tr("标签组", "Label group"),
  milestone: tr("里程碑", "Milestone"),
  cycle: tr("周期", "Cycle"),
  team: tr("团队", "Team"),
};
export const SORTS: Record<Sort["field"], string> = {
  priority: tr("优先级", "Priority"),
  estimate: tr("预估", "Estimate"),
  manual: tr("手动", "Manual"),
  updated: tr("最近活动", "Updated"),
  created: tr("创建时间", "Created"),
  due: tr("截止日期", "Due date"),
  identifier: tr("编号", "ID"),
};

/** 外部链接指向的内容。 */
export const LINK_KINDS: Record<LinkKind, string> = {
  issue: "issue",
  pull: "PR",
  merge: "MR",
  discussion: tr("讨论", "discussion"),
  epic: tr("史诗", "epic"),
  project: tr("项目", "project"),
  milestone: tr("里程碑", "milestone"),
  initiative: "initiative",
  repository: tr("仓库", "repo"),
  commit: tr("提交", "commit"),
  branch: tr("分支", "branch"),
  folder: tr("文件夹", "folder"),
  file: tr("文件", "file"),
  release: tr("发布", "release"),
  run: tr("运行", "run"),
  snippet: tr("代码片段", "snippet"),
  document: tr("文档", "document"),
  sheet: tr("表格", "sheet"),
  slides: tr("幻灯片", "slides"),
  form: tr("表单", "form"),
  database: tr("数据库", "database"),
  view: tr("视图", "view"),
  design: tr("设计", "design"),
  whiteboard: tr("白板", "whiteboard"),
  mindmap: tr("思维导图", "mind map"),
  minutes: tr("会议纪要", "meeting notes"),
  prototype: tr("原型", "prototype"),
  message: tr("消息", "message"),
  channel: tr("频道", "channel"),
  page: tr("页面", "page"),
};

export const PROPERTIES: Record<DisplayProperty, string> = {
  identifier: tr("编号", "ID"),
  status: tr("状态", "Status"),
  priority: tr("优先级", "Priority"),
  estimate: tr("预估", "Estimate"),
  project: tr("项目", "Project"),
  labels: tr("标签", "Labels"),
  subIssues: tr("子任务", "Sub-issues"),
  dueDate: tr("截止", "Due date"),
  milestone: tr("里程碑", "Milestone"),
  cycle: tr("周期", "Cycle"),
  creator: tr("创建者", "Creator"),
  claimant: tr("领取者", "Claimant"),
  assignee: tr("经办人", "Assignee"),
  created: tr("创建时间", "Created"),
  updated: tr("最近活动", "Updated"),
};
export const ENDED: Record<EndedRange, string> = {
  all: tr("全部", "All"),
  month: tr("一个月内", "Past month"),
  week: tr("一周内", "Past week"),
  day: tr("一天内", "Past day"),
  none: tr("不显示", "None"),
};

type BooleanField = Extract<FilterCondition, { op: "is"; value: boolean }>["field"];
export const FACTS: Record<BooleanField, [yes: string, no: string]> = {
  blocked: [tr("被阻塞", "Blocked"), tr("未被阻塞", "Not blocked")],
  claimable: [tr("可领取", "Claimable"), tr("不可领取", "Not claimable")],
  unattended: [tr("未接手", "Unattended"), tr("已接手", "Attended")],
  open_question: [tr("等待答复", "Awaiting answer"), tr("没有待答复的提问", "No open questions")],
  pending_review: [tr("待验收", "Awaiting review"), tr("没有待验收的交付", "No pending delivery")],
  stalled: [tr("停滞", "Stalled"), tr("未停滞", "Not stalled")],
  top_level: [tr("顶层任务", "Top-level issue"), tr("有父任务", "Has parent")],
  sub_issue: [tr("子任务", "Sub-issue"), tr("不是子任务", "Not a sub-issue")],
  leaf: [tr("没有子任务", "No sub-issues"), tr("有子任务", "Has sub-issues")],
  has_upstream: [tr("有依赖", "Has dependencies"), tr("没有依赖", "No dependencies")],
  dependencies_satisfied: [
    tr("依赖已满足", "Dependencies met"),
    tr("依赖未满足", "Dependencies not met"),
  ],
};

export const cycleName = ({ name, number }: Pick<CycleRef, "name" | "number">) =>
  name ?? tr(`周期 ${number}`, `Cycle ${number}`);

export const UNFINISHED: Filter = {
  field: "phase",
  op: "in",
  values: ["backlog", "todo", "in_progress", "in_review"],
};

export const UNITS: Record<Every["unit"], string> = {
  day: tr("天", "days"),
  week: tr("周", "weeks"),
  month: tr("个月", "months"),
  year: tr("年", "years"),
};
/** 重复的间隔，如每周、每 2 周。 */
export function everyName({ count, unit }: Every): string {
  if (count > 1) return tr(`每 ${count} ${UNITS[unit]}`, `every ${count} ${UNITS[unit]}`);
  return {
    day: tr("每天", "every day"),
    week: tr("每周", "every week"),
    month: tr("每月", "every month"),
    year: tr("每年", "every year"),
  }[unit];
}
