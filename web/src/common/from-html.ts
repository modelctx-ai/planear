import rehypeParse from "rehype-parse";
import rehypeRemark from "rehype-remark";
import remarkGfm from "remark-gfm";
import remarkStringify from "remark-stringify";
import { unified } from "unified";

/** 带格式的内容写成 Markdown。转换库较大，粘贴时才加载。 */

const processor = unified()
  .use(rehypeParse, { fragment: true })
  .use(rehypeRemark)
  .use(remarkGfm)
  .use(remarkStringify, { bullet: "-", emphasis: "*", rule: "-", fences: true });

export const markdownOf = (html: HTMLElement) =>
  String(processor.processSync(html.innerHTML)).trim();
