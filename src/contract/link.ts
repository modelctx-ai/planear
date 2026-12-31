import { z } from "zod";
import { type Definition, define } from "./define.ts";
import { LINK_KINDS, LINK_PLATFORMS } from "./link-target.ts";
import { tr } from "./locale.ts";

export const LinkPreview = z.object({
  url: z.string(),
  platform: z.enum(LINK_PLATFORMS),
  kind: z.enum(LINK_KINDS),
  ref: z
    .string()
    .nullable()
    .describe(tr("平台上的编号，如 #23", "Number or key on the platform, e.g. #23")),
  title: z
    .string()
    .nullable()
    .describe(
      tr(
        "查不到时为网址中的名称或空",
        "Falls back to the name in the URL, or null, when unavailable",
      ),
    ),
  pending: z
    .boolean()
    .describe(
      tr("标题还在查，过几秒再取", "The title is still being fetched, ask again in a few seconds"),
    ),
});
export type LinkPreview = z.infer<typeof LinkPreview>;

export const linkQueries = {
  "link.preview": define(
    tr(
      "识别 GitHub、GitLab、Linear、Notion 等平台的网址，返回类型、编号和标题。认不出的不返回",
      "Identify URLs on GitHub, GitLab, Linear, Notion and similar platforms and return their type, number and title. Unrecognized URLs are left out",
    ),
    z.object({
      urls: z
        .array(z.url({ protocol: /^https?$/ }))
        .min(1)
        .max(50),
    }),
    z.array(LinkPreview),
  ),
} as const satisfies Record<string, Definition>;
