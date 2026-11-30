import { READER_RUNTIME_JS } from './generated/readerRuntime';

const CSS = `
:root { --fg:#222; --bg:#fff; --muted:#888; --accent:#a4612b; --mark:rgba(255,214,102,.5);
  --font:serif; --size:18px; --weight:400; --lh:1.6; --ls:0px; --ps:.7em; --align:justify; --indent:0; }
* { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
html, body { margin:0; padding:0; background:var(--bg); color:var(--fg); -webkit-text-size-adjust:100%; text-size-adjust:100%; }
html.paginated, html.paginated body { height:100%; overflow:hidden; overscroll-behavior:none; }
html.continuous body { overflow-x:hidden; }
#viewport { position:relative; }
html.paginated #viewport { position:fixed; inset:0; overflow:hidden; }
#flow { font-family:var(--font); font-size:var(--size); font-weight:var(--weight); line-height:var(--lh);
  letter-spacing:var(--ls); text-align:var(--align); -webkit-hyphens:auto; hyphens:auto;
  overflow-wrap:break-word; word-wrap:break-word; orphans:2; widows:2;
  -webkit-user-select:text; user-select:text; -webkit-touch-callout:default;
  will-change:transform; column-fill:auto; -webkit-column-fill:auto; }
#flow > section { direction:ltr; }
#flow p { margin:0 0 var(--ps) 0; text-indent:var(--indent); direction:ltr; }
.ch-title { font-size:1.32em; line-height:1.35; font-weight:650; text-align:center; text-indent:0; letter-spacing:0;
  margin:1.4em 0 1.5em; padding:0 .5em; -webkit-column-break-after:avoid; break-after:avoid; color:var(--fg); }
html.continuous section.chapter + section.chapter { margin-top:3.5em; padding-top:2.5em; border-top:1px solid var(--muted); border-top-color:color-mix(in srgb, var(--muted) 35%, transparent); }
mark { background:var(--mark); color:inherit; border-radius:2px; padding:0 1px; }
#end-marker { display:inline-block; width:0; height:0; }
::selection { background:color-mix(in srgb, var(--accent) 30%, transparent); }
`;

/** Static reader page; content and settings arrive later via messages. */
export const READER_HTML = `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<style>${CSS}</style></head><body><div id="viewport"><div id="flow"></div></div>
<script>${READER_RUNTIME_JS}</script></body></html>`;
