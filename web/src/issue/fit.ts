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

/** 列表宽度或内容变化时重新安排，名称晚于任务读到的也算。shown 变为真时开始。 */
export function useFit(list: RefObject<HTMLElement | null>, shown = true) {
  useLayoutEffect(() => {
    const box = shown ? list.current : null;
    if (!box) return;
    const run = () => fit([...box.querySelectorAll<HTMLElement>(".row")]);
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
      resized.disconnect();
      changed.disconnect();
    };
  }, [list, shown]);
}
