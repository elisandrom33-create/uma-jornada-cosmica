/* Paywall das matérias exclusivas.
 *
 * LIGAÇÃO (na página da matéria, a partir de templates/artigo-base.html):
 *   1. <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
 *   2. <script src="/assets/js/supabase-auth.js" defer></script>
 *   3. <script src="/assets/js/paywall.js" defer></script>
 *   (nada de atributo por matéria: o script consulta data/articles.json,
 *   encontra a matéria pelo caminho da página e lê o campo "exclusivo".)
 *
 * O QUE FAZ:
 * - Matéria exclusiva + visitante NÃO assinante: só o enunciado fica
 *   visível na tela — o título, o resumo (.dek), a imagem de capa e o
 *   primeiro parágrafo do texto. O resto do conteúdo (demais parágrafos,
 *   trechos do livro, áudio, fontes) fica escondido e o cartão de
 *   assinatura aparece logo depois do primeiro parágrafo. Para continuar
 *   a leitura é preciso assinar.
 * - Matéria exclusiva + assinante logado: o artigo aparece inteiro e
 *   NENHUM anúncio de assinatura aparece na página — nem o cartão, nem
 *   a seção "Continue a jornada" (.sub-cta), nem o botão "Assinar" do
 *   cabeçalho.
 * - Matéria gratuita (exclusivo=false ou ausente): nada muda.
 *
 * LIMITE HONESTO: o bloqueio é na tela, no navegador. O texto completo
 * continua no código-fonte da página (todo site estático é assim), então
 * quem souber ler o código-fonte consegue achá-lo. O bloqueio de verdade,
 * que tira o texto do código e só entrega para assinante, é um trabalho
 * futuro, depois do login. Não afirmar que o conteúdo está protegido.
 * Enquanto o login com Google não funciona, nenhum visitante consegue
 * ser reconhecido como assinante — então o bloqueio vale para todo mundo
 * até o login ser ativado. */
(function () {
  function showPaywall(article, teaser) {
    if (!article || document.querySelector(".paywall-card")) return;
    var card = document.createElement("div");
    card.className = "paywall-card";
    card.innerHTML =
      '<span class="paywall-badge">Matéria exclusiva</span>' +
      "<h2>Apoie a jornada</h2>" +
      "<p>Esta matéria faz parte do programa Exclusivo: uma matéria exclusiva nova todo dia para assinantes. Assine por <strong>R$ 4,90/mês</strong> e apoie o projeto — e leve o livro digital e o audiolivro, grátis.</p>" +
      '<a class="paywall-cta" href="/assinatura.html">Assinar por R$ 4,90/mês →</a>' +
      '<p style="margin:14px 0 0"><a href="/assinatura.html" style="color:var(--gold)">Já sou assinante? Entrar com Google</a></p>';
    /* O cartão entra logo depois do enunciado, onde a leitura para. */
    if (teaser && teaser.parentNode) {
      teaser.parentNode.insertBefore(card, teaser.nextSibling);
    } else {
      article.parentNode.insertBefore(card, article.nextSibling);
    }
  }

  /* Esconde o resto do artigo para quem não é assinante e devolve o
   * parágrafo do enunciado (o primeiro <p> de .content). O resumo (.dek),
   * o título e a capa ficam visíveis. */
  function gateContent(article) {
    var teaser = null;
    var content = article.querySelector(".content");
    if (content) {
      var children = Array.prototype.slice.call(content.children);
      for (var i = 0; i < children.length; i++) {
        if (children[i].tagName === "P") {
          teaser = children[i];
          break;
        }
      }
      if (teaser) {
        var after = false;
        children.forEach(function (el) {
          if (el === teaser) {
            after = true;
            return;
          }
          if (after) el.style.display = "none";
        });
      }
    }
    /* As fontes fazem parte do conteúdo completo da matéria. */
    var source = article.querySelector(".source");
    if (source) source.style.display = "none";
    return teaser;
  }

  /* Assinante não vê anúncio de assinatura: some a seção "Continue a
   * jornada" e o botão "Assinar" do cabeçalho. */
  function hideSubscriptionAds() {
    var sub = document.querySelector(".sub-cta");
    if (sub) sub.style.display = "none";
    var headerBtns = document.querySelectorAll(
      'a[href="/assinatura.html"].btn-gold'
    );
    headerBtns.forEach(function (a) {
      a.style.display = "none";
    });
    document.body.classList.add("is-subscriber");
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
      var entry = (data.articles || []).find(function (a) {
        return a.path === path;
      });
      isExclusive = !!(entry && entry.exclusivo === true);
    } catch (e) {
      isExclusive = false;
    }
    if (!isExclusive) return;

    /* O visitante é assinante? Precisa de login ativo (Google) + assinatura
     * ativa na tabela `assinantes`. Sem login, ninguém é reconhecido. */
    var isSub = false;
    if (window.UJCAuth) {
      try {
        var session = await window.UJCAuth.getSession();
        if (session && session.user && session.user.email) {
          isSub = await window.UJCAuth.isSubscriber(session.user.email);
        }
      } catch (e) {
        isSub = false;
      }
    }

    if (isSub) {
      hideSubscriptionAds();
      return;
    }

    var teaser = gateContent(article);
    showPaywall(article, teaser);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", check);
  } else {
    check();
  }
})();
