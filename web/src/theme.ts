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
export function applyTheme(theme: Theme = currentTheme()) {
  localStorage.setItem("theme", theme);
  document.documentElement.dataset.theme = theme;
}
