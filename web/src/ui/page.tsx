import { ChevronDown, ChevronLeft } from "lucide-react";
import { type MouseEvent, type ReactNode, useLayoutEffect, useRef } from "react";
import { Link, useLocation } from "wouter";
import { navigate } from "wouter/use-browser-location";
import { readAgain, Unreachable } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { goBack } from "../lib/returning.ts";
import { type Anchor, openMenu, pointOf } from "./overlay.tsx";
import { usePhone } from "./screen.ts";

/** 第一行是标题与操作。有页签时，页签与筛选、显示占第二行。 */
export function PageHeader({
  title,
  actions,
  tabs,
  tools,
}: {
  title: ReactNode;
  actions?: ReactNode;
  tabs?: ReactNode;
  tools?: ReactNode;
}) {
  const toolbar = tools && <div className="toolbar">{tools}</div>;
  return (
    <header className="page-header">
      <div className="bar">
        {title}
        <span className="grow" />
        {actions}
        {!tabs && toolbar}
      </div>
      {tabs && (
        <div className="bar">
          {tabs}
          <span className="grow" />
          {toolbar}
        </div>
      )}
    </header>
  );
}

/** 当前页面在某个页签之下时标出它。exact 的页签只匹配自身。 */
export function Tabs({
  label,
  items,
  query = "",
}: {
  label: string;
  items: {
    href: string;
    name: string;
    exact?: boolean;
    /** 同属这一项的其他地址。 */
    also?: string[];
    count?: number | undefined;
    /** 右键菜单。 */
    menu?: (anchor: Anchor) => unknown;
  }[];
  /** 各页签共用的查询串，如 ?q=文字。 */
  query?: string;
}) {
  const [location] = useLocation();
  const box = useRef<HTMLElement>(null);
  const phone = usePhone();
  // 窄屏放不下时横向滚动，当前页签须看得见。
  useLayoutEffect(() => {
    const tab = box.current?.querySelector<HTMLElement>("[aria-current]");
    if (box.current && tab) box.current.scrollLeft = tab.offsetLeft - box.current.offsetLeft - 48;
  }, [location]);
  // 路由给出的地址已解码。
  const isCurrent = ({ href, exact, also }: (typeof items)[number]) => {
    const path = decodeURI(href);
    return (
      location === path ||
      also?.includes(location) === true ||
      (!exact && location.startsWith(`${path}/`))
    );
  };
  if (phone && items.length > 1)
    return (
      <nav className="tabs" aria-label={label}>
        <button
          type="button"
          onClick={(event) =>
            openMenu({
              anchor: event.currentTarget,
              placeholder: label,
              plain: true,
              items: items.map((item) => ({
                key: item.href,
                label: item.name,
                selected: isCurrent(item),
                ...(item.count !== undefined && { hint: String(item.count) }),
                run: () => navigate(item.href + query),
              })),
            })
          }
        >
          {(items.find(isCurrent) ?? items[0])?.name}
          <ChevronDown />
        </button>
      </nav>
    );
  return (
    <nav ref={box} className="tabs" aria-label={label}>
      {items.map((item) => {
        const { href, name, count, menu } = item;
        const current = isCurrent(item);
        return (
          <Link
            key={href}
            href={href + query}
            aria-current={current ? "page" : undefined}
            {...(menu && {
              onContextMenu: (event: MouseEvent) => {
                if (event.shiftKey) return;
                event.preventDefault();
                menu(pointOf(event));
              },
            })}
          >
            {name}
            {count !== undefined && <span className="count">{count}</span>}
          </Link>
        );
      })}
    </nav>
  );
}

/** 没有内容时：淡图标、一句话和接下来能做的事。 */
export const Empty = ({
  children,
  icon,
  action,
}: {
  children: ReactNode;
  icon?: ReactNode;
  action?: { name: string; hint?: string; run: () => unknown };
}) => (
  <div className="empty">
    {icon}
    <p>{children}</p>
    {action && (
      <button type="button" onClick={() => void action.run()}>
        {action.name} {action.hint && <kbd>{action.hint}</kbd>}
      </button>
    )}
  </div>
);
export const Failed = ({ error }: { error: Error | null }) =>
  error && (
    <div className="empty error">
      <p>{error.message}</p>
      {error instanceof Unreachable && (
        <button type="button" onClick={readAgain}>
          {tr("重试", "Try again")}
        </button>
      )}
    </div>
  );

/** 读取失败时显示原因，还没读到时按行高显示灰条。很快读到的不显示，见 .loading。 */
export function Loading({
  error,
  done = false,
  page = false,
}: {
  error: Error | null;
  done?: boolean;
  /** 占满整页，连同页头和正文。 */
  page?: boolean;
}) {
  if (error || done) return <Failed error={error} />;
  return (
    <div className={page ? "loading page" : "loading"} aria-hidden>
      {Array.from({ length: 8 }, (_, index) => (
        <span key={index} />
      ))}
    </div>
  );
}

export const Page = ({
  title,
  tag,
  parent,
  actions,
  children,
}: {
  title: string;
  /** 紧跟在标题后面的标签。 */
  tag?: ReactNode;
  /** 上一级页面。 */
  parent?: { href: string; name: string };
  actions?: ReactNode;
  children: ReactNode;
}) => (
  <>
    <PageHeader
      title={
        <Crumbs>
          {parent && <Link href={parent.href}>{parent.name}</Link>}
          <h1>{title}</h1>
          {tag}
        </Crumbs>
      }
      actions={actions}
    />
    <div className="settings">{children}</div>
  </>
);

/** 页头里通往上级的链接。 */
export const Crumbs = ({ children }: { children: ReactNode }) => (
  <nav className="crumbs" aria-label={tr("位置", "Breadcrumb")}>
    <button
      type="button"
      className="icon crumb-back"
      aria-label={tr("返回", "Back")}
      onClick={({ currentTarget }) =>
        goBack(currentTarget.parentElement?.querySelector("a")?.getAttribute("href") ?? "/")
      }
    >
      <ChevronLeft />
    </button>
    {children}
  </nav>
);
