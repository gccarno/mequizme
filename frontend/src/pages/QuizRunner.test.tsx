import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Attempt, AttemptEntry, ResponseIn } from "../api";
import { QuizRunner } from "./QuizRunner";

const T0 = Date.parse("2026-01-01T00:00:00Z");
const blank = { choiceIds: null, text: null, correct: null, flagged: false, confidence: null, timeMs: 0, answered: false };

/** A tiny in-memory server for one attempt. `gate` holds back response saves until released. */
function mount(mode: "practice" | "exam", over: Partial<AttemptEntry> = {}) {
  const entry = {
    item: {
      id: "q1",
      type: "mcq_single",
      prompt: "Which one?",
      choices: ["A", "B", "C"].map((id) => ({ id, text: `Choice ${id}` })),
    },
    revealed: false,
    response: null,
    notes: [],
    ...over,
  } as unknown as AttemptEntry;
  const attempt = {
    id: "a1", name: "Quiz", mode, packId: null, quizId: null, exam: null, startedAt: new Date(T0).toISOString(),
    deadlineAt: mode === "exam" ? new Date(T0 + 3_600_000).toISOString() : null, pausedAt: null,
    submittedAt: null, score: null, total: 1, serverTime: new Date(T0).toISOString(), topicNames: {}, items: [entry],
  } as Attempt;
  const saves: ResponseIn[] = [];
  const gate = { wait: Promise.resolve() as Promise<void> };
  const json = (x: unknown) => new Response(JSON.stringify(x), { status: 200 });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("/responses/")) {
        const body = JSON.parse(String(init!.body)) as ResponseIn;
        saves.push(body);
        await gate.wait;
        const e = attempt.items[0];
        attempt.items = [
          {
            ...e,
            revealed: e.revealed || (mode === "practice" && !!body.choiceIds),
            response: { ...blank, ...e.response, ...body, answered: !!body.choiceIds || !!e.response?.answered },
          },
        ];
        return json(attempt.items[0]);
      }
      if (url.endsWith("/pause")) attempt.pausedAt = new Date(Date.now()).toISOString();
      if (url.endsWith("/resume")) attempt.pausedAt = null;
      if (url.includes("/attempts/a1")) return json(attempt);
      return json({ available: false });
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/attempt/a1"]}>
        <Routes>
          <Route path="/attempt/:id" element={<QuizRunner />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { saves, gate };
}

const picked = () => screen.getAllByRole<HTMLInputElement>("radio").filter((r) => r.checked).map((r) => r.value);

let now = T0;
beforeEach(() => {
  now = T0;
  vi.spyOn(Date, "now").mockImplementation(() => now);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps an unchecked practice answer when you flag the question", async () => {
  mount("practice");
  await screen.findByText("Which one?");
  fireEvent.keyDown(window.document.body, { key: "b" });
  fireEvent.keyDown(window.document.body, { key: "f" });
  await screen.findByRole("button", { name: "Unflag" });
  expect(picked()).toEqual(["B"]);
});

it("sends an answer once when Enter is pressed twice, even with a flag in between", async () => {
  const { saves, gate } = mount("practice");
  await screen.findByText("Which one?");
  let release = () => {};
  gate.wait = new Promise((r) => (release = r));
  fireEvent.keyDown(window.document.body, { key: "b" });
  fireEvent.keyDown(window.document.body, { key: "Enter" });
  fireEvent.keyDown(window.document.body, { key: "f" });
  await waitFor(() => expect(saves).toHaveLength(1));
  fireEvent.keyDown(window.document.body, { key: "Enter" });
  await act(async () => release());
  await screen.findByRole("button", { name: "Unflag" });
  expect(saves.filter((s) => s.choiceIds)).toHaveLength(1);
});

it("says how many answers to choose before the key is shown", async () => {
  mount("exam", {
    chooseCount: 2,
    item: { id: "q1", type: "mcq_multi", prompt: "Which one?", choices: [{ id: "A", text: "x" }, { id: "B", text: "y" }] },
  } as unknown as Partial<AttemptEntry>);
  expect(await screen.findByText(/Choose 2\./)).toBeTruthy();
});

it("leaves paused time out of the time spent on a question", async () => {
  const { saves } = mount("exam");
  await screen.findByText("Which one?");
  now += 5_000;
  fireEvent.click(screen.getByRole("button", { name: "Pause" }));
  const resume = await screen.findByRole("button", { name: "Resume" });
  now += 600_000;
  fireEvent.click(resume);
  await screen.findByText("Which one?");
  now += 3_000;
  fireEvent.keyDown(window.document.body, { key: "b" });
  await waitFor(() => expect(saves).toHaveLength(1));
  expect(saves[0].timeMs).toBe(8_000);
});

it("keeps shortcuts working after you click a choice, but not while typing a note", async () => {
  const { saves } = mount("exam");
  await screen.findByText("Which one?");
  const choice = screen.getAllByRole("radio")[1];
  fireEvent.click(choice);
  fireEvent.keyDown(choice, { key: "f" });
  await screen.findByRole("button", { name: "Unflag" });
  const sent = saves.length;
  fireEvent.click(screen.getByRole("button", { name: "Report a problem" }));
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "a" });
  expect(picked()).toEqual(["B"]);
  expect(saves).toHaveLength(sent);
});
