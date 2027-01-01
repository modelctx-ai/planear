import { diffWords } from "diff";
import { useState } from "react";
import type { MemberRef, TextRevision } from "../../../src/contract/index.ts";
import { read } from "../lib/api.ts";
import { language, REGION, tr } from "../lib/i18n.ts";
import { Avatar } from "../ui/bits.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { openDialog, toast } from "../ui/overlay.tsx";

interface Version {
  title: string | null;
  body: string;
  by: MemberRef | null;
  at: string;
}
interface Subject {
  id: string;
  heading: string;
  /** 现在的内容。没有标题的正文不给标题。 */
  title?: string;
  body: string;
  /** 第一版由谁、何时写成。起初为空的正文不给，也就不列第一版。 */
  creator?: MemberRef;
  createdAt?: string;
  restore: (version: { title: string | null; body: string }) => Promise<unknown>;
}

/** 各版由谁、何时写成，最近的在前。旧文只记了被谁替换，写它的人在更早的一条上。 */
function versionsOf(subject: Subject, revisions: TextRevision[]): Version[] {
  const texts = [{ title: subject.title ?? null, body: subject.body }, ...revisions];
  if (!subject.creator) texts.pop();
  return texts.map(({ title, body }, index) => {
    const written = revisions[index];
    return {
      title,
      body,
      by: (written ? written.by?.member : subject.creator) ?? null,
      at: written?.replacedAt ?? subject.createdAt ?? "",
    };
  });
}

const segmenter = new Intl.Segmenter(language, { granularity: "word" });

/** 与上一版的差异，增加的为 ins，删除的为 del。 */
function Changes({ before, after }: { before: string; after: string }) {
  let at = 0;
  return diffWords(before, after, { intlSegmenter: segmenter }).map(({ value, added, removed }) => {
    const Tag = added ? "ins" : removed ? "del" : "span";
    at += 1;
    return <Tag key={at}>{value}</Tag>;
  });
}

function Versions({ subject, versions }: { subject: Subject; versions: Version[] }) {
  const [index, setIndex] = useState(0);
  const shown = versions[index];
  const before = versions[index + 1];
  if (!shown) return null;
  const step = (by: 1 | -1) => setIndex(Math.min(versions.length - 1, Math.max(0, index + by)));
  return (
    <Dialog
      title={subject.heading}
      className="versions"
      ready={index > 0}
      submit={tr("恢复此版本", "Restore this version")}
      onSubmit={() => subject.restore(shown)}
      keys={{ ArrowDown: () => step(1), ArrowUp: () => step(-1) }}
    >
      <div className="versions-list">
        {versions.map((version, position) => (
          <button
            key={version.at}
            type="button"
            className="option"
            aria-pressed={position === index}
            {...(position === 0 && { "data-focus": true })}
            onClick={() => setIndex(position)}
          >
            <Avatar member={version.by} />
            <span className="grow truncate">{version.by?.name}</span>
            <time dateTime={version.at}>
              {new Date(version.at).toLocaleString(REGION, {
                month: "numeric",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </time>
          </button>
        ))}
      </div>
      <div className="versions-text">
        {shown.title !== null && (
          <h3>
            <Changes before={before?.title ?? shown.title} after={shown.title} />
          </h3>
        )}
        <Changes before={before?.body ?? shown.body} after={shown.body} />
      </div>
    </Dialog>
  );
}

/** 历史版本，逐版看改了什么，可恢复。 */
export async function openVersions(subject: Subject) {
  const revisions = await read("text.revisions", { id: subject.id });
  if (!revisions.length) return toast(tr("还没有编辑过", "No edits yet"));
  openDialog(<Versions subject={subject} versions={versionsOf(subject, revisions)} />);
}
