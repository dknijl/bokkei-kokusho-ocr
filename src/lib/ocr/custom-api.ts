import type { OcrRegion, ViewerPage } from "../iiif.ts";
import { mapRegion } from "./transcription-output.ts";
import { resolvePageImageSource, sourceRegionUrl } from "./image-source.ts";
import { DEFAULT_NDL_OCR_OPTIONS } from "./profiles.ts";

export type ApiConnection = { endpoint: string; model: string; key: string };
export const apiPresets = [
  { name: "OpenAI", endpoint: "https://api.openai.com/v1/chat/completions", model: "" },
  { name: "Anthropic", endpoint: "https://api.anthropic.com/v1/chat/completions", model: "" },
  { name: "OpenRouter", endpoint: "https://openrouter.ai/api/v1/chat/completions", model: "" },
  { name: "DeepSeek", endpoint: "https://api.deepseek.com/chat/completions", model: "" },
];

const anthropicEndpoint = "https://api.anthropic.com/v1/chat/completions";

function apiHeaders(endpoint: string, key: string): Record<string, string> {
  if (endpoint === anthropicEndpoint) return {
    "x-api-key": key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true",
  };
  return key ? { Authorization: `Bearer ${key}` } : {};
}

export async function listApiModels(endpoint: string, key: string, signal: AbortSignal) {
  const provider = apiPresets.find(p => p.endpoint === endpoint)?.name;
  if (!provider) throw new Error("Unknown provider");
  const url = new URL(endpoint.replace(/(?:chat\/completions|messages)$/, "models"));
  const ids = new Set<string>();
  const cursors = new Set<string>();
  for (;;) {
    const response = await fetch(url, {
      headers: apiHeaders(endpoint, provider === "OpenRouter" ? "" : key), signal,
      credentials: "omit", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer",
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const page = await response.json();
    if (!Array.isArray(page.data)) throw new Error("Invalid catalog");
    for (const model of page.data) {
      if (!model || typeof model.id !== "string" || !model.id.trim()) continue;
      if (provider === "OpenRouter" && !(model.architecture?.input_modalities?.includes("image") && model.architecture?.output_modalities?.includes("text"))) continue;
      if (provider === "DeepSeek" && model.input_modalities && !model.input_modalities.includes("image")) continue;
      ids.add(model.id);
    }
    if (provider !== "Anthropic" || !page.has_more) break;
    if (typeof page.last_id !== "string" || !page.last_id || cursors.has(page.last_id)) throw new Error("Invalid model cursor");
    cursors.add(page.last_id);
    url.searchParams.set("after_id", page.last_id);
  }
  return [...ids].sort();
}

function isLocalHost(host: string) {
  if (host === "localhost" || host === "[::1]") return true;
  if (host.startsWith("[")) return /^\[(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/i.test(host);
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(host)) return false;
  const [a, b] = host.split(".").map(Number);
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 169 && b === 254);
}

export function endpointError(value: string, ja: boolean): string {
  if (!value.trim()) return ja ? "接続先URLを入力してください。" : "Enter the endpoint URL.";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return ja ? "接続先URLの形式を確認してください。IPv4のIPアドレスは各数字が0〜255です。" : "Check the endpoint URL. Each number in an IPv4 address must be between 0 and 255.";
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocalHost(url.hostname))) return ja ? "ローカルIPまたはlocalhost以外の接続先にはHTTPSが必要です。" : "Use HTTPS for endpoints outside localhost and local IP ranges.";
  if (url.username || url.password || url.search || url.hash) return ja ? "接続先URLから認証情報、クエリ、フラグメントを取り除いてください。" : "Remove credentials, query parameters and fragments from the endpoint URL.";
  return "";
}

export function validEndpoint(value: string) {
  return !endpointError(value, false);
}

export async function requestTranscription(config: ApiConnection, image: string, signal: AbortSignal, ja: boolean) {
  if (!validEndpoint(config.endpoint) || !config.model.trim()) throw new Error(ja ? "接続先URLとモデルIDを確認してください。" : "Check the endpoint URL and model ID.");
  const prompt = "日本の古典籍の1行を翻刻してください。画像にある文字だけを原文の順に返してください。説明や翻訳は不要です。";
  const attachment = { type: "image_url", image_url: { url: image } };
  const response = await fetch(config.endpoint.replace(/\/v1\/?$/, "/v1/chat/completions"), {
    method: "POST", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", signal,
    headers: { "Content-Type": "application/json", ...(config.key ? { Authorization: `Bearer ${config.key}` } : {}),
      ...(config.endpoint === anthropicEndpoint ? { "anthropic-dangerous-direct-browser-access": "true" } : {}) },
    body: JSON.stringify({ model: config.model.trim(),
      messages: [{ role: "user", content: [{ type: "text", text: prompt }, attachment] }] }),
  }).catch(error => {
    if (signal.aborted) throw error;
    if (isLocalHost(new URL(config.endpoint).hostname)) {
      const origin = globalThis.location?.origin;
      const hint = origin ? (ja
        ? ` 墨景のオリジン ${origin} を接続先で許可してください。Splash の起動オプションは --allowed-origin ${origin} です。`
        : ` Allow Bokkei’s origin ${origin} on the API server. For Splash, start it with --allowed-origin ${origin}.`) : "";
      throw new Error((ja ? "ブラウザからローカルAPIの応答を取得できません。" : "The browser could not read the local API response.") + hint +
        (ja ? " 許可済みの場合は、サーバーの起動状態とブラウザのローカルネットワーク権限も確認してください。" : " If already allowed, check server availability and browser local network permissions."));
    }
    throw new Error(ja ? "APIに接続できません。URLとブラウザーからのアクセス許可（CORS）を確認してください。" : "Cannot reach the API. Check the URL and browser access (CORS).");
  });
  if (!response.ok) throw new Error(ja ? `APIエラー（HTTP ${response.status}）。接続先・APIキー・画像対応モデルを確認してください。` : `API error (HTTP ${response.status}). Check the endpoint, key and vision model.`);
  const result = await response.json();
  const text = result.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim() || result.choices[0].finish_reason === "length") throw new Error(ja ? "APIから完全な翻刻本文を取得できませんでした。" : "The API did not return a complete transcription.");
  return text.trim();
}

export async function transcribeRegion(config: ApiConnection, page: ViewerPage, region: OcrRegion, signal: AbortSignal, ja: boolean) {
  const source = await resolvePageImageSource(page, DEFAULT_NDL_OCR_OPTIONS, signal);
  const cropUrl = sourceRegionUrl(source, mapRegion(region, page, source), 2048);
  const response = await fetch(cropUrl || page.image, { signal, credentials: "omit" });
  if (!response.ok) throw new Error(ja ? "資料画像を取得できませんでした。" : "Could not load the source image.");
  const bitmap = await createImageBitmap(await response.blob());
  let image: string;
  try {
    const box = cropUrl ? { x: 0, y: 0, width: bitmap.width, height: bitmap.height } : mapRegion(region, page, bitmap);
    const scale = Math.min(1, 2048 / Math.max(box.width, box.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(box.width * scale));
    canvas.height = Math.max(1, Math.round(box.height * scale));
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, box.x, box.y, box.width, box.height, 0, 0, canvas.width, canvas.height);
    image = canvas.toDataURL("image/jpeg", 0.94);
  } finally { bitmap.close(); }
  return requestTranscription(config, image, signal, ja);
}
