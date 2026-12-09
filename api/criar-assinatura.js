import crypto from 'node:crypto';

function sendJson(res, status, payload) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json(payload);
}

/* Cria a assinatura mensal (R$ 4,90) no Mercado Pago e devolve o link do
 * checkout (init_point). Usa o mesmo token da venda do livro
 * (MP_ACCESS_TOKEN, variável de ambiente do Vercel).
 *
 * Modelo sem plano associado: a assinatura é criada com status "pending" e
 * o assinante escolhe o meio de pagamento no checkout do Mercado Pago
 * (cartão, Pix e demais meios habilitados na conta). Documentação:
 * POST https://api.mercadopago.com/preapproval
 *   reason, external_reference, payer_email, auto_recurring, back_url. */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { error: 'Método não permitido.' });
  }

  const token = process.env.MP_ACCESS_TOKEN;
  if (!token) {
    return sendJson(res, 503, { error: 'A integração de pagamento ainda não está configurada. Entre em contato com o suporte.' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = null; }
  }

  const nome = typeof body?.nome === 'string' ? body.nome.trim() : '';
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';

  if (nome.length < 2 || nome.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 150) {
    return sendJson(res, 400, { error: 'Informe um nome e um e-mail válidos.' });
  }

  const externalReference = 'ASSINATURA-' + crypto.randomUUID();

  try {
    const response = await fetch('https://api.mercadopago.com/preapproval', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        'X-Idempotency-Key': externalReference
      },
      body: JSON.stringify({
        reason: 'Assinatura Uma Jornada Cósmica — R$ 4,90/mês',
        external_reference: externalReference,
        payer_email: email,
        auto_recurring: {
          frequency: 1,
          frequency_type: 'months',
          transaction_amount: 4.90,
          currency_id: 'BRL'
        },
        back_url: 'https://www.umajornadacosmica.com.br/assinatura.html?assinatura=concluida',
        /* Correção (09/12/2026): o Mercado Pago NÃO permite configurar
         * webhooks de assinatura no painel ("Suas integrações" não vale
         * para assinaturas) — a notificação precisa ser indicada aqui, na
         * criação. Sem `notification_url`, o webhook nunca é chamado e o
         * assinante nunca é ativado no Supabase. O `?source_news=webhooks`
         * força o formato assinado (x-signature), que o webhook valida. */
        notification_url: 'https://www.umajornadacosmica.com.br/api/webhook-assinatura?source_news=webhooks',
        status: 'pending'
      })
    });

    const raw = await response.text();
    let data;
    try { data = raw ? JSON.parse(raw) : {}; } catch { data = {}; }

    if (!response.ok) {
      console.error('[criar-assinatura] Mercado Pago recusou a solicitação:', response.status, data.message || data.error || 'resposta não detalhada');
      return sendJson(res, 502, { error: 'O Mercado Pago não conseguiu iniciar a assinatura. Confira os dados e tente novamente.' });
    }

    if (!data.init_point) {
      console.error('[criar-assinatura] Resposta sem link de checkout.');
      return sendJson(res, 502, { error: 'O Mercado Pago não retornou o link de pagamento. Tente novamente mais tarde.' });
    }

    return sendJson(res, 200, {
      init_point: data.init_point,
      preapproval_id: data.id ? String(data.id) : null
    });
  } catch (error) {
    console.error('[criar-assinatura] Falha de comunicação:', error?.message || error);
    return sendJson(res, 502, { error: 'Não foi possível comunicar com o serviço de pagamento. Tente novamente em instantes.' });
  }
}
