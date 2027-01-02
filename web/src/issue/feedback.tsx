import type { Feedback, IssueDetail } from "../../../src/contract/index.ts";
import { Markdown } from "../common/markdown.tsx";
import { tr } from "../lib/i18n.ts";
import { Avatar, sessionName, Time } from "../ui/bits.tsx";

const errorsOf = ({ calls }: Feedback) => calls.filter((call) => call.error);

/** 各会话对 Signal 的反馈。首次的文字已是标题和描述，只有它而又没有报错时不必再列。 */
export function FeedbackList({ issue }: { issue: IssueDetail }) {
  const { feedback } = issue;
  if (feedback.length < 2 && !feedback.some((one) => errorsOf(one).length)) return null;
  return (
    <>
      <h2>{tr("反馈", "Feedback")}</h2>
      {feedback.map((one) => (
        <article key={one.id} className="delivery" data-feedback={one.id}>
          <header>
            <Avatar member={one.by.member} />
            <b>{sessionName(one.by)}</b>
            <span className="grow" />
            <Time at={one.at} />
          </header>
          {one.problem !== issue.title && <p className="problem">{one.problem}</p>}
          {one.suggestion !== issue.description && <Markdown text={one.suggestion} />}
          {errorsOf(one).map((call) => (
            <p key={`${call.at} ${call.operation} ${call.input}`} className="failed-call">
              <code>{call.operation}</code> {call.error}
            </p>
          ))}
        </article>
      ))}
    </>
  );
}
