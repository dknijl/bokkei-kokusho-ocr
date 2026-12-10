import { parseTranscription, type TranscriptionPage } from "./import.ts";

export const transcriptionStorageKey = "bokkei-imported-transcriptions-v1";
export type ImportedBooks = Map<string, Map<string, Map<string, TranscriptionPage>>>;
type ImportedPage = ReturnType<typeof parseTranscription>;

export function readImportedBooks(storage: Storage): ImportedBooks {
  const raw = storage.getItem(transcriptionStorageKey);
  const books: ImportedBooks = new Map();
  if (raw === null) return books;
  const documents: unknown = JSON.parse(raw);
  if (!Array.isArray(documents)) throw new Error("Invalid transcription cache");
  for (const document of documents) {
    const { manifestUrl, canvasId, page } = parseTranscription(document);
    const canvases = books.get(manifestUrl) ?? new Map();
    const variants = canvases.get(canvasId) ?? new Map<string, TranscriptionPage>();
    variants.set(page.ocrModel ?? "", page);
    canvases.set(canvasId, variants);
    books.set(manifestUrl, canvases);
  }
  return books;
}

export function mergeImportedPages(books: ImportedBooks, owner: string, pages: ImportedPage[]): ImportedBooks {
  const canvases = new Map(books.get(owner));
  for (const { canvasId, page } of pages) {
    const variants = new Map(canvases.get(canvasId));
    variants.set(page.ocrModel ?? "", page);
    canvases.set(canvasId, variants);
  }
  return new Map(books).set(owner, canvases);
}

export function saveImportedPages(storage: Storage, owner: string, pages: ImportedPage[]): ImportedBooks {
  const books = mergeImportedPages(readImportedBooks(storage), owner, pages);
  const documents = Array.from(books).flatMap(([manifest, canvases]) =>
    [...canvases].flatMap(([id, variants]) => Array.from(variants.values(), ({ width, height, lines, ocrModel }) => ({
      manifest, canvaces: { id, width, height, ocrModel, annotations: { items: lines } },
    }))));
  storage.setItem(transcriptionStorageKey, JSON.stringify(documents));
  return books;
}
