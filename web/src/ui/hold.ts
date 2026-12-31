/** 手指操作为主的设备，没有悬停和右键。 */
export const isTouch = () => matchMedia("(pointer: coarse)").matches;

/** 比系统自己的长按略早，两者只算一次。 */
const HOLD = 450;
const SLOP = 10;

/** 触屏长按等同右键。iOS 不发出 contextmenu，在这里补上；没有菜单的地方仍由系统处理。 */
export function listenForHolds(): () => void {
  let timer = 0;
  let from = { x: 0, y: 0 };
  /** 这次按下已经打开了菜单，松开时的点击不再算数。 */
  let opened = false;
  const cancel = () => clearTimeout(timer);
  const down = (event: PointerEvent) => {
    cancel();
    opened = false;
    const { target, clientX, clientY } = event;
    if (event.pointerType !== "touch" || !event.isPrimary || !target) return;
    from = { x: clientX, y: clientY };
    timer = window.setTimeout(() => {
      const init = { bubbles: true, cancelable: true, clientX, clientY };
      opened = !target.dispatchEvent(new MouseEvent("contextmenu", init));
    }, HOLD);
  };
  const move = ({ clientX: x, clientY: y }: PointerEvent) => {
    if (Math.hypot(x - from.x, y - from.y) > SLOP) cancel();
  };
  const swallow = (event: Event) => {
    if (!opened || !event.isTrusted) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const menu = (event: Event) => {
    if (event.isTrusted) cancel();
    swallow(event);
  };
  const listeners = [
    ["pointerdown", down],
    ["pointermove", move],
    ["pointerup", cancel],
    ["pointercancel", cancel],
    ["contextmenu", menu],
    ["click", swallow],
  ] as [string, EventListener][];
  for (const [type, listener] of listeners) addEventListener(type, listener, true);
  return () => {
    cancel();
    for (const [type, listener] of listeners) removeEventListener(type, listener, true);
  };
}
