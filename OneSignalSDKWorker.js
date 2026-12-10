/* OneSignalSDKWorker.js — Uma Jornada Cósmica
 *
 * Service worker do OneSignal Web Push (SDK v16, modelo de usuário).
 * Conteúdo padrão da documentação atual do OneSignal
 * (https://documentation.onesignal.com/docs/en/web-sdk-setup):
 * uma única linha que importa o SDK do worker a partir do CDN oficial.
 *
 * O arquivo vive na raiz do site e é servido em
 * https://www.umajornadacosmica.com.br/OneSignalSDKWorker.js
 * (o SDK procura o worker na raiz, salvo se serviceWorkerPath for
 * informado no init — não é o caso aqui).
 *
 * NÃO editar este arquivo: qualquer mudança aqui quebra o registro
 * do service worker para todos os inscritos.
 */
importScripts("https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.sw.js");
