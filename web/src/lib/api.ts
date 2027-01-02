import documents from "virtual:documents";
import {
  keepPreviousData,
  QueryClient,
  type QueryKey,
  type UseQueryResult,
  useInfiniteQuery as useInfinite,
  useQuery as useOnce,
} from "@tanstack/react-query";
import { useContext, useEffect, useSyncExternalStore } from "react";
import type {
  AccessDecision,
  AccessPreview,
  Failure,
  Filter,
  InvitePreview,
  Issue,
  LinkPreview,
  MemberRef,
  OperationInput,
  OperationName,
  OperationOutput,
  PasswordChange,
  PasswordLogin,
  PasswordReset,
  QueryInput,
  QueryName,
  QueryOutput,
  ReadResult,
  Registration,
  Sort,
  WriteResult,
} from "../../../src/contract/index.ts";
import { locale, tr } from "./i18n.ts";
import { kept } from "./kept.ts";
import { Preparing } from "./prepare.ts";
import { closeOtherTabs } from "./tabs.ts";

/** 服务端给出的拒绝，按 code 区分 facts。 */
export class ApiError extends Error {
  readonly failure: Failure;

  constructor(failure: Failure) {
    super(failure.message);
    this.failure = failure;
  }
}
export class Unauthenticated extends Error {}
/** 连不上，或迟迟没有回应。再试一次可能就好。 */
export class Unreachable extends Error {}

/** 读取等这么久没有回应就放弃重来。网络不稳时，一条断掉的连接不会自己报错。 */
const PATIENCE = 12_000;
/** 大图谱第一次查询要先载入。 */
const LONG: Partial<Record<OperationName | QueryName, number>> = { "graph.query": 60_000 };

const unreachable = (error: Error): never => {
  throw new Unreachable(
    error.name === "TimeoutError"
      ? tr("等了很久没有回应，可能是网络慢", "No response. The network may be slow")
      : tr("无法连接服务", "Cannot reach the server"),
  );
};
/** 连不上的都重新读取。 */
export const readAgain = () =>
  void queryClient.refetchQueries({
    predicate: ({ state }) => state.error instanceof Unreachable,
    type: "active",
  });

async function send<T>(
  name: OperationName | QueryName,
  variables: object,
  signal: AbortSignal | null = null,
): Promise<T> {
  const response = await fetch("/graphql", {
    method: "POST",
    headers: { "content-type": "application/json", "accept-language": locale },
    body: JSON.stringify({ query: documents[name], variables }),
    signal,
  }).catch(unreachable);
  if (response.status === 401) {
    queryClient.setQueryData(SIGNED_IN, false);
    throw new Unauthenticated(tr("请重新登录", "Please log in again"));
  }
  const body = await response.json().catch(unreachable);
  const [error] = body.errors ?? [];
  if (error) throw new ApiError({ ...error.extensions, message: error.message });
  return body.data.result;
}

export const readWithPosition = <N extends QueryName>(name: N, input: QueryInput<N>) =>
  send<ReadResult<QueryOutput<N>>>(name, { input }, AbortSignal.timeout(LONG[name] ?? PATIENCE));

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
const LINK = "account-link";
/** 链接标题来自外部平台，本站的改动不影响它。 */
export const isData = ({ queryKey }: { queryKey: readonly unknown[] }) =>
  queryKey[0] !== SIGNED_IN[0] && queryKey[0] !== PREVIEW && queryKey[0] !== LINK;

const FRESH = 10_000;

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // 有改动时由 useLiveRefresh 标为过时，刚读过的不必重读；看过的页面保留着，回来时直接显示。
      staleTime: FRESH,
      gcTime: 24 * 60 * 60_000,
      retry: (count, error) =>
        !(error instanceof ApiError || error instanceof Unauthenticated) && count < 2,
    },
  },
});

/** 提前准备的页面没有挂载，由这里发起读取。已有且没有过时的不再读。 */
function useAhead(queryKey: QueryKey, enabled: unknown, start: () => Promise<unknown>) {
  const reads = useContext(Preparing);
  if (!reads || enabled === false) return;
  const state = queryClient.getQueryState(queryKey);
  const old = state && (state.isInvalidated || Date.now() - state.dataUpdatedAt > FRESH);
  if (!state || state.status === "pending" || (old && state.status === "success"))
    reads.push(start());
}
/** 网页里的读取都经过这两个，才能提前准备。 */
export const useQuery = ((options: Parameters<typeof useOnce>[0]) => {
  useAhead(options.queryKey, options.enabled, () => queryClient.prefetchQuery(options as never));
  return useOnce(options);
}) as typeof useOnce;
export const useInfiniteQuery = ((options: Parameters<typeof useInfinite>[0]) => {
  useAhead(options.queryKey, options.enabled, () =>
    queryClient.prefetchInfiniteQuery(options as never),
  );
  return useInfinite(options);
}) as typeof useInfinite;

/** 核对是否仍登录。上次留下的不算数。 */
export const readMe = () =>
  queryClient.fetchQuery({
    queryKey: ["member.me", {}],
    queryFn: () => read("member.me", {}),
    staleTime: 0,
  });

/** 退出或登录失效后，清掉读过的内容，包括存在浏览器里的。 */
export function forget() {
  queryClient.removeQueries({ predicate: isData });
  void kept.removeClient();
}

const OPENED = Date.now();
/** 页面上已有且没有过时的直接用，否则读取。上次打开时存下的不算。菜单的选项用它，打开时不必等。 */
export const readCached = <N extends QueryName>(
  name: N,
  input: QueryInput<N>,
): Promise<QueryOutput<N>> =>
  queryClient.fetchQuery({
    queryKey: [name, input],
    queryFn: () => read(name, input),
    staleTime: ({ state }) => (state.dataUpdatedAt < OPENED ? 0 : Number.POSITIVE_INFINITY),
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

/** 列表里已经读到的这条任务，详情读到之前先显示它的标题。 */
export function listedIssue(identifier: string): Issue | undefined {
  type Page = QueryOutput<"issue.list">;
  const lists = queryClient.getQueriesData<Page | { pages: Page[] }>({ queryKey: ["issue.list"] });
  for (const [, data] of lists) {
    if (!data) continue;
    const items = "pages" in data ? data.pages.flatMap((page) => page.items) : data.items;
    const found = items.find((issue) => issue.identifier === identifier);
    if (found) return found;
  }
}

let failures = 0;
const listeners = new Set<() => void>();
function connected(ok: boolean) {
  failures = ok ? 0 : failures + 1;
  for (const listener of listeners) listener();
}
/** 连续两次连不上才算断线。 */
export const useOffline = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => failures > 1,
  );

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
        // 断线期间没有读到的，恢复后补读。
        const minute = failures > 1 || Date.now() - refreshed > 60_000;
        connected(true);
        if (position <= seen && !minute) return;
        seen = Math.max(seen, position);
        refreshed = Date.now();
        await queryClient.invalidateQueries({ predicate: isData });
      } catch (error) {
        // 断线时保留现有内容，下一秒再试。
        if (!(error instanceof ApiError || error instanceof Unauthenticated)) connected(false);
      } finally {
        busy = false;
      }
    }, 1000);
    return () => clearInterval(timer);
  }, []);
}

type AccountPath =
  | "/session"
  | "/account/invite"
  | "/account/register"
  | "/account/reset-link"
  | "/account/reset"
  | "/account/password"
  | "/oauth/preview"
  | "/oauth/decide";

/** 注册、登录、密码与客户端授权不经 GraphQL。body 为文字时是令牌。 */
async function account(path: AccountPath, body: object | string) {
  const token = typeof body === "string";
  const response = await fetch(path, {
    method: "POST",
    headers: {
      "accept-language": locale,
      "content-type": token ? "text/plain" : "application/json",
    },
    body: token ? body : JSON.stringify(body),
  }).catch(() => {
    throw new Error(tr("无法连接服务", "Cannot reach the server"));
  });
  if (!response.ok) throw new Error((await response.json()).errors[0].message);
  return response.status === 204 ? null : response.json();
}

async function enter(path: AccountPath, body: object | string) {
  await account(path, body);
  queryClient.removeQueries({ predicate: isData });
  queryClient.setQueryData(SIGNED_IN, true);
}
export const signIn = (login: PasswordLogin | string) => enter("/session", login);
export const register = (input: Registration) => enter("/account/register", input);
export const resetPassword = (input: PasswordReset) => enter("/account/reset", input);

export async function changePassword(input: PasswordChange) {
  await account("/account/password", input);
  void queryClient.invalidateQueries({ predicate: isData });
}

const useLink = <T>(path: AccountPath, token: string): UseQueryResult<T> =>
  useQuery({
    queryKey: [LINK, path, token],
    queryFn: () => account(path, { token }) as Promise<T>,
    retry: false,
  });
/** 邀请或重设密码的链接指向什么，链接失效时为错误。 */
export const useInvite = (token: string) => useLink<InvitePreview>("/account/invite", token);
export const useReset = (token: string) => useLink<MemberRef>("/account/reset-link", token);

/** 请求接入的客户端。request 是地址里的参数，由服务端核对。 */
export const useAccess = (request: object): UseQueryResult<AccessPreview> =>
  useQuery({
    queryKey: [LINK, "/oauth/preview", request],
    queryFn: () => account("/oauth/preview", request) as Promise<AccessPreview>,
    retry: false,
  });
/** 得到要转去的地址。用代码登录的没有。 */
export const decideAccess = async (decision: AccessDecision): Promise<string | null> =>
  (await account("/oauth/decide", decision)).redirect;

export async function signOut() {
  await fetch("/session", { method: "DELETE" });
  closeOtherTabs();
  queryClient.setQueryData(SIGNED_IN, false);
}
