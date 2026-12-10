type Region = { x: number; y: number; width: number; height: number; body: string };

// Keep small annotations beside the right edge of a vertical text line.
// The archive supplies rectangles, but no links to individual base characters.
export function transcriptionColumns(lines: Region[]) {
  const columns = lines.map((line, index) => ({
    line, index, notes: [] as { line: Region; offset: number }[],
  }));
  const attached = new Set<number>();
  // Resolve wider regions first so a side note never becomes a parent.
  for (const column of [...columns].sort((a, b) => b.line.width - a.line.width)) {
    const note = column.line;
    const center = note.x + note.width / 2;
    const candidates = columns.filter(({ line, index }) =>
      !attached.has(index) && line.height > line.width * 3 &&
      note.width <= line.width / 2 && note.height <= line.height / 3 &&
      note.y >= line.y && note.y + note.height <= line.y + line.height &&
      Math.abs(center - (line.x + line.width)) <= note.width / 2);
    if (candidates.length !== 1) continue;
    const parent = candidates[0];
    parent.notes.push({ line: note, offset: (note.y - parent.line.y) / parent.line.height });
    attached.add(column.index);
  }
  return columns.filter(column => !attached.has(column.index));
}
