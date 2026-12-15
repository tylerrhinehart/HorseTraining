
import type { Phase } from "../../supabase/types";

export function isRideAlongPhase(phase: Phase) {
  return phase.program === "foundation" && (phase.code === "phase_1" || phase.code === "phase_4") && phase.scale === "tqa";
}
export interface TurnBinding { draft_id: string; question_id: string; version: number; turn_id: string }
export interface VoiceScore { questionId: string; score: number | null; binding: TurnBinding }
export const choiceScores: Record<string, number> = { minus_three: -3, minus_two: -2, minus_one: -1, zero: 0, plus_one: 1, plus_two: 2, plus_three: 3 };
