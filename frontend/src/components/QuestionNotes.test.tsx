import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AttemptItem, Note } from "../api";
import { QuestionNotes } from "./QuestionNotes";

const item: AttemptItem = {
  id: "q1",
  type: "mcq_single",
  prompt: "Which is best?",
  choices: [
    { id: "A", text: "alpha" },
    { id: "B", text: "beta" },
  ],
  answer: { choiceIds: ["A"] },
  explanation: "Because.",
  choiceRationales: { B: "nope" },
};

const report: Note = {
  id: "n1",
  itemId: "q1",
  attemptId: "att",
  kind: "wrong_answer",
  text: "B is right",
  createdAt: "2026-12-06T10:00:00Z",
  resolvedAt: null,
};

function mount(notes: Note[] = [], canEdit = true) {
  const calls: { method: string; url: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method: init?.method ?? "GET", url, body });
      const reply = url.endsWith("/notes") ? report : { item, regraded: { responses: 2, attempts: 1 } };
      return new Response(JSON.stringify(reply), { status: 200 });
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <QuestionNotes item={item} notes={notes} attemptId="att" canEdit={canEdit} />
    </QueryClientProvider>,
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("QuestionNotes", () => {
  it("adds a note tied to the quiz", async () => {
    const calls = mount();
    fireEvent.click(screen.getByRole("button", { name: "Add a note" }));
    const save = screen.getByRole("button", { name: "Save note" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true); // a note needs words
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "remember this" } });
    fireEvent.click(save);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      method: "POST",
      url: "/api/items/q1/notes",
      body: { kind: "note", text: "remember this", attemptId: "att" },
    });
  });

  it("reports a problem, with or without words", async () => {
    const calls = mount();
    fireEvent.click(screen.getByRole("button", { name: "Report a problem" }));
    fireEvent.click(screen.getByRole("button", { name: "Outdated" }));
    fireEvent.click(screen.getByRole("button", { name: "Report problem" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body).toEqual({ kind: "outdated", text: "", attemptId: "att" });
  });

  it("hides the editor until the answer may be shown", () => {
    mount([], false);
    expect(screen.queryByRole("button", { name: "Edit question" })).toBeNull();
  });

  it("corrects the answer key, marks the report fixed and says what was rescored", async () => {
    const calls = mount([report]);
    expect(screen.getByText("Wrong answer key")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit question" }));
    await screen.findByRole("form", { name: "Edit question" });
    fireEvent.click(screen.getByLabelText("B is correct"));
    expect(screen.getByText(/rescores the answers/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Why B"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Why A"), { target: { value: "too broad" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      method: "PUT",
      url: "/api/items/q1",
      body: {
        prompt: "Which is best?",
        explanation: "Because.",
        choices: [
          { id: "A", text: "alpha" },
          { id: "B", text: "beta" },
        ],
        answer: { choiceIds: ["B"] },
        choiceRationales: { A: "too broad" },
        resolveNotes: ["n1"],
      },
    });
    expect(await screen.findByText("Saved. Rescored 2 answers in 1 quiz.")).toBeTruthy();
  });
});
