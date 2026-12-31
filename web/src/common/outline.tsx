import { type RefObject, useEffect, useState } from "react";
import { tr } from "../lib/i18n.ts";

const LEAST = 3;

/** 正文的目录，标出正在看的一节。标题不足三个时没有。 */
export function Outline({ of, text }: { of: RefObject<HTMLElement | null>; text: string }) {
  const [headings, setHeadings] = useState<HTMLElement[]>([]);
  const [current, setCurrent] = useState(0);
  useEffect(() => {
    const box = of.current;
    if (!box) return;
    // 正文按需加载，写完或改过后标题才在页面上。
    const collect = () => {
      const found = [...box.querySelectorAll<HTMLElement>(".markdown :is(h1, h2, h3)")];
      setHeadings((old) =>
        found.length === old.length && found.every((h, at) => h === old[at]) ? old : found,
      );
    };
    collect();
    const watch = new MutationObserver(collect);
    watch.observe(box, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [of]);
  useEffect(() => {
    const pane = of.current?.closest("main, .split-detail");
    if (!pane) return;
    const mark = () => {
      const top = pane.getBoundingClientRect().top + 120;
      const passed = headings.filter((h) => h.getBoundingClientRect().top <= top).length;
      setCurrent(Math.max(0, passed - 1));
    };
    mark();
    pane.addEventListener("scroll", mark, { passive: true });
    return () => pane.removeEventListener("scroll", mark);
  }, [headings, of]);
  if (headings.length < LEAST || !text) return null;
  const top = Math.min(...headings.map(({ tagName }) => Number(tagName[1])));
  return (
    <nav className="outline" aria-label={tr("目录", "Outline")}>
      {headings.map((heading, index) => (
        <button
          key={`${index} ${heading.textContent}`}
          type="button"
          className="bare truncate"
          aria-current={index === current ? "true" : undefined}
          style={{ paddingLeft: 12 + (Number(heading.tagName[1]) - top) * 12 }}
          onClick={() => heading.scrollIntoView({ behavior: "smooth", block: "start" })}
        >
          {heading.textContent}
        </button>
      ))}
    </nav>
  );
}
