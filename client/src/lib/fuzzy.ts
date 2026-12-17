const BOUNDARY = /[\s/._\-:@]/;

/**
 * Match `query` against `text` as a subsequence, like editors' "go to file".
 * Returns a score (higher is better) and the matched character positions,
 * or null when not every query character appears in order.
 *
 * The best-scoring alignment wins (found by dynamic programming, so "cp"
 * matches the C and P of "CommandPalette", not the c of "src"): matches at
 * word starts, runs of consecutive characters and matches in the file name
 * score higher; long texts score slightly lower.
 */
export function fuzzyMatch(query: string, text: string): { score: number; positions: number[] } | null {
  const q = query.toLowerCase().replace(/\s+/g, '');
  if (!q) return { score: 0, positions: [] };
  const t = text.toLowerCase();
  const n = t.length;
  const lastSegment = text.lastIndexOf('/') + 1;
  const lengthPenalty = n * 0.05;

  // A contiguous hit is usually what people mean
  const inName = t.indexOf(q, lastSegment);
  const at = inName >= 0 ? inName : t.indexOf(q);
  if (at >= 0) {
    const positions = Array.from({ length: q.length }, (_, i) => at + i);
    const start = at === 0 || BOUNDARY.test(text[at - 1]) ? 10 : 0;
    return { score: 100 + q.length * 6 + start + (at >= lastSegment ? 15 : 0) - lengthPenalty, positions };
  }

  const charScore = (j: number) => {
    const prev = text[j - 1];
    const wordStart =
      j === 0 || BOUNDARY.test(prev) || (prev === prev.toLowerCase() && prev !== prev.toUpperCase() && text[j] !== t[j]);
    return 1 + (wordStart ? 8 : 0) + (j >= lastSegment ? 2 : 0);
  };

  // best[i][j]: best score with query[0..i] matched and query[i] at text[j]
  const NONE = -Infinity;
  let prev = new Float64Array(n).fill(NONE);
  const from: Int32Array[] = [];
  for (let i = 0; i < q.length; i++) {
    const cur = new Float64Array(n).fill(NONE);
    const back = new Int32Array(n).fill(-1);
    let runMax = NONE; // best prev[k] for k < j - 1
    let runArg = -1;
    for (let j = 0; j < n; j++) {
      if (i > 0 && j >= 2 && prev[j - 2] > runMax) {
        runMax = prev[j - 2];
        runArg = j - 2;
      }
      if (t[j] !== q[i]) continue;
      const base = charScore(j);
      if (i === 0) {
        cur[j] = base;
        continue;
      }
      const joined = j >= 1 && prev[j - 1] > NONE ? prev[j - 1] + 5 : NONE;
      if (joined >= runMax && joined > NONE) {
        cur[j] = base + joined;
        back[j] = j - 1;
      } else if (runMax > NONE) {
        cur[j] = base + runMax;
        back[j] = runArg;
      }
    }
    from.push(back);
    prev = cur;
  }

  let end = -1;
  for (let j = 0; j < n; j++) if (prev[j] > NONE && (end < 0 || prev[j] > prev[end])) end = j;
  if (end < 0) return null;

  const positions: number[] = [];
  for (let i = q.length - 1, j = end; i >= 0; j = from[i][j], i--) positions.unshift(j);
  return { score: prev[end] - lengthPenalty, positions };
}
