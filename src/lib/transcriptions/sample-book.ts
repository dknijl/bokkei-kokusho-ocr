import { parseTranscription } from "./import.ts";

const sources = import.meta.glob("../../../tests/sample_honkoku/300025330/l0_texts/json/*.json", {
  eager: true,
  import: "default",
});

export const sampleBook = new Map(Object.values(sources).map(source => {
  const { canvasId, page } = parseTranscription(source);
  return [canvasId, page] as const;
}));
