export type SearchSource = {
  pageIndex: number; canvasId: string; label: string; model: string;
  view: string; texts: string[];
};
export function searchTranscriptions(sources: SearchSource[], query: string) {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [];
  return sources.flatMap(({ texts, ...source }) => texts.flatMap((text, lineIndex) =>
    text.toLocaleLowerCase().includes(needle) ? [{ ...source, text, lineIndex }] : []));
}
