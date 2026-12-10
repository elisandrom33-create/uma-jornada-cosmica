/* onesignal-init.js — Uma Jornada Cósmica
 *
 * Inicialização do OneSignal Web Push (SDK v16, modelo de usuário).
 *
 * COMO LIGAR (coordenador): incluir no <head> dos templates, DEPOIS
 * de colar o App ID abaixo:
 *   <script src="/assets/js/onesignal-init.js" defer></script>
 * NÃO incluir em nenhuma página antes de o App ID estar preenchido.
 *
 * COMO OBTER O APP ID (o usuário faz pessoalmente, ver
 * ~/workspace/ecossistema/fase2/lote-c-distribuicao-push-pauta.md §3):
 * criar conta gratuita em onesignal.com, criar um app Web Push e
 * copiar o App ID para a constante ONESIGNAL_APP_ID abaixo.
 *
 * SEGURANÇA: o App ID é um identificador público do app — NÃO é
 * chave secreta e pode viver no frontend. A chave REST da API do
 * OneSignal (usada para enviar pushes pelo servidor) NUNCA vai para
 * este arquivo, para o repo ou para o frontend.
 *
 * COMPORTAMENTO SEM APP ID: o script NÃO FAZ NADA — não carrega o
 * SDK, não registra service worker, não pede permissão e não escreve
 * erro no console. É seguro deixar o arquivo no site vazio.
 */
var ONESIGNAL_APP_ID = "c987277b-bf32-4654-a7f1-ce47fe3c266d"; // App ID público do OneSignal

(function () {
  "use strict";

  // Sem App ID: inofensivo por desenho — sai sem tocar em nada.
  if (!ONESIGNAL_APP_ID || !String(ONESIGNAL_APP_ID).trim()) {
    return;
  }

  // Carrega o SDK da página (v16) a partir do CDN oficial e inicializa
  // quando ele estiver pronto. O service worker OneSignalSDKWorker.js
  // (raiz do site) é localizado automaticamente pelo SDK.
  var script = document.createElement("script");
  script.src = "https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js";
  script.defer = true;
  script.onload = function () {
    window.OneSignalDeferred = window.OneSignalDeferred || [];
    window.OneSignalDeferred.push(async function (OneSignal) {
      await OneSignal.init({
        appId: ONESIGNAL_APP_ID,
      });
    });
  };
  document.head.appendChild(script);
})();