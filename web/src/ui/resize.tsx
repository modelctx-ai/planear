import { type PointerEvent, useState } from "react";
import { tr } from "../lib/i18n.ts";
import { useStored } from "../lib/stored.ts";

const STEP = 16;

/** 拖右边缘调整宽度，双击恢复。宽度记在本浏览器。 */
export function useResize(
  name: string,
  { from, to, usual }: Record<"from" | "to" | "usual", number>,
) {
  const [stored, store] = useStored<number>(name);
  const [moving, setMoving] = useState<number | null>(null);
  const within = (width: number) => Math.round(Math.min(to, Math.max(from, width)));
  const width = moving ?? stored ?? usual;
  const drag = (event: PointerEvent<HTMLElement>) => {
    const { currentTarget: handle, clientX: start } = event;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    let last = width;
    const move = ({ clientX }: globalThis.PointerEvent) => {
      last = within(width + clientX - start);
      setMoving(last);
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      setMoving(null);
      if (last !== width) store(last);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", end, { once: true });
  };
  const resizer = (
    // biome-ignore lint/a11y/useSemanticElements: 可拖动的分隔条没有对应的元素
    <div
      className="resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label={tr("调整宽度", "Resize")}
      aria-valuenow={width}
      aria-valuemin={from}
      aria-valuemax={to}
      tabIndex={0}
      onPointerDown={drag}
      onDoubleClick={() => store(null)}
      onKeyDown={(event) => {
        const by = { ArrowLeft: -STEP, ArrowRight: STEP }[event.key];
        if (!by) return;
        event.preventDefault();
        event.stopPropagation();
        store(within(width + by));
      }}
    />
  );
  return { width, resizer };
}
