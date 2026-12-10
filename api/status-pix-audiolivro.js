import { createClient } from '@supabase/supabase-js';

const AUDIOLIVRO_URL = 'https://drive.google.com/uc?id=1RlaY4xPASRw53CDJNdZ70Ku5ftEFPWo4&export=download';

function sendJson(res, status, payload) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json(payload);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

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
    console.log('[status-pix-audiolivro] Entrega concluída:', paymentId);
    return 'enviado';
  } catch (error) {
    await supabase.from('entregas_audiolivro').update({
      status: 'falhou', erro: String(error.message).slice(0, 1000), updated_at: new Date().toISOString()
    }).eq('payment_id', paymentId);
    throw error;
  }
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendJson(res, 405, { error: 'Método não permitido.' });
  }

  const token = process.env.MP_ACCESS_TOKEN;
  if (!token) return sendJson(res, 503, { error: 'Serviço de pagamento não configurado.' });

  const id = String(req.query?.payment_id || '');
  if (!/^\d{5,}$/.test(id)) return sendJson(res, 400, { error: 'Identificador de pagamento inválido.' });

  try {
    const response = await fetch('https://api.mercadopago.com/v1/payments/' + encodeURIComponent(id), {
      headers: { Authorization: 'Bearer ' + token }
    });
    const payment = await response.json().catch(() => ({}));

    if (!response.ok) return sendJson(res, 404, { error: 'Pagamento não encontrado.' });

    if (payment.external_reference?.startsWith('AUDIOLIVRO-') !== true ||
        Number(payment.transaction_amount) !== 9.90 ||
        payment.currency_id !== 'BRL' ||
        payment.metadata?.produto !== 'audiolivro') {
      return sendJson(res, 403, { error: 'Este pagamento não pertence a esta compra.' });
    }

    let deliveryStatus = null;
    const supabaseUrl = process.env.SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const resendKey = process.env.RESEND_API_KEY;

    if (payment.status === 'approved' && supabaseUrl && serviceKey && resendKey) {
      const supabase = createClient(supabaseUrl, serviceKey);
      const email = String(payment.metadata?.email || payment.payer?.email || '').trim().toLowerCase();
      const nome = String(payment.metadata?.nome || payment.payer?.first_name || 'Leitor').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new Error('E-mail do comprador inválido.');
      }
      try {
        deliveryStatus = await entregarAudiolivro({
          supabase,
          paymentId: id,
          nome,
          email,
          resendKey
        });
      } catch (deliveryError) {
        console.error('[status-pix-audiolivro] Falha na entrega:', deliveryError?.message || deliveryError);
        return sendJson(res, 200, { status: payment.status, delivery_status: 'falhou' });
      }
    } else if (payment.status === 'approved' && (!supabaseUrl || !serviceKey || !resendKey)) {
      console.error('[status-pix-audiolivro] Variáveis de entrega incompletas.');
      return sendJson(res, 503, { error: 'Integração de entrega não configurada.' });
    }

    return sendJson(res, 200, { status: payment.status, delivery_status: deliveryStatus });
  } catch (error) {
    console.error('[status-pix-audiolivro] Falha:', error?.message || error);
    return sendJson(res, 502, { error: 'Não foi possível consultar ou entregar o audiolivro neste momento.' });
  }
}
