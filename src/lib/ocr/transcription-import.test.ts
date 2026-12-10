import assert from "node:assert/strict";
import test from "node:test";
import { isTranscription, parseTranscription } from "../transcriptions/import.ts";

const manifest = "https://example.org/book/manifest";
const canvas = {
  id: "https://example.org/book/canvas/5", width: 4064, height: 2704,
  annotations: { items: [{ id: 1, x: 3049, y: 435, width: 156, height: 1821, body: "机に積る塵比ぢも。雪と観ふ" }] },
};

test("imports the archive's canvaces format with its original text and placement", () => {
  const document = { manifest, canvaces: canvas };
  assert.ok(isTranscription(document));
  assert.ok(!isTranscription({ type: "Manifest", items: [] }));
  assert.deepEqual(parseTranscription(document), {
    manifestUrl: manifest, canvasId: canvas.id,
    page: { width: 4064, height: 2704, lines: canvas.annotations.items },
  });
});

test("accepts an empty canvas and rejects malformed annotations", () => {
  assert.deepEqual(parseTranscription({ manifest, canvaces: { ...canvas, annotations: { items: [] } } }).page.lines, []);
  for (const changes of [{ width: 0 }, { x: 4064 }, { body: {} }, { y: -3 }]) {
    const items = [{ ...canvas.annotations.items[0], ...changes }];
    assert.throws(() => parseTranscription({ manifest, canvaces: { ...canvas, annotations: { items } } }));
  }
});


test("reads the plain-text representation of a Finder text clipping saved as .json", async () => {
  const { readTranscriptionJson } = await import("../transcriptions/file.ts");
  const clipping = Buffer.from("YnBsaXN0MDDRAQJYVVRJLURhdGHSAwQFBltwdWJsaWMuaHRtbF8QFnB1YmxpYy51dGY4LXBsYWluLXRleHRPEBA8cHJlPm90aGVyPC9wcmU+bQB7ACIAYgBvAGQAeQAiADoAIoQ9grEAIgB9CAsUGSU+UQAAAAAAAAEBAAAAAAAAAAcAAAAAAAAAAAAAAAAAAABs", "base64");
  assert.deepEqual(await readTranscriptionJson(new Blob([clipping])), { body: "落花" });
  await assert.rejects(readTranscriptionJson(new Blob([clipping.subarray(0, 16)])));
});

test("the downloadable JSON matches the example in the format guide and imports", async () => {
  const { readFile } = await import("node:fs/promises");
  const { readTranscriptionJson } = await import("../transcriptions/file.ts");
  const guide = await readFile(new URL("../../../public/transcription-format.html", import.meta.url), "utf8");
  const file = await readFile(new URL("../../../public/transcription-sample.json", import.meta.url));
  const example = await readTranscriptionJson(new Blob([file]));
  assert.deepEqual(example, JSON.parse(guide.match(/<pre><code>([\s\S]*?)<\/code><\/pre>/)![1]));
  assert.equal(parseTranscription(example).page.lines[0].body, "落花情談春風日記四編");
});
