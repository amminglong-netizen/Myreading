import { displayNumber, planRange, rangeLabel, resolveChapter, type RangeMeta } from '../src/reader/copyRange';

const metas: RangeMeta[] = [
  { idx: 0, number: null, title: 'Mở đầu', charCount: 100 },
  ...Array.from({ length: 30 }, (_, i) => ({ idx: i + 1, number: i + 1, title: `Chương ${i + 1}`, charCount: 1000 })),
  // a second volume restarting at 1
  ...Array.from({ length: 5 }, (_, i) => ({ idx: 31 + i, number: i + 1, title: `Quyển 2 – Chương ${i + 1}`, charCount: 1000 })),
];

describe('copy range', () => {
  it('labels ranges with heading numbers', () => {
    expect(rangeLabel(metas, 20, 30)).toBe('Chương 20–30');
    expect(rangeLabel(metas, 0, 2)).toBe('Mở đầu → Chương 2');
    expect(rangeLabel(metas, 5, 5)).toBe('Chương 5');
    expect(displayNumber(metas[0])).toBe(1);
  });
  it('resolves typed chapter numbers to the nearest matching heading', () => {
    expect(resolveChapter(metas, 20, 18)).toBe(20);
    expect(resolveChapter(metas, 2, 33)).toBe(32); // inside volume 2
    expect(resolveChapter(metas, 2, 3)).toBe(2);
    expect(resolveChapter(metas, 99, 0)).toBeNull();
  });
  it('plans a range, swaps reversed input and stops at the copy limit', () => {
    expect(planRange(metas, 20, 30)).toMatchObject({ from: 20, to: 30, count: 11, chars: 11000, truncated: false });
    expect(planRange(metas, 30, 20)).toMatchObject({ from: 20, to: 30 });
    expect(planRange(metas, 1, 35, 4500)).toMatchObject({ from: 1, to: 4, count: 4, truncated: true });
    expect(planRange(metas, 34, 50)).toMatchObject({ from: 34, to: 35, count: 2 });
  });
});
