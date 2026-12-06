import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, rgb, grayscale, StandardFonts, pushGraphicsState, popGraphicsState, concatTransformationMatrix } from "pdf-lib";
import { analyze, luminance } from "../src/index.js";

async function build(fn) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  await fn(doc, font);
  return doc.save();
}

test("flags text that sits under a black box", async () => {
  const bytes = await build((doc, font) => {
    const p = doc.addPage([300, 200]);
    p.drawText("Account 12345678", { x: 50, y: 100, size: 14, font });
    p.drawRectangle({ x: 45, y: 96, width: 140, height: 20, color: rgb(0, 0, 0) });
  });
  const r = await analyze(bytes);
  assert.equal(r.pageCount, 1);
  assert.equal(r.leakCount, 1);
  assert.equal(r.pages[0].leaks[0].text, "Account 12345678");
  assert.equal(r.pages[0].darkBoxes, 1);
});

test("a box with no text under it is clean, and other text is not flagged", async () => {
  const bytes = await build((doc, font) => {
    const p = doc.addPage([300, 200]);
    p.drawText("Public heading", { x: 50, y: 160, size: 14, font });
    p.drawRectangle({ x: 45, y: 96, width: 140, height: 20, color: rgb(0, 0, 0) });
  });
  const r = await analyze(bytes);
  assert.equal(r.leakCount, 0);
  assert.equal(r.pages[0].darkBoxes, 1);
  assert.equal(r.pages[0].textRuns, 1);
});

test("a light grey box is not treated as a redaction box", async () => {
  const bytes = await build((doc, font) => {
    const p = doc.addPage([300, 200]);
    p.drawText("Highlighted line", { x: 50, y: 100, size: 14, font });
    p.drawRectangle({ x: 45, y: 96, width: 140, height: 20, color: grayscale(0.85) });
  });
  const r = await analyze(bytes);
  assert.equal(r.leakCount, 0);
  assert.equal(r.pages[0].darkBoxes, 0);
});

test("a dark grey fill counts as dark by default", async () => {
  const bytes = await build((doc, font) => {
    const p = doc.addPage([300, 200]);
    p.drawText("Dark grey cover", { x: 50, y: 100, size: 14, font });
    p.drawRectangle({ x: 45, y: 96, width: 140, height: 20, color: grayscale(0.1) });
  });
  const r = await analyze(bytes);
  assert.equal(r.leakCount, 1);
});

test("applies the current transformation matrix to the box", async () => {
  const bytes = await build((doc, font) => {
    const p = doc.addPage([300, 200]);
    p.pushOperators(pushGraphicsState(), concatTransformationMatrix(2, 0, 0, 2, 0, 0));
    p.drawText("Scaled secret", { x: 20, y: 40, size: 7, font });
    p.drawRectangle({ x: 18, y: 38, width: 80, height: 10, color: rgb(0, 0, 0) });
    p.pushOperators(popGraphicsState());
  });
  const r = await analyze(bytes);
  assert.equal(r.leakCount, 1);
  assert.equal(r.pages[0].leaks[0].text, "Scaled secret");
});

test("reports the page number of the leak in a multi-page file", async () => {
  const bytes = await build((doc, font) => {
    const a = doc.addPage([300, 200]);
    a.drawText("Nothing hidden here", { x: 50, y: 100, size: 14, font });
    const b = doc.addPage([300, 200]);
    b.drawText("SSN 000-00-0000", { x: 50, y: 100, size: 14, font });
    b.drawRectangle({ x: 45, y: 96, width: 140, height: 20, color: rgb(0, 0, 0) });
  });
  const r = await analyze(bytes);
  assert.equal(r.pageCount, 2);
  assert.equal(r.pages[0].leaks.length, 0);
  assert.equal(r.pages[1].leaks.length, 1);
});

test("a page with only a box and no text reports zero text runs", async () => {
  const bytes = await build((doc) => {
    const p = doc.addPage([300, 200]);
    p.drawRectangle({ x: 45, y: 96, width: 140, height: 20, color: rgb(0, 0, 0) });
  });
  const r = await analyze(bytes);
  assert.equal(r.pages[0].textRuns, 0);
  assert.equal(r.leakCount, 0);
});

test("luminance is 0 for black and 1 for white", () => {
  assert.equal(luminance(0, 0, 0), 0);
  assert.ok(Math.abs(luminance(255, 255, 255) - 1) < 1e-9);
});

test("rejects data that is not a PDF", async () => {
  await assert.rejects(() => analyze(new TextEncoder().encode("not a pdf")));
});
