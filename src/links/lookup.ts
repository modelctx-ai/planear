/** 到哪里查、怎样从结果中取出标题。地址只能由固定的主机和编码后的片段拼成。 */
export interface Lookup {
  url: string;
  headers: Record<string, string>;
  /** 给出时用 POST 发送 JSON。 */
  body?: object;
  /** 收到解析后的 JSON，读网页时是网页的开头部分。 */
  title: (data: unknown) => unknown;
  page?: Page;
}
export interface Page {
  /** 只跟随到这些域名及其子域名的跳转。 */
  domains: string[];
  timeout: number;
  /** 跳转途中保留 Cookie，查完即弃。 */
  cookies?: boolean;
}
