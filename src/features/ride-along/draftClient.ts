import { isPhase4Score } from "../../../supabase/functions/_shared/rideAnswer";
import { choiceScores, type TurnBinding, type VoiceScore } from "./voiceCommand";
import { captureFacilityScope } from "../../supabase/facilityScope";
import type { SessionInput } from "../../supabase/queries";
import type { Question } from "../../supabase/types";
import type { TemperamentChoice } from "../../../supabase/functions/_shared/temperamentChoice";

export interface RideDraft {
  id: string;
  facility_id: string;
  horse_id: string;
  phase_id: string;
  status: "draft" | "completed" | "discarded";
  version: number;
  session_id: string | null;
  occurred_at: string;
  notes: string | null;
  rider: string | null;
  bit: string | null;
  task_completions: NonNullable<SessionInput["task_completions"]>;
  stage_notes: Record<string, unknown>;
  ratings: SessionInput["ratings"];
  guided_question_ids: string[] | null;
  guided_cursor: number;
  active_voice_turn: string | null;
}

export function canOfferTemperament(draft: RideDraft, questions: Question[]) {
  const sequence = draft.guided_question_ids;
  if (!sequence?.length || draft.guided_cursor !== sequence.length) return false;
  const temperament = questions.filter(q => q.axis === "temperament" && q.phase_id === draft.phase_id && q.facility_id === draft.facility_id);
  return !temperament.some(q => sequence.includes(q.id)) &&
    temperament.some(q => !draft.ratings.some(rating => rating.question_id === q.id));
}

async function rpc(name: string, args: Record<string, unknown>): Promise<RideDraft> {
  const scope = captureFacilityScope();
  const { data, error } = await scope.client().rpc(name, args).abortSignal(scope.signal);
  scope.assertCurrent();
  if (error) throw new Error(error.message);
  if (!data || typeof data.id !== "string" || typeof data.version !== "number" || data.facility_id !== scope.id) {
    throw new Error("The ride draft response was unavailable.");
  }
  return data as RideDraft;
}

export const openDraft = (facility: string, horse: string, phase: string, request: string) =>
  rpc("create_ride_draft", {
    p_facility_id: facility, p_horse_id: horse, p_phase_id: phase, p_request_id: request,
  });

export const getDraft = (draft: string) => rpc("get_ride_draft", { p_draft_id: draft });

const versioned = (d: RideDraft, request: string) => ({
  p_draft_id: d.id, p_expected_version: d.version, p_request_id: request,
});

export const saveDraft = (d: RideDraft, request: string, input: SessionInput) =>
  rpc("save_ride_draft", {
    ...versioned(d, request), p_notes: input.notes ?? null, p_stage_notes: d.stage_notes ?? {},
    p_ratings: input.ratings.map(({ question_id, score, comment }) => ({ question_id, score, comment: comment ?? null })), p_occurred_at: input.occurred_at, p_rider: input.rider ?? null,
    p_bit: input.bit ?? null, p_task_completions: input.task_completions ?? [],
  });

export const closeDraft = (d: RideDraft, request: string, action: "finalize" | "discard") =>
  rpc(`${action}_ride_draft`, versioned(d, request));

export const beginGuidedTemperament = (d: RideDraft, request: string) =>
  rpc("begin_guided_temperament", versioned(d, request));

export async function bindTurn(d: RideDraft, question: string, turn: string): Promise<TurnBinding> {
  const scope = captureFacilityScope();
  const { data, error } = await scope.client().rpc("bind_guided_turn", {
    p_draft_id: d.id, p_expected_version: d.version, p_question_id: question, p_turn_id: turn,
  }).abortSignal(scope.signal);
  scope.assertCurrent();
  const expected = { draft_id: d.id, version: d.version, question_id: question, turn_id: turn };
  if (error || !data || Object.entries(expected).some(([k,v]) => data[k] !== v)) throw new Error("Couldn't bind this question. Reload the saved draft.");
  return expected;
}
export const confirmGuidedScore = (d: RideDraft, proposal: VoiceScore, input: SessionInput, phase4 = false) =>
  rpc(phase4 ? "record_phase_4_answer" : "confirm_guided_score", {
    p_draft_id: d.id, p_expected_version: proposal.binding.version, p_turn_id: proposal.binding.turn_id,
    p_question_id: proposal.questionId, p_score: proposal.score,
    p_notes: input.notes ?? null, p_stage_notes: d.stage_notes ?? {},
    p_ratings: input.ratings.map(({ question_id, score, comment }) => ({ question_id, score, comment: comment ?? null })),
    p_occurred_at: input.occurred_at, p_rider: input.rider ?? null, p_bit: input.bit ?? null,
    p_task_completions: input.task_completions ?? [],
  });

async function requestTurn(binding: Omit<TurnBinding, "question_id"> | TurnBinding, body: FormData, signal: AbortSignal) {
  for (const [key, value] of Object.entries(binding)) body.set(key, String(value));
  const scope = captureFacilityScope();
  const { data, error } = await scope.client().functions.invoke("transcribe-ride-turn", { body, signal: AbortSignal.any([signal, scope.signal]) });
  scope.assertCurrent();
  if (error || !data || Object.entries(binding).some(([k,v]) => data[k] !== v) || typeof data.transcript !== "string")
    throw new Error("I couldn't check that answer. Try again or pick a score.");
  return data;
}

export async function interpretTurn(binding: TurnBinding, answer: string | Blob, signal: AbortSignal, phase4 = false):
  Promise<{ transcript: string; score: number | null; skipped?: boolean }> {
  const body = new FormData();
  if (typeof answer === "string") body.set("answer", answer);
  else body.set(phase4 ? "phase4_audio" : "audio", answer, "turn");
  const data = await requestTurn(binding, body, signal);
  if (phase4 && typeof answer !== "string") {
    if (typeof data.skipped !== "boolean" || (data.skipped && data.score !== null) ||
        (data.score !== null && !isPhase4Score(data.score))) throw new Error("The answer was unavailable.");
    return { transcript: data.transcript, score: data.score, skipped: data.skipped };
  }
  if (typeof data.choice !== "string" || !(data.choice === "needs_clarification" || Object.hasOwn(choiceScores, data.choice)))
    throw new Error("The score was unavailable.");
  return { transcript: data.transcript as string, score: data.choice === "needs_clarification" ? null : choiceScores[data.choice] };
}

export async function interpretTemperamentReply(
  d: RideDraft, turnId: string, audio: Blob, signal: AbortSignal,
): Promise<{ transcript: string; command: TemperamentChoice | null }> {
  const body = new FormData();
  body.set("temperament_audio", audio, "choice");
  const data = await requestTurn({ draft_id: d.id, version: d.version, turn_id: turnId }, body, signal);
  const command: unknown = data.command;
  if (command !== "now" && command !== "later" && command !== "needs_clarification") {
    throw new Error("The Temperament choice was unavailable.");
  }
  return { transcript: data.transcript as string, command: command === "needs_clarification" ? null : command };
}
