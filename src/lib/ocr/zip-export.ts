import { BlobWriter, TextReader, ZipWriter } from "@zip.js/zip.js";
import { transcriptionFiles } from "./transcription-output.ts";
import type { TranscriptionPage } from "../transcriptions/import.ts";
import type { ViewerManifest, ViewerPage } from "../iiif.ts";
import { indexedDbJobStore, type JobStore, type OcrJob, type OcrJobPage } from "./batch.ts";

export const ZIP_TEXT_LIMIT = 64 * 1024 * 1024;
export const ZIP_ENTRY_LIMIT = 5000;
export type ZipPart = { indices: number[]; textBytes: number };
const utf8Size = (text: string) => new TextEncoder().encode(text).byteLength;

export type EditedPages = ReadonlyMap<string, ViewerPage>;
function matchingEdit(row: OcrJobPage, edits?: EditedPages) {
  const edited = edits?.get(row.page.canvasId);
  if (edited && edited.imageServiceId === row.page.imageServiceId && (edited.sourceImage || edited.image) === (row.page.sourceImage || row.page.image)) return edited;
}

function pageEntries(job: OcrJob, row: OcrJobPage, edited?: ViewerPage) {
  const number = String((row.page.canvasIndex ?? row.index) + 1).padStart(Math.max(5, String(job.total).length), "0");
  if (edited) {
    return transcriptionFiles(job.manifestUrl, job.recordId, edited, edited.result, edited, number);
  }
  if (row.status === "pending") return [];
  if (row.status === "failed" || row.status === "unsupported") {
    return [{ name: `errors/${number}.txt`, text: `${row.status}\n${row.page.canvasId}\n${row.error ?? ""}\n` }];
  }
  const from = { width: row.result?.imageWidth || row.page.width, height: row.result?.imageHeight || row.page.height };
  return transcriptionFiles(job.manifestUrl, job.recordId, row.page, row.result?.lines ?? [], from, number, row.result?.identity?.engineLabel || job.identity?.engineLabel);
}

export async function planZipParts(job: OcrJob, store: JobStore = indexedDbJobStore, limits = { bytes: ZIP_TEXT_LIMIT, entries: ZIP_ENTRY_LIMIT }, edits?: EditedPages): Promise<ZipPart[]> {
  const parts: ZipPart[] = [];
  let part: ZipPart = { indices: [], textBytes: 0 };
  let entryCount = 1; // index.csv
  for (let index = 0; index < job.total; index++) {
    const row = await store.getPage(job.id, index);
    const entries = pageEntries(job, row, matchingEdit(row, edits));
    if (!entries.length) continue;
    const bytes = entries.reduce((sum, entry) => sum + utf8Size(entry.text), 0);
    if (bytes > limits.bytes || entries.length + 1 > limits.entries) throw new Error(`Canvas ${index + 1} exceeds the Blob ZIP limit. Use a browser with streaming file saving.`);
    if (part.indices.length && (part.textBytes + bytes > limits.bytes || entryCount + entries.length > limits.entries)) {
      parts.push(part); part = { indices: [], textBytes: 0 }; entryCount = 1;
    }
    part.indices.push(index); part.textBytes += bytes; entryCount += entries.length;
  }
  if (part.indices.length || !parts.length) parts.push(part);
  return parts;
}

function csv(value: unknown): string {
  const text = String(value ?? "");
  // Keep spreadsheet applications from treating an external Manifest label as a formula.
  return `"${(/^[=+@\-\t\r]/.test(text) ? "'" + text : text).replaceAll('"', '""')}"`;
}

function ocrConfidencePercent(status: OcrJobPage["status"], lines?: ViewerPage["result"]): number | undefined {
  if (status !== "done" || !lines?.length) return undefined;
  let sum = 0;
  for (const line of lines) {
    const score = line.recognitionScore;
    // A page average requires recognition scores for every line; detection is a separate score.
    if (line.confidenceKind === "autoregressive-token" || line.confidenceCalibrated === false || line.confidenceKind === "unavailable" || score === undefined || !Number.isFinite(score) || score < 0 || score > 1) return undefined;
    sum += score;
  }
  return Math.round(sum / lines.length * 100);
}

export async function writeJobZip(job: OcrJob, destination: WritableStream<Uint8Array> | BlobWriter, store: JobStore = indexedDbJobStore, part?: ZipPart, edits?: EditedPages): Promise<Blob | undefined> {
  const writer = new ZipWriter(destination, { level: 6, useWebWorkers: false });
  const include = part ? new Set(part.indices) : null;
  const indexRows = ["number,label,canvasId,status,file,inThisArchive,ocrConfidencePercent,ocrEngineId,ocrEngineLabel,detectorRevision,recognizerRevision,modelManifestDigest,provider,confidenceKind"];

  try {
    for (let index = 0; index < job.total; index++) {
      const row = await store.getPage(job.id, index);
      const edited = matchingEdit(row, edits);
      const entries = pageEntries(job, row, edited);
      const lines = edited?.result ?? row.result?.lines;
      const status = edited ? (edited.result.length ? "done" : "no-text-detected") : row.status;
      const entry = entries[0];
      const included = Boolean(entry && (!include || include.has(index)));
      const identity = edited?.ocrIdentity ?? row.result?.identity ?? job.identity;
      indexRows.push([(row.page.canvasIndex ?? index) + 1, row.page.label, row.page.canvasId, status, entry?.name ?? "", included, ocrConfidencePercent(status, lines), identity?.engineId, identity?.engineLabel, identity?.detectorRevision, identity?.recognizerRevision, identity?.modelManifestDigest, edited?.ocrProvider ?? row.result?.provider, [...new Set(lines?.map(line => line.confidenceKind ?? "parseq-token"))].join(";")].map(csv).join(","));
      if (included) for (const file of entries) await writer.add(file.name, new TextReader(file.text));
    }
    await writer.add("index.csv", new TextReader(indexRows.join("\n") + "\n"));
    return await writer.close() as Blob | undefined;
  } catch (error) {
    // No source results are deleted: a failed ZIP can be generated again.
    if (destination instanceof WritableStream) {
      try { await destination.abort(error); } catch { /* Preserve the original failure. */ }
    }
    throw error;
  }
}

type SaveHandle = { createWritable(): Promise<WritableStream<Uint8Array>> };
type SaveWindow = Window & { showSaveFilePicker?: (options: Record<string, unknown>) => Promise<SaveHandle> };

export function zipFilename(job: OcrJob, part?: number): string {
  const id = job.recordId === "EXTERNAL" ? job.id.slice(0, 8) : job.recordId;
  return `${id.replace(/[^a-zA-Z0-9_-]/g, "_")}-ocr${part === undefined ? "" : `-${String(part + 1).padStart(3, "0")}`}.zip`;
}

/** Call directly inside a click handler, before any await consumes user activation. */
export function chooseZipDestination(job: OcrJob): Promise<SaveHandle> | null {
  const picker = (window as SaveWindow).showSaveFilePicker;
  return picker ? picker.call(window, { suggestedName: zipFilename(job), types: [{ description: "ZIP", accept: { "application/zip": [".zip"] } }] }) : null;
}

export async function downloadZipPart(job: OcrJob, part: ZipPart, index?: number, edits?: EditedPages): Promise<void> {
  const blob = await writeJobZip(job, new BlobWriter("application/zip"), indexedDbJobStore, part, edits);
  if (!(blob instanceof Blob)) throw new Error("ZIP generation returned no file");
  downloadBlob(blob, zipFilename(job, index));
}

export async function downloadCanvasZip(manifestUrl: string, recordId: string, page: ViewerPage, index: number) {
  const number = String(index + 1).padStart(5, "0");
  const writer = new ZipWriter(new BlobWriter("application/zip"), { useWebWorkers: false });
  for (const file of transcriptionFiles(manifestUrl, recordId, page, page.result, page, number)) {
    await writer.add(file.name, new TextReader(file.text));
  }
  downloadBlob(await writer.close(), `${recordId}-${number}-ocr.zip`);
}

export async function downloadModelArchive(manifest: ViewerManifest, canvases: Map<string, Map<string, TranscriptionPage>>, onlyCanvas?: string) {
  const writer = new ZipWriter(new BlobWriter("application/zip"), { useWebWorkers: false });
  for (const [index, page] of manifest.pages.entries()) {
    if (onlyCanvas && page.canvasId !== onlyCanvas) continue;
    const versions = canvases.get(page.canvasId);
    if (!versions) continue;
    let version = 0;
    for (const [model, data] of versions) {
      version++;
      const suffix = versions.size > 1 ? `-${version}-${model.replace(/[^\p{L}\p{N}._-]/gu, "_").slice(0, 64)}` : "";
      const name = String(index + 1).padStart(5, "0") + suffix;
      const document = { bid: manifest.recordId, manifest: manifest.url, label: page.label, canvaces: {
        id: page.canvasId, label: page.label, resource: page.sourceImage || page.image, width: data.width, height: data.height,
        ocrModel: model, annotations: { items: data.lines },
      }};
      await writer.add(`json/${name}.json`, new TextReader(JSON.stringify(document, null, 2)));
      await writer.add(`texts/${name}.txt`, new TextReader(data.lines.map(line => line.body + "\n").join("")));
    }
  }
  downloadBlob(await writer.close(), `${manifest.recordId}-${onlyCanvas ? String(manifest.pages.findIndex(p => p.canvasId === onlyCanvas) + 1).padStart(5, "0") : "all"}-ocr.zip`);
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = filename;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
