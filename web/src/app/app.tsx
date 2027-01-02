import { useIsRestoring } from "@tanstack/react-query";
import { PanelLeft } from "lucide-react";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { navigate } from "wouter/use-browser-location";
import {
  forget,
  readMe,
  SIGNED_IN,
  Unauthenticated,
  useLiveRefresh,
  useOffline,
  useQuery,
} from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { useScrollMemory } from "../lib/returning.ts";
import { useStored } from "../lib/stored.ts";
import { Authorize, Device } from "../pages/authorize.tsx";
import { Join, Login, Reset } from "../pages/login.tsx";
import { IconButton } from "../ui/controls.tsx";
import { listenForHolds } from "../ui/hold.ts";
import { useKeys } from "../ui/keys.ts";
import { hasOverlay } from "../ui/overlay.tsx";
import { Overlays } from "../ui/overlays.tsx";
import { Empty } from "../ui/page.tsx";
import { useResize } from "../ui/resize.tsx";
import { isNarrow, usePhone } from "../ui/screen.ts";
import { undoLast } from "../ui/undo.ts";
import { BottomNav } from "./bottom-nav.tsx";
import { commandKeys } from "./commands.tsx";
import { OPEN_KEYS } from "./open.tsx";
import { openPalette } from "./palette.tsx";
import { prepareLinks } from "./prepare.tsx";
import { Routes } from "./routes.tsx";
import { toggleShortcuts } from "./shortcuts.tsx";
import { Rail, SettingsNav, Sidebar } from "./sidebar.tsx";

export function App() {
  const [before, setBefore] = useStored<true>("signed in");
  const {
    data: checked,
    error,
    isPlaceholderData: assumed,
  } = useQuery({
    queryKey: SIGNED_IN,
    queryFn: () =>
      readMe().then(
        () => true,
        (reason) => {
          if (reason instanceof Unauthenticated) return false;
          throw reason;
        },
      ),
    staleTime: Number.POSITIVE_INFINITY,
    // 上次是登录的就先当作仍登录，核对的同时开始读页面；其实已失效时转到登录页。
    ...(before && { placeholderData: true }),
  });
  useEffect(() => {
    if (checked === undefined || assumed) return;
    setBefore(checked || null);
    if (!checked) forget();
  }, [checked, assumed]);
  const [location] = useLocation();
  const restoring = useIsRestoring();
  // 连不上时照样显示存下的内容，另有断线提示。
  const signedIn = error && before ? true : checked;
  if (error && !before) return <Empty>{error.message}</Empty>;
  const standalone = ["/join", "/reset", "/authorize", "/device"].includes(location);
  if (restoring || signedIn === undefined || (assumed && standalone)) return null;
  return (
    <>
      {location === "/join" ? (
        <Join signedIn={signedIn} />
      ) : location === "/reset" ? (
        <Reset />
      ) : signedIn && location === "/authorize" ? (
        <Authorize />
      ) : signedIn && location === "/device" ? (
        <Device />
      ) : signedIn ? (
        <Workspace />
      ) : (
        <Login />
      )}
      <Overlays />
    </>
  );
}

/** 断线时提示，恢复后自动消失。 */
const Offline = () =>
  useOffline() && (
    <p className="offline" role="status">
      {tr("连接已断开，正在重试", "Connection lost. Retrying")}
    </p>
  );

function Workspace() {
  useLiveRefresh();
  useEffect(listenForHolds, []);
  useEffect(prepareLinks, []);
  const [location] = useLocation();
  const pane = useRef<HTMLElement>(null);
  const phone = usePhone();
  useScrollMemory(pane, location);
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [location]);
  const [hidden, setHidden] = useStored<true>("sidebar");
  // 收件箱的列表占侧栏的位置，默认收起，展开与否单独记。
  const inInbox = location === "/inbox";
  const [shownInInbox, setShownInInbox] = useStored<true>("inbox sidebar");
  // 窄屏的导航盖在页面上，不收起。
  const folded = (inInbox ? !shownInInbox : hidden === true) && !open;
  const [peeking, setPeeking] = useState(false);
  const toggleSidebar = () => {
    if (isNarrow()) return setOpen(!open);
    setOpen(false);
    setPeeking(false);
    if (inInbox) setShownInInbox(folded ? true : null);
    else setHidden(folded ? null : true);
  };
  const { width, resizer } = useResize("sidebar width", { from: 200, to: 320, usual: 244 });

  const project = /^\/project\/([^/]+)/.exec(location)?.[1];

  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      if (!hasOverlay()) openPalette(project);
    };
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  });

  useKeys({
    ...commandKeys(project),
    "mod+z": undoLast,
    "?": toggleShortcuts,
    "mod+/": toggleShortcuts,
    "/": () => navigate("/search"),
    "[": toggleSidebar,
    "g s": () => navigate("/settings"),
    ...OPEN_KEYS,
  });

  return (
    <div className={open ? "shell nav-open" : "shell"}>
      <div
        className={["nav", folded && "folded", folded && peeking && "peeking"]
          .filter(Boolean)
          .join(" ")}
        style={{ "--sidebar": `${width}px` } as CSSProperties}
        onPointerLeave={() => setPeeking(false)}
      >
        <Rail />
        {folded && <span className="edge" onPointerEnter={() => setPeeking(true)} />}
        {(!folded || peeking) &&
          (location.startsWith("/settings") ? (
            <SettingsNav />
          ) : (
            <Sidebar folded={folded} fold={toggleSidebar} />
          ))}
        {!folded && resizer}
      </div>
      <button
        type="button"
        className="scrim"
        aria-label={tr("收起导航", "Collapse navigation")}
        onClick={() => setOpen(false)}
      />
      {phone && <BottomNav more={() => setOpen(true)} />}
      <main ref={pane}>
        <Offline />
        <div className="nav-toggle">
          <IconButton label={tr("展开侧栏 [", "Expand sidebar [")} onClick={toggleSidebar}>
            <PanelLeft />
          </IconButton>
        </div>
        <Routes />
      </main>
    </div>
  );
}
