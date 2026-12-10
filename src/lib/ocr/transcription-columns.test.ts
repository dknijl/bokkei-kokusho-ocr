import assert from "node:assert/strict";
import test from "node:test";
import book from "../transcriptions/300025330.json" with { type: "json" };
import { transcriptionColumns } from "../transcriptions/columns.ts";

test("canvas 5 keeps ね beside 脚色 while preserving its source height offset", () => {
  const columns = transcriptionColumns(book["https://kokusho.nijl.ac.jp/biblio/300025330/canvas/5"].lines);
  const parent = columns.find(column => column.line.body.startsWith("脚色"));
  assert.equal(parent?.notes[0]?.line.body, "ね");
  assert.equal(parent?.notes[0]?.offset, 205 / 1812);
  assert.ok(!columns.some(column => column.line.body === "ね"));
});

test("the reading panel represents every supplied region exactly once", () => {
  for (const { lines } of Object.values(book)) {
    const rendered = transcriptionColumns(lines).flatMap(column => [column.line, ...column.notes.map(note => note.line)]);
    assert.equal(rendered.length, lines.length);
    assert.deepEqual(new Set(rendered), new Set(lines));
  }
});
