import type { ViewerPage } from "../iiif.ts";
import type { OcrLine, OcrRegion } from "./types.ts";

type Size = { width: number; height: number };

export function mapRegion(box: OcrRegion, from: Size, to: Size): OcrRegion {
  const sx = to.width / from.width;
  const sy = to.height / from.height;
  return { x: box.x * sx, y: box.y * sy, width: box.width * sx, height: box.height * sy };
}

export function positionedLines(lines: OcrLine[], from: Size, to: Size) {
  return lines.flatMap((line, index) => {
    if (!line.region || !line.text.trim()) return [];
    const box = mapRegion(line.region, from, to);
    const x = Math.max(0, Math.floor(box.x)), y = Math.max(0, Math.floor(box.y));
    const width = Math.min(to.width, Math.ceil(box.x + box.width)) - x;
    const height = Math.min(to.height, Math.ceil(box.y + box.height)) - y;
    return width > 0 && height > 0 ? [{ id: index + 1, x, y, width, height, body: line.text, ...(line.apiModel ? { apiModel: line.apiModel } : {}) }] : [];
  });
}

export function transcriptionFiles(manifest: string, bid: string, page: ViewerPage, lines: OcrLine[], from: Size, number: string, localModel = page.ocrIdentity?.engineLabel || page.ocrEngine) {
  const size = { width: page.sourceWidth || from.width, height: page.sourceHeight || from.height };
  const models = [...new Set(lines.map(line => line.apiModel || localModel).filter(Boolean))].sort();
  const ocrModel = models.join(" + ") || localModel;
  const canvaces = { id: page.canvasId, label: page.label, resource: page.sourceImage || page.image, ...size, ...(ocrModel ? { ocrModel } : {}),
    annotations: { items: positionedLines(lines, from, size) } };
  const text = lines.map(line => line.text.replace(/\r\n?/g, "\n")).join("\n");
  return [
    { name: `texts/${number}.txt`, text: text ? text + "\n" : "" },
    { name: `json/${number}.json`, text: JSON.stringify({ bid, manifest, label: page.label, canvaces }, null, 2) + "\n" },
  ];
}

type OrderResult =
  | { kind: "duplicates"; numbers: number[] }
  | { kind: "invalid" }
  | { kind: "ready" | "gaps"; lines: OcrLine[] };

export function orderedEdits(rows: { order: number | undefined; line: OcrLine }[]): OrderResult {
  const byPosition = new Map<number, OcrLine>();
  const duplicates = new Set<number>();
  for (const { order, line } of rows) {
    if (order === undefined || !Number.isSafeInteger(order) || order < 1) continue;
    if (byPosition.has(order)) duplicates.add(order);
    byPosition.set(order, line);
  }
  if (duplicates.size) return { kind: "duplicates", numbers: [...duplicates].sort((a, b) => a - b) };
  if (byPosition.size !== rows.length) return { kind: "invalid" };
  const positions = [...byPosition].sort(([a], [b]) => a - b);
  return {
    kind: positions.some(([position], i) => position !== i + 1) ? "gaps" : "ready",
    lines: positions.map(([, line], readingOrder) => ({ ...line, readingOrder })),
  };
}
