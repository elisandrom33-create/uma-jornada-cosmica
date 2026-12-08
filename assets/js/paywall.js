/* Cartão de convite à assinatura nas matérias exclusivas.
 *
 * LIGAÇÃO (na página da matéria, a partir de templates/artigo-base.html):
 *   1. <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
 *   2. <script src="/assets/js/supabase-auth.js" defer></script>
 *   3. <script src="/assets/js/paywall.js" defer></script>
 *   (nada de atributo por matéria: o script consulta data/articles.json,
 *   encontra a matéria pelo caminho da página e lê o campo "exclusivo".)
 *
 * O conteúdo exclusivo ainda NÃO é trancado de verdade: o texto completo
 * está no HTML da página e o login com Google ainda não está ativo. Por
 * isso o cartão é só um convite honesto para assinar e apoiar — ele NÃO
 * diz que o conteúdo está restrito e o artigo NÃO é cortado. Assinante
 * logado não vê o cartão. Matéria gratuita (exclusivo=false ou ausente):
 * nada muda.
 *
 * O bloqueio real do conteúdo no servidor é um trabalho futuro, depois
 * do login. Não afirmar que o conteúdo está protegido. */
(function () {
  function showPaywall(article) {
    if (!article || document.querySelector(".paywall-card")) return;
    var card = document.createElement("div");
    card.className = "paywall-card";
    card.innerHTML =
      '<span class="paywall-badge">Matéria exclusiva</span>' +
      "<h2>Apoie a jornada</h2>" +
      "<p>Esta matéria faz parte do programa Exclusivo: uma matéria exclusiva nova todo dia para assinantes. Assine por <strong>R$ 4,90/mês</strong> e apoie o projeto — e leve o livro digital e o audiolivro, grátis.</p>" +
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
