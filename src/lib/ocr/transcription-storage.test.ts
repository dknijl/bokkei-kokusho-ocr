import assert from "node:assert/strict";
import test from "node:test";
import { readImportedBooks, saveImportedPages, transcriptionStorageKey } from "../transcriptions/storage.ts";

function memoryStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() { return entries.size; },
    clear: () => entries.clear(),
    key: index => [...entries.keys()][index] ?? null,
    getItem: key => entries.get(key) ?? null,
    removeItem: key => { entries.delete(key); },
    setItem: (key, value) => { entries.set(key, value); },
  };
}

function entry(manifestUrl: string, canvasId: string, body: string) {
  return { manifestUrl, canvasId, page: { width: 50, height: 50,
    lines: [{ id: 1, x: 10, y: 10, width: 10, height: 30, body }] } };
}

test("stored imports round-trip and reimports replace only the matching book and canvas", () => {
  const storage = memoryStorage();
  storage.setItem("bokkei-locale", "ja");
  saveImportedPages(storage, "book-A", [entry("book-A", "1", "旧"), entry("book-A", "2", "別頁")]);
  saveImportedPages(storage, "book-B", [entry("book-B", "1", "別資料")]);
  saveImportedPages(storage, "book-A", [entry("book-A", "1", "新")]);
  const saved = readImportedBooks(storage);
  assert.equal(saved.get("book-A")?.get("1")?.get("")?.lines[0].body, "新");
  assert.equal(saved.get("book-A")?.get("2")?.get("")?.lines[0].body, "別頁");
  assert.equal(saved.get("book-B")?.get("1")?.get("")?.lines[0].body, "別資料");
  storage.removeItem(transcriptionStorageKey);
  assert.equal(readImportedBooks(storage).size, 0);
  assert.equal(storage.getItem("bokkei-locale"), "ja");
});

test("a failed write preserves the previously stored data", () => {
  const storage = memoryStorage();
  saveImportedPages(storage, "book", [entry("book", "1", "先")]);
  storage.setItem = () => { throw new Error("Quota exceeded"); };
  assert.throws(() => saveImportedPages(storage, "book", [entry("book", "2", "後")]));
  assert.deepEqual([...readImportedBooks(storage).get("book")!.keys()], ["1"]);
});

test("model variants survive reload and reimport independently", () => {
  const storage = memoryStorage();
  const variant = (model: string, text: string) => {
    const row = entry("book", "4", text);
    return { ...row, page: { ...row.page, ocrModel: model } };
  };
  saveImportedPages(storage, "book", [variant("NDL古典籍OCR-Lite", "甲"), variant("みんなで翻刻OCR v19", "乙")]);
  saveImportedPages(storage, "book", [variant("NDL古典籍OCR-Lite", "丙")]);
  const versions = readImportedBooks(storage).get("book")!.get("4")!;
  assert.equal(versions.size, 2);
  assert.equal(versions.get("NDL古典籍OCR-Lite")!.lines[0].body, "丙");
  assert.equal(versions.get("みんなで翻刻OCR v19")!.lines[0].body, "乙");
});
