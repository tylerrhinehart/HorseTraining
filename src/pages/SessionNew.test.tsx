import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SessionNew from "./SessionNew";
import HorseDetail from "./HorseDetail";
import Today from "./Today";
import { QUESTIONS } from "../content/tqa-template";
import type { RideDraft } from "../features/ride-along/draftClient";

const fixtures = vi.hoisted(() => ({
  enabled: true,
  currentPhase: "ground" as "ground" | "one" | "four",
  confirm: vi.fn(),
  finalize: vi.fn(),
  save: vi.fn(),
  program: "foundation",
  open: vi.fn(),
  openMic: vi.fn(),
  bind: vi.fn(),
  beginTemperament: vi.fn(),
  withTemperament: false,
  refreshed: vi.fn(),
  queryError: null as Error | null,
  loadingQuery: null as string | null,
  queryListeners: new Set<() => void>(),
}));
vi.mock("../auth/AuthProvider", () => ({ useAuth: () => ({ user: { id: "trainer" } }) }));
vi.mock("../auth/FacilityProvider", () => ({
  useFacility: () => ({ facility: { id: "facility", voice_enabled: fixtures.enabled } }),
}));
vi.mock("../components/Toast", () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));
vi.mock("../features/ride-along/voiceCapture", () => ({ openVoiceCapture: fixtures.openMic }));
vi.mock("../features/ride-along/draftClient", async importOriginal => ({
  ...await importOriginal<typeof import("../features/ride-along/draftClient")>(),
  beginGuidedTemperament: fixtures.beginTemperament,
  closeDraft: fixtures.finalize, confirmGuidedScore: fixtures.confirm, getDraft: vi.fn(), openDraft: fixtures.open,
  saveDraft: fixtures.save, bindTurn: fixtures.bind, interpretTurn: vi.fn(),
}));
const phases = [
  { id: "ground", program: "foundation", code: "groundwork", name: "Groundwork", scale: "tqa", position: 0 },
  { id: "one", program: "foundation", code: "phase_1", name: "Phase 1", scale: "tqa", position: 1 },
  { id: "four", program: "foundation", code: "phase_4", name: "Phase 4", scale: "tqa", position: 4 },
  { id: "sale", program: "sale_horse", code: "performance_warmup", name: "Warm-up", scale: "five", position: 0 },
];
const foundationHorse = {
  id: "horse", name: "Synthetic mare", owner_name: "Trainer", status: "in_training",
  current_phase_id: "ground", training_type: "foundation", program_meta: {},
};
const phaseFourQuestions = QUESTIONS.filter(q => q.phase_code === "phase_4").map(q => ({
  ...q, id: `four-${q.axis}-${q.position}`, facility_id: "facility", phase_id: "four",
}));
const foundationHorses = {
  ground: foundationHorse,
  one: { ...foundationHorse, current_phase_id: "one" },
  four: { ...foundationHorse, current_phase_id: "four" },
};
const saleHorse = { ...foundationHorse, current_phase_id: "sale", training_type: "sale_horse" };
const saleHorseWithOwnId = { ...saleHorse, id: "sale-horse", name: "Synthetic sale horse" };
const rides: unknown[] = [];
function subscribeQuery(listener: () => void) {
  fixtures.queryListeners.add(listener);
  return () => { fixtures.queryListeners.delete(listener); };
}

vi.mock("../supabase/useQuery", () => ({
  useQuery: (key: readonly string[] | null) => {
    const loading = useSyncExternalStore(subscribeQuery, () => fixtures.loadingQuery);
    if (key?.[0] === loading) {
      return { data: undefined, loading: true, error: null, refresh: fixtures.refreshed };
    }
    let data;
    let error: Error | null = null;
    if (key?.[0] === "horse") data = fixtures.program === "foundation" ? foundationHorses[fixtures.currentPhase] : saleHorse;
    if (key?.[0] === "horses") data = [foundationHorse, saleHorseWithOwnId];
    if (key?.[0] === "phases") data = phases;
    if (key?.[0] === "sessions") data = rides;
    if (key?.[0] === "questions") {
      error = key[1] === "one" ? fixtures.queryError : null;
      if (key[1] === "four") data = phaseFourQuestions;
      else if (!error) data = [{ id: key[1] + "-q", facility_id: "facility", phase_id: key[1], axis: "foundation",
        position: 0, text: "Foundation question", low_label: "Low", high_label: "High" }, ...(fixtures.withTemperament ? [{
        id: key[1] + "-temperament", facility_id: "facility", phase_id: key[1], axis: "temperament",
        position: 0, text: "Confidence", low_label: "Low", high_label: "High",
      }] : [])];
    }
    return { data, loading: false, error, refresh: fixtures.refreshed };
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  fixtures.enabled = true;
  fixtures.currentPhase = "ground";
  fixtures.program = "foundation";
  fixtures.queryError = null;
  fixtures.loadingQuery = null;
  fixtures.withTemperament = false;
  fixtures.openMic.mockResolvedValue({ close: vi.fn(), pause: vi.fn(), listen: vi.fn(), playReadback: vi.fn() });
  fixtures.bind.mockImplementation(async (draft, questionId, turnId) => ({
    draft_id: draft.id, version: draft.version, question_id: questionId, turn_id: turnId,
  }));
  fixtures.beginTemperament.mockImplementation(async draft => ({
    ...draft, version: draft.version + 1, guided_question_ids: [...draft.guided_question_ids, "one-temperament"],
  }));
  fixtures.open.mockImplementation(async (_facility, _horse, phase) => ({
    id: "draft", facility_id: "facility", horse_id: "horse", phase_id: phase, status: "draft",
    occurred_at: new Date().toISOString(), notes: "", rider: "", ratings: [], version: 1,
    guided_cursor: 0, guided_question_ids: null,
  }));
});
afterEach(cleanup);
const root = "/horses/horse";
function mount(path = root + "/sessions/new") {
  const router = createMemoryRouter([
    { path: "/", element: <Today /> },
    { path: "/horses/:id", element: <HorseDetail /> },
    { path: "/horses/:id/sessions/new", element: <SessionNew /> },
  ], { initialEntries: [path] });
  return render(<RouterProvider router={router} />);
}

it.each(["horse", "phases", "questions"])("opens the scorer after the %s query finishes on a cold load", async query => {
  fixtures.loadingQuery = query;
  mount(root + "/sessions/new?mode=voice");
  expect(screen.getByRole("heading", { name: "Log a ride" })).toBeVisible();
  expect(screen.queryByRole("dialog", { name: "Ride-along scorer" })).not.toBeInTheDocument();
  expect(fixtures.open).not.toHaveBeenCalled();

  act(() => {
    fixtures.loadingQuery = null;
    fixtures.queryListeners.forEach(listener => listener());
  });

  expect(await screen.findByRole("dialog", { name: "Ride-along scorer" })).toBeVisible();
  expect(fixtures.open).toHaveBeenCalledOnce();
});

it("returns from Later to the same draft and starts Temperament from review", async () => {
  fixtures.withTemperament = true;
  fixtures.open.mockResolvedValueOnce({
    id: "draft", facility_id: "facility", horse_id: "horse", phase_id: "one", status: "draft",
    occurred_at: new Date().toISOString(), notes: "Foundation note", rider: "",
    ratings: [{ question_id: "one-q", score: 2 }], version: 2, guided_cursor: 1, guided_question_ids: ["one-q"],
  });
  mount(root + "/sessions/new?mode=voice");
  fireEvent.click(await screen.findByRole("button", { name: "Later" }));
  expect(screen.getByRole("heading", { name: "Review ride" })).toBeVisible();
  expect(screen.getByLabelText("Ride notes")).toHaveValue("Foundation note");
  fireEvent.click(screen.getByRole("button", { name: "Return to score Temperament" }));
  fireEvent.click(screen.getByRole("button", { name: "Score Temperament now" }));
  expect(await screen.findByRole("heading", { name: "How confident was your horse?" })).toBeVisible();
  expect(fixtures.beginTemperament).toHaveBeenCalledWith(expect.objectContaining({ id: "draft", version: 2 }), expect.any(String));
  expect(fixtures.open).toHaveBeenCalledOnce();
});

it("takes a trainer from Today directly to Phase 1 voice scoring for the eligible horse", async () => {
  mount("/");
  expect(screen.getAllByRole("link", { name: "Start Ride" })).toHaveLength(2);
  const voice = await screen.findByRole("link", { name: "Score with voice" });
  expect(voice).toHaveAttribute("href", root + "/sessions/new?mode=voice");
  fireEvent.click(voice);
  expect(await screen.findByRole("dialog", { name: "Ride-along scorer" })).toBeVisible();
  expect(fixtures.open).toHaveBeenCalledWith("facility", "horse", "one", expect.any(String));
});

it("keeps manual ride shortcuts on Today when the facility disables voice scoring", () => {
  fixtures.enabled = false;
  mount("/");
  expect(screen.getAllByRole("link", { name: "Start Ride" })).toHaveLength(2);
  expect(screen.queryByRole("link", { name: "Score with voice" })).toBeNull();
});

it("opens the scorer from the horse page even when the horse is on Groundwork", async () => {
  mount(root);
  fireEvent.click(await screen.findByRole("link", { name: "Score with voice" }));
  expect(await screen.findByRole("button", { name: "Microphone and readback", pressed: true })).toBeEnabled();
  expect(fixtures.openMic).toHaveBeenCalledTimes(1);
  expect(fixtures.openMic.mock.invocationCallOrder[0]).toBeLessThan(fixtures.open.mock.invocationCallOrder[0]);
  expect(fixtures.open).toHaveBeenCalledWith("facility", "horse", "one", expect.any(String));
  expect(screen.getByRole("heading", { name: "Ride-along scorer" })).toHaveFocus();
});

it("opens the conversation even when the browser denies the microphone", async () => {
  fixtures.openMic.mockRejectedValueOnce(new Error("Permission denied"));
  mount(root);
  fireEvent.click(await screen.findByRole("link", { name: "Score with voice" }));
  expect(await screen.findByRole("dialog", { name: "Ride-along scorer" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Microphone and readback", pressed: false })).toBeEnabled();
});

it("lets a trainer choose Phase 1 for a normal ride and start scoring without treating the phase as an edit", async () => {
  mount();
  expect(screen.getByLabelText("Phase worked on this ride")).toHaveValue("ground");
  const voiceEntry = screen.getByRole("region", { name: "Ride-along scoring" });
  expect(voiceEntry).toHaveTextContent(/^Set up Phase 1 voice scoring$/);
  fireEvent.click(screen.getByRole("button", { name: "Set up Phase 1 voice scoring" }));
  expect(voiceEntry).toHaveTextContent(/^Start or resume voice scoring$/);
  expect(fixtures.open).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Start or resume voice scoring" }));
  await waitFor(() => expect(fixtures.open).toHaveBeenCalledWith("facility", "horse", "one", expect.any(String)));
});

it("keeps unsaved notes intact and explains why a saved voice draft cannot be opened over them", () => {
  mount();
  fireEvent.change(screen.getByLabelText("Ride notes"), { target: { value: "Keep these notes" } });
  expect(screen.getByRole("button", { name: "Set up Phase 1 voice scoring" })).toBeDisabled();
  expect(screen.getByText(/Finish this ride manually to keep your edits/)).toBeInTheDocument();
  expect(screen.getByLabelText("Ride notes")).toHaveValue("Keep these notes");
  expect(fixtures.open).not.toHaveBeenCalled();
});

it("explains unavailable voice on an explicit link when the facility has disabled it", () => {
  fixtures.enabled = false;
  mount(root + "/sessions/new?mode=voice");
  expect(screen.getByText(/Ask your platform administrator/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Start or resume voice scoring" })).toBeNull();
});

it("explains the supported program and leaves another program on its own sheet", () => {
  fixtures.program = "sale_horse";
  mount(root + "/sessions/new?mode=voice");
  expect(screen.getByText(/Use the manual score sheet for this horse/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Start or resume voice scoring" })).toBeNull();
});

it("shows a draft startup error and retries only after the trainer clicks", async () => {
  fixtures.open.mockRejectedValueOnce(new Error("Draft unavailable."));
  mount(root + "/sessions/new?mode=voice");
  expect(await screen.findByRole("alert")).toHaveTextContent("Draft unavailable.");
  expect(fixtures.open).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Start or resume voice scoring" }));
  expect(await screen.findByRole("dialog", { name: "Ride-along scorer" })).toBeVisible();
  expect(fixtures.open).toHaveBeenCalledTimes(2);
  expect(fixtures.open.mock.calls[1]).toEqual(fixtures.open.mock.calls[0]);
});

it("opens scoring in a dialog and lets the trainer return to review and back", async () => {
  mount(root + "/sessions/new?mode=voice");
  expect(await screen.findByRole("dialog", { name: "Ride-along scorer" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Foundation question" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Review ride" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Ride-along scorer" })).toBeNull());
  expect(screen.getByRole("heading", { name: "Review ride" })).toHaveFocus();
  expect(screen.getByRole("button", { name: "Save ride" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Back to conversation" }));
  expect(await screen.findByRole("dialog", { name: "Ride-along scorer" })).toBeVisible();
  expect(fixtures.open).toHaveBeenCalledTimes(1);
});

it("opens Phase 4 from the voice shortcut and restores the saved question and score", async () => {
  fixtures.currentPhase = "four";
  const foundation = phaseFourQuestions.filter(q => q.axis === "foundation");
  fixtures.open.mockResolvedValueOnce({
    id: "four-draft", facility_id: "facility", horse_id: "horse", phase_id: "four", status: "draft",
    occurred_at: new Date().toISOString(), notes: "Saved Phase 4 notes", rider: "",
    version: 2, guided_cursor: 1, guided_question_ids: foundation.map(q => q.id),
    ratings: [{ question_id: foundation[0].id, score: 2 }],
  });
  mount(root + "/sessions/new?mode=voice");

  expect(await screen.findByRole("heading", { name: /horizontal direction while standing, walking/ })).toBeVisible();
  expect(screen.getByText("Synthetic mare · Foundation Phase 4")).toBeVisible();
  expect(screen.getByText("Question 2 of 8")).toBeVisible();
  expect(fixtures.open).toHaveBeenCalledWith("facility", "horse", "four", expect.any(String));
  fireEvent.click(screen.getByRole("button", { name: "Review ride" }));
  expect(screen.getByLabelText("Ride notes")).toHaveValue("Saved Phase 4 notes");
});

it("scores half-points, distinguishes skips from zero, and finalizes Phase 4 from review", async () => {
  fixtures.currentPhase = "one";
  const foundation = phaseFourQuestions.filter(q => q.axis === "foundation");
  fixtures.confirm.mockImplementation(async (draft: RideDraft, _proposal, input) => ({
    ...draft, ratings: input.ratings, version: draft.version + 1,
    guided_cursor: draft.guided_cursor + 1, guided_question_ids: foundation.map(q => q.id),
  }));
  fixtures.save.mockImplementation(async (draft: RideDraft) => ({ ...draft, version: draft.version + 1 }));
  fixtures.finalize.mockImplementation(async (draft: RideDraft) => ({
    ...draft, status: "completed", session_id: "saved-phase-4",
  }));
  mount();
  fireEvent.change(screen.getByLabelText("Phase worked on this ride"), { target: { value: "four" } });
  fireEvent.click(screen.getByRole("button", { name: "Start or resume voice scoring" }));
  expect(await screen.findByText("Question 1 of 8")).toBeVisible();
  expect(fixtures.open).toHaveBeenCalledWith("facility", "horse", "four", expect.any(String));

  fireEvent.click(screen.getByRole("button", { name: "Record −2.5" }));
  expect(await screen.findByText("Question 2 of 8")).toBeVisible();
  const input = screen.getByRole("textbox", { name: "Type a message" });
  fireEvent.change(input, { target: { value: "1.25" } });
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  expect(fixtures.confirm).toHaveBeenCalledTimes(1);
  fireEvent.change(input, { target: { value: "+1.5" } });
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  expect(await screen.findByText("Question 3 of 8")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Skip question" }));
  expect(await screen.findByText("Question 4 of 8")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Record zero" }));
  expect(await screen.findByText("Question 5 of 8")).toBeVisible();
  expect(fixtures.confirm.mock.calls.map(([, proposal]) => [proposal.questionId, proposal.score]))
    .toEqual([[foundation[0].id, -2.5], [foundation[1].id, 1.5], [foundation[2].id, null], [foundation[3].id, 0]]);

  fireEvent.click(screen.getByRole("button", { name: "Review ride" }));
  expect(fixtures.finalize).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save ride" }));
  await waitFor(() => expect(fixtures.finalize).toHaveBeenCalledWith(
    expect.objectContaining({ phase_id: "four", version: 6, ratings: expect.arrayContaining([expect.objectContaining({ question_id: foundation[3].id, score: 0 })]) }), expect.any(String), "finalize",
  ));
});
