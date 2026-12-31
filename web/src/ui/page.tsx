import { type ReactNode, useLayoutEffect, useRef } from "react";
import { Link, useLocation } from "wouter";
import { tr } from "../lib/i18n.ts";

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
}: {
  label: string;
  items: { href: string; name: string; exact?: boolean }[];
}) {
  const [location] = useLocation();
  const box = useRef<HTMLElement>(null);
  // 窄屏放不下时横向滚动，当前页签须看得见。
  useLayoutEffect(() => {
    const tab = box.current?.querySelector<HTMLElement>(`[href="${location}"]`);
    if (box.current && tab) box.current.scrollLeft = tab.offsetLeft - box.current.offsetLeft - 48;
  }, [location]);
  return (
    <nav ref={box} className="tabs" aria-label={label}>
      {items.map(({ href, name, exact }) => {
        const current = location === href || (!exact && location.startsWith(`${href}/`));
        return (
          <Link key={href} href={href} aria-current={current ? "page" : undefined}>
            {name}
          </Link>
        );
      })}
    </nav>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>;
export const Failed = ({ error }: { error: Error | null }) =>
  error ? <p className="empty error">{error.message}</p> : null;

export const Page = ({
  title,
  parent,
  actions,
  children,
}: {
  title: string;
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
    {children}
  </nav>
);
