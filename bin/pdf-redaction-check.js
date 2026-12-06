#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { analyze } from "../src/index.js";

const args = process.argv.slice(2);
const flags = { json: false, maxLuminance: undefined, minOverlap: undefined };
const files = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--json") flags.json = true;
  else if (a === "--max-luminance") flags.maxLuminance = Number(args[++i]);
  else if (a === "--min-overlap") flags.minOverlap = Number(args[++i]);
  else if (a === "-h" || a === "--help") {
    console.log(`Usage: pdf-redaction-check [--json] [--max-luminance 0.05] [--min-overlap 0.5] file.pdf [more.pdf]

Exit code 0: no extractable text found under a dark filled box.
Exit code 1: at least one hit. Open the PDF and look at it before you trust either answer.
Exit code 2: a file could not be read.`);
    process.exit(0);
  } else files.push(a);
}
if (files.length === 0) {
  console.error("No PDF given. Try --help.");
  process.exit(2);
}
let code = 0;
for (const file of files) {
  try {
    const result = await analyze(await readFile(file), {
      maxLuminance: flags.maxLuminance,
      minOverlap: flags.minOverlap,
    });
    if (flags.json) {
      console.log(JSON.stringify({ file, ...result }, null, 2));
    } else {
      console.log(`${file}: ${result.pageCount} page(s), ${result.leakCount} text run(s) under dark boxes`);
      for (const p of result.pages) {
        for (const l of p.leaks) console.log(`  page ${p.page}: "${l.text}" (overlap ${l.overlap})`);
        if (p.textRuns === 0) console.log(`  page ${p.page}: no extractable text (scan or flattened page)`);
      }
    }
    if (result.leakCount > 0 && code === 0) code = 1;
  } catch (err) {
    console.error(`${file}: ${err.message}`);
    code = 2;
  }
}
process.exit(code);
