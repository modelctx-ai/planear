import { useState } from "react";
import type { Question } from "../../../src/contract/index.ts";
import { Composer } from "../common/composer.tsx";
import { Markdown, MarkdownLine } from "../common/markdown.tsx";
import { write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { Avatar, sessionName, Time } from "../ui/bits.tsx";
import { attempt } from "../ui/overlay.tsx";

/** 选项一点即答，也可以写文字。已答复的可以改答。 */
export function QuestionCard({ question }: { question: Question }) {
  const [editing, setEditing] = useState(false);
  const answer = question.answers.at(-1);
  const open = question.state === "open" || editing;
  const send = async (input: { option: number } | { text: string }) => {
    await write("question.answer", { question: question.id, ...input });
    setEditing(false);
  };
  return (
    <article className={`question ${question.state}`} data-question={question.id}>
      <header>
        <Avatar member={question.askedBy.member} />
        <b>{sessionName(question.askedBy)}</b>
        {question.addressee && (
          <span className="muted">
            {tr(`问 ${question.addressee.name}`, `asked ${question.addressee.name}`)}
          </span>
        )}
        <span className="grow" />
        <Time at={question.createdAt} />
      </header>
      <Markdown text={question.body} />
      {open ? (
        <>
          <div className="options">
            {question.options.map((option, index) => (
              <button
                key={option}
                type="button"
                className={index === question.recommended ? "recommended" : undefined}
                onClick={() => void attempt(() => send({ option: index }))}
              >
                <MarkdownLine text={option} />
                {index === question.recommended && (
                  <span className="muted">{tr("推荐", "Recommended")}</span>
                )}
              </button>
            ))}
          </div>
          <Composer label={tr("答复", "Answer")} send={(text) => send({ text })} />
        </>
      ) : question.state === "withdrawn" ? (
        <p className="muted">{tr("已撤回", "Withdrawn")}</p>
      ) : (
        answer && (
          <div className="answer">
            <Avatar member={answer.by} />
            <div className="grow">
              {answer.option !== null && (
                <b>
                  <MarkdownLine text={question.options[answer.option] ?? ""} />
                </b>
              )}
              {answer.text && <Markdown text={answer.text} />}
            </div>
            <button type="button" className="quiet" onClick={() => setEditing(true)}>
              {tr("改答", "Change answer")}
            </button>
          </div>
        )
      )}
    </article>
  );
}
