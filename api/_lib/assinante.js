const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const ANON_KEY = process.env.SUPABASE_ANON_KEY || 'sb_publishable_3Ip4ANzOkFDfNHTcx82U4Q__lP9TmCY';

function bearerToken(req) {
  const header = req.headers?.authorization || req.headers?.Authorization || '';
  const match = String(header).match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

function headers() {
  return {
    apikey: SERVICE_KEY,
    Authorization: 'Bearer ' + SERVICE_KEY,
    'Content-Type': 'application/json'
  };
}

export async function validarAssinante(req) {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    return { ok: false, status: 503, error: 'A validação de assinaturas está temporariamente indisponível.' };
  }

  const token = bearerToken(req);
  if (!token) {
    return { ok: false, status: 401, error: 'Entre com sua conta Google para continuar.' };
  }

  try {
    const authResponse = await fetch(SUPABASE_URL + '/auth/v1/user', {
      headers: {
        apikey: ANON_KEY,
        Authorization: 'Bearer ' + token
      }
    });
    if (!authResponse.ok) {
      return { ok: false, status: 401, error: 'Sua sessão expirou. Entre novamente.' };
    }

    const user = await authResponse.json();
    const email = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
    if (!email) {
      return { ok: false, status: 403, error: 'A conta autenticada não possui e-mail válido.' };
    }

    const query = '/rest/v1/assinantes?email=eq.' + encodeURIComponent(email) +
      '&status=eq.active&select=email&limit=1';
    const subscriberResponse = await fetch(SUPABASE_URL + query, { headers: headers() });
    if (!subscriberResponse.ok) {
      console.error('[assinante] Falha ao consultar status no Supabase:', subscriberResponse.status);
      return { ok: false, status: 503, error: 'Não foi possível confirmar sua assinatura agora.' };
    }

    const rows = await subscriberResponse.json();
    if (!Array.isArray(rows) || rows.length === 0) {
      return { ok: false, status: 403, error: 'Não encontramos uma assinatura ativa para este e-mail. Entre com o mesmo e-mail usado no pagamento.' };
    }

    return { ok: true, user: { id: user.id, email } };
  } catch (error) {
    console.error('[assinante] Falha de comunicação com o Supabase:', error?.message || error);
    return { ok: false, status: 503, error: 'Não foi possível validar sua assinatura agora.' };
  }
}

export function supabaseServiceHeaders() {
  return headers();
}

export function supabaseRestUrl(path) {
  return SUPABASE_URL + path;
}
