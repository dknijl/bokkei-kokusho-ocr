<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { apiPresets, listApiModels, endpointError, type ApiConnection } from "./lib/ocr/custom-api";
  import { encryptKey, decryptKey, type EncryptedKey } from "./lib/ocr/key-storage";
  import type { Locale } from "./lib/i18n";
  import type { ApiProfile } from "./lib/ocr/api-profiles";
  let { profile, initialKey, locale, onSave, onUnlock, onClose }: {
    profile: ApiProfile | null; initialKey: string; locale: Locale;
    onSave: (profile: ApiProfile, key: string) => void;
    onUnlock: (profile: ApiProfile, key: string) => void;
    onClose: () => void;
  } = $props();
  const tr = (ja: string, en: string) => locale === "ja" ? ja : en;
  let config = $state<ApiConnection>(untrack(() => ({
    endpoint: profile?.endpoint ?? apiPresets[0].endpoint, model: profile?.model ?? "", key: initialKey
  })));
  let displayName = $state(untrack(() => profile?.name ?? ""));
  let settings: HTMLDialogElement;
  let help: HTMLDialogElement;
  let vault: HTMLDialogElement;
  let mode = $state<"save" | "unlock">("save");
  let passphrase = $state("");
  let passwordError = $state("");
  let working = $state(false);
  let storedKey = $derived(profile && profile.endpoint === config.endpoint && profile.model === config.model ? profile.encryptedKey : undefined);
  let notice = $state("");
  let models = $state<string[]>([]);
  let committedKey = $state("");
  let refresh = $state(0);
  let loading = $state(false);
  let catalogError = $state("");
  let provider = $derived(apiPresets.find(profile => profile.endpoint === config.endpoint));
  $effect(() => {
    const endpoint = config.endpoint;
    const key = committedKey;
    const active = provider;
    refresh;
    models = [];
    catalogError = "";
    loading = false;
    if (!active || (!key && active.name !== "OpenRouter")) return;
    const controller = new AbortController();
    loading = true;
    listApiModels(endpoint, key, controller.signal).then(ids => {
      if (!controller.signal.aborted) models = ids;
    }).catch(error => {
      if (!controller.signal.aborted) catalogError = /^HTTP [0-9]{3}$/.test(error.message) ? error.message : "API";
    }).finally(() => {
      if (!controller.signal.aborted) loading = false;
    });
    return () => controller.abort();
  });
  onMount(() => {
    settings.showModal();
    if (storedKey && !initialKey) openVault("unlock");
  });
  function openVault(action: "save" | "unlock") {
    mode = action;
    passwordError = "";
    passphrase = "";
    vault.showModal();
  }
  async function submitVault() {
    if (working || !passphrase) return;
    working = true;
    const {endpoint, model, key} = config;
    try {
      if (mode === "unlock" && storedKey) {
        const secret = await decryptKey(storedKey, passphrase, endpoint, model);
        if (endpoint !== config.endpoint || model !== config.model || !vault.open) return;
        if (profile) onUnlock(profile, secret);
      } else if (mode === "save") {
        const record = await encryptKey(key.trim(), passphrase, endpoint, model);
        if (endpoint !== config.endpoint || model !== config.model || !vault.open) return;
        saveProfile(record);
      }
      vault.close();
    } catch {
      passwordError = mode === "unlock" ? tr("解除できません。パスフレーズを確認してください。", "Could not unlock the key. Check your passphrase.")
        : tr("暗号化保存できませんでした。", "Could not save the encrypted key.");
    } finally { working = false; }
  }
  function saveProfile(encryptedKey = storedKey) {
    const { endpoint, model } = config;
    const name = displayName.trim() || (provider?.name ?? new URL(endpoint).host) + " · " + model.trim();
    onSave({ name, endpoint, model: model.trim(), encryptedKey }, config.key.trim());
  }
  function startSave() {
    config.endpoint = config.endpoint.trim();
    config.model = config.model.trim();
    notice = endpointError(config.endpoint, locale === "ja") ||
      (config.model ? "" : tr("画像対応モデルIDを入力してください。", "Enter the vision model ID."));
    if (notice) return;
    if (config.key.trim() && !(storedKey && config.key === initialKey)) return openVault("save");
    try { saveProfile(); } catch { notice = tr("設定を保存できませんでした。", "Could not save settings."); }
  }
</script>

<dialog class="settings" bind:this={settings} onclose={onClose} aria-labelledby="connection-title">
  <header><h2 id="connection-title">{tr("独自AI APIの接続設定", "Custom AI API connection")}</h2>
    <button class="menu-button" type="button" onclick={() => settings.close()}>{tr("閉じる", "Close")}</button>
  </header>
  <div class="fields">
  <label>{tr("接続設定", "Connection")}
    <select value={provider?.endpoint ?? ""} onchange={e => {
      committedKey = "";
      const profile = apiPresets.find(p => p.endpoint === e.currentTarget.value);
      config = { endpoint: profile?.endpoint ?? "", model: profile?.model ?? "", key: "" };
      notice = "";
    }}>
      {#each apiPresets as profile (profile.endpoint)}<option value={profile.endpoint}>{profile.name}</option>{/each}
      <option value="">{tr("その他（OpenAI互換）", "Other (OpenAI compatible)")}</option>
    </select>
  </label>
  <label>{tr("プロバイダの表示名", "Provider display name")}<input bind:value={displayName} placeholder={tr("例：研究室のローカルLLM", "e.g. Lab local LLM")} /></label>
  <label>{tr("接続先URL", "Endpoint URL")}<input type="url" value={config.endpoint} placeholder="https://…/chat/completions" oninput={e => { config.endpoint = e.currentTarget.value; config.key = ""; committedKey = ""; }} /></label>
  <label>API Key<input type="password" autocomplete="off" bind:value={config.key} onchange={() => committedKey = config.key.trim()} /></label>
  {#if provider}
    <label>{tr("モデル一覧", "Models")}
      <select value={models.includes(config.model) ? config.model : ""} disabled={!models.length}
        onchange={e => config.model = e.currentTarget.value}>
        <option value="" disabled>{loading ? tr("取得中…", "Loading…") : tr("モデルを選択", "Select a model")}</option>
        {#each models as id (id)}<option value={id}>{id}</option>{/each}
      </select>
    </label>
    <button class="menu-button" type="button" disabled={loading || (provider.name !== "OpenRouter" && !config.key.trim())}
      onclick={() => { committedKey = config.key.trim(); refresh++; }}>{tr("一覧を更新", "Refresh models")}</button>
  {/if}
  <label>{tr("画像対応モデルID", "Vision model ID")}<input bind:value={config.model} /></label>
  </div>
  {#if config.endpoint.startsWith("http:") && !endpointError(config.endpoint, locale === "ja")}
    <small>{tr("ローカルHTTPでは画像とAPIキーは暗号化されずに送信されます。", "Local HTTP sends images and API keys without transport encryption.")}</small>
  {/if}
  <div class="actions">
  <button class="ocr-action" type="button" onclick={startSave}>{tr("接続設定を保存", "Save connection")}</button>
  {#if storedKey && !config.key}
    <button class="menu-button" type="button" onclick={() => openVault("unlock")}>{tr("APIキーのロックを解除", "Unlock API key")}</button>
  {/if}
  <small role="status">
    {#if notice}{notice}
    {:else if catalogError}{tr("一覧を取得できません。接続先とキーを確認してください。", "Check the endpoint and key.")} ({catalogError})

    {:else if provider && !loading && (committedKey || provider.name === "OpenRouter") && !models.length}{tr("対象モデルがありません。", "No matching models.")}{/if}
  </small>
  <button class="menu-button help" type="button" aria-haspopup="dialog" onclick={() => help.showModal()}>{tr("使い方・ヘルプ", "API help")}</button>
  </div>
</dialog>

<dialog bind:this={vault} aria-labelledby="key-dialog-title" onclose={() => passphrase = ""}>
  <form onsubmit={e => { e.preventDefault(); void submitVault(); }}>
    <h2 id="key-dialog-title">{mode === "save" ? tr("APIキーを暗号化して保存", "Save encrypted API key") : tr("APIキーのロックを解除", "Unlock API key")}</h2>
    <p>{mode === "save" ? tr("次回の解除に使うパスフレーズを設定してください。", "Choose a passphrase to unlock this key next time.") : tr("保存時のパスフレーズを入力してください。", "Enter the passphrase used when saving this key.")}</p>
    <label>{tr("パスフレーズ", "Passphrase")}<input required minlength={mode === "save" ? 12 : 1} autocomplete="off" type="password" bind:value={passphrase} /></label>
    {#if mode === "save"}<small>{tr("12文字以上。忘れた場合はAPIキーを入力し直してください。", "Use at least 12 characters. If you forget it, enter your API key again.")}</small>{/if}
    <div role="alert">{passwordError}</div>
    <div class="actions"><button class="ocr-action" disabled={working} type="submit">{mode === "save" ? tr("暗号化して保存", "Encrypt and save") : tr("解除", "Unlock")}</button>
      <button class="menu-button" type="button" onclick={() => vault.close()}>{tr("キャンセル", "Cancel")}</button></div>
  </form>
</dialog>

<dialog bind:this={help} aria-labelledby="api-help-title">
  <header><h2 id="api-help-title">{tr("独自AI APIの使い方", "Using a custom AI API")}</h2>
    <button class="menu-button" type="button" onclick={() => help.close()}>{tr("閉じる", "Close")}</button>
  </header>
  <ol>
    <li>{tr("接続先を選び、そのサービスで発行したAPIキーを入力します。", "Choose a provider and enter an API key issued by that provider.")}</li>
    <li>{tr("画像を読めるモデルを一覧から選ぶか、モデルIDを直接入力します。OpenRouterの一覧には画像入力とテキスト出力に対応するモデルが表示されます。", "Choose a vision model from the list or enter its model ID. The OpenRouter list shows models that accept images and return text.")}</li>
    <li>{tr("「このページをOCR」または「全コマをOCR」を押すと、文字行を自動検出して各行の画像をAPIに送ります。", "Choose page or all-canvas OCR to detect lines automatically and send each line image to your API.")}</li>
    <li>{tr("「範囲を選んでOCR」を開き、既存の枠を選ぶか画像をドラッグして枠を追加します。「選択範囲をOCR」で翻刻し、結果を確認して「AI OCR結果を反映」を押します。", "Choose “OCR selected regions”. Select existing boxes or drag to add a region. Run OCR on the selection, review the text, then choose “Apply AI OCR results”.")}</li>
  </ol>
  <h3>{tr("その他のOpenAI互換APIを使う", "Connect another OpenAI-compatible API")}</h3>
  <p>{tr("「その他（OpenAI互換）」を選び、提供元のChat Completions URLを最後まで入力してください。", "Choose “Other (OpenAI compatible)” and enter the provider’s full Chat Completions URL.")} <code>https://example.org/v1/chat/completions</code></p>
  <p>{tr("ローカルLLMには、この画面のオリジンを許可してください。Splash の場合は次のオプションを追加してサーバーを再起動します。", "Allow this page’s origin on the local LLM server. For Splash, restart the server with this additional option.")} <code>--allowed-origin {window.location.origin}</code></p>
  <p>{tr("ブラウザーからの接続（CORS）と画像入力に対応するサービスを使えます。401・403が出た場合は、キーとモデルの利用権限を確認してください。", "The endpoint must allow browser requests (CORS) and accept image input. For HTTP 401 or 403, check your key and model permissions.")}</p>
  <h3>{tr("暗号化通信とデータの保存", "Encrypted connections and data storage")}</h3>
  <p>{tr("ブラウザは、APIキーと選択範囲の画像を指定したAI APIに直接送信します。HTTPSでは通信が暗号化されます。ローカルIPまたはlocalhostへのHTTP通信は平文です。翻刻は接続先のAIモデルが行い、結果をブラウザに返します。この通信は墨景のサーバーを経由せず、墨景のサーバーにAPIキー・送信画像・翻刻結果は保存されません。", "Your browser sends your API key and the selected image regions directly to the AI provider using the configured endpoint. HTTPS encrypts this traffic. HTTP to localhost or a local IP address sends it in plain text. The provider transcribes the images and returns the results to your browser. Bokkei’s server does not relay these requests or store your API key, submitted images or transcription results.")}</p>
  <p>{tr("「接続設定を保存」でパスフレーズを設定すると、APIキーはブラウザのローカルストレージにAES-256-GCMで暗号化して保存されます。パスフレーズは保存されません。再読み込み後は保存した接続設定を選び、「APIキーのロックを解除」を押してください。料金や送信画像の保存・利用については、接続先のサービスの条件をご確認ください。", "Choose Save connection and set a passphrase to encrypt the API key with AES-256-GCM in local storage. The passphrase is not stored. After reloading, select the saved connection and choose Unlock API key. Check the provider’s terms for pricing and how it stores or uses submitted images.")}</p>
</dialog>
<style>
  .settings .fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr)); gap: .75rem; margin: 1rem 0; }
  .settings .fields label { gap: .25rem; }
  .fields, .actions { display: flex; flex-wrap: wrap; align-items: end; gap: .25rem .5rem; }
  .actions { align-items: center; margin-top: .25rem; }
  .help { margin-inline-start: auto; }
  label { display: grid; gap: .1rem; flex: 1 1 7rem; min-width: 0; font-size: .8rem; }
  input, select { box-sizing: border-box; height: 1.8rem; min-height: 1.8rem; font: inherit; font-size: .8rem; padding: 0 .4rem; }
  input, select { width: 100%; min-width: 0; }
  dialog { box-sizing: border-box; width: min(34rem, 94vw); max-height: 85vh; overflow: auto; padding: 1.2rem; color: #19241e; background: #f7f4ea; border: 1px solid #728477; }
  dialog::backdrop { background: #101915b3; }
  header { display: flex; justify-content: space-between; align-items: center; gap: 1rem; }
  h2 { margin: 0; font-size: 1.2rem; }
  h3 { margin: .9rem 0 .25rem; font-size: 1rem; }
  ol { padding-inline-start: 1.5rem; }
  li, p { margin: .3rem 0; line-height: 1.55; }
  code { overflow-wrap: anywhere; }
</style>
