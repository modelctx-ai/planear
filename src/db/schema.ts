import type { ColumnType } from "kysely";
import type {
  ClaimEndReason,
  ColorName,
  DraftKind,
  FavoriteKind,
  GraphAction,
  IconName,
  InboxReason,
  MemberKind,
  Phase,
  Priority,
  ProjectHealth,
  ProjectState,
  ReviewMode,
  TextSource,
  UnmetReason,
} from "../contract/index.ts";

/** 0 或 1。 */
type Flag = number;
export type ReactionTarget = Exclude<TextSource["kind"], "question" | "document">;
type Defaulted<T> = ColumnType<T, T | undefined, T>;

export interface Database {
  workspace: {
    id: string;
    name: string;
    time_zone: string;
    /** 结束多久后自动归档，为空时不自动。 */
    archive_months: Defaulted<number | null>;
    /** 自动清理开启的时间，为空时关闭。 */
    cleanup_since: Defaulted<string | null>;
    guidance: Defaulted<string>;
    /** 反馈的去处，为空表示还没有。 */
    feedback_project_id: Defaulted<string | null>;
  };
  /** 访问本服务用过的网址，如公网域名和内网地址。 */
  address: { origin: string; created_at: string };
  /** 一次反馈提交，calls 为当时经过的副本。 */
  feedback: {
    id: string;
    issue_id: string;
    session_id: string;
    problem: string;
    suggestion: string;
    match_key: string;
    client: string | null;
    trace_id: string | null;
    calls: string;
    created_at: string;
  };
  member: {
    id: string;
    handle: string;
    name: string;
    kind: MemberKind;
    scope: Defaulted<string>;
    created_at: string;
    /** 停用后不能再指派，凭据已全部撤销。 */
    disabled_at: Defaulted<string | null>;
    /** 能管理其他人的账号。Agent 总为 0。 */
    admin: Defaulted<Flag>;
  };
  credential: {
    id: string;
    member_id: string;
    name: string;
    token_hash: string;
    created_at: string;
    revoked_at: string | null;
    /** 由密码登录产生。 */
    login: Defaulted<Flag>;
    /** 令牌不过期，为空。 */
    expires_at: Defaulted<string | null>;
    /** 签发令牌的人。密码登录和命令行签发的为空。 */
    created_by: Defaulted<string | null>;
    /** 最近一次使用，精确到几分钟。 */
    last_used_at: Defaulted<string | null>;
  };
  password: { member_id: string; hash: string; updated_at: string };
  invite: {
    id: string;
    token_hash: string;
    created_by: string;
    created_at: string;
    expires_at: string;
    revoked_at: Defaulted<string | null>;
  };
  invite_team: { invite_id: string; team_id: string };
  password_reset: {
    member_id: string;
    token_hash: string;
    created_by: string;
    expires_at: string;
  };
  session: {
    id: string;
    member_id: string;
    key: string;
    name: string | null;
    created_at: string;
    last_write_at: string;
  };
  project: {
    id: string;
    key: string;
    name: string;
    icon: Defaulted<IconName | null>;
    color: Defaulted<ColorName | null>;
    goal: string;
    description: string;
    repositories: Defaulted<string>;
    links: string;
    state: ProjectState;
    priority: Defaulted<Priority>;
    health: ProjectHealth | null;
    start_date: string | null;
    ended_at: string | null;
    target_date: string | null;
    team_id: string | null;
    lead_id: string | null;
    review_mode: ReviewMode;
    stall_minutes: number;
    guidance: Defaulted<string>;
    progress: string | null;
    last_number: number;
    version: number;
    created_at: string;
    updated_at: string;
    archived_at: Defaulted<string | null>;
    /** 由自动清理删除。已删除的项目 archived_at 也不为空。 */
    deleted_at: Defaulted<string | null>;
  };
  team: {
    id: string;
    key: string;
    name: string;
    icon: Defaulted<IconName | null>;
    color: Defaulted<ColorName | null>;
    description: string;
    created_at: string;
    /** 每个周期几周，为空时不自动排期。 */
    cycle_weeks: Defaulted<number | null>;
    /** 1 为周一，7 为周日。 */
    cycle_start_day: Defaulted<number>;
    cycle_cooldown_weeks: Defaulted<number>;
    /** 提前排出几个周期。 */
    cycle_upcoming: Defaulted<number>;
    /** 开工和完成的任务自动放入当前周期。 */
    cycle_collect: Defaulted<Flag>;
    /** 显示预估点数。 */
    estimates: Defaulted<Flag>;
  };
  recurrence: {
    id: string;
    project_id: string;
    creator_id: string;
    title: string;
    description: string;
    acceptance: string;
    priority: Priority;
    estimate: Defaulted<number | null>;
    labels: string;
    assignee_id: string | null;
    review_mode: ReviewMode | null;
    unit: "day" | "week" | "month" | "year";
    count: number;
    /** 各次截止日从这一天起算。 */
    starts_on: string;
    /** 最近一条任务的截止日，过了这天就新建下一条。 */
    last_due: string;
    next_due: string;
    version: number;
    created_at: string;
    updated_at: string;
  };
  reminder: { member_id: string; issue_id: string; remind_at: string };
  team_member: { team_id: string; member_id: string };
  cycle: {
    id: string;
    team_id: string;
    number: number;
    name: string | null;
    starts_on: string;
    ends_on: string;
    closed_at: string | null;
    /** 结束时的数目，未结束时为空。 */
    done: number | null;
    total: number | null;
    created_at: string;
  };
  milestone: {
    id: string;
    project_id: string;
    name: string;
    description: string;
    target_date: string | null;
    position: number;
  };
  project_label: { project_id: string; label_id: string };
  project_view: {
    id: string;
    name: string;
    icon: Defaulted<IconName | null>;
    color: Defaulted<ColorName | null>;
    visibility: "private" | "shared";
    owner_id: string;
    filter: string;
    display: string;
    version: number;
    created_at: string;
    updated_at: string;
  };
  status: { id: string; project_id: string; name: string; phase: Phase; position: number };
  label_group: { id: string; name: string; exclusive: Flag };
  label: {
    id: string;
    group_id: string | null;
    name: string;
    color: string | null;
    description: string;
    disabled: Defaulted<Flag>;
  };
  issue: {
    id: string;
    project_id: string;
    number: number;
    title: string;
    description: string;
    acceptance: string;
    status_id: string;
    priority: Priority;
    estimate: Defaulted<number | null>;
    due_date: string | null;
    creator_id: string;
    assignee_id: string | null;
    parent_id: string | null;
    milestone_id: string | null;
    cycle_id: string | null;
    discovered_from_id: string | null;
    dependency_mode: "all" | "any";
    review_mode: ReviewMode | null;
    review_mode_by_human: Defaulted<Flag>;
    accepted_delivery_id: string | null;
    archived_at: string | null;
    /** 删除的任务 archived_at 也不为空。 */
    deleted_at: Defaulted<string | null>;
    recurrence_id: Defaulted<string | null>;
    /** 已按哪个截止日通知过。 */
    due_notified: Defaulted<string | null>;
    /** 进入已完成或已取消的时间，重新打开后清空。 */
    ended_at: string | null;
    links: Defaulted<string>;
    duplicate_of_id: string | null;
    /** 手动排序的次序，全空间共用。 */
    position: number;
    version: number;
    created_at: string;
    updated_at: string;
  };
  /** 移到其他项目之前用过的编号。 */
  issue_alias: { project_id: string; number: number; issue_id: string };
  issue_template: {
    id: string;
    project_id: string | null;
    name: string;
    title: string;
    description: string;
    acceptance: string;
    priority: Priority;
    labels: string;
    assignee_id: string | null;
    version: number;
    created_at: string;
    updated_at: string;
  };
  issue_label: { issue_id: string; label_id: string };
  issue_relation: { issue_id: string; related_id: string };
  dependency: {
    issue_id: string;
    upstream_id: string;
    field: Defaulted<string>;
    expected: string | null;
    position: number;
  };
  claim: {
    id: string;
    issue_id: string;
    session_id: string;
    blocked_reason: string | null;
    read_up_to: number;
    started_at: string;
    ended_at: string | null;
    end_reason: ClaimEndReason | null;
    end_note: string | null;
  };
  progress: {
    id: string;
    issue_id: string;
    session_id: string;
    text: string;
    seq: number;
    created_at: string;
  };
  question: {
    id: string;
    issue_id: string;
    session_id: string;
    body: string;
    options: string;
    recommended: number | null;
    blocking: Flag;
    addressee_id: string | null;
    state: "open" | "answered" | "withdrawn";
    seq: number;
    created_at: string;
  };
  question_answer: {
    question_id: string;
    version: number;
    member_id: string;
    option: number | null;
    text: string | null;
    created_at: string;
  };
  delivery: {
    id: string;
    issue_id: string;
    number: number;
    session_id: string;
    note: string;
    evidence: string;
    state: "pending" | "accepted" | "rejected" | "withdrawn";
    seq: number;
    created_at: string;
  };
  result_field: {
    delivery_id: string;
    name: string;
    value: string;
    by_reviewer: Defaulted<Flag>;
  };
  review: {
    delivery_id: string;
    verdict: "accepted" | "rejected";
    session_id: string | null;
    exempt: Flag;
    note: string | null;
    created_at: string;
  };
  comment: {
    id: string;
    issue_id: string;
    parent_id: string | null;
    session_id: string;
    body: string;
    seq: number;
    created_at: string;
    edited_at: Defaulted<string | null>;
    resolved_at: Defaulted<string | null>;
    resolved_by: Defaulted<string | null>;
    resolution_id: Defaulted<string | null>;
    deleted_at: Defaulted<string | null>;
  };
  saved_view: {
    id: string;
    name: string;
    icon: Defaulted<IconName | null>;
    color: Defaulted<ColorName | null>;
    visibility: "private" | "shared";
    owner_id: string | null;
    projects: string;
    filter: string;
    display: string;
    query_version: number;
    version: number;
    created_at: string;
    updated_at: string;
    deleted_at: string | null;
  };
  favorite: { member_id: string; kind: FavoriteKind; target_id: string; position: number };
  discussion: {
    id: string;
    project_id: string;
    title: string;
    body: string;
    session_id: string;
    version: number;
    created_at: string;
    updated_at: string;
    edited_at: string | null;
  };
  discussion_comment: {
    id: string;
    discussion_id: string;
    parent_id: string | null;
    session_id: string;
    body: string;
    seq: number;
    created_at: string;
    edited_at: string | null;
    resolved_at: Defaulted<string | null>;
    resolved_by: Defaulted<string | null>;
    resolution_id: Defaulted<string | null>;
    deleted_at: Defaulted<string | null>;
  };
  project_update: {
    id: string;
    project_id: string;
    health: ProjectHealth;
    progress: string | null;
    body: string;
    session_id: string;
    created_at: string;
    edited_at: string | null;
  };
  reaction: {
    target_kind: ReactionTarget;
    target_id: string;
    member_id: string;
    emoji: string;
    created_at: string;
  };
  file: {
    id: string;
    name: string;
    type: string;
    size: number;
    /** store 为空时是文件内容，否则为空字节。 */
    data: Buffer;
    session_id: string;
    created_at: string;
    /** 内容所在的存储，由 src/files 维护。 */
    store: Defaulted<"local" | "s3" | null>;
    /** 搬运次数，对象名的一部分。 */
    placement: Defaulted<number>;
    /** 已删除，等待清除存储中的内容。 */
    deleted_at: Defaulted<string | null>;
  };
  document: {
    id: string;
    project_id: string | null;
    title: string;
    body: string;
    session_id: string;
    edited_by: string;
    version: number;
    created_at: string;
    updated_at: string;
    archived_at: string | null;
  };
  draft: {
    id: string;
    member_id: string;
    kind: DraftKind;
    target_id: string | null;
    project_id: string | null;
    title: string;
    body: string;
    fields: string;
    updated_at: string;
  };
  text_revision: {
    target_id: string;
    number: number;
    title: string | null;
    body: string;
    replaced_at: string;
  };
  follow: {
    member_id: string;
    issue_id: string | null;
    discussion_id: string | null;
    following: Flag;
  };
  issue_reference: { source_kind: TextSource["kind"]; source_id: string; issue_id: string };
  /** 正文引用的图谱节点。 */
  node_reference: { source_kind: TextSource["kind"]; source_id: string; node_id: string };
  /** 图谱，见 docs/design/graph.md。 */
  /** version 随名称和说明变，revision 随任何写入变。 */
  graph: {
    id: string;
    name: string;
    description: string;
    version: number;
    revision: number;
    session_id: string;
    created_at: string;
    updated_at: string;
    archived_at: string | null;
  };
  /** 节点类型。fields 为属性定义的 JSON。 */
  graph_type: {
    id: string;
    graph_id: string;
    name: string;
    color: ColorName;
    description: string;
    fields: string;
    stale_days: number | null;
    position: number;
  };
  /** from_types、to_types 为类型 ID 的 JSON 数组，空数组表示不限。 */
  graph_relation: {
    id: string;
    graph_id: string;
    name: string;
    description: string;
    from_types: string;
    to_types: string;
    position: number;
  };
  graph_node: {
    id: string;
    graph_id: string;
    key: string;
    type_id: string;
    name: string;
    body: string;
    source: string | null;
    confirmed_at: string;
    version: number;
    created_at: string;
    updated_at: string;
    deleted_at: string | null;
    /** 已合并到的节点，此时 deleted_at 也不为空。 */
    merged_into: string | null;
  };
  /** value 为 JSON。 */
  graph_node_field: { node_id: string; name: string; value: string };
  graph_link: {
    id: string;
    graph_id: string;
    from_id: string;
    relation_id: string;
    to_id: string;
    fields: string;
    source: string | null;
    confirmed_at: string;
  };
  /** 持有网址的人在到期前可以用 member 的身份写入这个图谱。 */
  graph_upload: {
    token_hash: string;
    graph_id: string;
    member_id: string;
    credential_id: string | null;
    session_key: string;
    expires_at: string;
  };
  /** 节点的改动 other_id 为空；关系的改动 node_id、other_id 为两端。 */
  graph_change: {
    seq: ColumnType<number, number | undefined, never>;
    graph_id: string;
    node_id: string;
    other_id: string | null;
    relation: string | null;
    action: GraphAction;
    changes: string;
    session_id: string;
    created_at: string;
  };
  /** 每次 Cypher 查询用了多久，load_ms 是其中等待载入的时间。 */
  graph_query: {
    seq: ColumnType<number, number | undefined, never>;
    graph_id: string;
    statement: string;
    records: number;
    ms: number;
    load_ms: number;
    error: string | null;
    created_at: string;
  };
  inbox_item: {
    id: string;
    member_id: string;
    event_id: string;
    seq: number;
    reason: InboxReason;
    issue_id: string | null;
    discussion_id: string | null;
    document_id: string | null;
    project_update_id: string | null;
    source_kind: TextSource["kind"];
    source_id: string;
    excerpt: string;
    read_at: string | null;
    snoozed_until: string | null;
    removed_at: string | null;
  };
  event: {
    seq: number;
    id: string;
    commit_id: string;
    type: string;
    project_id: string | null;
    issue_id: string | null;
    session_id: string | null;
    cause_id: string | null;
    payload: string;
    created_at: string;
  };
  view_watch: {
    view_id: string;
    viewer_id: Defaulted<string>;
    query_version: number;
    since_seq: number;
  };
  view_watch_issue: { view_id: string; viewer_id: Defaulted<string>; issue_id: string };
  view_event: {
    seq: number;
    view_id: string;
    viewer_id: Defaulted<string>;
    issue_id: string;
    type: "view.entered" | "view.left" | "view.changed";
  };
  idempotency: {
    member_id: string;
    key: string;
    request_hash: string;
    response: string;
    created_at: string;
  };
  /** Agent 的会话轨迹，见 docs/design/traces.md。session_key 为空表示没有说明会话。 */
  trace: {
    id: string;
    member_id: string;
    session_key: string;
    name: string | null;
    client: string | null;
    started_at: string;
    last_at: string;
    calls: number;
    failures: number;
    chars: number;
  };
  trace_call: {
    seq: number;
    trace_id: string;
    tool: string;
    at: string;
    ms: number;
    chars: number;
  };
  /** input、selected 为 JSON。 */
  trace_step: {
    call_seq: number;
    position: number;
    operation: string;
    input: string;
    selected: string | null;
    error_code: string | null;
    error_message: string | null;
    skipped: Flag;
    ms: number | null;
    chars: number | null;
    issue_id: string | null;
  };
  /** 从外部平台查到的标题，只作缓存。source 为查询地址。 */
  link_title: { source: string; title: string; fetched_at: string };
  dependency_fact: {
    issue_id: string;
    upstream_id: string;
    field: string;
    expected: string | null;
    position: number;
    actual: string | null;
    reason: UnmetReason | null;
  };
  issue_fact: {
    issue_id: string;
    phase: Phase;
    archived_at: string | null;
    counted: Flag;
    dependencies_satisfied: Flag;
    open_questions: number;
    open_blocking_questions: number;
    unfinished_children: number;
    leaf: Flag;
    blocked: Flag;
    claimable: Flag;
  };
}
