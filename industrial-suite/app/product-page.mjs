// Product page composition, ported from portal._rewrite (HTML branch). The product markup itself
// comes from src/products/<key>/ (the legacy UI plus the documented URL rewrites).
import { esc, headTags, LOGOUT_SCRIPT, PRODUCT_NAME, suiteShell } from '../components/suite-shell.mjs';

// Absolute API origin for href/src attributes (fetch() calls are also covered by the API client).
export function withApiOrigin(text, ctx) {
  if (!ctx.api) return text;
  return text.replaceAll('"/api/industrial/', `"${ctx.api}/api/industrial/`).replaceAll("'/api/industrial/", `'${ctx.api}/api/industrial/`);
}

export function composeProductPage(html, key, s, ctx) {
  let text = withApiOrigin(html, ctx);
  const b = ctx.base;
  // API client before any product script.
  text = text.replace(/<head>/i, m => m + headTags(ctx));
  text = text.replace('</head>', `<link rel="stylesheet" href="${b}/assets/industrial-ui.css"><script defer src="${b}/assets/industrial-ui.js"></script></head>`);
  const start = text.indexOf('<body'), end = text.indexOf('>', start);
  let open = text.slice(start, end + 1);
  open = open.includes('class=') ? open.replace('class="', 'class="nx-gateway ') : open.slice(0, -1) + ` class="nx-gateway" data-product="${esc(key)}">`;
  text = text.slice(0, start) + open + suiteShell(s, key, PRODUCT_NAME[key], ctx) + text.slice(end + 1);
  return text.replace('</body>', LOGOUT_SCRIPT(ctx) + '</body>');
}
