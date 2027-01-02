import { useState } from "react";
import { LANGUAGES, language, setLanguage, tr } from "../../lib/i18n.ts";
import { LINK_TARGETS, type LinkTarget, linkTarget, setLinkTarget } from "../../lib/links.ts";
import { applyTheme, currentTheme, THEMES, type Theme } from "../../lib/theme.ts";
import { Choice } from "../../ui/controls.tsx";

/** 只影响自己这个浏览器的设置。 */
export function Preferences() {
  const [theme, setTheme] = useState(currentTheme);
  const [target, setTarget] = useState(linkTarget);
  return (
    <div className="card">
      <Choice
        label={tr("主题", "Theme")}
        value={theme}
        options={Object.entries(THEMES)}
        onChange={(next) => {
          applyTheme(next as Theme);
          setTheme(next as Theme);
        }}
      />
      <Choice
        label={tr("语言", "Language")}
        value={language}
        options={Object.entries(LANGUAGES)}
        onChange={(next) => setLanguage(next as typeof language)}
      />
      <Choice
        label={tr("正文中的站内链接", "Links to Signal in text")}
        value={target}
        options={Object.entries(LINK_TARGETS)}
        onChange={(next) => {
          setLinkTarget(next as LinkTarget);
          setTarget(next as LinkTarget);
        }}
      />
    </div>
  );
}
