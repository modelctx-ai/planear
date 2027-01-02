import {
  Archive,
  BotMessageSquare,
  Box,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  CircleUser,
  FileText,
  Inbox,
  Languages,
  Layers,
  LayoutTemplate,
  List,
  LogOut,
  PanelLeft,
  PencilLine,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Settings,
  SlidersHorizontal,
  SquarePen,
  StarOff,
  SunMoon,
  Tag,
  UserPlus,
  Users,
  UsersRound,
  Waypoints,
} from "lucide-react";
import { type DragEvent, Fragment, type ReactNode, useState } from "react";
import { Link, useLocation } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { Favorite, Me, Team } from "../../../src/contract/index.ts";
import { FavoriteIcon, favoritePath, setFavorite } from "../common/favorites.tsx";
import { createIssue } from "../issue/create.tsx";
import { openTemplateMenu } from "../issue/template.tsx";
import { useHeld } from "../issue/working.tsx";
import { signOut, useRead, write } from "../lib/api.ts";
import { LANGUAGES, type Language, language, plural, setLanguage, tr } from "../lib/i18n.ts";
import { cycleName } from "../lib/names.ts";
import { cyclePath, isUnder } from "../lib/paths.ts";
import { useStored } from "../lib/stored.ts";
import { applyTheme, currentTheme, THEMES, type Theme } from "../lib/theme.ts";
import { createDocument } from "../pages/documents.tsx";
import { createProject } from "../project/create.tsx";
import { createTeam } from "../team/create.tsx";
import { invitePeople } from "../team/invite.tsx";
import { Avatar } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { CycleIcon, HealthIcon } from "../ui/icons.tsx";
import { keyText } from "../ui/keys.ts";
import { ObjectIcon } from "../ui/object-icon.tsx";
import { attempt, type MenuItem, openMenu } from "../ui/overlay.tsx";
import { linkMenu } from "../ui/tab-menu.tsx";
import { toggleShortcuts } from "./shortcuts.tsx";

function openThemeMenu() {
  openMenu({
    placeholder: tr("主题", "Theme"),
    items: (Object.keys(THEMES) as Theme[]).map((theme) => ({
      key: theme,
      label: THEMES[theme],
      selected: theme === currentTheme(),
      run: () => applyTheme(theme),
    })),
  });
}

function openLanguageMenu() {
  openMenu({
    placeholder: tr("语言", "Language"),
    items: (Object.keys(LANGUAGES) as Language[]).map((key) => ({
      key,
      label: LANGUAGES[key],
      selected: key === language,
      run: () => setLanguage(key),
    })),
  });
}

/** 工作空间头像的菜单。 */
export const administration = (me: Me | undefined): MenuItem[] => [
  ...(me?.admin
    ? [
        {
          key: "invite",
          icon: <UserPlus />,
          label: tr("邀请成员", "Invite people"),
          run: () => void invitePeople(),
        },
      ]
    : []),
  {
    key: "settings",
    icon: <Settings />,
    label: tr("设置", "Settings"),
    hint: "G S",
    run: () => navigate("/settings"),
  },
];
/** 我的头像的菜单。 */
export const account = (): MenuItem[] => [
  {
    key: "account",
    icon: <CircleUser />,
    label: tr("我的账号", "My account"),
    run: () => navigate("/settings/account"),
  },
  { key: "theme", icon: <SunMoon />, label: tr("主题", "Theme"), run: openThemeMenu },
  { key: "language", icon: <Languages />, label: tr("语言", "Language"), run: openLanguageMenu },
  { key: "logout", icon: <LogOut />, label: tr("退出登录", "Log out"), run: () => void signOut() },
];

/** 等我答复和验收的，与收件箱未读的条数。 */
export function useWaiting() {
  const { data: overview } = useRead("overview", {});
  const { data: inbox } = useRead("inbox.list", { unreadOnly: true, limit: 100 });
  return {
    waiting: overview && overview.awaitingAnswer.count + overview.pendingReview.count,
    unread: inbox?.topics.length,
  };
}

/** 最左侧的图标栏，在任何页面都在。 */
export function Rail() {
  const { data: me } = useRead("member.me", {});
  const { data: workspace } = useRead("workspace.get", {});
  const { waiting, unread } = useWaiting();
  return (
    <nav className="rail" aria-label={tr("主要入口", "Main")}>
      <button
        type="button"
        aria-label={workspace?.name}
        title={workspace?.name}
        onClick={(event) =>
          openMenu({
            anchor: event.currentTarget,
            placeholder: workspace?.name ?? "",
            plain: true,
            items: administration(me),
          })
        }
      >
        <span className="avatar workspace">{[...(workspace?.name ?? "")][0]?.toUpperCase()}</span>
      </button>
      <RailLink href="/" name={tr("等我处理", "Needs attention")} count={waiting}>
        <CircleCheck />
      </RailLink>
      <RailLink href="/inbox" name={tr("收件箱", "Inbox")} count={unread}>
        <Inbox />
      </RailLink>
      <RailLink href="/search" under="/search" name={tr("搜索", "Search")}>
        <Search />
      </RailLink>
      <span className="grow" />
      <button
        type="button"
        aria-label={tr("快捷键", "Keyboard shortcuts")}
        title={tr("快捷键 ?", "Keyboard shortcuts ?")}
        onClick={toggleShortcuts}
      >
        <CircleHelp />
      </button>
      {me && (
        <button
          type="button"
          aria-label={tr(`我的账户：${me.name}`, `Your account: ${me.name}`)}
          onClick={(event) =>
            openMenu({
              anchor: event.currentTarget,
              placeholder: `${me.name} @${me.handle}`,
              plain: true,
              items: account(),
            })
          }
        >
          <Avatar member={me} />
        </button>
      )}
    </nav>
  );
}

export function RailLink({
  href,
  under,
  name,
  count = 0,
  children,
}: {
  href: string;
  under?: string;
  name: string;
  count?: number | undefined;
  children: ReactNode;
}) {
  const [location] = useLocation();
  const current = location === href || (under !== undefined && isUnder(location, under));
  const label = count ? `${name} ${count}` : name;
  return (
    <Link
      href={href}
      aria-label={label}
      title={label}
      aria-current={current ? "page" : undefined}
      {...linkMenu(name, href)}
    >
      {children}
      {count > 0 && <span className="badge">{count > 99 ? "99+" : count}</span>}
    </Link>
  );
}

/** 新建按钮旁的其他新建方式。 */
const creations = (): MenuItem[] => [
  {
    key: "template",
    icon: <LayoutTemplate />,
    label: tr("从模板新建", "From template"),
    hint: keyText("alt+c"),
    run: () => void openTemplateMenu(),
  },
  {
    key: "project",
    icon: <Box />,
    label: tr("新建项目", "New project"),
    hint: "N P",
    run: () => createProject(),
  },
  {
    key: "document",
    icon: <FileText />,
    label: tr("新建文档", "New document"),
    hint: "N D",
    run: () => void createDocument(),
  },
];

export function Sidebar({ folded, fold }: { folded: boolean; fold: () => void }) {
  const { data: workspace } = useRead("workspace.get", {});
  const { data: projects } = useRead("project.list", {});
  const { data: favorites = [] } = useRead("favorite.list", {});
  const { data: teams } = useRead("team.list", {});
  const { data: mine } = useRead("team.list", { mine: true });
  const { data: drafts } = useRead("draft.list", {});
  const working = useHeld()?.length;
  const [location] = useLocation();
  const viewing = /^\/team\/([^/]+)/.exec(location)?.[1];
  const other = teams?.find(({ id, key }) => key === viewing && !mine?.some((t) => t.id === id));
  return (
    <nav className="sidebar" aria-label={tr("导航", "Navigation")}>
      <header>
        <span className="workspace-name truncate">{workspace?.name}</span>
        <IconButton
          label={
            folded ? tr("固定侧栏 [", "Pin sidebar [") : tr("收起侧栏 [", "Collapse sidebar [")
          }
          className="fold"
          onClick={fold}
        >
          <PanelLeft />
        </IconButton>
        <IconButton
          label={tr("新建其他", "Create something else")}
          className="more-new"
          onClick={(event) =>
            openMenu({
              anchor: event.currentTarget,
              placeholder: tr("新建", "Create"),
              plain: true,
              items: creations(),
            })
          }
        >
          <ChevronDown />
        </IconButton>
        <IconButton
          label={tr("新建任务 C", "New issue C")}
          className="round"
          onClick={() => void createIssue()}
        >
          <SquarePen />
        </IconButton>
      </header>
      <NavItem href="/my/assigned" under="/my" icon={<CircleUser />}>
        {tr("我的任务", "My issues")}
      </NavItem>
      {(drafts?.length || location === "/drafts") && (
        <NavItem href="/drafts" icon={<PencilLine />} count={drafts?.length}>
          {tr("草稿", "Drafts")}
        </NavItem>
      )}
      <Group id="workspace" name={tr("工作空间", "Workspace")}>
        <NavItem href="/projects" under="/projects" icon={<Box />}>
          {tr("项目", "Projects")}
        </NavItem>
        <NavItem href="/issues" under="/issues" icon={<List />}>
          {tr("所有任务", "All issues")}
        </NavItem>
        <NavItem href="/views" under="/views" icon={<Layers />}>
          {tr("视图", "Views")}
        </NavItem>
        <NavItem href="/documents" icon={<FileText />}>
          {tr("文档", "Documents")}
        </NavItem>
        <NavItem href="/graphs" icon={<Waypoints />}>
          {tr("图谱", "Graphs")}
        </NavItem>
        <NavItem
          href="/members"
          under="/member"
          also={["/members/agents", "/members/humans"]}
          icon={<Users />}
          end={
            working ? (
              <span
                className="working"
                title={tr(`${working} 个会话正在做`, `${plural(working, "session")} working`)}
              >
                {working}
              </span>
            ) : null
          }
        >
          {tr("成员", "Members")}
        </NavItem>
        <NavItem href="/teams" icon={<UsersRound />}>
          {tr("团队", "Teams")}
        </NavItem>
        <NavItem href="/archive" under="/archive" icon={<Archive />}>
          {tr("归档", "Archive")}
        </NavItem>
      </Group>
      {favorites.length > 0 && (
        <Group id="favorites" name={tr("收藏", "Favorites")}>
          <Favorites items={favorites} />
        </Group>
      )}
      <Group
        id="teams"
        name={tr("我的团队", "Your teams")}
        action={
          <IconButton
            label={tr("新建团队", "New team")}
            onClick={() => createTeam((team) => navigate(`/team/${team.key}`))}
          >
            <Plus />
          </IconButton>
        }
      >
        {mine?.map((team) => (
          <TeamNav key={team.id} team={team} />
        ))}
      </Group>
      {other && (
        <Group id="viewing" name={tr("正在看的团队", "Viewing team")}>
          <TeamNav team={other} />
        </Group>
      )}
      <Group
        id="projects"
        name={tr("进行中的项目", "Active projects")}
        action={
          <IconButton label={tr("新建项目", "New project")} onClick={() => createProject()}>
            <Plus />
          </IconButton>
        }
      >
        {projects
          ?.filter((p) => p.state === "active")
          .map((p) => (
            <NavItem
              key={p.id}
              href={`/project/${p.key}`}
              under={`/project/${p.key}`}
              icon={<ObjectIcon kind="project" of={p} />}
              {...(p.health &&
                p.health !== "on_track" && { end: <HealthIcon health={p.health} /> })}
            >
              {p.name}
            </NavItem>
          ))}
      </Group>
    </nav>
  );
}

/** 收藏可拖动排序，右键移除。 */
function Favorites({ items }: { items: Favorite[] }) {
  const [dragged, setDragged] = useState<Favorite | null>(null);
  /** 放到第几条之前，等于条数时为最后。 */
  const [spot, setSpot] = useState<number | null>(null);
  const spotAt = (event: DragEvent, index: number) => {
    const { top, height } = event.currentTarget.getBoundingClientRect();
    return event.clientY > top + height / 2 ? index + 1 : index;
  };
  const drop = () => {
    const [moved, next] = [dragged, spot === null ? null : (items[spot] ?? null)];
    setDragged(null);
    setSpot(null);
    if (!moved || spot === null || next === moved) return;
    void attempt(() =>
      write("favorite.move", {
        kind: moved.kind,
        id: moved.id,
        before: next && { kind: next.kind, id: next.id },
      }),
    );
  };
  return items.map((favorite, index) => (
    // biome-ignore lint/a11y/noStaticElementInteractions: 只承接拖放，里面的链接可用键盘
    <div
      key={`${favorite.kind} ${favorite.id}`}
      className={["favorite", spot === index && "above", spot === index + 1 && "below"]
        .filter(Boolean)
        .join(" ")}
      draggable
      onDragStart={() => setDragged(favorite)}
      onDragEnd={() => {
        setDragged(null);
        setSpot(null);
      }}
      onDragOver={(event) => {
        if (!dragged) return;
        event.preventDefault();
        setSpot(spotAt(event, index));
      }}
      onDrop={drop}
      {...linkMenu(favorite.name, favoritePath(favorite), [
        {
          key: "remove",
          label: tr("取消收藏", "Remove from favorites"),
          icon: <StarOff />,
          run: () => void attempt(() => setFavorite(favorite, false)),
        },
      ])}
    >
      <NavItem href={favoritePath(favorite)} icon={<FavoriteIcon of={favorite} />}>
        {favorite.name}
      </NavItem>
    </div>
  ));
}

/** 侧栏中可收起的一段，收起与否记在本浏览器。 */
function Group({
  id,
  name,
  action,
  children,
}: {
  id: string;
  name: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const [closed, setClosed] = useStored<true>(`nav ${id}`);
  return (
    <>
      <h2>
        <button
          type="button"
          className="bare"
          aria-expanded={!closed}
          onClick={() => setClosed(closed ? null : true)}
        >
          {name}
          <ChevronRight className="chevron" />
        </button>
        {action}
      </h2>
      {!closed && children}
    </>
  );
}

function TeamNav({ team }: { team: Team }) {
  const [closed, setClosed] = useStored<true>(`nav team ${team.id}`);
  const { currentCycle } = team;
  const base = `/team/${team.key}`;
  return (
    <>
      <button
        type="button"
        className="nav-item"
        aria-expanded={!closed}
        onClick={() => setClosed(closed ? null : true)}
      >
        <ObjectIcon kind="team" of={team} />
        <span className="truncate">{team.name}</span>
        <ChevronRight className="chevron" />
      </button>
      {!closed && (
        <>
          <NavItem nested href={`${base}/active`} also={[base, `${base}/backlog`]} icon={<List />}>
            {tr("任务", "Issues")}
          </NavItem>
          <NavItem nested href={`${base}/cycles`} icon={<RefreshCw />}>
            {tr("周期", "Cycles")}
          </NavItem>
          {currentCycle && (
            <NavItem
              nested
              href={cyclePath(currentCycle)}
              icon={<CycleIcon cycle={currentCycle} />}
            >
              {cycleName(currentCycle)}
            </NavItem>
          )}
          <NavItem nested href={`${base}/projects`} icon={<Box />}>
            {tr("项目", "Projects")}
          </NavItem>
        </>
      )}
    </>
  );
}

export function SettingsNav() {
  const [location] = useLocation();
  const { data: projects = [] } = useRead("project.list", {});
  return (
    <nav className="sidebar" aria-label={tr("设置", "Settings")}>
      <header>
        <Link href="/" className="nav-item grow">
          <ChevronLeft /> {tr("设置", "Settings")}
        </Link>
      </header>
      <NavItem href="/settings/account" icon={<CircleUser />}>
        {tr("我的账号", "My account")}
      </NavItem>
      <NavItem href="/settings" icon={<SlidersHorizontal />}>
        {tr("工作空间", "Workspace")}
      </NavItem>
      <NavItem href="/settings/guidance" icon={<BotMessageSquare />}>
        {tr("给 Agent 的说明", "Guidance for agents")}
      </NavItem>
      <NavItem href="/settings/members" under="/settings/members" icon={<Users />}>
        {tr("成员", "Members")}
      </NavItem>
      <NavItem href="/settings/labels" icon={<Tag />}>
        {tr("标签", "Labels")}
      </NavItem>
      <NavItem href="/settings/templates" icon={<LayoutTemplate />}>
        {tr("模板", "Templates")}
      </NavItem>
      <NavItem href="/settings/recurring" icon={<Repeat />}>
        {tr("定时任务", "Recurring issues")}
      </NavItem>
      <NavItem href="/settings/teams" icon={<UsersRound />}>
        {tr("团队", "Teams")}
      </NavItem>
      <h2>{tr("项目", "Projects")}</h2>
      {projects.map((p) => (
        <Fragment key={p.id}>
          <NavItem href={`/settings/project/${p.key}`} icon={<ObjectIcon kind="project" of={p} />}>
            {p.name}
          </NavItem>
          {`${location}/`.startsWith(`/settings/project/${p.key}/`) && (
            <NavItem
              nested
              href={`/settings/project/${p.key}/guidance`}
              icon={<BotMessageSquare />}
            >
              {tr("给 Agent 的说明", "Guidance for agents")}
            </NavItem>
          )}
        </Fragment>
      ))}
    </nav>
  );
}

function NavItem({
  href,
  icon,
  count,
  under,
  also = [],
  nested = false,
  end,
  children,
}: {
  href: string;
  icon: ReactNode;
  count?: number | undefined;
  /** 位于该路径之下的页面也算当前项。 */
  under?: string;
  /** 同属这一项的其他页面。 */
  also?: string[];
  nested?: boolean;
  end?: ReactNode;
  children: ReactNode;
}) {
  const [location] = useLocation();
  const current =
    [href, ...also].includes(location) || (under !== undefined && isUnder(location, under));
  return (
    <Link
      href={href}
      className={nested ? "nav-item nested" : "nav-item"}
      aria-current={current ? "page" : undefined}
      onContextMenu={(event) => {
        // 收藏有自己的菜单，由外层打开。
        if (!event.currentTarget.closest(".favorite"))
          linkMenu(event.currentTarget.textContent, href).onContextMenu(event);
      }}
    >
      {icon}
      <span className="grow truncate">{children}</span>
      {end}
      {count ? <span className="count">{count}</span> : null}
    </Link>
  );
}
