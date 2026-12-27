import "@fontsource/atkinson-hyperlegible/400.css";
import "@fontsource/atkinson-hyperlegible/700.css";
import "@fontsource/jetbrains-mono/400.css";
import "./styles.css";

import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, NavLink, Route, Routes } from "react-router-dom";
import { api } from "./api";
import { CloudSync } from "./components/CloudSync";
import { useAiStatus } from "./components/Tutor";
import { AttemptReview } from "./pages/AttemptReview";
import { Drafts } from "./pages/Drafts";
import { Notes } from "./pages/Notes";
import { Flashcards } from "./pages/Flashcards";
import { History } from "./pages/History";
import { Library } from "./pages/Library";
import { Progress } from "./pages/Progress";
import { QuizRunner } from "./pages/QuizRunner";
import { Sentry, initSentry } from "./lib/sentry";

const sentryOn = initSentry();

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

/** Shown when AI is on, or when drafts are waiting even with it off. */
function TutorLink() {
  const ai = useAiStatus();
  const drafts = useQuery({ queryKey: ["draft-count"], queryFn: api.draftCount });
  const n = drafts.data?.count ?? 0;
  if (!ai.data?.available && n === 0) return null;
  return (
    <NavLink to="/drafts">
      AI tutor
      {n > 0 && (
        <span className="nav-count">
          {n}
          <span className="visually-hidden"> drafts to review</span>
        </span>
      )}
    </NavLink>
  );
}

/** Open problem reports on questions. */
function NotesLink() {
  const count = useQuery({ queryKey: ["note-count"], queryFn: api.noteCount });
  const n = count.data?.open ?? 0;
  return (
    <NavLink to="/notes">
      Notes
      {n > 0 && (
        <span className="nav-count">
          {n}
          <span className="visually-hidden"> open reports</span>
        </span>
      )}
    </NavLink>
  );
}

function App() {
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="top">
        <NavLink to="/" className="brand">
          mequizme
        </NavLink>
        <nav aria-label="Main">
          <NavLink to="/" end>
            Library
          </NavLink>
          <NavLink to="/progress">Progress</NavLink>
          <NavLink to="/history">History</NavLink>
          <NotesLink />
          <TutorLink />
        </nav>
        <CloudSync />
      </header>
      <main id="main">
        <Routes>
          <Route path="/" element={<Library />} />
          <Route path="/study" element={<Flashcards />} />
          <Route path="/attempt/:id" element={<QuizRunner />} />
          <Route path="/attempt/:id/review" element={<AttemptReview />} />
          <Route path="/progress" element={<Progress />} />
          <Route path="/history" element={<History />} />
          <Route path="/drafts" element={<Drafts />} />
          <Route path="/notes" element={<Notes />} />
          <Route
            path="*"
            element={
              <p className="page">
                This page doesn't exist. <NavLink to="/">Go to the library</NavLink>.
              </p>
            }
          />
        </Routes>
      </main>
    </>
  );
}

function Crashed() {
  return (
    <p className="page">
      Something broke and the page can't continue. Your progress is saved; <a href="/">reload the library</a>.
    </p>
  );
}

const app = (
  <QueryClientProvider client={queryClient}>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </QueryClientProvider>
);

createRoot(document.getElementById("root")!).render(
  <StrictMode>{sentryOn ? <Sentry.ErrorBoundary fallback={<Crashed />}>{app}</Sentry.ErrorBoundary> : app}</StrictMode>,
);
