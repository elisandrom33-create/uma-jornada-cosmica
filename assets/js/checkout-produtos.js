// Checkout Pix do pacote (livro + audiolivro) e do audiolivro avulso.
// Segue o mesmo fluxo de assets/js/site.js (checkout do livro):
// formulário (nome + e-mail) -> POST /api/criar-pix-* -> QR Code Pix ->
// polling de /api/status-pix-* a cada 5 s -> mensagem de entrega.
// NÃO mexer em site.js nem nas APIs de assinatura; este arquivo só
// adiciona os dois produtos novos (preços confirmados pelo usuário em
// 09/12/2026: pacote R$ 19,90; audiolivro avulso R$ 9,90).
(() => {
  function initPixCheckout(config) {
    const form = document.getElementById(config.formId);
    if (!form) return;

    const payButton = document.getElementById(config.payButtonId);
    const formMessage = document.getElementById(config.messageId);
    const pixPanel = document.getElementById(config.panelId);
    const pixQr = document.getElementById(config.qrId);
    const pixCode = document.getElementById(config.codeId);
    const paymentStatus = document.getElementById(config.statusId);
    const copyButton = document.getElementById(config.copyId);

    let paymentId = null;
    let buyerEmail = '';
    let pollTimer = null;
    let checking = false;

    async function requestJson(url, options) {
      const response = await fetch(url, options);
      const raw = await response.text();
      let data;

      try {
        data = raw ? JSON.parse(raw) : {};
      } catch {
        throw new Error(response.ok
          ? 'O servidor respondeu em um formato inesperado. Tente novamente em instantes.'
          : 'O serviço de pagamento está temporariamente indisponível. Tente novamente em alguns minutos.');
      }

      if (!response.ok) {
        throw new Error(data.error || 'Não foi possível concluir a solicitação.');
      }
      return data;
    }

    function showStatus(message, state) {
      paymentStatus.textContent = message;
      paymentStatus.dataset.state = state || 'pending';
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      formMessage.textContent = '';

      if (!form.reportValidity()) return;

      const nome = document.getElementById(config.nameId).value.trim();
      buyerEmail = document.getElementById(config.emailId).value.trim();

      payButton.disabled = true;
      payButton.textContent = 'Gerando Pix…';

      try {
        const data = await requestJson(config.createUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
          body: JSON.stringify({ nome, email: buyerEmail })
        });

        if (!data.payment_id || !data.qr_code || !data.qr_code_base64) {
          throw new Error('O pagamento foi iniciado, mas o QR Code não foi retornado. Entre em contato com o suporte antes de tentar novamente.');
        }

        paymentId = String(data.payment_id);
        pixCode.value = data.qr_code;
        pixQr.src = 'data:image/png;base64,' + data.qr_code_base64;
        pixPanel.hidden = false;
        showStatus('Aguardando confirmação do pagamento…', 'pending');
        pixPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

        if (pollTimer) window.clearInterval(pollTimer);
        pollTimer = window.setInterval(checkPayment, 5000);
        checkPayment();
      } catch (error) {
        formMessage.textContent = error.message || 'Não foi possível gerar o Pix. Tente novamente.';
      } finally {
        payButton.disabled = false;
        payButton.innerHTML = config.payButtonLabel;
      }
    });

    async function checkPayment() {
      if (!paymentId || checking) return;
      checking = true;

      try {
        const data = await requestJson(config.statusUrl + '?payment_id=' + encodeURIComponent(paymentId));

        if (data.status === 'approved' && data.delivery_status === 'enviado') {
          window.clearInterval(pollTimer);
          showStatus('Pagamento confirmado! ' + config.deliveredMessage + ' ' + buyerEmail + '. Confira também a caixa de spam.', 'success');
        } else if (data.status === 'approved' && data.delivery_status === 'falhou') {
          window.clearInterval(pollTimer);
          showStatus('Pagamento confirmado, mas o envio do e-mail precisa de atendimento. Escreva para contato@umajornadacosmica.com.br.', 'error');
        } else if (data.status === 'approved') {
          showStatus('Pagamento confirmado! Estamos preparando o envio…', 'pending');
        } else if (data.status === 'rejected' || data.status === 'cancelled') {
          window.clearInterval(pollTimer);
          showStatus('O pagamento não foi aprovado. Se desejar, gere um novo Pix.', 'error');
        } else {
          showStatus('Pix gerado. Aguardando a confirmação do banco…', 'pending');
        }
      } catch {
        showStatus('Não foi possível atualizar o status agora. Vamos tentar novamente automaticamente.', 'pending');
      } finally {
        checking = false;
      }
    }

    copyButton.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(pixCode.value);
        copyButton.textContent = 'Código copiado!';
      } catch {
        pixCode.focus();
        pixCode.select();
        showStatus('Selecione e copie o código Pix manualmente.', 'pending');
      }
    });
  }

  initPixCheckout({
    formId: 'purchase-form-bundle',
    nameId: 'bundle-name',
    emailId: 'bundle-email',
    payButtonId: 'pay-button-bundle',
    payButtonLabel: 'Gerar Pix de R$ 19,90 <span aria-hidden="true">→</span>',
    messageId: 'form-message-bundle',
    panelId: 'pix-panel-bundle',
    qrId: 'pix-qr-bundle',
    codeId: 'pix-code-bundle',
    copyId: 'copy-pix-bundle',
    statusId: 'payment-status-bundle',
    createUrl: '/api/criar-pix-bundle',
    statusUrl: '/api/status-pix-bundle',
    deliveredMessage: 'O livro e o audiolivro foram enviados para'
  });

  initPixCheckout({
    formId: 'purchase-form-audiolivro',
    nameId: 'audiolivro-name',
    emailId: 'audiolivro-email',
    payButtonId: 'pay-button-audiolivro',
    payButtonLabel: 'Gerar Pix de R$ 9,90 <span aria-hidden="true">→</span>',
    messageId: 'form-message-audiolivro',
    panelId: 'pix-panel-audiolivro',
    qrId: 'pix-qr-audiolivro',
    codeId: 'pix-code-audiolivro',
    copyId: 'copy-pix-audiolivro',
    statusId: 'payment-status-audiolivro',
    createUrl: '/api/criar-pix-audiolivro',
    statusUrl: '/api/status-pix-audiolivro',
    deliveredMessage: 'O audiolivro foi enviado para'
  });
})();
