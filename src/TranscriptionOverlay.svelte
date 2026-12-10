<script lang="ts">
  type Line = { id: number; x: number; y: number; width: number; height: number; body: string };
  let { canvas, label }: { canvas: { width: number; height: number; lines: Line[] }; label: string } = $props();
</script>

<svg class="transcription-overlay" viewBox={`0 0 ${canvas.width} ${canvas.height}`}
  preserveAspectRatio="none" role="img" aria-label={label} lang="ja">
  {#each canvas.lines as line (line.id)}
    {@const vertical = line.height >= line.width}
    {@const length = Array.from(line.body).length}
    {@const size = vertical ? Math.min(line.width, line.height / length) : Math.min(line.height, line.width / length)}
    <g>
      <rect x={line.x} y={line.y} width={line.width} height={line.height} />
      <text x={vertical ? line.x + line.width / 2 : line.x}
        y={vertical ? line.y : line.y + line.height / 2}
        writing-mode={vertical ? 'vertical-rl' : 'horizontal-tb'} dominant-baseline="central"
        font-size={size}>{line.body}</text>
    </g>
  {/each}
</svg>

<style>
  .transcription-overlay { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  rect { fill: #fff8e9; fill-opacity: .9; }
  text { fill: #22190f; font-family: "Yu Mincho", "Hiragino Mincho ProN", serif; }
</style>
