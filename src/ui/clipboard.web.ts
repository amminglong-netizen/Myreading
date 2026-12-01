/**
 * Browser clipboard. Safari only allows writing during the tap that triggered it, so the
 * text may be passed as a promise: ClipboardItem accepts a pending Blob and keeps the gesture.
 */
function fallbackCopy(t: string): boolean {
  const ta = document.createElement('textarea');
  ta.value = t;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

export async function copyText(text: string | Promise<string>): Promise<string> {
  const pending = Promise.resolve(text);
  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      const blob = pending.then((t) => new Blob([t], { type: 'text/plain' }));
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
      return pending;
    }
    const t = await pending;
    await navigator.clipboard.writeText(t);
    return t;
  } catch {
    const t = await pending;
    if (!fallbackCopy(t)) throw new Error('Trình duyệt chặn sao chép. Hãy bôi đen chữ và chọn Sao chép.');
    return t;
  }
}
