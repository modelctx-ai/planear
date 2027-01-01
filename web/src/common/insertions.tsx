import {
  Calendar,
  ChevronsDownUp,
  Code,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Paperclip,
  Table,
  TextQuote,
  Workflow,
} from "lucide-react";
import type { ReactNode } from "react";
import { shortDate } from "../lib/date.ts";
import { tr } from "../lib/i18n.ts";
import { openMenu } from "../ui/overlay.tsx";
import { dateMenu } from "./dates.tsx";
import { block, type Format } from "./format.ts";
import { apply, format } from "./format-bar.tsx";
import { insertFiles } from "./uploads.tsx";

/** 输入 / 后可插入的内容。 */

interface Insertion {
  key: string;
  label: string;
  icon: ReactNode;
  /** 写法，排在右侧，也能搜到它。 */
  hint: string;
  run: (field: HTMLTextAreaElement) => void;
}

const line = (key: Format, label: string, icon: ReactNode, hint: string): Insertion => ({
  key,
  label,
  icon,
  hint,
  run: (field) => format(field, key),
});

/** | 处为插入后光标的位置。 */
const piece = (
  key: string,
  label: string,
  icon: ReactNode,
  hint: string,
  body: string,
): Insertion => ({
  key,
  label,
  icon,
  hint,
  run: (field) => {
    const { value: text, selectionStart: start, selectionEnd: end } = field;
    const caret = body.indexOf("¦");
    apply(field, block({ text, start, end }, body.replace("¦", ""), caret));
  },
});

const SUMMARY = tr("标题", "Title");
const COLUMN = tr("列", "Column");

const INSERTIONS: Insertion[] = [
  line("h1", tr("一级标题", "Heading 1"), <Heading1 />, "#"),
  line("h2", tr("二级标题", "Heading 2"), <Heading2 />, "##"),
  line("h3", tr("三级标题", "Heading 3"), <Heading3 />, "###"),
  line("bullets", tr("无序列表", "Bulleted list"), <List />, "-"),
  line("numbers", tr("有序列表", "Numbered list"), <ListOrdered />, "1."),
  line("tasks", tr("清单", "Checklist"), <ListChecks />, "- [ ]"),
  line("quote", tr("引用", "Quote"), <TextQuote />, ">"),
  piece("code", tr("代码块", "Code block"), <Code />, "```", "```\n¦\n```"),
  piece(
    "table",
    tr("表格", "Table"),
    <Table />,
    "| |",
    `| ¦${COLUMN} | ${COLUMN} |\n| --- | --- |\n|  |  |`,
  ),
  piece("rule", tr("分隔线", "Divider"), <Minus />, "---", "---\n\n¦"),
  piece(
    "details",
    tr("折叠块", "Collapsible section"),
    <ChevronsDownUp />,
    "<details>",
    `<details>\n<summary>${SUMMARY}</summary>\n\n¦\n\n</details>`,
  ),
  piece(
    "diagram",
    tr("图表", "Diagram"),
    <Workflow />,
    "mermaid",
    "```mermaid\nflowchart LR\n  A --> ¦B\n```",
  ),
  {
    key: "file",
    label: tr("附件", "Attachment"),
    icon: <Paperclip />,
    hint: "",
    run: (field) => {
      const input = document.createElement("input");
      input.type = "file";
      input.multiple = true;
      input.onchange = () => void insertFiles(field, [...(input.files ?? [])]);
      input.click();
    },
  },
  {
    key: "date",
    label: tr("日期", "Date"),
    icon: <Calendar />,
    hint: "",
    run: (field) =>
      openMenu({
        ...dateMenu(tr("日期", "Date"), null, (day) => {
          field.focus();
          const text = shortDate(new Date(`${day}T00:00:00`));
          document.execCommand("insertText", false, text);
        }),
        anchor: field,
      }),
  },
];

export const insertionsFor = (query: string) => {
  const wanted = query.toLowerCase();
  return INSERTIONS.filter(({ key, label, hint }) =>
    `${label} ${key} ${hint}`.toLowerCase().includes(wanted),
  );
};
