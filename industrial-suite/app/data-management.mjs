// Super Admin Data Management page (/industrial-suite/admin/data-management).
// The page is static markup; ./partials/data-management.js loads test runs, previews and resets
// through /api/industrial/admin/data-management/* (Super Admin only, enforced by the backend).
import { shell } from '../components/suite-shell.mjs';

const STYLE = `<style>
.dm-runs { width: 100%; container-type: inline-size; }
.dm-runs table { min-width: 0 !important; }
.dm-runs th { white-space: normal !important; vertical-align: bottom !important; line-height: 1.25; }
.dm-runs th.dm-n, .dm-runs td.dm-n { text-align: right; font-variant-numeric: tabular-nums; padding-left: 8px !important; padding-right: 8px !important; }
.dm-runs td.dm-n { white-space: nowrap; }
.dm-runs td.dm-run { min-width: 210px; overflow-wrap: anywhere; }
.dm-runs td.dm-actions { width: 1%; }
.dm-actions-box { display: flex; flex-direction: column; gap: 6px; min-width: 176px; }
.dm-actions-box button, .dm-toolbar button { white-space: nowrap; min-width: 176px; }
.dm-status { display: inline-block; margin-top: 4px; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 800; background: #eef2f8; color: #46556d; }
.dm-status.reset { background: #e8f6ee; color: #1d6b3f; } .dm-status.blocked { background: #fdecec; color: #b91c1c; }
.dm-status.archived { background: #f1f1f1; color: #666; } .dm-status.active { background: #e6edff; color: #294e9e; }
.dm-toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: space-between; margin: 8px 0; }
.dm-toolbar label { display: inline-flex; gap: 6px; align-items: center; font-weight: 600; }
.dm-toolbar input[type=checkbox] { width: auto; min-height: 0; }
.dm-products { display: flex; flex-wrap: wrap; gap: 8px; }
.dm-meta { color: #5b6b82; }
/* Not enough room for the full table: each run becomes a card (counts in a grid, actions in a row). */
@container (max-width: 1040px) {
  .dm-runs table, .dm-runs tbody, .dm-runs tr, .dm-runs td { display: block; width: 100%; min-width: 0 !important; }
  .dm-runs thead { display: none; }
  .dm-runs tr { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 0 12px; padding: 12px 0; border-bottom: 1px solid #d5dce7; }
  .dm-runs td { border-bottom: 0 !important; padding: 5px 4px !important; }
  .dm-runs td.dm-run, .dm-runs td.dm-actions { grid-column: 1 / -1; width: auto; }
  .dm-runs td.dm-n { text-align: left; display: flex; justify-content: space-between; gap: 8px; background: #f7f9fc; border-radius: 6px; margin: 2px 0; padding: 5px 8px !important; }
  .dm-runs td.dm-n::before { content: attr(data-label); color: #46556d; font-weight: 700; white-space: normal; }
  .dm-actions-box { flex-direction: row; flex-wrap: wrap; min-width: 0; padding-top: 6px; }
  .dm-actions-box button { flex: 1 1 176px; }
}
@container (max-width: 400px) { .dm-actions-box button { flex-basis: 100%; min-width: 0; } }
</style>`;

const BODY = `<section class="card">
  <div class="nx-eyebrow">Super Admin · Test data</div>
  <h1>Data Management</h1>
  <p>Reset the operational data created by a test run so the same dataset can be uploaded and processed again.
  Only records attributed to a test run are deleted. Users, roles, product grants, organizations, NxZenAI identities,
  audit and security history, indexes and collections are never touched.</p>
  <p>Requests carry a test run when they send the <code>X-NxZenAI-Test-Run</code> header, or when a test run is
  selected below for this browser.</p>
</section>
<section class="card">
  <h2>Test runs</h2>
  <form id="dmCreate" style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">
    <label>Test run ID<input id="dmRunId" required pattern="[A-Z0-9][A-Z0-9._\\-]{2,79}" placeholder="PREDEPLOY-TEST-20261214-001"></label>
    <label>Description<input id="dmRunDesc" maxlength="300" placeholder="optional"></label>
    <button>Create test run</button>
  </form>
  <p id="dmActive"></p>
  <div class="dm-toolbar"><span id="dmCount"></span><label><input type="checkbox" id="dmShowArchived"> Show archived runs</label></div>
  <div id="dmRuns" class="dm-runs">Loading…</div>
</section>
<section class="card">
  <h2>Reset by product</h2>
  <p>Deletes the data of every test run in the selected product.</p>
  <div id="dmProducts" class="dm-products"></div>
</section>
<section class="card" id="dmPreview" hidden>
  <h2>Preview</h2>
  <div id="dmPlan"></div>
  <form id="dmConfirm">
    <label>Type <b id="dmExpect"></b> to confirm<input id="dmTyped" autocomplete="off" required></label>
    <button id="dmGo" class="danger">Reset</button> <button type="button" id="dmCancel">Cancel</button>
  </form>
</section>
<p id="dmStatus" role="status"></p>`;

export const dataManagementPage = (s, ctx) =>
  shell('Data Management', `${STYLE}${BODY}<script src="${ctx.base}/assets/data-management.js"></script>`, s, 'Data Management', ctx);
