import type { PlanearService } from "../contract/index.ts";
import type { Db } from "../db/open.ts";

export interface CoreOptions {
  db: Db;
  /** 测试可注入时钟。 */
  now?: () => Date;
}

/** 规则实现随后提交；接口层可先按 PlanearService 开发。 */
export function createService(_options: CoreOptions): PlanearService {
  return {
    async execute(_actor, name) {
      throw new Error(`尚未实现：${name}`);
    },
    async query(_actor, name) {
      throw new Error(`尚未实现：${name}`);
    },
  };
}
