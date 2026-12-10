"""Regenerate the Japanese and English HTML guides and downloadable PDFs (requires Typst)."""
from html import escape
from pathlib import Path
import json
import struct
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
SECTIONS = []
for row in (ROOT / "docs/manual/steps.tsv").read_text().splitlines():
    key, *columns = row.split("\t")
    if key.startswith("#"):
        SECTIONS.append((key[1:], columns, []))
    else:
        SECTIONS[-1][2].append((key, columns[:2], columns[2:]))


def build(en):
    lang = "en" if en else "ja"
    title = "Bokkei user guide" if en else "墨景 操作ガイド"
    intro = ("Keep the viewer open in the other tab. Follow the screenshots in order. "
             "Red outlines mark the controls or results to look for." if en else
             "墨景を別のタブで開いたまま、各手順の画像と見比べてください。赤枠は操作する場所や確認する結果を示します。")
    pdf = "bokkei-manual-en.pdf" if en else "bokkei-manual.pdf"
    html = "help-en.html" if en else "help.html"
    other = "help.html" if en else "help-en.html"
    language_link = "日本語" if en else "English"
    download = "Download PDF" if en else "PDFをダウンロード"
    toc = "Contents" if en else "目次"
    parts = [f'''<!doctype html><html lang="{lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title}</title><link rel="stylesheet" href="manual.css"><header><b>墨景</b><div><a href="{other}">{language_link}</a> · <a href="{pdf}" download>{download}</a></div></header>
<main><h1>{title}</h1><p>{intro}</p><nav id="contents" aria-label="{toc}"><h2>{toc}</h2><ol>''']
    for section_id, titles, _ in SECTIONS:
        parts.append(f'<li><a href="#{section_id}">{escape(titles[en])}</a></li>')
    parts.append("</ol></nav>")
    q = lambda s: json.dumps(s, ensure_ascii=False)
    doc = [f'''#set document(title: {q(title)})
#set text(font: ("Noto Sans CJK JP", "Arial"), lang: "{lang}", size: 12pt, fill: rgb("#192821"))
#set page(paper: "a4", margin: (x: 18mm, y: 20mm), header: [墨景　/　{title}], numbering: "1 / 1")
#set par(leading: .65em)
#show heading: set text(fill: rgb("#19564e"))
''']
    for num, (section_id,titles,steps) in enumerate(SECTIONS, 1):
        name = titles[en]
        parts.append(f'<section id="{section_id}"><h2>{num}. {escape(name)}</h2><ol>')
        if num > 1:
            doc.append("#pagebreak()")
        doc.append(f'#heading(level: 1)[#text({q(str(num)+". "+name)})]')
        for i,(key,ja,eng) in enumerate(steps, 1):
            step,body = eng if en else ja
            path = f"manual-images/{lang}-{key}.png"
            data = (PUBLIC/path).read_bytes()
            width,height = struct.unpack(">II",data[16:24])
            parts.append(f'<li><h3>{escape(step)}</h3><p>{escape(body)}</p><img src="{path}" alt="{escape(step)}" width="{width}" height="{height}" loading="lazy"></li>')
            mm = min(173, 57 * width / height, width * .36)
            doc.append(f'#block(breakable: false)[#heading(level: 2)[#text({q(str(i)+". "+step)})]\n#text({q(body)})\n#v(1mm)\n#align(center, image({q("/public/"+path)}, width: {mm:.1f}mm))\n]\n#v(2mm)')
        parts.append(f'</ol><a href="#contents">{toc} ↑</a></section>')
    parts.append(f'<footer><a href="{pdf}" download>{download}</a></footer></main></html>')
    (PUBLIC/html).write_text("\n".join(parts))
    with tempfile.NamedTemporaryFile(mode="w", suffix=".typ", dir=ROOT) as source:
        source.write("\n".join(doc))
        source.flush()
        subprocess.run(["typst","compile","--root",str(ROOT),source.name,str(PUBLIC/pdf)],check=True)


if __name__ == "__main__":
    for english in (False, True):
        build(english)
