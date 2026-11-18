"use client";

import { DragEvent, useEffect, useState } from "react";
import { EMAIL_LABELS, EMAIL_STAGE, EmailKind, PipelineEntry, STAGES, STAGE_LABELS, Stage, emailDraft } from "../lib/pipeline";

export type BoardItem = {
  id: string;
  label: string;
  role: string;
  score: number;
  entry: PipelineEntry;
  reasons: string[];
  email?: string;
};

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** Small score dial used on the board and in the review queue. */
export function Dial({ score }: { score: number }) {
  return (
    <span className="dial" style={{ "--p": Math.max(0, Math.min(score, 100)) } as React.CSSProperties} aria-label={`Match score ${score}`}>
      <b>{Math.round(score)}</b>
    </span>
  );
}

/** A short celebratory burst when someone is hired. Purely decorative. */
function Burst() {
  return (
    <span className="burst" aria-hidden="true">
      {Array.from({ length: 12 }, (_, index) => <i key={index} style={{ "--a": `${index * 30}deg`, "--d": `${(index % 3) * 40}ms` } as React.CSSProperties} />)}
    </span>
  );
}

// --- Review queue: suggested rejections ------------------------------------------

export function ReviewQueue({ items, onConfirm, onKeep, onConfirmAll, onOpen }: {
  items: BoardItem[];
  onConfirm: (id: string) => void;
  onKeep: (id: string) => void;
  onConfirmAll: () => void;
  onOpen: (id: string) => void;
}) {
  if (!items.length) {
    return (
      <div className="queue-empty">
        <p>Nothing to review.</p>
        <span>No candidate matches the rejection rules in step 4, or you have already decided on each one.</span>
      </div>
    );
  }
  return (
    <div className="queue">
      <div className="queue-head">
        <p>
          {items.length} candidate{items.length === 1 ? " matches" : "s match"} your rejection rules. Lens only suggests: confirm to move them to Rejected, or keep them in the running.
        </p>
        <button type="button" className="ghost-danger" onClick={onConfirmAll}>Confirm all {items.length}</button>
      </div>
      <ul>
        {items.map((item, index) => (
          <li key={item.id} className="queue-item" style={{ animationDelay: `${index * 50}ms` }}>
            <Dial score={item.score} />
            <div className="queue-body">
              <button type="button" className="name-link" onClick={() => onOpen(item.id)}>{item.label}</button>
              <span className="queue-role">{item.role}</span>
              <ul className="reasons">{item.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
            </div>
            <div className="queue-actions">
              <button type="button" className="keep" onClick={() => onKeep(item.id)}>Keep</button>
              <button type="button" className="confirm" onClick={() => onConfirm(item.id)}>Confirm rejection</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

// --- Pipeline board ------------------------------------------------------------------

export function PipelineBoard({ items, onMove, onOpen }: {
  items: BoardItem[];
  onMove: (id: string, stage: Stage) => void;
  onOpen: (id: string) => void;
}) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<Stage | null>(null);
  const total = items.length || 1;

  const drop = (stage: Stage) => (event: DragEvent) => {
    event.preventDefault();
    const id = event.dataTransfer.getData("text/plain") || dragging;
    if (id) onMove(id, stage);
    setDragging(null);
    setOver(null);
  };

  return (
    <div className="board-wrap">
      <div className="funnel" role="img" aria-label={STAGES.map((stage) => `${STAGE_LABELS[stage]} ${items.filter((item) => item.entry.stage === stage).length}`).join(", ")}>
        {STAGES.map((stage) => {
          const count = items.filter((item) => item.entry.stage === stage).length;
          return <i key={stage} className={`f-${stage}`} style={{ flexGrow: count, flexBasis: count ? `${(count / total) * 100}%` : 0 }} title={`${STAGE_LABELS[stage]}: ${count}`} />;
        })}
      </div>
      <p className="board-hint">Drag a candidate to another stage, or use the arrows. Click a name for notes, rating and email drafts.</p>
      <div className="board">
        {STAGES.map((stage, stageIndex) => {
          const column = items.filter((item) => item.entry.stage === stage);
          return (
            <section
              key={stage}
              className={`column c-${stage}${over === stage ? " over" : ""}`}
              onDragOver={(event) => { event.preventDefault(); setOver(stage); }}
              onDragLeave={() => setOver((current) => (current === stage ? null : current))}
              onDrop={drop(stage)}
              aria-label={`${STAGE_LABELS[stage]}, ${column.length} candidate${column.length === 1 ? "" : "s"}`}
            >
              <h3><span className="stage-dot" />{STAGE_LABELS[stage]}<em>{column.length}</em></h3>
              <div className="column-body">
                {column.length === 0 && <p className="column-empty">Drop here</p>}
                {column.map((item) => (
                  <div
                    key={`${item.id}-${stage}`}
                    className={`chip${dragging === item.id ? " lifted" : ""}`}
                    draggable
                    onDragStart={(event) => { event.dataTransfer.setData("text/plain", item.id); event.dataTransfer.effectAllowed = "move"; setDragging(item.id); }}
                    onDragEnd={() => { setDragging(null); setOver(null); }}
                  >
                    {stage === "hired" && <Burst />}
                    <div className="chip-top">
                      <button type="button" className="name-link" onClick={() => onOpen(item.id)}>{item.label}</button>
                      <Dial score={item.score} />
                    </div>
                    <span className="chip-role">{item.role}</span>
                    {(item.entry.rating > 0 || item.entry.notes) && (
                      <span className="chip-meta">
                        {item.entry.rating > 0 && <span className="stars-sm" aria-label={`${item.entry.rating} of 5 stars`}>{"★".repeat(item.entry.rating)}</span>}
                        {item.entry.notes && <span title={item.entry.notes}>Has notes</span>}
                      </span>
                    )}
                    <div className="chip-move">
                      <button type="button" aria-label={`Move ${item.label} back to ${STAGE_LABELS[STAGES[stageIndex - 1]] ?? ""}`} disabled={stageIndex === 0} onClick={() => onMove(item.id, STAGES[stageIndex - 1])}>‹</button>
                      <button type="button" aria-label={`Move ${item.label} on to ${STAGE_LABELS[STAGES[stageIndex + 1]] ?? ""}`} disabled={stageIndex === STAGES.length - 1} onClick={() => onMove(item.id, STAGES[stageIndex + 1])}>›</button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

// --- Candidate panel: stage, rating, notes, emails, history ------------------------------

export function CandidatePanel({ item, onClose, onMove, onChange, onEmail, onOpenCv, blind }: {
  item: BoardItem;
  onClose: () => void;
  onMove: (stage: Stage) => void;
  onChange: (patch: Partial<Pick<PipelineEntry, "notes" | "rating">>, log?: string) => void;
  onEmail: (kind: EmailKind) => void;
  onOpenCv: () => void;
  blind: boolean;
}) {
  const [notes, setNotes] = useState(item.entry.notes);
  useEffect(() => setNotes(item.entry.notes), [item.id, item.entry.notes]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer panel-drawer" role="dialog" aria-modal="true" aria-label={`Pipeline for ${item.label}`} onClick={(event) => event.stopPropagation()}>
        <div className="drawer-head">
          <div>
            <h2>{item.label}</h2>
            <p>{item.role} · match score {item.score}</p>
          </div>
          <button type="button" className="close" aria-label="Close" onClick={onClose} autoFocus>×</button>
        </div>

        <h3>Stage</h3>
        <div className="stage-picker" role="radiogroup" aria-label="Stage">
          {STAGES.map((stage) => (
            <button key={stage} type="button" role="radio" aria-checked={item.entry.stage === stage} className={`sp-${stage}${item.entry.stage === stage ? " on" : ""}`} onClick={() => onMove(stage)}>
              {STAGE_LABELS[stage]}
            </button>
          ))}
        </div>
        {item.reasons.length > 0 && item.entry.stage !== "rejected" && (
          <p className="panel-reasons">Matches your rejection rules: {item.reasons.join("; ")}.{item.entry.kept ? " You chose to keep this candidate." : ""}</p>
        )}

        <h3>Rating</h3>
        <div className="stars" role="radiogroup" aria-label="Rating">
          {[1, 2, 3, 4, 5].map((value) => (
            <button key={value} type="button" role="radio" aria-checked={item.entry.rating === value} aria-label={`${value} star${value > 1 ? "s" : ""}`} className={value <= item.entry.rating ? "lit" : ""} onClick={() => onChange({ rating: item.entry.rating === value ? 0 : value }, item.entry.rating === value ? "Cleared rating" : `Rated ${value} of 5`)}>★</button>
          ))}
        </div>

        <h3>Interview notes</h3>
        <textarea className="notes" value={notes} onChange={(event) => setNotes(event.target.value)} onBlur={() => { if (notes !== item.entry.notes) onChange({ notes }, "Updated notes"); }} placeholder="What stood out? Questions to follow up?" />
        <p className="saved-hint">Saved in this browser when you click away.</p>

        <h3>Email drafts</h3>
        <div className="email-buttons">
          {(Object.keys(EMAIL_LABELS) as EmailKind[]).map((kind) => (
            <button key={kind} type="button" className={`email-${kind}`} onClick={() => onEmail(kind)}>{EMAIL_LABELS[kind]}</button>
          ))}
          <button type="button" className="email-cv" onClick={onOpenCv}>View CV</button>
        </div>
        {blind && <p className="saved-hint">Blind screening is on, so drafts use the anonymous label and no email address.</p>}

        <h3>Activity</h3>
        {item.entry.history.length === 0
          ? <p className="saved-hint">No activity yet. Moves, ratings and notes are recorded here.</p>
          : (
            <ol className="history">
              {item.entry.history.map((entry, index) => <li key={`${entry.at}-${index}`}><time dateTime={entry.at}>{when(entry.at)}</time>{entry.text}</li>)}
            </ol>
          )}
      </aside>
    </div>
  );
}

// --- Email draft -----------------------------------------------------------------------

export function EmailComposer({ kind, item, role, onClose, onSent }: {
  kind: EmailKind;
  item: BoardItem;
  role: string;
  onClose: () => void;
  onSent: (moveTo: Stage | null) => void;
}) {
  const draft = emailDraft(kind, { name: item.label, role });
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
  const [alsoMove, setAlsoMove] = useState(item.entry.stage !== EMAIL_STAGE[kind]);
  const [copied, setCopied] = useState(false);
  const target = EMAIL_STAGE[kind];

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`Subject: ${subject}\n\n${body}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard blocked: the text stays selectable */
    }
  };
  const mailto = `mailto:${item.email ?? ""}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={EMAIL_LABELS[kind]} onClick={(event) => event.stopPropagation()}>
        <div className="drawer-head">
          <div>
            <h2>{EMAIL_LABELS[kind]}</h2>
            <p>To {item.label}{item.email ? ` <${item.email}>` : ""}</p>
          </div>
          <button type="button" className="close" aria-label="Close" onClick={onClose} autoFocus>×</button>
        </div>
        <label className="m-field">Subject<input value={subject} onChange={(event) => setSubject(event.target.value)} /></label>
        <label className="m-field">Message<textarea value={body} onChange={(event) => setBody(event.target.value)} /></label>
        {item.entry.stage !== target && (
          <label className="m-check"><input type="checkbox" checked={alsoMove} onChange={(event) => setAlsoMove(event.target.checked)} /> Also move to {STAGE_LABELS[target]}</label>
        )}
        <div className="m-actions">
          <button type="button" className="m-copy" onClick={copy}>{copied ? "Copied" : "Copy text"}</button>
          <a className="m-send" href={mailto} onClick={() => onSent(alsoMove && item.entry.stage !== target ? target : null)}>Open in email app</a>
        </div>
        {item.email?.endsWith("@example.com") && <p className="saved-hint">Demo addresses use example.com, so nothing is actually delivered.</p>}
      </div>
    </div>
  );
}

export function Toast({ text }: { text: string }) {
  return text ? <div className="toast" role="status">{text}</div> : null;
}
