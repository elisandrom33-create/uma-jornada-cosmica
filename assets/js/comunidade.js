/* Camada social — curtidas, comentários, compartilhamento, perfil e feed.
 *
 * Funciona em duas camadas:
 *  1. Local (sempre disponível): curtida e bio ficam salvas no navegador;
 *     compartilhar (WhatsApp, Facebook, X, copiar link) não precisa de login.
 *  2. Supabase (quando as tabelas existirem): curtidas e comentários passam
 *     a valer para toda a comunidade. As tabelas `comentarios`, `curtidas`
 *     e `perfis` são criadas pelo arquivo supabase/plataforma.sql — rode-o
 *     no SQL Editor do Supabase. Enquanto as tabelas não existirem, o
 *     código mostra isso com clareza e não quebra a página.
 *
 * Login: Google via window.UJCAuth (assets/js/supabase-auth.js). O provedor
 * Google ainda precisa ser habilitado no painel do Supabase; sem ele, o
 * botão de login mostra "em breve". Ler o site nunca pede login. */
(function () {
  "use strict";

  var LS_LIKE = "ujc:like:";
  var LS_BIO = "ujc:bio";
  var LS_NAME = "ujc:nome";

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function slugFromPath(path) {
    var m = /\/descobertas\/([^\/]+)\.html$/.exec(path || window.location.pathname);
    return m ? m[1] : null;
  }

  function client() {
    return window.UJCAuth && window.UJCAuth.getClient ? window.UJCAuth.getClient() : null;
  }

  function isTableMissing(err) {
    if (!err) return false;
    var msg = (err.message || "") + " " + (err.code || "");
    return /PGRST205|42P01|relation .* does not exist|Could not find the table/i.test(msg);
  }

  /* ---------------- Curtidas ---------------- */

  function localLiked(slug) {
    try { return localStorage.getItem(LS_LIKE + slug) === "1"; } catch (e) { return false; }
  }
  function setLocalLiked(slug, v) {
    try { if (v) localStorage.setItem(LS_LIKE + slug, "1"); else localStorage.removeItem(LS_LIKE + slug); } catch (e) { /* ignora */ }
  }

  async function serverLikeCount(slug) {
    var c = client();
    if (!c) return null;
    try {
      var r = await c.from("curtidas").select("id", { count: "exact", head: true }).eq("artigo_slug", slug);
      if (r.error) return null;
      return r.count == null ? 0 : r.count;
    } catch (e) { return null; }
  }

  async function serverLiked(slug, userId) {
    var c = client();
    if (!c || !userId) return null;
    try {
      var r = await c.from("curtidas").select("id").eq("artigo_slug", slug).eq("user_id", userId).limit(1);
      if (r.error) return null;
      return !!(r.data && r.data.length);
    } catch (e) { return null; }
  }

  function paintLike(btn, liked, count) {
    btn.classList.toggle("liked", !!liked);
    btn.setAttribute("aria-pressed", liked ? "true" : "false");
    var label = btn.querySelector(".like-label");
    if (label) label.textContent = liked ? "Curtido" : "Curtir";
    var n = btn.querySelector(".like-count");
    if (n) {
      if (count == null) { n.style.display = "none"; }
      else { n.style.display = ""; n.textContent = String(count); }
    }
  }

  async function refreshLike(btn) {
    var slug = btn.getAttribute("data-slug") || slugFromPath();
    if (!slug) return;
    var session = window.UJCAuth ? await window.UJCAuth.getSession() : null;
    var userId = session && session.user ? session.user.id : null;
    var count = await serverLikeCount(slug);
    var liked = userId ? await serverLiked(slug, userId) : null;
    if (liked == null) liked = localLiked(slug);
    /* Se o servidor não tem a contagem, a curtida local vale para o botão;
       quando a tabela existir, a contagem passa a ser da comunidade. */
    paintLike(btn, liked, count);
  }

  async function toggleLike(btn) {
    var slug = btn.getAttribute("data-slug") || slugFromPath();
    if (!slug) return;
    var session = window.UJCAuth ? await window.UJCAuth.getSession() : null;
    var userId = session && session.user ? session.user.id : null;
    var c = client();
    var liked = userId ? await serverLiked(slug, userId) : null;
    if (liked == null) liked = localLiked(slug);
    var next = !liked;

    if (userId && c) {
      try {
        var r;
        if (next) r = await c.from("curtidas").insert({ artigo_slug: slug, user_id: userId });
        else r = await c.from("curtidas").delete().eq("artigo_slug", slug).eq("user_id", userId);
        if (r.error && !isTableMissing(r.error)) { setLocalLiked(slug, next); }
        else if (!r.error) { setLocalLiked(slug, next); }
        else { setLocalLiked(slug, next); }
      } catch (e) { setLocalLiked(slug, next); }
    } else {
      setLocalLiked(slug, next);
    }
    var count = await serverLikeCount(slug);
    if (count == null && next) paintLike(btn, true, null);
    else paintLike(btn, next, count);
    var note = btn.parentNode ? btn.parentNode.querySelector(".share-note") : null;
    if (note && !userId && next) {
      note.textContent = "Curtida salva neste aparelho. Entre com Google para ela valer para toda a comunidade.";
    }
  }

  function initLikes() {
    var btns = document.querySelectorAll(".ujc-like");
    btns.forEach(function (btn) {
      refreshLike(btn);
      btn.addEventListener("click", function () { toggleLike(btn); });
    });
  }

  /* ---------------- Compartilhar ---------------- */

  function shareUrl(btn) {
    return btn.getAttribute("data-url") || window.location.href;
  }
  function shareTitle(btn) {
    return btn.getAttribute("data-title") || document.title;
  }
  function initShare() {
    document.querySelectorAll("[data-share]").forEach(function (btn) {
      btn.addEventListener("click", function (ev) {
        ev.preventDefault();
        var kind = btn.getAttribute("data-share");
        var url = shareUrl(btn);
        var title = shareTitle(btn);
        var text = title + " — Uma Jornada Cósmica";
        if (kind === "whatsapp") {
          window.open("https://wa.me/?text=" + encodeURIComponent(text + " " + url), "_blank", "noopener");
        } else if (kind === "facebook") {
          window.open("https://www.facebook.com/sharer/sharer.php?u=" + encodeURIComponent(url), "_blank", "noopener");
        } else if (kind === "x") {
          window.open("https://twitter.com/intent/tweet?text=" + encodeURIComponent(text) + "&url=" + encodeURIComponent(url), "_blank", "noopener");
        } else if (kind === "copy") {
          var done = function () { btn.textContent = "Link copiado ✓"; setTimeout(function () { btn.textContent = "Copiar link"; }, 2500); };
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(url).then(done, function () { fallbackCopy(url); done(); });
          } else { fallbackCopy(url); done(); }
        }
      });
    });
  }
  function fallbackCopy(text) {
    try {
      var ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      document.execCommand("copy"); document.body.removeChild(ta);
    } catch (e) { /* ignora */ }
  }

  /* ---------------- Comentários ---------------- */

  function commentAvatarHTML(c) {
    var name = (c.autor_nome || "Leitor").trim();
    var initial = name.charAt(0).toUpperCase() || "•";
    if (c.autor_foto) return '<img class="comment-avatar" src="' + esc(c.autor_foto) + '" alt="" loading="lazy">';
    return '<span class="comment-avatar-fallback" aria-hidden="true">' + esc(initial) + "</span>";
  }

  function commentHTML(c) {
    var date = c.created_at ? new Date(c.created_at) : null;
    var dateStr = date && !isNaN(date) ? date.toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" }) : "";
    var articleLink = c.artigo_slug ? '<div class="comment-article"><a href="/descobertas/' + esc(c.artigo_slug) + '.html">' + esc(c.artigo_titulo || "Ver a matéria") + " →</a></div>" : "";
    return '<article class="comment">' + commentAvatarHTML(c) +
      '<div class="comment-body"><div class="comment-head"><span class="comment-author">' + esc(c.autor_nome || "Leitor") + "</span>" +
      (dateStr ? '<span class="comment-date">' + esc(dateStr) + "</span>" : "") + "</div>" +
      '<p class="comment-text">' + esc(c.texto) + "</p>" + articleLink + "</div></article>";
  }

  async function loadComments(box) {
    var slug = box.getAttribute("data-slug") || slugFromPath();
    var list = box.querySelector(".comment-list");
    var countEl = box.querySelector("[data-comment-count]");
    if (!slug || !list) return;
    var c = client();
    if (!c) {
      list.innerHTML = '<p class="comment-empty">Os comentários ainda não foram ativados neste navegador.</p>';
      return;
    }
    try {
      var r = await c.from("comentarios").select("id,artigo_slug,artigo_titulo,autor_nome,autor_foto,texto,created_at")
        .eq("artigo_slug", slug).order("created_at", { ascending: true }).limit(100);
      if (r.error) {
        if (isTableMissing(r.error)) {
          list.innerHTML = '<p class="comment-empty">Ainda não há comentários por aqui.</p>';
          var setup = box.querySelector(".comment-setup");
          if (setup) setup.style.display = "";
        } else {
          list.innerHTML = '<p class="comment-empty">Não foi possível carregar os comentários agora. Tente recarregar a página.</p>';
        }
        return;
      }
      var rows = r.data || [];
      if (countEl) countEl.textContent = rows.length ? String(rows.length) : "0";
      list.innerHTML = rows.length
        ? rows.map(commentHTML).join("")
        : '<p class="comment-empty">Ainda não há comentários por aqui. Seja a primeira pessoa a comentar.</p>';
    } catch (e) {
      list.innerHTML = '<p class="comment-empty">Não foi possível carregar os comentários agora.</p>';
    }
  }

  async function refreshCommentForm(box) {
    var form = box.querySelector(".comment-form");
    if (!form) return;
    var session = window.UJCAuth ? await window.UJCAuth.getSession() : null;
    var note = box.querySelector(".comment-login-note");
    var submit = form.querySelector(".comment-submit");
    var ta = form.querySelector("textarea");
    if (!session || !session.user) {
      if (submit) submit.disabled = true;
      if (ta) ta.disabled = true;
      if (note) note.innerHTML = 'Para comentar, <a href="#" data-login>entre com Google</a>. Ler o site continua livre, sem login.';
    } else {
      if (submit) submit.disabled = false;
      if (ta) ta.disabled = false;
      if (note) note.textContent = "Comentando como " + (session.user.user_metadata && session.user.user_metadata.full_name ? session.user.user_metadata.full_name : session.user.email) + ".";
    }
  }

  async function postComment(box, text) {
    var slug = box.getAttribute("data-slug") || slugFromPath();
    var titulo = box.getAttribute("data-titulo") || document.title;
    var status = box.querySelector(".comment-status");
    var session = window.UJCAuth ? await window.UJCAuth.getSession() : null;
    if (!session || !session.user) {
      if (status) status.textContent = "Entre com Google para comentar.";
      return;
    }
    var c = client();
    if (!c) { if (status) status.textContent = "Comentários indisponíveis agora."; return; }
    var meta = session.user.user_metadata || {};
    try {
      var r = await c.from("comentarios").insert({
        artigo_slug: slug,
        artigo_titulo: titulo,
        user_id: session.user.id,
        autor_nome: meta.full_name || meta.name || session.user.email.split("@")[0],
        autor_foto: meta.avatar_url || meta.picture || null,
        texto: text
      });
      if (r.error) {
        if (status) status.textContent = isTableMissing(r.error)
          ? "A tabela de comentários ainda não foi criada no Supabase — o código e o SQL já estão prontos, falta rodar o SQL no painel."
          : "Não foi possível publicar o comentário. Tente de novo.";
        return;
      }
      var ta = box.querySelector(".comment-form textarea");
      if (ta) ta.value = "";
      if (status) status.textContent = "Comentário publicado. Obrigado por participar.";
      loadComments(box);
    } catch (e) {
      if (status) status.textContent = "Não foi possível publicar o comentário. Tente de novo.";
    }
  }

  function initComments() {
    document.querySelectorAll("[data-comments]").forEach(function (box) {
      loadComments(box);
      refreshCommentForm(box);
      var form = box.querySelector(".comment-form");
      if (form) {
        form.addEventListener("submit", function (ev) {
          ev.preventDefault();
          var ta = form.querySelector("textarea");
          var text = ta ? ta.value.trim() : "";
          if (!text) return;
          postComment(box, text);
        });
      }
    });
  }

  /* ---------------- Login (botões "Entrar com Google") ---------------- */

  /* Ícone "G" do Google (o mesmo SVG do botão em assinatura.html), embutido
     nos botões injetados por JS para o logo aparecer de verdade. */
  var GOOGLE_ICON = '<svg viewBox="0 0 24 24" class="g-icon" aria-hidden="true"><path fill="#4285F4" d="M23.5 12.3c0-.9-.1-1.5-.3-2.2H12v4.3h6.5c-.1 1.1-.8 2.7-2.4 3.8l3.7 2.9c2.3-2.1 3.7-5.2 3.7-8.8z"/><path fill="#34A853" d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.7-2.9c-1 .7-2.3 1.1-4.2 1.1-3.2 0-5.9-2.1-6.8-5.1L1.3 17.2C3.3 21.2 7.3 24 12 24z"/><path fill="#FBBC05" d="M5.2 14.2c-.2-.7-.4-1.4-.4-2.2s.1-1.5.4-2.2L1.3 6.8C.5 8.4 0 10.1 0 12s.5 3.6 1.3 5.2z"/><path fill="#EA4335" d="M12 4.7c1.8 0 3 .8 3.7 1.4l3.3-3.2C17.9 1.1 15.2 0 12 0 7.3 0 3.3 2.8 1.3 6.8l3.9 3C6.1 6.8 8.8 4.7 12 4.7z"/></svg>';

  function initLoginButtons() {
    document.querySelectorAll("[data-login]").forEach(function (el) {
      el.addEventListener("click", async function (ev) {
        ev.preventDefault();
        if (!window.UJCAuth) { alert("O login ainda está sendo ativado. Tente de novo em breve."); return; }
        var r = await window.UJCAuth.signInWithGoogle();
        if (!r.ok) {
          alert("O login com Google ainda está sendo ativado no Supabase. Assim que o provedor Google for habilitado, o botão funciona.");
        }
      });
    });
  }

  /* ---------------- Espaço do usuário no cabeçalho ---------------- */

  async function initAuthSlots() {
    var slots = document.querySelectorAll("[data-auth-slot]");
    if (!slots.length) return;
    var session = window.UJCAuth ? await window.UJCAuth.getSession() : null;
    slots.forEach(function (slot) {
      if (session && session.user) {
        var meta = session.user.user_metadata || {};
        var name = meta.full_name || meta.name || session.user.email;
        var img = meta.avatar_url || meta.picture
          ? '<img src="' + esc(meta.avatar_url || meta.picture) + '" alt="">' : "";
        slot.innerHTML = img + '<a href="/perfil.html">' + esc(name) + "</a>";
      } else {
        slot.innerHTML = '<a href="#" class="auth-btn" data-login>' + GOOGLE_ICON + 'Entrar com Google</a>';
      }
    });
    initLoginButtons();
  }

  /* ---------------- Feed e "Em alta" ---------------- */

  async function fetchArticles() {
    try {
      var res = await fetch("/data/articles.json");
      var data = await res.json();
      return (data.articles || []).filter(function (a) { return a.status === "published"; });
    } catch (e) { return []; }
  }

  async function engagementScores() {
    /* Uma consulta por tabela (só a coluna do slug) e a contagem é local.
       Sem tabelas, todos os scores são 0 e o desempate é a data. */
    var scores = {};
    var c = client();
    if (!c) return scores;
    try {
      var likes = await c.from("curtidas").select("artigo_slug").limit(1000);
      if (!likes.error && likes.data) likes.data.forEach(function (row) {
        scores[row.artigo_slug] = (scores[row.artigo_slug] || 0) + 1;
      });
    } catch (e) { /* ignora */ }
    try {
      var comments = await c.from("comentarios").select("artigo_slug").limit(1000);
      if (!comments.error && comments.data) comments.data.forEach(function (row) {
        scores[row.artigo_slug] = (scores[row.artigo_slug] || 0) + 2;
      });
    } catch (e) { /* ignora */ }
    return scores;
  }

  function byScoreThenDate(scores) {
    return function (a, b) {
      var sa = scores[a.slug] || 0, sb = scores[b.slug] || 0;
      if (sb !== sa) return sb - sa;
      return String(b.published_at).localeCompare(String(a.published_at));
    };
  }

  var MESES_CURTOS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  function formatDateShort(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
    if (!m) return "";
    return parseInt(m[3], 10) + " " + MESES_CURTOS[parseInt(m[2], 10) - 1] + " " + m[1];
  }

  function cardHTML(a, score) {
    var engage = (score != null && score > 0)
      ? '<div class="feed-engage"><span>♥ ' + score + " em alta</span></div>" : "";
    var date = formatDateShort(a.published_at);
    var dateHTML = date ? '<span class="feed-date">' + esc(date) + "</span>" : "";
    return '<article class="feed-card">' +
      (a.image ? '<a href="' + esc(a.path) + '"><img src="' + esc(a.image) + '" alt="' + esc(a.alt || a.title) + '" loading="lazy"' + (a.image_focus ? ' style="object-position:' + esc(a.image_focus) + '"' : '') + '></a>' : "") +
      '<div class="feed-card-body"><span class="tag">' + esc(a.category || "") + "</span>" +
      '<h3><a href="' + esc(a.path) + '">' + esc(a.title) + "</a></h3>" +
      "<p>" + esc(a.summary || "") + "</p>" + dateHTML + engage +
      '<span class="text-link" style="color:#d2b77f;font-size:13px;font-weight:700"><a href="' + esc(a.path) + '">Ler a matéria →</a></span></div></article>';
  }

  async function renderEmAlta() {
    var grid = document.getElementById("em-alta-grid");
    if (!grid) return;
    var articles = await fetchArticles();
    if (!articles.length) return;
    var scores = await engagementScores();
    var top = articles.slice().sort(byScoreThenDate(scores)).slice(0, 3);
    grid.innerHTML = top.map(function (a) { return cardHTML(a, scores[a.slug] || 0); }).join("");
  }

  async function renderFeed() {
    var articles = await fetchArticles();
    if (!articles.length) return;
    var scores = await engagementScores();

    var countEl = document.querySelector("[data-article-count]");
    if (countEl) countEl.textContent = articles.length + (articles.length === 1 ? " matéria publicada" : " matérias publicadas");

    var top = [];
    var alta = document.getElementById("feed-em-alta");
    if (alta) {
      top = articles.slice().sort(byScoreThenDate(scores)).slice(0, 3);
      alta.innerHTML = top.map(function (a) { return cardHTML(a, scores[a.slug] || 0); }).join("");
    }
    var ultimas = document.getElementById("feed-ultimas");
    if (ultimas) {
      var recent = articles.slice().sort(function (a, b) { return String(b.published_at).localeCompare(String(a.published_at)); }).filter(function (a) { return top.indexOf(a) === -1; }).slice(0, 6);
      ultimas.innerHTML = recent.map(function (a) { return cardHTML(a, scores[a.slug] || 0); }).join("");
    }
    var activity = document.getElementById("feed-atividade");
    if (activity) {
      var c = client();
      var shown = false;
      if (c) {
        try {
          var r = await c.from("comentarios").select("id,artigo_slug,artigo_titulo,autor_nome,autor_foto,texto,created_at")
            .order("created_at", { ascending: false }).limit(10);
          if (!r.error && r.data && r.data.length) {
            activity.innerHTML = '<div class="activity-list">' + r.data.map(commentHTML).join("") + "</div>";
            shown = true;
          }
        } catch (e) { /* ignora */ }
      }
      if (!shown) {
        var latest = articles.slice().sort(function (a, b) { return String(b.published_at).localeCompare(String(a.published_at)); })[0];
        var latestLink = latest ? latest.path : "/#descobertas";
        activity.innerHTML = '<div class="activity-empty"><span class="activity-empty-mark" aria-hidden="true">✦</span>' +
          "<h3>A conversa está começando</h3>" +
          "<p>Ainda não há comentários publicados na comunidade. Abra uma matéria, leia com calma e seja a primeira pessoa a comentar — sua participação aparece aqui.</p>" +
          '<p class="activity-empty-note">Os comentários abrem com o login do Google, que está sendo ativado. Enquanto isso, ler é grátis e sem login — e curtir já funciona em cada matéria.</p>' +
          '<a class="auth-btn" href="' + esc(latestLink) + '">Ler a matéria mais recente →</a></div>';
      }
    }
  }

  /* ---------------- Perfil ---------------- */

  async function renderProfile() {
    var root = document.getElementById("perfil-root");
    if (!root) return;
    var session = window.UJCAuth ? await window.UJCAuth.getSession() : null;
    if (!session || !session.user) {
      root.innerHTML = '<div class="profile-card"><span class="profile-avatar-fallback" aria-hidden="true">✦</span><div class="profile-info"><h2>Entre para ver seu perfil</h2>' +
        '<p style="color:#b8b8b8;font-size:14px">Seu perfil é a sua identidade na comunidade de Uma Jornada Cósmica. Ele guarda tudo o que é seu por aqui:</p>' +
        '<ul class="profile-features">' +
        "<li><strong>Foto e nome</strong> — como você aparece nos comentários</li>" +
        "<li><strong>Bio</strong> — uma frase sobre o que você gosta de descobrir</li>" +
        "<li><strong>Selo Assinante ou Leitor</strong> — quem assina leva o selo dourado de Assinante</li>" +
        "<li><strong>Minhas curtidas</strong> — as matérias que você curtiu, reunidas</li>" +
        "<li><strong>Meus comentários</strong> — tudo o que você já comentou, em um só lugar</li></ul>" +
        '<div class="profile-actions"><a href="#" class="auth-btn" data-login>' + GOOGLE_ICON + 'Entrar com Google</a><a class="auth-btn" href="/comunidade.html">Ver a comunidade →</a></div>' +
        '<p class="profile-note">O login com Google está sendo ativado no Supabase — assim que o provedor for habilitado, o botão acima funciona. Ler o site continua livre, sem login.</p></div></div>';
      initLoginButtons();
      return;
    }
    var user = session.user;
    var meta = user.user_metadata || {};
    var name = meta.full_name || meta.name || user.email;
    var avatar = meta.avatar_url || meta.picture || "";
    var bio = "";
    var c = client();
    if (c) {
      try {
        var r = await c.from("perfis").select("bio").eq("user_id", user.id).limit(1);
        if (!r.error && r.data && r.data.length && r.data[0].bio) bio = r.data[0].bio;
      } catch (e) { /* ignora */ }
    }
    if (!bio) { try { bio = localStorage.getItem(LS_BIO) || ""; } catch (e) { bio = ""; } }
    var isSub = await window.UJCAuth.isSubscriber(user.email);

    var avatarHTML = avatar
      ? '<img class="profile-avatar" src="' + esc(avatar) + '" alt="Foto de ' + esc(name) + '">'
      : '<span class="profile-avatar-fallback" aria-hidden="true">' + esc(String(name).charAt(0).toUpperCase()) + "</span>";

    root.innerHTML =
      '<div class="profile-card">' + avatarHTML + '<div class="profile-info"><h2>' + esc(name) + "</h2>" +
      '<p class="profile-email">' + esc(user.email) + "</p>" +
      (isSub ? '<span class="profile-badge">Assinante · R$ 4,90/mês</span>' : '<span class="profile-badge">Leitor · gratuito</span>') +
      '<label class="profile-bio-label" for="perfil-bio">Minha bio</label>' +
      '<textarea id="perfil-bio" class="profile-bio" placeholder="Conte em uma frase o que você gosta de descobrir...">' + esc(bio) + "</textarea>" +
      '<div class="profile-actions"><button class="comment-submit" id="perfil-salvar">Salvar bio</button>' +
      '<a class="auth-btn" href="/comunidade.html">Ver a comunidade →</a>' +
      '<a class="auth-btn" href="#" id="perfil-sair">Sair</a></div>' +
      '<p class="comment-status" id="perfil-status"></p></div></div>' +
      '<h2 style="font:600 24px \'Playfair Display\',Georgia,serif;color:#f5f5f2">Minhas curtidas</h2><ul class="profile-list" id="perfil-curtidas"><li>Carregando...</li></ul>' +
      '<h2 style="font:600 24px \'Playfair Display\',Georgia,serif;color:#f5f5f2">Meus comentários</h2><ul class="profile-list" id="perfil-comentarios"><li>Carregando...</li></ul>';

    var saveBtn = document.getElementById("perfil-salvar");
    var status = document.getElementById("perfil-status");
    if (saveBtn) saveBtn.addEventListener("click", async function () {
      var ta = document.getElementById("perfil-bio");
      var text = ta ? ta.value.trim().slice(0, 280) : "";
      try { localStorage.setItem(LS_BIO, text); } catch (e) { /* ignora */ }
      if (c) {
        try {
          var r = await c.from("perfis").upsert({ user_id: user.id, nome: name, foto: avatar || null, bio: text, updated_at: new Date().toISOString() });
          if (r.error) { if (status) status.textContent = "Bio salva neste aparelho. A tabela de perfis ainda não existe no Supabase."; return; }
        } catch (e) { /* ignora */ }
      }
      if (status) status.textContent = "Bio salva.";
    });
    var sair = document.getElementById("perfil-sair");
    if (sair) sair.addEventListener("click", async function (ev) {
      ev.preventDefault();
      await window.UJCAuth.signOut();
      window.location.reload();
    });

    /* Curtidas: slugs salvos neste aparelho + curtidas no servidor. */
    var likedSlugs = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(LS_LIKE) === 0) likedSlugs.push(k.slice(LS_LIKE.length));
      }
    } catch (e) { /* ignora */ }
    if (c) {
      try {
        var lr = await c.from("curtidas").select("artigo_slug").eq("user_id", user.id).limit(100);
        if (!lr.error && lr.data) lr.data.forEach(function (row) {
          if (likedSlugs.indexOf(row.artigo_slug) === -1) likedSlugs.push(row.artigo_slug);
        });
      } catch (e) { /* ignora */ }
    }
    var curtidasEl = document.getElementById("perfil-curtidas");
    var articles = await fetchArticles();
    var bySlug = {};
    articles.forEach(function (a) { bySlug[a.slug] = a; });
    if (curtidasEl) {
      curtidasEl.innerHTML = likedSlugs.length
        ? likedSlugs.map(function (s) {
            var a = bySlug[s];
            return a ? '<li><a href="' + esc(a.path) + '">' + esc(a.title) + "</a>" + '<div class="profile-list-meta">' + esc(a.category || "") + "</div></li>"
              : '<li>' + esc(s) + "</li>";
          }).join("")
        : "<li>Você ainda não curtiu nenhuma matéria.</li>";
    }

    var comentariosEl = document.getElementById("perfil-comentarios");
    if (comentariosEl) {
      var done = false;
      if (c) {
        try {
          var cr = await c.from("comentarios").select("id,artigo_slug,artigo_titulo,texto,created_at")
            .eq("user_id", user.id).order("created_at", { ascending: false }).limit(20);
          if (!cr.error && cr.data) {
            comentariosEl.innerHTML = cr.data.length
              ? cr.data.map(function (row) {
                  return "<li>“" + esc(row.texto) + "”" + '<div class="profile-list-meta"><a href="/descobertas/' + esc(row.artigo_slug) + '.html">' + esc(row.artigo_titulo || "Ver a matéria") + " →</a></div></li>";
                }).join("")
              : "<li>Você ainda não comentou nenhuma matéria.</li>";
            done = true;
          }
        } catch (e) { /* ignora */ }
      }
      if (!done) comentariosEl.innerHTML = "<li>Seus comentários aparecem aqui quando a tabela de comentários existir no Supabase.</li>";
    }
  }

  /* ---------------- Inicialização ---------------- */

  function init() {
    initShare();
    initLikes();
    initComments();
    initLoginButtons();
    initAuthSlots();
    renderEmAlta();
    renderFeed();
    renderProfile();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  window.UJCComunidade = {
    refreshLike: refreshLike,
    loadComments: loadComments
  };
})();
