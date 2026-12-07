function sendJson(res, status, payload) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json(payload);
}

/* Webhook das assinaturas do Mercado Pago.
 *
 * O Mercado Pago avisa sobre a assinatura (criada, autorizada, pausada,
 * cancelada) com uma notificação contendo id + topic=preapproval. Este
 * endpoint busca o estado atual da assinatura na API do Mercado Pago e,
 * quando o Supabase estiver configurado, registra o assinante na tabela
 * `assinantes` (email, status, preapproval_id).
 *
 * LIGAÇÃO (passo no painel do Mercado Pago, não é código): cadastrar
 * esta URL como notificação/webhook da conta vendedora:
 *   https://umajornadacosmica.com.br/api/webhook-assinatura
 *
 * SUPABASE (passo posterior): definir no Vercel as variáveis
 *   SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY (chave secreta, só no
 *   servidor — nunca no frontend) e criar a tabela `assinantes`
 *   (email único, status, preapproval_id). Sem essas variáveis, o
 *   webhook só registra o evento no log e responde 200. */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { error: 'Método não permitido.' });
  }

  const id = req.query?.id || req.body?.id || req.body?.data?.id;
  const topic = req.query?.topic || req.body?.topic || req.body?.type;
  const type = req.body?.type;

  if (!id) {
    return sendJson(res, 400, { error: 'Notificação sem id.' });
  }

  // Só nos interessa a assinatura em si; outros tópicos são confirmados e ignorados.
  if (topic && topic !== 'preapproval' && type !== 'preapproval') {
    return sendJson(res, 200, { received: true, ignored: true });
  }

  const token = process.env.MP_ACCESS_TOKEN;
  if (!token) {
    console.error('[webhook-assinatura] MP_ACCESS_TOKEN ausente; evento registrado sem consulta.');
    return sendJson(res, 200, { received: true, processed: false });
  }

  try {
    const response = await fetch('https://api.mercadopago.com/preapproval/' + encodeURIComponent(String(id)), {
      headers: { Authorization: 'Bearer ' + token }
    });
    const raw = await response.text();
    let data;
    try { data = raw ? JSON.parse(raw) : {}; } catch { data = {}; }

    if (!response.ok) {
      console.error('[webhook-assinatura] Falha ao consultar assinatura:', response.status, data.message || data.error || '');
      return sendJson(res, 200, { received: true, processed: false });
    }

    const payerEmail = typeof data.payer_email === 'string' ? data.payer_email.toLowerCase() : null;
    const status = typeof data.status === 'string' ? data.status : null;
    console.log('[webhook-assinatura] Assinatura', String(data.id || id), 'status:', status, 'e-mail:', payerEmail || '(sem e-mail)');

    const supabaseUrl = process.env.SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (supabaseUrl && serviceKey && payerEmail && status) {
      try {
        const upsert = await fetch(supabaseUrl.replace(/\/$/, '') + '/rest/v1/assinantes?on_conflict=email', {
          method: 'POST',
          headers: {
            apikey: serviceKey,
            Authorization: 'Bearer ' + serviceKey,
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates'
          },
          body: JSON.stringify({
            email: payerEmail,
            status: status === 'authorized' ? 'active' : status,
            preapproval_id: data.id ? String(data.id) : String(id),
            updated_at: new Date().toISOString()
          })
        });
        if (!upsert.ok) {
          console.error('[webhook-assinatura] Falha ao gravar assinante no Supabase:', upsert.status, (await upsert.text()).slice(0, 200));
        }
      } catch (error) {
        console.error('[webhook-assinatura] Falha de comunicação com o Supabase:', error?.message || error);
      }
    } else {
      console.log('[webhook-assinatura] Supabase não configurado; assinante não gravado (pendente).');
    }

    return sendJson(res, 200, { received: true, processed: true });
  } catch (error) {
    console.error('[webhook-assinatura] Falha de comunicação:', error?.message || error);
    return sendJson(res, 200, { received: true, processed: false });
  }
}
