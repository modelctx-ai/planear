import { Check } from "lucide-react";
import { useRef, useState } from "react";
import type { Issue, Question } from "../../../src/contract/index.ts";
import { Composer } from "../common/composer.tsx";
import { Markdown, MarkdownLine } from "../common/markdown.tsx";
import { write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { Avatar, sessionName, Time } from "../ui/bits.tsx";
import { useKeys } from "../ui/keys.ts";
import { attempt, toast } from "../ui/overlay.tsx";
import { copyPrompt } from "./start.tsx";

async function answerQuestion(question: Question, input: { option?: number; text?: string }) {
  const { issue } = await write("question.answer", { question: question.id, ...input });
  // 已有会话在做的，它自己会读到答复。
  const idle = !issue.claim && issue.phase === "todo";
  toast(
    tr(`已答复，${issue.identifier} 可继续`, `Answered. ${issue.identifier} can continue`),
    false,
    ...(idle
      ? [{ label: tr("复制开工指令", "Copy prompt"), run: () => copyPrompt(issue as Issue) }]
      : []),
  );
}

/** 选项一点即答，写了文字的一并提交。keyed 时数字键直接选。 */
export function QuestionCard({ question, keyed = false }: { question: Question; keyed?: boolean }) {
  const box = useRef<HTMLElement>(null);
  const [editing, setEditing] = useState(false);
  const open = question.state === "open" || editing;
  const send = async (input: { option?: number; text?: string }) => {
    await answerQuestion(question, input);
    setEditing(false);
  };
  const choose = (option: number) => {
    const text = box.current?.querySelector("textarea")?.value.trim();
    void attempt(() => send({ option, ...(text && { text }) }));
  };
  useKeys(
    keyed
      ? Object.fromEntries(
          question.options.map((_, index) => [String(index + 1), () => choose(index)]),
        )
      : {},
  );
  const tall = question.options.some((option) => option.length > 24 || option.includes("\n"));
  const header = (
    <>
      <Avatar member={question.askedBy.member} />
      <b>{sessionName(question.askedBy)}</b>
      {question.addressee && (
        <span className="muted">
          {tr(`问 ${question.addressee.name}`, `asked ${question.addressee.name}`)}
        </span>
      )}
      <span className="grow" />
      <Time at={question.createdAt} />
    </>
  );
  if (open) {
    return (
      <article ref={box} className="question open" data-question={question.id}>
        <header>{header}</header>
        <Markdown text={question.body} />
        {question.options.length > 0 && (
          <div className={tall ? "options tall" : "options"}>
            {question.options.map((option, index) => (
              <button
                key={option}
                type="button"
                className={index === question.recommended ? "recommended" : undefined}
                onClick={() => choose(index)}
              >
                {keyed && <kbd aria-hidden>{index + 1}</kbd>}
                <MarkdownLine text={option} />
                {index === question.recommended && (
                  <span className="muted">{tr("推荐", "Recommended")}</span>
                )}
              </button>
            ))}
          </div>
        )}
        <Composer label={tr("答复", "Answer")} send={(text) => send({ text })} />
      </article>
    );
  }
  const answer = question.answers.at(-1);
  const chosen = answer?.option == null ? null : (question.options[answer.option] ?? null);
  return (
    <details className="question" data-question={question.id}>
      <summary>
        {answer ? <Check className="muted" /> : null}
        <span className="truncate">
          <MarkdownLine text={question.body} />
        </span>
        <span className="muted truncate">
          {answer ? <MarkdownLine text={chosen ?? answer.text ?? ""} /> : tr("已撤回", "Withdrawn")}
        </span>
      </summary>
      <header>{header}</header>
      <Markdown text={question.body} />
      {question.answers.map((each) => {
        const option = each.option === null ? null : question.options[each.option];
        const body = (
          <>
            {option && (
              <b>
                <MarkdownLine text={option} />
              </b>
            )}
            {each.text && <Markdown text={each.text} />}
          </>
        );
        return (
          <div className="answer" key={each.version}>
            <Avatar member={each.by} />
            <div className="grow">{each === answer ? body : <del>{body}</del>}</div>
            {each === answer && (
              <button type="button" className="quiet" onClick={() => setEditing(true)}>
                {tr("改答", "Change answer")}
              </button>
            )}
          </div>
        );
      })}
    </details>
  );
}
