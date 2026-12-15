import { describe, expect, it } from "vitest";
import type { Question, SessionWithRatings } from "../supabase/types";
import {
  formatAvg,
  questionAverages,
  round1,
  sessionAverage,
  sessionAverages,
  trend,
} from "./stats";

interface RatingSpec {
  questionId: string;
  axis: "foundation" | "temperament";
  score: number;
}

const mkSession = (
  id: string,
  occurredAt: string,
  ratings: RatingSpec[],
): SessionWithRatings => ({
  id,
  facility_id: "test-facility", user_id: "u",
  horse_id: "h",
  phase_id: "p",
  occurred_at: occurredAt,
  notes: null,
  rider: null,
  bit: null,
  task_completions: [],
  created_at: occurredAt,
  updated_at: occurredAt,
  ratings: ratings.map((r, i) => ({
    id: `${id}-${i}`,
    facility_id: "test-facility", user_id: "u",
    session_id: id,
    question_id: r.questionId,
    axis_snapshot: r.axis,
    question_text_snapshot: `q-${r.questionId}`,
    score: r.score,
    comment: null,
  })),
});

describe("stats", () => {
  it("retains Phase 4 half-points and distinguishes scored zero from missing ratings in report data", () => {
    const scored = mkSession("s1", "2026-12-15T10:00:00Z", [
      { questionId: "f1", axis: "foundation", score: 1.5 },
      { questionId: "t1", axis: "temperament", score: -2.5 },
    ]);
    const partial = mkSession("s2", "2026-12-15T11:00:00Z", [
      { questionId: "f1", axis: "foundation", score: 0 },
    ]);
    const [first, second] = sessionAverages([scored, partial]);
    expect([first.foundationAverage, first.temperamentAverage]).toEqual([1.5, -2.5]);
    expect([second.foundationAverage, second.temperamentAverage, second.count]).toEqual([0, null, 1]);
    expect(formatAvg(first.foundationAverage)).toBe("+1.5");
    expect(formatAvg(first.temperamentAverage)).toBe("-2.5");
  });

  it("sessionAverages computes per-axis means in chronological order", () => {
    const sessions = [
      mkSession("s2", "2025-02-01T10:00:00Z", [
        { questionId: "f1", axis: "foundation", score: 2 },
        { questionId: "t1", axis: "temperament", score: -1 },
      ]),
      mkSession("s1", "2025-01-01T10:00:00Z", [
        { questionId: "f1", axis: "foundation", score: 1 },
        { questionId: "t1", axis: "temperament", score: 0 },
      ]),
    ];
    const result = sessionAverages(sessions);
    expect(result.map((p) => p.sessionId)).toEqual(["s1", "s2"]);
    expect(result[0].foundationAverage).toBe(1);
    expect(result[0].temperamentAverage).toBe(0);
    expect(result[1].foundationAverage).toBe(2);
    expect(result[1].temperamentAverage).toBe(-1);
  });

  it("sessionAverage handles axis filter and empties", () => {
    expect(sessionAverage(undefined)).toBeNull();
    expect(sessionAverage([])).toBeNull();
    const session = mkSession("s", "2025-01-01", [
      { questionId: "f1", axis: "foundation", score: 3 },
      { questionId: "f2", axis: "foundation", score: -3 },
      { questionId: "t1", axis: "temperament", score: 2 },
    ]);
    expect(sessionAverage(session.ratings, "foundation")).toBe(0);
    expect(sessionAverage(session.ratings, "temperament")).toBe(2);
    expect(sessionAverage(session.ratings)).toBeCloseTo(2 / 3);
  });

  it("questionAverages can restrict to a single axis", () => {
    const questions: Question[] = [
      {
        id: "f1",
        facility_id: "test-facility", user_id: "u",
        phase_id: "p",
        axis: "foundation",
        position: 0,
        text: "Foundation Q",
        low_label: "Low",
        high_label: "High",
        created_at: "",
      },
      {
        id: "t1",
        facility_id: "test-facility", user_id: "u",
        phase_id: "p",
        axis: "temperament",
        position: 0,
        text: "Temperament Q",
        low_label: "Low",
        high_label: "High",
        created_at: "",
      },
    ];
    const sessions = [
      mkSession("s1", "2025-01-01", [
        { questionId: "f1", axis: "foundation", score: -2 },
        { questionId: "t1", axis: "temperament", score: 3 },
      ]),
      mkSession("s2", "2025-01-02", [
        { questionId: "f1", axis: "foundation", score: 2 },
        { questionId: "t1", axis: "temperament", score: 1 },
      ]),
    ];
    expect(
      questionAverages(questions, sessions, "foundation"),
    ).toEqual([
      {
        questionId: "f1",
        text: "Foundation Q",
        axis: "foundation",
        average: 0,
        count: 2,
      },
    ]);
    expect(
      questionAverages(questions, sessions, "temperament")[0].average,
    ).toBe(2);
  });

  it("trend reports direction on the requested axis", () => {
    const points = [
      {
        sessionId: "1",
        occurredAt: "1",
        phaseId: "p",
        foundationAverage: -1,
        temperamentAverage: 3,
        combinedAverage: 1,
        count: 2,
      },
      {
        sessionId: "2",
        occurredAt: "2",
        phaseId: "p",
        foundationAverage: 2,
        temperamentAverage: 1,
        combinedAverage: 1.5,
        count: 2,
      },
    ];
    expect(trend(points, "foundation").direction).toBe("up");
    expect(trend(points, "temperament").direction).toBe("down");
    expect(trend([]).direction).toBe("n/a");
  });

  it("round1 keeps one decimal with sign and dash for null", () => {
    expect(round1(null)).toBe("—");
    expect(round1(0)).toBe("0.0");
    expect(round1(-1.46)).toBe("-1.5");
    expect(round1(2.7)).toBe("+2.7");
  });

  it("formatAvg is unsigned on the 1–5 scale and signed on TQA", () => {
    expect(formatAvg(4, "five")).toBe("4.0");
    expect(formatAvg(2.04)).toBe("+2.0");
    expect(formatAvg(null)).toBe("—");
    expect(formatAvg(-1.5, "tqa")).toBe("-1.5");
  });

});
