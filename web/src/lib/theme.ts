import { useSyncExternalStore } from "react";
import { tr } from "./i18n.ts";
export const THEMES = {
  system: tr("跟随系统", "System"),
  light: tr("浅色", "Light"),
  dark: tr("深色", "Dark"),
} as const;
export type Theme = keyof typeof THEMES;

export const currentTheme = (): Theme => {
  const saved = localStorage.getItem("theme");
  return saved && saved in THEMES ? (saved as Theme) : "system";
};
const listeners = new Set<() => void>();
export function applyTheme(theme: Theme = currentTheme()) {
  localStorage.setItem("theme", theme);
  document.documentElement.dataset.theme = theme;
  for (const listener of listeners) listener();
}

const system = matchMedia("(prefers-color-scheme: dark)");
const isDark = () => {
  const theme = currentTheme();
  return theme === "system" ? system.matches : theme === "dark";
};
const watch = (changed: () => void) => {
  system.addEventListener("change", changed);
  listeners.add(changed);
  return () => {
    system.removeEventListener("change", changed);
    listeners.delete(changed);
  };
};
/** 不用样式表画的图，主题变化时要重画。 */
export const useDark = () => useSyncExternalStore(watch, isDark);

/** 样式变量在当前主题下的颜色。 */
export function colorsOf<N extends string>(names: readonly N[]): Record<N, string> {
  const probe = document.body.appendChild(document.createElement("i"));
  const colors = names.map((name) => {
    probe.style.color = `var(--${name})`;
    return [name, getComputedStyle(probe).color];
  });
  probe.remove();
  return Object.fromEntries(colors);
}
