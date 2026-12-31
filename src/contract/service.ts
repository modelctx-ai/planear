import type {
  OperationInput,
  OperationName,
  OperationOutput,
  QueryInput,
  QueryName,
  QueryOutput,
} from "./operations.ts";
import type { MemberKind, Notices } from "./types.ts";

/** 由认证层给出，不能取自操作参数。人的 session.key 固定为 web。 */
export interface Actor {
  memberId: string;
  session: { key: string; name?: string };
  /** 长期连接附上所用凭据，撤销后随即失效。每次请求都重新认证的入口不必给。 */
  credentialId?: string | undefined;
}

/** 已通过认证的调用者。session 为空表示客户端没有声明会话，由接口层补充或拒绝。 */
export interface Caller extends Omit<Actor, "session"> {
  session: Actor["session"] | null;
  /** 决定向其列出哪些工具。为空时全部列出。 */
  kind?: MemberKind | undefined;
}

export interface WriteOptions {
  /** 同一成员用同一键重试得到原来的结果；同键不同内容返回 idempotency_conflict。 */
  idempotencyKey?: string;
  /** 确认已读到的位置。未确认的人类输入会一直出现在 notices.unseen 中。 */
  readUpTo?: number;
}

export interface WriteResult<T> {
  data: T;
  /** 没有产生变化时为空。 */
  commitId: string | null;
  /** 响应所反映的最新事件位置。 */
  position: number;
  /** 仅当操作者持有该 Issue 的有效领取时给出。 */
  notices: Notices | null;
  /** 收件箱未读数，含本次操作之后的。 */
  unread: number;
}

export interface ReadResult<T> {
  data: T;
  position: number;
  unread: number;
}

/** GraphQL、MCP 与测试共用的唯一业务入口。业务拒绝以 SignalError 抛出。 */
export interface SignalService {
  execute<N extends OperationName>(
    actor: Actor,
    name: N,
    input: OperationInput<N>,
    options?: WriteOptions,
  ): Promise<WriteResult<OperationOutput<N>>>;

  query<N extends QueryName>(
    actor: Actor,
    name: N,
    input: QueryInput<N>,
  ): Promise<ReadResult<QueryOutput<N>>>;
}
