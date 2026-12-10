<script lang="ts">
  let { locale, ready }: { locale: string; ready: boolean } = $props();
  let hint = $state(false);
  $effect(() => {
    if (!ready) return;
    try {
      if (localStorage.getItem("bokkei-help-introduced")) return;
      localStorage.setItem("bokkei-help-introduced", "1");
    } catch { /* Show the introduction for this visit. */ }
    hint = true;
    const timer = window.setTimeout(() => { hint = false; }, 8000);
    return () => window.clearTimeout(timer);
  });
</script>

<div class="help-entry" class:introducing={hint}>
  <a href={`${import.meta.env.BASE_URL}${locale === "en" ? "help-en.html" : "help.html"}`} target="_blank" rel="noopener"
    onclick={() => { hint = false; }}>{locale === "ja" ? "ヘルプ" : "Help"}</a>
  {#if hint}
    <span class="hint" aria-hidden="true"><b>↑</b>{locale === "ja" ? "使い方はこちら" : "Start here"}</span>
  {/if}
</div>

<style>
  .help-entry { position: relative; }
  a { display: grid; place-items: center; min-height: 30px; padding: 0 8px; border: 1px solid var(--line); color: var(--cyan); font-size: 12px; text-decoration: none; }
  a:hover, a:focus-visible { border-color: var(--cyan); }
  .introducing::before {
    content: "";
    position: absolute;
    inset: -3px;
    border: 3px solid #ff5345;
    border-radius: 5px;
    pointer-events: none;
    animation: help-pop 2s ease-out 4;
  }
  @keyframes help-pop {
    0%, 24%, 52%, 100% { transform: scale(1); }
    12% { transform: scale(1.16); }
    38% { transform: scale(1.11); }
  }
  .hint { position: absolute; top: calc(100% + 4px); left: 50%; transform: translateX(-50%); z-index: 8; pointer-events: none; display: grid; justify-items: center; white-space: nowrap; padding: 3px 9px 5px; background: #16332e; color: #adf3ec; border: 1px solid #47756c; font-size: 12px; }
  .hint b { animation: point 1s ease-in-out 4; }
  @keyframes point { 50% { transform: translateY(-3px); } }
  @media (prefers-reduced-motion: reduce) { .introducing::before, .hint b { animation: none; } }
</style>
