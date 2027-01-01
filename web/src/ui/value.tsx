import type { ReactNode } from "react";
import { tr } from "../lib/i18n.ts";
import { type Menu, showMenu } from "./overlay.tsx";

/** 一个属性：图标和值，点开选择。没有值时以灰字写属性名。 */
export function Value({
  id,
  name,
  value,
  icon,
  menu,
  children,
}: {
  /** 对应的操作，快捷键打开的菜单贴着它。 */
  id?: string;
  name: string;
  value: string | null | undefined;
  icon?: ReactNode;
  menu: () => Menu | Promise<Menu>;
  /** 代替文字显示的内容。 */
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      data-value={id}
      aria-label={value ? tr(`${name}：${value}`, `${name}: ${value}`) : name}
      onClick={(event) => void showMenu(menu(), event.currentTarget)}
    >
      {children || (
        <>
          {icon}
          {value ? <span>{value}</span> : <span className="muted">{name}</span>}
        </>
      )}
    </button>
  );
}
