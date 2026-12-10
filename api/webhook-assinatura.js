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
 * COBERTURA DE EVENTOS (auditoria 09/12/2026 — FASE 4, Lote A):
 *
 *   Notificação                    | Como chega                  | O que o handler faz
 *   -------------------------------|-----------------------------|------------------------------------------------
 *   Assinatura criada (pending)    | topic=preapproval           | Grava o assinante no Supabase (status pending)
 *   Assinatura autorizada          | topic=preapproval           | Status active + evento "Assinatura confirmada"
 *                                  | (status=authorized)         | no Klaviyo (e-mail do audiolivro)
 *   Renovação (cobrança aprovada)  | topic=payment               | Confirma o status active no Supabase
 *                                  | (payment status=approved)   | (a assinatura continua authorized no MP)
 *   Falha de pagamento             | topic=payment               | Status payment_failed + evento "Falha no
 *                                  | (rejected/cancelled/        | pagamento da assinatura" no Klaviyo
 *                                  |  charged_back)              | (e-mail de recuperação — ver abaixo)
 *   Cancelamento                   | topic=preapproval           | Status cancelled no Supabase (acesso revogado)
 *                                  | (status=cancelled)          |
 *   Pausa                          | topic=preapproval           | Status paused no Supabase (acesso suspenso)
 *                                  | (status=paused)             |
 *
 * NÃO TRATADO (só log): cobranças com status pending/in_process
 * (aguardando definição do MP) e refunded (estorno é uma devolução
 * deliberada, não uma falha de cobrança; se for preciso avisar o
 * assinante, criar um fluxo próprio no Klaviyo).
 *
 * O Mercado Pago avisa sobre a assinatura (criada, autorizada, pausada,
 * cancelada) com uma notificação contendo id + topic=preapproval. Este
 * endpoint busca o estado atual da assinatura na API do Mercado Pago e, quando
 * o Supabase estiver configurado, registra o assinante na tabela `assinantes`
 * (email, status, preapproval_id). Quando a assinatura está autorizada, ele
 * também dispara o evento "Assinatura confirmada" no Klaviyo, que é o que
 * faz o e-mail do audiolivro sair (ver o bloco do Klaviyo acima). As
 * cobranças mensais (renovação e falha) chegam no MESMO notification_url
 * com topic=payment e são tratadas pelo ramo de cobrança abaixo.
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

const KLAVIYO_PAYMENT_FAILURE_METRIC_NAME = 'Falha no pagamento da assinatura';

/* Envia um evento genérico (métrica) ao Klaviyo pela API REST
 * (POST https://a.klaviyo.com/api/events), com KLAVIYO_API_KEY do
 * servidor. É o mesmo caminho já usado pelo evento "Assinatura
 * confirmada": a API do Klaviyo não tem endpoint de envio direto de
 * e-mail — o e-mail sai de um fluxo no painel disparado pela métrica.
 * Uma métrica nova é criada automaticamente no Klaviyo na primeira
 * vez que um evento com esse nome chega; o fluxo precisa ser criado
 * no painel (ver o bloco da falha de pagamento abaixo). Devolve
 * { sent: true } quando o Klaviyo aceitou (202) ou { sent: false,
 * reason }. Nunca lança exceção. */
async function sendKlaviyoMetricEvent({ metricName, uniqueId, email, properties, value }) {
  const klaviyoKey = process.env.KLAVIYO_API_KEY;
  if (!klaviyoKey) {
    console.log('[webhook-assinatura] KLAVIYO_API_KEY não configurada; evento "' + metricName + '" não enviado (pendente).');
    return { sent: false, reason: 'klaviyo-key-missing' };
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
            properties: properties || {},
            ...(value !== undefined ? { value } : {}),
            metric: {
              data: {
                type: 'metric',
                attributes: { name: metricName }
              }
            },
            profile: {
              data: {
                type: 'profile',
                attributes: { email }
              }
            },
            unique_id: uniqueId
          }
        }
      })
    });

    if (response.status !== 202 && response.status !== 200) {
      console.error('[webhook-assinatura] Klaviyo recusou o evento "' + metricName + '":', response.status, (await response.text()).slice(0, 300));
      return { sent: false, reason: 'klaviyo-rejected' };
    }

    console.log('[webhook-assinatura] Evento "' + metricName + '" aceito pelo Klaviyo para', email);
    return { sent: true };
  } catch (error) {
    console.error('[webhook-assinatura] Falha de comunicação com o Klaviyo:', error?.message || error);
    return { sent: false, reason: 'klaviyo-error' };
  }
}

/* Busca o assinante pelo e-mail no Supabase. Devolve a linha
 * (email, status, preapproval_id) ou null quando não existe ou não
 * foi possível verificar. Usado pelo ramo de cobrança para NÃO criar
 * linha de assinante a partir de uma notificação de pagamento: só
 * atualizamos quem já é assinante. */
async function findAssinanteByEmail(supabaseUrl, serviceKey, email) {
  try {
    const response = await fetch(
      supabaseBaseUrl(supabaseUrl) + '/rest/v1/assinantes?email=eq.' + encodeURIComponent(email) + '&select=email,status,preapproval_id&limit=1',
      { headers: supabaseHeaders(serviceKey) }
    );
    if (!response.ok) return null;
    const rows = await response.json();
    return Array.isArray(rows) && rows[0] ? rows[0] : null;
  } catch (error) {
    console.error('[webhook-assinatura] Não foi possível buscar assinante no Supabase:', error?.message || error);
    return null;
  }
}

/* Atualiza o status de um assinante existente no Supabase (por
 * e-mail). Melhor esforço: falha só loga. Devolve true quando o
 * Supabase aceitou (2xx). */
async function updateAssinanteStatus(supabaseUrl, serviceKey, email, status) {
  try {
    const response = await fetch(
      supabaseBaseUrl(supabaseUrl) + '/rest/v1/assinantes?email=eq.' + encodeURIComponent(email),
      {
        method: 'PATCH',
        headers: supabaseHeaders(serviceKey),
        body: JSON.stringify({ status, updated_at: new Date().toISOString() })
      }
    );
    if (!response.ok) {
      console.error('[webhook-assinatura] Falha ao atualizar status do assinante no Supabase:', response.status, (await response.text()).slice(0, 200));
      return false;
    }
    return true;
  } catch (error) {
    console.error('[webhook-assinatura] Falha de comunicação com o Supabase:', error?.message || error);
    return false;
  }
}

/* Dispara o evento "Falha no pagamento da assinatura" no Klaviyo.
 *
 * O QUE AINDA FALTA NO PAINEL (não é código): criar no Klaviyo um
 * fluxo disparado pela métrica "Falha no pagamento da assinatura",
 * com um e-mail de recuperação dizendo que a cobrança mensal de
 * R$ 4,90 falhou e como atualizar o meio de pagamento no Mercado
 * Pago (o link de atualização é o do próprio Mercado Pago, na conta
 * do assinante). A métrica é criada automaticamente no Klaviyo na
 * primeira vez que este evento chega; sem o fluxo, o evento é
 * registrado, mas nenhum e-mail sai.
 *
 * Idempotência: unique_id fixo por cobrança
 * ("falha-pagamento-assinatura-<payment_id>") — o Klaviyo descarta
 * eventos repetidos com o mesmo unique_id para o mesmo perfil e
 * métrica, e cada nova tentativa de cobrança tem um payment_id
 * diferente, então uma falha nova no mês seguinte gera um novo
 * evento. */
async function sendPaymentFailureEventToKlaviyo({ email, paymentId, paymentStatus }) {
  return sendKlaviyoMetricEvent({
    metricName: KLAVIYO_PAYMENT_FAILURE_METRIC_NAME,
    uniqueId: 'falha-pagamento-assinatura-' + paymentId,
    email,
    properties: {
      PaymentId: paymentId,
      PaymentStatus: paymentStatus,
      Plano: 'Assinatura Uma Jornada Cósmica — R$ 4,90/mês'
    },
    value: 4.9
  });
}

/* Trata notificações de cobrança da assinatura (topic=payment).
 * O Mercado Pago envia as cobranças mensais para o MESMO
 * notification_url da assinatura. Consulta a cobrança em
 * GET /v1/payments/{id} e age conforme o status:
 * - approved: renovação — confirma o status active do assinante
 *   (só se ele já existir no Supabase; não cria assinante novo).
 * - rejected / cancelled / charged_back: falha de pagamento —
 *   grava status payment_failed e dispara o evento de recuperação
 *   no Klaviyo (ver sendPaymentFailureEventToKlaviyo).
 * - pending / in_process / refunded / outros: só loga; nenhuma
 *   ação. Sempre responde 200 ao Mercado Pago (o erro, se houver,
 *   fica no log e não provoca reenvio em loop). */
async function processPaymentNotification({ id, res }) {
  const token = process.env.MP_ACCESS_TOKEN;
  if (!token) {
    console.error('[webhook-assinatura] MP_ACCESS_TOKEN ausente; cobrança registrada sem consulta.');
    return sendJson(res, 200, { received: true, processed: false });
  }

  try {
    const response = await fetch('https://api.mercadopago.com/v1/payments/' + encodeURIComponent(String(id)), {
      headers: { Authorization: 'Bearer ' + token }
    });
    const raw = await response.text();
    let data;
    try { data = raw ? JSON.parse(raw) : {}; } catch { data = {}; }

    if (!response.ok) {
      console.error('[webhook-assinatura] Falha ao consultar cobrança:', response.status, data.message || data.error || '');
      return sendJson(res, 200, { received: true, processed: false });
    }

    const paymentStatus = typeof data.status === 'string' ? data.status : null;
    const payerEmail = typeof data.payer?.email === 'string' ? data.payer.email.toLowerCase()
      : (typeof data.payer_email === 'string' ? data.payer_email.toLowerCase() : null);
    const paymentId = data.id ? String(data.id) : String(id);
    console.log('[webhook-assinatura] Cobrança', paymentId, 'status:', paymentStatus, 'e-mail:', payerEmail || '(sem e-mail)');

    const supabaseUrl = process.env.SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const supabaseReady = Boolean(supabaseUrl && serviceKey);

    if (paymentStatus === 'approved' && payerEmail) {
      if (supabaseReady) {
        const existing = await findAssinanteByEmail(supabaseUrl, serviceKey, payerEmail);
        if (existing) {
          await updateAssinanteStatus(supabaseUrl, serviceKey, payerEmail, 'active');
          console.log('[webhook-assinatura] Renovação confirmada para', payerEmail, '(cobrança', paymentId + ').');
          return sendJson(res, 200, { received: true, processed: true, payment_status: paymentStatus, renewal: true });
        }
        console.log('[webhook-assinatura] Cobrança aprovada sem assinante cadastrado:', payerEmail, '; nada a atualizar.');
      } else {
        console.log('[webhook-assinatura] Supabase não configurado; renovação não registrada (pendente).');
      }
      return sendJson(res, 200, { received: true, processed: true, payment_status: paymentStatus, renewal: false });
    }

    if ((paymentStatus === 'rejected' || paymentStatus === 'cancelled' || paymentStatus === 'charged_back') && payerEmail) {
      let recoveryEmail = 'not-subscriber';
      if (supabaseReady) {
        const existing = await findAssinanteByEmail(supabaseUrl, serviceKey, payerEmail);
        if (existing) {
          await updateAssinanteStatus(supabaseUrl, serviceKey, payerEmail, 'payment_failed');
          console.log('[webhook-assinatura] Falha de pagamento registrada para', payerEmail, '(cobrança', paymentId + ').');
          recoveryEmail = 'pending';
        } else {
          console.log('[webhook-assinatura] Falha de pagamento sem assinante cadastrado:', payerEmail, '; status não gravado.');
        }
      } else {
        console.log('[webhook-assinatura] Supabase não configurado; falha de pagamento não registrada (pendente).');
      }
      const result = await sendPaymentFailureEventToKlaviyo({ email: payerEmail, paymentId, paymentStatus });
      recoveryEmail = result.sent ? 'sent' : recoveryEmail + ':' + result.reason;
      return sendJson(res, 200, { received: true, processed: true, payment_status: paymentStatus, recovery_email: recoveryEmail });
    }

    console.log('[webhook-assinatura] Cobrança com status', paymentStatus, '— nenhuma ação (aguardando definição do Mercado Pago).');
    return sendJson(res, 200, { received: true, processed: true, payment_status: paymentStatus });
  } catch (error) {
    console.error('[webhook-assinatura] Falha de comunicação (cobrança):', error?.message || error);
    return sendJson(res, 200, { received: true, processed: false });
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

  const receivedTopics = [topic, type].filter(Boolean);

  // Cobranças da assinatura (renovação / falha) chegam com
  // topic=payment no mesmo notification_url. Tratadas no ramo
  // próprio, antes do filtro de tópicos de assinatura.
  if (receivedTopics.includes('payment')) {
    return processPaymentNotification({ id, res });
  }

  // O Mercado Pago usa "subscription_preapproval" nas notificações atuais
  // de assinatura; "preapproval" também é aceito para integrações legadas.
  // Não tratar o nome atual do evento como tópico desconhecido.
  const acceptedTopics = new Set(['preapproval', 'subscription_preapproval']);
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

    // Cancelamento e pausa: o upsert acima já grava o status
    // ('cancelled' / 'paused') no Supabase — e como a validação de
    // assinante exige status active, o acesso ao conteúdo exclusivo
    // é revogado (cancelamento) ou suspenso (pausa) na hora. O log
    // explícito aqui é para o cancelamento/pausa não passar batido
    // no meio das demais notificações.
    if (status === 'cancelled') {
      console.log('[webhook-assinatura] Assinatura cancelada:', preapprovalId, '— acesso ao conteúdo exclusivo revogado (status gravado como cancelled).');
    } else if (status === 'paused') {
      console.log('[webhook-assinatura] Assinatura pausada:', preapprovalId, '— acesso suspenso enquanto pausada (status gravado como paused).');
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

    return sendJson(res, 200, { received: true, processed: true, subscription_status: status, audiobook_email: audiobookEmail });
  } catch (error) {
    console.error('[webhook-assinatura] Falha de comunicação:', error?.message || error);
    return sendJson(res, 200, { received: true, processed: false });
  }
}
