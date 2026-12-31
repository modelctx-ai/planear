import type { Delivery, Issue } from "../../src/contract/index.ts";
import { accept, reject } from "./actions.tsx";
import { useRead, write } from "./api.ts";
import { Avatar, Markdown, sessionName, Time } from "./bits.tsx";
import { tr } from "./i18n.ts";
import { attempt } from "./ui.tsx";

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
              <a href={link.url} target="_blank" rel="noreferrer">
                {link.title}
              </a>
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
