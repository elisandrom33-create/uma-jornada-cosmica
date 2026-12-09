import {
  validarAssinante,
  supabaseServiceHeaders,
  supabaseRestUrl
} from './_lib/assinante.js';

function sendJson(res, status, payload) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('Vary', 'Authorization');
  return res.status(status).json(payload);
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendJson(res, 405, { error: 'Método não permitido.' });
  }

  const slug = typeof req.query?.slug === 'string' ? req.query.slug : '';
  if (!/^[a-z0-9-]{3,120}$/.test(slug)) {
    return sendJson(res, 400, { error: 'Identificador de matéria inválido.' });
  }

  const subscriber = await validarAssinante(req);
  if (!subscriber.ok) {
    return sendJson(res, subscriber.status, { error: subscriber.error });
  }

  try {
    const url = supabaseRestUrl(
      '/rest/v1/conteudos_exclusivos?slug=eq.' + encodeURIComponent(slug) +
      '&select=title,content_html,sources_html&limit=1'
    );
    const response = await fetch(url, { headers: supabaseServiceHeaders() });
    if (!response.ok) {
      console.error('[conteudo-exclusivo] Falha ao buscar matéria:', response.status);
      return sendJson(res, 503, { error: 'Não foi possível carregar esta matéria agora.' });
    }

    const rows = await response.json();
    if (
      !Array.isArray(rows) || !rows.length ||
      typeof rows[0].content_html !== 'string' || !rows[0].content_html.trim()
    ) {
      // Linha existe mas sem texto integral (importação pendente): tratar
      // como não encontrado em vez de entregar uma página vazia ao assinante.
      return sendJson(res, 404, { error: 'Conteúdo exclusivo não encontrado.' });
    }

    return sendJson(res, 200, {
      title: rows[0].title,
      content_html: rows[0].content_html,
      sources_html: rows[0].sources_html
    });
  } catch (error) {
    console.error('[conteudo-exclusivo] Erro:', error?.message || error);
    return sendJson(res, 503, { error: 'Não foi possível carregar esta matéria agora.' });
  }
}
