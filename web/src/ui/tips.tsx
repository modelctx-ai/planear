import { useEffect, useRef } from "react";

const WAIT = 500;
/** 刚看过一个提示，移到旁边的立即显示。 */
const WARM = 300;
const GAP = 6;

/** 悬停时显示元素的 title，代替浏览器自己又慢又不能改样式的提示。 */
export function Tips() {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let owner: { element: Element; text: string; named: boolean } | null = null;
    let timer = 0;
    let closed = 0;
    const show = () => {
      const tip = box.current;
      if (!owner?.element.isConnected || !tip) return;
      tip.textContent = owner.text;
      // 重新放到最上层，盖住后来打开的对话框。
      if (tip.matches(":popover-open")) tip.hidePopover();
      tip.showPopover();
      const at = owner.element.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = tip;
      const left = at.left + at.width / 2 - width / 2;
      const below = at.bottom + GAP + height < innerHeight;
      tip.style.left = `${Math.max(GAP, Math.min(innerWidth - width - GAP, left))}px`;
      tip.style.top = `${below ? at.bottom + GAP : at.top - GAP - height}px`;
    };
    const leave = () => {
      clearTimeout(timer);
      if (!owner) return;
      const { element, text, named } = owner;
      owner = null;
      if (!element.hasAttribute("title")) element.setAttribute("title", text);
      if (named) element.removeAttribute("aria-label");
      if (!box.current?.matches(":popover-open")) return;
      box.current.hidePopover();
      closed = Date.now();
    };
    const over = (event: PointerEvent) => {
      if (event.pointerType === "touch" || !(event.target instanceof Element)) return;
      if (owner?.element.contains(event.target)) return;
      leave();
      const element = event.target.closest("[title]");
      const text = element?.getAttribute("title");
      if (!element || !text) return;
      // 暂时取下 title，浏览器才不会再显示一次；只靠它命名的补上名称。
      const named = !element.hasAttribute("aria-label") && !element.textContent;
      if (named) element.setAttribute("aria-label", text);
      element.removeAttribute("title");
      owner = { element, text, named };
      timer = window.setTimeout(show, Date.now() - closed < WARM ? 0 : WAIT);
    };
    const out = (event: PointerEvent) => {
      if (event.relatedTarget === null) leave();
    };
    document.addEventListener("pointerover", over);
    document.addEventListener("pointerout", out);
    for (const type of ["pointerdown", "keydown", "scroll"])
      document.addEventListener(type, leave, { capture: true, passive: true });
    return () => {
      leave();
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerout", out);
      for (const type of ["pointerdown", "keydown", "scroll"])
        document.removeEventListener(type, leave, { capture: true });
    };
  }, []);
  return <div ref={box} popover="manual" className="tip" aria-hidden />;
}
