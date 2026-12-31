import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import type { FileStore } from "./store.ts";

export interface S3Options {
  bucket: string;
  /** 不填则为 AWS。 */
  endpoint?: string | undefined;
  region?: string | undefined;
  /** 不填则由 SDK 按惯例查找，如 AWS_ACCESS_KEY_ID 或实例角色。 */
  credentials?: { accessKeyId: string; secretAccessKey: string } | undefined;
}

/** 单次操作的上限，含 SDK 的重试。 */
const TIMEOUT_MS = 2 * 60 * 1000;

/** 存在 S3 或与其兼容的服务中，如 RustFS、R2。 */
export function s3Store({ bucket, endpoint, region, credentials }: S3Options): FileStore {
  const client = new S3Client({
    region: region ?? "us-east-1",
    ...(endpoint && { endpoint, forcePathStyle: true }),
    ...(credentials && { credentials }),
    // 新的默认校验头并非所有兼容服务都支持。写入后会读回比对，不依赖它。
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    requestHandler: { connectionTimeout: 5000 },
  });

  /** SDK 的错误对象可能带有签名内容，只留下名称和说明。 */
  async function run<T>(
    action: string,
    signal: AbortSignal | undefined,
    task: (options: { abortSignal: AbortSignal }) => Promise<T>,
  ): Promise<T> {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    try {
      return await task({ abortSignal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    } catch (error) {
      const { name, message } = error instanceof Error ? error : new Error(String(error));
      throw new Error(`S3 ${action} 失败：${name} ${message}`);
    }
  }

  return {
    name: "s3",
    location: `s3://${bucket}${endpoint ? ` (${new URL(endpoint).host})` : ""}`,
    put: (Key, Body, signal) =>
      run("PutObject", signal, async (options) => {
        await client.send(new PutObjectCommand({ Bucket: bucket, Key, Body }), options);
      }),
    get: (Key, signal) =>
      run("GetObject", signal, async (options) => {
        const { Body } = await client.send(new GetObjectCommand({ Bucket: bucket, Key }), options);
        if (!Body) throw new Error("没有内容");
        return Buffer.from(await Body.transformToByteArray());
      }),
    remove: (Key, signal) =>
      run("DeleteObject", signal, async (options) => {
        await client.send(new DeleteObjectCommand({ Bucket: bucket, Key }), options);
      }),
  };
}
