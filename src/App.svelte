<script lang="ts">
  import { searchTranscriptions, type SearchSource } from "./lib/ocr/transcription-search";
  import copyrightNotice from "../COPYRIGHT?raw";
  import { transcriptionColumns } from "./lib/transcriptions/columns";
  import { readTranscriptionJson } from "./lib/transcriptions/file";
  import { isTranscription, parseTranscription, type TranscriptionPage } from "./lib/transcriptions/import";
  import { mergeImportedPages, readImportedBooks, saveImportedPages, transcriptionStorageKey, type ImportedBooks } from "./lib/transcriptions/storage";
  import HelpLink from "./HelpLink.svelte";
  import CustomApiSettings from "./CustomApiSettings.svelte";
  import { validEndpoint, type ApiConnection } from "./lib/ocr/custom-api";
  import { apiProfilesKey, profileId, readApiProfiles, type ApiProfile } from "./lib/ocr/api-profiles";
  import { mapRegion } from "./lib/ocr/transcription-output";
  import OcrEditor from "./OcrEditor.svelte";
  import { positionedLines } from "./lib/ocr/transcription-output";
  import { downloadModelArchive } from "./lib/ocr/zip-export";
  import TranscriptionOverlay from "./TranscriptionOverlay.svelte";
  import { onMount, tick } from "svelte";
  import {
    initialManifest,
    manifestPresets,
    localizedText,
    parseManifest,
    type ViewerManifest,
    type ViewerPage,
  } from "./lib/iiif";
  import {
    buildIiifCropUrl,
    buildKuroNetUrl,
    recognizeWithMetom,
    type CropRegion,
    type MetomPrediction,
  } from "./lib/ocr";
  import { type PageOcrResult, type PageOcrProgress } from './lib/page-ocr';
  import { OCR_ENGINES, canRunHonkoku, normalizeOcrEngine } from './lib/ocr/engine/registry';
  import type { OcrEngineId } from './lib/ocr/types';
  import { pinSelectedOcr, runSelectedOcr } from './lib/ocr/page-runner';
  import { confidencePresentation, recognitionAveragePercent, isAutoregressiveLine, generationScore, generationAverageScore } from './lib/ocr/confidence-presentation';
import {
  DEFAULT_NDL_OCR_OPTIONS,
  type NdlOcrOptions,
  type OcrProfile,
} from "./lib/ocr/profiles";
  import {
    createOcrBenchmarkBaseline,
    createOcrBenchmarkRecord,
    downloadBenchmarkFile,
    parseOcrGroundTruthJson,
    serializeBenchmarkCsv,
    serializeBenchmarkJson,
    serializeOcrBenchmarkBaselineJson,
  } from "./lib/ocr/benchmark";
  import type { OcrPageMetrics } from "./lib/ocr/metrics";
  import { createViewerDebug, type PendingOcrMarker } from "./lib/debug";
  import { findItaijiEntries, itaijiSource, normalizeItaijiText } from "./lib/itaiji";
  import { parseViewerLocation, viewerPathFromManifestUrl } from "./lib/viewer-route";
  import {
    applyOcrResult,
    findPageIndexByCanvasId,
    resolveInitialPageIndex,
  } from "./lib/viewer-state";
  import {
    countLabel,
    isLocale,
    localizeError,
    statusLabel,
    t,
    updateDocumentMetadata,
    LocalizedError,
    type Locale,
  } from "./lib/i18n";

  import BatchOcr from "./BatchOcr.svelte";
  import { disposeOcrWorker } from "./lib/ocr/worker-client";
  let batchRunning = $state(false);
  let imagePreprocessing: "off" | "auto" = $state("auto");

  let manifest: ViewerManifest = $state(initialManifest);
  let locale: Locale = $state("ja");
  let pageIndex = $state(0);
  let selectedCanvasId = $state(initialManifest.pages[0]?.canvasId ?? "");
  let narrowPane: "viewer" | "ocr" = $state("viewer");
  let hasLoadedManifest = false;
  const selectedCanvasStorageKey = "bokkei-selected-canvas";
  const ocrTextSizeStorageKey = "bokkei-ocr-text-size";
  const serviceNoticeStorageKey = "bokkei-service-notice-accepted";
  let noticeRestored = $state(false);
  let serviceNoticeVisible = $state(false);
  let serviceNoticeStorageFailed = $state(false);
  let serviceNoticeAgreeButton: HTMLButtonElement | null = $state(null);
  const MIN_OCR_TEXT_SIZE = 14;
  const MAX_OCR_TEXT_SIZE = 28;
  const OCR_TEXT_SIZE_STEP = 1;
  const DEFAULT_OCR_TEXT_SIZE = 18;
  const MIN_ZOOM = 40;
  const MAX_ZOOM = 800;
  const ZOOM_STEP = 10;

  let zoom = $state(109);
  let showTranscription = $state(true);
  let overlay = $state(false);
  let selectedLine = $state(1);
  let query = $state("");
  let variantBrowseAll = $state(false);
  let variantVisibleLimit = $state(120);
  let viewMode: "original" | "contrast" = $state("original");
  let panelTab: "text" | "variants" | "metom" = $state("text");
  let pickerOpen = $state(false);
  let manifestUrl = $state(initialManifest.url);
  let loadError = $state<unknown>(null);
  let loadingUrl = $state("");
  let metomMode = $state(false);
  let crop = $state<CropRegion | null>(null);
  let cropStart = $state<{ x: number; y: number } | null>(null);
  let metomPredictions = $state<MetomPrediction[]>([]);
  let metomLoading = $state(false);
  let metomError = $state<unknown>(null);
  let fullOcrRunning = $state(false);
  let fullOcrProgress = $state<PageOcrProgress | null>(null);
  let fullOcrError = $state<unknown>(null);
  let ocrAbortController = $state<AbortController | null>(null);
  let imageViewport = $state<HTMLDivElement>(null!);
  let textViewport = $state<HTMLDivElement>(null!);
  let fullscreenElement = $state<Element | null>(null);

  let ocrResultFontSize = $state(DEFAULT_OCR_TEXT_SIZE);
  let ocrProfile: OcrProfile = $state("balanced");
  let ocrEngine: OcrEngineId = $state('ndl-parseq');
  const honkokuAvailable = canRunHonkoku();
  let modelDownloadBytes = $state<number | undefined>(undefined);
  let apiProfiles = $state<ApiProfile[]>([]);
  let activeProfile = $state<ApiProfile | null>(null);
  const customApi = $derived(!!activeProfile);
  let settingsOpen = $state(false);
  let editingProfile = $state<ApiProfile | null>(null);
  const sessionKeys = new Map<string, string>();
  let connection = $state<ApiConnection>({ endpoint: "", model: "", key: "" });
  function selectApi(profile: ApiProfile, key = sessionKeys.get(profileId(profile)) ?? "") {
    activeProfile = profile;
    connection = { endpoint: profile.endpoint, model: profile.model, key };
    sessionKeys.set(profileId(profile), key);
    try { localStorage.setItem("bokkei-ocr-engine", profileId(profile)); } catch { /* Optional preference. */ }
  }
  function saveApi(profile: ApiProfile, key: string) {
    const id = profileId(profile);
    const previous = editingProfile && profileId(editingProfile);
    const stored = readApiProfiles();
    const existing = stored.find(p => profileId(p) === id);
    if (existing?.encryptedKey && !profile.encryptedKey) profile = { ...profile, encryptedKey: existing.encryptedKey };
    const profiles = [...stored.filter(p => profileId(p) !== id && profileId(p) !== previous), profile];
    localStorage.setItem(apiProfilesKey, JSON.stringify(profiles));
    apiProfiles = profiles;
    if (previous && previous !== id) sessionKeys.delete(previous);
    selectApi(profile, key);
    settingsOpen = false;
  }
  function openApiSettings(profile: ApiProfile | null) {
    editingProfile = profile;
    settingsOpen = true;
  }
  function changeOcrEngine(event: Event): void {
    const select = event.currentTarget as HTMLSelectElement;
    const value = select.value;
    if (value === "custom-api") {
      select.value = activeProfile ? profileId(activeProfile) : ocrEngine;
      openApiSettings(null);
      return;
    }
    const saved = apiProfiles.find(p => profileId(p) === value);
    if (saved) { selectApi(saved); return; }
    activeProfile = null;
    ocrEngine = normalizeOcrEngine(value, honkokuAvailable);
    disposeOcrWorker();
    modelDownloadBytes = undefined;
    try { localStorage.setItem('bokkei-ocr-engine', ocrEngine); } catch { /* Optional preference. */ }
  }
  let benchmarkGroundTruthText = $state("");
  let benchmarkGroundTruthError = $state("");
  let benchmarkMetrics = $state<OcrPageMetrics | null>(null);

  let page = $derived(manifest.pages[pageIndex]);
  let transcriptionBook = $state.raw<Map<string, TranscriptionPage>>();
  let importedBooks = $state.raw<ImportedBooks>(new Map());
  let cacheMessage = $state<"cacheReadError" | "cacheWriteError" | "cacheClearError" | "cacheCleared" | null>(null);
  let confirmingClear = $state(false);
  $effect(() => { if (!pickerOpen) confirmingClear = false; });
  let savedPageCount = $derived(Array.from(importedBooks.values()).reduce((sum, pages) => sum + pages.size, 0));
  function restoreImports() {
    try {
      importedBooks = readImportedBooks(window.localStorage);
      cacheMessage = null;
    } catch {
      cacheMessage = "cacheReadError";
    }
  }

  async function updateImportStorage(action: () => void) {
    if (navigator.locks) await navigator.locks.request(transcriptionStorageKey, action);
    else action();
  }

  async function clearImports() {
    confirmingClear = false;
    try {
      await updateImportStorage(() => {
        window.localStorage.removeItem(transcriptionStorageKey);
        importedBooks = new Map();
        cacheMessage = "cacheCleared";
      });
    } catch {
      cacheMessage = "cacheClearError";
    }
  }
  let hasTranscriptionBook = $derived(manifest.recordId === "300025330" && manifest.licenseAllowsTranscription);
  $effect(() => {
    if (hasTranscriptionBook && !transcriptionBook) {
      void import("./lib/transcriptions/sample-book").then(({ sampleBook }) => {
        transcriptionBook = sampleBook;
      });
    }
  });
  let viewSelections = $state.raw(new Map<string, string>());
  const viewKey = (canvasId: string) => JSON.stringify([manifest.url, canvasId]);
  function selectView(canvasId: string, value: string) {
    viewSelections = new Map(viewSelections).set(viewKey(canvasId), value);
    selectedLine = 0;
  }
  const variants = $derived.by(() => {
    const entries = new Map(importedBooks.get(manifest.url)?.get(page.canvasId));
    const sample = hasTranscriptionBook && transcriptionBook?.get(page.canvasId);
    if (sample && !entries.has(sample.ocrModel ?? "")) entries.set(sample.ocrModel ?? "", sample);
    return entries;
  });
  const searchSources = $derived.by(() => {
    const sources: SearchSource[] = [];
    if (licenseRestricted) return sources;
    manifest.pages.forEach((target, index) => {
      const entries = new Map(importedBooks.get(manifest.url)?.get(target.canvasId));
      const sample = hasTranscriptionBook && transcriptionBook?.get(target.canvasId);
      if (sample && !entries.has(sample.ocrModel ?? "")) entries.set(sample.ocrModel ?? "", sample);
      const live = Boolean(target.result.length || target.ocrEdited);
      const model = target.ocrEngineLabel ?? target.ocrEngine ?? "";
      for (const [name, data] of entries) {
        if (live && name === model) continue;
        sources.push({ pageIndex: index, canvasId: target.canvasId, label: target.label, model: name, view: "json:" + name, texts: data.lines.map(line => line.body) });
      }
      if (live) sources.push({ pageIndex: index, canvasId: target.canvasId, label: target.label, model, view: "live", texts: target.result.map(line => line.text) });
    });
    return sources;
  });
  const searchResults = $derived(searchTranscriptions(searchSources, query));
  async function openSearchResult(hit: (typeof searchResults)[number]) {
    selectPage(hit.pageIndex);
    selectView(hit.canvasId, hit.view);
    narrowPane = "ocr";
    await tick();
    const column = showImported ? importedColumns.find(column => column.index === hit.lineIndex || column.notes.some(note => note.line === importedLines[hit.lineIndex])) : undefined;
    selectOcrLine(column?.index ?? hit.lineIndex);
  }
  const hasLive = $derived(Boolean(page.result.length || page.ocrEdited));
  const liveModel = $derived(page.ocrEngineLabel ?? page.ocrEngine ?? "");
  const models = $derived([...new Set([...variants.keys(), ...(hasLive ? [liveModel] : [])])]);
  const displayedModel = $derived.by(() => {
    const choice = viewSelections.get(viewKey(page.canvasId));
    if (choice?.startsWith("json:") && variants.has(choice.slice(5))) return choice.slice(5);
    return hasLive ? liveModel : models[0];
  });
  const showImported = $derived(variants.has(displayedModel) && !(hasLive && displayedModel === liveModel &&
    viewSelections.get(viewKey(page.canvasId)) !== "json:" + liveModel));
  function cycleModel(step: number) {
    if (models.length < 2) return;
    const next = models[(models.indexOf(displayedModel) + step + models.length) % models.length];
    selectView(page.canvasId, hasLive && next === liveModel ? "live" : "json:" + next);
  }
  function storeResult(target: ViewerPage, model: string) {
    const owner = manifest.url;
    const size = { width: target.sourceWidth || target.width, height: target.sourceHeight || target.height };
    const entry = { manifestUrl: owner, canvasId: target.canvasId, page: {
      ...size, ocrModel: model,
      lines: positionedLines(target.result, target, size)
    }};
    importedBooks = mergeImportedPages(importedBooks, owner, [entry]);
    void updateImportStorage(() => {
      saveImportedPages(window.localStorage, owner, [entry]);
    }).catch(() => { cacheMessage = "cacheWriteError"; });
  }

  let editorOpen = $state(false);
  let editorModel = $state("");
  function openOcrEditor() {
    editorModel = variants.has(recognitionModel) || (hasLive && liveModel === recognitionModel)
      ? recognitionModel : displayedModel || recognitionModel;
    editorOpen = true;
  }
  let canvasTranscription = $derived(variants.get(displayedModel));
  const recognitionModel = $derived.by(() => customApi ? connection.model.trim()
    : t("ja", ocrEngine === "honkoku-v19" ? "ocrEngineHonkoku" : "ocrEngineNdl"));
  const editorLines = $derived.by(() => {
    const model = editorModel;
    if (model === liveModel && hasLive) return page.result;
    // An API can re-read the displayed regions when its model has no saved version yet.
    const saved = variants.get(model) ?? (customApi ? canvasTranscription : undefined);
    if (!saved) return customApi ? page.result : [];
    return saved.lines.map(line => ({ text: line.body, apiModel: line.apiModel, detectionScore: 0, region: mapRegion(line, saved, page) }));
  });
  let importedLines = $derived(hasLive && !showImported ? [] : canvasTranscription?.lines ?? []);
  let ocrCanvas = $derived({ width: page.width, height: page.height, lines: positionedLines(page.result, page, page) });
  let overlayCanvas = $derived(showImported ? canvasTranscription : hasLive ? ocrCanvas : canvasTranscription);
  let importedColumns = $derived(transcriptionColumns(importedLines));
  let displayedLineCount = $derived(showImported ? importedLines.length : page.result.length || importedLines.length);
  let transcriptionLabel = $derived(t(locale, "showTranscriptionOverlay"));
  const viewerDebug = createViewerDebug(() => ({
    manifestUrl: manifest.url,
    pageIndex,
    canvasId: manifest.pages[pageIndex]?.canvasId,
  }));
  const apiLabel = $derived(locale === "ja" ? "独自AI API" : "Custom AI API");
  const apiInvalid = $derived(customApi && (!validEndpoint(connection.endpoint) || !connection.model.trim() || (!!activeProfile?.encryptedKey && !connection.key)));
  const apiOcrHint = $derived(locale === "ja" ? "接続先とモデルを設定し、OCRの対象を選んでください。" : "Set the endpoint and model, then select the pages or regions to recognize.");
  const apiDescription = $derived(locale === "ja" ? "文字行の画像を設定したAPIに送って翻刻します。" : "Text line images are sent to your configured API for transcription.");
  function applyTranscriptionEdits(lines: ViewerPage["result"], recognized: boolean) {
    const model = recognized ? recognitionModel : editorModel;
    if (model !== liveModel) {
      page.ocrIdentity = undefined;
      page.ocrBatchJobId = undefined;
    }
    page.ocrEngine = model;
    page.ocrEngineLabel = model;
    selectView(page.canvasId, "live");
    page.result = lines;
    page.ocrEdited = true;
    storeResult(page, model);
    selectedLine = 0;
    showTranscription = true;
  }
  let generationResult = $derived(page.ocrIdentity?.engineId === 'honkoku-v19' || page.result.some(isAutoregressiveLine));
  let average = $derived(generationResult ? generationAverageScore(page.result) : recognitionAveragePercent(page.result));
  let detectionAverage = $derived(
    page.result.length
      ? Math.round(page.result.reduce((sum, line) => sum + line.detectionScore, 0) / page.result.length * 100)
      : 0,
  );
  let ocrRegions = $derived(
    !showImported && page.width && page.height
      ? page.result.flatMap((line, index) => line.region ? [{ ...line.region, index }] : [])
      : [],
  );
  let kuroNetUrl = $derived(buildKuroNetUrl(manifest.url));
  let metomSupported = $derived(Boolean(page.imageServiceId && page.width && page.height));
  let metomCropUrl = $derived(crop && metomSupported ? buildIiifCropUrl(page, crop) : "");
  let manifestTitle = $derived(localizedText(manifest.titleTranslations, locale) || manifest.title);
  let manifestAttribution = $derived(localizedText(manifest.attributionTranslations, locale) || manifest.attribution);
  let licenseRestricted = $derived(!manifest.licenseAllowsTranscription);
  let pageLabel = $derived(localizedText(page.labelTranslations, locale) || page.label);
  let selectedOcrText = $derived(importedLines[selectedLine]?.body ?? page.result[selectedLine]?.text ?? "");
  let variantNeedle = $derived(query.trim() || (variantBrowseAll ? "" : selectedOcrText));
  let variantMatches = $derived(findItaijiEntries(variantNeedle));
  let visibleVariantMatches = $derived(variantMatches.slice(0, variantVisibleLimit));
  let variantScopeLabel = $derived(
    query.trim()
      ? t(locale, "searchScope", { query: query.trim() })
      : variantBrowseAll || !selectedOcrText
        ? t(locale, "allList")
        : t(locale, "selectedOcrLine"),
  );
  let ocrTextStyle = $derived(
    `--ocr-font-size:${ocrResultFontSize}px;--ocr-column-width:${Math.min(78, Math.max(46, Math.round(ocrResultFontSize * 2.6)))}px`,
  );

  function scorePercent(score: number | undefined): string {
    return score === undefined ? "—" : `${Math.round(Math.max(0, Math.min(1, score)) * 100)}%`;
  }

  function lineIsLowConfidence(line: typeof page.result[number]): boolean {
    return confidencePresentation(line, page.ocrProfile ?? ocrProfile).reviewNeeded;
  }

  function generationScoreText(score: number | undefined): string {
    return score === undefined ? '—' : String(Math.round(score * 10) / 10);
  }

  function lineScoreSummary(line: typeof page.result[number]): string {
    if (isAutoregressiveLine(line)) {
      return t(locale, 'generationLineScores', {
        generation: generationScoreText(generationScore(line)), detection: scorePercent(line.detectionScore),
      });
    }
    return t(locale, 'lineScores', { recognition: scorePercent(line.recognitionScore), detection: scorePercent(line.detectionScore) });
  }

  function activeOcrOptions(): NdlOcrOptions {
    return {
      ...DEFAULT_NDL_OCR_OPTIONS,
      profile: ocrProfile,
      preprocessing: imagePreprocessing,
      enableHighResolutionRetry: ocrProfile !== "fast",
      enableAdaptiveTiling: ocrProfile === "accurate",
      enableDeskewRetry: ocrProfile === "accurate",
      enableLongLineSegmentation: ocrProfile === "accurate",
      maxExtraRecognitions: ocrProfile === "fast" ? 0 : ocrProfile === "accurate" ? 6 : 2,
    };
  }

  function setLocale(nextLocale: Locale) {
    locale = nextLocale;
    try {
      window.localStorage.setItem("bokkei-locale", nextLocale);
    } catch {
      // Storage can be unavailable in private or restricted browsing contexts.
    }
    updateDocumentMetadata(nextLocale);
  }

  function normalizeOcrTextSize(value: number): number {
    if (!Number.isFinite(value)) return DEFAULT_OCR_TEXT_SIZE;
    return Math.min(MAX_OCR_TEXT_SIZE, Math.max(MIN_OCR_TEXT_SIZE, Math.round(value)));
  }

  function setOcrResultFontSize(value: number): void {
    ocrResultFontSize = normalizeOcrTextSize(value);
    try {
      window.localStorage.setItem(ocrTextSizeStorageKey, String(ocrResultFontSize));
    } catch {
      // Text-size preferences are optional when storage is unavailable.
    }
  }

  function adjustOcrResultFontSize(delta: number): void {
    setOcrResultFontSize(ocrResultFontSize + delta);
  }

  function restoreOcrResultFontSize(): void {
    try {
      const stored = Number(window.localStorage.getItem(ocrTextSizeStorageKey));
      if (Number.isFinite(stored)) ocrResultFontSize = normalizeOcrTextSize(stored);
    } catch {
      // Use the default size when persisted preferences cannot be read.
    }
  }

  function restoreServiceNotice(): void {
    try {
      serviceNoticeVisible = window.localStorage.getItem(serviceNoticeStorageKey) !== "true";
    } catch {
      // Storage can be unavailable in private or restricted browsing contexts.
      serviceNoticeStorageFailed = true;
      serviceNoticeVisible = true;
    }
  }

  function acceptServiceNotice(): void {
    try {
      window.localStorage.setItem(serviceNoticeStorageKey, "true");
    } catch {
      // Continue for this session; the notice appears again next time.
      serviceNoticeStorageFailed = true;
    }
    serviceNoticeVisible = false;
  }

  $effect(() => {
    if (serviceNoticeVisible) serviceNoticeAgreeButton?.focus();
  });

  function pageLabelFor(item: ViewerPage): string {
    return localizedText(item.labelTranslations, locale) || item.label;
  }

  function thumbnailAspectRatio(item: ViewerPage): string | undefined {
    return item.width > 0 && item.height > 0
      ? `${item.width} / ${item.height}`
      : undefined;
  }

  function presetDetail(index: number): string {
    const preset = manifestPresets[index];
    return locale === "en" ? preset.detailEn : preset.detail;
  }

  function presetTag(index: number): string {
    const preset = manifestPresets[index];
    return typeof preset.imageCount === "number" ? countLabel(locale, preset.imageCount, "image") : "IIIF";
  }

  function openingLabel(): string {
    return manifest.viewingDirection === "left-to-right"
      ? t(locale, "openingLeft")
      : t(locale, "openingRight");
  }

  function resetMetom() {
    crop = null;
    cropStart = null;
    metomPredictions = [];
    metomError = null;
  }

  function resetBenchmarkState() {
    benchmarkGroundTruthText = "";
    benchmarkGroundTruthError = "";
    benchmarkMetrics = null;
  }

  function cancelFullOcr() {
    ocrAbortController?.abort();
  }

  function resetFullOcrState() {
    cancelFullOcr();
    ocrAbortController = null;
    fullOcrRunning = false;
    fullOcrProgress = null;
    fullOcrError = null;
  }

  function storedCanvasIdFor(manifestUrl: string): string | undefined {
    try {
      const raw = window.sessionStorage.getItem(selectedCanvasStorageKey);
      if (!raw) return undefined;
      const stored = JSON.parse(raw) as { manifestUrl?: unknown; canvasId?: unknown };
      return stored.manifestUrl === manifestUrl && typeof stored.canvasId === "string"
        ? stored.canvasId
        : undefined;
    } catch {
      return undefined;
    }
  }

  function storeCanvasId(manifestUrl: string, canvasId: string): void {
    try {
      window.sessionStorage.setItem(
        selectedCanvasStorageKey,
        JSON.stringify({ manifestUrl, canvasId }),
      );
    } catch {
      // Page selection should continue when storage is unavailable.
    }
  }

  function revealActiveThumbnail(index: number): void {
    requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>(
        `.thumb[data-page-index="${index}"]`,
      );
      target?.scrollIntoView({
        block: "nearest",
        inline: "center",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
      });
    });
  }

  function preserveDebugQuery(path: string): string {
    const nextUrl = new URL(path, window.location.origin);
    const debugQuery = new URLSearchParams(window.location.search).get("debug");
    if (debugQuery) nextUrl.searchParams.set("debug", debugQuery);
    nextUrl.hash = window.location.hash;
    return `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`;
  }

  function syncManifestPath(nextManifestUrl: string, nextPageIndex: number): void {
    const nextPath = preserveDebugQuery(
      viewerPathFromManifestUrl(nextManifestUrl, nextPageIndex + 1),
    );
    const currentPath = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (currentPath !== nextPath) window.history.pushState({ manifestUrl: nextManifestUrl }, "", nextPath);
    else window.history.replaceState({ manifestUrl: nextManifestUrl }, "", nextPath);
  }

  function syncCanvasPath(index: number): void {
    const nextPath = preserveDebugQuery(viewerPathFromManifestUrl(manifest.url, index + 1));
    const currentPath = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (currentPath !== nextPath) window.history.replaceState({ manifestUrl: manifest.url }, "", nextPath);
  }

  function setSelectedPage(index: number, syncHistory = true): void {
    const nextIndex = Math.min(manifest.pages.length - 1, Math.max(0, index));
    const nextPage = manifest.pages[nextIndex];
    if (!nextPage) return;

    pageIndex = nextIndex;
    selectedCanvasId = nextPage.canvasId;
    storeCanvasId(manifest.url, nextPage.canvasId);
    narrowPane = "viewer";
    if (syncHistory) syncCanvasPath(nextIndex);
    revealActiveThumbnail(nextIndex);
  }

  function selectPage(index: number) {
    editorOpen = false;
    resetFullOcrState();
    resetBenchmarkState();
    setSelectedPage(index);
    selectedLine = 0;
    overlay = false;
    variantBrowseAll = false;
    variantVisibleLimit = 120;
    resetMetom();
    viewerDebug.log("page-selected", { reason: "thumbnail" });
  }

  function movePage(delta: number, pane: typeof narrowPane = "viewer") {
    const nextIndex = Math.min(manifest.pages.length - 1, Math.max(0, pageIndex + delta));
    if (nextIndex === pageIndex) return;
    editorOpen = false;
    resetFullOcrState();
    resetBenchmarkState();
    setSelectedPage(nextIndex);
    narrowPane = pane;
    selectedLine = 0;
    overlay = false;
    variantBrowseAll = false;
    variantVisibleLimit = 120;
    resetMetom();
    viewerDebug.log("page-moved", { delta });
  }

  function adjustZoom(delta: number) {
    zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom + delta));
  }

  function scrollToOcrLine(index: number) {
    void tick().then(() => {
      document.querySelectorAll<HTMLButtonElement>(`.vertical-text button[data-line-index="${index}"]`)
        .forEach((line) => line.scrollIntoView({ block: "nearest", inline: "nearest" }));
    });
  }

  function selectOcrLine(index: number) {
    selectedLine = index;
    variantBrowseAll = false;
    variantVisibleLimit = 120;
    scrollToOcrLine(index);
  }

  function restoreCanvas(canvasNumber?: number): void {
    editorOpen = false;
    resetFullOcrState();
    resetBenchmarkState();
    setSelectedPage(resolveInitialPageIndex({
      pages: manifest.pages,
      routeCanvasNumber: canvasNumber,
    }), false);
    selectedLine = 0;
    overlay = false;
    variantBrowseAll = false;
    variantVisibleLimit = 120;
    resetMetom();
    viewerDebug.log("page-selected", { reason: "history" });
  }

  function loadManifestFromLocation(forceLoad = false) {
    const route = parseViewerLocation(window.location);
    if (route.isRoot) {
      const savedManifest = window.history.state?.manifestUrl;
      if (typeof savedManifest === "string" && savedManifest.startsWith("https://")) {
        void loadManifest(savedManifest, false, true, route.canvasNumber);
      } else if (forceLoad) void loadManifest(initialManifest.url, false, true, route.canvasNumber);
      return;
    }

    if (!route.manifestUrl) {
      manifestUrl = initialManifest.url;
      loadError = new LocalizedError("errorInvalidRoute");
      pickerOpen = true;
      return;
    }

    if (!forceLoad && route.manifestUrl === manifest.url) {
      restoreCanvas(route.canvasNumber);
      return;
    }

    void loadManifest(route.manifestUrl, false, true, route.canvasNumber);
  }

  function handlePopState() {
    viewerDebug.log("popstate");
    loadManifestFromLocation();
  }

  function fileDrag(event: DragEvent) {
    if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
  }

  function dropTranscriptions(event: DragEvent) {
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (!files.length) return;
    event.preventDefault();
    void loadManifest(files, true, true);
  }

  async function fetchJson(url: string) {
    if (new URL(url).protocol !== "https:") throw new LocalizedError("errorHttpsManifest");
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
      if (!response.ok) throw new LocalizedError("errorManifestHttp", { status: response.status });
      return await response.json();
    } finally {
      window.clearTimeout(timeout);
    }
  }

  let loadSequence = 0;
  async function loadManifest(
    source: string | File[],
    syncRoute = true,
    revealError = false,
    routeCanvasNumber?: number,
  ) {
    const sequence = ++loadSequence;
    const normalized = typeof source === "string" ? source.trim() : source.map(file => file.name).join(", ");
    const previousManifestUrl = manifest.url;
    const previousCanvasId = hasLoadedManifest
      ? manifest.pages[pageIndex]?.canvasId ?? selectedCanvasId
      : undefined;
    loadError = null;
    resetFullOcrState();
    if (typeof source === "string") manifestUrl = normalized;
    viewerDebug.log("manifest-load-start", { url: normalized });

    try {
      loadingUrl = normalized;
      const raw = typeof source === "string" ? await fetchJson(normalized) : undefined;
      const pages = typeof source === "string"
        ? (isTranscription(raw) ? [parseTranscription(raw)] : [])
        : await Promise.all(source.map(async file => {
          try {
            const raw = await readTranscriptionJson(file);
            return parseTranscription(raw);
          } catch (error) {
            throw new LocalizedError(error instanceof LocalizedError ? "invalidTranscriptionFile" : "unreadableJsonFile", { name: file.name });
          }
        }));
      const owner = pages[0]?.manifestUrl;
      if (pages.length && (!owner || new URL(owner).protocol !== "https:")) throw new LocalizedError("errorHttpsManifest");
      if (pages.some(item => item.manifestUrl !== owner)) throw new LocalizedError("differentTranscriptionBooks");
      const nextManifest = owner
        ? (hasLoadedManifest && owner === manifest.url ? manifest : parseManifest(await fetchJson(owner), owner, locale))
        : parseManifest(raw, normalized, locale);
      if (sequence !== loadSequence) return;
      if (pages.length) {
        if (!nextManifest.licenseAllowsTranscription) throw new LocalizedError("licenseRestricted");
        const indices = new Map(nextManifest.pages.map((item, index) => [item.canvasId, index]));
        if (pages.some(item => !indices.has(item.canvasId))) throw new LocalizedError("unknownTranscriptionCanvas");
        try {
          await updateImportStorage(() => {
            if (sequence !== loadSequence) return;
            importedBooks = saveImportedPages(window.localStorage, nextManifest.url, pages);
            cacheMessage = null;
          });
        } catch {
          if (sequence !== loadSequence) return;
          importedBooks = mergeImportedPages(importedBooks, nextManifest.url, pages);
          cacheMessage = "cacheWriteError";
        }
        if (sequence !== loadSequence) return;
        routeCanvasNumber = indices.get(pages[0].canvasId)! + 1;
        for (const item of pages) selectView(item.canvasId, "json:" + (item.page.ocrModel ?? ""));
        showTranscription = true;
        panelTab = "text";
      }
      const sameManifest = nextManifest.url === previousManifestUrl;
      const restoredIndex = resolveInitialPageIndex({
        pages: nextManifest.pages,
        routeCanvasNumber,
        previousCanvasId: sameManifest ? previousCanvasId : undefined,
        storedCanvasId: storedCanvasIdFor(nextManifest.url),
      });
      editorOpen = false;
      manifest = nextManifest;
      manifestUrl = nextManifest.url;
      pageIndex = restoredIndex;
      selectedCanvasId = nextManifest.pages[restoredIndex]?.canvasId ?? "";
      hasLoadedManifest = true;
      if (selectedCanvasId) storeCanvasId(nextManifest.url, selectedCanvasId);
      selectedLine = 0;
      resetBenchmarkState();
      query = "";
      overlay = false;
      variantBrowseAll = false;
      variantVisibleLimit = 120;
      narrowPane = "viewer";
      pickerOpen = false;
      resetMetom();
      if (syncRoute) syncManifestPath(nextManifest.url, restoredIndex);
      revealActiveThumbnail(restoredIndex);
      viewerDebug.log("manifest-load-complete", {
        url: nextManifest.url,
        restoredCanvasId: selectedCanvasId,
        restoredPageIndex: restoredIndex,
      });
    } catch (error) {
      if (sequence !== loadSequence) return;
      loadError = error instanceof Error && error.name === "AbortError"
        ? new LocalizedError("errorManifestTimeout")
        : error instanceof Error
          ? error
          : new LocalizedError("errorManifestGeneric");
      if (revealError) pickerOpen = true;
      viewerDebug.log("manifest-load-complete", {
        url: normalized,
        success: false,
        error: loadError instanceof Error ? loadError.message : String(loadError),
      });
    } finally {
      if (sequence === loadSequence) loadingUrl = "";
    }
  }

  onMount(() => {
    const syncFullscreen = () => { fullscreenElement = document.fullscreenElement; };
    document.addEventListener("fullscreenchange", syncFullscreen);
    restoreImports();
    const onStorage = (event: StorageEvent) => {
      if (event.key === transcriptionStorageKey || event.key === null) restoreImports();
    };
    window.addEventListener("storage", onStorage);
    restoreOcrResultFontSize();
    try { ocrEngine = normalizeOcrEngine(localStorage.getItem('bokkei-ocr-engine'), honkokuAvailable); } catch { /* Use NDL by default. */ }
    apiProfiles = readApiProfiles();
    try {
      const preferred = localStorage.getItem("bokkei-ocr-engine");
      const saved = apiProfiles.find(p => profileId(p) === preferred);
      if (saved) selectApi(saved);
    } catch { /* Optional preference. */ }
    restoreServiceNotice();
    noticeRestored = true;
    try {
      const storedLocale = window.localStorage.getItem("bokkei-locale");
      if (isLocale(storedLocale)) locale = storedLocale;
    } catch {
      // Use Japanese when persisted preferences cannot be read.
    }
    updateDocumentMetadata(locale);
    const pendingOcr = viewerDebug.readPendingOcr();
    viewerDebug.log("app-mounted", pendingOcr
      ? {
          pendingOcr,
          reloadedDuringOcr: pendingOcr.instanceId !== viewerDebug.instanceId,
        }
      : undefined);

    const handlePageShow = () => viewerDebug.log("pageshow");
    const handlePageHide = (event: PageTransitionEvent) => viewerDebug.log("pagehide", { persisted: event.persisted });
    const handleBeforeUnload = () => viewerDebug.log("beforeunload");
    const handleUnhandledRejection = (event: PromiseRejectionEvent) => viewerDebug.log(
      "unhandledrejection",
      { reason: event.reason instanceof Error ? event.reason.message : String(event.reason) },
    );
    window.addEventListener("pageshow", handlePageShow);
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("beforeunload", handleBeforeUnload);
    window.addEventListener("unhandledrejection", handleUnhandledRejection);
    loadManifestFromLocation(true);

    return () => {
      document.removeEventListener("fullscreenchange", syncFullscreen);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", handlePageShow);
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("beforeunload", handleBeforeUnload);
      window.removeEventListener("unhandledrejection", handleUnhandledRejection);
    };
  });

  function handleWindowKeydown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      if (fullscreenElement) {
        if (!document.fullscreenElement) fullscreenElement = null;
        return;
      }
      pickerOpen = false;
      cropStart = null;
    }
    if (!fullscreenElement || !["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(event.key)) return;
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.target instanceof Element && event.target.closest("input, select, textarea, [contenteditable=true], [role=slider], dialog")) return;

    const pane = fullscreenElement === imageViewport ? "viewer" : fullscreenElement === textViewport ? "ocr" : null;
    if (pane) {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        if (models.length > 1) {
          event.preventDefault();
          cycleModel(event.key === "ArrowLeft" ? -1 : 1);
        }
        return;
      }
      event.preventDefault();
      movePage(event.key === "ArrowUp" ? -1 : 1, pane);
    }
  }

  async function toggleFullscreen(element: HTMLElement) {
    if (fullscreenElement === element && !document.fullscreenElement) {
      fullscreenElement = null;
      return;
    }
    try {
      if (document.fullscreenElement === element) await document.exitFullscreen();
      else await element.requestFullscreen();
    } catch {
      fullscreenElement = document.fullscreenElement ?? element;
    }
  }

  function relativePoint(event: PointerEvent) {
    const target = event.currentTarget as HTMLElement;
    const rect = target.getBoundingClientRect();
    return {
      x: Math.min(100, Math.max(0, ((event.clientX - rect.left) / rect.width) * 100)),
      y: Math.min(100, Math.max(0, ((event.clientY - rect.top) / rect.height) * 100)),
    };
  }

  function startCrop(event: PointerEvent) {
    if (!metomMode) return;
    if (!metomSupported) {
      metomError = new LocalizedError("errorMetomUnsupported");
      return;
    }
    const target = event.currentTarget as HTMLElement;
    target.setPointerCapture(event.pointerId);
    const point = relativePoint(event);
    cropStart = point;
    crop = { x: point.x, y: point.y, width: 0, height: 0 };
    metomPredictions = [];
    metomError = null;
  }

  function updateCrop(event: PointerEvent) {
    if (!metomMode || !cropStart) return;
    const point = relativePoint(event);
    crop = {
      x: Math.min(cropStart.x, point.x),
      y: Math.min(cropStart.y, point.y),
      width: Math.abs(point.x - cropStart.x),
      height: Math.abs(point.y - cropStart.y),
    };
  }

  function finishCrop(event: PointerEvent) {
    if (!cropStart) return;
    updateCrop(event);
    cropStart = null;
    if (crop && (crop.width < 0.4 || crop.height < 0.4)) crop = null;
  }

  function openMetomPanel() {
    if (licenseRestricted) return;
    panelTab = "metom";
    metomMode = true;
    overlay = false;
  }

  async function runMetom() {
    if (!metomSupported) {
      metomError = new LocalizedError("errorMetomUnsupported");
      return;
    }
    if (!crop) {
      metomError = new LocalizedError("errorMetomSelect");
      return;
    }

    metomLoading = true;
    metomError = null;
    metomPredictions = [];
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 20000);

    try {
      metomPredictions = await recognizeWithMetom(metomCropUrl, controller.signal);
      if (!metomPredictions.length) throw new LocalizedError("errorMetomEmpty");
    } catch (error) {
      metomError = error instanceof Error && error.name === "AbortError"
        ? new LocalizedError("errorMetomTimeout")
        : error instanceof Error
          ? error
          : new LocalizedError("errorMetomGeneric");
    } finally {
      window.clearTimeout(timeout);
      metomLoading = false;
    }
  }

  async function runFullPageOcr() {
    if (fullOcrRunning || batchRunning || page.ocrAvailability === "unsupported" || licenseRestricted) return;

    const targetPage = $state.snapshot(page);
    const targetManifestUrl = manifest.url;
    const targetCanvasId = targetPage.canvasId;
    const ocrOptions = activeOcrOptions();
    const selectedEngine = ocrEngine;
    const api = customApi ? $state.snapshot(connection) : undefined;
    const startedAt = Date.now();
    const controller = new AbortController();
    let pendingOcr: PendingOcrMarker | null = null;
    ocrAbortController = controller;
    fullOcrRunning = true;
    fullOcrError = null;
    panelTab = "text";
    metomMode = false;
    overlay = false;
    fullOcrProgress = { stage: "image", percent: 1, messageKey: "progressStarting" };
    pendingOcr = viewerDebug.setPendingOcr({
      manifestUrl: targetManifestUrl,
      canvasId: targetCanvasId,
      pageIndex,
      startedAt,
    });
    viewerDebug.log("ocr-start", { canvasId: targetCanvasId });
    try {
      const applyResult = (result: PageOcrResult): boolean => {
        if (controller.signal.aborted) {
          viewerDebug.log("ocr-cancelled", { canvasId: targetCanvasId, reason: "aborted" });
          return false;
        }
        const applied = applyOcrResult({
          manifest,
          targetManifestUrl,
          targetCanvasId,
          result,
        });
        if (!applied.applied) {
          viewerDebug.log("ocr-cancelled", {
            canvasId: targetCanvasId,
            reason: manifest.url === targetManifestUrl ? "canvas-not-found" : "manifest-changed",
          });
          return false;
        }

        storeResult(manifest.pages[applied.pageIndex], result.identity.engineLabel);
        if (manifest.pages[pageIndex]?.canvasId === targetCanvasId) {
          selectView(targetCanvasId, "live");
          selectedLine = 0;
          overlay = true;
          variantBrowseAll = false;
          variantVisibleLimit = 120;
          scrollToOcrLine(0);
        }
        viewerDebug.log("ocr-success", {
          canvasId: targetCanvasId,
          lineCount: result.lines.length,
          appliedPageIndex: applied.pageIndex,
          source: "model",
        });
        return true;
      };

      const pinnedRequest = await pinSelectedOcr({ engineId: selectedEngine, options: ocrOptions }, api, controller.signal);
      modelDownloadBytes = pinnedRequest.modelDownloadBytes;
      const result = await runSelectedOcr(
        targetPage,
        pinnedRequest,
        (progress) => {
          if (ocrAbortController === controller) {
            fullOcrProgress = progress;
            viewerDebug.log("ocr-progress", {
              canvasId: targetCanvasId,
              stage: progress.stage,
              percent: progress.percent,
              completed: progress.completed,
              total: progress.total,
            });
          }
        },
        controller.signal, api, locale === "ja",
      );
      if (controller.signal.aborted) {
        viewerDebug.log("ocr-cancelled", { canvasId: targetCanvasId, reason: "aborted" });
        return;
      }

      applyResult(result);
    } catch (error) {
      const isCurrentOcr = ocrAbortController === controller;
      if (isCurrentOcr) fullOcrError = error instanceof Error && error.name === "AbortError"
        ? new LocalizedError("errorOcrCancelled")
        : error instanceof Error
          ? error
          : new LocalizedError("errorOcrGeneric");
      viewerDebug.log(
        error instanceof Error && error.name === "AbortError" ? "ocr-cancelled" : "ocr-error",
        {
          canvasId: targetCanvasId,
          error: error instanceof Error ? error.message : String(error),
          current: isCurrentOcr,
        },
      );
    } finally {
      viewerDebug.clearPendingOcr(pendingOcr);
      if (ocrAbortController === controller) {
        fullOcrRunning = false;
        ocrAbortController = null;
      }
    }
  }

  function exportBenchmark(format: "json" | "csv" | "baseline") {
    if (!page.result.length) return;
    let groundTruth;
    if (benchmarkGroundTruthText.trim()) {
      try {
        groundTruth = parseOcrGroundTruthJson(benchmarkGroundTruthText);
        benchmarkGroundTruthError = "";
      } catch (error) {
        benchmarkGroundTruthError = error instanceof Error ? error.message : String(error);
        return;
      }
    }
    const record = createOcrBenchmarkRecord({
      page,
      manifestUrl: manifest.url,
      modelRevision: page.ocrModelRevision,
      provider: page.ocrProvider,
      profile: page.ocrProfile,
      ocrOptions: page.ocrOptions,
      groundTruth,
      normalizedText: normalizeItaijiText,
    });
    const suffix = `${manifest.recordId}-${pageIndex + 1}`;
    if (format === "baseline") {
      const baseline = createOcrBenchmarkBaseline([record]);
      downloadBenchmarkFile(`ocr-baseline-${suffix}.json`, serializeOcrBenchmarkBaselineJson(baseline), "application/json");
    } else if (format === "json") {
      downloadBenchmarkFile(`ocr-benchmark-${suffix}.json`, serializeBenchmarkJson(record), "application/json");
    } else {
      downloadBenchmarkFile(`ocr-benchmark-${suffix}.csv`, serializeBenchmarkCsv(record), "text/csv;charset=utf-8");
    }
    viewerDebug.log("ocr-benchmark-export", { format, canvasId: page.canvasId });
  }

  function evaluateBenchmark() {
    benchmarkGroundTruthError = "";
    benchmarkMetrics = null;
    if (!benchmarkGroundTruthText.trim()) {
      benchmarkGroundTruthError = t(locale, "benchmarkGroundTruthRequired");
      return;
    }
    try {
      const groundTruth = parseOcrGroundTruthJson(benchmarkGroundTruthText);
      const record = createOcrBenchmarkRecord({
        page,
        manifestUrl: manifest.url,
        modelRevision: page.ocrModelRevision,
        provider: page.ocrProvider,
        profile: page.ocrProfile,
        ocrOptions: page.ocrOptions,
        groundTruth,
        normalizedText: normalizeItaijiText,
      });
      benchmarkMetrics = record.metrics ?? null;
      viewerDebug.log("ocr-benchmark-evaluated", {
        canvasId: page.canvasId,
        cer: benchmarkMetrics?.raw.cer,
        detectionF1: benchmarkMetrics?.detection.f1,
      });
    } catch (error) {
      benchmarkGroundTruthError = error instanceof Error ? error.message : String(error);
    }
  }

  function metricPercent(value: number): string {
    return `${(value * 100).toFixed(1)}%`;
  }
</script>

{#snippet overlaySource()}
  {#if models.length > 1}
    <label class="ocr-profile-control"><span>{locale === "ja" ? "表示モデル" : "Display model"}</span>
      <select aria-label={locale === "ja" ? "表示する翻刻モデル" : "Transcription model to display"} value={displayedModel}
        onchange={e => selectView(page.canvasId, hasLive && e.currentTarget.value === liveModel ? "live" : "json:" + e.currentTarget.value)}>
        {#each models as model (model)}<option value={model}>{model || (locale === "ja" ? "モデル不明（JSON）" : "Unknown model (JSON)")}</option>{/each}
      </select>
    </label>
  {/if}
{/snippet}

{#snippet fullscreenModels()}
  {#if models.length > 1}
    <nav class="fullscreen-models" aria-label={locale === "ja" ? "翻刻切り替え" : "Switch transcription"}>
      <button type="button" class="fullscreen-overlay-toggle" aria-keyshortcuts="ArrowLeft" aria-label={locale === "ja" ? "前の翻刻モデル" : "Previous transcription model"} onclick={() => cycleModel(-1)}>←</button>
      <span aria-live="polite">{displayedModel || (locale === "ja" ? "モデル不明" : "Unknown model")}</span>
      <button type="button" class="fullscreen-overlay-toggle" aria-keyshortcuts="ArrowRight" aria-label={locale === "ja" ? "次の翻刻モデル" : "Next transcription model"} onclick={() => cycleModel(1)}>→</button>
    </nav>
  {/if}
{/snippet}

{#snippet fullscreenPaging(pane: "viewer" | "ocr")}
  {@const previous = t(locale, "goToPreviousCanvas")}
  {@const next = t(locale, "goToNextCanvas")}
  <nav class="fullscreen-paging" aria-label={t(locale, "transcriptionPaging")}>
    <span aria-live="polite">{pageIndex + 1}/{manifest.pages.length}</span>
    <button type="button" aria-label={previous} title={previous} aria-keyshortcuts="ArrowUp" disabled={pageIndex === 0} onclick={() => movePage(-1, pane)}>↑</button>
    <button type="button" aria-label={next} title={next} aria-keyshortcuts="ArrowDown" disabled={pageIndex >= manifest.pages.length - 1} onclick={() => movePage(1, pane)}>↓</button>
  </nav>
{/snippet}

{#snippet fullscreenButton(element: HTMLElement, label: string)}
  {@const active = !!element && fullscreenElement === element}
  <button type="button" class="fullscreen-button" aria-pressed={active}
    aria-label={active ? t(locale, "exitFullscreen") : label}
    title={active ? t(locale, "exitFullscreen") : label}
    onclick={() => toggleFullscreen(element)}>
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={active ? "M4 9h5V4m6 0v5h5m0 6h-5v5M9 20v-5H4" : "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"} />
    </svg>
  </button>
{/snippet}

<svelte:window ondragover={fileDrag} ondrop={dropTranscriptions} onkeydown={handleWindowKeydown} onpopstate={handlePopState} />

{#snippet ocrFontSizeControl(inputId: string)}
  <div class="ocr-font-size-control" role="group" aria-label={t(locale, "ocrTextSize")}>
    <span class="ocr-font-size-label" aria-hidden="true">A</span>
    <button
      type="button"
      onclick={() => adjustOcrResultFontSize(-OCR_TEXT_SIZE_STEP)}
      disabled={ocrResultFontSize <= MIN_OCR_TEXT_SIZE}
      aria-label={t(locale, "ocrTextSizeDecrease")}
    >−</button>
    <input
      id={inputId}
      name="ocr-text-size"
      type="range"
      min={MIN_OCR_TEXT_SIZE}
      max={MAX_OCR_TEXT_SIZE}
      step={OCR_TEXT_SIZE_STEP}
      value={ocrResultFontSize}
      aria-label={t(locale, "ocrTextSize")}
      aria-valuetext={t(locale, "ocrTextSizeValue", { size: ocrResultFontSize })}
      oninput={(event) => setOcrResultFontSize(Number((event.currentTarget as HTMLInputElement).value))}
    />
    <button
      type="button"
      onclick={() => adjustOcrResultFontSize(OCR_TEXT_SIZE_STEP)}
      disabled={ocrResultFontSize >= MAX_OCR_TEXT_SIZE}
      aria-label={t(locale, "ocrTextSizeIncrease")}
    >＋</button>
    <output for={inputId}>{ocrResultFontSize}px</output>
  </div>
{/snippet}

{#snippet ocrResultList()}
  {#if !showImported && page.result.length}
    {#each page.result as line, index (`${line.text}-${index}`)}
      {@const scoreSummary = lineScoreSummary(line)}
      {@const lowConfidence = lineIsLowConfidence(line)}
      <button
        type="button"
        class:active={selectedLine === index}
        class:match={Boolean(query && line.text.includes(query))}
        data-line-index={index}
        onclick={() => selectOcrLine(index)}
      >
        <span>{line.text || t(locale, "unreadable")}</span>
        <small class:low={lowConfidence} title={scoreSummary} aria-label={scoreSummary}>
          {#if line.apiModel}<span>{line.apiModel}</span>{:else}
          {#if lowConfidence}<span>{locale === "ja" ? "要確認" : "Review needed"}</span>{/if}
          <span>{isAutoregressiveLine(line) ? t(locale, 'generationShort') : t(locale, 'recognitionShort')} {isAutoregressiveLine(line) ? generationScoreText(generationScore(line)) : scorePercent(line.recognitionScore)}</span>
          <span>{t(locale, "detectionShort")} {scorePercent(line.detectionScore)}</span>
          {/if}
        </small>
      </button>
    {/each}
  {:else if importedLines.length}
    {#each importedColumns as { line, index, notes } (index)}
      <button type="button" lang="ja" class="imported-column" class:active={selectedLine === index}
        class:match={Boolean(query && (line.body.includes(query) || notes.some(note => note.line.body.includes(query))))}
        data-line-index={index} onclick={() => selectOcrLine(index)}>
        <span class="imported-body">{line.body}{#each notes as note (note.line)}
          <span class="side-note" style:top={`${note.offset * 100}%`}>{note.line.body}</span>
        {/each}</span>
      </button>
    {/each}
  {:else if licenseRestricted}
    <div class="ocr-empty license-restricted"><strong>{t(locale, "licenseRestricted")}</strong></div>
  {:else}
    <div class="ocr-empty"><strong>{page.ocrEngine ? (locale === "ja" ? "文字行が検出されませんでした" : "No text lines detected") : t(locale, "ocrNotRun")}</strong>{#if !page.ocrEngine}<span>{customApi ? apiOcrHint : t(locale, "runOcrInstruction")}</span>{/if}</div>
  {/if}
{/snippet}

<main class="app-shell">
  <header class="topbar">
    <a class="brand" href="#viewer" aria-label={t(locale, "homeAria")}>
      <span class="brand-mark">墨</span>
      <span><strong>墨景</strong><small>BOKKEI / KOTEN OCR SERVICE</small></span>
    </a>

    <div class="document-title">
      <span class="eyebrow">IIIF · {manifest.recordId === "EXTERNAL" ? t(locale, "externalMaterial") : t(locale, "bibliographicId", { id: manifest.recordId })}</span>
      <strong title={manifestTitle}>{manifestTitle}</strong>
      <span class="status"><i></i> {statusLabel(locale, manifest.status)}</span>
    </div>

    <div class="top-actions">
      <HelpLink {locale} ready={noticeRestored && !serviceNoticeVisible} />
      <div class="language-switch" role="group" aria-label={t(locale, "languageSelector")}>
        <button type="button" class:active={locale === "ja"} onclick={() => setLocale("ja")} aria-pressed={locale === "ja"}>{t(locale, "japanese")}</button>
        <button type="button" class:active={locale === "en"} onclick={() => setLocale("en")} aria-pressed={locale === "en"}>EN</button>
      </div>
      <button type="button" class="manifest-button" onclick={() => (pickerOpen = true)}><span>{t(locale, "material")}</span> {t(locale, "chooseManifest")}</button>
      <span class="ocr-backend-state"><i></i> {customApi ? "OCR · API" : t(locale, "ocrBackend")}</span>
    </div>
  </header>

  <section class:show-narrow-ocr={narrowPane === "ocr"} class:license-restricted={licenseRestricted} class="workspace" id="viewer">
    {#if !licenseRestricted}
      <aside class="page-rail" aria-label={t(locale, "pageList")}>
        <div class="rail-count">{String(pageIndex + 1).padStart(2, "0")} / {String(manifest.pages.length).padStart(2, "0")}</div>
        {#each manifest.pages as item, index (`${item.canvasId}-${index}`)}
          <button type="button" data-page-index={index} class:active={pageIndex === index} class="thumb" style:--thumb-aspect-ratio={thumbnailAspectRatio(item)} onclick={() => selectPage(index)} aria-label={t(locale, "pageNumber", { number: index + 1, label: pageLabelFor(item) })}>
            {#if item.thumbnail}<img src={item.thumbnail} alt="" loading="lazy" decoding="async" />{/if}
            <span>{index + 1}</span>
          </button>
        {/each}
        <button type="button" class="rail-add" onclick={() => (pickerOpen = true)}><b>＋</b><span>Manifest</span></button>
      </aside>
    {/if}

    <nav class="narrow-pane-switcher" aria-label={t(locale, "mobilePaneSelector")}>
      <button
        type="button"
        class:active={narrowPane === "viewer"}
        aria-pressed={narrowPane === "viewer"}
        onclick={() => (narrowPane = "viewer")}
      >
        {t(locale, "viewer")}
      </button>
      <button
        type="button"
        class:active={narrowPane === "ocr"}
        aria-pressed={narrowPane === "ocr"}
        onclick={() => (narrowPane = "ocr")}
      >
        {t(locale, "recognitionResult")}
        {#if displayedLineCount}<span>{displayedLineCount}</span>{/if}
      </button>
    </nav>

    <section class="image-stage" aria-label={t(locale, "viewer")}>
      {#if !licenseRestricted}
        <div class="viewer-toolbar">
          <div class="segmented" aria-label={t(locale, "displayMethod")}>
            <button type="button" class:active={viewMode === "original"} onclick={() => (viewMode = "original")}>{t(locale, "originalImage")}</button>
            <button type="button" class:active={viewMode === "contrast"} onclick={() => (viewMode = "contrast")}>{t(locale, "inkEnhanced")}</button>
          </div>
          {#if overlayCanvas?.lines.length || canvasTranscription?.lines.length}
            <button type="button" class="crop-mode-button" class:active={showTranscription}
              id="transcription-toggle" aria-pressed={showTranscription}
              onclick={() => (showTranscription = !showTranscription)}>{transcriptionLabel}</button>
          {/if}
          {@render overlaySource()}
          <label class:disabled={!ocrRegions.length} class="overlay-toggle">
            <input id="ocr-overlay" name="ocr-overlay" type="checkbox" bind:checked={overlay} disabled={!ocrRegions.length} />
            <span></span>{ocrRegions.length ? t(locale, "ocrRegions", { count: ocrRegions.length }) : t(locale, "noOcrCoordinates")}
          </label>
          <button type="button" class:active={metomMode} class="crop-mode-button" onclick={openMetomPanel}>{t(locale, "selectCharacter")}</button>
          <label class="ocr-profile-control" for="ocr-engine">
            <span>{t(locale, 'ocrEngine')}</span>
            <select id="ocr-engine" value={activeProfile ? profileId(activeProfile) : ocrEngine} onchange={changeOcrEngine} disabled={fullOcrRunning || batchRunning}
              title={customApi ? (locale === "ja" ? "独自AI API" : "Custom AI API") : t(locale, ocrEngine === 'honkoku-v19' ? 'ocrEngineHonkokuDetail' : 'ocrEngineNdlDetail')}>
              {#each OCR_ENGINES as engine (engine.id)}
                <option value={engine.id} disabled={engine.id === 'honkoku-v19' && !honkokuAvailable}>{t(locale, engine.labelKey)}</option>
              {/each}
              {#each apiProfiles as profile (profileId(profile))}
                <option value={profileId(profile)}>{profile.name}{apiProfiles.some(other => other !== profile && other.name === profile.name) ? ` · ${profile.model} (${new URL(profile.endpoint).host})` : ""}</option>
              {/each}
              <option value="custom-api">{locale === "ja" ? "＋ 独自AI APIを追加" : "＋ Add custom AI API"}</option>
            </select>
          </label>
          {#if activeProfile}
            <button type="button" class="crop-mode-button" aria-haspopup="dialog" disabled={fullOcrRunning || batchRunning} onclick={() => openApiSettings(activeProfile)}>{activeProfile.encryptedKey && !connection.key ? (locale === "ja" ? "APIキーのロックを解除" : "Unlock API key") : (locale === "ja" ? "接続設定" : "Connection settings")}</button>
          {/if}
          {#if !customApi}
          {#if !honkokuAvailable}<small class="ocr-engine-unavailable">{t(locale, 'ocrEngineUnavailable')}</small>{/if}
          <label class="ocr-profile-control" for="ocr-profile">
            <span>{t(locale, "ocrProfile")}</span>
            <select id="ocr-profile" bind:value={ocrProfile} disabled={fullOcrRunning || batchRunning}>
              <option value="fast">{t(locale, "ocrProfileFast")}</option>
              <option value="balanced">{t(locale, "ocrProfileBalanced")}</option>
              <option value="accurate">{t(locale, "ocrProfileAccurate")}</option>
            </select>
          </label>
          <label class="ocr-profile-control" for="ocr-preprocessing">
            <span>{locale === "ja" ? "画像補正" : "Image correction"}</span>
            <select id="ocr-preprocessing" bind:value={imagePreprocessing} disabled={fullOcrRunning || batchRunning}>
              <option value="auto">{locale === "ja" ? "自動（検証済みのみ）" : "Auto (validated only)"}</option>
              <option value="off">{locale === "ja" ? "なし" : "Off"}</option>
            </select>
          </label>
          {/if}
          <section class:running={fullOcrRunning} class="toolbar-ocr-action" aria-label={t(locale, "autoOcr")}>
            {#if fullOcrRunning}
              <button
                type="button"
                class="toolbar-ocr-button cancel-ocr is-loading"
                onclick={cancelFullOcr}
                title={fullOcrProgress ? t(locale, fullOcrProgress.messageKey, fullOcrProgress.params) : t(locale, "cancel")}
                aria-label={fullOcrProgress ? `${t(locale, "cancel")}: ${t(locale, fullOcrProgress.messageKey, fullOcrProgress.params)} ${fullOcrProgress.percent}%` : t(locale, "cancel")}
              >
                {#if fullOcrProgress}<span class="toolbar-ocr-fill" style={`width:${fullOcrProgress.percent}%`}></span>{/if}
                <span class="toolbar-ocr-label"><span>{t(locale, "cancel")}</span>{#if fullOcrProgress}<b>{fullOcrProgress.percent}%</b>{/if}</span>
              </button>
            {:else}
              <button type="button" class="toolbar-ocr-button run-full-ocr" disabled={batchRunning || !page.image} onclick={openOcrEditor}>{t(locale, "runPage")}</button>
            {/if}
          </section>
          <div class="ocr-edit-actions">
            {#if page.ocrEngine || variants.size}
              <button type="button" class="ocr-action" disabled={fullOcrRunning || batchRunning} onclick={() => downloadModelArchive(manifest, new Map([[page.canvasId, variants]]), page.canvasId).catch(error => { fullOcrError = error; })}>{locale === "ja" ? "このコマの翻刻を保存（TXT・JSON）" : "Download this page (TXT and JSON)"}</button>
            {/if}
            {#if importedBooks.get(manifest.url)?.size}
              <button type="button" class="ocr-action" onclick={() => downloadModelArchive(manifest, importedBooks.get(manifest.url)!).catch(error => { fullOcrError = error; })}>{locale === "ja" ? "全コマ・全モデルの翻刻を保存（ZIP）" : "Save all canvases and models (ZIP)"}</button>
            {/if}
          </div>

        </div>

        {#snippet batchZoom()}
          <div class="zoom-control">
            <button type="button" onclick={() => adjustZoom(-ZOOM_STEP)} disabled={zoom <= MIN_ZOOM} aria-label={t(locale, "zoomOut")}>−</button>
            <input id="viewer-zoom" name="zoom" aria-label={t(locale, "zoomLevel")} type="range" min={MIN_ZOOM} max={MAX_ZOOM} step="1" bind:value={zoom} />
            <button type="button" onclick={() => adjustZoom(ZOOM_STEP)} disabled={zoom >= MAX_ZOOM} aria-label={t(locale, "zoomIn")}>＋</button>
            <output for="viewer-zoom">{zoom}%</output>
          </div>
        {/snippet}
        <BatchOcr controls={batchZoom} api={customApi ? connection : undefined} {apiInvalid} includeAdjacent={!!fullscreenElement} {manifest} engineId={ocrEngine} options={activeOcrOptions()} currentCanvasId={page.canvasId} singleRunning={fullOcrRunning} {locale}
          onBusy={(value) => { batchRunning = value; }}
          onPageResult={(url, sourcePage, result, jobId, restored) => {
            if (url !== manifest.url) return;
            const target = manifest.pages.find(item => item.canvasId === sourcePage.canvasId);
            if (!target || target.imageServiceId !== sourcePage.imageServiceId ||
              (target.sourceImage || target.image) !== (sourcePage.sourceImage || sourcePage.image)) return;
            if (target.ocrBatchJobId === jobId) return;
            if (restored && importedBooks.get(url)?.get(target.canvasId)?.has(result.identity.engineLabel)) return;
            target.ocrBatchJobId = jobId;
            applyOcrResult({ manifest, targetManifestUrl: url, targetCanvasId: sourcePage.canvasId, result });
            storeResult(target, result.identity.engineLabel);
            if (target.canvasId === page.canvasId) {
              selectView(target.canvasId, "live");
              overlay = result.lines.length > 0;
            }
          }} />
      {/if}
      <div class="image-viewport" class:screen-filling={!!imageViewport && fullscreenElement === imageViewport} bind:this={imageViewport}>
        {#if page.image}
          <div class="image-fullscreen-controls fullscreen-controls">
            {#if fullscreenElement === imageViewport}{@render fullscreenPaging("viewer")}{@render fullscreenModels()}{/if}
            {#if fullscreenElement === imageViewport && (overlayCanvas?.lines.length || canvasTranscription?.lines.length)}
              <button type="button" class="fullscreen-overlay-toggle" aria-pressed={showTranscription}
                onclick={() => (showTranscription = !showTranscription)}>{transcriptionLabel}</button>
            {/if}

            {@render fullscreenButton(imageViewport, t(locale, "expandImage"))}
          </div>
        {/if}
      <div class="canvas-wrap" style:--image-ratio={page.width / page.height}>
        <div class:contrast={viewMode === "contrast"} class="manuscript" style:--image-scale={zoom / 100}>
          {#key page.image}
            {#if page.image}<img src={page.image} alt={t(locale, "imageAlt", { title: manifestTitle, label: pageLabel })} />
            {:else if licenseRestricted}<p class="ocr-empty license-restricted">{t(locale, "licenseRestricted")}</p>
            {:else}<p class="ocr-empty">{locale === "ja" ? "このコマの画像構成はOCRに未対応です。元の番号を保持しています。" : "This canvas is unsupported for OCR. Its original number is preserved."}</p>{/if}
          {/key}
          {#if overlayCanvas?.lines.length && page.image && showTranscription}
            <TranscriptionOverlay canvas={overlayCanvas} label={locale === "ja" ? "翻刻" : "Transcription"} />
          {/if}
          {#if overlay && !showImported && ocrRegions.length}
            <div class="ocr-boxes" aria-label={t(locale, "detectedRegions")}>
              {#each ocrRegions as region (region.index)}
                <button
                  type="button"
                  class:active={selectedLine === region.index}
                  class="ocr-box"
                  style={`left:${(region.x / page.width) * 100}%;top:${(region.y / page.height) * 100}%;width:${(region.width / page.width) * 100}%;height:${(region.height / page.height) * 100}%`}
                  onclick={() => selectOcrLine(region.index)}
                  aria-label={t(locale, "detectedRegion", { number: region.index + 1 })}
                ><span>{region.index + 1}</span></button>
              {/each}
            </div>
          {/if}
          <button
            type="button"
            class:enabled={metomMode}
            class="metom-crop-layer"
            aria-label={t(locale, "metomSelection")}
            tabindex={metomMode ? 0 : -1}
            onpointerdown={startCrop}
            onpointermove={updateCrop}
            onpointerup={finishCrop}
            onpointercancel={finishCrop}
          >
            {#if crop}
              <span
                class="metom-selection"
                style={`left:${crop.x}%;top:${crop.y}%;width:${crop.width}%;height:${crop.height}%`}
              ><b>Metom</b></span>
            {/if}
          </button>
        </div>
        <div class="canvas-meta">
          <span>{t(locale, "canvas", { number: pageIndex + 1 })}</span>
          <span>{page.width && page.height ? t(locale, "dimensions", { width: page.width, height: page.height }) : t(locale, "noDimensions")}</span>
          <span>{openingLabel()}</span>
        </div>
      </div>

      </div>

      {#if !licenseRestricted}
        <div class="page-controls">
          <button type="button" onclick={() => movePage(-1)} disabled={pageIndex === 0}>{t(locale, "previous")}</button>
          <span><strong>{pageIndex + 1}</strong> / {manifest.pages.length}</span>
          <button type="button" onclick={() => movePage(1)} disabled={pageIndex === manifest.pages.length - 1}>{t(locale, "next")}</button>
        </div>
      {/if}
    </section>

    <aside class="text-panel">
      <div class="panel-head">
        <div><span class="eyebrow">{t(locale, "recognitionResult")}</span><h1>{t(locale, "ocrHeading")}</h1></div>
        {#if !showImported && !importedLines.length}
        <div class="score-summary">
          <div class="confidence-ring"
            title={generationResult ? t(locale, 'generationScoreHelp') : t(locale, 'recognitionScore')}
            aria-label={generationResult ? `${t(locale, 'generationScore')}: ${generationScoreText(average)} / 100` : `${t(locale, 'recognitionScore')}: ${average ?? '—'}%`}
            style={`--score: ${(average ?? 0) * 3.6}deg`}>
            <strong>{generationResult ? generationScoreText(average) : average ?? '—'}</strong>
            <small>{generationResult ? t(locale, 'generationShort') : average === undefined ? t(locale, 'ocrConfidenceUnavailable') : '%'}</small>
          </div>
          <small>{t(locale, "detectionScore")} {detectionAverage}%</small>
        </div>
        {/if}
      </div>

      <label class="search-field" for="recognition-search"><span>⌕</span><input id="recognition-search" name="query" type="search" placeholder={panelTab === "variants" ? t(locale, "searchVariants") : t(locale, "searchRecognition")} bind:value={query} /><kbd>⌘ K</kbd></label>

      {#if cacheMessage === "cacheWriteError"}<p class="full-ocr-error panel-ocr-error" role="alert">{t(locale, cacheMessage)}</p>{/if}
      {#if fullOcrError}<div class="full-ocr-error panel-ocr-error" role="alert">{localizeError(fullOcrError, locale, "errorOcrGeneric")}</div>{/if}

      <div class="panel-tabs three" role="tablist">
        <button type="button" class:active={panelTab === "text"} onclick={() => { panelTab = "text"; metomMode = false; }} role="tab" aria-selected={panelTab === "text"}>{t(locale, "transcription")}</button>
        <button type="button" class:active={panelTab === "variants"} onclick={() => { panelTab = "variants"; metomMode = false; }} role="tab" aria-selected={panelTab === "variants"}>{t(locale, "variants")} <span>{itaijiSource.pairCount}</span></button>
        {#if !licenseRestricted}<button type="button" class:active={panelTab === "metom"} onclick={openMetomPanel} role="tab" aria-selected={panelTab === "metom"}>{t(locale, "singleCharacterOcr")}</button>{/if}
      </div>

      {#if panelTab === "text"}
        {#if query.trim()}
          <section class="transcription-search-results" aria-label={locale === "ja" ? "全コマの検索結果" : "Search results across all canvases"}>
            <p role="status">{locale === "ja" ? `全コマ・全モデルから ${searchResults.length}件` : `${searchResults.length} results across all canvases and models`}</p>
            <div class="search-result-list">
              {#each searchResults as hit (JSON.stringify([hit.canvasId, hit.view, hit.lineIndex]))}
                <button type="button" disabled={fullOcrRunning} onclick={() => void openSearchResult(hit)}>
                  <small>{locale === "ja" ? `コマ ${hit.pageIndex + 1}` : `Canvas ${hit.pageIndex + 1}`} · {hit.model || (locale === "ja" ? "モデル不明" : "Unknown model")}</small>
                  <span>{hit.text}</span>
                </button>
              {/each}
            </div>
          </section>
        {/if}
        <div class="transcription" aria-label={t(locale, "transcriptionResult")}>
          <div class="text-viewport" class:screen-filling={!!textViewport && fullscreenElement === textViewport} bind:this={textViewport}>
          {#if textViewport && fullscreenElement === textViewport}
            <div class="fullscreen-controls">
              {@render fullscreenPaging("ocr")}
              {@render fullscreenModels()}
              {@render fullscreenButton(textViewport, t(locale, "expandOcrText"))}
            </div>
          {/if}
          <div class="reading-order"><span>{t(locale, "readingOrder")}</span><span>{importedLines.length ? t(locale, "importedTranscription") : ocrRegions.length ? t(locale, "canvasCoordinates") : t(locale, "noCoordinateData")}</span></div>
          {@render ocrFontSizeControl("ocr-font-size")}
          {#if displayedLineCount && fullscreenElement !== textViewport}
            <div class="text-fullscreen-control">
              {@render fullscreenButton(textViewport, t(locale, "expandOcrText"))}
            </div>
          {/if}
          {#key page.canvasId}
          <div class="vertical-text" style={ocrTextStyle}>
            {@render ocrResultList()}
          </div>
          {/key}
          </div>
          <p class="demo-note">{customApi || page.result.some(line => line.apiModel) ? apiDescription : page.ocrEngine ? t(locale, generationResult ? "ocrGenerationConfidenceNote" : "ocrConfidenceNote", { engine: page.ocrEngine, provider: page.ocrProvider ?? "" }) : t(locale, "ocrDeviceDescription")}</p>
          {#if page.result.length && viewerDebug.enabled}
            <div class="benchmark-export" aria-label={t(locale, "benchmarkExport")}>
              <span>{t(locale, "benchmarkExport")}</span>
              <button type="button" onclick={() => exportBenchmark("json")}>{t(locale, "exportJson")}</button>
              <button type="button" onclick={() => exportBenchmark("csv")}>{t(locale, "exportCsv")}</button>
              <button type="button" onclick={() => exportBenchmark("baseline")}>{t(locale, "exportBaseline")}</button>
            </div>
            <label class="benchmark-ground-truth" for="benchmark-ground-truth">{t(locale, "benchmarkGroundTruth")}
              <textarea id="benchmark-ground-truth" bind:value={benchmarkGroundTruthText} rows="3" spellcheck="false" placeholder="Paste ground-truth JSON"></textarea>
              <button type="button" onclick={evaluateBenchmark}>{t(locale, "benchmarkEvaluate")}</button>
            </label>
            {#if benchmarkGroundTruthError}<div class="benchmark-error" role="alert">{benchmarkGroundTruthError}</div>{/if}
            {#if benchmarkMetrics}
              <div class="benchmark-metrics" aria-label={t(locale, "benchmarkMetrics")}>
                <span>{t(locale, "benchmarkMetrics")}</span>
                <b>{t(locale, "benchmarkCer")} {metricPercent(benchmarkMetrics.raw.cer)}</b>
                <b>{locale === "ja" ? "ページ全文CER" : "Full-page CER"} {metricPercent(benchmarkMetrics.pageCer)}</b>
                <b>{locale === "ja" ? "文字挿入率" : "Insertion rate"} {metricPercent(benchmarkMetrics.insertionRate)}</b>
                <b>{locale === "ja" ? "文字脱落率" : "Deletion rate"} {metricPercent(benchmarkMetrics.deletionRate)}</b>
                {#if benchmarkMetrics.normalized}<b>{t(locale, "benchmarkNormalizedCer")} {metricPercent(benchmarkMetrics.normalized.cer)}</b>{/if}
                <b>{t(locale, "benchmarkExact")} {metricPercent(benchmarkMetrics.raw.exactLineRate)}</b>
                <b>{t(locale, "benchmarkRecall")} {metricPercent(benchmarkMetrics.detection.recall)}</b>
                <b>{t(locale, "benchmarkF1")} {metricPercent(benchmarkMetrics.detection.f1)}</b>
              </div>
            {/if}
          {/if}
        </div>
      {:else if panelTab === "variants"}
        <section class="variant-list" aria-label={t(locale, "variantPanel")}>
          <header class="variant-summary">
            <div><span>{variantScopeLabel}</span><strong>{variantMatches.length}<small> / {countLabel(locale, itaijiSource.groupCount, "group")}</small></strong></div>
            {#if selectedOcrText && !query.trim()}
              <button type="button" onclick={() => { variantBrowseAll = !variantBrowseAll; variantVisibleLimit = 120; }}>
                {variantBrowseAll ? t(locale, "selectedLineOnly") : t(locale, "allList")}
              </button>
            {/if}
          </header>
          <div class="variant-source">
            <span>{t(locale, "variantSource", { count: itaijiSource.pairCount })}</span>
            <span><a href={itaijiSource.repository} target="_blank" rel="noreferrer">{t(locale, "github")}</a><a href="/licenses/kokusho-itaiji-search.txt" target="_blank">{t(locale, "mit")}</a></span>
          </div>
          {#if visibleVariantMatches.length}
            <div class="variant-entries">
              {#each visibleVariantMatches as entry (entry.normalized)}
                <article class="variant-entry">
                  <div class="variant-glyphs">
                    {#each entry.variants as variant (variant)}<span>{variant}</span>{/each}
                  </div>
                  <b aria-hidden="true">→</b>
                  <strong>{entry.normalized}</strong>
                </article>
              {/each}
            </div>
            {#if visibleVariantMatches.length < variantMatches.length}
              <button type="button" class="variant-more" onclick={() => (variantVisibleLimit += 120)}>
                {t(locale, "showMore", { count: variantMatches.length - visibleVariantMatches.length })}
              </button>
            {/if}
          {:else}
            <div class="variant-empty"><strong>{t(locale, "noVariants")}</strong><span>{t(locale, "noVariantsDetail")}</span></div>
          {/if}
        </section>
      {:else}
        <div class="metom-panel">
          <div class="service-heading">
            <div><span>CODH / SAKANA AI</span><strong>{t(locale, "metomService")}</strong></div>
            <span class="live-badge">{t(locale, "publicApi")}</span>
          </div>
          <p>{t(locale, "metomInstructions")}</p>
          <p class="metom-attribution">{t(locale, "metomAttribution")} <a href="https://codh.rois.ac.jp/char-shape/app/metom/" target="_blank" rel="noreferrer">{t(locale, "metomLink")}</a></p>
          {#if crop}
            <div class="crop-preview"><img src={metomCropUrl} alt={t(locale, "metomCropAlt")} /><code>{Math.round(crop.width)}% × {Math.round(crop.height)}%</code></div>
          {:else}
            <button type="button" class="select-character" onclick={() => (metomMode = true)}>{t(locale, "selectCharacterFromImage")}</button>
          {/if}
          <button type="button" class="run-metom" onclick={() => void runMetom()} disabled={!crop || metomLoading}>
            {metomLoading ? t(locale, "metomRecognizing") : t(locale, "recognizeCharacter")}
          </button>
          {#if metomError}<div class="metom-error" role="alert">{localizeError(metomError, locale, "errorMetomGeneric")}</div>{/if}
          {#if metomPredictions.length}
            <ol class="metom-results">
              {#each metomPredictions as prediction, index (`${prediction.character}-${index}`)}
                <li><span>{index + 1}</span><strong>{prediction.character}</strong><meter min="0" max="1" value={prediction.probability}>{prediction.probability}</meter><small>{(prediction.probability * 100).toFixed(2)}%</small></li>
              {/each}
            </ol>
          {/if}
          <small class="api-note">{t(locale, "metomApiNote")}</small>
        </div>
      {/if}

      <div class="kuro-net-card">
        <div><span>{t(locale, "fullPageOcr")}</span><strong>KuroNet / RURI</strong><small>{t(locale, "loginReservation")}</small></div>
        <a href={kuroNetUrl} target="_blank" rel="noreferrer">{t(locale, "openCurrentManifest")}</a>
      </div>

      <div class="analysis-card">
        <div class="analysis-title"><span>{t(locale, "recognitionConditions")}</span><strong>{countLabel(locale, displayedLineCount, "line")}</strong></div>
        <dl>
          <div><dt>{t(locale, "ocrModel")}</dt><dd>{(showImported ? canvasTranscription?.ocrModel ?? (locale === "ja" ? "モデル不明" : "Unknown model") : page.ocrEngine) ?? (customApi ? connection.model || apiLabel : t(locale, ocrEngine === 'honkoku-v19' ? 'ocrEngineHonkoku' : 'ocrEngineNdl'))}</dd></div>
          <div><dt>{t(locale, "iiifInput")}</dt><dd>Canvas / Image Service</dd></div>
          <div><dt>{t(locale, "ocrOutput")}</dt><dd>{t(locale, "coordinateText")}</dd></div>
        </dl>
        <div class="ocr-model-summary">
          <p class="ocr-model-detail">{customApi ? apiDescription : t(locale, ocrEngine === 'honkoku-v19' ? 'ocrEngineHonkokuDetail' : 'ocrEngineNdlDetail')}</p>
          {#if !customApi && ocrEngine === 'honkoku-v19' && modelDownloadBytes}
            <p class="ocr-model-download">{locale === 'ja' ? 'モデル一覧の合計（全実行方式）' : 'Manifest total (all providers)'}: {Math.ceil(modelDownloadBytes / 1048576)} MiB</p>
          {/if}
        </div>
      </div>

      <aside class="ndl-usage-notice" aria-label={t(locale, "ndlUsage")}>
        <strong>{t(locale, "softwareUsed")}</strong>
        <p>
          {t(locale, "ndlNoticeStart")}
          <a href="https://github.com/ndl-lab/ndlkotenocr-lite" target="_blank" rel="noreferrer">NDL古典籍OCR-Liteアプリケーション</a>
          {t(locale, "ndlNoticeMiddle")}
          <a href="https://github.com/ndl-lab/ndlkotenocr-lite/blob/master/LICENCE" target="_blank" rel="noreferrer">{t(locale, "terms")}</a>
          <br />{t(locale, "variantSoftware")} · <a href={itaijiSource.repository} target="_blank" rel="noreferrer">{t(locale, "github")}</a>
        </p>
        <p class="ocr-model-license"><a href="https://huggingface.co/yuta1984/honkoku-ocr" target="_blank" rel="noreferrer">みんなで翻刻OCR v19</a> · <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">CC BY-SA 4.0</a></p>
      </aside>

      <footer class="source-note">
        <div><span class="seal">IIIF</span><p>{t(locale, "imageProvider", { attribution: manifestAttribution })}<br />{manifest.license.includes("publicdomain") ? t(locale, "publicDomain") : t(locale, "manifestTerms")}</p></div>
        <a href={manifest.url} target="_blank" rel="noreferrer">{t(locale, "manifestLink")}</a>
      </footer>
      <aside class="ndl-usage-notice" aria-label="Copyright" lang="ja">
        <strong>COPYRIGHT</strong>
        <p class="copyright-notice">{copyrightNotice.trim()}</p>
      </aside>
    </aside>
  </section>

  {#if serviceNoticeVisible}
    <div class="service-notice-backdrop">
      <div class="service-notice-dialog" role="dialog" aria-modal="true" aria-labelledby="service-notice-title">
        <header class="service-notice-head">
          <span class="eyebrow">BOKKEI / KOTEN OCR SERVICE</span>
          <h2 id="service-notice-title">{t(locale, "serviceNoticeTitle")}</h2>
        </header>
        <div class="service-notice-body">
          <p lang="ja">{t(locale, "serviceNoticeBodyJa")}</p>
          <p lang="en">{t(locale, "serviceNoticeBodyEn")}</p>
          {#if serviceNoticeStorageFailed}<p class="service-notice-warning">{t(locale, "serviceNoticeStorageWarning")}</p>{/if}
        </div>
        <footer class="service-notice-foot">
          <button type="button" class="service-notice-agree" bind:this={serviceNoticeAgreeButton} onclick={acceptServiceNotice}>{t(locale, "serviceNoticeAgree")}</button>
        </footer>
      </div>
    </div>
  {/if}

  {#if settingsOpen}
    <CustomApiSettings profile={editingProfile} initialKey={editingProfile ? sessionKeys.get(profileId(editingProfile)) ?? "" : ""} {locale}
      onSave={saveApi} onUnlock={(profile, key) => { selectApi(profile, key); settingsOpen = false; }} onClose={() => settingsOpen = false} />
  {/if}
  {#if editorOpen && !licenseRestricted}
    {#key page.canvasId}
      <OcrEditor {page} {locale} engineId={ocrEngine} options={activeOcrOptions()} api={customApi ? connection : undefined}
        modelValue={activeProfile ? profileId(activeProfile) : ocrEngine}
        modelChoices={[
          ...OCR_ENGINES.map(engine => ({ value: engine.id, label: t(locale, engine.labelKey), disabled: engine.id === 'honkoku-v19' && !honkokuAvailable })),
          ...apiProfiles.map(profile => ({ value: profileId(profile), label: profile.name + (apiProfiles.some(other => other !== profile && other.name === profile.name) ? ` · ${profile.model} (${new URL(profile.endpoint).host})` : "") })),
        ]}
        onModelChange={(event, recognized) => {
          if (recognized) editorModel = recognitionModel;
          changeOcrEngine(event);
        }}
        initialLines={editorLines} ocrDisabled={apiInvalid || page.ocrAvailability === "unsupported"} onClose={() => (editorOpen = false)}
        onRunPage={async () => {
          await runFullPageOcr();
          if (fullOcrError) throw fullOcrError;
          editorModel = recognitionModel;
          return $state.snapshot(editorLines);
        }} onCancelPage={cancelFullOcr} onSave={applyTranscriptionEdits} />
    {/key}
  {/if}
  {#if pickerOpen}
    <div class="manifest-backdrop" role="presentation" onmousedown={(event) => { if (event.currentTarget === event.target) pickerOpen = false; }}>
      <div class="manifest-dialog" role="dialog" aria-modal="true" aria-labelledby="manifest-title">
        <header class="manifest-dialog-head">
          <div><span class="eyebrow">{t(locale, "presentationApi")}</span><h2 id="manifest-title">{t(locale, "chooseManifestHeading")}</h2></div>
          <button type="button" onclick={() => (pickerOpen = false)} aria-label={t(locale, "close")}>×</button>
        </header>

        <div class="manifest-dialog-body">
          <section class="preset-section">
            <h3>{t(locale, "chooseFromKokusho")}</h3>
            <div class="preset-list">
              {#each manifestPresets as preset, index (preset.url)}
                <button type="button" class:active={manifest.url === preset.url} class="preset" onclick={() => void loadManifest(preset.url)} disabled={Boolean(loadingUrl)}>
                  <span class="preset-index">{String(index + 1).padStart(2, "0")}</span>
                  <span class="preset-copy"><strong>{preset.title}</strong><small>{presetDetail(index)}</small></span>
                  <span class="preset-tag">{loadingUrl === preset.url ? t(locale, "loadingManifest") : presetTag(index)}</span>
                </button>
              {/each}
            </div>
          </section>

          <form class="manifest-form" onsubmit={(event) => { event.preventDefault(); void loadManifest(manifestUrl); }}>
            <h3>{t(locale, "specifyUrl")}</h3>
            <label for="manifest-url">{t(locale, "manifestUrl")}</label>
            <textarea id="manifest-url" bind:value={manifestUrl} rows="4" spellcheck="false"></textarea>
            <p>{t(locale, "manifestApiDescription")}</p>
            {#if loadError}<div class="manifest-error" role="alert">{localizeError(loadError, locale, "errorManifestGeneric")}</div>{/if}
            <button class="load-button" type="submit" disabled={Boolean(loadingUrl)}>{loadingUrl ? t(locale, "loadingManifest") : t(locale, "openManifest")}</button>
            <label for="transcription-files">{t(locale, "transcriptionFiles")}</label>
            <p id="transcription-drop-hint">{t(locale, "transcriptionDropHint")}</p>
            <input aria-describedby="transcription-drop-hint" id="transcription-files" type="file" multiple accept=".json,.textClipping,application/json"
              onchange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = "";
                if (files.length) void loadManifest(files, true, true);
              }} />
            <p class="format-link"><a href={`${import.meta.env.BASE_URL}transcription-format.html`} target="_blank" rel="noopener">{t(locale, "transcriptionFormatLink")}</a></p>
            <fieldset class="transcription-storage">
              <legend>{t(locale, "transcriptionStorage")}</legend>
              <p>{t(locale, "importedPageCount", { count: savedPageCount })}</p>
              {#if confirmingClear}
                <p>{t(locale, "confirmClearImports")}</p>
                <button type="button" onclick={clearImports}>{t(locale, "confirmDeletion")}</button>
                <button type="button" onclick={() => (confirmingClear = false)}>{t(locale, "cancelDeletion")}</button>
              {:else}
                <button type="button" disabled={Boolean(loadingUrl) || (!savedPageCount && !cacheMessage?.endsWith("Error"))}
                  onclick={() => (confirmingClear = true)}>{t(locale, "clearImports")}</button>
              {/if}
              {#if cacheMessage}<p role="status">{t(locale, cacheMessage)}</p>{/if}
            </fieldset>
          </form>
        </div>

        <footer class="manifest-dialog-foot"><span>{t(locale, "currentMaterial")}</span><strong>{manifestTitle}</strong><small>{countLabel(locale, manifest.pages.length, "canvas")}</small></footer>
      </div>
    </div>
  {/if}
</main>
