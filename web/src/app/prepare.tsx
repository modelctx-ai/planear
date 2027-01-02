import { QueryClientProvider } from "@tanstack/react-query";
import { Activity } from "react";
import { createRoot } from "react-dom/client";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { queryClient } from "../lib/api.ts";
import { innerPath } from "../lib/links.ts";
import { issuePath } from "../lib/paths.ts";
import { onPrepare, Preparing, prepare, prepareSoon } from "../lib/prepare.ts";
import { Routes } from "./routes.tsx";

/** 一个页面读到内容后，还会接着读内容里提到的，最多跟到这么多层。 */
const ROUNDS = 4;
/** 这么久之内准备过的不再准备。 */
const RECENT = 10_000;
/** 打开网站后依次准备的导航项，多出的等指针停上去再准备。 */
const MOST = 20;

const prepared = new Map<string, number>();

/** Activity 隐藏时只渲染，不执行副作用：不登记快捷键，不改地址，也不记入最近打开。 */
async function open(path: string) {
  const now = Date.now();
  if (now - (prepared.get(path) ?? 0) < RECENT) return;
  prepared.set(path, now);
  const { hook } = memoryLocation({ path, static: true });
  let failed = false;
  let rendered = () => {};
  const root = createRoot(document.createElement("div"), {
    // 真正打开时会显示原因。
    onUncaughtError: () => {
      failed = true;
      rendered();
    },
  });
  const Rendered = () => {
    rendered();
    return null;
  };
  for (let round = 0; round < ROUNDS && !failed; round++) {
    const reads: Promise<unknown>[] = [];
    await new Promise<void>((resolve) => {
      rendered = resolve;
      root.render(
        <Activity mode="hidden">
          <QueryClientProvider client={queryClient}>
            <Router hook={hook}>
              <Preparing value={reads}>
                <Routes />
                <Rendered />
              </Preparing>
            </Router>
          </QueryClientProvider>
        </Activity>,
      );
    });
    if (!reads.length) break;
    await Promise.all(reads);
  }
  root.unmount();
}

/** 点下去会打开的页面。任务行整行可点。 */
function targetOf({ target }: Event): string | null {
  if (!(target instanceof Element)) return null;
  const link = target.closest("a");
  const row = target.closest<HTMLElement>("[data-issue]")?.dataset.issue;
  const href = link ? link.getAttribute("href") : row && issuePath({ identifier: row });
  const path = href && !href.startsWith("#") ? innerPath(href) : null;
  const [page = null] = path?.split("#") ?? [];
  return page === location.pathname + location.search ? null : page;
}

/** 等当前页面读完，再依次准备导航里的各页。 */
async function prepareNavigation() {
  const quiet = () =>
    new Promise((resolve) =>
      // Safari 没有 requestIdleCallback。
      "requestIdleCallback" in window ? requestIdleCallback(resolve) : setTimeout(resolve, 200),
    );
  do await quiet();
  while (queryClient.isFetching());
  const links = [...document.querySelectorAll(".nav a")].map((link) => link.getAttribute("href"));
  for (const href of [...new Set(links)].slice(0, MOST)) {
    if (href && href !== location.pathname) await open(href);
    await quiet();
  }
}

/** 返回停止的函数。 */
export function prepareLinks(): () => void {
  onPrepare(open);
  void prepareNavigation();
  const over = (event: PointerEvent) => {
    const path = targetOf(event);
    if (path && event.pointerType === "touch") prepare(path);
    else prepareSoon(path);
  };
  const press = (event: Event) => {
    const path = targetOf(event);
    if (path) prepare(path);
  };
  document.addEventListener("pointerover", over, { passive: true });
  document.addEventListener("pointerdown", press, { passive: true });
  return () => {
    onPrepare(() => {});
    document.removeEventListener("pointerover", over);
    document.removeEventListener("pointerdown", press);
  };
}
