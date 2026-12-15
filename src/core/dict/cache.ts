/**
 * When is a converted chapter still valid? Every dictionary change gets a revision number and
 * the phrases it touched. A cached chapter (made at revision r) stays valid unless a later change
 * touched a phrase that occurs in that chapter's convert text, or changed everything
 * (style-independent bulk changes: imports, pack toggles, restores).
 */

export interface DictChange {
  rev: number;
  /** Lower-case phrases whose entries changed, or '*' for "anything may have changed". */
  sources: string[] | '*';
}

export interface ChangeLog {
  rev: number;
  changes: DictChange[];
  /** Changes before this revision were dropped from the log. */
  oldestRev: number;
}

export const MAX_CHANGES = 300;

export function recordChange(log: ChangeLog, sources: string[] | '*'): ChangeLog {
  const rev = log.rev + 1;
  const norm: string[] | '*' = sources === '*' ? '*' : [...new Set(sources.map((s) => s.normalize('NFC').toLowerCase().trim()).filter(Boolean))];
  let changes = [...log.changes, { rev, sources: norm }];
  let oldestRev = log.oldestRev;
  if (changes.length > MAX_CHANGES) {
    const drop = changes.length - MAX_CHANGES;
    oldestRev = changes[drop - 1].rev + 1;
    changes = changes.slice(drop);
  }
  return { rev, changes, oldestRev };
}

/** Phrase keys of a source for a text search: wildcards split it into fixed parts. */
function fixedParts(source: string): string[] {
  return source.split(/[*#]|\{[^}]*\}/).map((s) => s.trim()).filter(Boolean);
}

/**
 * Is a chapter converted at `cachedRev` still up to date?
 * `lowerText` is the chapter's convert text (title + paragraphs), lower-cased, NFC.
 */
export function isFresh(log: ChangeLog, cachedRev: number, lowerText: string): boolean {
  if (cachedRev > log.rev) return false; // the log was reset (restore)
  if (cachedRev < log.oldestRev - 1) return false;
  for (const c of log.changes) {
    if (c.rev <= cachedRev) continue;
    if (c.sources === '*') return false;
    for (const s of c.sources) {
      const parts = fixedParts(s);
      if (!parts.length || parts.every((p) => lowerText.includes(p))) return false;
    }
  }
  return true;
}
