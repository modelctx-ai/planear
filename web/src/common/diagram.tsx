import mermaid from "mermaid";
import { type ReactNode, useEffect, useId, useState } from "react";
import { tr } from "../lib/i18n.ts";
import { colorsOf, useDark } from "../lib/theme.ts";

function colors() {
  const names = ["page", "raised", "code", "line", "muted", "text"] as const;
  const { page, raised, code, line, muted, text } = colorsOf(names);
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
  const dark = useDark();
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
