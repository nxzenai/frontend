// Data Management page behaviour. All calls go through the Industrial API client (credentials and
// API origin) to /api/industrial/admin/data-management/*; the backend enforces Super Admin.
(() => {
  const API = '/api/industrial/admin/data-management';
  const RUN_COOKIE = 'nxz_test_run';
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const csrf = () => decodeURIComponent((document.cookie.match(/(?:^|; )nxzenai_csrf=([^;]+)/) || [])[1] || '');
  const activeRun = () => decodeURIComponent((document.cookie.match(/(?:^|; )nxz_test_run=([^;]+)/) || [])[1] || '');
  const when = t => (t ? new Date(t * 1000).toLocaleString() : '—');
  let products = [];
  let pending = null;

  async function call(path, init = {}) {
    const headers = { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.method === 'POST' ? { 'X-CSRF-Token': csrf() } : {}) };
    const r = await fetch(API + path, { ...init, headers });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(typeof body.detail === 'string' ? body.detail : `Request failed (${r.status})`), { body });
    return body;
  }
  const status = (text, bad) => { $('dmStatus').textContent = text; $('dmStatus').style.color = bad ? '#b91c1c' : ''; };

  const stopUsing = () => { document.cookie = `${RUN_COOKIE}=; Max-Age=0; path=/; SameSite=Lax`; };
  const LABEL = { open: 'Open', reset: 'Reset', blocked: 'Blocked', archived: 'Archived', unregistered: 'Unregistered' };

  function renderActive() {
    const run = activeRun();
    $('dmActive').innerHTML = run
      ? `This browser attributes product writes to <b>${esc(run)}</b>. <button type="button" id="dmStop" class="secondary">Stop Using</button>`
      : 'This browser is not using a test run.';
  }

  function actions(r, active) {
    const id = esc(r.test_run_id);
    const out = [];
    if (r.status !== 'archived') out.push(`<button type="button" data-preview="${id}">Reset This Test Run</button>`);
    if (active) out.push(`<button type="button" class="secondary" data-stop="${id}">Stop Using</button>`);
    else if (['open', 'reset', 'blocked'].includes(r.status)) out.push(`<button type="button" class="secondary" data-use="${id}">Use in This Browser</button>`);
    if (r.archivable) out.push(`<button type="button" class="secondary" data-archive="${id}">Archive Run</button>`);
    return `<div class="dm-actions-box">${out.join('')}</div>`;
  }

  async function load() {
    const data = await call('/test-runs' + ($('dmShowArchived').checked ? '?include_archived=true' : ''));
    products = data.products;
    const active = activeRun();
    const head = `<thead><tr><th>Test run</th>${products.map(p => `<th class="dm-n">${esc(p.label)}</th>`).join('')}<th class="dm-n">Total</th><th>Actions</th></tr></thead>`;
    const rows = data.runs.map(r => `<tr><td class="dm-run"><b>${esc(r.test_run_id)}</b>${r.description ? `<br><small>${esc(r.description)}</small>` : ''}<br>
      <span class="dm-status ${esc(r.status)}">${esc(LABEL[r.status] || r.status)}</span>${r.test_run_id === active ? ' <span class="dm-status active">In use here</span>' : ''}
      ${r.blocked ? `<br><small style="color:#b91c1c">${r.blocked} ownership conflict(s): reset blocked</small>` : ''}
      <br><small class="dm-meta">Created ${esc(when(r.created))}${r.created_by ? ' by ' + esc(r.created_by) : ''}${r.last_reset_at ? '<br>Last reset ' + esc(when(r.last_reset_at)) : ''}${r.archived_at ? '<br>Archived ' + esc(when(r.archived_at)) : ''}</small></td>
      ${products.map(p => `<td class="dm-n" data-label="${esc(p.label)}">${r.records[p.key] || 0}</td>`).join('')}<td class="dm-n" data-label="Total"><b>${r.total}</b></td>
      <td class="dm-actions">${actions(r, r.test_run_id === active)}</td></tr>`).join('');
    $('dmRuns').innerHTML = data.runs.length ? `<table>${head}<tbody>${rows}</tbody></table>` : '<p>No test runs to show.</p>';
    $('dmCount').textContent = `${data.runs.length} run(s) shown` + (data.archived && !$('dmShowArchived').checked ? ` · ${data.archived} archived hidden` : '');
    $('dmProducts').innerHTML = products.map(p => `<button type="button" data-product="${esc(p.key)}">Reset ${esc(p.label)} Test Data</button>`).join('')
      + '<button type="button" data-product="all" class="danger">Reset All Test Data (all six products)</button>';
    renderActive();
  }

  async function archive(run) {
    if (!confirm(`Archive ${run}? Only the registry entry is archived; no records, audit history, users, roles or grants are deleted.`)) return;
    const result = await call('/archive', { method: 'POST', body: JSON.stringify({ test_run_id: run }) });
    if (activeRun() === run) stopUsing();
    status(`${run} archived (correlation ${result.correlation_id}).`);
    await load();
  }

  async function preview(run, product) {
    const q = new URLSearchParams({ ...(run ? { test_run_id: run } : {}), product: product || 'all' });
    const plan = await call('/preview?' + q);
    pending = { test_run_id: run || null, product: product || 'all', confirmation: plan.confirmation };
    const lines = Object.entries(plan.products).map(([, p]) => `<tr><td>${esc(p.label)}</td><td>${p.records}</td><td><small>${Object.entries(p.collections).map(([c, n]) => `${esc(c)}: ${n}`).join('<br>') || '—'}</small></td></tr>`).join('');
    $('dmPlan').innerHTML = `<p><b>${esc(run || 'All test data')}</b> · ${esc(product && product !== 'all' ? products.find(p => p.key === product)?.label : 'all six products')}</p>
      <table><tr><th>Product</th><th>Records to delete</th><th>Collections</th></tr>${lines}</table><p><b>Total: ${plan.total}</b></p>
      ${plan.blocked ? `<p style="color:#b91c1c">Blocked: ${plan.blocked} write(s) cross test-run ownership, so the reset would be refused. Nothing will be deleted.</p>` : ''}
      <p><small>Never deleted: ${plan.protected.map(esc).join('; ')}.</small></p>`;
    $('dmExpect').textContent = plan.confirmation;
    $('dmTyped').value = '';
    $('dmGo').disabled = !!plan.blocked;
    $('dmPreview').hidden = false;
    $('dmPreview').scrollIntoView({ behavior: 'smooth' });
  }

  document.addEventListener('click', async e => {
    const t = e.target;
    try {
      if (t.dataset.preview) await preview(t.dataset.preview, 'all');
      else if (t.dataset.product) await preview(null, t.dataset.product);
      else if (t.dataset.use) { document.cookie = `${RUN_COOKIE}=${encodeURIComponent(t.dataset.use)}; path=/; SameSite=Lax`; await load(); }
      else if (t.id === 'dmStop' || t.dataset.stop) { stopUsing(); await load(); }
      else if (t.dataset.archive) await archive(t.dataset.archive);
      else if (t.id === 'dmCancel') { $('dmPreview').hidden = true; pending = null; }
    } catch (err) { status(err.message, true); }
  });

  $('dmCreate').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await call('/test-runs', { method: 'POST', body: JSON.stringify({ test_run_id: $('dmRunId').value.trim(), description: $('dmRunDesc').value.trim() }) });
      status('Test run created.'); e.target.reset(); await load();
    } catch (err) { status(err.message, true); }
  });

  $('dmConfirm').addEventListener('submit', async e => {
    e.preventDefault();
    if (!pending) return;
    try {
      const result = await call('/reset', { method: 'POST', body: JSON.stringify({ ...pending, confirmation: $('dmTyped').value }) });
      status(`Reset complete: ${result.total} record(s) deleted (correlation ${result.correlation_id}).`);
      $('dmPreview').hidden = true; pending = null; await load();
    } catch (err) { status(err.message, true); }
  });

  $('dmShowArchived').addEventListener('change', () => load().catch(err => status(err.message, true)));
  load().catch(err => status(err.message, true));
})();
