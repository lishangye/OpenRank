export function calibrateRawScore(rawScore: number | null, calibrationOrAnchors: unknown): number | null;
export function applyLiveGuardrail(
  historicalScore: number | null,
  live: unknown,
  liveActivity?: unknown,
): {
  score: number | null;
  verdict: string;
  liveGuardrail: {
    rule: string;
    capScore: number;
    capVerdict: string;
    downgraded: boolean;
    historicalScore: number;
    historicalVerdict: string;
    reason_zh: string;
    reason_en: string;
  } | null;
  guardrailFlag: unknown;
};
