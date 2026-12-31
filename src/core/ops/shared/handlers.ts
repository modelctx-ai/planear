import type { OperationArgs, OperationName, OperationOutput } from "../../../contract/index.ts";
import type { Tx } from "../../tx.ts";

/** data 在事件全部写完后才读取，因此总是反映提交时的事实。 */
export interface Outcome<T> {
  issueId?: string;
  data: () => Promise<T>;
  /** 写入幂等记录的内容，用来去掉只能返回一次的令牌。默认同 data。 */
  stored?: (data: T) => T;
}

export type Handlers<N extends OperationName> = {
  [K in N]: (tx: Tx, args: OperationArgs<K>) => Promise<Outcome<OperationOutput<K>>>;
};
