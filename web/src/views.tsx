import { Star, Trash2 } from "lucide-react";
import { navigate } from "wouter/use-browser-location";
import type { MemberRef, View } from "../../src/contract/index.ts";
import { read } from "./api.ts";
import { attempt, Dialog, IconButton, type MenuItem, openDialog, openMenu, textOf } from "./ui.tsx";

/** 任务视图与项目视图共用的收藏、删除和保存。 */

export const FavoriteButton = ({
  favorite,
  save,
}: {
  favorite: boolean;
  save: (favorite: boolean) => Promise<unknown>;
}) => (
  <IconButton
    label={favorite ? "取消收藏" : "收藏"}
    pressed={favorite}
    onClick={() => void attempt(() => save(!favorite))}
  >
    <Star />
  </IconButton>
);

export const DeleteViewButton = ({
  name,
  remove,
}: {
  name: string;
  remove: () => Promise<unknown>;
}) => (
  <IconButton
    label="删除视图"
    onClick={(event) =>
      openMenu({
        anchor: event.currentTarget,
        placeholder: "删除视图",
        items: [
          {
            key: "delete",
            label: `删除“${name}”`,
            run: () =>
              void attempt(async () => {
                navigate("/views");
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
  anchor: Element;
  view: { name: string; owner: MemberRef | null } | undefined;
  create: (fields: { name: string; visibility: View["visibility"] }) => Promise<unknown>;
  update: () => Promise<unknown>;
}) {
  const items: MenuItem[] = [
    {
      key: "new",
      label: view ? "另存为新视图" : "保存为视图",
      run: () =>
        openDialog(
          <Dialog
            title="保存视图"
            submit="保存"
            onSubmit={(form) =>
              create({
                name: textOf(form, "name"),
                visibility: form.has("shared") ? "shared" : "private",
              })
            }
          >
            <input name="name" required data-focus aria-label="名称" placeholder="名称" />
            <label className="check">
              <input type="checkbox" name="shared" /> 共享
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
        label: `更新“${view.name}”`,
        run: () => void attempt(update),
      });
    }
    openMenu({ anchor, placeholder: "保存视图", items });
  });
}
