#!/usr/bin/env node
/**
 * Vendors the pinned Pyodide build for the Python Lab browser runtime.
 *
 *   node scripts/vendor-pyodide.mjs [--cache <dir>] [--offline] [--if-enabled]
 *
 * Runs automatically as "prebuild"; with --if-enabled it does nothing unless the runtime flag is on.
 *
 * 1. Downloads the official release tarball named in the manifest (or reuses a cached copy).
 * 2. Refuses to continue unless its SHA-256 matches the manifest.
 * 3. Extracts only the files listed in the manifest into public/py-runtime/pyodide/<version>/.
 * 4. Verifies every extracted file against the manifest, and every wheel against Pyodide's own lock.
 * 5. Writes allowed-lock.json (the official lock reduced to the allowed packages) and runtime-manifest.json.
 *
 * The extracted files are not committed; the manifest pins exactly what may be served.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "src/lib/pyRuntime/pyodide-manifest.json"), "utf8"));
const args = process.argv.slice(2);
if (args.includes("--if-enabled") && process.env.NEXT_PUBLIC_PYTHON_BROWSER_RUNTIME !== "true") {
  console.log("vendor-pyodide: browser runtime disabled (NEXT_PUBLIC_PYTHON_BROWSER_RUNTIME != true); skipping");
  process.exit(0);
}
const cacheDir = resolve(args.includes("--cache") ? args[args.indexOf("--cache") + 1] : join(root, ".pyodide-cache"));
const offline = args.includes("--offline");
const target = join(root, "public/py-runtime/pyodide", manifest.version);
const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");

function fail(message) {
  console.error(`vendor-pyodide: ${message}`);
  process.exit(1);
}

const tarball = join(cacheDir, manifest.source.split("/").pop());
if (!existsSync(tarball)) {
  if (offline) fail(`${tarball} is missing and --offline was given`);
  mkdirSync(cacheDir, { recursive: true });
  const response = await fetch(manifest.source);
  if (!response.ok) fail(`download failed: HTTP ${response.status}`);
  writeFileSync(tarball, Buffer.from(await response.arrayBuffer()));
}
const tarballHash = sha256(readFileSync(tarball));
if (tarballHash !== manifest.source_sha256) fail(`release tarball SHA-256 mismatch (${tarballHash})`);

const names = Object.keys(manifest.files).filter((name) => name !== "allowed-lock.json");
const scratch = mkdtempSync(join(tmpdir(), "pyodide-vendor-"));
try {
  // bsdtar and GNU tar both refuse absolute paths and ".." members by default; only named members are extracted.
  execFileSync("tar", ["-xjf", tarball, "-C", scratch, ...names.map((name) => `pyodide/${name}`)], { stdio: "inherit" });
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  for (const name of names) {
    const bytes = readFileSync(join(scratch, "pyodide", name));
    if (sha256(bytes) !== manifest.files[name].sha256) fail(`${name}: SHA-256 does not match the manifest`);
    writeFileSync(join(target, name), bytes);
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

const lock = JSON.parse(readFileSync(join(target, "pyodide-lock.json"), "utf8"));
const allowedPackages = {};
for (const [name, entry] of Object.entries(manifest.packages)) {
  const official = lock.packages[name];
  if (!official) fail(`${name} is not in the official lock`);
  if (official.file_name !== entry.file || official.sha256 !== manifest.files[entry.file].sha256) {
    fail(`${name}: manifest disagrees with the official lock`);
  }
  allowedPackages[name] = official;
}
for (const entry of Object.values(allowedPackages)) {
  for (const dependency of entry.depends) if (!allowedPackages[dependency]) fail(`dependency ${dependency} is not vendored`);
}
const allowedLock = JSON.stringify({ info: lock.info, packages: allowedPackages });
const allowedLockHash = sha256(Buffer.from(allowedLock));
if (manifest.files["allowed-lock.json"] && manifest.files["allowed-lock.json"].sha256 !== allowedLockHash) {
  fail("allowed-lock.json differs from the manifest");
}
writeFileSync(join(target, "allowed-lock.json"), allowedLock);

// Hashes the worker re-checks at start-up, so a partial or mixed deployment refuses to run.
const core = ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "allowed-lock.json"];
const runtimeManifest = {
  version: manifest.version,
  files: Object.fromEntries(core.map((name) => [name, name === "allowed-lock.json" ? allowedLockHash : manifest.files[name].sha256])),
};
writeFileSync(join(target, "runtime-manifest.json"), JSON.stringify(runtimeManifest, null, 2));
console.log(`vendor-pyodide: ${names.length} files verified into ${target}; allowed-lock ${allowedLockHash}`);
