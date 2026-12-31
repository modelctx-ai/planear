import { Star, Trash2 } from "lucide-react";
import { navigate } from "wouter/use-browser-location";
import type { MemberRef, View } from "../../../src/contract/index.ts";
import { read } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { IconButton } from "../ui/controls.tsx";
import { Dialog, textOf } from "../ui/dialog.tsx";
import { type Anchor, attempt, type MenuItem, openDialog, openMenu } from "../ui/overlay.tsx";

/** 任务视图与项目视图共用的收藏、删除和保存。 */

export const FavoriteButton = ({
  favorite,
  save,
}: {
  favorite: boolean;
  save: (favorite: boolean) => Promise<unknown>;
}) => (
  <IconButton
    label={favorite ? tr("取消收藏", "Remove from favorites") : tr("收藏", "Favorites")}
    pressed={favorite}
    className="star"
    onClick={() => void attempt(() => save(!favorite))}
  >
    <Star />
  </IconButton>
);

export const DeleteViewButton = ({
  name,
  back,
  remove,
}: {
  name: string;
  /** 删除后回到的页面。 */
  back: string;
  remove: () => Promise<unknown>;
}) => (
  <IconButton
    label={tr("删除视图", "Delete view")}
    onClick={(event) =>
      openMenu({
        anchor: event.currentTarget,
        placeholder: tr("删除视图", "Delete view"),
        items: [
          {
            key: "delete",
            label: tr(`删除“${name}”`, `Delete “${name}”`),
            run: () =>
              void attempt(async () => {
                navigate(back);
                await remove();
              }),
          },
        ],
      })
    }
  >
    <Trash2 />
  </IconButton>
);

/** 自己的视图可更新，其他的只能另存。 */
export function openSaveViewMenu({
  anchor,
  view,
  create,
  update,
}: {
  anchor: Anchor;
  view: { name: string; owner: MemberRef | null } | undefined;
  create: (fields: { name: string; visibility: View["visibility"] }) => Promise<unknown>;
  update: () => Promise<unknown>;
}) {
  const items: MenuItem[] = [
    {
      key: "new",
      label: view ? tr("另存为新视图", "Save as new view") : tr("保存为视图", "Save as view"),
      run: () =>
        openDialog(
          <Dialog
            title={tr("保存视图", "Save view")}
            submit={tr("保存", "Save")}
            onSubmit={(form) =>
              create({
                name: textOf(form, "name"),
                visibility: form.has("shared") ? "shared" : "private",
              })
            }
          >
            <input
              name="name"
              required
              data-focus
              aria-label={tr("名称", "Name")}
              placeholder={tr("名称", "Name")}
            />
            <label className="check">
              <input type="checkbox" name="shared" /> {tr("共享", "Shared")}
            </label>
          </Dialog>,
        ),
    },
  ];
  void attempt(async () => {
    const me = await read("member.me", {});
    if (view?.owner?.id === me.id) {
      items.unshift({
        key: "update",
        label: tr(`更新“${view.name}”`, `Update “${view.name}”`),
        run: () => void attempt(update),
      });
    }
    openMenu({ anchor, placeholder: tr("保存视图", "Save view"), items });
  });
}
