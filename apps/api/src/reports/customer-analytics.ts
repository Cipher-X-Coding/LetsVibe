/** Relative RFM scores, from 1 (weakest) to 5 (strongest). */
export const RFM_BANDS = [
  { key: 'high', name: '۱۳ تا ۱۵ · بسیار قوی', min: 13, max: 15 },
  { key: 'good', name: '۱۰ تا ۱۲ · خوب', min: 10, max: 12 },
  { key: 'middle', name: '۷ تا ۹ · متوسط', min: 7, max: 9 },
  { key: 'low', name: '۳ تا ۶ · نیازمند توجه', min: 3, max: 6 },
] as const;

export type RfmBand = (typeof RFM_BANDS)[number];

/**
 * Scores are quintiles inside the customers being compared, not absolute promises.
 * Equal values receive equal scores; when everybody is equal, 3 is a neutral score.
 * `higherIsBetter=false` is used for recency, where a smaller number is better.
 */
export function relativeScores(values: number[], higherIsBetter = true): number[] {
  if (!values.length) return [];
  const normalized = values.map((value) => Number.isFinite(value) ? value : 0);
  const oriented = higherIsBetter ? normalized : normalized.map((value) => -value);
  const sorted = [...oriented].sort((a, b) => a - b);
  if (new Set(oriented).size === 1) return values.map(() => 3);
  // Rank each distinct value once instead of scanning the whole list for every customer.
  const ranks = new Map<number, { lower: number; equal: number }>();
  let lower = 0;
  for (let i = 0; i < sorted.length;) {
    const value = sorted[i]!;
    let end = i + 1;
    while (end < sorted.length && sorted[end] === value) end++;
    ranks.set(value, { lower, equal: end - i });
    lower = end;
    i = end;
  }
  return oriented.map((value) => {
    const rank = ranks.get(value)!;
    // The middle of a tied group keeps ties together and avoids inventing a winner.
    const percentile = (rank.lower + rank.equal / 2) / sorted.length;
    return Math.max(1, Math.min(5, Math.ceil(percentile * 5)));
  });
}

export function rfmBand(total: number): RfmBand {
  return RFM_BANDS.find((band) => total >= band.min && total <= band.max) ?? RFM_BANDS[RFM_BANDS.length - 1]!;
}

export const mean = (values: number[]): number => values.length
  ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10
  : 0;

export const median = (values: number[]): number => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  const value = sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  return Math.round(value * 100) / 100;
};

/** Counts in score order 1, 2, 3, 4, 5. */
export const scoreDistribution = (scores: number[]): number[] => {
  const counts = [0, 0, 0, 0, 0];
  for (const score of scores) counts[score - 1]!++;
  return counts;
};
