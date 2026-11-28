// ==============================================================================
// 🧾 COMPRAS CAPTURADAS — tela Entrada (sessão do app web)
// ==============================================================================
// Montado dentro de apiRoutes, portanto DEPOIS de authMiddleware e csrfProtect.
// O usuário vem SEMPRE de req.session.user.id; nenhuma rota aceita id de usuário
// no corpo ou na query.
// ==============================================================================

const express = require('express');
const service = require('../../services/comprasCapturadasService');
const capturas = require('../../repositories/ComprasCapturadasRepository');

function responderErro(res, err) {
  if (err instanceof service.ErroCaptura) {
    return res.status(err.http).json({ success: false, error: err.codigo, mensagem: err.message });
  }
  console.error('❌ [COMPRAS-CAPTURADAS] erro:', err.message);
  return res.status(500).json({ success: false, error: 'erro_interno' });
}

module.exports = function () {
  // Router dentro da factory (mesmo motivo do notificacaoRoutes: router de módulo
  // vaza handlers entre montagens).
  const router = express.Router();

  // Lista + saúde da captura (última captura recebida, contagem por status).
  router.get('/api/compras-capturadas', async (req, res) => {
    try {
      const usuarioId = req.session.user.id;
      const [itens, resumo, donos] = await Promise.all([
        capturas.listar(usuarioId, { status: req.query.status, limite: req.query.limite }),
        capturas.resumo(usuarioId),
        capturas.listarTerceirosPorUso(usuarioId),
      ]);
      return res.json({ success: true, resumo, itens, donos });
    } catch (err) {
      return responderErro(res, err);
    }
  });

  router.post('/api/compras-capturadas/:id/confirmar', async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ success: false, error: 'id_invalido' });
      }
      const resultado = await service.confirmar(req.session.user.id, id, req.body || {});
      return res.json({ success: true, ...resultado });
    } catch (err) {
      return responderErro(res, err);
    }
  });

  router.post('/api/compras-capturadas/:id/ignorar', async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ success: false, error: 'id_invalido' });
      }
      const resultado = await service.ignorar(req.session.user.id, id);
      return res.json({ success: true, ...resultado });
    } catch (err) {
      return responderErro(res, err);
    }
  });

  router.post('/api/compras-capturadas/:id/restaurar', async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ success: false, error: 'id_invalido' });
      }
      const resultado = await service.restaurar(req.session.user.id, id);
      return res.json({ success: true, ...resultado });
    } catch (err) {
      return responderErro(res, err);
    }
  });

  return router;
};
