import { PanelLeft, Plus, X } from "lucide-react";
import {
  Activity,
  type DragEvent,
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Router, useLocation } from "wouter";
import type { Issue } from "../../../src/contract/index.ts";
import { useOffline } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { innerPath } from "../lib/links.ts";
import { issuePath } from "../lib/paths.ts";
import { prepare } from "../lib/prepare.ts";
import { useScrollMemory } from "../lib/returning.ts";
import {
  closeOtherTabs,
  closeTab,
  closeTabsAfter,
  hasTabs,
  moveTab,
  openTab,
  showTab,
  stepTab,
  type Tab,
  TabId,
  tabLocation,
  useTabs,
} from "../lib/tabs.ts";
import { IconButton } from "../ui/controls.tsx";
import { keyText } from "../ui/keys.ts";
import { type MenuItem, openMenu, pointOf } from "../ui/overlay.tsx";
import { usePhone } from "../ui/screen.ts";
import { Routes } from "./routes.tsx";
import { useTabIssues, useTabName } from "./tab-name.tsx";

/** 主区：标签栏，和各标签页的页面。规则见 docs/ui/tabs.md。 */
export function Tabs({ toggleSidebar }: { toggleSidebar: () => void }) {
  const { tabs, active } = useTabs();
  const phone = usePhone();
  // 看过的才有页面。刷新后其余的等切换过去再读取。
  const opened = useRef(new Set<string>());
  opened.current.add(active);
  const pages = tabs
    .filter(({ id }) => opened.current.has(id))
    // 与标签的次序无关，拖动标签时页面不在文档里移动。
    .toSorted((a, b) => Number(a.id) - Number(b.id));
  return (
    <div className="panes">
      {!phone && <Strip tabs={tabs} active={active} />}
      {pages.map(({ id }) => (
        <Activity key={id} mode={id === active ? "visible" : "hidden"}>
          <Pane id={id} toggleSidebar={toggleSidebar} />
        </Activity>
      ))}
    </div>
  );
}

/** 看不见时保留内容、选择和滚动位置，快捷键与刷新都停下。 */
const Pane = memo(({ id, toggleSidebar }: { id: string; toggleSidebar: () => void }) => {
  const [hook] = useState(() => tabLocation(id));
  return (
    <TabId value={id}>
      <Router hook={hook}>
        <Main toggleSidebar={toggleSidebar} />
      </Router>
    </TabId>
  );
});

function Main({ toggleSidebar }: { toggleSidebar: () => void }) {
  const [location] = useLocation();
  const pane = useRef<HTMLElement>(null);
  useScrollMemory(pane, location);
  return (
    <main ref={pane}>
      <Offline />
      <div className="nav-toggle">
        <IconButton label={tr("展开侧栏 [", "Expand sidebar [")} onClick={toggleSidebar}>
          <PanelLeft />
        </IconButton>
      </div>
      <Routes />
    </main>
  );
}

/** 断线时提示，恢复后自动消失。 */
const Offline = () =>
  useOffline() && (
    <p className="offline" role="status">
      {tr("连接已断开，正在重试", "Connection lost. Retrying")}
    </p>
  );

function Strip({ tabs, active }: { tabs: readonly Tab[]; active: string }) {
  const { issueOf, apart } = useTabIssues(tabs);
  const [dragged, setDragged] = useState<string | null>(null);
  /** 放到第几个之前，等于个数时为最后。 */
  const [spot, setSpot] = useState<number | null>(null);
  const over = (event: DragEvent, index: number) => {
    if (!dragged) return;
    event.preventDefault();
    const { left, width } = event.currentTarget.getBoundingClientRect();
    setSpot(event.clientX > left + width / 2 ? index + 1 : index);
  };
  const end = () => {
    setDragged(null);
    setSpot(null);
  };
  const drop = () => {
    if (dragged && spot !== null) moveTab(dragged, spot);
    end();
  };
  const box = useRef<HTMLDivElement>(null);
  // 放不下时横向滚动，当前的须看得见。
  useLayoutEffect(() => {
    box.current?.querySelector("[aria-current]")?.scrollIntoView({ inline: "nearest" });
  }, [active, tabs.length]);
  return (
    <nav className="tab-strip" aria-label={tr("标签页", "Tabs")}>
      <div ref={box} className="tab-list">
        {tabs.map((tab, index) => (
          // biome-ignore lint/a11y/noStaticElementInteractions: 只承接拖放，里面的按钮可用键盘
          <div
            key={tab.id}
            className={["tab", spot === index && "before", spot === index + 1 && "after"]
              .filter(Boolean)
              .join(" ")}
            draggable
            onDragStart={() => setDragged(tab.id)}
            onDragEnd={end}
            onDragOver={(event) => over(event, index)}
            onDrop={drop}
            onAuxClick={(event) => {
              if (event.button !== 1) return;
              event.preventDefault();
              closeTab(tab.id);
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              openMenu({
                anchor: pointOf(event),
                placeholder: tr("标签页", "Tab"),
                plain: true,
                items: menuOf(tab, index, tabs.length),
              });
            }}
          >
            <TabButton
              tab={tab}
              issue={issueOf(tab.path)}
              apart={apart}
              current={tab.id === active}
              alone={tabs.length === 1}
            />
          </div>
        ))}
      </div>
      <IconButton
        label={`${tr("新建标签页", "New tab")} ${keyText("alt+n")}`}
        onClick={() => openTab()}
      >
        <Plus />
      </IconButton>
    </nav>
  );
}

function TabButton({
  tab,
  issue,
  apart,
  current,
  alone,
}: {
  tab: Tab;
  issue: Issue | undefined;
  apart: boolean;
  current: boolean;
  alone: boolean;
}) {
  const { name, icon } = useTabName(tab.path, issue, apart);
  return (
    <>
      <button
        type="button"
        className="tab-name"
        aria-current={current ? "page" : undefined}
        title={name}
        onClick={() => showTab(tab.id)}
      >
        {icon}
        <span className="truncate">{name}</span>
      </button>
      {!alone && (
        <button
          type="button"
          className="icon tab-close"
          aria-label={tr(`关闭 ${name}`, `Close ${name}`)}
          title={`${tr("关闭", "Close")}${current ? ` ${keyText("alt+w")}` : ""}`}
          onClick={() => closeTab(tab.id)}
        >
          <X />
        </button>
      )}
    </>
  );
}

const menuOf = ({ id, path }: Tab, index: number, count: number): MenuItem[] => [
  ...(count > 1
    ? [{ key: "close", label: tr("关闭", "Close"), section: 0, run: () => closeTab(id) }]
    : []),
  ...(count > 1
    ? [
        {
          key: "others",
          label: tr("关闭其他标签页", "Close other tabs"),
          section: 0,
          run: () => closeOtherTabs(id),
        },
      ]
    : []),
  ...(index < count - 1
    ? [
        {
          key: "after",
          label: tr("关闭右侧标签页", "Close tabs to the right"),
          section: 0,
          run: () => closeTabsAfter(id),
        },
      ]
    : []),
  {
    key: "browser",
    label: tr("在浏览器的新标签页打开", "Open in a browser tab"),
    section: 1,
    run: () => void window.open(path, "_blank", "noopener"),
  },
];

export const TAB_KEYS = {
  "alt+n": () => (hasTabs() ? openTab() : false),
  "alt+w": () => closeTab(),
  "alt+[": () => stepTab(-1),
  "alt+]": () => stepTab(1),
};

/** ⌘ 点击和中键在后台打开站内标签页。连同 ⇧ 一起按的仍交给浏览器。 */
export function useTabClicks() {
  useEffect(() => {
    const press = (event: MouseEvent) => {
      const { target, button } = event;
      const wanted = button === 1 || (button === 0 && (event.metaKey || event.ctrlKey));
      if (!wanted || event.shiftKey || !hasTabs() || !(target instanceof Element)) return;
      const link = target.closest("a");
      const row = !target.closest("a, button, input") && button === 0 && issueOfRow(target);
      const href = link ? link.getAttribute("href") : row;
      const path = href && !href.startsWith("#") ? innerPath(href) : null;
      if (!path) return;
      event.preventDefault();
      event.stopPropagation();
      // 焦点不留在链接上，回车和空格仍作用于列表的当前行。
      link?.blur();
      prepare(path);
      openTab(path, true);
    };
    document.addEventListener("click", press, true);
    document.addEventListener("auxclick", press, true);
    return () => {
      document.removeEventListener("click", press, true);
      document.removeEventListener("auxclick", press, true);
    };
  }, []);
}
/** 任务行和卡片整块可点。 */
const issueOfRow = (target: Element) => {
  const identifier = target.closest<HTMLElement>("[data-issue]")?.dataset.issue;
  return identifier ? issuePath({ identifier }) : null;
};
