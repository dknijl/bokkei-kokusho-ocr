<script lang="ts">
  import { onMount, onDestroy, untrack } from "svelte";
  import type { ViewerPage, OcrLine, OcrRegion } from "./lib/iiif";
  import { localizeError, type Locale } from "./lib/i18n";
  import { executeOcrPage } from "./lib/page-ocr";
  import { pinPageOcrRequest } from "./lib/ocr/engine/pin-request";
  import { transcribeRegion, type ApiConnection } from "./lib/ocr/custom-api";
  import { intersectionOverUnion } from "./lib/ocr/nms";
  import { xyCutOrder } from "./lib/ocr/reading-order";
  import { mapRegion, orderedEdits } from "./lib/ocr/transcription-output";
  import { DEFAULT_NDL_OCR_OPTIONS } from "./lib/ocr/profiles";

  let { page, locale, api, engineId, options, initialLines, modelValue, modelChoices, onModelChange, ocrDisabled = false, onRunPage, onCancelPage, onSave, onClose }: {
    page: ViewerPage; locale: Locale;
    engineId: import("./lib/ocr/types").OcrEngineId;
    options: import("./lib/ocr/profiles").NdlOcrOptions;
    api?: ApiConnection; initialLines?: OcrLine[]; ocrDisabled?: boolean;
    modelValue: string; modelChoices: { value: string; label: string; disabled?: boolean }[];
    onModelChange: (event: Event, recognized: boolean) => void;
    onRunPage: () => Promise<OcrLine[]>; onCancelPage: () => void;
    onSave: (lines: OcrLine[], recognized: boolean) => void; onClose: () => void;
  } = $props();
  const tr = (ja: string, en: string) => locale === "ja" ? ja : en;
  let rows = $state(untrack(() => (initialLines ?? page.result).map((line, i) => ({ checked: false, text: line.text, order: i + 1, line: $state.snapshot(line) }))));
  let recognized = $state(false);
  let orderError = $state("");

  function removeLine(index: number) {
    const compact = orderedEdits(rows).kind === "ready";
    const [removed] = rows.splice(index, 1);
    if (compact) {
      for (const row of rows) if (row.order > removed.order) row.order--;
    }
    orderError = "";
  }

  let draggingRow = $state<(typeof rows)[number] | null>(null);
  let dragPreview = $state<{ left: number; top: number; width: number; height: number } | null>(null);

  function moveRow(row: (typeof rows)[number], destination: number) {
    const source = rows.indexOf(row);
    if (source < 0 || destination < 0 || destination >= rows.length || source === destination) return;
    rows.splice(source, 1);
    rows.splice(destination, 0, row);
    rows.forEach((item, index) => { item.order = index + 1; });
    orderError = "";
  }

  function reorderHandle(button: HTMLButtonElement, row: (typeof rows)[number]) {
    let pointer: number | null = null;
    let offset = { x: 0, y: 0 };
    let originalRows: { row: (typeof rows)[number]; order: number }[] = [];
    const list = button.closest(".order-list") as HTMLElement;
    function begin(event: PointerEvent) {
      if (running || event.button !== 0) return;
      event.preventDefault();
      button.focus();
      const element = button.closest(".line-edit") as HTMLElement;
      const bounds = element.getBoundingClientRect();
      offset = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
      originalRows = rows.map(item => ({ row: item, order: item.order }));
      dragPreview = { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height };
      pointer = event.pointerId;
      list.setPointerCapture(pointer);
      draggingRow = row;
    }
    function move(event: PointerEvent) {
      if (event.pointerId !== pointer) return;
      if (dragPreview) {
        dragPreview.left = event.clientX - offset.x;
        dragPreview.top = event.clientY - offset.y;
      }
      const bounds = list.getBoundingClientRect();
      if (event.clientY < bounds.top + 32) list.scrollTop -= 20;
      if (event.clientY > bounds.bottom - 32) list.scrollTop += 20;
      const elements = [...list.querySelectorAll<HTMLElement>(".line-edit")];
      const source = rows.indexOf(row);
      const target = elements.findIndex(element => {
        const box = element.getBoundingClientRect();
        return event.clientY >= box.top && event.clientY <= box.bottom;
      });
      if (target < 0 || target === source) return;
      const box = elements[target].getBoundingClientRect();
      const midpoint = box.top + box.height / 2;
      if ((target > source && event.clientY >= midpoint) || (target < source && event.clientY <= midpoint)) {
        moveRow(row, target);
      }
    }
    function end() {
      if (pointer === null) return;
      const captured = pointer;
      pointer = null;
      dragPreview = null;
      draggingRow = null;
      if (list.hasPointerCapture(captured)) list.releasePointerCapture(captured);
    }
    function cancel() {
      if (pointer === null) return;
      rows = originalRows.map(item => {
        item.row.order = item.order;
        return item.row;
      });
      end();
    }
    function escape(event: KeyboardEvent) {
      if (pointer !== null && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cancel();
      }
    }
    function keydown(event: KeyboardEvent) {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      event.preventDefault();
      moveRow(row, rows.indexOf(row) + (event.key === "ArrowUp" ? -1 : 1));
    }
    button.addEventListener("pointerdown", begin);
    list.addEventListener("pointermove", move);
    list.addEventListener("pointerup", end);
    list.addEventListener("pointercancel", cancel);
    list.addEventListener("lostpointercapture", cancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", escape, true);
    button.addEventListener("keydown", keydown);
    return { destroy() {
      end();
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", escape, true);
      button.removeEventListener("pointerdown", begin);
      list.removeEventListener("pointermove", move);
      list.removeEventListener("pointerup", end);
      list.removeEventListener("pointercancel", cancel);
      list.removeEventListener("lostpointercapture", cancel);
      button.removeEventListener("keydown", keydown);
    } };
  }

  function applyChanges() {
    const result = orderedEdits(rows.map(row => ({
      order: row.order,
      line: row.text === row.line.text ? row.line : {
        id: row.line.id, region: row.line.region, detectionIndex: row.line.detectionIndex,
        detectionScore: row.line.detectionScore, apiModel: row.line.apiModel, text: row.text,
      },
    })));
    if (result.kind === "duplicates") {
      const numbers = result.numbers.join(", ");
      orderError = tr(`読み順の ${numbers} が重複しています。各行に異なる番号を入力してください。`, `Duplicate reading positions: ${numbers}. Give each line a different number.`);
      return;
    }
    if (result.kind === "invalid") {
      orderError = tr("各行の読み順に1以上の整数を入力してください。", "Enter a positive whole number for every line.");
      return;
    }
    if (result.kind === "gaps" && !window.confirm(tr(
      "読み順に欠番があります。指定した順番を保ったまま、1からの連番に詰めて反映しますか？",
      "Some reading positions are missing. Keep the specified order and renumber the lines consecutively from 1?",
    ))) return;
    onSave($state.snapshot(result.lines), recognized);
    dialog.close();
  }
  let dialog: HTMLDialogElement;
  let selection = $state<OcrRegion | null>(null);
  let pending = $state<{ id: number; region: OcrRegion }[]>([]);
  let zoom = $state(100);
  let pan = $state(false);
  let nextRegionId = 1;
  let anchor: { x: number; y: number; pointer: number } | null = null;
  let running = $state(false);
  let detecting = $state(false);
  let message = $state("");
  let progress = $state(0);
  let controller: AbortController | undefined;
  onMount(() => dialog.showModal());
  onDestroy(() => { controller?.abort(); onCancelPage(); });

  function dragScroll(viewport: HTMLElement) {
    let grip: { pointer: number; x: number; y: number; left: number; top: number } | null = null;
    function begin(event: PointerEvent) {
      if (!pan || event.pointerType !== "mouse" || event.button !== 0) return;
      event.preventDefault();
      viewport.setPointerCapture(event.pointerId);
      grip = { pointer: event.pointerId, x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop };
      viewport.classList.add("dragging");
    }
    function move(event: PointerEvent) {
      if (grip?.pointer !== event.pointerId) return;
      viewport.scrollLeft = grip.left + grip.x - event.clientX;
      viewport.scrollTop = grip.top + grip.y - event.clientY;
    }
    function end(event: PointerEvent) {
      if (grip?.pointer !== event.pointerId) return;
      grip = null;
      viewport.classList.remove("dragging");
    }
    const controller = new AbortController();
    const options = { signal: controller.signal };
    viewport.addEventListener("pointerdown", begin, options);
    viewport.addEventListener("pointermove", move, options);
    viewport.addEventListener("lostpointercapture", end, options);
    return { destroy: () => controller.abort() };
  }

  function point(event: PointerEvent) {
    const rect = (event.currentTarget as Element).getBoundingClientRect();
    return {
      x: Math.round(Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * page.width),
      y: Math.round(Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) * page.height),
    };
  }
  function start(event: PointerEvent) {
    if (running || event.button !== 0 || !event.isPrimary) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    anchor = { ...point(event), pointer: event.pointerId };
    selection = null;
    message = "";
  }
  function drag(event: PointerEvent) {
    if (!anchor || anchor.pointer !== event.pointerId) return;
    const { x, y } = point(event);
    selection = { x: Math.min(anchor.x, x), y: Math.min(anchor.y, y), width: Math.abs(anchor.x - x), height: Math.abs(anchor.y - y) };
  }
  function finish(event: PointerEvent) {
    if (anchor?.pointer !== event.pointerId) return;
    drag(event);
    if (selection?.width && selection.height) {
      pending.push({ id: nextRegionId++, region: selection });
    }
    anchor = null;
    selection = null;
  }

  function removeRegion(id: number) {
    pending = pending.filter(item => item.id !== id);
    message = "";
  }

  function boxStyle(box: OcrRegion) {
    return `left:${100 * box.x / page.width}%;top:${100 * box.y / page.height}%;width:${100 * box.width / page.width}%;height:${100 * box.height / page.height}%`;
  }
  async function detectRegions() {
    if (running) return;
    const abort = new AbortController();
    controller = abort;
    running = true;
    detecting = true;
    progress = 0;
    message = "";
    try {
      const { detectPageLines } = await import("./lib/ndl-ocr");
      const source = $state.snapshot(page);
      const options = source.ocrOptions ?? DEFAULT_NDL_OCR_OPTIONS;
      const result = await detectPageLines(source, options, p => progress = p.percent, abort.signal);
      if (abort.signal.aborted) return;
      const size = { width: result.imageWidth, height: result.imageHeight };
      const boxes = result.detections.map(box => mapRegion(box, size, source));
      const existing = [...rows.flatMap(row => row.line.region ? [row.line.region] : []), ...pending.map(item => item.region)];
      let added = 0;
      for (const index of xyCutOrder(boxes, { writingMode: options.writingMode })) {
        const region = boxes[index];
        if (existing.some(box => intersectionOverUnion(box, region) >= 0.5)) continue;
        pending.push({ id: nextRegionId++, region });
        existing.push(region);
        added++;
      }
      message = added ? tr(`${added}件の候補を追加しました。`, `Added ${added} candidate regions.`)
        : tr("追加できる新しい範囲はありません。手動でも追加できます。", "No new regions found. You can still add regions manually.");
    } catch (error) {
      if (!abort.signal.aborted) message = localizeError(error, locale);
    } finally {
      detecting = false;
      running = false;
    }
  }
  async function recognizePage() {
    if (running) return;
    if ((rows.length || pending.length) && !window.confirm(tr(
      "ページ全体を読み取り直します。この画面の本文・順序・範囲を置き換えますか？",
      "Recognize the entire page again and replace the text, order and regions in this editor?",
    ))) return;
    running = true;
    message = tr("ページ全体をOCR実行中…", "Recognizing the entire page…");
    try {
      const lines = await onRunPage();
      rows = lines.map((line, index) => ({ checked: false, text: line.text, order: index + 1, line }));
      pending = [];
      recognized = true;
      message = tr(`${lines.length}行を読み取り、保存しました。`, `Recognized and saved ${lines.length} lines.`);
    } catch (error) {
      message = localizeError(error, locale);
    } finally { running = false; }
  }

  async function recognize() {
    if (running) return;
    const selected = rows.filter(row => api && row.checked && row.line.region);
    const batch = [
      ...selected.map(row => ({ row, region: $state.snapshot(row.line.region!), id: null })),
      ...$state.snapshot(pending).map(item => ({ ...item, row: null })),
    ];
    if (!batch.length) return;
    const abort = new AbortController();
    controller = abort;
    running = true; progress = 0; message = "";
    try {
      const request = api ? null : await pinPageOcrRequest({ engineId,
        options: $state.snapshot(options) }, abort.signal);
      const source = $state.snapshot(page);
      for (const [index, { id, region, row }] of batch.entries()) {
        let line: OcrLine | undefined;
        if (api) {
          const text = await transcribeRegion(api, source, region, abort.signal, locale === "ja");
          line = { text, region, detectionScore: row?.line.detectionScore ?? 0, confidenceKind: "unavailable", apiModel: api.model.trim() };
        } else if (request) {
          const result = await executeOcrPage({ ...source, manualLineRegion: region }, request,
            p => { progress = Math.round((index * 100 + p.percent) / batch.length); }, abort.signal);
          line = result.lines.find(item => item.text.trim());
        }
        if (abort.signal.aborted) return;
        if (!line) {
          const number = row?.order ?? pending.findIndex(item => item.id === id) + 1;
          throw new Error(tr(`範囲${number}の文字を読み取れませんでした。再実行するか、範囲を削除して選び直してください。`,
            `No text recognized in region ${number}. Retry, or remove it and select it again.`));
        }
        if (row) {
          row.line = { ...line, id: row.line.id, region };
          row.text = line.text;
          row.checked = false;
        } else {
          rows.push({ checked: false, text: line.text, order: rows.length + 1, line: { ...line, id: crypto.randomUUID(), region } });
        }
        recognized = true;
        progress = Math.round((index + 1) * 100 / batch.length);
        pending = pending.filter(item => item.id !== id);
      }
      message = tr(`${batch.length}行を読み取りました。`, `Recognized ${batch.length} line(s).`);
    } catch (error) {
      if (!abort.signal.aborted) message = error instanceof Error ? error.message : String(error);
    } finally { running = false; }
  }
</script>

<dialog bind:this={dialog} onclose={onClose} aria-labelledby="ocr-edit-title">
  <header>
    <h2 id="ocr-edit-title">{tr("このページをOCR", "OCR this page")} · {page.label}</h2>
    {#if api}<small>{api.model} · {new URL(api.endpoint).host}</small>{/if}
    <label class="editor-model">{tr("OCRモデル", "OCR model")}
      <select value={modelValue} disabled={running} onchange={(event) => { onModelChange(event, recognized); recognized = false; }}>
        {#each modelChoices as model (model.value)}
          <option value={model.value} disabled={model.disabled}>{model.label}</option>
        {/each}
      </select>
    </label>
    <div class="header-actions">
      <button class="ocr-action editor-page-ocr" type="button" disabled={running || ocrDisabled} aria-busy={running && !detecting} onclick={recognizePage}>{tr("ページ全体をOCR", "Recognize entire page")}</button>
        <button class="ocr-action" type="button" aria-busy={detecting} disabled={running} onclick={detectRegions}>{detecting ? tr(`検出中 ${progress}%`, `Detecting ${progress}%`) : tr("文字行の範囲を自動検出", "Detect text regions")}</button>
        <button class="ocr-action" type="button" aria-busy={running && !detecting} disabled={running || ocrDisabled || (!pending.length && !rows.some(row => row.checked))} onclick={recognize}>{running && !detecting ? tr(`OCR実行中 ${progress}%`, `Recognizing ${progress}%`) : tr("選択範囲をOCR", "Recognize selected regions")}</button>
      <button class="ocr-action" type="button" disabled={running || pending.length > 0 || rows.some(row => row.checked) || (!rows.length && !page.result.length)} onclick={applyChanges}>{tr("修正を反映", "Apply changes")}</button>
      <button class="menu-button" type="button" onclick={() => dialog.close()}>{tr("閉じる", "Close")}</button>
    </div>
    {#if orderError}<p class="order-error" role="alert">{orderError}</p>{/if}
  </header>
  <div class="edit-body">
    <section>
      <p>{tr("画像上で範囲を選ぶか、自動検出してOCRできます。右の一覧で本文と読み順を修正してください。", "Select regions on the image or detect them automatically for OCR. Edit the text and reading order in the list.")}</p>
        <div class="zoom-tools">
          <label>{tr("画像倍率", "Image zoom")} <input type="range" min="25" max="400" step="5" bind:value={zoom} /></label>
          <output>{zoom}%</output>
          <button class="menu-button" type="button" onclick={() => zoom = 100}>{tr("幅に合わせる", "Fit width")}</button>
          <button class="menu-button" type="button" aria-pressed={pan} onclick={() => pan = !pan}>{tr("スクロールモード", "Scroll mode")}</button>
        </div>
      <div class="viewport" class:pan use:dragScroll>
      <div class="page-image" style:width={zoom + "%"}>
        <img src={page.image} alt={tr("編集するコマ", "Canvas being edited")} draggable="false" />
        {#each rows as row, index (row)}
          {#if row.line.region}<span class="box" style={boxStyle(row.line.region)}><b>{row.order ?? "?"}</b></span>{/if}
        {/each}
          {#if !pan}<button class="select-region" type="button" aria-label={tr("OCRする1行の領域を選択", "Select the line region")}
            onpointerdown={start} onpointermove={drag} onpointerup={finish}
            onpointercancel={() => { anchor = null; selection = null; }}></button>{/if}
          {#each pending as item, index (item.id)}
            <span class="box selected" style={boxStyle(item.region)}><b>{tr(`範囲${index + 1}`, `Region ${index + 1}`)}</b></span>
          {/each}
          {#if selection}<span class="box selected" style={boxStyle(selection)}></span>{/if}
      </div>
      </div>
    </section>
    <section class="order-list">
        {#if pending.length}
          <div class="pending-list">
            {#each pending as item, index (item.id)}
              <button class="menu-button" type="button" disabled={running} onclick={() => removeRegion(item.id)}>{tr(`範囲${index + 1}を削除`, `Remove region ${index + 1}`)}</button>
            {/each}
          </div>
        {/if}
        <p role="status">{message}</p>
      {#if api && rows.some(row => row.line.region)}
        <label><input type="checkbox" disabled={running} checked={rows.every(row => !row.line.region || row.checked)}
          onchange={e => { for (const row of rows) row.checked = !!row.line.region && e.currentTarget.checked; }} />{tr("既存の範囲をすべて選択", "Select all existing regions")}</label>
      {/if}
      {#if rows.some(row => row.line.text.trim())}
        <p>{tr("本文を修正し、右端のアイコンをドラッグして並び替えられます。番号は自動で更新されます。アイコンにフォーカスすると上下キーでも移動できます。",
            "Edit the text and drag the handle on the right to reorder lines. Numbers update automatically. You can also focus a handle and use the Up and Down arrow keys.")}</p>
      {/if}
      {#each rows as row, index (row)}
        <div class="line-edit" class:reordering={draggingRow === row}>
          {#if api && row.line.region}<input type="checkbox" bind:checked={row.checked} disabled={running} aria-label={tr(`範囲${row.order}をAPIで読み取る`, `Recognize region ${row.order} with API`)} />{/if}
          <input type="number" min="1" step="1" oninput={() => (orderError = "")} bind:value={row.order}
          aria-label={tr(`「${row.line.text}」の読み順`, `Reading order for ${row.line.text}`)} />
            <textarea rows="1" bind:value={row.text} disabled={running} spellcheck="false"
              aria-label={tr(`${index + 1}行目の翻刻本文`, `Transcription text for line ${index + 1}`)}></textarea>
          <button class="menu-button" type="button" disabled={running} onclick={() => removeLine(index)}
            aria-label={tr(`「${row.line.text}」の枠と翻刻を削除`, `Delete region and transcription for “${row.line.text}”`)}>{tr("削除", "Delete")}</button>
            <button class="menu-button reorder-handle" type="button" disabled={running} use:reorderHandle={row}
              aria-label={tr(`${index + 1}行目を並び替え`, `Reorder line ${index + 1}`)}
              title={tr("ドラッグ、または上下キーで移動", "Drag, or use the Up and Down arrow keys")}
              ><span aria-hidden="true">⠿</span></button>
        </div>
      {/each}
    </section>
  </div>
  {#if draggingRow && dragPreview}
    <div class="line-edit drag-preview" aria-hidden="true" inert
      style:left={dragPreview.left + "px"} style:top={dragPreview.top + "px"}
      style:width={dragPreview.width + "px"} style:height={dragPreview.height + "px"}>
      <input type="number" value={draggingRow.order} tabindex="-1" />
      <textarea rows="1" value={draggingRow.text} tabindex="-1"></textarea>
      <button class="menu-button" type="button" tabindex="-1">{tr("削除", "Delete")}</button>
      <button class="menu-button reorder-handle" type="button" tabindex="-1"><span>⠿</span></button>
    </div>
  {/if}
</dialog>

<style>
  dialog { width: min(80rem, 96vw); max-height: 94dvh; margin: auto; padding: 0; border: 1px solid #416250; background: #f7f4ea; color: #19241e; }
  dialog::backdrop { background: #0a130edb; }
  header { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; flex-wrap: wrap; gap: .5rem; padding: .75rem 1rem; background: inherit; }
  header { border-bottom: 1px solid #b9c0b6; }
  h2 { font-size: 1.2rem; margin: 0; }
  input { font: inherit; }
  .edit-body { display: grid; grid-template-columns: minmax(0,2fr) minmax(16rem,1fr); gap: 1rem; padding: 0 1rem; }
  .zoom-tools, .zoom-tools label { display: flex; align-items: center; gap: .5rem; flex-wrap: wrap; }
  .zoom-tools { margin-bottom: .5rem; }
  .zoom-tools input { accent-color: var(--cyan-deep); }
  .viewport { max-height: 62dvh; overflow: auto; }
  .viewport.pan { cursor: grab; user-select: none; }
  .viewport.pan:global(.dragging) { cursor: grabbing; }
  .page-image { position: relative; margin-bottom: .7rem; }
  img { display: block; width: 100%; }
  .box, .select-region { position: absolute; }
  .box { border: 1px solid #258781; pointer-events: none; }
  .box b { background: #174b40; color: white; padding: 0 .2em; }
  .box.selected { border: 2px solid #bd4525; background: #ff9d4526; }
  .select-region { inset: 0; width: 100%; height: 100%; touch-action: none; cursor: crosshair; background: transparent; border: 0; }
  .order-list { max-height: 62dvh; overflow: auto; }
  .line-edit { display: flex; align-items: stretch; gap: .5rem; margin-bottom: .5rem; }
  .line-edit textarea { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .line-edit input[type="number"], .line-edit textarea {
    box-sizing: border-box; min-height: 2.5rem; margin: 0; padding: .4rem;
    font: inherit; line-height: 1.5; border: 1px solid #808780; border-radius: 2px;
  }
  .line-edit textarea { resize: vertical; field-sizing: content; }
  .line-edit button {
    box-sizing: border-box; flex: 0 0 3rem; width: 3rem; height: 2.5rem;
    align-self: flex-start; display: inline-flex; align-items: center; justify-content: center;
    padding: 0; line-height: 1;
  }
  .reorder-handle { cursor: grab; touch-action: none; user-select: none; }
  .reordering { outline: 2px dashed #d63324; outline-offset: -2px; background: #d633240d; }
  .reordering > :global(*) { visibility: hidden; }
  .drag-preview {
    position: fixed; z-index: 10; margin: 0; pointer-events: none;
    background: #f7f4ea; outline: 2px solid #d63324; outline-offset: 2px;
    box-shadow: 0 12px 28px #19241e55;
  }
  .drag-preview .reorder-handle { cursor: grabbing; outline: none; }
  input[type="number"] { width: 4.5rem; padding: .3rem; }
  .order-error { flex-basis: 100%; margin: 0; color: #902d20; }
  .box.selected b { background: #913517; }
  .pending-list { display: flex; flex-wrap: wrap; gap: .4rem; margin-top: .75rem; }
  .header-actions button[aria-busy="true"] { opacity: 1; }
  .header-actions button[aria-busy="true"]::before {
    content: ""; display: inline-block; width: .85em; height: .85em; margin-inline-end: .5em;
    vertical-align: -.1em; border: 2px solid currentColor; border-inline-end-color: transparent;
    border-radius: 50%; animation: ocr-spin .85s linear infinite;
  }
  @keyframes ocr-spin { to { transform: rotate(1turn); } }
  @media (prefers-reduced-motion: reduce) {
    .header-actions button[aria-busy="true"]::before { animation: none; }
  }
  .editor-model { display: flex; align-items: center; gap: .5rem; font-size: .875rem; font-weight: 700; }
  .editor-model select { max-width: 24rem; min-height: 2.5rem; padding: .5rem; border: 1px solid #799b96; background: #f7f4e9; color: #235f59; font: inherit; }
  .header-actions { display: flex; flex-wrap: wrap; gap: .5rem; margin-inline-start: auto; }
  @media (max-width: 700px) { .edit-body { grid-template-columns: minmax(0,1fr); } .order-list { max-height: 30dvh; } }
</style>
