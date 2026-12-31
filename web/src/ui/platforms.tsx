import type { LinkKind, LinkPlatform } from "../../../src/contract/link-target.ts";
import { tr } from "../lib/i18n.ts";
import { LINK_KINDS } from "../lib/names.ts";
import confluence from "./platforms/confluence.svg";
import feishu from "./platforms/feishu.png";
import figma from "./platforms/figma.svg";
import github from "./platforms/github.svg";
import githubDark from "./platforms/github-dark.svg";
import gitlab from "./platforms/gitlab.png";
import googleDocs from "./platforms/google-docs.svg";
import googleDrive from "./platforms/google-drive.svg";
import googleForms from "./platforms/google-forms.svg";
import googleSheets from "./platforms/google-sheets.svg";
import googleSlides from "./platforms/google-slides.svg";
import jira from "./platforms/jira.svg";
import linear from "./platforms/linear.svg";
import notion from "./platforms/notion.svg";
import slack from "./platforms/slack.svg";

/** 各平台的官方图标文件，来源见 platforms/README.md。一种产品一个图标的，按内容类型取。 */
const ICONS: Record<
  LinkPlatform,
  string | (Partial<Record<LinkKind, string>> & { other: string })
> = {
  github,
  gitlab,
  linear,
  notion,
  figma,
  google: {
    document: googleDocs,
    sheet: googleSheets,
    slides: googleSlides,
    form: googleForms,
    other: googleDrive,
  },
  slack,
  feishu,
  jira,
  confluence,
};

/** 深色界面上看不清、官方另有深色版的图标。 */
const DARK: Partial<Record<LinkPlatform, string>> = { github: githubDark };

export function PlatformIcon({ platform, kind }: { platform: LinkPlatform; kind: LinkKind }) {
  const icons = ICONS[platform];
  const icon = typeof icons === "string" ? icons : (icons[kind] ?? icons.other);
  const dark = DARK[platform];
  if (!dark) return <img src={icon} alt="" />;
  return (
    <>
      <img className="on-light" src={icon} alt="" />
      <img className="on-dark" src={dark} alt="" />
    </>
  );
}

/** 飞书的几种文档有自己的叫法。 */
const FEISHU: Partial<Record<LinkKind, string>> = {
  database: tr("多维表格", "Base"),
  page: tr("知识库", "wiki"),
  whiteboard: tr("画板", "board"),
  mindmap: tr("思维笔记", "MindNotes"),
  minutes: tr("妙记", "Minutes"),
};

export const kindName = (platform: LinkPlatform, kind: LinkKind) =>
  (platform === "feishu" && FEISHU[kind]) || LINK_KINDS[kind];
