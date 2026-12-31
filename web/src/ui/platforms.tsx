import {
  AudioLines,
  BookOpen,
  ClipboardList,
  File,
  FileText,
  Folder,
  Network,
  PenTool,
  Presentation,
  Sheet,
  Table2,
} from "lucide-react";
import type { ComponentType } from "react";
import { FaSlack } from "react-icons/fa6";
import {
  SiConfluence,
  SiFigma,
  SiGithub,
  SiGitlab,
  SiGoogledocs,
  SiGoogledrive,
  SiGoogleforms,
  SiGooglesheets,
  SiGoogleslides,
  SiJira,
  SiLinear,
  SiNotion,
} from "react-icons/si";
import type { LinkKind, LinkPlatform } from "../../../src/contract/link-target.ts";
import { tr } from "../lib/i18n.ts";
import { LINK_KINDS } from "../lib/names.ts";

type Icon = ComponentType;

/** 一个平台有几种产品时，按内容类型各用各的图标。 */
const ICONS: Record<LinkPlatform, Icon | (Partial<Record<LinkKind, Icon>> & { other: Icon })> = {
  github: SiGithub,
  gitlab: SiGitlab,
  linear: SiLinear,
  notion: SiNotion,
  figma: SiFigma,
  google: {
    document: SiGoogledocs,
    sheet: SiGooglesheets,
    slides: SiGoogleslides,
    form: SiGoogleforms,
    other: SiGoogledrive,
  },
  slack: FaSlack,
  // 图标库没有飞书的标志，用内容类型的图标，并在文字里写明飞书。
  feishu: {
    page: BookOpen,
    sheet: Sheet,
    database: Table2,
    slides: Presentation,
    whiteboard: PenTool,
    mindmap: Network,
    minutes: AudioLines,
    form: ClipboardList,
    file: File,
    folder: Folder,
    other: FileText,
  },
  jira: SiJira,
  confluence: SiConfluence,
};

export function PlatformIcon({ platform, kind }: { platform: LinkPlatform; kind: LinkKind }) {
  const icons = ICONS[platform];
  const Icon = typeof icons === "object" && "other" in icons ? (icons[kind] ?? icons.other) : icons;
  return <Icon />;
}

/** 飞书的几种文档有自己的叫法，又没有平台图标，因此写全。 */
const FEISHU: Partial<Record<LinkKind, string>> = {
  document: tr("飞书文档", "Lark doc"),
  sheet: tr("飞书表格", "Lark sheet"),
  database: tr("飞书多维表格", "Lark Base"),
  page: tr("飞书知识库", "Lark wiki"),
  slides: tr("飞书幻灯片", "Lark slides"),
  whiteboard: tr("飞书画板", "Lark board"),
  mindmap: tr("飞书思维笔记", "Lark MindNotes"),
  minutes: tr("飞书妙记", "Lark Minutes"),
  form: tr("飞书表单", "Lark form"),
  file: tr("飞书文件", "Lark file"),
  folder: tr("飞书文件夹", "Lark folder"),
};

export const kindName = (platform: LinkPlatform, kind: LinkKind) =>
  (platform === "feishu" && FEISHU[kind]) || LINK_KINDS[kind];
