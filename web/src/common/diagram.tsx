import mermaid from "mermaid";
import { type ReactNode, useEffect, useId, useState, useSyncExternalStore } from "react";
import { tr } from "../lib/i18n.ts";
import { currentTheme } from "../lib/theme.ts";

const system = matchMedia("(prefers-color-scheme: dark)");
const isDark = () => {
  const theme = currentTheme();
  return theme === "system" ? system.matches : theme === "dark";
};
const watch = (changed: () => void) => {
  system.addEventListener("change", changed);
  return () => system.removeEventListener("change", changed);
};

/** 取样式变量在当前主题下的颜色。 */
function colors() {
  const probe = document.body.appendChild(document.createElement("i"));
  const color = (name: string) => {
    probe.style.color = `var(--${name})`;
    return getComputedStyle(probe).color;
  };
  const [page, raised, code, line, muted, text] = [
    "page",
    "raised",
    "code",
    "line",
    "muted",
    "text",
  ].map(color);
  probe.remove();
  return {
    background: page,
    primaryColor: code,
    primaryBorderColor: muted,
    primaryTextColor: text,
    secondaryColor: raised,
    tertiaryColor: page,
    tertiaryBorderColor: line,
    lineColor: muted,
    textColor: text,
    edgeLabelBackground: page,
  };
}

/** Mermaid 图。画成图片显示，图中内容不能执行脚本。语法有误时显示原文。 */
export default function Diagram({ source, fallback }: { source: string; fallback: ReactNode }) {
  const id = useId();
  const dark = useSyncExternalStore(watch, isDark);
  const [image, setImage] = useState<{ src: string; width: number; height: number } | null>(null);
  useEffect(() => {
    let current = true;
    mermaid.initialize({
      startOnLoad: false,
      theme: "base",
      themeVariables: { ...colors(), darkMode: dark },
      fontFamily: "Inter, system-ui, sans-serif",
      output: { cssVariables: false },
    });
    mermaid.render(`diagram-${id.replaceAll(/\W/g, "")}`, source).then(
      ({ svg, width, height }) =>
        current &&
        setImage({ src: `data:image/svg+xml,${encodeURIComponent(svg)}`, width, height }),
      () => current && setImage(null),
    );
    return () => {
      current = false;
    };
  }, [id, source, dark]);
  if (!image) return fallback;
  return (
    <div className="diagram">
      <img {...image} alt={tr("图表", "Diagram")} />
    </div>
  );
}
