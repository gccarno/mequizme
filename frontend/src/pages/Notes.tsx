import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api, type ListedNote } from "../api";
import { Markdown } from "../components/Markdown";
import { QuestionNotes } from "../components/QuestionNotes";

type Show = "open" | "all";

/** Questions you've reported as misleading, wrong or outdated, plus all your notes. */
export function Notes() {
  const [show, setShow] = useState<Show>("open");
  const notes = useQuery({ queryKey: ["notes", show], queryFn: () => api.notes(show) });
  const count = useQuery({ queryKey: ["note-count"], queryFn: api.noteCount });

  const byItem = new Map<string, ListedNote[]>();
  for (const n of notes.data ?? []) byItem.set(n.item.id, [...(byItem.get(n.item.id) ?? []), n]);

  return (
    <div className="page notes-page">
      <h1>Question notes</h1>
      <p className="muted">
        Report a misleading or wrong question while you take a quiz or review your answers. Fix it here or on the
        review page: changes go to the pack file, and fixing an answer key rescores your past answers.
      </p>
      <div className="filters" role="tablist" aria-label="Show">
        {(
          [
            ["open", `Open reports (${count.data?.open ?? 0})`],
            ["all", "All notes and reports"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            role="tab"
            aria-selected={show === key}
            className={`tab ${show === key ? "is-active" : ""}`}
            onClick={() => setShow(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {notes.isPending && <p className="muted">Loading…</p>}
      {notes.error && <p className="error">{notes.error.message}</p>}
      {notes.data && byItem.size === 0 && (
        <p className="muted">
          {show === "open" ? (
            <>
              No open reports. Use <strong>Report a problem</strong> under any question in a quiz.
            </>
          ) : (
            "No notes yet."
          )}
        </p>
      )}
      <ol className="review-list">
        {[...byItem.values()].map((list) => {
          const item = list[0].item;
          return (
            <li key={item.id} className="review-item">
              <p className="question-meta">{item.missing ? "Removed question" : item.packName}</p>
              {item.missing ? (
                <p className="error">This question was removed from its pack.</p>
              ) : (
                <>
                  <Markdown className="prompt">{item.prompt ?? ""}</Markdown>
                  {list.some((n) => n.attemptId) && (
                    <p className="muted note">
                      From <Link to={`/attempt/${list.find((n) => n.attemptId)!.attemptId}/review`}>this quiz</Link>
                    </p>
                  )}
                  <QuestionNotes
                    item={{ id: item.id, type: "mcq_single", prompt: item.prompt ?? "", answer: {} }}
                    notes={list}
                    canEdit
                    loadItem={() => api.item(item.id)}
                  />
                </>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
