export function formatBytes(n: number | null | undefined): string {
  if (!n || n <= 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function formatPercent(p: number): string {
  const v = Math.max(0, Math.min(1, p)) * 100;
  if (v > 0 && v < 1) return '<1%';
  return `${Math.floor(v)}%`;
}

export function relativeTime(ts: number | null | undefined): string {
  if (!ts) return 'Chưa đọc';
  const diff = Date.now() - ts;
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'Vừa xong';
  if (m < 60) return `${m} phút trước`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} giờ trước`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d} ngày trước`;
  const date = new Date(ts);
  return `${date.getDate()}/${date.getMonth() + 1}/${date.getFullYear()}`;
}

export function formatCount(n: number): string {
  return n.toLocaleString('vi-VN');
}

/** Rough reading time from character count (~1000 chars/minute for Vietnamese prose). */
export function readingMinutes(chars: number): string {
  const min = Math.max(1, Math.round(chars / 1000));
  if (min < 60) return `${min} phút`;
  const h = Math.floor(min / 60);
  return `${h} giờ ${min % 60} phút`;
}
