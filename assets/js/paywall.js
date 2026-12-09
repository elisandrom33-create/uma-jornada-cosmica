/* Paywall das matérias exclusivas.
 * O HTML público contém apenas o resumo. O corpo completo e as fontes
 * são carregados pela API somente após validar sessão Google + assinatura
 * ativa no servidor. */
(function () {
  function showPaywall(article, teaser, message) {
    if (!article || document.querySelector(".paywall-card")) return;
    var card = document.createElement("div");
    card.className = "paywall-card";
    var badge = document.createElement("span");
    badge.className = "paywall-badge";
    badge.textContent = "Matéria exclusiva";
    var heading = document.createElement("h2");
    heading.textContent = "Continue esta jornada";
    var paragraph = document.createElement("p");
    paragraph.textContent = message ||
      "Esta matéria faz parte do conteúdo exclusivo. Assine por R$ 4,90/mês e tenha acesso às matérias exclusivas, ao livro digital e ao audiolivro.";
    var subscribe = document.createElement("a");
    subscribe.className = "paywall-cta";
    subscribe.href = "/assinatura.html";
    subscribe.textContent = "Assinar por R$ 4,90/mês →";
    var login = document.createElement("p");
    login.style.margin = "14px 0 0";
    var loginLink = document.createElement("a");
    loginLink.href = "/assinatura.html";
    loginLink.style.color = "var(--gold)";
    loginLink.textContent = "Já sou assinante? Entrar com Google";
    login.append(loginLink);
    card.append(badge, heading, paragraph, subscribe, login);
    if (teaser && teaser.parentNode) {
      teaser.parentNode.insertBefore(card, teaser.nextSibling);
    } else {
      article.append(card);
    }
  }

  function hideSubscriptionAds() {
    var sub = document.querySelector(".sub-cta");
    if (sub) sub.style.display = "none";
    document.querySelectorAll('a[href="/assinatura.html"].btn-gold').forEach(function (a) {
      a.style.display = "none";
    });
    document.body.classList.add("is-subscriber");
  }

  async function loadProtectedArticle(slug, session) {
    var response = await fetch("/api/conteudo-exclusivo?slug=" + encodeURIComponent(slug), {
      method: "GET",
      headers: { Authorization: "Bearer " + session.access_token },
      cache: "no-store"
    });
    var data = {};
    try { data = await response.json(); } catch (e) {}
    if (!response.ok) throw new Error(data.error || "Não foi possível validar o acesso.");
    return data;
  }

  async function check() {
    var article = document.querySelector("main article");
    var content = article && article.querySelector("[data-protected-content]");
    if (!article || !content) return;

    var slug = content.getAttribute("data-article-slug");
    if (!slug) return;

    var teaser = content.querySelector("p");
    var source = article.querySelector("[data-protected-sources]");
    if (source) source.hidden = true;

    var entry;
    try {
      var catalogResponse = await fetch("/data/articles.json", { cache: "no-store" });
      if (!catalogResponse.ok) throw new Error("Catálogo indisponível");
      var catalog = await catalogResponse.json();
      entry = (catalog.articles || []).find(function (item) {
        return item.slug === slug && item.exclusivo === true;
      });
    } catch (e) {
      /* Correção (09/12/2026): se o catálogo falhar, não sair em silêncio.
       * A página já carrega [data-protected-content], o que por si só prova
       * que a matéria é exclusiva — então o bloqueio continua valendo e o
       * cartão de assinatura aparece. Sem isso, o visitante veria só o
       * primeiro parágrafo e nenhum caminho para assinar. */
      entry = { slug: slug, exclusivo: true };
    }
    if (!entry) return;

    var session = null;
    if (window.UJCAuth) {
      try { session = await window.UJCAuth.getSession(); } catch (e) {}
    }

    if (!session || !session.access_token) {
      showPaywall(article, teaser);
      return;
    }

    try {
      var protectedContent = await loadProtectedArticle(slug, session);
      content.innerHTML = protectedContent.content_html;
      if (source) {
        source.innerHTML = protectedContent.sources_html || "";
        source.hidden = false;
      }
      hideSubscriptionAds();
      var card = document.querySelector(".paywall-card");
      if (card) card.remove();
    } catch (error) {
      showPaywall(article, teaser, error.message || "Não foi possível confirmar sua assinatura. Entre novamente ou verifique o pagamento.");
      if (source) source.hidden = true;
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", check);
  } else {
    check();
  }
})();
