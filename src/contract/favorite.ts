import { z } from "zod";
import { appearance } from "./appearance.ts";
import { type Definition, define, text } from "./define.ts";
import { tr } from "./locale.ts";
import { Phase } from "./types.ts";

export const FavoriteKind = z.enum([
  "issue",
  "project",
  "view",
  "project_view",
  "document",
  "cycle",
  "team",
]);
export type FavoriteKind = z.infer<typeof FavoriteKind>;

export const Favorite = z.object({
  kind: FavoriteKind,
  id: z.string(),
  key: z
    .string()
    .nullable()
    .describe(
      tr(
        "Issue 编号、项目或团队短码、FE/周期编号，其他为空",
        "Issue identifier, project or team key, or FE/cycle number. Null for the rest",
      ),
    ),
  name: z.string(),
  ...appearance,
  phase: Phase.nullable().describe(tr("Issue 所处阶段", "Phase of an issue")),
});
export type Favorite = z.infer<typeof Favorite>;

const target = {
  kind: FavoriteKind,
  id: text.describe(
    tr("ID，或 Issue 编号、项目和团队的短码", "ID, issue identifier, or project or team key"),
  ),
};

export const favoriteOperations = {
  "favorite.set": define(
    tr("收藏或取消收藏，新收藏的排在最后", "Add or remove a favorite. New ones go last"),
    z.object({ ...target, favorite: z.boolean() }),
    z.object({ favorite: z.boolean() }),
  ),

  "favorite.move": define(
    tr("调整收藏的次序", "Reorder your favorites"),
    z.object({
      ...target,
      before: z
        .object(target)
        .nullable()
        .describe(tr("排到它之前，为空时排到最后", "Place before this one, or last when null")),
    }),
    z.object({ favorites: z.array(Favorite) }),
  ),
} as const satisfies Record<string, Definition>;

export const favoriteQueries = {
  "favorite.list": define(
    tr(
      "本人的收藏，不含已删除和已归档的",
      "List your favorites, leaving out deleted and archived ones",
    ),
    z.object({}),
    z.array(Favorite),
  ),
} as const satisfies Record<string, Definition>;
