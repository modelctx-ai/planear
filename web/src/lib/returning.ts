import { type RefObject, useLayoutEffect } from "react";
import { navigate } from "wouter/use-browser-location";

/** 后退或前进到看过的页面时，回到离开时的位置和当前行。只在本次打开期间有效。 */
interface Left {
  top?: number;
  active?: string | null;
}
const places = new Map<string, Left>();
const here = () => location.pathname + location.search;

let returning = false;
/** 在这里打开过别的页面，后退仍在本站。 */
let moved = false;
addEventListener("popstate", () => {
  returning = true;
});
addEventListener("pushState", () => {
  returning = false;
  moved = true;
});
/** 直接打开的链接没有可退的，改去上一级。 */
export const goBack = (parent: string) => (moved ? history.back() : navigate(parent));

const leave = (left: Left) => places.set(here(), { ...places.get(here()), ...left });

export const keepActive = (active: string | null) => void leave({ active });
/** 离开时的当前行，不是后退来的没有。 */
export const lastActive = () => (returning ? (places.get(here())?.active ?? null) : null);

/** 内容要读取后才够高，在这段时间里反复尝试。 */
const PATIENCE = 2000;

/** path 变化时重新执行。 */
export function useScrollMemory(pane: RefObject<HTMLElement | null>, path: string) {
  useLayoutEffect(() => {
    const box = pane.current;
    if (!box) return;
    const top = (returning && places.get(here())?.top) || 0;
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
      if (!frame) leave({ top: box.scrollTop });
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
