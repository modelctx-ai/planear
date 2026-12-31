import type {
  ClaimEndReason,
  CycleRef,
  DisplayProperty,
  EndedRange,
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
} from "../../src/contract/index.ts";

export const PHASES: Record<Phase, string> = {
  backlog: "待整理",
  todo: "待办",
  in_progress: "进行中",
  in_review: "待审核",
  done: "已完成",
  canceled: "已取消",
};
export const PRIORITIES: Record<Priority, string> = {
  urgent: "紧急",
  high: "高",
  normal: "普通",
  low: "低",
  none: "无优先级",
};
export const REVIEW_MODES: Record<ReviewMode, string> = {
  peer: "他人验收",
  human: "人工验收",
  none: "免验收",
};
export const PROJECT_STATES: Record<ProjectState, string> = {
  planned: "计划中",
  active: "进行中",
  paused: "已暂停",
  completed: "已完成",
  canceled: "已取消",
};
export const HEALTH: Record<ProjectHealth, string> = {
  on_track: "正常",
  at_risk: "有风险",
  off_track: "偏离",
};
export const CLAIM_ENDS: Record<ClaimEndReason, string> = {
  released: "释放了领取",
  revoked: "收回了领取",
  taken_over: "接管了领取",
  reassigned: "改派，领取结束",
  delivered: "交付，领取结束",
  canceled: "取消，领取结束",
};
export const UNMET: Record<UnmetReason, string> = {
  not_done: "未完成",
  canceled: "已取消",
  result_missing: "缺少结果",
  result_mismatch: "结果不符",
};
export const GROUPS: Record<GroupBy["field"], string> = {
  status: "状态",
  phase: "阶段",
  project: "项目",
  assignee: "经办人",
  priority: "优先级",
  label_group: "标签组",
  milestone: "里程碑",
  cycle: "周期",
  team: "团队",
};
export const SORTS: Record<Sort["field"], string> = {
  priority: "优先级",
  manual: "手动",
  updated: "最近活动",
  created: "创建时间",
  due: "截止日期",
  identifier: "编号",
};

export const PROPERTIES: Record<DisplayProperty, string> = {
  identifier: "编号",
  status: "状态",
  priority: "优先级",
  project: "项目",
  labels: "标签",
  subIssues: "子任务",
  dueDate: "截止",
  milestone: "里程碑",
  cycle: "周期",
  creator: "创建者",
  claimant: "领取者",
  assignee: "经办人",
  created: "创建时间",
  updated: "最近活动",
};
export const ENDED: Record<EndedRange, string> = {
  all: "全部",
  month: "一个月内",
  week: "一周内",
  day: "一天内",
  none: "不显示",
};

type BooleanField = Extract<FilterCondition, { op: "is"; value: boolean }>["field"];
export const FACTS: Record<BooleanField, [yes: string, no: string]> = {
  blocked: ["被阻塞", "未被阻塞"],
  claimable: ["可领取", "不可领取"],
  unattended: ["未接手", "已接手"],
  open_question: ["等待答复", "没有待答复的提问"],
  pending_review: ["待验收", "没有待验收的交付"],
  stalled: ["停滞", "未停滞"],
  top_level: ["顶层任务", "有父任务"],
  sub_issue: ["子任务", "不是子任务"],
  leaf: ["没有子任务", "有子任务"],
  has_upstream: ["有依赖", "没有依赖"],
  dependencies_satisfied: ["依赖已满足", "依赖未满足"],
};

export const cycleName = ({ name, number }: Pick<CycleRef, "name" | "number">) =>
  name ?? `周期 ${number}`;

export const UNFINISHED: Filter = {
  field: "phase",
  op: "in",
  values: ["backlog", "todo", "in_progress", "in_review"],
};
