import { type ComponentType, lazy } from "react";
import { tr } from "../lib/i18n.ts";
import { Empty } from "./page.tsx";

/** 下载不了的多半是网站更新过，这个页面要的旧文件已经不在，重新打开就好。 */
const Missing = () => (
  <Empty action={{ name: tr("刷新页面", "Reload"), run: () => location.reload() }}>
    {tr("这部分没有下载下来", "This part could not be downloaded")}
  </Empty>
);

const PATIENCE = 30_000;
const late = () =>
  new Promise<never>((_, reject) => setTimeout(reject, PATIENCE, new Error("timeout")));

/** 较大的组件，用到才下载。下载失败或太久没有下载完，只影响它自己。 */
export const later = <P extends object>(load: () => Promise<{ default: ComponentType<P> }>) =>
  lazy(() =>
    Promise.race([load(), late()]).catch(() => ({ default: Missing as ComponentType<P> })),
  );
