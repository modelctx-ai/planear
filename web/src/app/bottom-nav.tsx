import { CircleCheck, Inbox, List, MenuIcon, Plus, Search } from "lucide-react";
import { useLocation } from "wouter";
import { createIssue } from "../issue/create.tsx";
import { tr } from "../lib/i18n.ts";
import { issueAt } from "../lib/paths.ts";
import { RailLink, useWaiting } from "./sidebar.tsx";

/** 手机上代替图标栏。详情页把位置让给内容，输入文字时由样式隐藏。 */
export function BottomNav({ more }: { more: () => void }) {
  const [location] = useLocation();
  const { waiting, unread } = useWaiting();
  if (issueAt(location) || /^\/(document|graph|node)\//.test(location)) return null;
  return (
    <nav className="bottom-nav" aria-label={tr("主要入口", "Main")}>
      <RailLink href="/" name={tr("等我处理", "Needs attention")} count={waiting}>
        <CircleCheck />
      </RailLink>
      <RailLink href="/inbox" name={tr("收件箱", "Inbox")} count={unread}>
        <Inbox />
      </RailLink>
      <RailLink href="/issues" under="/issues" name={tr("所有任务", "All issues")}>
        <List />
      </RailLink>
      <RailLink href="/search" under="/search" name={tr("搜索", "Search")}>
        <Search />
      </RailLink>
      <button type="button" aria-label={tr("更多", "More")} onClick={more}>
        <MenuIcon />
      </button>
      <button
        type="button"
        className="primary"
        aria-label={tr("新建任务", "New issue")}
        onClick={() => void createIssue()}
      >
        <Plus />
      </button>
    </nav>
  );
}
