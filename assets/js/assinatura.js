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
      if (loginBtn) loginBtn.textContent = "Entrar com Google";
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
