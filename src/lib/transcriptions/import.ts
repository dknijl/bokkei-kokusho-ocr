import { LocalizedError } from "../i18n.ts";

export type TranscriptionPage = {
  ocrModel?: string;
  width: number;
  height: number;
  lines: { id: number; x: number; y: number; width: number; height: number; body: string; apiModel?: string }[];
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

export function isTranscription(value: unknown) {
  return record(value) && "canvaces" in value;
}

export function parseTranscription(value: unknown) {
  const invalid = () => new LocalizedError("invalidTranscription");
  if (!record(value) || typeof value.manifest !== "string" || !record(value.canvaces)) throw invalid();
  const canvas = value.canvaces;
  if (typeof canvas.id !== "string" || !canvas.id || !positive(canvas.width) || !positive(canvas.height)
    || !record(canvas.annotations) || !Array.isArray(canvas.annotations.items)) throw invalid();
  const { width, height } = canvas;
  const lines = canvas.annotations.items.map((item: unknown, index: number) => {
    if (!record(item) || typeof item.body !== "string" || !item.body.trim()
      || typeof item.x !== "number" || !Number.isFinite(item.x) || item.x < 0
      || typeof item.y !== "number" || !Number.isFinite(item.y) || item.y < 0
      || !positive(item.width) || !positive(item.height)
      || item.x + item.width > width || item.y + item.height > height) throw invalid();
    return { id: index + 1, x: item.x, y: item.y, width: item.width, height: item.height, body: item.body,
      ...(typeof item.apiModel === "string" && item.apiModel.trim() ? { apiModel: item.apiModel } : {}) };
  });
  const models = [...new Set(lines.flatMap(line => line.apiModel ? [line.apiModel] : []))].sort();
  const ocrModel = typeof canvas.ocrModel === "string" && canvas.ocrModel.trim() ? canvas.ocrModel.trim() : models.join(" + ");
  return { manifestUrl: value.manifest, canvasId: canvas.id, page: { width, height, lines, ...(ocrModel ? { ocrModel } : {}) } };
}
