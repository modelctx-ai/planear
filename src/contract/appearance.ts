import { z } from "zod";
import { tr } from "./locale.ts";

export const IconName = z
  .enum([
    "box",
    "team",
    "layers",
    "rocket",
    "target",
    "flag",
    "star",
    "heart",
    "bolt",
    "flame",
    "bulb",
    "bug",
    "code",
    "terminal",
    "git_branch",
    "database",
    "server",
    "cloud",
    "cpu",
    "robot",
    "globe",
    "phone",
    "monitor",
    "layout",
    "palette",
    "pen",
    "image",
    "video",
    "music",
    "book",
    "file",
    "mail",
    "chat",
    "megaphone",
    "calendar",
    "clock",
    "chart",
    "wallet",
    "cart",
    "gift",
    "briefcase",
    "building",
    "home",
    "map",
    "compass",
    "key",
    "lock",
    "shield",
    "wrench",
    "gear",
    "flask",
    "puzzle",
    "leaf",
    "coffee",
    "plane",
    "gamepad",
  ])
  .describe(tr("图标", "Icon"));
export type IconName = z.infer<typeof IconName>;

/** 具体色值由界面按深浅主题决定。 */
export const ColorName = z
  .enum(["gray", "indigo", "blue", "teal", "green", "yellow", "orange", "red", "pink", "purple"])
  .describe(tr("图标的颜色", "Icon color"));
export type ColorName = z.infer<typeof ColorName>;

/** 返回值中的图标，为空时用该类对象的默认图标和灰色。 */
export const appearance = { icon: IconName.nullable(), color: ColorName.nullable() };

/** 新建与修改时的入参。 */
export const appearanceInput = {
  icon: IconName.nullable().optional(),
  color: ColorName.nullable().optional(),
};
