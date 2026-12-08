/* Paywall de conteúdo exclusivo nas páginas de matéria.
 *
 * LIGAÇÃO (na página da matéria, a partir de templates/artigo-base.html):
 *   1. <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
 *   2. <script src="/assets/js/supabase-auth.js" defer></script>
 *   3. <script src="/assets/js/paywall.js" defer></script>
 *   (nada de atributo por matéria: o script consulta data/articles.json,
 *   encontra a matéria pelo caminho da página e lê o campo "exclusivo".)
 *
 * Sem login e assinatura ativa, o artigo fica cortado (fade) e aparece o
 * cartão da assinatura logo depois dele. Assinante logado lê tudo.
 * Matéria gratuita (exclusivo=false ou ausente): nada muda.
 *
 * OBS: é um paywall visual (o texto continua no HTML da página, como
 * nos paywalls de jornais). O bloqueio total do conteúdo no servidor
 * é um passo posterior, quando a verificação de assinante estiver
 * ligada ao Supabase. */
(function () {
  function showPaywall(article) {
    if (!article || document.querySelector(".paywall-card")) return;
    article.classList.add("paywall-locked");
    var card = document.createElement("div");
    card.className = "paywall-card";
    card.innerHTML =
      '<span class="paywall-badge">Conteúdo exclusivo</span>' +
      "<h2>Continue lendo com a assinatura</h2>" +
      "<p>Esta matéria é exclusiva para assinantes: R$ 4,90 por mês, com vídeos explicativos, estudos aprofundados, matérias exclusivas e acesso antecipado — e o livro digital e o audiolivro, grátis.</p>" +
      '<a class="paywall-cta" href="/assinatura.html">Assinar por R$ 4,90/mês →</a>' +
      '<p style="margin:14px 0 0"><a href="/assinatura.html" style="color:var(--gold)">Já sou assinante? Entrar com Google</a></p>';
    article.parentNode.insertBefore(card, article.nextSibling);
  }

  async function check() {
    var article = document.querySelector("main article");
    if (!article) return;

    /* A matéria é exclusiva? Consulta o catálogo pelo caminho da página. */
    var isExclusive = false;
    try {
      var res = await fetch("/data/articles.json");
      var data = await res.json();
      var path = window.location.pathname;
      var entry = (data.articles || []).find(function (a) { return a.path === path; });
      isExclusive = !!(entry && entry.exclusivo === true);
    } catch (e) {
      isExclusive = false;
    }
    if (!isExclusive) return;

    if (!window.UJCAuth) {
      showPaywall(article);
      return;
    }
    var session = await window.UJCAuth.getSession();
    if (!session || !session.user || !session.user.email) {
      showPaywall(article);
      return;
    }
    var sub = await window.UJCAuth.isSubscriber(session.user.email);
    if (!sub) showPaywall(article);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", check);
  } else {
    check();
  }
})();
