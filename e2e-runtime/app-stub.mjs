/**
 * Synthetic stand-in for the NxZenAI notebook API (in memory, synthetic data, local only) so the real
 * production build of the Python Lab UI can be exercised end to end. It records every request, so
 * tests can assert that no server execution endpoint is ever called.
 */
import { createServer } from "node:http";

const PORT = 4320;
const now = () => new Date().toISOString();
const TOKEN = "synthetic-app-e2e-token";
let state;
const calls = [];

const notebookRecord = (id, title) => ({ id, owner_id: "u1", title, description: null, visibility: "private", tags: [], execution_count: 0, created_at: now(), updated_at: now() });

function reset() {
  state = {
    // nb1 and nb2 belong to the synthetic user u1. Any other id (for example "nb-other", owned by
    // someone else) answers 404 exactly as the backend owner check does.
    notebooks: {
      nb1: { notebook: notebookRecord("nb1", "Demo notebook"), cells: [], files: [] },
      nb2: { notebook: notebookRecord("nb2", "Second notebook"), cells: [], files: [] },
    },
    seq: 0,
  };
  calls.length = 0;
}
reset();

const cell = (source, position) => ({
  id: `c${++state.seq}`, cell_type: "code", source, outputs: [], execution_count: null, metadata: {}, position,
  created_at: now(), updated_at: now(), execution_state: "idle", execution_duration_ms: null,
});

function send(res, status, body, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "http://127.0.0.1:3101",
    "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE", ...headers });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

async function body(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const path = url.pathname;
  if (req.method === "OPTIONS") return send(res, 204, "");
  if (path === "/__calls") return send(res, 200, calls);
  if (path === "/__reset") { reset(); return send(res, 204, ""); }
  if (path === "/__seed" && req.method === "POST") {
    const payload = JSON.parse((await body(req)).toString());
    // Either a list of sources for nb1, or { nb1: [...], nb2: [...] }.
    const byNotebook = Array.isArray(payload) ? { nb1: payload } : payload;
    for (const [id, sources] of Object.entries(byNotebook)) state.notebooks[id].cells = sources.map((source, index) => cell(source, index));
    return send(res, 200, byNotebook);
  }
  calls.push({ method: req.method, path, origin: req.headers.origin ?? null, authenticated: req.headers.authorization === `Bearer ${TOKEN}` });
  if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(res, 401, { success: false, message: "Not authenticated" });
  const ok = (data) => send(res, 200, { success: true, message: "ok", data });
  const m = path.match(/^\/api\/v1\/(.*)$/);
  const route = m ? m[1] : "";
  if (route === "auth/me") return ok({ id: "u1", email: "learner@example.test", username: "learner", full_name: "Synthetic Learner", role: "user", is_active: true, is_verified: true, account_status: "active" });
  const owned = route.match(/^notebooks\/([^/]+)(\/.*)?$/);
  if (owned && !state.notebooks[owned[1]]) return send(res, 404, { success: false, message: "Notebook not found" });
  const id = owned ? owned[1] : null;
  const nb = id ? state.notebooks[id] : null;
  const rest = owned ? owned[2] ?? "" : "";
  if (nb && rest === "") return ok(nb.notebook);
  if (nb && rest === "/cells" && req.method === "GET") return ok([...nb.cells].sort((a, b) => a.position - b.position));
  if (nb && rest === "/cells" && req.method === "POST") {
    const payload = JSON.parse((await body(req)).toString());
    const created = cell(payload.source ?? "", payload.position ?? nb.cells.length);
    created.cell_type = payload.cell_type ?? "code";
    nb.cells.push(created);
    return ok(created);
  }
  const cellMatch = nb && rest.match(/^\/cells\/(c\d+)$/);
  if (cellMatch && req.method === "PATCH") {
    const payload = JSON.parse((await body(req)).toString());
    const target = nb.cells.find((c) => c.id === cellMatch[1]);
    if (!target) return send(res, 404, { success: false });
    target.source = payload.source ?? target.source;
    target.updated_at = now();
    return ok(target);
  }
  if (cellMatch && req.method === "DELETE") { nb.cells = nb.cells.filter((c) => c.id !== cellMatch[1]); return ok(null); }
  if (nb && rest === "/files" && req.method === "GET") return ok(nb.files.map(({ bytes, ...meta }) => meta));
  if (nb && rest === "/files" && req.method === "POST") {
    const raw = await body(req);
    const text = raw.toString("latin1");
    const name = (text.match(/filename="([^"]+)"/) || [])[1] || "upload.csv";
    const start = text.indexOf("\r\n\r\n") + 4;
    const end = text.lastIndexOf("\r\n--");
    const bytes = raw.subarray(start, end);
    const file = { id: `f${++state.seq}`, original_filename: name, runtime_path: `/data/${name}`, content_type: "text/csv", size_bytes: bytes.length, created_at: now(), bytes };
    nb.files.push(file);
    const { bytes: _omit, ...meta } = file;
    return ok(meta);
  }
  const download = nb && rest.match(/^\/files\/(f\d+)\/download$/);
  if (download) {
    const file = nb.files.find((f) => f.id === download[1]);
    return file ? send(res, 200, file.bytes, { "Content-Type": "text/csv" }) : send(res, 404, { success: false });
  }
  if (route.endsWith("/clear")) return ok(null);
  // Server execution as production answers it (host execution disabled; runtime info as in backend #51).
  // Browser mode must never call these: every call is recorded and the tests assert none happened.
  if (nb && rest === "/runtime/info") return send(res, 200, { notebook_id: id, status: "stopped", python_version: "3.12", packages: [], gpu_available: false, gpu_details: null, execution_boundary: "disabled", execution_available: false, unavailable_reason: "HOST_EXECUTION_DISABLED", unavailable_message: "Python execution is temporarily unavailable while it moves to a secure sandbox. Your notebooks and files are saved and can still be edited." });
  if (nb && /^\/(cells\/c\d+\/execute|execute|execute-all|kernel\/.*)$/.test(rest)) return send(res, 503, { detail: { error_code: "HOST_EXECUTION_DISABLED", message: "disabled" } });
  // Anything else is unexpected.
  return send(res, 404, { success: false, message: "not stubbed" });
}).listen(PORT, "127.0.0.1", () => console.log("app stub listening"));
