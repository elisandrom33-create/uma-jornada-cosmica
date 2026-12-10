/* OneSignal Web Push — Uma Jornada Cósmica
 * SDK v16. A fila é criada e recebe init ANTES de carregar o SDK.
 */
(function () {
  "use strict";

  var appId = "c987277b-bf32-4654-a7f1-ce47fe3c266d";
  var safariWebId = "web.onesignal.auto.1f1e5b5b-9f41-4253-8171-f20d7e1a840b";

  window.OneSignalDeferred = window.OneSignalDeferred || [];
  window.OneSignalDeferred.push(async function (OneSignal) {
    await OneSignal.init({
      appId: appId,
      safari_web_id: safariWebId,
      promptOptions: {
        slidedown: {
          prompts: [
            {
              type: "push",
              autoPrompt: true,
              delay: {
                pageViews: 1,
                timeDelay: 10
              },
              text: {
                actionMessage: "Receba novidades de ciência, história e conhecimento da Uma Jornada Cósmica.",
                acceptButton: "Ativar notificações",
                cancelButton: "Agora não"
              }
            }
          ]
        }
      },
      welcomeNotification: {
        title: "Uma Jornada Cósmica",
        message: "Inscrição confirmada! Em breve, novas descobertas chegam até você."
      }
    });
  });

  var script = document.createElement("script");
  script.src = "https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js";
  script.defer = true;
  script.onerror = function () {
    console.error("[OneSignal] Não foi possível carregar o SDK.");
  };
  document.head.appendChild(script);
})();
