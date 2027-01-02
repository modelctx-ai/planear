import { type RefObject, useLayoutEffect, useRef } from "react";
import { navigate } from "wouter/use-browser-location";
import { goBackInTab } from "./tabs.ts";

/** 后退或前进到看过的页面时，回到离开时的位置和当前行。只在本次打开期间有效。 */
interface Left {
  top?: number;
  active?: string | null;
}
const places = new Map<string, Left>();
const here = () => location.pathname + location.search;

let returning = false;
addEventListener("popstate", () => {
  returning = true;
});
addEventListener("pushState", () => {
  returning = false;
});
/** 退回本标签页的上一页。直接打开的没有可退的，改去上一级。 */
export function goBack(parent: string) {
  if (goBackInTab()) returning = true;
  else navigate(parent);
}

const leave = (left: Left) => places.set(here(), { ...places.get(here()), ...left });

export const keepActive = (active: string | null) => void leave({ active });
/** 离开时的当前行，不是后退来的没有。 */
export const lastActive = () => (returning ? (places.get(here())?.active ?? null) : null);

/** 内容要读取后才够高，在这段时间里反复尝试。 */
const PATIENCE = 2000;

/** path 变化时重新执行。换到别的标签页再回来时，path 没有变，停在离开时的位置。 */
export function useScrollMemory(pane: RefObject<HTMLElement | null>, path: string) {
  const last = useRef<{ path: string; top: number }>(null);
  useLayoutEffect(() => {
    const box = pane.current;
    if (!box) return;
    const same = last.current?.path === path && last.current;
    const top = same ? same.top : (returning && places.get(here())?.top) || 0;
    last.current = { path, top };
    box.scrollTop = top;
    let frame = 0;
    const until = performance.now() + PATIENCE;
    const settle = () => {
      box.scrollTop = top;
      if (Math.abs(box.scrollTop - top) > 1 && performance.now() < until)
        frame = requestAnimationFrame(settle);
      else frame = 0;
    };
    if (top) settle();
    const stop = () => {
      cancelAnimationFrame(frame);
      frame = 0;
    };
    // 还没回到原位时的滚动不是离开时的位置。
    const save = () => {
      if (frame) return;
      last.current = { path, top: box.scrollTop };
      leave({ top: box.scrollTop });
    };
    box.addEventListener("scroll", save, { passive: true });
    for (const type of ["wheel", "pointerdown", "keydown"])
      addEventListener(type, stop, { passive: true });
    return () => {
      stop();
      box.removeEventListener("scroll", save);
      for (const type of ["wheel", "pointerdown", "keydown"]) removeEventListener(type, stop);
    };
  }, [path]);
}
