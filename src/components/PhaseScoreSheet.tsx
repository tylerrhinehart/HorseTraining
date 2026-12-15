import { phaseReferenceVideo, type SourceVideo } from "../content/source-videos";
import { useMemo, useState } from "react";
import RatingInput from "./RatingInput";
import { SCORE_LEGEND } from "../content/tqa-template";
import { FIVE_FOUNDATION_LEGEND, FIVE_TEMPERAMENT_LEGEND } from "../content/programs";
import { listResourcesForQuestion } from "../supabase/queries";
import type { Question, PhaseCode, RatingScaleKind, Resource } from "../supabase/types";

export interface DraftRating {
  score?: number;
  comment?: string;
}

interface Props {
  questions: Question[];
  phaseCode?: PhaseCode;
  drafts: Record<string, DraftRating>;
  onScore: (questionId: string, score: number) => void;
  onComment: (questionId: string, comment: string) => void;
  scale?: RatingScaleKind;
  readOnly?: boolean;
}

/**
 * Single-session score sheet. Two columns: Foundation (8) and Temperament (6).
 * Replicates the per-phase score sheet PDF layout published by TQA.
 */
export default function PhaseScoreSheet({
  questions,
  phaseCode,
  drafts,
  onScore,
  onComment,
  scale = "tqa",
  readOnly = false,
}: Props) {
  const { foundation, temperament } = useMemo(() => {
    const f = questions
      .filter((q) => q.axis === "foundation")
      .sort((a, b) => a.position - b.position);
    const t = questions
      .filter((q) => q.axis === "temperament")
      .sort((a, b) => a.position - b.position);
    return { foundation: f, temperament: t };
  }, [questions]);

  const referenceVideo = phaseReferenceVideo(phaseCode);
  return (
    <div className="space-y-4">
      <ScoreLegend scale={scale} halfPoints={phaseCode === "phase_4"} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Column
          title="Foundation / Task Completion"
          referenceVideo={referenceVideo}
          questions={foundation}
          drafts={drafts}
          onScore={onScore}
          onComment={onComment}
          scale={scale}
          halfPoints={scale === "tqa" && phaseCode === "phase_4"}
          readOnly={readOnly}
        />
        <Column
          title="Temperament / Driving Factors"
          questions={temperament}
          drafts={drafts}
          onScore={onScore}
          onComment={onComment}
          scale={scale}
          halfPoints={scale === "tqa" && phaseCode === "phase_4"}
          readOnly={readOnly}
        />
      </div>
    </div>
  );
}

function ScoreLegend({ scale, halfPoints }: { scale: RatingScaleKind; halfPoints: boolean }) {
  if (scale === "five") {
    return (
      <details className="card" style={{ fontSize: 12 }}>
        <summary
          style={{
            cursor: "pointer",
            color: "var(--leather)",
            fontFamily: "var(--font-display)",
          }}
        >
          Score legend (1–5)
        </summary>
        <div
          style={{
            marginTop: 8,
            display: "grid",
            gap: 12,
            gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          }}
        >
          <FiveLegendColumn
            title="Foundation / Task Completion"
            legend={FIVE_FOUNDATION_LEGEND}
          />
          <FiveLegendColumn
            title="Temperament"
            legend={FIVE_TEMPERAMENT_LEGEND}
          />
        </div>
      </details>
    );
  }
  return (
    <details className="card" style={{ fontSize: 12 }}>
      <summary
        style={{
          cursor: "pointer",
          color: "var(--leather)",
          fontFamily: "var(--font-display)",
        }}
      >
        {halfPoints ? "Score legend (half-point steps)" : "Score legend"}
      </summary>
      <ul
        style={{
          marginTop: 8,
          display: "grid",
          gap: 4,
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          listStyle: "none",
          padding: 0,
        }}
      >
        {([3, 2, 1, 0, -1, -2, -3] as const).map((s) => (
          <li key={s} style={{ display: "flex", gap: 8 }}>
            <span
              className="mono"
              style={{
                width: 32,
                textAlign: "right",
                color:
                  s > 0
                    ? "var(--ok)"
                    : s < 0
                      ? "var(--bad)"
                      : "var(--ink-2)",
              }}
            >
              {s > 0 ? `+${s}` : s}
            </span>
            <span>{SCORE_LEGEND[s]}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function FiveLegendColumn({
  title,
  legend,
}: {
  title: string;
  legend: Record<1 | 2 | 3 | 4 | 5, string>;
}) {
  return (
    <div>
      <p
        className="mono muted"
        style={{
          fontSize: 10,
          letterSpacing: 1.2,
          textTransform: "uppercase",
          margin: "0 0 4px",
        }}
      >
        {title}
      </p>
      <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "grid", gap: 4 }}>
        {([1, 2, 3, 4, 5] as const).map((s) => (
          <li key={s} style={{ display: "flex", gap: 8 }}>
            <span className="mono" style={{ width: 16, textAlign: "right" }}>
              {s}
            </span>
            <span>{legend[s]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface ColumnProps {
  referenceVideo?: SourceVideo;
  title: string;
  questions: Question[];
  drafts: Record<string, DraftRating>;
  onScore: (questionId: string, score: number) => void;
  onComment: (questionId: string, comment: string) => void;
  scale: RatingScaleKind;
  halfPoints: boolean;
  readOnly: boolean;
}

function Column({
  referenceVideo,
  title,
  questions,
  drafts,
  onScore,
  onComment,
  scale,
  halfPoints,
  readOnly,
}: ColumnProps) {
  return (
    <div className="space-y-2">
      <h3
        className="mono"
        style={{
          fontSize: 11,
          letterSpacing: 1.5,
          textTransform: "uppercase",
          color: "var(--muted)",
          margin: "0 0 8px",
        }}
      >
        {title}
      </h3>
      {questions.map((q, i) => {
        const draft = drafts[q.id] ?? {};
        return (
          <QuestionRow
            key={q.id}
            referenceVideo={referenceVideo}
            question={q}
            index={i}
            draft={draft}
            onScore={onScore}
            onComment={onComment}
            scale={scale}
            halfPoints={halfPoints}
            readOnly={readOnly}
          />
        );
      })}
    </div>
  );
}

interface QuestionRowProps {
  referenceVideo?: SourceVideo;
  question: Question;
  index: number;
  draft: DraftRating;
  onScore: (questionId: string, score: number) => void;
  onComment: (questionId: string, comment: string) => void;
  scale: RatingScaleKind;
  halfPoints: boolean;
  readOnly: boolean;
}

function QuestionRow({
  referenceVideo,
  question: q,
  index: i,
  draft,
  onScore,
  onComment,
  scale,
  halfPoints,
  readOnly,
}: QuestionRowProps) {
  const [helpOpen, setHelpOpen] = useState(false);
  const [resources, setResources] = useState<Resource[] | null>(null);
  const [loadingResources, setLoadingResources] = useState(false);
  // Comments are rare per-row; keep the form short by collapsing the textarea
  // behind an affordance until it's wanted (or already has content).
  const [noteOpen, setNoteOpen] = useState(false);
  const showNote = noteOpen || !!draft.comment;

  const toggleHelp = async () => {
    const next = !helpOpen;
    setHelpOpen(next);
    // Lazy-load resources the first time the panel is opened.
    if (next && resources === null && !loadingResources) {
      setLoadingResources(true);
      try {
        const res = await listResourcesForQuestion(q.id);
        setResources(res);
      } catch {
        setResources([]);
      } finally {
        setLoadingResources(false);
      }
    }
  };

  return (
    <div className="card space-y-2">
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div
          style={{
            fontSize: 14,
            fontWeight: 500,
            lineHeight: 1.45,
          }}
        >
          <span
            className="mono muted"
            style={{ marginRight: 8, fontSize: 12 }}
          >
            {i + 1}.
          </span>
          {q.text}
          <button
            type="button"
            onClick={toggleHelp}
            aria-label={helpOpen ? "Hide help" : "Show help"}
            style={{
              marginLeft: 6,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: 44,
              height: 44,
              borderRadius: "50%",
              border: "1px solid var(--ink-3, #ccc)",
              background: helpOpen ? "var(--leather)" : "transparent",
              color: helpOpen ? "#fff" : "var(--ink-2)",
              fontSize: 11,
              fontWeight: 700,
              lineHeight: 1,
              cursor: "pointer",
              verticalAlign: "middle",
              flexShrink: 0,
            }}
          >
            i
          </button>
        </div>
        {referenceVideo && <a
          href={referenceVideo.url} target="_blank" rel="noopener noreferrer"
          className="btn btn-ghost btn-sm" style={{ alignSelf: "flex-start", minHeight: 44 }}
          aria-label={`${referenceVideo.title} phase reference video for ${q.text} (opens in a new tab)`}
        >▶ {referenceVideo.title} — phase reference video ↗</a>}
        <RatingInput
          readOnly={readOnly}
          name={`q-${q.id}`}
          value={draft.score ?? null}
          onChange={(s) => onScore(q.id, s)}
          label={q.text}
          lowLabel={q.low_label}
          highLabel={q.high_label}
          scale={scale}
          halfPoints={halfPoints}
        />
      </div>

      {helpOpen && (
        <div
          style={{
            background: "var(--surface-2, #f7f5f2)",
            borderRadius: 6,
            padding: "10px 12px",
            fontSize: 12,
            color: "var(--ink-2)",
          }}
        >
          <div style={{ display: "flex", gap: 16, marginBottom: 6, flexWrap: "wrap" }}>
            <span>
              <span style={{ color: "var(--bad)", fontWeight: 600 }}>Low: </span>
              {q.low_label}
            </span>
            <span>
              <span style={{ color: "var(--ok)", fontWeight: 600 }}>High: </span>
              {q.high_label}
            </span>
          </div>
          {loadingResources && (
            <p style={{ margin: 0, fontStyle: "italic" }}>Loading resources…</p>
          )}
          {!loadingResources && resources && resources.length > 0 && (
            <div>
              <p style={{ margin: "4px 0 4px", fontWeight: 600, color: "var(--ink-1)" }}>
                Resources
              </p>
              <ul style={{ margin: 0, paddingLeft: 14 }}>
                {resources.map((r) => (
                  <li key={r.id} style={{ marginBottom: 2 }}>
                    <a
                      href={r.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "var(--leather)" }}
                    >
                      {r.kind === "youtube" ? `Watch on YouTube: ${r.title}` : r.title}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {!readOnly && !showNote && (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          style={{ alignSelf: "flex-start", color: "var(--muted)" }}
          onClick={() => setNoteOpen(true)}
        >
          + Add note
        </button>
      )}
      {!readOnly && showNote && (
        <textarea
          rows={2}
          className="input text-xs"
          placeholder="Optional comment…"
          value={draft.comment ?? ""}
          autoFocus={noteOpen && !draft.comment}
          onChange={(e) => onComment(q.id, e.target.value)}
        />
      )}
      {readOnly && draft.comment && (
        <p
          style={{
            fontSize: 12,
            fontStyle: "italic",
            color: "var(--ink-2)",
            margin: 0,
          }}
        >
          "{draft.comment}"
        </p>
      )}
    </div>
  );
}
