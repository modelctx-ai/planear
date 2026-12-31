/** 附件内容的存放处。对象名由 src/files/index.ts 给出，写入后不再修改。 */
export interface FileStore {
  readonly name: "local" | "s3";
  /** 显示在日志中，不含密钥。 */
  readonly location: string;
  /** 返回时内容已落盘。同名对象整个替换，读取者不会看到写了一半的内容。 */
  put(key: string, data: Buffer, signal?: AbortSignal): Promise<void>;
  /** 对象不存在时抛错。 */
  get(key: string, signal?: AbortSignal): Promise<Buffer>;
  /** 对象不存在时视为成功。 */
  remove(key: string, signal?: AbortSignal): Promise<void>;
}
