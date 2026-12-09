const SUPABASE_URL = (process.env.SUPABASE_URL || "https://nhsldydymzeaegohjyzo.supabase.co").replace(/\/$/, "");
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || "sb_publishable_3Ip4ANzOkFDfNHTcx82U4Q__lP9TmCY";

export async function getActiveSubscriber(req) {
  const header = req.headers?.authorization || req.headers?.Authorization || "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return { ok: false, status: 401, error: "Entre com sua conta Google para continuar." };

  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) {
    console.error("[assinatura] SUPABASE_SERVICE_ROLE_KEY ausente.");
    return { ok: false, status: 503, error: "A validação de assinatura está temporariamente indisponível." };
  }

  try {
    const userResponse = await fetch(SUPABASE_URL + "/auth/v1/user", {
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: "Bearer " + match[1]
      }
    });
    if (!userResponse.ok) {
      return { ok: false, status: 401, error: "Sua sessão expirou. Entre novamente com o Google." };
    }

    const user = await userResponse.json();
    const email = typeof user.email === "string" ? user.email.trim().toLowerCase() : "";
    if (!email) return { ok: false, status: 401, error: "Não foi possível confirmar o e-mail da sua conta." };

    const subscriptionResponse = await fetch(
      SUPABASE_URL + "/rest/v1/assinantes?email=eq." + encodeURIComponent(email) +
      "&status=eq.active&select=email&limit=1",
      {
        headers: {
          apikey: serviceKey,
          Authorization: "Bearer " + serviceKey
        }
      }
    );
    if (!subscriptionResponse.ok) {
      console.error("[assinatura] Falha ao consultar status no Supabase:", subscriptionResponse.status);
      return { ok: false, status: 503, error: "Não foi possível consultar sua assinatura agora." };
    }

    const rows = await subscriptionResponse.json();
    return {
      ok: true,
      user: { id: user.id, email },
      active: Array.isArray(rows) && rows.length > 0
    };
  } catch (error) {
    console.error("[assinatura] Erro ao validar sessão/assinatura:", error?.message || error);
    return { ok: false, status: 503, error: "Falha temporária ao validar sua assinatura." };
  }
}
