import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";

const bin = new URL("../bin/pdf-redaction-check.js", import.meta.url).pathname;

async function pdf(withText) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p = doc.addPage([300, 200]);
  if (withText) p.drawText("Account 12345678", { x: 50, y: 100, size: 14, font });
  p.drawRectangle({ x: 45, y: 96, width: 140, height: 20, color: rgb(0, 0, 0) });
  return doc.save();
}

test("exit code 1 and a readable line when text sits under a box", async () => {
  const dir = mkdtempSync(join(tmpdir(), "prc-"));
  const file = join(dir, "leak.pdf");
  writeFileSync(file, await pdf(true));
  const r = spawnSync("node", [bin, file], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /1 text run\(s\) under dark boxes/);
  assert.match(r.stdout, /Account 12345678/);
});

test("exit code 0 when nothing is under the box", async () => {
  const dir = mkdtempSync(join(tmpdir(), "prc-"));
  const file = join(dir, "clean.pdf");
  writeFileSync(file, await pdf(false));
  const r = spawnSync("node", [bin, file], { encoding: "utf8" });
  assert.equal(r.status, 0);
});

test("exit code 2 for a missing file", () => {
  const r = spawnSync("node", [bin, "/nonexistent/file.pdf"], { encoding: "utf8" });
  assert.equal(r.status, 2);
});

test("--json prints parseable output", async () => {
  const dir = mkdtempSync(join(tmpdir(), "prc-"));
  const file = join(dir, "leak.pdf");
  writeFileSync(file, await pdf(true));
  const r = spawnSync("node", [bin, "--json", file], { encoding: "utf8" });
  const data = JSON.parse(r.stdout);
  assert.equal(data.leakCount, 1);
});
