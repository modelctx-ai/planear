import { useEffect, useRef } from "react";
import { hasOverlay } from "./overlay.tsx";

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

// 按下 G、M 或 O 后一秒内，下一个键按“g 键”查找。
const PREFIXES = ["g", "m", "o"];
let pending: { prefix: string; until: number } | null = null;
let chord: string | null = null;
let chordEvent: KeyboardEvent | null = null;

const isMac = /Mac|iP(hone|ad)/.test(navigator.platform);
/** 快捷键提示中的 ⌘ 与 ⌥，在 Windows 和 Linux 上为 Ctrl 与 Alt。 */
export const MOD = isMac ? "⌘" : "Ctrl ";
export const ALT = isMac ? "⌥" : "Alt ";

const CODES: Record<string, string> = { Comma: ",", Period: "." };
/** 按键的名称，如 x、?、shift+d、alt+ArrowUp、mod+shift+m。mod 为 ⌘ 或 Ctrl。 */
function nameOf(event: KeyboardEvent): string {
  const mod = event.metaKey || event.ctrlKey;
  const single = event.key.length === 1;
  let key = single ? event.key.toLowerCase() : event.key;
  // 与 ⌥ 或 ⌘⇧ 同按时，key 可能是别的字符，改按键位判断。
  if (event.altKey || (mod && event.shiftKey)) {
    key = /^Key([A-Z])$/.exec(event.code)?.[1]?.toLowerCase() ?? CODES[event.code] ?? key;
  }
  if (key === " ") key = "Space";
  const shift = event.shiftKey && (mod || event.altKey || !single || /^[a-z]$/.test(key));
  return `${mod ? "mod+" : ""}${event.altKey ? "alt+" : ""}${shift ? "shift+" : ""}${key}`;
}

/** 快捷键，名称见 nameOf，或“g h”这样的两键组合。输入文字或有浮层时不响应。 */
export function useKeys(keys: Record<string, (event: KeyboardEvent) => void>) {
  const latest = useRef(keys);
  latest.current = keys;
  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (isTyping(event.target) || hasOverlay()) return;
      const key = nameOf(event);
      // 同一按键会经过多个监听，组合状态只在第一次处理时变化。
      if (chordEvent !== event) {
        chordEvent = event;
        chord = pending && Date.now() < pending.until ? pending.prefix : null;
        pending =
          !chord && PREFIXES.includes(key) ? { prefix: key, until: Date.now() + 1000 } : null;
      }
      const run = latest.current[chord ? `${chord} ${key}` : key];
      if (!run) return;
      // 聚焦在按钮或链接上时，回车和空格应触发它自身。
      const focused = event.target instanceof Element && event.target.closest("a, button");
      if ((key === "Enter" || key === "Space") && focused) return;
      event.preventDefault();
      run(event);
    };
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);
}
