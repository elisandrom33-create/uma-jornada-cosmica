#!/usr/bin/env python3
"""Fontes expandidas — instituições científicas e universidades para o portal
Uma Jornada Cósmica (FASE 1).

Uso:
  fetch_fontes.py [--dry-run]

Lê SOMENTE os feeds aprovados em PIPELINE.md §1 (verificados ao vivo com
HTTP 200 + XML válido + itens com título/link/data). Lista os itens frescos
(48h) ainda não usados, com título, link, data, fonte, descrição e imagem
quando houver, em ordem de interesse. Não publica nada: a escolha e a
matéria ficam com o ciclo diário (bin/publish_article.py).

Saída: JSON de candidatos no stdout + grava fontes-candidatos.json ao lado
de bin/ + registra a execução em logs/execucoes.jsonl (runlog).

Regras obrigatórias (PIPELINE.md):
- Nunca inventar notícia, fato, número ou data: tudo vem do feed/fonte.
- Nunca adicionar um feed aqui sem verificação ao vivo (HTTP 200 + XML
  válido + itens). Feeds mortos/bloqueados ficam em PIPELINE.md §1 como
  NÃO usar, nunca nesta lista.
- Imagem só entra se responder HTTP 200 e Content-Type image/*.
- Não toca em checkout, preços, sinopse ou textos do livro.
"""
import email.utils
import html as htmlmod
import json
import re
import sys
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from runlog import append as log_append

UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36"}

BASE = Path(__file__).resolve().parent.parent  # ~/workspace/auto-conteudo
SITE_DATA = BASE / "site" / "data"

# SOMENTE feeds aprovados em PIPELINE.md §1 (verificação ao vivo 09/12/2026).
FEEDS = [
    ("ESO Top News", "http://feeds.feedburner.com/EsoTopNews"),
    ("NOIRLab", "https://noirlab.edu/public/news/feed/"),
    ("Nature", "https://www.nature.com/nature.rss"),
    ("Science", "https://www.science.org/rss/news_current.xml"),
    ("MIT News", "https://news.mit.edu/rss/feed"),
    ("Scientific American", "https://www.scientificamerican.com/platform/syndication/rss/"),
    ("Smithsonian Magazine", "https://www.smithsonianmag.com/rss/latest_articles/"),
    ("Harvard Gazette", "https://news.harvard.edu/gazette/feed/"),
    ("Cambridge", "https://www.cam.ac.uk/news/feed"),
    ("NOAA", "https://www.noaa.gov/rss.xml"),
    ("Jornal da Unicamp", "https://www.jornal.unicamp.br/feed/"),
]

WINDOW_HOURS = 48
MAX_ITEMS = 10

SKIP_TITLE = re.compile(r"on this day|puzzler|quiz| crossword|job|vacancy|vacancies", re.I)
HOT_BONUS = re.compile(r"reveal|discover|unveil|first|solv|find|new structur|breakthrough", re.I)
COLD_PENALTY = re.compile(r"selects.*vendor|awards? contract|procurement", re.I)

# Imagens genéricas (logotipos, placeholders) — só no NOME do arquivo, não
# na URL inteira: "default" no caminho é o diretório padrão do Drupal
# (ex.: news.mit.edu/sites/default/files/...) e não indica placeholder.
GENERIC_IMG = re.compile(r"meatball|logo|placeholder|no-image|blank|^default([._-]|$)", re.I)


def is_generic_image(url):
    try:
        from urllib.parse import unquote, urlparse
        name = unquote(urlparse(url or "").path.rsplit("/", 1)[-1]).lower()
    except Exception:
        return True
    return bool(GENERIC_IMG.search(name))


def clean_text(raw):
    txt = htmlmod.unescape(raw or "")
    txt = re.sub(r"<[^>]+>", " ", txt)
    txt = re.sub(r"\s+", " ", txt).strip()
    return txt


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


def _atom_text(entry, tag):
    el = entry.find(f"{{http://www.w3.org/2005/Atom}}{tag}")
    return clean_text(el.text) if el is not None and el.text else ""


def parse_date(raw):
    """ISO-8601 tolerante: Science devolve dc:date com quebras de linha
    (\"2026-12-09\\nT01:25:00\\nZ\"); sem limpar, fromisoformat rejeita e
    o item é descartado. Remove todo o espaço em branco interno."""
    s = "".join((raw or "").split())
    if not s:
        return None
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
    except Exception:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def parse_feed(name, url):
    try:
        body, _, _ = fetch_url(url)
    except Exception as e:
        print(f"  [aviso] feed {name} falhou: {e}", file=sys.stderr)
        return [], {"nome": name, "status": "falha", "itens": 0, "erro": str(e)}
    try:
        root = ET.fromstring(body)
    except Exception as e:
        print(f"  [aviso] feed {name} não é XML válido: {e}", file=sys.stderr)
        return [], {"nome": name, "status": "xml-invalido", "itens": 0, "erro": str(e)}
    ns = {"media": "http://search.yahoo.com/mrss/"}
    items = []
    tag = root.tag.split("}")[-1]
    if tag == "feed":  # Atom
        for en in root.findall("{http://www.w3.org/2005/Atom}entry"):
            title = _atom_text(en, "title")
            link = ""
            for l in en.findall("{http://www.w3.org/2005/Atom}link"):
                if l.get("rel") in (None, "alternate") and l.get("href"):
                    link = l.get("href")
                    break
            guid = _atom_text(en, "id") or link
            pub_raw = _atom_text(en, "published") or _atom_text(en, "updated")
            pub = parse_date(pub_raw)
            if pub is None:
                continue
            desc = _atom_text(en, "summary")
            if not title or not link:
                continue
            items.append({"source": name, "title": title, "link": link, "guid": guid,
                          "published_at": pub, "description": desc, "image_feed": None})
    elif tag == "RDF":  # RSS 1.0 (Nature, Science): itens com namespace
        rns = "http://purl.org/rss/1.0/"
        dcns = "http://purl.org/dc/elements/1.1/"

        def r1(el, t, nsuri=rns):
            v = el.findtext(f"{{{nsuri}}}{t}", "")
            return clean_text(v) if v else ""

        for it in root.findall(f"{{{rns}}}item"):
            title = r1(it, "title")
            link = r1(it, "link")
            guid = link
            pub_raw = r1(it, "date", dcns)
            pub = parse_date(pub_raw)
            if pub is None:
                continue
            desc = r1(it, "description")
            if not title or not link:
                continue
            items.append({"source": name, "title": title, "link": link, "guid": guid,
                          "published_at": pub, "description": desc, "image_feed": None})
    else:  # RSS 2.0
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
            items.append({"source": name, "title": title, "link": link, "guid": guid,
                          "published_at": pub, "description": desc, "image_feed": img})
    print(f"  feed {name}: {len(items)} itens", file=sys.stderr)
    return items, {"nome": name, "status": "ok", "itens": len(items)}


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
    return used


def first_sentences(text, max_chars=280, n=2):
    parts = re.split(r"(?<=[.!?])\s+", text)
    out = ""
    for p in parts[:n]:
        out = (out + " " + p).strip() if out else p
        if len(out) >= 160:
            break
    if len(out) > max_chars:
        out = out[: max_chars - 1].rsplit(" ", 1)[0] + "…"
    return out


def load_top3_pilares():
    """Lê data/desempenho-pilares.json (gerado por bin/pauta_desempenho.py)
    e devolve a lista top3_pilares. Vazio ou ausente -> [] (nada muda)."""
    path = BASE / "data" / "desempenho-pilares.json"
    try:
        top3 = json.loads(path.read_text(encoding="utf-8")).get("top3_pilares") or []
        return [int(p) for p in top3]
    except Exception:
        return []


# Palpite de pilar por expressões regulares no título/descrição — SÓ para
# ordenar candidatos (FASE 2). Nunca vira o "pilar" da matéria: quem
# escreve a matéria atribui o pilar e bin/publish_article.py valida.
# Regex com fronteira de palavra onde o termo curto causaria falso
# positivo por substring ("star" em "start-ups", "gene" em "general",
# "cell" em "excellent", "tempo" em "contemporary").
PALPITE_PILAR = [
    (8, [r"galáx\w*|galax\w*", r"exoplanet\w*", r"estrela\w*", r"\bstars?\b",
         r"nebul\w*", r"telesc\w*", r"\bnasa\b", r"\besa\b", r"astronaut\w*",
         r"missão espacial", r"universo", r"universe", r"astrobiolog\w*",
         r"buraco negro", r"black holes?\b", r"via láctea", r"milky way",
         r"\bcosmos\b", r"cósmic\w*", r"cosmic",
         r"meteor\w*|chuva de meteoros|fireball\w*"]),
    (6, [r"\bdna\b", r"evoluç\w*|evolution\w*",
         r"\bgenes?\b|genétic\w*|genetic\w*|genom\w*",
         r"micróbio\w*|microbe\w*", r"bactéria\w*|bacteria\w*",
         r"origem da vida", r"origin of life", r"\blife\b|\bvida\b",
         r"proteín\w*|protein\w*", r"célula\w*|\bcells?\b"]),
    (3, [r"arqueolog\w*|archaeolog\w*", r"suméria|sumer\w*", r"egito|egypt\w*",
         r"civilização antiga", r"\bancient\b", r"ruínas|\bruins\b",
         r"fóssil\w*|fossil\w*", r"escavação|excavation"]),
    (7, [r"oceano\w*|ocean\w*", r"clima|climate", r"natureza|\bnature\b",
         r"\bmar\b", r"floresta\w*|forest\w*", r"planeta terra", r"coral\w*",
         r"\bgelo\b|\bice\b", r"aquecimento global"]),
    (1, [r"consciência|consciousness", r"\bmente\b|\bmind\b",
         r"cérebro\w*|\bbrain\b", r"percepção|perception",
         r"sonho\w*|\bdreams?\b", r"memória\w*|\bmemory\b"]),
    (2, [r"física|\bphysics\b", r"quântic\w*|quantum",
         r"matemátic\w*|mathematic\w*", r"relatividade|relativity",
         r"espaço-tempo|spacetime", r"\btempo\b", r"partícul\w*|particle\w*",
         r"número\w*|\bnumbers?\b"]),
    (4, [r"mitolog\w*|mytholog\w*", r"\bmitos?\b|\bmyths?\b",
         r"crença\w*|\bbeliefs?\b", r"filosofia|\bphilosophy\b",
         r"religião|\breligion\b", r"\bdeus\w*|\bgods?\b"]),
    (5, [r"tecnolog\w*|technolog\w*",
         r"inteligência artificial|artificial intelligence",
         r"robô\w*|robot\w*", r"computador\w*|computer\w*", r"\binternet\b",
         r"\bsoftware\b", r"algoritmo\w*|algorithm\w*", r"\bchips?\b"]),
]


def palpite_pilar(title, description):
    texto = f"{title} {description}".lower()
    for pilar, padroes in PALPITE_PILAR:
        if any(re.search(p, texto) for p in padroes):
            return pilar
    return None


def main():
    dry = "--dry-run" in sys.argv
    now = datetime.now(timezone.utc)
    cutoff = now - timedelta(hours=WINDOW_HOURS)
    print(f"Fontes expandidas — execução {now.strftime('%Y-%m-%d %H:%M UTC')} (janela {WINDOW_HOURS}h)", file=sys.stderr)
    used = load_used_ids()
    print(f"  dedupe: {len(used)} ids conhecidos", file=sys.stderr)
    all_items, fontes_log, erros = [], [], []
    for name, url in FEEDS:
        items, info = parse_feed(name, url)
        fontes_log.append(info)
        if info["status"] != "ok":
            erros.append(f"{name}: {info.get('erro', info['status'])}")
        all_items.extend(items)
    fresh = [i for i in all_items if i["published_at"] >= cutoff]
    fresh = [i for i in fresh if not SKIP_TITLE.search(i["title"])]
    fresh = [i for i in fresh if i["link"] not in used and i["guid"] not in used
             and ("title:" + i["title"].strip().lower()) not in used]
    print(f"  candidatos frescos e inéditos: {len(fresh)}", file=sys.stderr)

    def score(it):
        s = it["published_at"]
        if HOT_BONUS.search(it["title"]):
            s += timedelta(hours=4)
        if COLD_PENALTY.search(it["title"]):
            s -= timedelta(hours=12)
        return s

    weight = {name: i for i, (name, _) in enumerate(FEEDS)}
    # Regra de pauta por desempenho (FASE 2): entre candidatos
    # igualmente frescos (mesma janela de 6h), os pilares do top 3 do
    # ranking (data/desempenho-pilares.json) ganham prioridade; empate
    # -> frescor. Top 3 vazio ou arquivo ausente: nada muda.
    top3 = load_top3_pilares()
    if top3:
        print(f"  pauta por desempenho: top3 pilares {top3}", file=sys.stderr)

    def bucket6h(it):
        return int(it["published_at"].timestamp()) // (6 * 3600)

    def chave_ordem(it):
        em_top3 = 1 if (palpite_pilar(it["title"], it["description"]) in top3) else 0
        return (bucket6h(it), em_top3, score(it), -weight.get(it["source"], 99))

    fresh.sort(key=chave_ordem, reverse=True)
    chosen = fresh[:MAX_ITEMS]
    out_items = []
    for it in chosen:
        summary = first_sentences(it["description"]) if it["description"] else it["title"]
        img = it.get("image_feed")
        if img and not head_ok_image(img):
            print(f"  [aviso] imagem do feed rejeitada ({it['source']}): {img}", file=sys.stderr)
            img = og_image(it["link"])
            if img and not head_ok_image(img):
                print(f"  [aviso] og:image rejeitada ({it['source']}): {img}", file=sys.stderr)
                img = None
        if not img:
            img = og_image(it["link"])
            if img and not head_ok_image(img):
                img = None
        out_items.append({
            "title": it["title"],
            "summary": summary,
            "source": it["source"],
            "source_url": it["link"],
            "guid": it["guid"],
            "published_at": it["published_at"].astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "image": img,
        })
    payload = {"updated": now.strftime("%Y-%m-%dT%H:%M:%SZ"), "items": out_items}
    if not dry:
        dest = BASE / "fontes-candidatos.json"
        dest.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"  gravado: {dest}", file=sys.stderr)
    log_append(ciclo="fontes-expandidas", fontes=fontes_log,
               escolhido=(out_items[0] if out_items else None),
               motivo=(None if out_items else "sem item fresco e inédito nas fontes expandidas"),
               erros=erros)
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    if not out_items:
        print("SEM CANDIDATO NOVO: nenhum item fresco e inédito nas fontes expandidas.", file=sys.stderr)
        return 2
    print(f"OK — {len(out_items)} candidato(s) nas fontes expandidas.", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
