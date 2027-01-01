import { Bot, Clipboard } from "lucide-react";
import type { Filter, Sort, View } from "../../../src/contract/index.ts";
import { read, readCached } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { type Anchor, copy, type Menu, type MenuItem, showMenu } from "../ui/overlay.tsx";
import { listOf, type Targets } from "./change.ts";

type Form = "claude" | "text";
const FORM = "signal.prompt";

/** 直接复制上次用的那种，第一次先选。 */
export function copyPrompt(issues: Targets, anchor?: Anchor, done?: () => void) {
  const menu = startMenu(issues, done);
  const items = menu.items as MenuItem[];
  const used = items.find(({ key }) => key === localStorage.getItem(FORM));
  if (used) used.run?.();
  else void showMenu(menu, anchor);
}

interface Range {
  filter: Filter;
  sort: Sort[];
  /** 正是某个视图或某个项目时，指令里写它，不写条件。 */
  view?: Pick<View, "id" | "name">;
  project?: string;
}
/** 与服务端领取时的次序一致。 */
const QUEUE: Sort[] = [
  { field: "priority", direction: "desc" },
  { field: "manual", direction: "asc" },
];

/** 对一个范围：依次领取，做完继续，直到没有可领取的。右侧是会先领取的那条。 */
export async function scopeItem({ filter, sort, view, project }: Range): Promise<MenuItem> {
  const me = await readCached("member.me", {});
  // 条件里的「我」是看列表的人，不是领取的 Agent。
  const own: Filter = JSON.parse(JSON.stringify(filter).replaceAll('"me"', JSON.stringify(me.id)));
  const { items } = await read("issue.list", {
    filter: { all: [own, { field: "claimable", op: "is", value: true }] },
    sort: sort.length ? sort : QUEUE,
    limit: 1,
  });
  const range = view
    ? tr(`视图“${view.name}”（${view.id}）`, `view “${view.name}” (${view.id})`)
    : project
      ? tr(`项目 ${project}`, `project ${project}`)
      : tr(`filter 为 ${JSON.stringify(own)} 的范围`, `filter ${JSON.stringify(own)}`);
  return {
    key: "prompt",
    label: tr("复制开工指令", "Copy prompt"),
    icon: <Clipboard />,
    dim: !items.length,
    hint: items[0]?.identifier,
    menu: () =>
      forms(
        tr(
          `/signal:work 在${range}里依次领取，直到没有可领取的`,
          `/signal:work Keep claiming from ${range} until nothing is left`,
        ),
        tr(
          `在 Signal 用 issue.claim_next 从${range}里领取下一条任务并完成它，做完继续领下一条，直到没有可领取的。
需要我拍板时在任务里提问。每条完成后提交交付，附上证据。`,
          `In Signal, use issue.claim_next to claim the next issue from ${range} and complete it. Keep going until nothing is left to claim.
If you need a decision from me, ask a question on the issue. Submit a delivery with evidence for each one.`,
        ),
      ),
  };
}

/** 平台不启动 Agent，由人把指令粘贴到自己的客户端。 */
export function startMenu(issues: Targets, done?: () => void): Menu {
  const all = listOf(issues).map((issue) => issue.identifier);
  const command = all.map((id) => `/signal:work ${id}`).join("\n");
  const names = all.join(tr("、", ", "));
  const generic =
    all.length > 1
      ? tr(
          `在 Signal 依次领取并完成 ${names}。每条先读取任务详情和依赖，领取成功后再动手。
需要我拍板时在任务里提问。完成一条就提交交付，附上证据，再做下一条。`,
          `Claim and complete ${names} in Signal, one at a time. Read each issue and its dependencies first, and start only after the claim succeeds.
If you need a decision from me, ask a question on the issue. Submit a delivery with evidence for each one before starting the next.`,
        )
      : tr(
          `在 Signal 领取 ${names} 并完成它。先读取任务详情和依赖，领取成功后再动手。
需要我拍板时在任务里提问。完成后提交交付，附上证据。`,
          `Claim ${names} in Signal and complete it. Read the issue and its dependencies first, and start only after the claim succeeds.
If you need a decision from me, ask a question on the issue. When you are done, submit a delivery with evidence.`,
        );
  return forms(command, generic, done);
}

/** 两种形式选一种，记住上次用的。 */
function forms(command: string, generic: string, done?: () => void): Menu {
  const use = (form: Form, text: string) => () => {
    localStorage.setItem(FORM, form);
    void copy(text, done ? null : undefined).then((copied) => copied && done?.());
  };
  return {
    placeholder: tr("复制开工指令", "Copy prompt"),
    items: [
      {
        key: "claude",
        label: command.split("\n")[0] ?? "",
        icon: <Bot />,
        hint: "Claude Code",
        run: use("claude", command),
      },
      {
        key: "text",
        label: tr("文字指令", "Plain text"),
        icon: <Clipboard />,
        run: use("text", generic),
      },
    ],
  };
}
