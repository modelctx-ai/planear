import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import type {
  Delivery,
  Issue,
  IssueDetail,
  LinkItem,
  OperationInput,
} from "../../../src/contract/index.ts";
import { MarkdownField } from "../common/field.tsx";
import { ItemLink } from "../common/links.tsx";
import { Markdown } from "../common/markdown.tsx";
import { pasteLink } from "../common/pasted.ts";
import { read, readWithPosition, useRead, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { Avatar, sessionName, Time } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { askText, Dialog, textOf } from "../ui/dialog.tsx";
import { attempt, openDialog, openMenu } from "../ui/overlay.tsx";
import type { Target } from "./change.ts";

const pendingDelivery = async (issue: Target) =>
  (await read("issue.get", { issue: issue.id })).deliveries.find((d) => d.state === "pending");

export async function withdrawDelivery(issue: Target) {
  await attempt(async () => {
    const delivery = await pendingDelivery(issue);
    if (delivery) await write("delivery.withdraw", { delivery: delivery.id });
  });
}

export async function deliver(issue: Target) {
  await attempt(async () => {
    const { data, position } = await readWithPosition("issue.get", { issue: issue.id });
    const held = data.claim;
    const me = await read("member.me", {});
    if (held?.session.member.id !== me.id)
      throw new Error(tr("只有领取者能交付", "Only the claimant can deliver"));
    openDialog(
      <DeliverDialog
        detail={data}
        send={(input) => write("delivery.submit", { claim: held.id, readUpTo: position, ...input })}
      />,
    );
  });
}

function DeliverDialog({
  detail,
  send,
}: {
  detail: IssueDetail;
  send: (
    input: Pick<OperationInput<"delivery.submit">, "note" | "evidence" | "result">,
  ) => Promise<unknown>;
}) {
  return (
    <Dialog
      title={tr(`交付 ${detail.identifier}`, `Deliver ${detail.identifier}`)}
      submit={tr("交付", "Deliver")}
      onSubmit={(form) =>
        send({ note: textOf(form, "note"), evidence: linksOf(form), result: resultOf(form) })
      }
    >
      <MarkdownField
        name="note"
        required
        data-focus
        rows={5}
        placeholder={tr("做了什么，如何验证", "What was done, and how to verify it")}
      />
      <Pairs
        name="link"
        add={tr("添加链接", "Add link")}
        first={tr("标题", "Title")}
        second="https://"
        type="url"
      />
      <Pairs
        name="result"
        add={tr("添加结果字段", "Add result field")}
        first={tr("字段", "Field")}
        second={tr("值", "Value")}
      />
    </Dialog>
  );
}

/** 对待验收的那次交付下结论。 */
const conclude = (run: (issue: Target, delivery: string) => void) => (issue: Target) =>
  attempt(async () => {
    const delivery = await pendingDelivery(issue);
    if (!delivery) throw new Error(tr("没有待验收的交付", "No delivery is awaiting review"));
    run(issue, delivery.id);
  });

export async function review(issue: Target) {
  await attempt(async () => {
    const delivery = await pendingDelivery(issue);
    if (!delivery) throw new Error(tr("没有待验收的交付", "No delivery is awaiting review"));
    openMenu({
      placeholder: tr(`验收 ${issue.identifier}`, `Review ${issue.identifier}`),
      items: [
        { key: "accept", label: tr("通过", "Accept"), run: () => accept(issue, delivery.id) },
        { key: "reject", label: tr("退回", "Reject"), run: () => reject(issue, delivery.id) },
      ],
    });
  });
}

const accept = (issue: Target, delivery: string) =>
  openDialog(
    <Dialog
      title={tr(`通过 ${issue.identifier}`, `Accept ${issue.identifier}`)}
      submit={tr("通过", "Accept")}
      onSubmit={(form) => {
        const note = textOf(form, "note");
        return write("review.accept", {
          delivery,
          result: resultOf(form),
          ...(note && { note }),
        });
      }}
    >
      <MarkdownField
        name="note"
        data-focus
        rows={3}
        placeholder={tr("说明（可不填）", "Note (optional)")}
      />
      <Pairs
        name="result"
        add={tr("补充结果字段", "Add result field")}
        first={tr("字段", "Field")}
        second={tr("值", "Value")}
      />
    </Dialog>,
  );

const reject = (issue: Target, delivery: string) =>
  askText(
    tr(`退回 ${issue.identifier}`, `Reject ${issue.identifier}`),
    tr("哪里不符，怎样算通过", "What falls short, and what would pass"),
    tr("退回", "Reject"),
    (reason) => write("review.reject", { delivery, reason }),
  );

export const acceptDelivery = conclude(accept);
export const rejectDelivery = conclude(reject);

/** 可增减的两栏输入。 */
function Pairs(props: { name: string; add: string; first: string; second: string; type?: string }) {
  const { name, add, first, second, type = "text" } = props;
  const [rows, setRows] = useState<number[]>([]);
  return (
    <>
      {rows.map((id) => (
        <div className="pair" key={id}>
          <input name={`${name}-key`} required aria-label={first} placeholder={first} />
          <input
            name={`${name}-value`}
            required
            type={type}
            aria-label={second}
            placeholder={second}
            onPaste={type === "url" ? pasteLink(`${name}-key`) : undefined}
          />
          <IconButton
            label={tr("移除", "Remove")}
            onClick={() => setRows(rows.filter((r) => r !== id))}
          >
            <Trash2 />
          </IconButton>
        </div>
      ))}
      <button
        type="button"
        className="quiet"
        onClick={() => setRows([...rows, (rows.at(-1) ?? 0) + 1])}
      >
        <Plus /> {add}
      </button>
    </>
  );
}
const pairsOf = (form: FormData, name: string) =>
  form
    .getAll(`${name}-key`)
    .map((key, i) => [String(key).trim(), String(form.getAll(`${name}-value`)[i]).trim()] as const);
const linksOf = (form: FormData): LinkItem[] =>
  pairsOf(form, "link").map(([title, url]) => ({ title, url }));
/** true、false 和数字按其类型写入，依赖条件比较时区分类型。 */
const resultOf = (form: FormData) =>
  Object.fromEntries(
    pairsOf(form, "result").map(([key, value]) => {
      if (value === "true" || value === "false") return [key, value === "true"];
      return [key, value !== "" && String(Number(value)) === value ? Number(value) : value];
    }),
  );

const STATES: Record<Delivery["state"], string> = {
  pending: tr("待验收", "Awaiting review"),
  accepted: tr("已通过", "Accepted"),
  rejected: tr("已退回", "Rejected"),
  withdrawn: tr("已撤回", "Withdrawn"),
};

export function DeliveryCard({ issue, delivery }: { issue: Issue; delivery: Delivery }) {
  const { data: me } = useRead("member.me", {});
  const mine = me?.id === delivery.by.member.id;
  const { review } = delivery;
  return (
    <article className={`delivery ${delivery.state}`} data-delivery={delivery.id}>
      <header>
        <Avatar member={delivery.by.member} />
        <b>{sessionName(delivery.by)}</b>
        <span className="state">{STATES[delivery.state]}</span>
        {delivery.answersChangedSince && (
          <span className="late">
            {tr("答复在交付后有变", "Answers changed after this delivery")}
          </span>
        )}
        <span className="grow" />
        <Time at={delivery.createdAt} />
      </header>
      <Markdown text={delivery.note} />
      {delivery.evidence.length > 0 && (
        <ul className="links">
          {delivery.evidence.map((link) => (
            <li key={`${link.title} ${link.url}`}>
              <ItemLink link={link} />
            </li>
          ))}
        </ul>
      )}
      {Object.keys(delivery.result).length > 0 && (
        <dl className="result">
          {Object.entries(delivery.result).map(([field, value]) => (
            <div key={field}>
              <dt>{field}</dt>
              <dd>{String(value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {delivery.state === "pending" ? (
        <div className="buttons">
          {mine ? (
            <button
              type="button"
              onClick={() =>
                void attempt(() => write("delivery.withdraw", { delivery: delivery.id }))
              }
            >
              {tr("撤回", "Withdraw")}
            </button>
          ) : (
            <>
              <button type="button" className="primary" onClick={() => accept(issue, delivery.id)}>
                {tr("通过", "Accept")}
              </button>
              <button type="button" onClick={() => reject(issue, delivery.id)}>
                {tr("退回", "Reject")}
              </button>
            </>
          )}
        </div>
      ) : (
        review?.note && (
          <div className="answer">
            {review.by && <Avatar member={review.by.member} />}
            <div className="grow">
              <Markdown text={review.note} />
            </div>
          </div>
        )
      )}
    </article>
  );
}
