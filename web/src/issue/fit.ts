import { type RefObject, useLayoutEffect } from "react";

/** 标题显示不全时，至少留出的宽度。 */
const TITLE = 200;
/** 依次收起：标签合成一个，再隐藏周期、里程碑、项目。样式按 data-fold 决定。 */
const STEPS = 4;

/** 行内放不下时收起次要的属性。每一步先量完全部行再改，避免逐行重排。 */
function fit(rows: HTMLElement[]) {
  let tight = rows;
  for (const row of rows) delete row.dataset.fold;
  for (let step = 1; step <= STEPS && tight.length; step++) {
    tight = tight.filter((row) => {
      const title = row.querySelector<HTMLElement>(".row-title");
      const labels = row.querySelector<HTMLElement>(".row-labels");
      return (
        (title && title.scrollWidth > title.clientWidth && title.clientWidth < TITLE) ||
        (labels && labels.scrollWidth > labels.clientWidth + 1)
      );
    });
    for (const row of tight) row.dataset.fold = String(step);
  }
}

/** 离屏幕多近就提前量好。 */
const NEAR = 400;
const isNear = (row: HTMLElement) => {
  const { top, bottom } = row.getBoundingClientRect();
  return bottom > -NEAR && top < innerHeight + NEAR;
};

/**
 * 列表宽度或内容变化时重新安排，名称晚于任务读到的也算。shown 变为真时开始。
 * 量一行就要排版一行，所以屏幕外的等滚动到附近再量，几百条的列表也能很快打开。
 */
export function useFit(list: RefObject<HTMLElement | null>, shown = true) {
  useLayoutEffect(() => {
    const box = shown ? list.current : null;
    if (!box) return;
    const margin = `${NEAR}px`;
    const entered = new IntersectionObserver(
      (entries) => fit(entries.flatMap((e) => (e.isIntersecting ? [e.target as HTMLElement] : []))),
      // 列表在主区里滚动，要用 scrollMargin。不支持的浏览器到了屏幕内才量。
      { rootMargin: margin, scrollMargin: margin } as IntersectionObserverInit,
    );
    let watched = new Set<HTMLElement>();
    const run = () => {
      const rows = new Set(box.querySelectorAll<HTMLElement>(".row"));
      for (const row of watched) if (!rows.has(row)) entered.unobserve(row);
      for (const row of rows) if (!watched.has(row)) entered.observe(row);
      watched = rows;
      fit([...rows].filter(isNear));
    };
    let width = -1;
    const resized = new ResizeObserver(() => {
      if (box.clientWidth === width) return;
      width = box.clientWidth;
      run();
    });
    resized.observe(box);
    const changed = new MutationObserver(run);
    changed.observe(box, { childList: true, characterData: true, subtree: true });
    return () => {
      entered.disconnect();
      resized.disconnect();
      changed.disconnect();
    };
  }, [list, shown]);
}
