/* Página da assinatura: cria a assinatura no Mercado Pago e cuida do
 * login do assinante (Google via Supabase, em /assets/js/supabase-auth.js). */
(function () {
  function $(id) { return document.getElementById(id); }

  /* --- Assinar: cria a assinatura e redireciona ao checkout do Mercado Pago --- */
  var form = $("subscribe-form");
  if (form) {
    form.addEventListener("submit", async function (ev) {
      ev.preventDefault();
      var msg = $("subscribe-message");
      var btn = $("subscribe-button");
      var nome = $("sub-nome").value.trim();
      var email = $("sub-email").value.trim().toLowerCase();
      if (nome.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        msg.textContent = "Informe um nome e um e-mail válidos.";
        return;
      }
      btn.disabled = true;
      msg.textContent = "Abrindo o pagamento seguro…";
      try {
        var res = await fetch("/api/criar-assinatura", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nome: nome, email: email })
        });
        var data = {};
        try { data = await res.json(); } catch (e) { /* ignora */ }
        if (!res.ok || !data.init_point) {
          msg.textContent = data.error || "Não foi possível iniciar a assinatura. Tente novamente.";
          btn.disabled = false;
          return;
        }
        window.location.href = data.init_point;
      } catch (e) {
        msg.textContent = "Não foi possível comunicar com o serviço de pagamento. Tente novamente em instantes.";
        btn.disabled = false;
      }
    });
  }

  /* --- Volta do Mercado Pago após concluir a assinatura --- */
  var params = new URLSearchParams(window.location.search);
  if (params.get("assinatura") === "concluida") {
    var done = $("subscribe-done");
    if (done) done.hidden = false;
  }

  /* --- Login do assinante (Google via Supabase) --- */
  var loginBtn = $("google-login");
  var statusEl = $("login-status");

  /* Ícone "G" do Google (o mesmo SVG do botão em assinatura.html).
     O rótulo do botão é trocado por JS ao carregar, então o SVG precisa
     ser reaplicado junto — textContent apagaria o ícone do botão. */
  var GOOGLE_ICON = '<svg viewBox="0 0 24 24" class="g-icon" aria-hidden="true"><path fill="#4285F4" d="M23.5 12.3c0-.9-.1-1.5-.3-2.2H12v4.3h6.5c-.1 1.1-.8 2.7-2.4 3.8l3.7 2.9c2.3-2.1 3.7-5.2 3.7-8.8z"/><path fill="#34A853" d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.7-2.9c-1 .7-2.3 1.1-4.2 1.1-3.2 0-5.9-2.1-6.8-5.1L1.3 17.2C3.3 21.2 7.3 24 12 24z"/><path fill="#FBBC05" d="M5.2 14.2c-.2-.7-.4-1.4-.4-2.2s.1-1.5.4-2.2L1.3 6.8C.5 8.4 0 10.1 0 12s.5 3.6 1.3 5.2z"/><path fill="#EA4335" d="M12 4.7c1.8 0 3 .8 3.7 1.4l3.3-3.2C17.9 1.1 15.2 0 12 0 7.3 0 3.3 2.8 1.3 6.8l3.9 3C6.1 6.8 8.8 4.7 12 4.7z"/></svg>';

  function setStatus(text, state) {
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.dataset.state = state || "";
  }

  async function refreshLogin() {
    if (!window.UJCAuth) return;
    var session = await window.UJCAuth.getSession();
    if (session && session.user) {
      var email = session.user.email || "";
      var sub = await window.UJCAuth.isSubscriber(email);
      if (sub) {
        setStatus("Assinatura ativa para " + email + ".", "ok");
      } else {
        setStatus("Você entrou como " + email + ". Nenhuma assinatura ativa encontrada para este e-mail.", "");
      }
      if (loginBtn) loginBtn.textContent = "Sair";
    } else {
      setStatus("");
      if (loginBtn) loginBtn.innerHTML = GOOGLE_ICON + "Entrar com Google";
    }
  }

  if (loginBtn) {
    loginBtn.addEventListener("click", async function () {
      if (!window.UJCAuth) {
        setStatus("O login ainda não está disponível neste navegador.", "error");
        return;
      }
      var session = await window.UJCAuth.getSession();
      if (session && session.user) {
        await window.UJCAuth.signOut();
        refreshLogin();
        return;
      }
      setStatus("Abrindo o login do Google…");
      var r = await window.UJCAuth.signInWithGoogle();
      if (!r.ok) {
        setStatus("O login com Google ainda está sendo ativado. Tente novamente em breve.", "error");
      }
    });
    refreshLogin();
  }
})();
