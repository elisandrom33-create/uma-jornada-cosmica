import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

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
 * O link vai dentro do e-mail enviado ao comprador; não é exposto no site. */
const AUDIOLIVRO_URL = 'https://drive.google.com/uc?id=1RlaY4xPASRw53CDJNdZ70Ku5ftEFPWo4&export=download';

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

/* Entrega do pacote (livro PDF + audiolivro) — MESMA lógica de
 * api/status-pix-bundle.js (entregarBundle), copiada para cá para que o
 * webhook entregue sem depender da consulta de status do comprador.
 * Ledger idempotente na tabela `entregas_bundle` por payment_id:
 * 'enviado' não reenvia; 'enviando' recente (< 5 min) não duplica;
 * falha grava status 'falhou' com o erro antes de propagar. */
async function entregarBundle({ supabase, bucket, paymentId, nome, email, resendKey }) {
  const { data: existing, error: readError } = await supabase
    .from('entregas_bundle')
    .select('status, updated_at')
    .eq('payment_id', paymentId)
    .maybeSingle();
  if (readError) throw readError;

  if (existing?.status === 'enviado') return 'enviado';
  if (existing?.status === 'enviando' && existing.updated_at &&
      Date.now() - new Date(existing.updated_at).getTime() < 5 * 60 * 1000) {
    return 'enviando';
  }

  const now = new Date().toISOString();
  if (!existing) {
    const { error } = await supabase.from('entregas_bundle').insert({
      payment_id: paymentId, email, nome, status: 'enviando', created_at: now, updated_at: now
    });
    if (error) {
      if (error.code === '23505') return 'enviando';
      throw error;
    }
  } else {
    let update = supabase.from('entregas_bundle').update({
      email, nome, status: 'enviando', erro: null, updated_at: now
    }).eq('payment_id', paymentId);

    if (existing.status === 'enviando') {
      update = update.lt('updated_at', new Date(Date.now() - 5 * 60 * 1000).toISOString());
    } else {
      update = update.eq('status', 'falhou');
    }

    const { data, error } = await update.select('payment_id');
    if (error) throw error;
    if (!data?.length) return 'enviando';
  }

  try {
    const { data: file, error: downloadError } = await supabase.storage.from(bucket).download('umajornadacosmicalivro.pdf');
    if (downloadError || !file) throw new Error('Não foi possível baixar o PDF do armazenamento.');
    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.subarray(0, 5).toString() !== '%PDF-') throw new Error('O arquivo armazenado não é um PDF válido.');

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + resendKey,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'bundle-' + paymentId
      },
      body: JSON.stringify({
        from: 'Uma Jornada Cósmica <contato@umajornadacosmica.com.br>',
        to: [email],
        subject: 'Seu livro e audiolivro Uma Jornada Cósmica chegaram!',
        html: '<div style="font-family:Arial,sans-serif;color:#172033"><h2>Olá, ' + escapeHtml(nome) + '!</h2><p>Seu pagamento foi confirmado.</p><p>Obrigado por adquirir <strong>Uma Jornada Cósmica</strong>.</p><p>Seu livro digital está em anexo.</p><p>Para baixar o audiolivro completo (5h28m), acesse: <a href="' + AUDIOLIVRO_URL + '">Baixar o audiolivro</a></p><p>Como o arquivo tem mais de 100 MB, o Google Drive mostra uma página de aviso antes do download — é só confirmar para baixar.</p><p>Boa leitura e boa escuta!</p></div>',
        attachments: [{ filename: 'Uma_Jornada_Cosmica.pdf', content: buffer.toString('base64') }]
      })
    });

    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.message || 'Falha no envio do e-mail.');

    const sentAt = new Date().toISOString();
    const { error } = await supabase.from('entregas_bundle').update({
      status: 'enviado', erro: null, sent_at: sentAt, updated_at: sentAt
    }).eq('payment_id', paymentId);
    if (error) throw error;
    console.log('[webhook-pagamento] Entrega do pacote concluída:', paymentId);
    return 'enviado';
  } catch (error) {
    await supabase.from('entregas_bundle').update({
      status: 'falhou', erro: String(error.message).slice(0, 1000), updated_at: new Date().toISOString()
    }).eq('payment_id', paymentId);
    throw error;
  }
}

/* Entrega do audiolivro — MESMA lógica de
 * api/status-pix-audiolivro.js (entregarAudiolivro), copiada para cá
 * para que o webhook entregue sem depender da consulta de status do
 * comprador. Ledger idempotente na tabela `entregas_audiolivro` por
 * payment_id: 'enviado' não reenvia; 'enviando' recente (< 5 min) não
 * duplica; falha grava status 'falhou' com o erro antes de propagar. */
async function entregarAudiolivro({ supabase, paymentId, nome, email, resendKey }) {
  const { data: existing, error: readError } = await supabase
    .from('entregas_audiolivro')
    .select('status, updated_at')
    .eq('payment_id', paymentId)
    .maybeSingle();
  if (readError) throw readError;

  if (existing?.status === 'enviado') return 'enviado';
  if (existing?.status === 'enviando' && existing.updated_at &&
      Date.now() - new Date(existing.updated_at).getTime() < 5 * 60 * 1000) {
    return 'enviando';
  }

  const now = new Date().toISOString();
  if (!existing) {
    const { error } = await supabase.from('entregas_audiolivro').insert({
      payment_id: paymentId, email, nome, status: 'enviando', created_at: now, updated_at: now
    });
    if (error) {
      if (error.code === '23505') return 'enviando';
      throw error;
    }
  } else {
    let update = supabase.from('entregas_audiolivro').update({
      email, nome, status: 'enviando', erro: null, updated_at: now
    }).eq('payment_id', paymentId);

    if (existing.status === 'enviando') {
      update = update.lt('updated_at', new Date(Date.now() - 5 * 60 * 1000).toISOString());
    } else {
      update = update.eq('status', 'falhou');
    }

    const { data, error } = await update.select('payment_id');
    if (error) throw error;
    if (!data?.length) return 'enviando';
  }

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + resendKey,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'audiolivro-' + paymentId
      },
      body: JSON.stringify({
        from: 'Uma Jornada Cósmica <contato@umajornadacosmica.com.br>',
        to: [email],
        subject: 'Seu audiolivro Uma Jornada Cósmica chegou!',
        html: '<div style="font-family:Arial,sans-serif;color:#172033"><h2>Olá, ' + escapeHtml(nome) + '!</h2><p>Seu pagamento foi confirmado.</p><p>Obrigado por adquirir o audiolivro de <strong>Uma Jornada Cósmica</strong>.</p><p>Para baixar o audiolivro completo (5h28m), acesse: <a href="' + AUDIOLIVRO_URL + '">Baixar o audiolivro</a></p><p>Como o arquivo tem mais de 100 MB, o Google Drive mostra uma página de aviso antes do download — é só confirmar para baixar.</p><p>Boa escuta!</p></div>'
      })
    });

    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.message || 'Falha no envio do e-mail.');

    const sentAt = new Date().toISOString();
    const { error } = await supabase.from('entregas_audiolivro').update({
      status: 'enviado', erro: null, sent_at: sentAt, updated_at: sentAt
    }).eq('payment_id', paymentId);
    if (error) throw error;
    console.log('[webhook-pagamento] Entrega do audiolivro concluída:', paymentId);
    return 'enviado';
  } catch (error) {
    await supabase.from('entregas_audiolivro').update({
      status: 'falhou', erro: String(error.message).slice(0, 1000), updated_at: new Date().toISOString()
    }).eq('payment_id', paymentId);
    throw error;
  }
}

/* Produtos atendidos por este webhook único, por ?produto=.
 * O Mercado Pago envia a notificação para a URL registrada no
 * `notification_url` de cada pagamento (api/criar-pix-bundle.js e
 * api/criar-pix-audiolivro.js), com `?produto=<produto>&source_news=webhooks`. */
const PRODUTOS = {
  bundle: {
    prefixo: 'BUNDLE-', valor: 19.90, metadata: 'bundle_livro_audiolivro',
    entregar: entregarBundle, rotulo: 'pacote'
  },
  audiolivro: {
    prefixo: 'AUDIOLIVRO-', valor: 9.90, metadata: 'audiolivro',
    entregar: entregarAudiolivro, rotulo: 'audiolivro'
  }
};

/* Webhook único dos pagamentos Pix do pacote (R$ 19,90) e do audiolivro
 * avulso (R$ 9,90) do Mercado Pago.
 *
 * POR QUE UM SÓ ARQUIVO: o plano Hobby do Vercel permite no máximo 12
 * funções serverless por deploy. Dois webhooks separados (bundle +
 * audiolivro) somavam 13 funções no total e o deploy falhava com
 * `exceeded_serverless_functions_per_deployment`. Este arquivo único
 * atende os dois produtos (despacho por ?produto=) e mantém o total em
 * 12. Não criar um segundo webhook de pagamento sem antes consolidar
 * outra função.
 *
 * LIGAÇÃO (não é configuração de painel): a URL deste webhook é enviada
 * em cada pagamento criado por api/criar-pix-bundle.js e
 * api/criar-pix-audiolivro.js, no campo `notification_url` da chamada
 * POST /v1/payments, com `?source_news=webhooks` para o Mercado Pago
 * usar o formato assinado (x-signature).
 *   https://www.umajornadacosmica.com.br/api/webhook-pagamento?produto=bundle&source_news=webhooks
 *   https://www.umajornadacosmica.com.br/api/webhook-pagamento?produto=audiolivro&source_news=webhooks
 *
 * FLUXO: valida a assinatura HMAC (mesmo padrão de
 * api/webhook-assinatura.js), consulta o pagamento em
 * GET /v1/payments/{id} e, quando aprovado e pertencente ao produto
 * indicado (external_reference com o prefixo certo, valor em BRL e
 * metadata.produto certo), executa a MESMA entrega dos endpoints de
 * status (e-mail via Resend + ledger idempotente). Pagamentos de outro
 * produto, com outro valor ou outro metadata são ignorados (só log).
 * Demais status (pending, in_process, rejected, etc.) só são logados —
 * nenhuma entrega. Após a validação, a resposta ao Mercado Pago é
 * sempre 200, para não provocar reenvio em loop; o erro, se houver,
 * fica no log (e, quando possível, no ledger como 'falhou').
 *
 * Variáveis de ambiente (servidor, nunca no código): MP_ACCESS_TOKEN,
 * MP_WEBHOOK_SECRET, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
 * RESEND_API_KEY, SUPABASE_BUCKET (opcional, padrão 'livro-pdf'). */

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { error: 'Método não permitido.' });
  }

  const webhookSecret = process.env.MP_WEBHOOK_SECRET;
  if (!webhookSecret) {
    console.error('[webhook-pagamento] MP_WEBHOOK_SECRET ausente; notificação recusada.');
    return sendJson(res, 503, { error: 'Webhook não configurado com segurança.' });
  }
  if (!validarAssinatura(req, webhookSecret)) {
    console.warn('[webhook-pagamento] Notificação recusada: assinatura inválida.');
    return sendJson(res, 401, { error: 'Assinatura do webhook inválida.' });
  }

  const id = req.query?.['data.id'] || req.query?.id || req.body?.id || req.body?.data?.id;
  if (!id) {
    return sendJson(res, 400, { error: 'Notificação sem id.' });
  }

  const produto = PRODUTOS[req.query?.produto];
  if (!produto) {
    return sendJson(res, 400, { error: 'Produto inválido.' });
  }

  const token = process.env.MP_ACCESS_TOKEN;
  if (!token) {
    console.error('[webhook-pagamento] MP_ACCESS_TOKEN ausente; notificação registrada sem consulta.');
    return sendJson(res, 200, { received: true, processed: false });
  }

  try {
    const response = await fetch('https://api.mercadopago.com/v1/payments/' + encodeURIComponent(String(id)), {
      headers: { Authorization: 'Bearer ' + token }
    });
    const raw = await response.text();
    let payment;
    try { payment = raw ? JSON.parse(raw) : {}; } catch { payment = {}; }

    if (!response.ok) {
      console.error('[webhook-pagamento] Falha ao consultar pagamento:', response.status, payment.message || payment.error || '');
      return sendJson(res, 200, { received: true, processed: false });
    }

    const paymentId = payment.id ? String(payment.id) : String(id);
    const paymentStatus = typeof payment.status === 'string' ? payment.status : null;
    console.log('[webhook-pagamento] Pagamento', paymentId, 'produto:', produto.rotulo, 'status:', paymentStatus);

    if (payment.external_reference?.startsWith(produto.prefixo) !== true ||
        Number(payment.transaction_amount) !== produto.valor ||
        payment.currency_id !== 'BRL' ||
        payment.metadata?.produto !== produto.metadata) {
      console.log('[webhook-pagamento] Pagamento', paymentId, 'não pertence ao', produto.rotulo, '(external_reference/valor/moeda/metadata); ignorado.');
      return sendJson(res, 200, { received: true, processed: true, ignored: true, payment_status: paymentStatus });
    }

    if (paymentStatus !== 'approved') {
      console.log('[webhook-pagamento] Pagamento', paymentId, 'com status', paymentStatus, '— nenhuma entrega (aguardando definição do Mercado Pago).');
      return sendJson(res, 200, { received: true, processed: true, payment_status: paymentStatus });
    }

    const supabaseUrl = process.env.SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const resendKey = process.env.RESEND_API_KEY;
    if (!supabaseUrl || !serviceKey || !resendKey) {
      console.error('[webhook-pagamento] Variáveis de entrega incompletas; pagamento aprovado', paymentId, 'sem entrega (falha registrada no log).');
      return sendJson(res, 200, { received: true, processed: false, payment_status: paymentStatus, delivery_status: 'falhou', reason: 'delivery-vars-missing' });
    }

    const supabase = createClient(supabaseUrl, serviceKey);
    const email = String(payment.metadata?.email || payment.payer?.email || '').trim().toLowerCase();
    const nome = String(payment.metadata?.nome || payment.payer?.first_name || 'Leitor').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      console.error('[webhook-pagamento] E-mail do comprador inválido no pagamento', paymentId, '; entrega não executada.');
      return sendJson(res, 200, { received: true, processed: false, payment_status: paymentStatus, delivery_status: 'falhou', reason: 'invalid-email' });
    }

    try {
      const deliveryStatus = await produto.entregar({
        supabase,
        bucket: process.env.SUPABASE_BUCKET || 'livro-pdf',
        paymentId,
        nome,
        email,
        resendKey
      });
      return sendJson(res, 200, { received: true, processed: true, payment_status: paymentStatus, delivery_status: deliveryStatus });
    } catch (deliveryError) {
      console.error('[webhook-pagamento] Falha na entrega:', deliveryError?.message || deliveryError);
      return sendJson(res, 200, { received: true, processed: false, payment_status: paymentStatus, delivery_status: 'falhou' });
    }
  } catch (error) {
    console.error('[webhook-pagamento] Falha de comunicação:', error?.message || error);
    return sendJson(res, 200, { received: true, processed: false });
  }
}
