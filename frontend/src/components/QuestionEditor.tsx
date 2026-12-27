import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { api, type AttemptItem, type ItemEdit, type ItemEditResult, type Note } from "../api";

const CHOICE_TYPES = new Set(["mcq_single", "mcq_multi", "true_false"]);

/** Correct a question in place: wording, choices, answer key, explanation, why each choice is wrong. */
export function QuestionEditor({
  item,
  openReports,
  onSaved,
  onCancel,
}: {
  item: AttemptItem;
  openReports: Note[];
  onSaved: (r: ItemEditResult) => void;
  onCancel: () => void;
}) {
  const hasChoices = CHOICE_TYPES.has(item.type) && !!item.choices;
  const multi = item.type === "mcq_multi";
  const [prompt, setPrompt] = useState(item.prompt);
  const [choices, setChoices] = useState(() => (item.choices ?? []).map((c) => ({ id: c.id, text: c.text })));
  const [key, setKey] = useState<string[]>(item.answer?.choiceIds ?? []);
  const [answerText, setAnswerText] = useState(item.answer?.text ?? "");
  const [explanation, setExplanation] = useState(item.explanation ?? "");
  const [rationales, setRationales] = useState<Record<string, string>>(item.choiceRationales ?? {});
  const [resolve, setResolve] = useState(true);

  const keyChanged = [...key].sort().join() !== [...(item.answer?.choiceIds ?? [])].sort().join();
  const valid =
    prompt.trim() !== "" &&
    (hasChoices ? key.length > 0 && choices.every((c) => c.text.trim()) : answerText.trim() !== "");

  const save = useMutation({
    mutationFn: () => {
      const body: ItemEdit = { prompt, explanation };
      if (hasChoices) {
        body.choices = choices;
        body.answer = { choiceIds: key };
        body.choiceRationales = Object.fromEntries(Object.entries(rationales).filter(([, v]) => v.trim()));
      } else if (answerText !== (item.answer?.text ?? "")) {
        body.answer = { text: answerText, ...(item.answer?.accepted ? { accepted: item.answer.accepted } : {}) };
      }
      if (resolve && openReports.length) body.resolveNotes = openReports.map((n) => n.id);
      return api.editItem(item.id, body);
    },
    onSuccess: onSaved,
  });

  const toggleKey = (id: string) =>
    setKey((k) => (multi ? (k.includes(id) ? k.filter((x) => x !== id) : [...k, id].sort()) : [id]));

  return (
    <form
      className="qeditor"
      aria-label="Edit question"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) save.mutate();
      }}
    >
      <label className="field">
        <span>Question</span>
        <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={4} />
      </label>

      {hasChoices ? (
        <fieldset className="field">
          <legend>
            Choices. Tick the {multi ? "correct ones" : "correct one"}, and say why each wrong one is wrong.
          </legend>
          {choices.map((c, n) => (
            <div key={c.id} className="qeditor-choice">
              <label className="qeditor-key">
                <input
                  type={multi ? "checkbox" : "radio"}
                  name={`key-${item.id}`}
                  checked={key.includes(c.id)}
                  onChange={() => toggleKey(c.id)}
                  aria-label={`${c.id} is correct`}
                />
                {c.id}
              </label>
              <div className="qeditor-texts">
                <input
                  value={c.text}
                  aria-label={`Choice ${c.id}`}
                  disabled={item.type === "true_false"}
                  onChange={(e) =>
                    setChoices((cs) => cs.map((x, i) => (i === n ? { ...x, text: e.target.value } : x)))
                  }
                />
                <input
                  value={rationales[c.id] ?? ""}
                  placeholder={key.includes(c.id) ? "Why it's right (optional)" : "Why it's wrong (optional)"}
                  aria-label={`Why ${c.id}`}
                  onChange={(e) => setRationales((r) => ({ ...r, [c.id]: e.target.value }))}
                />
              </div>
            </div>
          ))}
        </fieldset>
      ) : (
        <label className="field">
          <span>Answer</span>
          <textarea value={answerText} onChange={(e) => setAnswerText(e.target.value)} rows={2} />
        </label>
      )}

      <label className="field">
        <span>Explanation</span>
        <textarea value={explanation} onChange={(e) => setExplanation(e.target.value)} rows={4} />
      </label>

      {keyChanged && (
        <p className="muted note">Changing the answer key rescores the answers you've already given to this question.</p>
      )}
      {openReports.length > 0 && (
        <label className="check">
          <input type="checkbox" checked={resolve} onChange={(e) => setResolve(e.target.checked)} />
          Mark {openReports.length === 1 ? "the open report" : `the ${openReports.length} open reports`} fixed
        </label>
      )}
      <div className="builder-row">
        <button className="btn primary" disabled={!valid || save.isPending}>
          Save changes
        </button>
        <button type="button" className="btn quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {save.error && <p className="error">{save.error.message}</p>}
    </form>
  );
}
