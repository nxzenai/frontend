// Suite chrome, ported from portal.py (suite_shell / shell) with identical markup, classes and text.
// Only URLs change: every link is prefixed with the frontend base path, and sign-out calls the
// unified backend (/api/industrial/auth/logout) through the shared API client.

export const PRODUCT_ORDER = ['docflow', 'copilot', 'inventory', 'quality', 'maintenance', 'energy'];
export const PRODUCT_MARK = { docflow: 'DF', copilot: 'IC', inventory: 'IQ', quality: 'QV', maintenance: 'PM', energy: 'EI' };
export const PRODUCT_NAME = { docflow: 'DocFlow', copilot: 'Industrial Copilot', inventory: 'InventoryIQ', quality: 'QualityVision', maintenance: 'Predictive Maintenance', energy: 'Energy Intelligence' };

// Python html.escape(value, quote=True)
export const esc = value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
// Python str.title() for role identifiers such as "organization_admin"
export const titleRole = role => String(role).replace(/_/g, ' ').replace(/[A-Za-z]+/g, w => w[0].toUpperCase() + w.slice(1).toLowerCase());
export const isAdmin = s => s.role === 'super_admin' || s.role === 'organization_admin';

export function headTags(ctx) {
  // API client first, so every later script (portal or product) already has the configured fetch.
  return `<script>window.NXZ_CONFIG=${JSON.stringify({ apiBase: ctx.api, basePath: ctx.base })}</script><script src="${ctx.base}/assets/api-client.js"></script>`;
}

// NxZenAI integration: signing out of the Industrial Suite ends the Industrial session only (session
// and CSRF cookies revoked by the backend); the NxZenAI sign-in is kept. Back to the Industrial
// sign-in page, and the nxz_industrial_signed_out marker keeps Industrial pages from silently
// exchanging the NxZenAI session until the user enters again from the NxZenAI dashboard.
export const LOGOUT_SCRIPT = ctx => `<script>document.getElementById('nx-platform-logout')?.addEventListener('click',async()=>{document.cookie='nxz_industrial_signed_out=1; path=/; SameSite=Lax';const c=document.cookie.match(/(?:^|; )nxzenai_csrf=([^;]+)/);try{await fetch('/api/industrial/auth/logout',{method:'POST',headers:{'X-CSRF-Token':decodeURIComponent(c?.[1]||'')}})}catch(e){}location=${JSON.stringify(ctx.base + '/login')}});</script>`;

export function suiteShell(s, current, context, ctx) {
  const b = ctx.base;
  const links = [['', 'OV', 'Overview'], ...s.products.map(p => [p, PRODUCT_MARK[p], PRODUCT_NAME[p]])];
  let nav = '';
  for (const [p, mark, label] of links) {
    const active = current === (p || 'overview') ? 'aria-current="page"' : '';
    nav += p
      ? `<a href="${b}/${p}/" ${active}><span class="nx-nav-mark">${mark}</span>${esc(label)}</a>`
      : `<a href="${b}/" ${active}><span class="nx-nav-mark">${mark}</span>${label}</a>`;
  }
  const admin = isAdmin(s) ? 'Team Access' : 'My Access';
  const teamActive = current === 'team' ? 'aria-current="page"' : '';
  nav += `<div class="nx-nav-label" style="margin-top:20px">Access</div><a href="${b}/team/" ${teamActive}><span class="nx-nav-mark">AC</span>${admin}</a>`;
  // Super Admin test-data reset (NxZenAI integration).
  if (s.role === 'super_admin') nav += `<a href="${b}/admin/data-management" ${context === 'Data Management' ? 'aria-current="page"' : ''}><span class="nx-nav-mark">DM</span>Data Management</a>`;
  return `<div class="nx-suite-shell"><header class="nx-shell-header"><button class="nx-mobile-menu nx-logout" data-nx-menu aria-label="Open navigation" aria-expanded="false">☰</button><a class="nx-brand" href="${b}/" aria-label="NxZenAI Industrial Suite home"><img src="${b}/assets/nxzenai-logo.webp" alt="NxZenAI"></a><div class="nx-header-context"><small>Industrial Suite</small><b>${esc(context)}</b></div><div class="nx-header-spacer"></div><div class="nx-identity"><b>${esc(s.email)}</b><span>${esc(s.organization_id)} · ${esc(titleRole(s.role))}</span></div><button class="nx-logout" id="nx-platform-logout" type="button">Sign out</button></header><aside class="nx-shell-sidebar"><div class="nx-nav-label">Workspace</div><nav class="nx-shell-nav" aria-label="Suite navigation">${nav}</nav><div class="nx-sidebar-footer">Protected local pilot<br>Six active products · controlled access</div></aside><button class="nx-shell-overlay" data-nx-overlay aria-label="Close navigation"></button></div>`;
}

export function shell(title, body, s, breadcrumb, ctx) {
  const b = ctx.base;
  const head = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · NxZenAI</title>${headTags(ctx)}<link rel="stylesheet" href="${b}/assets/industrial-ui.css"></head>`;
  if (!s) {
    return head + `<body><div class="nx-auth"><section class="nx-auth-brand"><img src="${b}/assets/nxzenai-logo.webp" alt="NxZenAI"><div class="nx-eyebrow">Industrial operations workspace</div><h1>Evidence-led decisions across the plant.</h1><p>One secure local workspace for procurement, production, inventory, quality, maintenance and energy operations.</p></section><main class="nx-auth-content">${body}</main></div><script src="${b}/assets/industrial-ui.js"></script></body></html>`;
  }
  const label = breadcrumb || title;
  const current = (label === 'Team Access' || label === 'My Access') ? 'team' : title === 'Industrial Suite' ? 'overview' : '';
  const crumb = `<div class="nx-breadcrumbs"><a href="${b}/">Industrial Suite</a><span aria-hidden="true">/</span><b>${esc(label)}</b></div>`;
  return head + `<body><div class="nx-shell">${suiteShell(s, current, label, ctx)}<main class="nx-shell-main"><div class="nx-content">${crumb}${body}</div></main></div>${LOGOUT_SCRIPT(ctx)}<script src="${b}/assets/industrial-ui.js"></script></body></html>`;
}
