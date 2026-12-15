// Platform pages, ported from portal.py. Markup and wording are unchanged; the long static bodies
// (sign-in, bootstrap, Team Access) are extracted verbatim into ./partials by AST from portal.py.
import { readFileSync } from 'node:fs';
import { esc, isAdmin, shell, titleRole } from '../components/suite-shell.mjs';

const partial = name => readFileSync(new URL(`./partials/${name}`, import.meta.url), 'utf8');
const LOGIN = partial('login.html');
const BOOTSTRAP = partial('bootstrap.html');
const TEAM_BODY = partial('team-admin.html');

export const loginPage = ctx => shell('Sign in', LOGIN, null, '', ctx);
export const bootstrapPage = ctx => shell('Bootstrap', BOOTSTRAP, null, '', ctx);

export function registerPage(invite, ctx) {
  const token = esc(invite);
  return shell('Register', `<section class="card" style="max-width:560px;margin:auto"><div class="eyebrow">Invitation required</div><h1>Create your local account</h1><p>Your email must match an unexpired, single-use invitation issued by an administrator.</p><form id="registerForm"><input type="hidden" name="invite" value="${token}"><label for="email">Invited email</label><input id="email" name="email" type="email" autocomplete="username" required><label for="password">New password</label><input id="password" name="password" type="password" autocomplete="new-password" minlength="14" required><label for="confirm">Confirm password</label><input id="confirm" name="confirm" type="password" autocomplete="new-password" minlength="14" required><p class="muted">At least 14 characters with uppercase, lowercase and a number.</p><p id="error" role="alert"></p><button>Complete registration</button></form></section><script>registerForm.onsubmit=async e=>{e.preventDefault();error.textContent='';const f=new FormData(e.target);if(f.get('password')!==f.get('confirm')){error.textContent='Passwords do not match';return}const r=await fetch('/api/industrial/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:f.get('email'),password:f.get('password'),invite_token:f.get('invite')})});if(r.ok)location=NXZ.basePath+'/';else{const d=await r.json();error.textContent=d.detail||'Registration failed'}}</script>`, null, '', ctx);
}

export function dashboardPage(s, products, ctx) {
  const b = ctx.base;
  const cards = products.map(p => {
    const stateClass = p.available ? 'ok' : 'warn', state = p.available ? 'Available' : 'Temporarily unavailable';
    return `<article class="card nx-product-card"><div class="nx-product-icon" aria-hidden="true">${p.mark}</div><div><div class="nx-eyebrow">Operational module</div><h2>${esc(p.name)}</h2><p>${esc(p.description)}</p><span class="pill ${stateClass}">${state}</span></div><a class="button nx-card-action" href="${b}/${p.id}/" aria-label="Open ${esc(p.name)}">Open</a></article>`;
  });
  const admin = isAdmin(s) ? 'Team Access' : 'My Access';
  const body = `<section class="nx-hero"><div class="nx-eyebrow">Applied AI for industrial operations</div><h1>Good to see you. Your operations workspace is ready.</h1><p>Move between authorized workflows without leaving this secure local origin. Synthetic demonstration records remain clearly identified inside each module.</p></section><div class="nx-dashboard-layout"><section><div class="nx-page-heading"><div><div class="nx-eyebrow">Authorized workspace</div><h2>Operational products</h2><p>Service status is checked from the running local applications.</p></div></div><div class="nx-product-list">${cards.join('') || '<div class="card"><h2>No product access assigned</h2><p>Contact your organization administrator.</p></div>'}</div></section><aside class="nx-access-panel"><section class="card"><div class="nx-eyebrow">Current access</div><h2>${esc(titleRole(s.role))}</h2><dl class="nx-meta-list"><div><dt>Organization</dt><dd>${esc(s.organization_id)}</dd></div><div><dt>Products</dt><dd>${s.products.length}</dd></div><div><dt>Session</dt><dd>Protected</dd></div></dl><a class="button secondary" href="${b}/team/">Open ${admin}</a></section><section class="card"><div class="nx-eyebrow">Environment</div><h2>Client demonstration</h2><p>This local pilot is not an enterprise-production readiness claim. Verify evidence before operational decisions.</p></section></aside></div>`;
  return shell('Industrial Suite', body, s, '', ctx);
}

export function myAccessPage(s, ctx) {
  const items = s.products.map(p => `<li><a href="${ctx.base}/${p}/">${esc(ctx.names[p] || p)}</a></li>`).join('');
  const body = `<section class="hero"><div class="eyebrow">My Access</div><h1>Your platform permissions</h1><p>Organization <b>${esc(s.organization_id)}</b> · Role <b>${esc(titleRole(s.role))}</b></p></section><section class="card" style="margin-top:20px"><h2>Assigned products</h2><ul>${items || '<li>No product access assigned</li>'}</ul><p class="muted">Contact your organization administrator to request a change. This view does not expose other team members.</p></section>`;
  return shell('My Access', body, s, 'My Access', ctx);
}

export const teamAdminPage = (s, ctx) => shell('Team Access', `${TEAM_BODY}<script src="${ctx.base}/assets/team-admin.js"></script>`, s, 'Team Access', ctx);

export const adminDeniedPage = (s, ctx) => shell('Access denied', `<section class="card"><div class="eyebrow">Access restricted</div><h1>Administration is not assigned</h1><p>Your account can view its own access at <a href="${ctx.base}/team/">My Access</a>, but cannot manage other users.</p></section>`, s, 'Access denied', ctx);

export const teamDeniedPage = (s, ctx) => shell('Access denied', `<section class="card"><h1>Team administration is restricted</h1><p>View your own assignments from <a href="${ctx.base}/team/">My Access</a>.</p></section>`, s, 'Access denied', ctx);

// portal.browser_error for HTML clients
export function errorPage(status, detail, s, ctx) {
  const title = status === 403 ? 'Access denied' : 'Page unavailable';
  const body = `<section class="card"><div class="eyebrow">${status}</div><h1>${title}</h1><p>${esc(detail)}</p><a class="button" href="${ctx.base}/">Return to suite overview</a></section>`;
  return shell(title, body, s, title, ctx);
}
