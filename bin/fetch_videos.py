#!/usr/bin/env python3
"""Busca os vídeos mais recentes dos canais de YouTube do portal
Uma Jornada Cósmica e grava data/videos.json.

Fonte: feed RSS de cada canal
(https://www.youtube.com/feeds/videos.xml?channel_id=<ID>), sem chave de API.

Channel IDs verificados ao vivo em 08/12/2026 (página do canal ->
link canonical -> feed RSS devolvendo vídeos com o author do canal):
  NASA                               UCLA_DiR1FfKNvjuUpBHmylQ
  ESA                                UCIBaDdAbGlFDeS33shmlD0A
  Harvard University                 UCLv7Gzc3VTO6ggFlXY0sOyw
  Kurzgesagt – In a Nutshell         UCsXVk37bltHxD1rDPwtNM8Q
  Veritasium                         UCHnyfMqiRRG1u-2MsSQLbXA
  BBC Earth                          UCwmZiChSryoWQCZMIQezgTg
  Timeline – World History Docs      UC88lvyJe7aHZmcvzvubDFRg

Seleção: vídeos dos últimos 14 dias, ordenados por data (mais recente
primeiro), no máximo 2 por canal na primeira passada (diversidade) e
6 a 8 no total. Se houver menos de 6 no período, completa com os mais
recentes fora da janela e avisa no relatório. Só entram vídeos
incorporáveis: cada candidato é verificado no endpoint oEmbed do
YouTube (200 = incorporável; 401/404 = reprodução em outros sites
desativada) e os não incorporáveis são descartados antes da seleção.

Saída: data/videos.json em dois espelhos:
  ~/workspace/redesign-meta/staging/data/videos.json
  ~/workspace/auto-conteudo/site/data/videos.json
Cada item: videoId, title, channel, publishedAt (ISO 8601 UTC),
thumbnail (https://i.ytimg.com/vi/<id>/hqdefault.jpg).

Uso: python3 bin/fetch_videos.py
"""
import json
import sys
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from pathlib import Path

UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/120.0 Safari/537.36"}
NS = {"yt": "http://www.youtube.com/xml/schemas/2015",
      "a": "http://www.w3.org/2005/Atom"}

CHANNELS = [
    ("NASA", "UCLA_DiR1FfKNvjuUpBHmylQ"),
    ("ESA", "UCIBaDdAbGlFDeS33shmlD0A"),
    ("Harvard University", "UCLv7Gzc3VTO6ggFlXY0sOyw"),
    ("Kurzgesagt – In a Nutshell", "UCsXVk37bltHxD1rDPwtNM8Q"),
    ("Veritasium", "UCHnyfMqiRRG1u-2MsSQLbXA"),
    ("BBC Earth", "UCwmZiChSryoWQCZMIQezgTg"),
    ("Timeline – World History Documentaries", "UC88lvyJe7aHZmcvzvubDFRg"),
]

WINDOW_DAYS = 14
MAX_VIDEOS = 8
MIN_VIDEOS = 6
MAX_PER_CHANNEL = 2

DESTINATIONS = [
    Path.home() / "workspace/redesign-meta/staging/data/videos.json",
    Path.home() / "workspace/auto-conteudo/site/data/videos.json",
]
SNIPPET_PATH = Path.home() / "workspace/auto-conteudo/videos/snippet.html"

MONTHS_PT = ["jan", "fev", "mar", "abr", "mai", "jun",
             "jul", "ago", "set", "out", "nov", "dez"]


def format_date_pt(iso):
    """2026-12-08T22:00:23Z -> '8 dez 2026'."""
    dt = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    return f"{dt.day} {MONTHS_PT[dt.month - 1]} {dt.year}"


def render_snippet(videos):
    """Regenera o snippet da barra lateral a partir dos vídeos atuais.

    Segue o padrão visual do site (classes de assets/css/meta.css:
    section, wrap, section-head, eyebrow, tag, card-date, text-link).
    O <style> é escopo local porque o CSS do site não tem classe de
    embed de vídeo; a integração só precisa incluir este arquivo.
    """
    import html as htmlmod
    items = []
    for v in videos:
        title = htmlmod.escape(v["title"])
        channel = htmlmod.escape(v["channel"])
        date = format_date_pt(v["publishedAt"])
        items.append(f"""  <article class="video-item">
    <div class="video-embed"><iframe src="https://www.youtube-nocookie.com/embed/{v['videoId']}" title="{title}" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></div>
    <div class="video-item-body">
      <div class="tag">Vídeo · {channel}</div>
      <h3>{title}</h3>
      <p class="card-date">{date}</p>
    </div>
  </article>""")
    body = "\n".join(items)
    return f"""<!-- AUTO:VIDEOS:INICIO — gerado por bin/fetch_videos.py a partir de data/videos.json. Não editar à mão. -->
<style>
.videos-sidebar .video-list{{display:grid;gap:24px}}
.videos-sidebar .video-embed{{position:relative;aspect-ratio:16/9;overflow:hidden;border-radius:var(--radius-lg);background:#0b1220;border:1px solid var(--line)}}
.videos-sidebar .video-embed iframe{{position:absolute;inset:0;width:100%;height:100%;border:0}}
.videos-sidebar .video-item-body{{margin-top:12px}}
.videos-sidebar .video-item-body h3{{margin:8px 0 0;font-size:17px;line-height:1.35}}
</style>
<aside class="videos-sidebar" aria-label="Vídeos">
  <div class="section-head">
    <div>
      <div class="eyebrow">O universo em movimento</div>
      <h2>Vídeos</h2>
    </div>
  </div>
  <p class="kicker">Os vídeos mais recentes dos canais de ciência e história que acompanhamos — NASA, ESA, Harvard, Kurzgesagt, Veritasium, BBC Earth e Timeline.</p>
  <div class="video-list">
{body}
  </div>
  <p class="image-caption">Vídeos do YouTube. As legendas em português dependem das legendas de cada vídeo no YouTube.</p>
</aside>
<!-- AUTO:VIDEOS:FIM -->
"""


def fetch_feed(channel_id):
    url = (f"https://www.youtube.com/feeds/videos.xml"
           f"?channel_id={channel_id}")
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=30) as resp:
        return resp.read()


def parse_feed(xml_bytes, channel_name):
    root = ET.fromstring(xml_bytes)
    author = root.find("a:author/a:name", NS)
    if author is not None:
        # Comparação tolerante: o feed pode trazer o nome completo
        # ("European Space Agency, ESA") ou hífen no lugar do travessão.
        norm = lambda s: s.replace("–", "-").replace("—", "-").lower()
        if norm(channel_name) not in norm(author.text) and \
                norm(author.text) not in norm(channel_name):
            print(f"  AVISO: author do feed é {author.text!r}, "
                  f"esperado {channel_name!r}", file=sys.stderr)
    videos = []
    for entry in root.findall("a:entry", NS):
        video_id_el = entry.find("yt:videoId", NS)
        title_el = entry.find("a:title", NS)
        published_el = entry.find("a:published", NS)
        if video_id_el is None or title_el is None or published_el is None:
            continue
        video_id = video_id_el.text.strip()
        title = title_el.text.strip()
        if "#shorts" in title.lower():
            continue  # Shorts são verticais; não cabem no embed 16:9
        try:
            published = datetime.fromisoformat(
                published_el.text.replace("Z", "+00:00"))
        except ValueError:
            continue
        videos.append({
            "videoId": video_id,
            "title": title,
            "channel": channel_name,
            "publishedAt": published.astimezone(timezone.utc)
                            .strftime("%Y-%m-%dT%H:%M:%SZ"),
            "thumbnail": f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg",
            "_published_dt": published,
        })
    return videos


def is_embeddable(video_id):
    """True se o vídeo permite incorporação em outros sites.

    Usa o endpoint oEmbed do YouTube: HTTP 200 = incorporável;
    401/404 = reprodução em outros sites desativada (o embed mostraria
    "Vídeo indisponível"). Erro de rede não bloqueia a seleção: assume
    incorporável e avisa, para um feed fora do ar não esvaziar a lista.
    """
    if video_id in _OEMBED_CACHE:
        return _OEMBED_CACHE[video_id]
    url = ("https://www.youtube.com/oembed?url="
           f"https://www.youtube.com/watch?v={video_id}&format=json")
    try:
        req = urllib.request.Request(url, headers=UA)
        with urllib.request.urlopen(req, timeout=15) as resp:
            ok = resp.status == 200
    except urllib.error.HTTPError as exc:
        ok = False
        print(f"  oEmbed {video_id}: HTTP {exc.code} (não incorporável)",
              file=sys.stderr)
    except Exception as exc:
        ok = True
        print(f"  oEmbed {video_id}: não verificado ({exc}); "
              f"assumido incorporável", file=sys.stderr)
    _OEMBED_CACHE[video_id] = ok
    return ok


_OEMBED_CACHE = {}


def select(videos, now):
    """6 a 8 vídeos recentes e incorporáveis, no máximo 2 por canal."""
    cutoff = now - timedelta(days=WINDOW_DAYS)
    recent = [v for v in videos if v["_published_dt"] >= cutoff]
    recent.sort(key=lambda v: v["_published_dt"], reverse=True)
    chosen, per_channel = [], {}
    for v in recent:
        if len(chosen) >= MAX_VIDEOS:
            break
        if per_channel.get(v["channel"], 0) >= MAX_PER_CHANNEL:
            continue
        if not is_embeddable(v["videoId"]):
            print(f"  pulado (não incorporável): {v['videoId']} | "
                  f"{v['title'][:60]}", file=sys.stderr)
            continue
        chosen.append(v)
        per_channel[v["channel"]] = per_channel.get(v["channel"], 0) + 1
    # Se faltar, completa com os mais recentes (mesmo fora da janela
    # ou acima do limite por canal), sem repetir videoId.
    if len(chosen) < MIN_VIDEOS:
        seen = {v["videoId"] for v in chosen}
        all_sorted = sorted(videos, key=lambda v: v["_published_dt"],
                            reverse=True)
        for v in all_sorted:
            if len(chosen) >= MIN_VIDEOS:
                break
            if v["videoId"] in seen:
                continue
            if not is_embeddable(v["videoId"]):
                print(f"  pulado (não incorporável): {v['videoId']} | "
                      f"{v['title'][:60]}", file=sys.stderr)
                continue
            chosen.append(v)
            seen.add(v["videoId"])
    chosen.sort(key=lambda v: v["_published_dt"], reverse=True)
    return chosen, len(recent)


def main():
    now = datetime.now(timezone.utc)
    all_videos, skipped = [], []
    for channel_name, channel_id in CHANNELS:
        try:
            xml_bytes = fetch_feed(channel_id)
            found = parse_feed(xml_bytes, channel_name)
            print(f"{channel_name}: {len(found)} vídeos no feed")
            all_videos.extend(found)
        except Exception as exc:  # canal fora do ar / feed inválido
            print(f"{channel_name}: PULADO ({exc})", file=sys.stderr)
            skipped.append(channel_name)
    if not all_videos:
        print("ERRO: nenhum feed retornou vídeos.", file=sys.stderr)
        sys.exit(1)
    chosen, in_window = select(all_videos, now)
    for v in chosen:
        v.pop("_published_dt", None)
    payload = {
        "updated": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "count": len(chosen),
        "videos": chosen,
    }
    text = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    for dest in DESTINATIONS:
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(text, encoding="utf-8")
        print(f"gravado {dest} ({len(chosen)} vídeos)")
    SNIPPET_PATH.parent.mkdir(parents=True, exist_ok=True)
    SNIPPET_PATH.write_text(render_snippet(chosen), encoding="utf-8")
    print(f"snippet regenerado {SNIPPET_PATH}")
    if in_window < MIN_VIDEOS:
        print(f"AVISO: só {in_window} vídeos dentro da janela de "
              f"{WINDOW_DAYS} dias; completado com vídeos mais antigos.",
              file=sys.stderr)
    if skipped:
        print(f"Canais pulados: {', '.join(skipped)}", file=sys.stderr)
    for v in chosen:
        print(f" - {v['publishedAt'][:10]} | {v['channel']} | {v['title']}")


if __name__ == "__main__":
    main()
