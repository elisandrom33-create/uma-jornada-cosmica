#!/usr/bin/env python3
"""Em Pauta — notícias quentes de ciência/espaço/história para o portal
Uma Jornada Cósmica.

Uso:
  fetch_em_pauta.py [--dry-run]

Busca feeds RSS verificados (NASA, ESA, ScienceDaily e Space.com), seleciona
3 a 5 itens recentes, remove duplicatas contra data/articles.json e o arquivo
anterior, valida imagens e grava somente data/em-pauta.json neste repositório.

Regras obrigatórias (PIPELINE.md):
- Nunca inventar notícia, fato, número ou data: tudo vem do feed/fonte.
- Se não houver item forte no dia, mostrar o melhor disponível.
- Se todos os feeds falharem ou não houver item novo utilizável, NÃO
  sobrescrever o JSON anterior e reportar "sem pauta nova hoje".
- Imagem só entra se responder HTTP 200 e Content-Type image/*.
- Não toca em checkout, preços, sinopse ou textos do livro.

Resumo em pt-BR: o script usa tradução automática local EN->PT-BR (Argos
Translate). Isso não equivale a revisão editorial nem validação científica.
Os campos title_en e summary_en preservam o original para conferência.
"""
import email.utils
import html as htmlmod
import json
import re
import sys
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36"}

BASE = Path(__file__).resolve().parent.parent
SITE_DATA = BASE / "data"

FEEDS = [
    ("NASA", "https://www.nasa.gov/news-release/feed/"),
    ("ESA", "https://www.esa.int/rss/latest-news-homepage.rss"),
    ("ScienceDaily", "https://www.sciencedaily.com/rss/top/science.xml"),
    ("Space.com", "https://www.space.com/feeds/all"),
]

WINDOW_HOURS = 48
MIN_ITEMS = 3
MAX_ITEMS = 5
MAX_PER_SOURCE = 2

# Itens incompatíveis com a linha editorial do portal.
SKIP_TITLE = re.compile(
    r"on this day|puzzler|quiz|crossword|trailer|movie|film|tv show|"
    r"streaming|hollywood|spaceballs|godzilla|celebrity|box office|"
    r"video game|gaming|actor|actress",
    re.I,
)
SKIP_PATH = re.compile(
    r"/(entertainment|space-movies-shows|tv|streaming|video-games?)(/|$)",
    re.I,
)
BAD_SUMMARY = re.compile(
    r"archive submissions index|today.s apod archive|"
    r"follow us|share this|subscribe to|sign up for|"
    r"read more|click here|latest videos from|"
    r"random apod generator|discover the cosmos! each day",
    re.I,
)

# Imagens genéricas (logos, placeholders e imagens vazias). Avalia apenas
# o nome do arquivo, não a URL inteira: "default" pode ser diretório padrão.
GENERIC_IMG = re.compile(
    r"meatball|logo|placeholder|no-image|blank|^default([._-]|$)",
    re.I,
)


def is_generic_image(url):
    try:
        from urllib.parse import unquote, urlparse
        filename = unquote(urlparse(url or "").path.rsplit("/", 1)[-1]).lower()
    except Exception:
        return True
    return bool(GENERIC_IMG.search(filename))

# Ajuste de "quente": descobertas ganham bônus, compras/contratos perdem.
HOT_BONUS = re.compile(r"reveal|discover|unveil|first|solv|find|new structur|breakthrough", re.I)
COLD_PENALTY = re.compile(r"selects.*vendor|awards? contract|procurement", re.I)

# ---------------------------------------------------------------------------
# Tradução automática local EN -> português brasileiro (Argos Translate).
# O modelo roda no GitHub Actions, sem API paga ou chave externa.
# ---------------------------------------------------------------------------
def translate(text):
    if not text:
        return text
    try:
        import argostranslate.translate
        translated = argostranslate.translate.translate(text, "en", "pb").strip()
        return translated or text
    except Exception as exc:
        print(f"  [aviso] tradução local indisponível; mantendo original: {exc}", file=sys.stderr)
        return text


def clean_text(raw):
    txt = htmlmod.unescape(raw or "")
    txt = re.sub(r"<[^>]+>", " ", txt)
    txt = re.sub(r"\s+", " ", txt).strip()
    return txt


def first_sentences(text, max_chars=280, n=2):
    parts = re.split(r"(?<=[.!?])\s+", text)
    out = ""
    for p in parts[:n]:
        if out:
            out += " " + p
        else:
            out = p
        if len(out) >= 160:
            break
    if len(out) > max_chars:
        out = out[: max_chars - 1].rsplit(" ", 1)[0] + "…"
    return out


def fetch_url(url, timeout=30):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read(), r.headers.get("Content-Type", ""), r.status


def head_ok_image(url, timeout=20):
    if is_generic_image(url):
        return False
    try:
        req = urllib.request.Request(url, headers=UA, method="HEAD")
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status == 200 and (r.headers.get("Content-Type", "") or "").startswith("image/")
    except Exception:
        # Alguns CDNs rejeitam HEAD; tenta GET parcial.
        try:
            req = urllib.request.Request(url, headers={**UA, "Range": "bytes=0-1023"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.status in (200, 206) and (r.headers.get("Content-Type", "") or "").startswith("image/")
        except Exception:
            return False


def article_metadata(page_url):
    """Extrai descrição e imagem da página original, sem depender do texto do menu."""
    try:
        body, _, _ = fetch_url(page_url)
        page_html = body.decode("utf-8", "ignore")
    except Exception:
        return {"description": None, "image": None}

    def meta_value(key):
        patterns = [
            rf"""<meta[^>]+(?:name|property)=["']{re.escape(key)}["'][^>]+content=["']([^"']+)""",
            rf"""<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["']{re.escape(key)}["']""",
        ]
        for pattern in patterns:
            match = re.search(pattern, page_html, re.I)
            if match:
                return htmlmod.unescape(match.group(1)).strip()
        return None

    description = (
        meta_value("og:description")
        or meta_value("description")
        or meta_value("twitter:description")
    )
    image = meta_value("og:image") or meta_value("twitter:image")

    if not description or not is_usable_summary(clean_text(description)):
        article_match = re.search(
            r"<(?:article|main)\b[^>]*>(.*?)</(?:article|main)>",
            page_html, re.I | re.S,
        )
        region = article_match.group(1) if article_match else page_html
        paragraphs = re.findall(r"<p\b[^>]*>(.*?)</p>", region, re.I | re.S)
        for paragraph in paragraphs:
            candidate = clean_text(paragraph)
            candidate = re.sub(r"^Explanation:\s*", "", candidate, flags=re.I)
            if is_usable_summary(candidate):
                description = candidate
                break

    return {"description": description, "image": image}


def is_usable_summary(value):
    value = clean_text(value or "")
    return (
        len(value) >= 80
        and not BAD_SUMMARY.search(value)
        and len(value.split()) >= 12
    )


def parse_feed(name, url):
    import xml.etree.ElementTree as ET
    try:
        body, ctype, status = fetch_url(url)
    except Exception as e:
        print(f"  [aviso] feed {name} falhou: {e}", file=sys.stderr)
        return []
    try:
        root = ET.fromstring(body)
    except Exception as e:
        print(f"  [aviso] feed {name} não é XML válido: {e}", file=sys.stderr)
        return []
    ns = {"media": "http://search.yahoo.com/mrss/"}
    items = []
    for it in root.iter("item"):
        title = clean_text(it.findtext("title", ""))
        link = (it.findtext("link", "") or "").strip()
        guid = clean_text(it.findtext("guid", "") or link)
        pub_raw = (it.findtext("pubDate", "") or "").strip()
        try:
            pub = email.utils.parsedate_to_datetime(pub_raw)
            if pub.tzinfo is None:
                pub = pub.replace(tzinfo=timezone.utc)
        except Exception:
            continue
        desc = clean_text(it.findtext("description", ""))
        if not title or not link:
            continue
        img = None
        for m in it.findall("media:content", ns):
            u = m.get("url")
            if u and (m.get("medium") in (None, "image") or (m.get("type") or "").startswith("image/")):
                img = u
                break
        if not img:
            for m in it.findall("media:thumbnail", ns):
                if m.get("url"):
                    img = m.get("url")
                    break
        if not img:
            enc = it.find("enclosure")
            if enc is not None and (enc.get("type") or "").startswith("image/"):
                img = enc.get("url")
        items.append({
            "source": name, "title": title, "link": link, "guid": guid,
            "published_at": pub, "description": desc, "image_feed": img,
        })
    print(f"  feed {name}: {len(items)} itens")
    return items


def load_used_ids():
    used = set()
    used_path = SITE_DATA / "used-sources.json"
    if used_path.exists():
        try:
            for it in json.loads(used_path.read_text(encoding="utf-8")).get("items", []):
                if it.get("id"):
                    used.add(it["id"])
        except Exception as e:
            print(f"  [aviso] used-sources.json ilegível: {e}", file=sys.stderr)
    art_path = SITE_DATA / "articles.json"
    if art_path.exists():
        try:
            for a in json.loads(art_path.read_text(encoding="utf-8")).get("articles", []):
                for k in ("source_url", "url", "link", "guid"):
                    if a.get(k):
                        used.add(a[k])
                if a.get("title"):
                    used.add("title:" + a["title"].strip().lower())
        except Exception as e:
            print(f"  [aviso] articles.json ilegível: {e}", file=sys.stderr)
    # O em-pauta anterior também é lista de usados (não repetir pauta).
    for p in (SITE_DATA / "em-pauta.json",):
        if p.exists():
            try:
                for it in json.loads(p.read_text(encoding="utf-8")).get("items", []):
                    if it.get("source_url"):
                        used.add(it["source_url"])
                    if it.get("title"):
                        used.add("title:" + it["title"].strip().lower())
            except Exception:
                pass
    return used


def main():
    dry = "--dry-run" in sys.argv
    now = datetime.now(timezone.utc)
    cutoff = now - timedelta(hours=WINDOW_HOURS)
    print(f"Em Pauta — execução {now.strftime('%Y-%m-%d %H:%M UTC')} (janela {WINDOW_HOURS}h)")
    used = load_used_ids()
    print(f"  dedupe: {len(used)} ids conhecidos")
    all_items = []
    for name, url in FEEDS:
        all_items.extend(parse_feed(name, url))
    if not all_items:
        print("ERRO: todos os feeds falharam ou retornaram vazios; JSON anterior mantido.", file=sys.stderr)
        return 1
    fresh = [i for i in all_items if i["published_at"] >= cutoff]
    fresh = [i for i in fresh if not SKIP_TITLE.search(i["title"])]
    fresh = [i for i in fresh if i["link"] not in used and i["guid"] not in used
             and ("title:" + i["title"].strip().lower()) not in used]
    fresh = [
        item for item in fresh
        if not SKIP_TITLE.search(item["title"])
        and not SKIP_PATH.search(item["link"])
    ]
    print(f"  candidatos frescos e inéditos: {len(fresh)}")
    # Ranking: mais recente primeiro, com ajuste de "quente" (descoberta
    # sobe, compra/contrato desce); desempate por fonte (NASA/ESA primeiro).
    weight = {"NASA": 0, "ESA": 1, "ScienceDaily": 2, "Space.com": 3}

    def score(it):
        s = it["published_at"]
        if HOT_BONUS.search(it["title"]):
            s += timedelta(hours=4)
        if COLD_PENALTY.search(it["title"]):
            s -= timedelta(hours=12)
        return s

    fresh.sort(key=lambda i: (score(i), -weight.get(i["source"], 9)), reverse=True)

    # Examina candidatos fortes e corrige descrições RSS que são menus,
    # slogans ou texto de navegação, consultando a matéria original.
    usable = []
    for item in fresh[:20]:
        if not is_usable_summary(item["description"]):
            metadata = article_metadata(item["link"])
            if metadata["description"]:
                item["description"] = clean_text(metadata["description"])
            item["page_image"] = metadata["image"]
        if is_usable_summary(item["description"]):
            usable.append(item)
        else:
            print(f"  [aviso] resumo descartado por baixa qualidade: {item['title']}")
    fresh = usable
    chosen, per_source = [], {}
    for it in fresh:
        if len(chosen) >= MAX_ITEMS:
            break
        if per_source.get(it["source"], 0) >= MAX_PER_SOURCE:
            continue
        chosen.append(it)
        per_source[it["source"]] = per_source.get(it["source"], 0) + 1
    if not chosen:
        print("SEM PAUTA NOVA HOJE: nenhum item fresco e inédito. JSON anterior mantido.")
        return 0
    if len(chosen) < MIN_ITEMS:
        print(f"  [aviso] só {len(chosen)} item(ns) forte(s) — mostrando o melhor disponível.")
    out_items = []
    for it in chosen:
        summary_en = first_sentences(it["description"]) if it["description"] else it["title"]
        img = it.get("image_feed") or it.get("page_image")
        if img and not head_ok_image(img):
            print(f"  [aviso] imagem RSS rejeitada ({it['source']}): {img}")
            img = None
        if not img:
            metadata = article_metadata(it["link"])
            candidate_image = metadata["image"]
            if candidate_image and head_ok_image(candidate_image):
                img = candidate_image
            elif candidate_image:
                print(f"  [aviso] imagem OG rejeitada ({it['source']}): {candidate_image}")
        out_items.append({
            "title": translate(it["title"]),
            "title_en": it["title"],
            "summary": translate(summary_en),
            "summary_en": summary_en,
            "source": it["source"],
            "source_url": it["link"],
            "published_at": it["published_at"].astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "image": img,
        })
    payload = {
        "updated": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "items": out_items,
    }
    if dry:
        print(json.dumps(payload, ensure_ascii=False, indent=2))
        return 0
    dest = SITE_DATA / "em-pauta.json"
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"  gravado: {dest}")
    print(f"OK — {len(out_items)} item(ns) em pauta:")
    for it in out_items:
        print(f"  - [{it['source']}] {it['title']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
