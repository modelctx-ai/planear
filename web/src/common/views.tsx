import { ChevronDown, Copy, Link2, Pencil, Star, Trash2 } from "lucide-react";
import { useEffect, useRef } from "react";
import { navigate } from "wouter/use-browser-location";
import type { MemberRef, ProjectView, View } from "../../../src/contract/index.ts";
import { read, readCached, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { IconButton } from "../ui/controls.tsx";
import { Dialog, textOf } from "../ui/dialog.tsx";
import { keyText } from "../ui/keys.ts";
import { LookField, lookOf } from "../ui/object-icon.tsx";
import {
  type Anchor,
  attempt,
  confirmMenu,
  copy,
  type Menu,
  openDialog,
  openMenu,
} from "../ui/overlay.tsx";
import { setFavorite } from "./favorites.tsx";

/** 任务视图与项目视图共用的保存、更新和其他操作。 */

type Fields = Pick<View, "name" | "icon" | "color" | "visibility">;
const fieldsOf = (form: FormData): Fields => ({
  name: textOf(form, "name"),
  ...lookOf(form),
  visibility: form.has("private") ? "private" : "shared",
});

/** 图标、名称与是否共享。 */
const ViewFields = ({ of }: { of?: Fields }) => (
  <>
    <LookField kind="view" {...(of && { of })} />
    <input
      name="name"
      required
      data-focus
      autoComplete="off"
      aria-label={tr("名称", "Name")}
      placeholder={tr("名称", "Name")}
      defaultValue={of?.name}
    />
  </>
);
const PrivateSwitch = ({ on = false }: { on?: boolean }) => (
  <label className="check">
    <input type="checkbox" name="private" defaultChecked={on} />
    {tr("仅自己可见", "Only visible to me")}
  </label>
);

/** 存为视图：代替页头的标题，列表留在原处，条件仍可改。 */
export function SaveViewForm({
  name,
  create,
  close,
}: {
  /** 预填的名称，由条件的文字组成。 */
  name?: () => Promise<string>;
  create: (fields: Fields) => Promise<unknown>;
  close: () => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const field = form.current?.elements.namedItem("name");
    if (!(field instanceof HTMLInputElement)) return;
    field.focus();
    void name?.().then((text) => {
      if (field.value) return;
      field.value = text;
      field.select();
    });
  }, []);
  return (
    <form
      ref={form}
      className="save-view"
      aria-label={tr("存为视图", "Save view")}
      onSubmit={(event) => {
        event.preventDefault();
        const fields = fieldsOf(new FormData(event.currentTarget));
        if (fields.name) void attempt(() => create(fields));
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        close();
      }}
    >
      <ViewFields />
      <PrivateSwitch />
      <button type="button" className="quiet" onClick={close}>
        {tr("取消", "Cancel")}
      </button>
      <button type="submit" className="primary">
        {tr("保存", "Save")}
      </button>
    </form>
  );
}

/** 有未保存的改动时的按钮。自己的视图可更新，其他的只能另存。 */
export function SaveViewButtons({
  own,
  view,
  reset,
  save,
  update,
}: {
  own: boolean;
  /** 在视图里才有「还原」。 */
  view: boolean;
  reset: () => void;
  save: () => void;
  update: () => void;
}) {
  if (!view)
    return (
      <button type="button" className="quiet" onClick={save}>
        {tr("存为视图", "Save view")}
      </button>
    );
  return (
    <>
      <button type="button" className="quiet" onClick={reset}>
        {tr("还原", "Revert")}
      </button>
      {own ? (
        <span className="split-button">
          <button type="button" onClick={update}>
            {tr("更新", "Update")}
          </button>
          <IconButton
            label={tr("更新或另存", "Update or save as")}
            onClick={(event) =>
              openMenu({
                anchor: event.currentTarget,
                placeholder: tr("更新或另存", "Update or save as"),
                plain: true,
                items: [
                  {
                    key: "update",
                    label: tr("更新此视图", "Update this view"),
                    hint: keyText("alt+s"),
                    run: update,
                  },
                  {
                    key: "new",
                    label: tr("存为新视图", "Save as new view"),
                    hint: keyText("alt+v"),
                    run: save,
                  },
                ],
              })
            }
          >
            <ChevronDown />
          </IconButton>
        </span>
      ) : (
        <button type="button" onClick={save}>
          {tr("存为新视图", "Save as new view")}
        </button>
      )}
    </>
  );
}

type Kind = "view" | "project_view";
type Saved = Pick<View, "id" | "name" | "icon" | "color" | "version" | "visibility"> & {
  owner: MemberRef | null;
};
/** 只改名称、图标与是否共享，条件在列表里改。 */
export const updateView = (kind: Kind, view: Saved, change: Partial<Fields>) =>
  kind === "view"
    ? write("view.update", { view: view.id, version: view.version, ...change })
    : write("project_view.update", { view: view.id, version: view.version, ...change });

const edit = (kind: Kind, view: Saved) =>
  openDialog(
    <Dialog
      title={tr("编辑视图", "Edit view")}
      submit={tr("保存", "Save")}
      onSubmit={(form) => updateView(kind, view, fieldsOf(form))}
    >
      <div className="named">
        <ViewFields of={view} />
      </div>
      <PrivateSwitch on={view.visibility === "private"} />
    </Dialog>,
  );

/** 复制一份归自己，仅自己可见。 */
async function duplicate(kind: Kind, view: Saved, pathOf: (id: string) => string) {
  const name = tr(`${view.name} 副本`, `${view.name} copy`);
  if (kind === "view") {
    const { view: made } = await write("view.copy", { view: view.id, name });
    return navigate(pathOf(made.id));
  }
  const { filter, display, icon, color } = view as ProjectView;
  const made = await write("project_view.create", {
    name,
    filter,
    display,
    icon,
    color,
    visibility: "private",
  });
  navigate(pathOf(made.view.id));
}

/** 视图的其他操作，「⋯」与页签的右键共用。 */
export async function viewMenu(
  kind: Kind,
  view: Saved,
  /** 各视图在这一处的地址，以及删除后回到的页面。 */
  { pathOf, back }: { pathOf: (id: string) => string; back: string },
  anchor?: Anchor,
): Promise<Menu> {
  const [me, favorites] = await Promise.all([
    readCached("member.me", {}),
    read("favorite.list", {}),
  ]);
  const own = view.owner?.id === me.id;
  const favorite = favorites.some((f) => f.kind === kind && f.id === view.id);
  return {
    placeholder: view.name,
    plain: true,
    items: [
      ...(own
        ? [
            {
              key: "edit",
              label: tr("编辑…", "Edit…"),
              icon: <Pencil />,
              run: () => edit(kind, view),
            },
          ]
        : []),
      {
        key: "link",
        label: tr("复制链接", "Copy link"),
        icon: <Link2 />,
        run: () => void copy(location.origin + pathOf(view.id)),
      },
      {
        key: "copy",
        label: tr("复制一份", "Make a copy"),
        icon: <Copy />,
        run: () => void attempt(() => duplicate(kind, view, pathOf)),
      },
      {
        key: "favorite",
        label: favorite ? tr("取消收藏", "Remove from favorites") : tr("收藏", "Add to favorites"),
        icon: <Star />,
        run: () => void attempt(() => setFavorite({ kind, id: view.id }, !favorite)),
      },
      ...(own
        ? [
            {
              key: "delete",
              label: tr("删除", "Delete"),
              icon: <Trash2 />,
              danger: true,
              section: 1,
              run: () =>
                confirmMenu(
                  tr(`删除“${view.name}”`, `Delete “${view.name}”`),
                  tr("确认删除", "Delete"),
                  async () => {
                    if (location.pathname === pathOf(view.id)) navigate(back);
                    await (kind === "view"
                      ? write("view.delete", { view: view.id })
                      : write("project_view.delete", { view: view.id }));
                  },
                  anchor,
                ),
            },
          ]
        : []),
    ],
  };
}
