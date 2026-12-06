import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";

const { OPS } = pdfjs;

const FILL_OPS = new Set([
  OPS.fill,
  OPS.eoFill,
  OPS.fillStroke,
  OPS.eoFillStroke,
  OPS.closeFillStroke,
  OPS.closeEOFillStroke,
]);

// Relative luminance of an sRGB colour given as 0..255 channels. Good enough for
// "is this fill close to black"; it is not a colour-management routine.
export function luminance(r, g, b) {
  const lin = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function mul(m, n) {
  // m applied after n, PDF row-vector convention: [a b c d e f]
  return [
    n[0] * m[0] + n[1] * m[2],
    n[0] * m[1] + n[1] * m[3],
    n[2] * m[0] + n[3] * m[2],
    n[2] * m[1] + n[3] * m[3],
    n[4] * m[0] + n[5] * m[2] + m[4],
    n[4] * m[1] + n[5] * m[3] + m[5],
  ];
}

function apply(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function bboxOf(points) {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function overlapRatio(text, rect) {
  const w = Math.min(text[2], rect[2]) - Math.max(text[0], rect[0]);
  const h = Math.min(text[3], rect[3]) - Math.max(text[1], rect[1]);
  if (w <= 0 || h <= 0) return 0;
  const area = (text[2] - text[0]) * (text[3] - text[1]);
  if (area <= 0) return 0;
  return (w * h) / area;
}

// Collect filled, axis-aligned boxes. pdf.js turns a `re` operator into a closed
// path of four straight segments, so a box is a path with exactly that shape.
function collectDarkRects(opList, maxLuminance) {
  const rects = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack = [];
  let fillLum = 0; // PDF default fill colour is black
  const pending = [];

  for (let i = 0; i < opList.fnArray.length; i++) {
    const fn = opList.fnArray[i];
    const args = opList.argsArray[i];
    if (fn === OPS.save) {
      stack.push({ ctm, fillLum });
    } else if (fn === OPS.restore) {
      const s = stack.pop();
      if (s) {
        ctm = s.ctm;
        fillLum = s.fillLum;
      }
    } else if (fn === OPS.transform) {
      ctm = mul(ctm, Array.from(args));
    } else if (fn === OPS.setFillRGBColor) {
      fillLum = luminance(args[0], args[1], args[2]);
    } else if (fn === OPS.setFillGray) {
      fillLum = luminance(args[0], args[0], args[0]);
    } else if (fn === OPS.constructPath) {
      const [ops, coords, minMax] = args;
      const isBox = isRectPath(ops, coords);
      pending.push(isBox ? minMax : null);
    } else if (FILL_OPS.has(fn)) {
      const boxes = pending.splice(0).filter(Boolean);
      if (boxes.length === 1 && fillLum <= maxLuminance) {
        const [x0, y0, x1, y1] = boxes[0];
        const corners = [apply(ctm, x0, y0), apply(ctm, x1, y0), apply(ctm, x1, y1), apply(ctm, x0, y1)];
        rects.push({ rect: bboxOf(corners), luminance: fillLum });
      }
    } else if (fn === OPS.endPath || fn === OPS.stroke || fn === OPS.closeStroke || fn === OPS.clip || fn === OPS.eoClip) {
      if (fn !== OPS.clip && fn !== OPS.eoClip) pending.splice(0);
    }
  }
  return rects;
}

function isRectPath(ops, coords) {
  // moveTo, lineTo x3, closePath (or 4 lineTos ending where it started)
  const names = Array.from(ops);
  const okShape =
    (names.length === 5 &&
      names[0] === OPS.moveTo &&
      names[1] === OPS.lineTo &&
      names[2] === OPS.lineTo &&
      names[3] === OPS.lineTo &&
      names[4] === OPS.closePath) ||
    false;
  if (!okShape || coords.length < 8) return false;
  const xs = [coords[0], coords[2], coords[4], coords[6]];
  const ys = [coords[1], coords[3], coords[5], coords[7]];
  const axisAligned =
    (xs[0] === xs[1] && ys[1] === ys[2] && xs[2] === xs[3] && ys[3] === ys[0]) ||
    (ys[0] === ys[1] && xs[1] === xs[2] && ys[2] === ys[3] && xs[3] === xs[0]);
  return axisAligned;
}

/**
 * Analyse a PDF.
 * @param {Uint8Array|Buffer} data
 * @param {{maxLuminance?: number, minOverlap?: number}} [options]
 *   maxLuminance: fills at or below this relative luminance count as "dark" (default 0.05).
 *   minOverlap: share of a text run's box that must sit inside a dark box to be reported (default 0.5).
 */
export async function analyze(data, options = {}) {
  const maxLuminance = options.maxLuminance ?? 0.05;
  const minOverlap = options.minOverlap ?? 0.5;
  const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new Uint8Array(data);
  const task = pdfjs.getDocument({ data: bytes, verbosity: 0, useSystemFonts: false, isEvalSupported: false });
  const pdf = await task.promise;
  const pages = [];
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      const opList = await page.getOperatorList();
      const darkRects = collectDarkRects(opList, maxLuminance);
      const runs = content.items
        .filter((it) => typeof it.str === "string" && it.str.trim() !== "")
        .map((it) => {
          const x = it.transform[4];
          const y = it.transform[5];
          const h = it.height || Math.hypot(it.transform[2], it.transform[3]);
          return { str: it.str, box: [x, y, x + it.width, y + h] };
        });
      const leaks = [];
      for (const run of runs) {
        for (const r of darkRects) {
          const ratio = overlapRatio(run.box, r.rect);
          if (ratio >= minOverlap) {
            leaks.push({ text: run.str, overlap: Number(ratio.toFixed(2)), textBox: run.box.map(round), darkBox: r.rect.map(round) });
            break;
          }
        }
      }
      pages.push({ page: n, textRuns: runs.length, darkBoxes: darkRects.length, leaks });
      page.cleanup();
    }
  } finally {
    await pdf.destroy();
  }
  const leakCount = pages.reduce((s, p) => s + p.leaks.length, 0);
  return { pageCount: pages.length, leakCount, pages };
}

function round(v) {
  return Math.round(v * 100) / 100;
}
