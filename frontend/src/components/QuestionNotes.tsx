import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, type AttemptItem, type Note, type NoteKind } from "../api";
import { QuestionEditor } from "./QuestionEditor";

export const KIND_LABELS: Record<NoteKind, string> = {
  note: "Note",
  misleading: "Misleading or ambiguous",
  wrong_answer: "Wrong answer key",
  outdated: "Outdated",
  typo: "Typo or wording",
};
const PROBLEMS: NoteKind[] = ["misleading", "wrong_answer", "outdated", "typo"];

export const isOpenReport = (n: Note) => n.kind !== "note" && !n.resolvedAt;

/** Everything that shows notes refetches after a change. */
export function useRefreshNotes() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ["attempt"] });
    qc.invalidateQueries({ queryKey: ["notes"] });
    qc.invalidateQueries({ queryKey: ["note-count"] });
  };
}

/**
 * Your notes and problem reports on a question, a form to add one, and (once the answer is
 * shown) an editor to correct the question itself.
 */
export function QuestionNotes({
  item,
  notes,
  attemptId,
  canEdit,
  loadItem,
}: {
  item: AttemptItem;
  notes: Note[];
  attemptId?: string;
  /** Only once the answer is visible: editing shows the key. */
  canEdit: boolean;
  /** The full question, when `item` is only a preview. */
  loadItem?: () => Promise<AttemptItem>;
}) {
  const refresh = useRefreshNotes();
  const qc = useQueryClient();
  const [adding, setAdding] = useState<"note" | "problem" | null>(null);
  const [kind, setKind] = useState<NoteKind>("misleading");
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<AttemptItem | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const add = useMutation({
    mutationFn: () => api.addNote(item.id, { kind: adding === "note" ? "note" : kind, text, attemptId }),
    onSuccess: () => {
      setAdding(null);
      setText("");
      refresh();
    },
  });
  const update = useMutation({
    mutationFn: ({ id, resolved }: { id: string; resolved: boolean }) => api.updateNote(id, { resolved }),
    onSuccess: refresh,
  });
  const remove = useMutation({ mutationFn: (id: string) => api.deleteNote(id), onSuccess: refresh });
  const open = useMutation({
    mutationFn: async () => (loadItem ? loadItem() : item),
    onSuccess: (full) => {
      setSaved(null);
      setEditing(full);
    },
  });
  const error = add.error ?? update.error ?? remove.error ?? open.error;

  return (
    <section className="qnotes" aria-label="Your notes on this question">
      {notes.length > 0 && (
        <ul className="qnote-list">
          {notes.map((n) => (
            <li key={n.id} className={`qnote is-${n.kind} ${n.resolvedAt ? "is-resolved" : ""}`}>
              <span className="qnote-kind">
                {KIND_LABELS[n.kind]}
                {n.resolvedAt && ", fixed"}
              </span>
              {n.text && <span className="qnote-text">{n.text}</span>}
              <span className="qnote-actions">
                {n.kind !== "note" && (
                  <button
                    className="link"
                    onClick={() => update.mutate({ id: n.id, resolved: !n.resolvedAt })}
                    disabled={update.isPending}
                  >
                    {n.resolvedAt ? "Reopen" : "Mark fixed"}
                  </button>
                )}
                <button className="link" onClick={() => remove.mutate(n.id)} disabled={remove.isPending}>
                  Delete
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      {adding ? (
        <form
          className="qnote-form"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
        >
          {adding === "problem" && (
            <div className="seg" role="group" aria-label="Problem">
              {PROBLEMS.map((k) => (
                <button
                  key={k}
                  type="button"
                  className="btn quiet"
                  aria-pressed={kind === k}
                  onClick={() => setKind(k)}
                >
                  {KIND_LABELS[k]}
                </button>
              ))}
            </div>
          )}
          <textarea
            aria-label={adding === "note" ? "Note" : "What's wrong (optional)"}
            placeholder={adding === "note" ? "Something to remember about this question" : "What's wrong? (optional)"}
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={3}
            autoFocus
          />
          <div className="builder-row">
            <button className="btn primary" disabled={add.isPending || (adding === "note" && !text.trim())}>
              {adding === "note" ? "Save note" : "Report problem"}
            </button>
            <button type="button" className="btn quiet" onClick={() => setAdding(null)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        !editing && (
          <div className="qnote-buttons">
            <button className="btn quiet" onClick={() => setAdding("note")}>
              Add a note
            </button>
            <button className="btn quiet" onClick={() => setAdding("problem")}>
              Report a problem
            </button>
            {canEdit && !item.missing && (
              <button className="btn quiet" onClick={() => open.mutate()} disabled={open.isPending}>
                Edit question
              </button>
            )}
          </div>
        )
      )}

      {editing && (
        <QuestionEditor
          item={editing}
          openReports={notes.filter(isOpenReport)}
          onCancel={() => setEditing(null)}
          onSaved={(r) => {
            setEditing(null);
            const { responses, attempts } = r.regraded;
            setSaved(
              responses
                ? `Saved. Rescored ${responses} answer${responses === 1 ? "" : "s"} in ${attempts} quiz${attempts === 1 ? "" : "zes"}.`
                : "Saved to the pack file.",
            );
            refresh();
            qc.invalidateQueries({ queryKey: ["item", item.id] });
            qc.invalidateQueries({ queryKey: ["stats"] });
            qc.invalidateQueries({ queryKey: ["packs"] });
          }}
        />
      )}
      {saved && (
        <p className="muted note" role="status">
          {saved}
        </p>
      )}
      {error && <p className="error">{error.message}</p>}
    </section>
  );
}
