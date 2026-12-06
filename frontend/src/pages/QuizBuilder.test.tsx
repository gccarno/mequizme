import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExamSummary } from "../api";
import { QuizBuilder } from "./Library";

const exam: ExamSummary = {
  exam: "dml",
  name: "Databricks ML",
  topics: [
    { id: "a", name: "Alpha", weight: 0.5 },
    { id: "b", name: "Beta", weight: 0.5 },
  ],
  packIds: [],
  questionCount: 30,
  cardCount: 0,
};

function mount() {
  const posted: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      posted.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ detail: "no questions match those choices" }), { status: 422 });
    }),
  );
  const qc = new QueryClient();
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <QuizBuilder exam={exam} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return posted;
}

afterEach(() => vi.unstubAllGlobals());

describe("QuizBuilder", () => {
  it("starts a timed draw over every topic by default", async () => {
    const posted = mount();
    expect(screen.getByRole("button", { name: "Timed, 60 min" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Start quiz" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toEqual({ mode: "exam", exam: "dml", count: 30, pool: "all", name: "Databricks ML mock exam" });
    expect(await screen.findByText("no questions match those choices")).toBeTruthy();
  });

  it("sends the chosen mode, pool, count and topics", async () => {
    const posted = mount();
    fireEvent.change(screen.getByLabelText("Number of questions"), { target: { value: "8" } });
    fireEvent.click(screen.getByRole("button", { name: "Practice, answers as you go" }));
    fireEvent.click(screen.getByRole("button", { name: "Wrong last time" }));
    fireEvent.click(screen.getByRole("button", { name: "Beta" }));
    fireEvent.click(screen.getByRole("button", { name: "Start quiz" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toEqual({
      mode: "practice",
      exam: "dml",
      count: 8,
      pool: "missed",
      topics: ["a"],
      name: "Databricks ML practice quiz (wrong last time)",
    });
  });

  it("needs at least one topic", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Alpha" }));
    fireEvent.click(screen.getByRole("button", { name: "Beta" }));
    expect((screen.getByRole("button", { name: "Start quiz" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Pick at least one topic.")).toBeTruthy();
  });
});
