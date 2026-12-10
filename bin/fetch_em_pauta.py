#!/usr/bin/env python3
"""Em Pauta — notícias quentes de ciência/espaço/história para o portal
Uma Jornada Cósmica.

Uso:
  fetch_em_pauta.py [--dry-run]

Busca os feeds RSS verificados (NASA news-release, ESA, ScienceDaily,
Space.com), escolhe de 3 a 5 itens mais quentes das últimas 48h, faz dedupe
contra data/used-sources.json, data/articles.json e o em-pauta.json anterior
(por guid/link) e grava data/em-pauta.json em:
  - ~/workspace/redesign-meta/staging/data/em-pauta.json
  - ~/workspace/auto-conteudo/site/data/em-pauta.json  (espelho)

Regras obrigatórias (PIPELINE.md):
- Nunca inventar notícia, fato, número ou data: tudo vem do feed/fonte.
- Se não houver item forte no dia, mostrar o melhor disponível.
- Se todos os feeds falharem ou não houver item novo utilizável, NÃO
  sobrescrever o JSON anterior e reportar "sem pauta nova hoje".
- Imagem só entra se responder HTTP 200 e Content-Type image/*.
- Não toca em checkout, preços, sinopse ou textos do livro.

Resumo em pt-BR: o script traduz a descrição da fonte com um glossário
curado EN->PT (frases mais longas primeiro). A tradução automática é um
rascunho: o cron diário instrui o agente executor a conferir cada resumo
e título contra a descrição original da fonte (campo summary_en) e
corrigir antes do push. Nunca publicar sem essa conferência.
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

BASE = Path(__file__).resolve().parent.parent  # ~/workspace/auto-conteudo
STAGING = Path.home() / "workspace" / "redesign-meta" / "staging"
SITE_DATA = BASE / "site" / "data"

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

# Padrões de itens de preenchimento (não são notícia quente).
SKIP_TITLE = re.compile(r"on this day|puzzler|quiz| crossword", re.I)

# Imagens genéricas (logotipos, placeholders) — só no NOME do arquivo, não
# na URL inteira: "default" no caminho é o diretório padrão do Drupal
# (ex.: news.mit.edu/sites/default/files/...) e não indica placeholder.
# (Correção FASE 1, 09/12/2026: o filtro antigo rejeitava qualquer URL com
# "default", o que barrava todas as imagens do MIT News.)
GENERIC_IMG = re.compile(r"meatball|logo|placeholder|no-image|blank|^default([._-]|$)", re.I)


def is_generic_image(url):
    try:
        from urllib.parse import unquote, urlparse
        name = unquote(urlparse(url or "").path.rsplit("/", 1)[-1]).lower()
    except Exception:
        return True
    return bool(GENERIC_IMG.search(name))

# Ajuste de "quente": descobertas ganham bônus, compras/contratos perdem.
HOT_BONUS = re.compile(r"reveal|discover|unveil|first|solv|find|new structur|breakthrough", re.I)
COLD_PENALTY = re.compile(r"selects.*vendor|awards? contract|procurement", re.I)

# ---------------------------------------------------------------------------
# Tradução EN -> PT por glossário (rascunho; conferência humana no cron).
# Frases mais longas primeiro; o que não está no glossário fica em inglês
# para o agente executor corrigir — nunca inventar tradução.
# ---------------------------------------------------------------------------
GLOSSARY = [
    ("solar system", "Sistema Solar"), ("Solar System", "Sistema Solar"),
    ("space telescope", "telescópio espacial"),
    ("black hole", "buraco negro"), ("black holes", "buracos negros"),
    ("alien life", "vida alienígena"), ("dark matter", "matéria escura"),
    ("Milky Way", "Via Láctea"), ("outer space", "espaço sideral"),
    ("space station", "estação espacial"), ("International Space Station", "Estação Espacial Internacional"),
    ("climate change", "mudança climática"),
    ("artificial intelligence", "inteligência artificial"),
    ("ice age", "era do gelo"), ("deep space", "espaço profundo"),
    ("new study", "novo estudo"), ("new research", "nova pesquisa"),
    ("researchers", "pesquisadores"), ("researcher", "pesquisador"),
    ("scientists", "cientistas"), ("scientist", "cientista"),
    ("astronomers", "astrônomos"), ("astronomer", "astrônomo"),
    ("discovery", "descoberta"), ("discoveries", "descobertas"),
    ("discovered", "descoberto"), ("discover", "descobrir"),
    ("reveals", "revela"), ("reveal", "revelam"), ("revealed", "revelou"),
    ("shows", "mostra"), ("show", "mostram"), ("found", "encontrado"),
    ("first images", "primeiras imagens"), ("first image", "primeira imagem"),
    ("images", "imagens"), ("image", "imagem"), ("photos", "fotos"),
    ("telescope", "telescópio"), ("telescopes", "telescópios"),
    ("spacecraft", "espaçonave"), ("space", "espaço"),
    ("mission", "missão"), ("missions", "missões"),
    ("launch", "lançamento"), ("launched", "lançado"),
    ("orbit", "órbita"), ("orbital", "orbital"),
    ("galaxy", "galáxia"), ("galaxies", "galáxias"),
    ("stars", "estrelas"), ("star", "estrela"),
    ("planet", "planeta"), ("planets", "planetas"),
    ("exoplanet", "exoplaneta"), ("exoplanets", "exoplanetas"),
    ("asteroid", "asteroide"), ("asteroids", "asteroides"),
    ("comet", "cometa"), ("meteor", "meteoro"),
    ("Sun", "Sol"), ("Moon", "Lua"), ("Earth", "Terra"),
    ("Mars", "Marte"), ("Venus", "Vênus"), ("Jupiter", "Júpiter"),
    ("Saturn", "Saturno"), ("Neptune", "Netuno"), ("Uranus", "Urano"),
    ("moon", "lua"), ("moons", "luas"),
    ("ocean", "oceano"), ("oceans", "oceanos"),
    ("life", "vida"), ("living", "vivo"),
    ("water", "água"), ("ice", "gelo"), ("rock", "rocha"),
    ("surface", "superfície"), ("atmosphere", "atmosfera"),
    ("universe", "universo"), ("cosmos", "cosmos"),
    ("light", "luz"), ("years", "anos"), ("year", "ano"),
    ("months", "meses"), ("month", "mês"), ("days", "dias"), ("day", "dia"),
    ("billion", "bilhão"), ("million", "milhão"),
    ("more than", "mais de"), ("less than", "menos de"),
    ("could", "poderia"), ("may", "pode"), ("might", "pode"),
    ("new", "novo"), ("old", "antigo"), ("big", "grande"),
    ("small", "pequeno"), ("large", "grande"), ("tiny", "minúsculo"),
    ("hot", "quente"), ("cold", "frio"),
    ("contains", "contém"), ("contain", "contêm"),
    ("helps", "ajuda"), ("help", "ajudar"),
    ("study", "estudo"), ("studies", "estudos"),
    ("data", "dados"), ("evidence", "evidências"),
    ("theory", "teoria"), ("model", "modelo"),
    ("history", "história"), ("ancient", "antigo"),
    ("human", "humano"), ("humans", "humanos"),
    ("brain", "cérebro"), ("body", "corpo"),
    ("energy", "energia"), ("power", "energia"),
    ("time", "tempo"), ("times", "vezes"),
    ("earth", "Terra"), ("sun", "Sol"), ("moon", "Lua"),
]


def translate(text):
    """Tradução por glossário, frase mais longa primeiro. Mantém o resto."""
    out = text
    for en, pt in sorted(GLOSSARY, key=lambda p: -len(p[0])):
        # Substitui só palavras/frases inteiras, preservando maiúscula inicial.
        def repl(m, pt=pt):
            w = m.group(0)
            if w[:1].isupper():
                return pt[:1].upper() + pt[1:]
            return pt
        out = re.sub(r"\b" + re.escape(en) + r"\b", repl, out, flags=re.I)
    return out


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


def og_image(page_url):
    try:
        body, _, _ = fetch_url(page_url)
        html = body.decode("utf-8", "ignore")
        m = re.search(r'<meta[^>]+property=["\']og:image["\'][^>]+content=["\']([^"\']+)', html)
        if not m:
            m = re.search(r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+property=["\']og:image', html)
        return m.group(1) if m else None
    except Exception:
        return None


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
    for p in (STAGING / "data" / "em-pauta.json", SITE_DATA / "em-pauta.json"):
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
    fresh = [i for i in all_items if i["published_at"] >= cutoff]
    fresh = [i for i in fresh if not SKIP_TITLE.search(i["title"])]
    fresh = [i for i in fresh if i["link"] not in used and i["guid"] not in used
             and ("title:" + i["title"].strip().lower()) not in used]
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
        return 2
    if len(chosen) < MIN_ITEMS:
        print(f"  [aviso] só {len(chosen)} item(ns) forte(s) — mostrando o melhor disponível.")
    out_items = []
    for it in chosen:
        summary_en = first_sentences(it["description"]) if it["description"] else it["title"]
        img = it.get("image_feed")
        if not img:
            img = og_image(it["link"])
        if img and not head_ok_image(img):
            print(f"  [aviso] imagem rejeitada ({it['source']}): {img}")
            img = None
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
    for dest in (STAGING / "data" / "em-pauta.json", SITE_DATA / "em-pauta.json"):
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"  gravado: {dest}")
    print(f"OK — {len(out_items)} item(ns) em pauta:")
    for it in out_items:
        print(f"  - [{it['source']}] {it['title']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
