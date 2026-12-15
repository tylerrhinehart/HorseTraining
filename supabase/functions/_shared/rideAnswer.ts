const MAGNITUDES = ["zero", "one", "two", "three"];
const SCORE = /^(?:score(?:\s*:\s*|\s+))?(?:([+-])\s*|(plus|minus|positive|negative)\s+)?([0-3]|zero|one|two|three)$/;

const HALF_SCORE = /^(?:score(?:\s*:\s*|\s+))?(?:([+-])\s*|(plus|minus|positive|negative)\s+)?((?:[0-3])?(?:\.[05]0*)|(?:zero|one|two|three) (?:point (?:zero|five|0|5)|and (?:a |one )?half)|(?:a )?half)$/;

export const PHASE_4_SCORES = Array.from({ length: 13 }, (_, index) => index / 2 - 3);
export const isPhase4Score = (value: unknown): value is number =>
  typeof value === "number" && PHASE_4_SCORES.includes(value);

export function isSkipAnswer(input: string): boolean {
  return /^(?:skip(?: (?:this|that)(?: one| question)?| question)?|pass)[.!?]*$/i.test(input.trim());
}

/** Parses one explicit signed score. A bare magnitude is positive, and off-step values are rejected. */
export function parseWrittenRideScore(input: string, halfPoints = false): number | null {
  const answer = input
    .trim()
    .toLowerCase()
    .replace(/[＋﹢]/g, "+")
    .replace(/[−‐‑‒–—﹣－]/g, "-")
    .replace(/[０-３]/g, digit => String("０１２３".indexOf(digit)))
    .replace(/[.!。！]+$/, "")
    .trimEnd();
  const match = SCORE.exec(answer);
  if (!match) {
    const half = halfPoints ? HALF_SCORE.exec(answer) : null;
    if (!half) return null;
    const [, symbol, sign, magnitude] = half;
    const wordMagnitude = MAGNITUDES.indexOf(magnitude.split(" ")[0]);
    const value = magnitude.includes(".") ? Number(magnitude) :
      Math.max(0, wordMagnitude) + (/point (?:zero|0)$/.test(magnitude) ? 0 : 0.5);
    const negative = symbol === "-" || sign === "minus" || sign === "negative";
    const signed = negative && value !== 0 ? -value : value;
    return isPhase4Score(signed) ? signed : null;
  }

  const [, symbol, sign, magnitude] = match;
  const score = magnitude.length === 1 ? Number(magnitude) : MAGNITUDES.indexOf(magnitude);
  const negative = symbol === "-" || sign === "minus" || sign === "negative";
  return negative && score !== 0 ? -score : score;
}
