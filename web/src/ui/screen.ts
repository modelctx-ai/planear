import { useSyncExternalStore } from "react";

/** 手机宽度：底部导航，页签合成一个下拉。与 responsive.css 中的 560px 一致。 */
const phone = matchMedia("(max-width: 560px)");
const subscribe = (run: () => void) => {
  phone.addEventListener("change", run);
  return () => phone.removeEventListener("change", run);
};
export const usePhone = () => useSyncExternalStore(subscribe, () => phone.matches);
