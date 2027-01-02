import { useSyncExternalStore } from "react";

/** 手机宽度：底部导航，页签合成一个下拉。与 responsive.css 中的 560px 一致。 */
const phone = matchMedia("(max-width: 560px)");
const subscribe = (run: () => void) => {
  phone.addEventListener("change", run);
  return () => phone.removeEventListener("change", run);
};
export const usePhone = () => useSyncExternalStore(subscribe, () => phone.matches);

/** 侧栏改为盖在页面上滑出的宽度。与 responsive.css 中的 820px 一致。 */
export const isNarrow = () => matchMedia("(max-width: 820px)").matches;

/** 页面里显示着的那个元素。别的标签页的内容也在文档里，只是看不见。 */
export const findShown = (selector: string): Element | null =>
  [...document.querySelectorAll(selector)].find((element) => element.checkVisibility()) ?? null;
