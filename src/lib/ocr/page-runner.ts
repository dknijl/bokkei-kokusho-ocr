import type { ViewerPage } from "../iiif.ts";
import type { ApiConnection } from "./custom-api.ts";
import { transcribeRegion } from "./custom-api.ts";
import { pinPageOcrRequest } from "./engine/pin-request.ts";
import type { PageOcrRequest, PinnedPageOcrRequest, PageProgressCallback, PageOcrResult } from "./engine/types.ts";
import { executeOcrPage } from "./worker-client.ts";
import { xyCutOrder } from "./reading-order.ts";
import { mapRegion } from "./transcription-output.ts";

export async function pinSelectedOcr(request: PageOcrRequest, api?: ApiConnection, signal?: AbortSignal): Promise<PinnedPageOcrRequest> {
  if (!api) return pinPageOcrRequest(request, signal);
  const detector = await pinPageOcrRequest({ ...request, engineId: "ndl-parseq" }, signal);
  const model = api.model.trim();
  return { ...detector, engineId: "custom-api", expectedIdentity: {
    engineId: "custom-api", engineLabel: model, apiEndpoint: api.endpoint,
    recognizerRevision: model, detectorRevision: detector.expectedIdentity.detectorRevision,
    pipelineVersion: detector.expectedIdentity.pipelineVersion,
  } };
}

export async function runSelectedOcr(page: ViewerPage, request: PinnedPageOcrRequest, progress: PageProgressCallback,
  signal: AbortSignal, api: ApiConnection | undefined, japanese: boolean): Promise<PageOcrResult> {
  if (request.engineId !== "custom-api") return executeOcrPage(page, request, progress, signal);
  const identity = request.expectedIdentity;
  if (!api || identity.apiEndpoint !== api.endpoint || identity.engineLabel !== api.model.trim()) {
    throw new Error(japanese ? "保存したジョブと同じ接続先とモデルを選んでください。" : "Select the endpoint and model used for this job.");
  }
  const { detectPageLines } = await import("../ndl-ocr.ts");
  const started = Date.now();
  const detected = await detectPageLines(page, request.options, p => progress({ ...p, percent: Math.round(p.percent / 2) }), signal);
  const source = { width: detected.imageWidth, height: detected.imageHeight };
  const lines: PageOcrResult["lines"] = [];
  const order = xyCutOrder(detected.detections, { writingMode: request.options.writingMode });
  for (const index of order) {
    signal.throwIfAborted();
    const { x, y, width, height, detectionScore } = detected.detections[index];
    const region = { x, y, width, height };
    const text = await transcribeRegion(api, page, mapRegion(region, source, page), signal, japanese);
    lines.push({ text, region, detectionScore, readingOrder: lines.length, apiModel: identity.engineLabel, confidenceKind: "unavailable" });
    progress({ stage: "recognize", messageKey: "progressRecognize", percent: 50 + Math.round(50 * lines.length / order.length),
      params: { completed: lines.length, total: order.length }, completed: lines.length, total: order.length });
  }
  return { identity, imageWidth: source.width, imageHeight: source.height, lines, provider: new URL(api.endpoint).host, revision: identity.recognizerRevision,
    pipelineVersion: identity.pipelineVersion, profile: request.options.profile, options: request.options,
    stats: { ...detected.stats, initialRecognitions: lines.length, durationMs: Date.now() - started } };
}
