import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..", "..");

function collectSrcFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...collectSrcFiles(full));
    } else if (entry.endsWith(".js")) {
      results.push("./" + path.relative(ROOT, full).replaceAll("\\", "/"));
    }
  }
  return results;
}

test("manifest.webmanifest defines valid PWA metadata and existing icons", () => {
  const manifest = JSON.parse(readFileSync(path.join(ROOT, "manifest.webmanifest"), "utf8"));
  assert.equal(manifest.id, "./");
  assert.equal(manifest.name, "NextMove");
  assert.equal(manifest.short_name, "NextMove");
  assert.equal(manifest.start_url, "./");
  assert.equal(manifest.scope, "./");
  assert.equal(manifest.display, "standalone");
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);

  let has192 = false;
  let has512 = false;
  let hasMaskable = false;
  for (const icon of manifest.icons) {
    assert.ok(existsSync(path.join(ROOT, icon.src)), `Missing icon: ${icon.src}`);
    assert.notEqual(icon.purpose, "any maskable", "Do not combine any and maskable in one icon");
    if (icon.sizes === "192x192") has192 = true;
    if (icon.sizes === "512x512" && icon.purpose !== "maskable") has512 = true;
    if (icon.sizes === "512x512" && icon.purpose === "maskable") hasMaskable = true;
  }
  assert.ok(has192 && has512 && hasMaskable);
});

test("sw.js APP_SHELL precaches all source modules and existing files", () => {
  const swSource = readFileSync(path.join(ROOT, "sw.js"), "utf8");
  const match = swSource.match(/const APP_SHELL = \[([\s\S]*?)\];/);
  assert.ok(match, "APP_SHELL array must be defined in sw.js");
  const entries = [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);

  for (const entry of entries) {
    const target = entry === "./" ? "index.html" : entry.replace(/^\.\//, "");
    assert.ok(existsSync(path.join(ROOT, target)), `APP_SHELL entry missing on disk: ${entry}`);
  }

  const srcModules = collectSrcFiles(path.join(ROOT, "src"));
  for (const mod of srcModules) {
    assert.ok(entries.includes(mod), `Source module missing from sw.js APP_SHELL: ${mod}`);
  }

  for (const core of ["./index.html", "./styles.css", "./app.js", "./offline.html", "./offline.css", "./manifest.webmanifest"]) {
    assert.ok(entries.includes(core), `Core file missing from sw.js APP_SHELL: ${core}`);
  }
});
