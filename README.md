# pdf-redaction-check

A small read-only command line tool that answers one question: **is there still extractable text underneath the black boxes on this PDF?**

Drawing a black rectangle on a page hides the words on screen, but it does not remove them. In most PDFs the original text is still in the file, and a copy, a search, or a text extractor can read it. This tool opens a PDF, finds filled dark rectangles, finds the text runs that sit under them, and lists those runs.

It never changes the file and never uploads it.

## Install and run

```bash
git clone https://github.com/Ken-Lin-2026/pdf-redaction-check.git
cd pdf-redaction-check
npm install
node bin/pdf-redaction-check.js contract.pdf
```

Example output:

```text
contract.pdf: 1 page(s), 1 text run(s) under dark boxes
  page 1: "Account 12345678" (overlap 1)
```

Options:

| Option | Meaning |
| --- | --- |
| `--json` | Print the full result as JSON |
| `--max-luminance 0.05` | A fill counts as "dark" at or below this relative luminance (0 is black, 1 is white). Default 0.05 |
| `--min-overlap 0.5` | Share of a text run's box that must sit inside a dark box to be reported. Default 0.5 |

Exit codes: `0` nothing found, `1` at least one hit, `2` a file could not be read. That makes it usable in a script, but see the limits below before you trust a `0`.

From code:

```js
import { readFile } from "node:fs/promises";
import { analyze } from "./src/index.js";

const result = await analyze(await readFile("contract.pdf"));
console.log(result.leakCount, result.pages);
```

## What it checks

- It reads the page content with pdf.js (pinned to 4.10.38, because it reads the operator list, whose shape changes between versions).
- It tracks the current transformation matrix, so a box drawn inside a scaled or shifted block is placed correctly.
- A "box" is a filled path with exactly the shape of a rectangle drawn with the `re` operator, axis aligned, filled with a dark colour.
- A "hit" is a text run (as returned by pdf.js text extraction) whose box overlaps a dark box by at least the overlap share above.

## What it does not check

Please read this list. A clean result is not proof that a file is safe to send.

- **Paint order.** It does not check whether the box is drawn above or below the text. A dark box that sits under white text (a table header, for example) is reported too. Open the page and look.
- **Rotated or skewed boxes**, and boxes made from lines or curves instead of a rectangle.
- **Images.** A black box over a picture is not examined, and image bytes under a box are not reported.
- **Scans.** A page with no text layer reports `no extractable text`, and the tool cannot read what the picture says.
- **Redaction annotations** that were never applied, form fields, comments, bookmarks, document metadata, earlier versions saved inside the file, and thumbnails.
- **Text drawn as vector outlines**, or fonts that map characters oddly. If the extractor cannot read it, neither can this tool.
- **Password-protected files.** They are not supported; expect an error, not a result.

If deletion has to be real, use a redaction tool that removes the underlying content and then run this check on the result as one extra test.

## Why this exists

The same limit is spelled out on the [Redact PDF page](https://pctoolsonline.com/tools/redact-pdf.html) of PC Tools Online: its black boxes cover the page, and the text under them can stay in the file. That page tells you to download the result and try to select the hidden line. This tool is a scripted version of that check for more than one file.

## Tests

```bash
npm install
npm test
```

The tests build small PDFs with [pdf-lib](https://github.com/Hopding/pdf-lib) (a box over text, a box over nothing, a light grey box, a dark grey box, a scaled block, a two-page file, a text-free page) and check the result and the exit codes of the command line tool.

## License

MIT. See `LICENSE`.
