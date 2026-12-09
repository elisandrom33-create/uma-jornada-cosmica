import crypto from 'node:crypto';

function validarAssinatura(req, secret) {
  const signature = req.headers['x-signature'];
  const requestId = req.headers['x-request-id'];
  const dataId = req.query?.['data.id'];
  if (!signature || !requestId || !dataId || !secret) return false;

  const parts = Object.fromEntries(signature.split(',').map(part => {
    const [key, ...value] = part.trim().split('=');
    return [key, value.join('=')];
  }));
  if (!parts.ts || !parts.v1 || !/^[a-f0-9]{64}$/i.test(parts.v1)) return false;

  const manifest = 'id:' + String(dataId).toLowerCase() + ';request-id:' + requestId + ';ts:' + parts.ts + ';';
  const expected = crypto.createHmac('sha256', secret).update(manifest).digest();
  const received = Buffer.from(parts.v1, 'hex');
  return received.length === expected.length && crypto.timingSafeEqual(expected, received);
}

function sendJson(res, status, payload) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json(payload);
}

/* Link de download do audiolivro completo (MP3, 315 MB, Google Drive).
 * O link vai dentro do e-mail enviado ao assinante; não é exposto no site. */
const AUDIOBOOK_DOWNLOAD_URL = 'https://drive.google.com/uc?id=1RlaY4xPASRw53CDJNdZ70Ku5ftEFPWo4&export=download';

/* Klaviyo: o envio do e-mail é feito por EVENTO, não por envio direto.
 *
 * A API do Klaviyo NÃO tem endpoint para enviar um e-mail a uma pessoa
 * (nem SMTP). O caminho oficial é registrar um evento (Create Event,
 * POST https://a.klaviyo.com/api/events) e deixar um fluxo no painel do
 * Klaviyo disparar o e-mail a partir desse evento. Documentação:
 * https://developers.klaviyo.com/en/docs/guide_to_setting_up_api_based_transactional_events
 * https://developers.klaviyo.com/en/reference/events
 *
 * O QUE AINDA FALTA NO PAINEL (não é código): criar no Klaviyo um fluxo
 * disparado pela métrica "Assinatura confirmada", com um e-mail dizendo que
 * o audiolivro está incluído na assinatura e com o link de download
 * (disponível na propriedade do evento "AudiobookDownloadUrl"). Como o
 * e-mail é a entrega de algo já pago, o ideal é marcar o e-mail do fluxo
 * como transacional no Klaviyo (sujeito a aprovação do Klaviyo, conta paga)
 * para ele chegar mesmo a quem ainda não confirmou a inscrição na lista.
 * Sem esse fluxo, o evento é registrado no Klaviyo, mas nenhum e-mail sai.
 *
 * Chave: variável de ambiente KLAVIYO_API_KEY no Vercel (chave privada da
 * API do Klaviyo). Sem ela, o evento não é enviado e o webhook só loga.
 *
 * Idempotência: o evento usa unique_id fixo por assinatura
 * ("assinatura-confirmada-<preapproval_id>") — o Klaviyo descarta eventos
 * repetidos com o mesmo unique_id para o mesmo perfil e métrica. Quando o
 * Supabase estiver configurado, também registramos o envio na coluna
 * `audiobook_email_sent_at` da tabela `assinantes` (criar com:
 * alter table assinantes add column audiobook_email_sent_at timestamptz;)
 * e pulamos o envio se ela já estiver preenchida. Se a coluna ainda não
 * existir, essas consultas falham silenciosamente (só log) e a proteção
 * fica por conta do unique_id do Klaviyo. */

/* Webhook das assinaturas do Mercado Pago.
 *
 * O Mercado Pago avisa sobre a assinatura (criada, autorizada, pausada,
 * cancelada) com uma notificação contendo id + topic=preapproval. Este
 * endpoint busca o estado atual da assinatura na API do Mercado Pago e, quando
 * o Supabase estiver configurado, registra o assinante na tabela `assinantes`
 * (email, status, preapproval_id). Quando a assinatura está autorizada, ele
 * também dispara o evento "Assinatura confirmada" no Klaviyo, que é o que
 * faz o e-mail do audiolivro sair (ver o bloco do Klaviyo acima).
 *
 * LIGAÇÃO (não é configuração de painel): a URL deste webhook é enviada
 * em cada assinatura criada por api/criar-assinatura.js, no campo
 * `notification_url` da chamada POST /preapproval, com
 * `?source_news=webhooks` para o Mercado Pago usar o formato assinado
 * (x-signature). A configuração de webhooks em "Suas integrações" do
 * painel do Mercado Pago NÃO vale para assinaturas — sem o
 * `notification_url` na criação, nenhuma notificação chega aqui e o
 * assinante nunca é ativado.
 *   https://www.umajornadacosmica.com.br/api/webhook-assinatura?source_news=webhooks
 *
 * O handler usa SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no servidor
 * quando ambas estão disponíveis. Se estiverem ausentes, registra o
 * evento no log, mas não persiste o status do assinante. A chave
 * service_role nunca deve ser exposta no frontend. */

const KLAVIYO_API_URL = 'https://a.klaviyo.com/api/events';
const KLAVIYO_METRIC_NAME = 'Assinatura confirmada';
const KLAVIYO_REVISION = '2025-07-15';

function supabaseHeaders(serviceKey) {
  return {
    apikey: serviceKey,
    Authorization: 'Bearer ' + serviceKey,
    'Content-Type': 'application/json'
  };
}

function supabaseBaseUrl(supabaseUrl) {
  return supabaseUrl.replace(/\/$/, '');
}

/* Verifica no Supabase se o e-mail do audiolivro já foi enviado para este
 * assinante. Devolve true (já enviado), false (ainda não) ou null (não foi
 * possível verificar — ex.: coluna ainda não criada; nesse caso o envio
 * prossegue e a proteção fica por conta do unique_id do Klaviyo). */
async function audiobookEmailAlreadySent(supabaseUrl, serviceKey, email) {
  try {
    const response = await fetch(
      supabaseBaseUrl(supabaseUrl) + '/rest/v1/assinantes?email=eq.' + encodeURIComponent(email) + '&select=audiobook_email_sent_at',
      { headers: supabaseHeaders(serviceKey) }
    );
    if (!response.ok) return null;
    const rows = await response.json();
    const sentAt = Array.isArray(rows) && rows[0] ? rows[0].audiobook_email_sent_at : null;
    return Boolean(sentAt);
  } catch (error) {
    console.error('[webhook-assinatura] Não foi possível verificar envio anterior no Supabase:', error?.message || error);
    return null;
  }
}

/* Registra no Supabase que o e-mail do audiolivro foi enviado. Melhor
 * esforço: se a coluna não existir (ou qualquer outra falha), só loga. */
async function markAudiobookEmailSent(supabaseUrl, serviceKey, email) {
  try {
    const response = await fetch(
      supabaseBaseUrl(supabaseUrl) + '/rest/v1/assinantes?email=eq.' + encodeURIComponent(email),
      {
        method: 'PATCH',
        headers: supabaseHeaders(serviceKey),
        body: JSON.stringify({ audiobook_email_sent_at: new Date().toISOString() })
      }
    );
    if (!response.ok) {
      console.error('[webhook-assinatura] Falha ao registrar envio do audiolivro no Supabase:', response.status, (await response.text()).slice(0, 200));
    }
  } catch (error) {
    console.error('[webhook-assinatura] Falha ao registrar envio do audiolivro no Supabase:', error?.message || error);
  }
}

/* Dispara o evento "Assinatura confirmada" no Klaviyo para o e-mail do
 * assinante. Devolve { sent: true } quando o Klaviyo aceitou o evento (202),
 * ou { sent: false, reason } nos demais casos. Nunca lança exceção e nunca
 * deve quebrar o webhook: qualquer falha aqui é só logada. */
async function sendAudiobookEventToKlaviyo({ email, preapprovalId, supabaseUrl, serviceKey }) {
  const klaviyoKey = process.env.KLAVIYO_API_KEY;
  if (!klaviyoKey) {
    console.log('[webhook-assinatura] KLAVIYO_API_KEY não configurada; evento do audiolivro não enviado (pendente).');
    return { sent: false, reason: 'klaviyo-key-missing' };
  }

  if (supabaseUrl && serviceKey) {
    const alreadySent = await audiobookEmailAlreadySent(supabaseUrl, serviceKey, email);
    if (alreadySent) {
      console.log('[webhook-assinatura] E-mail do audiolivro já enviado para', email, '; pulando.');
      return { sent: false, reason: 'already-sent' };
    }
  }

  try {
    const response = await fetch(KLAVIYO_API_URL, {
      method: 'POST',
      headers: {
        Authorization: 'Klaviyo-API-Key ' + klaviyoKey,
        accept: 'application/json',
        'content-type': 'application/json',
        revision: KLAVIYO_REVISION
      },
      body: JSON.stringify({
        data: {
          type: 'event',
          attributes: {
            properties: {
              AudiobookDownloadUrl: AUDIOBOOK_DOWNLOAD_URL,
              PreapprovalId: preapprovalId,
              Plano: 'Assinatura Uma Jornada Cósmica — R$ 4,90/mês'
            },
            value: 4.9,
            metric: {
              data: {
                type: 'metric',
                attributes: { name: KLAVIYO_METRIC_NAME }
              }
            },
            profile: {
              data: {
                type: 'profile',
                attributes: { email }
              }
            },
            unique_id: 'assinatura-confirmada-' + preapprovalId
          }
        }
      })
    });

    if (response.status !== 202 && response.status !== 200) {
      console.error('[webhook-assinatura] Klaviyo recusou o evento:', response.status, (await response.text()).slice(0, 300));
      return { sent: false, reason: 'klaviyo-rejected' };
    }

    console.log('[webhook-assinatura] Evento "Assinatura confirmada" aceito pelo Klaviyo para', email);
    if (supabaseUrl && serviceKey) {
      await markAudiobookEmailSent(supabaseUrl, serviceKey, email);
    }
    return { sent: true };
  } catch (error) {
    console.error('[webhook-assinatura] Falha de comunicação com o Klaviyo:', error?.message || error);
    return { sent: false, reason: 'klaviyo-error' };
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { error: 'Método não permitido.' });
  }

  const webhookSecret = process.env.MP_WEBHOOK_SECRET;
  if (!webhookSecret) {
    console.error('[webhook-assinatura] MP_WEBHOOK_SECRET ausente; notificação recusada.');
    return sendJson(res, 503, { error: 'Webhook não configurado com segurança.' });
  }
  if (!validarAssinatura(req, webhookSecret)) {
    console.warn('[webhook-assinatura] Notificação recusada: assinatura inválida.');
    return sendJson(res, 401, { error: 'Assinatura do webhook inválida.' });
  }

  const id = req.query?.['data.id'] || req.query?.id || req.body?.id || req.body?.data?.id;
  const topic = req.query?.topic || req.body?.topic || '';
  const type = req.body?.type || '';

  if (!id) {
    return sendJson(res, 400, { error: 'Notificação sem id.' });
  }

  // O Mercado Pago usa "subscription_preapproval" nas notificações atuais
  // de assinatura; "preapproval" também é aceito para integrações legadas.
  // Não tratar o nome atual do evento como tópico desconhecido.
  const acceptedTopics = new Set(['preapproval', 'subscription_preapproval']);
  const receivedTopics = [topic, type].filter(Boolean);
  if (receivedTopics.length && !receivedTopics.some(value => acceptedTopics.has(value))) {
    return sendJson(res, 200, { received: true, ignored: true, topic, type });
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
    const preapprovalId = data.id ? String(data.id) : String(id);
    console.log('[webhook-assinatura] Assinatura', preapprovalId, 'status:', status, 'e-mail:', payerEmail || '(sem e-mail)');

    const supabaseUrl = process.env.SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (supabaseUrl && serviceKey && payerEmail && status) {
      try {
        const upsert = await fetch(supabaseBaseUrl(supabaseUrl) + '/rest/v1/assinantes?on_conflict=email', {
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
            preapproval_id: preapprovalId,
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

    // Assinatura autorizada: dispara o evento do audiolivro no Klaviyo.
    // Qualquer falha aqui é só logada e nunca impede a resposta 200 ao MP.
    let audiobookEmail = 'not-authorized';
    if (status === 'authorized' && payerEmail) {
      const result = await sendAudiobookEventToKlaviyo({
        email: payerEmail,
        preapprovalId,
        supabaseUrl: supabaseUrl && serviceKey ? supabaseUrl : null,
        serviceKey: supabaseUrl && serviceKey ? serviceKey : null
      });
      audiobookEmail = result.sent ? 'sent' : 'skipped:' + result.reason;
    }

    return sendJson(res, 200, { received: true, processed: true, audiobook_email: audiobookEmail });
  } catch (error) {
    console.error('[webhook-assinatura] Falha de comunicação:', error?.message || error);
    return sendJson(res, 200, { received: true, processed: false });
  }
}
