#!/usr/bin/env python3
"""Log leve de execuções da automação de conteúdo — Uma Jornada Cósmica.

Uso:
  from runlog import append
  append(ciclo="diario", fontes=[{"nome": "NASA", "status": "ok", "itens": 10}],
         escolhido={"titulo": "...", "fonte": "NASA", "link": "..."},
         slug="meu-slug", motivo=None, erros=[])

Grava uma linha JSON por execução em logs/execucoes.jsonl (ao lado deste
script, em ~/workspace/auto-conteudo/logs/). Cada linha registra: quando,
qual ciclo, quais fontes foram consultadas (e se responderam), qual item
foi escolhido, qual slug foi publicado (ou o motivo de não publicar) e
quais erros aconteceram. O log é só leitura/escrita local; não vai ao repo.
"""
import json
from datetime import datetime, timezone
from pathlib import Path

LOG = Path(__file__).resolve().parent.parent / "logs" / "execucoes.jsonl"


def append(ciclo, fontes=None, escolhido=None, slug=None, motivo=None, erros=None):
    entry = {
        "ts": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "ciclo": ciclo,
        "fontes": fontes or [],
        "escolhido": escolhido,
        "slug": slug,
        "motivo": motivo,
        "erros": erros or [],
    }
    LOG.parent.mkdir(parents=True, exist_ok=True)
    with LOG.open("a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")
    return entry


def ultimas(n=10):
    """Últimas n linhas do log (para conferência manual)."""
    if not LOG.exists():
        return []
    lines = LOG.read_text(encoding="utf-8").splitlines()[-n:]
    return [json.loads(x) for x in lines if x.strip()]
