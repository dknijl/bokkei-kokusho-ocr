import test from "node:test";
import assert from "node:assert/strict";
import { parseTranscription } from "../transcriptions/import.ts";
import { orderedEdits, positionedLines } from "./transcription-output.ts";

const rows = (...orders: (number | undefined)[]) => orders.map((order, i) => ({
  order, line: { text: String(i), detectionScore: 1, readingOrder: i },
}));

test("duplicate positions block applying even when the order also has gaps", () => {
  assert.deepEqual(orderedEdits(rows(4, 1, 4, 1)), { kind: "duplicates", numbers: [1, 4] });
});

test("a gap requires confirmation and compacting preserves the specified order", () => {
  const draft = rows(5, 2, 8);
  const result = orderedEdits(draft);
  assert.equal(result.kind, "gaps");
  if (result.kind === "gaps") {
    assert.deepEqual(result.lines.map(l => [l.text, l.readingOrder]), [["1", 0], ["0", 1], ["2", 2]]);
  }
  assert.deepEqual(draft.map(r => r.order), [5, 2, 8]);
  assert.equal(orderedEdits(rows(3, 1, 2)).kind, "ready");
});

test("every row needs a positive whole number", () => {
  for (const value of [undefined, 0, -1, 1.5, Infinity]) assert.equal(orderedEdits(rows(1, value)).kind, "invalid");
});

test("export and import preserve the model of each API-transcribed region", () => {
  const size = { width: 6806, height: 4754 };
  const region = { x: 5522, y: 1125, width: 412, height: 1855 };
  const base = { text: "豈不難乎", detectionScore: 0, region };
  const items = positionedLines([{...base, apiModel: "deepseek-flash"}, base, {...base, apiModel: "other-vision"}], size, size);
  const imported = parseTranscription({ manifest: "manifest", canvaces: { id: "4", ...size, annotations: { items } } });
  assert.deepEqual(imported.page.lines, items);
  assert.deepEqual(items.map(item => item.apiModel), ["deepseek-flash", undefined, "other-vision"]);
  assert.ok(!("apiModel" in items[1]));
});
