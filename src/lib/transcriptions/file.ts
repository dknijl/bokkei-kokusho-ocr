// Finder text clippings store several clipboard representations in a binary plist.
// Follow only the two dictionary keys for plain text and ignore rich representations.
function clippingText(bytes: Uint8Array): string {
  const trailer = bytes.length - 32;
  const invalid = () => new Error("Invalid text clipping");
  function uint(at: number, size: number, end: number) {
    if (size < 1 || size > 8 || at < 0 || at + size > end) throw invalid();
    let value = 0;
    for (let i = 0; i < size; i++) value = value * 256 + bytes[at + i];
    if (!Number.isSafeInteger(value)) throw invalid();
    return value;
  }
  const offsetSize = bytes[trailer + 6], refSize = bytes[trailer + 7];
  const count = uint(trailer + 8, 8, bytes.length);
  const root = uint(trailer + 16, 8, bytes.length);
  const table = uint(trailer + 24, 8, bytes.length);
  if (table < 8 || table > trailer || offsetSize < 1 || offsetSize > 8 || refSize < 1 || refSize > 8 || count > (trailer - table) / offsetSize) throw invalid();

  function object(ref: number) {
    if (ref >= count) throw invalid();
    let at = uint(table + ref * offsetSize, offsetSize, trailer);
    if (at < 8 || at >= table) throw invalid();
    const marker = bytes[at++];
    let length = marker & 15;
    if (length === 15) {
      const integer = bytes[at++];
      if ((integer >> 4) !== 1) throw invalid();
      const size = 2 ** (integer & 15);
      length = uint(at, size, table);
      at += size;
    }
    return { type: marker >> 4, at, length };
  }
  function readText(ref: number, dataEncoding = "utf-8") {
    const { type, at, length } = object(ref);
    if (![4, 5, 6].includes(type)) throw invalid();
    const end = at + length * (type === 6 ? 2 : 1);
    if (end > table) throw invalid();
    return new TextDecoder(type === 6 ? "utf-16be" : type === 4 ? dataEncoding : "utf-8", { fatal: true }).decode(bytes.subarray(at, end));
  }
  function lookup(ref: number, key: string) {
    const { type, at, length } = object(ref);
    if (type !== 13 || length > (table - at) / (2 * refSize)) throw invalid();
    for (let i = 0; i < length; i++) {
      if (readText(uint(at + i * refSize, refSize, table)) === key) {
        return uint(at + (length + i) * refSize, refSize, table);
      }
    }
  }
  const formats = lookup(root, "UTI-Data");
  if (formats !== undefined) {
    const utf8 = lookup(formats, "public.utf8-plain-text");
    if (utf8 !== undefined) return readText(utf8);
    const utf16 = lookup(formats, "public.utf16-plain-text");
    if (utf16 !== undefined) return readText(utf16, "utf-16le");
  }
  throw invalid();
}

export async function readTranscriptionJson(file: Blob): Promise<unknown> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const decoder = new TextDecoder();
  const text = decoder.decode(bytes.subarray(0, 8)) === "bplist00" ? clippingText(bytes) : decoder.decode(bytes);
  return JSON.parse(text);
}
