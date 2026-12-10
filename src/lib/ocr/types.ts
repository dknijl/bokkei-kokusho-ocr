export type OcrEngineId = 'ndl-parseq' | 'honkoku-v19';
export type OcrConfidenceKind = 'parseq-token' | 'autoregressive-token' | 'unavailable';
export type OcrStopReason = 'eos' | 'max-length' | 'degenerate-repeat' | 'invalid-token' | 'incomplete';

export type OcrRegion = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type RecognitionPreprocessing =
  | "original"
  | "padded"
  | "high-resolution-original"
  | "high-resolution-padded"
  | "grayscale-contrast"
  | "background-normalized"
  | "ink-channel"
  | "adaptive-binary"
  | "sauvola";

export type RecognitionOrientation = "auto" | "normal" | "rotate-90";

export type OcrAlternative = {
  text: string;
  recognitionScore: number;
  minimumTokenScore: number;
  meanTokenMargin: number;
  eosScore?: number;
  endedWithEos: boolean;
  source: "page" | "iiif-crop" | "segmented";
  preprocessing: RecognitionPreprocessing;
  orientation?: RecognitionOrientation;
  deskewAngle?: number;
  input?: {
    imageUrl: string;
    sourceRegion: OcrRegion;
    width: number;
    height: number;
    parameters?: Record<string, number | string>;
  };
};

export type OcrSelectionReason = "consensus" | "score" | "original-tie" | "evaluation-only";

export type OcrGenerationDiagnostics = {
  generatedTokens?: number;
  stopReason?: OcrStopReason;
  meanLogProbability?: number;
  minimumTokenProbability?: number;
};

export type OcrLine = OcrGenerationDiagnostics & {
  apiModel?: string;
  text: string;
  rawKoji?: string;
  outputFormat?: 'plain' | 'koji';
  recognizerId?: OcrEngineId;
  recognizerRevision?: string;
  confidenceKind?: OcrConfidenceKind;
  confidenceCalibrated?: boolean;
  generatedTokens?: number;
  stopReason?: OcrStopReason;
  meanLogProbability?: number;
  minimumTokenProbability?: number;
  region?: OcrRegion;
  id?: string;
  detectionIndex?: number;
  readingOrder?: number;
  detectionScore: number;
  recognitionScore?: number;
  minimumTokenScore?: number;
  meanTokenMargin?: number;
  eosScore?: number;
  endedWithEos?: boolean;
  source?: "page" | "iiif-crop" | "segmented";
  preprocessing?: RecognitionPreprocessing;
  orientation?: RecognitionOrientation;
  deskewAngle?: number;
  paperScore?: number;
  alternatives?: OcrAlternative[];
  uncertain?: boolean;
  selectionReason?: OcrSelectionReason;
  input?: OcrAlternative["input"];
};

export type CropPadding = {
  longitudinalRatio: number;
  transverseRatio: number;
};

export type OcrRunStats = {
  detectionCount: number;
  modelInferenceCount: number;
  adaptiveTiles: number;
  initialRecognitions: number;
  extraRecognitions: number;
  extraRecognitionAttempts: number;
  highResolutionRetries: number;
  additionalCropRequests: number;
  additionalCropFailures: number;
  maxCanvasPixels: number;
  durationMs: number;
  imageRequests?: number;
  sourceTiles?: number;
  warnings?: string[];
  maxLiveCanvases?: number;
  liveCanvasesAfterPage?: number;
};
