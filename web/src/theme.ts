export const THEMES = { system: "跟随系统", light: "浅色", dark: "深色" } as const;
export type Theme = keyof typeof THEMES;

export const currentTheme = (): Theme => {
  const saved = localStorage.getItem("theme");
  return saved && saved in THEMES ? (saved as Theme) : "system";
};
export function applyTheme(theme: Theme = currentTheme()) {
  localStorage.setItem("theme", theme);
  document.documentElement.dataset.theme = theme;
}
