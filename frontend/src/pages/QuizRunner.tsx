import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import { api, type Attempt, type AttemptEntry, type Confidence, type ResponseIn } from "../api";
import { Bubbles, marksFor } from "../components/Bubbles";
import { CONFIDENCE_KEYS, ConfidencePicker } from "../components/Confidence";
import { Feedback } from "../components/Feedback";
import { TutorHelp } from "../components/Tutor";
import { Markdown } from "../components/Markdown";
import { QuestionNotes } from "../components/QuestionNotes";
import { Timer } from "../components/Timer";

export function QuizRunner() {
  const { id = "" } = useParams();
  const attempt = useQuery({ queryKey: ["attempt", id], queryFn: () => api.attempt(id) });

  if (attempt.isPending) return <p className="page muted">Loading quiz…</p>;
  if (attempt.error) return <p className="page error">{attempt.error.message}</p>;
  if (attempt.data.submittedAt) return <Navigate to={`/attempt/${id}/review`} replace />;
  return <Runner attempt={attempt.data} />;
}

function firstOpenIndex(a: Attempt) {
  const i = a.items.findIndex((e) => !e.response?.answered);
  return i === -1 ? 0 : i;
}

function Runner({ attempt }: { attempt: Attempt }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const isExam = attempt.mode === "exam";
  const [index, setIndex] = useState(() => firstOpenIndex(attempt));
  const [drafts, setDrafts] = useState<Record<string, string[]>>({});
  const [sureness, setSureness] = useState<Record<string, Confidence>>({});
  // "submit": the normal end of an exam. "early": stop now and score only what's answered.
  const [confirming, setConfirming] = useState<null | "submit" | "early">(null);
  const shownAt = useRef(Date.now());
  const checking = useRef<string | null>(null); // question whose practice answer is being saved

  const entry = attempt.items[index];
  const item = entry.item;
  const saved = entry.response?.choiceIds ?? [];
  const selected = drafts[item.id] ?? saved;
  const confidence = sureness[item.id] ?? (entry.response?.confidence as Confidence | null) ?? null;
  const revealed = !!entry.revealed;
  const multi = item.type === "mcq_multi";
  const isLast = index === attempt.items.length - 1;
  const paused = !!attempt.pausedAt;

  useEffect(() => {
    shownAt.current = Date.now();
  }, [index]);

  // Time spent paused isn't time spent on the question.
  useEffect(() => {
    if (!paused) return;
    const spent = Date.now() - shownAt.current;
    return () => {
      shownAt.current = Date.now() - spent;
    };
  }, [paused]);

  const putEntry = useCallback(
    (e: AttemptEntry) =>
      qc.setQueryData<Attempt>(["attempt", attempt.id], (old) =>
        old && { ...old, items: old.items.map((x) => (x.item.id === e.item.id ? e : x)) },
      ),
    [qc, attempt.id],
  );

  const save = useMutation({
    scope: { id: `attempt-${attempt.id}` }, // run saves in order, never in parallel
    mutationFn: ({ itemId, body }: { itemId: string; body: ResponseIn }) =>
      api.saveResponse(attempt.id, itemId, body),
    onSuccess: (e, { body }) => {
      putEntry(e);
      // Drop the local pick only once that pick is saved: a flag or a confidence rating doesn't save it.
      setDrafts((d) => {
        if (!body.choiceIds || d[e.item.id]?.join() !== body.choiceIds.join()) return d;
        const { [e.item.id]: _saved, ...rest } = d;
        return rest;
      });
    },
    onSettled: (_e, _err, { itemId, body }) => {
      if (body.choiceIds && checking.current === itemId) checking.current = null;
    },
    onError: () => qc.invalidateQueries({ queryKey: ["attempt", attempt.id] }), // e.g. time ran out
  });

  const submit = useMutation({
    scope: { id: `attempt-${attempt.id}` }, // after any answer still being saved
    mutationFn: (early: boolean) => api.submit(attempt.id, early),
    onSuccess: (a) => {
      qc.setQueryData(["attempt", attempt.id], a);
      qc.invalidateQueries({ queryKey: ["packs"] });
      qc.invalidateQueries({ queryKey: ["due-questions"] });
      qc.invalidateQueries({ queryKey: ["stats"] });
      navigate(`/attempt/${attempt.id}/review`, { replace: true });
    },
  });

  const pause = useMutation({
    scope: { id: `attempt-${attempt.id}` },
    mutationFn: (stop: boolean) => (stop ? api.pause(attempt.id) : api.resume(attempt.id)),
    onSuccess: (a) => qc.setQueryData(["attempt", attempt.id], a),
    onError: () => qc.invalidateQueries({ queryKey: ["attempt", attempt.id] }),
  });

  const discard = useMutation({
    mutationFn: () => api.deleteAttempt(attempt.id),
    onSuccess: () => {
      qc.removeQueries({ queryKey: ["attempt", attempt.id] });
      qc.invalidateQueries({ queryKey: ["packs"] });
      navigate("/", { replace: true });
    },
  });

  const elapsed = () => {
    const ms = Date.now() - shownAt.current;
    shownAt.current = Date.now();
    return ms;
  };

  const toggle = (choiceId: string) => {
    if (revealed) return;
    const next = multi
      ? selected.includes(choiceId)
        ? selected.filter((c) => c !== choiceId)
        : [...selected, choiceId].sort()
      : [choiceId];
    if (isExam) {
      // Exam answers save as you go and can be changed until you submit.
      setDrafts((d) => ({ ...d, [item.id]: next }));
      save.mutate({ itemId: item.id, body: { choiceIds: next, timeMs: elapsed() } });
    } else {
      setDrafts((d) => ({ ...d, [item.id]: next }));
    }
  };

  const check = () => {
    if (!selected.length || revealed || checking.current === item.id) return; // e.g. Enter pressed twice
    checking.current = item.id;
    save.mutate({
      itemId: item.id,
      body: { choiceIds: selected, timeMs: elapsed(), ...(confidence ? { confidence } : {}) },
    });
  };

  const rate = (c: Confidence) => {
    if (revealed) return;
    setSureness((s) => ({ ...s, [item.id]: c }));
    // Exam answers save as you go; in practice the rating goes with "Check answer".
    if (isExam) save.mutate({ itemId: item.id, body: { confidence: c } });
  };

  const go = (i: number) => setIndex(Math.max(0, Math.min(attempt.items.length - 1, i)));
  const flag = () => save.mutate({ itemId: item.id, body: { flagged: !entry.response?.flagged } });

  const primary = () => {
    if (isExam) return isLast ? setConfirming("submit") : go(index + 1);
    if (!revealed) return check();
    return isLast ? submit.mutate(false) : go(index + 1);
  };

  // Keyboard: letters/numbers pick choices, Enter continues, F flags, arrows move (exam).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      // Typing a note or a correction must not pick answers or move on.
      // A clicked choice is an input too, but there shortcuts still work, except the arrows: those
      // already move between the choices.
      const onChoice = t.tagName === "INPUT" && !!t.closest(".bubbles") && !e.key.startsWith("Arrow");
      if (!onChoice && ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (paused || confirming) return; // the dialog's own buttons handle keys
      const choices = item.choices ?? [];
      const key = e.key.toUpperCase();
      const byLetter = choices.find((c) => c.id === key);
      const byNumber = /^[1-9]$/.test(e.key) ? choices[Number(e.key) - 1] : undefined;
      if (byLetter || byNumber) {
        e.preventDefault();
        toggle((byLetter ?? byNumber)!.id);
      } else if (CONFIDENCE_KEYS[key]) {
        rate(CONFIDENCE_KEYS[key]);
      } else if (e.key === "Enter" && (t.tagName !== "BUTTON" || t.classList.contains("confidence-opt"))) {
        e.preventDefault();
        primary();
      } else if (key === "F") {
        flag();
      } else if (isExam && e.key === "ArrowRight") {
        go(index + 1);
      } else if (isExam && e.key === "ArrowLeft") {
        go(index - 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const answeredCount = attempt.items.filter((e) => e.response?.answered).length;
  const flaggedCount = attempt.items.filter((e) => e.response?.flagged).length;
  const marks = useMemo(
    () => (revealed && item.choices ? marksFor(item.choices, saved, item.answer?.choiceIds ?? []) : undefined),
    [revealed, item, saved],
  );

  return (
    <div className={`page runner ${isExam ? "is-exam" : "is-practice"}`}>
      <header className="runner-head">
        <div>
          <h1>{attempt.name}</h1>
          <p className="muted">
            {isExam ? "Timed exam. Answers are checked when you submit." : "Practice. Each answer is checked as you go."}
          </p>
        </div>
        {isExam && attempt.deadlineAt && (
          <div className="runner-clock">
            <Timer
              deadline={attempt.deadlineAt}
              serverTime={attempt.serverTime}
              pausedAt={attempt.pausedAt}
              onExpire={() => qc.invalidateQueries({ queryKey: ["attempt", attempt.id] })}
            />
            <div className="runner-clock-actions">
              <button className="btn quiet" onClick={() => pause.mutate(true)} disabled={paused || pause.isPending}>
                Pause
              </button>
              <button className="btn quiet" onClick={() => setConfirming("early")} disabled={submit.isPending}>
                End early
              </button>
            </div>
          </div>
        )}
      </header>

      {paused && (
        <div className="confirm" role="dialog" aria-modal="true" aria-labelledby="paused-title">
          <div className="confirm-box">
            <h2 id="paused-title">Exam paused</h2>
            <p>
              The clock has stopped and the questions are hidden until you resume. {answeredCount} of {attempt.total}{" "}
              answered so far.
            </p>
            <div className="question-actions">
              <button className="btn" onClick={() => setConfirming("early")}>
                End early
              </button>
              <button className="btn primary" onClick={() => pause.mutate(false)} disabled={pause.isPending} autoFocus>
                Resume
              </button>
            </div>
            {pause.error && <p className="error">{pause.error.message}</p>}
          </div>
        </div>
      )}

      {/* Questions stay hidden while paused, so a pause can't buy thinking time. */}
      {!paused && (
      <div className="runner-body">
        <nav className="sheet" aria-label="Questions">
          <p className="sheet-label">
            {answeredCount} of {attempt.total} answered
            {flaggedCount > 0 && `, ${flaggedCount} flagged`}
          </p>
          <ol>
            {attempt.items.map((e, i) => {
              const state = !e.revealed
                ? e.response?.answered
                  ? "answered"
                  : "open"
                : e.response?.correct
                  ? "correct"
                  : "wrong";
              return (
                <li key={e.item.id}>
                  <button
                    className={`sheet-cell is-${state} ${i === index ? "is-current" : ""} ${e.response?.flagged ? "is-flagged" : ""}`}
                    aria-current={i === index ? "step" : undefined}
                    aria-label={`Question ${i + 1}, ${state}${e.response?.flagged ? ", flagged" : ""}`}
                    onClick={() => go(i)}
                    disabled={!isExam && !e.revealed && i > firstOpenIndex(attempt)}
                  >
                    {i + 1}
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        <article className="question">
          <p className="question-meta">
            Question {index + 1} of {attempt.total}
            {multi && `. Choose ${entry.chooseCount ?? "all that apply"}.`}
            {entry.response?.flagged && <span className="flag-note"> Flagged for review</span>}
          </p>
          {item.missing ? (
            <p className="error">This question was removed from its pack after the quiz started.</p>
          ) : (
            <>
              <Markdown className="prompt">{item.prompt}</Markdown>
              {item.choices && (
                <Bubbles
                  name={`q-${item.id}`}
                  choices={item.choices}
                  selected={selected}
                  multi={multi}
                  disabled={revealed}
                  marks={marks}
                  rationales={revealed ? item.choiceRationales : undefined}
                  onToggle={toggle}
                />
              )}
              <ConfidencePicker value={confidence} onChange={rate} disabled={revealed} />
              {revealed && !isExam && (
                <Feedback item={item} correct={entry.response?.correct ?? false}>
                  <TutorHelp key={item.id} attemptId={attempt.id} item={item} response={entry.response} />
                </Feedback>
              )}
            </>
          )}

          {save.error && <p className="error">{save.error.message}</p>}

          {!item.missing && (
            <QuestionNotes
              key={item.id}
              item={item}
              notes={entry.notes ?? []}
              attemptId={attempt.id}
              canEdit={revealed && !isExam}
            />
          )}

          <div className="question-actions">
            {isExam && (
              <button className="btn" onClick={() => go(index - 1)} disabled={index === 0}>
                Previous
              </button>
            )}
            <button className="btn quiet" onClick={flag} aria-pressed={!!entry.response?.flagged}>
              {entry.response?.flagged ? "Unflag" : "Flag for review"}
            </button>
            <button
              className="btn primary"
              onClick={primary}
              disabled={(!isExam && !revealed && !selected.length) || save.isPending || submit.isPending}
            >
              {isExam
                ? isLast
                  ? "Review and submit"
                  : "Next question"
                : !revealed
                  ? "Check answer"
                  : isLast
                    ? "Finish and see results"
                    : "Next question"}
            </button>
          </div>
          <p className="hint muted">
            Keys: A–{item.choices?.at(-1)?.id ?? "D"} to choose, G/U/S for guessing, unsure or sure, Enter to {isExam ? "move on" : "check and continue"}, F
            to flag{isExam && ", arrows to move"}.
          </p>
        </article>
      </div>
      )}

      {confirming === "early" && (
        <div className="confirm" role="dialog" aria-modal="true" aria-labelledby="early-title">
          <div className="confirm-box">
            <h2 id="early-title">End the exam now?</h2>
            {answeredCount > 0 ? (
              <p>
                Only the {answeredCount === 1 ? "question" : `${answeredCount} questions`} you answered will be scored
                and reviewed. The {attempt.total - answeredCount} you haven't answered are dropped and won't count as
                wrong.
              </p>
            ) : (
              <p>You haven't answered any questions, so there's nothing to score. Ending now discards this exam.</p>
            )}
            <div className="question-actions">
              <button className="btn" onClick={() => setConfirming(null)} autoFocus>
                Keep working
              </button>
              {answeredCount > 0 ? (
                <button className="btn primary" onClick={() => submit.mutate(true)} disabled={submit.isPending}>
                  End and see results
                </button>
              ) : (
                <button className="btn primary" onClick={() => discard.mutate()} disabled={discard.isPending}>
                  Discard exam
                </button>
              )}
            </div>
            {(submit.error ?? discard.error) && <p className="error">{(submit.error ?? discard.error)!.message}</p>}
          </div>
        </div>
      )}

      {(confirming === "submit" || (isExam && submit.isPending && confirming !== "early")) && (
        <div className="confirm" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
          <div className="confirm-box">
            <h2 id="confirm-title">Submit this exam?</h2>
            <p>
              {attempt.total - answeredCount > 0
                ? `${attempt.total - answeredCount} question${attempt.total - answeredCount === 1 ? " is" : "s are"} unanswered and will count as wrong.`
                : "Every question has an answer."}
              {flaggedCount > 0 && ` ${flaggedCount} ${flaggedCount === 1 ? "is" : "are"} flagged for review.`}
            </p>
            <div className="question-actions">
              <button className="btn" onClick={() => setConfirming(null)} autoFocus>
                Keep working
              </button>
              <button className="btn primary" onClick={() => submit.mutate(false)} disabled={submit.isPending}>
                Submit exam
              </button>
            </div>
            {submit.error && <p className="error">{submit.error.message}</p>}
          </div>
        </div>
      )}

      {!isExam && (
        <p className="runner-foot">
          <button className="link" onClick={() => submit.mutate(false)} disabled={submit.isPending}>
            End practice now and see results
          </button>
        </p>
      )}
    </div>
  );
}
