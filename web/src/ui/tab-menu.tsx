import { SquarePlus } from "lucide-react";
import type { MouseEvent } from "react";
import { tr } from "../lib/i18n.ts";
import { hasTabs, openTab } from "../lib/tabs.ts";
import { type MenuItem, openMenu, pointOf } from "./overlay.tsx";

/** 右键菜单中的「在新标签页打开」。手机上没有标签栏，不列出。 */
export const openInTab = (href: string, section?: number): MenuItem[] =>
  hasTabs()
    ? [
        {
          key: "open-tab",
          label: tr("在新标签页打开", "Open in new tab"),
          icon: <SquarePlus />,
          ...(section !== undefined && { section }),
          run: () => openTab(href, true),
        },
      ]
    : [];

/** 导航链接的右键菜单。按住 ⇧ 仍可用浏览器自己的。 */
export const linkMenu = (name: string, href: string, more: MenuItem[] = []) => ({
  onContextMenu: (event: MouseEvent) => {
    const items = [...openInTab(href), ...more];
    if (event.shiftKey || !items.length) return;
    event.preventDefault();
    openMenu({ anchor: pointOf(event), placeholder: name, plain: true, items });
  },
});
