/**
 * "Nhập thêm chương": adds chapters read from another file (e.g. chương 51–100 after a file with
 * 1–50) to an existing book. Chapters already in the book — same number (and volume), or same
 * title when there is no number — are skipped or replaced. When every chapter has a number, the
 * result is ordered by number (so missing chapters land in their place); otherwise new chapters
 * go after the last one.
 */

export interface AppendChapter {
  id?: string;
  number: number | null;
  volume: string | null;
  title: string;
  name: string | null;
  paragraphs: string[];
}

export interface AppendPlan<E extends AppendChapter, I extends AppendChapter> {
  fresh: I[];
  duplicates: { incoming: I; existing: E }[];
  /** 'number' = merged in chapter-number order, 'end' = after the last chapter. */
  placement: 'number' | 'end';
  /** Chapter numbers still missing between the book's chapters and the new ones. */
  gaps: number[];
}

const titleKey = (t: string) => t.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
const numKey = (c: AppendChapter) => (c.number == null ? null : `${c.volume ?? ''}|${c.number}`);

export function planAppend<E extends AppendChapter, I extends AppendChapter>(existing: E[], incoming: I[]): AppendPlan<E, I> {
  const byNum = new Map<string, E>();
  const byTitle = new Map<string, E>();
  for (const e of existing) {
    const k = numKey(e);
    if (k && !byNum.has(k)) byNum.set(k, e);
    byTitle.set(titleKey(e.title), e);
  }
  const fresh: I[] = [];
  const duplicates: { incoming: I; existing: E }[] = [];
  const seen = new Set<string>();
  for (const c of incoming) {
    if (!c.paragraphs.length) continue;
    const k = numKey(c);
    const own = k ?? `t:${titleKey(c.title)}`;
    if (seen.has(own)) continue; // repeated inside the new file
    seen.add(own);
    const match = (k ? byNum.get(k) : undefined) ?? (k ? undefined : byTitle.get(titleKey(c.title)));
    if (match) duplicates.push({ incoming: c, existing: match });
    else fresh.push(c);
  }
  const all = [...existing, ...fresh];
  const volumes = new Set(all.map((c) => c.volume ?? null));
  const placement = all.length && all.every((c) => c.number != null) && volumes.size <= 1 ? 'number' : 'end';
  const gaps: number[] = [];
  if (placement === 'number') {
    const nums = new Set(all.map((c) => c.number as number));
    const sorted = [...nums].sort((a, b) => a - b);
    for (let n = sorted[0]; n <= sorted[sorted.length - 1] && gaps.length < 200; n++) if (!nums.has(n)) gaps.push(n);
  }
  return { fresh, duplicates, placement, gaps };
}

/** The book's new chapter list. Replaced chapters keep their id (reading position stays). */
export function mergeAppend<E extends AppendChapter, I extends AppendChapter>(
  existing: E[],
  plan: AppendPlan<E, I>,
  duplicates: 'skip' | 'replace',
): (E | I)[] {
  const replaced = new Map<E, I>();
  if (duplicates === 'replace') for (const d of plan.duplicates) replaced.set(d.existing, d.incoming);
  const kept: (E | I)[] = existing.map((e) => {
    const r = replaced.get(e);
    return r ? ({ ...e, title: r.title, name: r.name, number: r.number, volume: r.volume, paragraphs: r.paragraphs } as E) : e;
  });
  const list = [...kept, ...plan.fresh];
  if (plan.placement === 'number') {
    // Stable sort: existing chapters keep their relative order among equal numbers.
    return list.map((c, i) => ({ c, i })).sort((a, b) => (a.c.number as number) - (b.c.number as number) || a.i - b.i).map((x) => x.c);
  }
  return list;
}

/** "52–55, 60" */
export function formatRanges(nums: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < nums.length; ) {
    let j = i;
    while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
    out.push(i === j ? String(nums[i]) : `${nums[i]}–${nums[j]}`);
    i = j + 1;
  }
  return out.join(', ');
}
