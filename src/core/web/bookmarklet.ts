/** Bookmarklets that start the "Lấy truyện" grabber in Safari on the novel website. */
import { GRABBER_JS } from './grabberCode.generated';

/** Short version: loads the latest grabber from the app's site (updates automatically). */
export function shortBookmarklet(scriptUrl: string): string {
  const code =
    `(function(){var s=document.createElement('script');s.src='${scriptUrl}?v='+Date.now();` +
    `s.onerror=function(){alert('Không tải được công cụ Lấy truyện. Hãy dùng mã dấu trang đầy đủ trong Novel Reader.')};` +
    `document.body.appendChild(s)})()`;
  return `javascript:${code}`;
}

/** Full version: the whole grabber inside the bookmark (works even if the site blocks external scripts). */
export function fullBookmarklet(): string {
  return `javascript:${encodeURIComponent(GRABBER_JS)}`;
}

export const GRABBER_SIZE = GRABBER_JS.length;
