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

function reset() {
  state = {
    notebook: { id: "nb1", owner_id: "u1", title: "Demo notebook", description: null, visibility: "private", tags: [], execution_count: 0, created_at: now(), updated_at: now() },
    cells: [],
    files: [],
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
    const sources = JSON.parse((await body(req)).toString());
    state.cells = sources.map((source, index) => cell(source, index));
    return send(res, 200, state.cells);
  }
  calls.push({ method: req.method, path, origin: req.headers.origin ?? null, authenticated: req.headers.authorization === `Bearer ${TOKEN}` });
  if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(res, 401, { success: false, message: "Not authenticated" });
  const ok = (data) => send(res, 200, { success: true, message: "ok", data });
  const m = path.match(/^\/api\/v1\/(.*)$/);
  const route = m ? m[1] : "";
  if (route === "auth/me") return ok({ id: "u1", email: "learner@example.test", username: "learner", full_name: "Synthetic Learner", role: "user", is_active: true, is_verified: true, account_status: "active" });
  if (route === "notebooks/nb1") return ok(state.notebook);
  if (route === "notebooks/nb1/cells" && req.method === "GET") return ok([...state.cells].sort((a, b) => a.position - b.position));
  if (route === "notebooks/nb1/cells" && req.method === "POST") {
    const payload = JSON.parse((await body(req)).toString());
    const created = cell(payload.source ?? "", payload.position ?? state.cells.length);
    created.cell_type = payload.cell_type ?? "code";
    state.cells.push(created);
    return ok(created);
  }
  const cellMatch = route.match(/^notebooks\/nb1\/cells\/(c\d+)$/);
  if (cellMatch && req.method === "PATCH") {
    const payload = JSON.parse((await body(req)).toString());
    const target = state.cells.find((c) => c.id === cellMatch[1]);
    if (!target) return send(res, 404, { success: false });
    target.source = payload.source ?? target.source;
    target.updated_at = now();
    return ok(target);
  }
  if (cellMatch && req.method === "DELETE") { state.cells = state.cells.filter((c) => c.id !== cellMatch[1]); return ok(null); }
  if (route === "notebooks/nb1/files" && req.method === "GET") return ok(state.files.map(({ bytes, ...meta }) => meta));
  if (route === "notebooks/nb1/files" && req.method === "POST") {
    const raw = await body(req);
    const text = raw.toString("latin1");
    const name = (text.match(/filename="([^"]+)"/) || [])[1] || "upload.csv";
    const start = text.indexOf("\r\n\r\n") + 4;
    const end = text.lastIndexOf("\r\n--");
    const bytes = raw.subarray(start, end);
    const file = { id: `f${++state.seq}`, original_filename: name, runtime_path: `/data/${name}`, content_type: "text/csv", size_bytes: bytes.length, created_at: now(), bytes };
    state.files.push(file);
    const { bytes: _omit, ...meta } = file;
    return ok(meta);
  }
  const download = route.match(/^notebooks\/nb1\/files\/(f\d+)\/download$/);
  if (download) {
    const file = state.files.find((f) => f.id === download[1]);
    return file ? send(res, 200, file.bytes, { "Content-Type": "text/csv" }) : send(res, 404, { success: false });
  }
  if (route.endsWith("/clear")) return ok(null);
  // Anything else (including execute, kernel and runtime endpoints) is unexpected in browser mode.
  return send(res, 404, { success: false, message: "not stubbed" });
}).listen(PORT, "127.0.0.1", () => console.log("app stub listening"));
