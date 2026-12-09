import { validarAssinante } from './_lib/assinante.js';

function sendJson(res, status, payload) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('Vary', 'Authorization');
  return res.status(status).json(payload);
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendJson(res, 405, { error: 'Método não permitido.' });
  }

  const result = await validarAssinante(req);
  if (!result.ok) {
    if (result.status === 403) {
      return sendJson(res, 200, { active: false, email: null });
    }
    return sendJson(res, result.status, { error: result.error });
  }

  return sendJson(res, 200, { active: true, email: result.user.email });
}
