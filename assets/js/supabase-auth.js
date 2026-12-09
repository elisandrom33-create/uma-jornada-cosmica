/* Auth do site — login com Google via Supabase + verificação de assinante.
 *
 * A chave abaixo é a chave pública (publishable) do projeto Supabase: ela
 * vai no código do frontend por design e é protegida pelas regras de
 * acesso (RLS) do banco. NUNCA colocar aqui a chave secreta (service_role).
 *
 * A consulta de assinatura considera ativo somente o registro cujo status
 * seja "active". A autorização real do conteúdo deve continuar sendo
 * validada no servidor sempre que o conteúdo deixar de ser estático. */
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

  /* Consulta o status no servidor. O navegador nunca lê diretamente
   * a tabela de assinantes; a API valida o token e o status ativo. */
  async function isSubscriber(email) {
    var session = await getSession();
    if (!session || !session.access_token) return false;
    try {
      var response = await fetch("/api/status-assinatura", {
        method: "GET",
        headers: { Authorization: "Bearer " + session.access_token },
        cache: "no-store"
      });
      if (!response.ok) return false;
      var data = await response.json();
      return data.active === true &&
        String(data.email || "").toLowerCase() === String(email || "").toLowerCase();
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
