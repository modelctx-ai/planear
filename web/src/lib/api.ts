import documents from "virtual:documents";
import {
  keepPreviousData,
  QueryClient,
  type UseQueryResult,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import { useEffect } from "react";
import type {
  Failure,
  Filter,
  Issue,
  LinkPreview,
  OperationInput,
  OperationName,
  OperationOutput,
  QueryInput,
  QueryName,
  QueryOutput,
  ReadResult,
  Sort,
  WriteResult,
} from "../../../src/contract/index.ts";
import { locale, tr } from "./i18n.ts";

/** 服务端给出的拒绝，按 code 区分 facts。 */
export class ApiError extends Error {
  readonly failure: Failure;

  constructor(failure: Failure) {
    super(failure.message);
    this.failure = failure;
  }
}
export class Unauthenticated extends Error {}

async function send<T>(name: OperationName | QueryName, variables: object): Promise<T> {
  const response = await fetch("/graphql", {
    method: "POST",
    headers: { "content-type": "application/json", "accept-language": locale },
    body: JSON.stringify({ query: documents[name], variables }),
  }).catch(() => {
    throw new Error(tr("无法连接服务", "Cannot reach the server"));
  });
  if (response.status === 401) {
    queryClient.setQueryData(SIGNED_IN, false);
    throw new Unauthenticated(tr("请重新登录", "Please log in again"));
  }
  const body = await response.json();
  const [error] = body.errors ?? [];
  if (error) throw new ApiError({ ...error.extensions, message: error.message });
  return body.data.result;
}

export const readWithPosition = <N extends QueryName>(name: N, input: QueryInput<N>) =>
  send<ReadResult<QueryOutput<N>>>(name, { input });

export const read = async <N extends QueryName>(name: N, input: QueryInput<N>) =>
  (await readWithPosition(name, input)).data;

let seen = 0;

/** 草稿只影响草稿列表，边写边存时不刷新其他数据。 */
export async function saveDraft(input: OperationInput<"draft.save">): Promise<string> {
  const { data } = await send<WriteResult<OperationOutput<"draft.save">>>("draft.save", { input });
  void queryClient.invalidateQueries({ queryKey: ["draft.list"] });
  return data.draft.id;
}

/** 写入成功后刷新页面上的全部数据。 */
export async function write<N extends OperationName>(name: N, input: OperationInput<N>) {
  const result = await send<WriteResult<OperationOutput<N>>>(name, { input });
  seen = Math.max(seen, result.position);
  void queryClient.invalidateQueries({ predicate: isData });
  return result.data;
}

export const SIGNED_IN = ["signed-in"];
const PREVIEW = "link.preview";
/** 链接标题来自外部平台，本站的改动不影响它。 */
const isData = ({ queryKey }: { queryKey: readonly unknown[] }) =>
  queryKey[0] !== SIGNED_IN[0] && queryKey[0] !== PREVIEW;

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (count, error) =>
        !(error instanceof ApiError || error instanceof Unauthenticated) && count < 2,
    },
  },
});

/** enabled 为假时不请求。 */
export const useRead = <N extends QueryName>(
  name: N,
  input: QueryInput<N>,
  enabled = true,
): UseQueryResult<QueryOutput<N>> =>
  useQuery({ queryKey: [name, input], queryFn: () => read(name, input), enabled });

const PREVIEW_BATCH = 50;
let batch: { urls: Set<string>; previews: Promise<LinkPreview[]> } | null = null;

/** 同时出现的链接合成一次查询。 */
async function previewLink(url: string): Promise<LinkPreview | null> {
  if (!batch || batch.urls.size === PREVIEW_BATCH) {
    const urls = new Set<string>();
    const previews = new Promise((resolve) => setTimeout(resolve)).then(() => {
      if (batch?.urls === urls) batch = null;
      return read(PREVIEW, { urls: [...urls] });
    });
    batch = { urls, previews };
  }
  batch.urls.add(url);
  return (await batch.previews).find((preview) => preview.url === url) ?? null;
}

/** 外部链接在其平台上的标题，查到之前为空。 */
export const useLinkTitle = (url: string): string | null =>
  useQuery({
    queryKey: [PREVIEW, url],
    queryFn: () => previewLink(url),
    staleTime: 10 * 60 * 1000,
    retry: false,
    refetchInterval: ({ state }) => (state.data?.pending ? 1000 : false),
  }).data?.title ?? null;

/** 逐页读完，已到的先显示。 */
export function useIssues(filter: Filter, sort: Sort[] = [], enabled = true) {
  const query = useInfiniteQuery({
    queryKey: ["issue.list", filter, sort],
    queryFn: ({ pageParam }) =>
      read("issue.list", {
        filter,
        limit: 200,
        ...(sort.length && { sort }),
        ...(pageParam && { cursor: pageParam }),
      }),
    initialPageParam: "",
    getNextPageParam: (page) => page.nextCursor,
    placeholderData: keepPreviousData,
    enabled,
  });
  const { hasNextPage, isFetchingNextPage, isError, fetchNextPage } = query;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isError, fetchNextPage]);
  const items: Issue[] = query.data?.pages.flatMap((page) => page.items) ?? [];
  return { items, total: query.data?.pages[0]?.total, error: query.error };
}

/** 每秒检查一次最新事件位置，有变化才刷新。停滞、未接手只随时间变化，另外每分钟刷新一次。 */
export function useLiveRefresh() {
  useEffect(() => {
    let busy = false;
    let refreshed = Date.now();
    const timer = setInterval(async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const { position } = await read("event.list", {});
        const minute = Date.now() - refreshed > 60_000;
        if (position <= seen && !minute) return;
        seen = Math.max(seen, position);
        refreshed = Date.now();
        await queryClient.invalidateQueries({ predicate: isData });
      } catch {
        // 断线时保留现有内容，下一秒再试。
      } finally {
        busy = false;
      }
    }, 1000);
    return () => clearInterval(timer);
  }, []);
}

export async function signIn(token: string) {
  const response = await fetch("/session", {
    method: "POST",
    headers: { "accept-language": locale },
    body: token,
  });
  if (!response.ok) throw new Error((await response.json()).errors[0].message);
  queryClient.removeQueries({ predicate: isData });
  queryClient.setQueryData(SIGNED_IN, true);
}

export async function signOut() {
  await fetch("/session", { method: "DELETE" });
  queryClient.removeQueries({ predicate: isData });
  queryClient.setQueryData(SIGNED_IN, false);
}
