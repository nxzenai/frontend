import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { kernelControlState } from "../src/utils/kernelControls.ts";
import {
  EXECUTION_UNAVAILABLE_MESSAGE,
  GATEWAY_TIMEOUT_MESSAGE,
  availabilityFromRuntimeInfo,
  executionErrorMessage,
  isExecutionDisabledError,
} from "../src/utils/executionAvailability.ts";

test("run and restart controls are disabled when execution is unavailable", () => {
  for (const status of ["stopped", "idle", "failed"]) {
    const controls = kernelControlState(status, false, "saved", false);
    assert.equal(controls.runDisabled, true, status);
    assert.equal(controls.restartDisabled, true, status);
  }
});

test("controls are unchanged when execution is available (default)", () => {
  assert.deepEqual(kernelControlState("idle", false, "saved"), kernelControlState("idle", false, "saved", true));
  assert.equal(kernelControlState("idle", false, "saved", true).runDisabled, false);
  assert.equal(kernelControlState("idle", false, "saved", true).restartDisabled, false);
});

test("runtime info with execution_available=false reports the server message", () => {
  const info = { execution_available: false, unavailable_reason: "HOST_EXECUTION_DISABLED", unavailable_message: "Temporarily off." };
  assert.deepEqual(availabilityFromRuntimeInfo(info), { available: false, message: "Temporarily off." });
  assert.equal(availabilityFromRuntimeInfo({ execution_available: false }).message, EXECUTION_UNAVAILABLE_MESSAGE);
});

test("older runtime info without the field is treated as available", () => {
  assert.deepEqual(availabilityFromRuntimeInfo({ status: "idle" }), { available: true, message: null });
  assert.deepEqual(availabilityFromRuntimeInfo(null), { available: true, message: null });
});

test("503 HOST_EXECUTION_DISABLED is recognised in both error envelope shapes", () => {
  assert.equal(isExecutionDisabledError(503, { error_code: "HOST_EXECUTION_DISABLED" }), true);
  assert.equal(isExecutionDisabledError(503, { detail: { error_code: "HOST_EXECUTION_DISABLED" } }), true);
  assert.equal(isExecutionDisabledError(503, { error_code: "OTHER" }), false);
  assert.equal(isExecutionDisabledError(500, { error_code: "HOST_EXECUTION_DISABLED" }), false);
  assert.equal(isExecutionDisabledError(504, "<html>Gateway Timeout</html>"), false);
});

test("gateway errors map to a friendly message, never raw server text", () => {
  for (const status of [502, 503, 504]) {
    assert.equal(executionErrorMessage(status, "<html>upstream timed out</html>", "fallback"), GATEWAY_TIMEOUT_MESSAGE);
  }
  assert.equal(executionErrorMessage(503, { error_code: "HOST_EXECUTION_DISABLED" }, "fallback"), EXECUTION_UNAVAILABLE_MESSAGE);
  assert.equal(executionErrorMessage(500, { detail: "Traceback ..." }, "Failed to execute cell."), "Failed to execute cell.");
  assert.equal(executionErrorMessage(undefined, undefined, "Failed to execute cell."), "Failed to execute cell.");
});

test("editor context guards every run path and keeps editing paths unguarded", () => {
  const full = readFileSync(new URL("../src/contexts/NotebookEditorContext.tsx", import.meta.url), "utf8");
  // Browser-runtime branches (feature flag, never call the server) come first; strip them and check
  // that every server execution path keeps its availability guard.
  const source = full
    .replace(/\n\s+if \(browserMode\) \{\n[\s\S]*?\n\s+return;\n\s+\}/g, "")
    .replace(/\n\s+if \(browserMode\) \{[^\n]*\}/g, "");
  assert.match(source, /async function executeCell\(cellId: string\) \{\n\s+if \(!notebook \|\| !executionAvailable\) return;/);
  assert.match(source, /async function runAllCells\(\) \{\n\s+if \(!notebook \|\| !executionAvailable\) return;/);
  assert.match(source, /async function runRange[^\n]*\n\s+if \(!executionAvailable\) return;/);
  assert.match(source, /async function restartKernel\(\) \{\n\s+if \(notebook && executionAvailable\)/);
  assert.match(source, /async function restartAndRunAll\(\) \{\n\s+if \(!notebook \|\| !executionAvailable\) return;/);
  for (const fn of ["updateCell", "uploadFile", "deleteFile", "downloadFile", "createCell", "updateNotebookTitle"]) {
    const body = source.slice(source.indexOf(`async function ${fn}(`)).split("\n  async function ")[0];
    assert.ok(body.length > 0, fn);
    assert.doesNotMatch(body, /executionAvailable/, `${fn} must not depend on execution availability`);
  }
});

test("cell and toolbar run buttons are wired to availability and a banner is shown", () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
  assert.match(read("../src/components/notebook/CellContainer.tsx"), /runDisabled=\{!executionAvailable\}/);
  assert.match(read("../src/components/notebook/CellToolbar.tsx"), /disabled=\{runBlocked\}/);
  assert.match(read("../src/components/notebook/NotebookToolbar.tsx"), /kernelControlState\(kernelStatus, saving, saveStatus, executionAvailable\)/);
  assert.match(read("../src/components/notebook/NotebookEditor.tsx"), /execution-unavailable-banner/);
});
