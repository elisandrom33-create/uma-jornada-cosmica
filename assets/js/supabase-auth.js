/* Auth do site — login com Google via Supabase + verificação de assinante.
 *
 * A chave abaixo é a chave pública (publishable) do projeto Supabase: ela
 * vai no código do frontend por design e é protegida pelas regras de
 * acesso (RLS) do banco. NUNCA colocar aqui a chave secreta (service_role).
 *
 * PENDENTE (não é código): o provedor Google ainda precisa ser habilitado
 * no painel do Supabase (Authentication > Providers > Google), com um
 * cliente OAuth do Google; e a tabela `assinantes` (email, status,
 * preapproval_id) ainda precisa ser criada, com política de leitura para
 * o próprio usuário. Enquanto isso, o login mostra "em breve" e a
 * verificação de assinante retorna não-assinante. */
(function () {
  var CONFIG = {
    supabaseUrl: "https://nhsldydymzeaegohjyzo.supabase.co",
    supabaseAnonKey: "sb_publishable_3Ip4ANzOkFDfNHTcx82U4Q__lP9TmCY"
  };

  var client = null;

  function getClient() {
    if (client) return client;
    if (!window.supabase || !window.supabase.createClient) return null;
    try {
      client = window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey);
    } catch (e) {
      client = null;
    }
    return client;
  }

  async function getSession() {
    var c = getClient();
    if (!c) return null;
    try {
      var r = await c.auth.getSession();
      return r.data ? r.data.session : null;
    } catch (e) {
      return null;
    }
  }

  async function signInWithGoogle() {
    var c = getClient();
    if (!c) return { ok: false, error: "auth-indisponivel" };
    try {
      var r = await c.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: window.location.origin + "/assinatura.html" }
      });
      if (r.error) return { ok: false, error: r.error.message || "auth-erro" };
      return { ok: true };
    } catch (e) {
      return { ok: false, error: "auth-erro" };
    }
  }

  async function signOut() {
    var c = getClient();
    if (c) {
      try { await c.auth.signOut(); } catch (e) { /* ignora */ }
    }
  }

  /* Verifica se o e-mail tem assinatura ativa na tabela `assinantes`.
   * Sem a tabela (ou sem permissão de leitura), retorna false — o
   * conteúdo exclusivo fica bloqueado até a tabela existir. */
  async function isSubscriber(email) {
    var c = getClient();
    if (!c || !email) return false;
    try {
      var r = await c
        .from("assinantes")
        .select("status")
        .eq("email", String(email).toLowerCase())
        .eq("status", "active")
        .limit(1);
      if (r.error) return false;
      return !!(r.data && r.data.length);
    } catch (e) {
      return false;
    }
  }

  window.UJCAuth = {
    getSession: getSession,
    signInWithGoogle: signInWithGoogle,
    signOut: signOut,
    isSubscriber: isSubscriber,
    getClient: getClient
  };
})();
