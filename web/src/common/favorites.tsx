import { FileText, RefreshCw, Star } from "lucide-react";
import type { Favorite, FavoriteKind } from "../../../src/contract/index.ts";
import { useRead, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { issuePath } from "../lib/paths.ts";
import { IconButton } from "../ui/controls.tsx";
import { PhaseIcon } from "../ui/icons.tsx";
import { keyText, useKeys } from "../ui/keys.ts";
import { ObjectIcon } from "../ui/object-icon.tsx";
import { attempt } from "../ui/overlay.tsx";
import { findShown } from "../ui/screen.ts";

type Target = Pick<Favorite, "kind" | "id">;

export const setFavorite = ({ kind, id }: Target, favorite: boolean) =>
  write("favorite.set", { kind, id, favorite });

/** 页面标题旁的星标。 */
export function FavoriteButton({
  kind,
  id,
  row = false,
}: {
  kind: FavoriteKind;
  id: string | undefined;
  /** 列表行中的，不接管快捷键。 */
  row?: boolean;
}) {
  const { data } = useRead("favorite.list", {});
  const favorite = Boolean(data?.some((f) => f.kind === kind && f.id === id));
  const toggle = () => id && void attempt(() => setFavorite({ kind, id }, !favorite));
  // 列表中有当前任务时，按键收藏的是那条任务。
  const press = () => (findShown("[data-issue].active") ? false : toggle());
  useKeys(row ? {} : { "alt+f": press });
  const name = favorite ? tr("取消收藏", "Remove from favorites") : tr("收藏", "Favorite");
  return (
    <IconButton
      label={row ? name : `${name} ${keyText("alt+f")}`}
      pressed={favorite}
      className="star"
      onClick={toggle}
    >
      <Star />
    </IconButton>
  );
}

export function favoritePath({ kind, id, key }: Favorite): string {
  switch (kind) {
    case "issue":
      return issuePath({ identifier: key ?? id });
    case "project":
      return `/project/${key}`;
    case "view":
      return `/view/${id}`;
    case "project_view":
      return `/projects/${id}`;
    case "document":
      return `/document/${id}`;
    case "cycle":
      return `/team/${key?.replace("/", "/cycle/")}`;
    case "team":
      return `/team/${key}`;
  }
}

export function FavoriteIcon({ of: favorite }: { of: Favorite }) {
  switch (favorite.kind) {
    case "issue":
      return <PhaseIcon phase={favorite.phase ?? "todo"} />;
    case "document":
      return <FileText />;
    case "cycle":
      return <RefreshCw />;
    case "project":
    case "team":
      return <ObjectIcon kind={favorite.kind} of={favorite} />;
    default:
      return <ObjectIcon kind="view" of={favorite} />;
  }
}
