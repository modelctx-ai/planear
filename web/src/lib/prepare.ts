import { createContext } from "react";

/**
 * 提前读好别的页面要用的数据，点开时不必再等。由 app/prepare.tsx 在看不见的地方渲染那个页面，
 * 页面用到什么就读什么，不必另列一份清单。此时读取都记在这个列表里；正常显示的页面里为空。
 */
export const Preparing = createContext<Promise<unknown>[] | null>(null);

let open: (path: string) => unknown = () => {};
export const onPrepare = (listener: typeof open) => {
  open = listener;
};

/** path 含查询串。 */
export const prepare = (path: string) => void open(path);

/** 只是经过的不读。 */
const DWELL = 60;
let timer = 0;
/** 指针停在链接上，或用键盘选到某一行时用。同时只等最后一个，path 为空时取消。 */
export function prepareSoon(path: string | null) {
  clearTimeout(timer);
  if (path) timer = window.setTimeout(prepare, DWELL, path);
}
