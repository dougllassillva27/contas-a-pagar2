// ==============================================================================
// 📲 CAPTURA POR NOTIFICAÇÃO (app Android) — M2M com token de dispositivo
// ==============================================================================
// Montado ANTES do authMiddleware, como a integração M2M. Não usa sessão e não
// aceita usuário no corpo: o dono vem do token do aparelho (req.dispositivo).
//
// Contrato:
//   POST /api/v1/integracao/notificacao
//     { fonte, origem_id?, titulo, texto, recebido_em? }
//     -> 202 { aceito: true, criado, id, status, valor, estabelecimento }
//     -> 202 { aceito: false, motivo: 'nao_e_compra' | 'fonte_nao_permitida' }
//   GET  /api/v1/integracao/notificacao/pendentes         -> fila + resumo
//   POST /api/v1/integracao/notificacao/:id/confirmar     { resposta? | terceiro, complemento, parcelas }
//   POST /api/v1/integracao/notificacao/:id/ignorar
// ==============================================================================

const express = require('express');
const service = require('../services/comprasCapturadasService');
const capturas = require('../repositories/ComprasCapturadasRepository');

function responderErro(res, err) {
  if (err instanceof service.ErroCaptura) {
    return res.status(err.http).json({ success: false, error: err.codigo, mensagem: err.message });
  }
  // Nunca logar o corpo: ele carrega texto de notificação bancária.
  console.error('❌ [NOTIFICACAO] erro:', err.message);
  return res.status(500).json({ success: false, error: 'erro_interno' });
}

module.exports = function ({ deviceAuth, limiter } = {}) {
  // Router criado DENTRO da factory: um `express.Router()` no topo do módulo é
  // compartilhado entre montagens e a segunda montagem herda os handlers da
  // primeira (com o auth e o limiter errados).
  const router = express.Router();
  const auth = deviceAuth || ((req, res, next) => next());
  const limite = limiter || ((req, res, next) => next());

  router.post('/api/v1/integracao/notificacao', limite, auth, async (req, res) => {
    try {
      const resultado = await service.registrar(req.dispositivo.usuarioId, req.body || {});
      return res.status(202).json({ success: true, ...resultado });
    } catch (err) {
      return responderErro(res, err);
    }
  });

  router.get('/api/v1/integracao/notificacao/pendentes', limite, auth, async (req, res) => {
    try {
      const usuarioId = req.dispositivo.usuarioId;
      const [itens, resumo, donos] = await Promise.all([
        capturas.listar(usuarioId, { status: req.query.status, limite: req.query.limite }),
        capturas.resumo(usuarioId),
        capturas.listarTerceirosPorUso(usuarioId),
      ]);
      return res.json({ success: true, resumo, itens, donos: donos.slice(0, 4) });
    } catch (err) {
      return responderErro(res, err);
    }
  });

  router.post('/api/v1/integracao/notificacao/:id/confirmar', limite, auth, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ success: false, error: 'id_invalido' });
      }
      const resultado = await service.confirmar(req.dispositivo.usuarioId, id, req.body || {});
      return res.json({ success: true, ...resultado });
    } catch (err) {
      return responderErro(res, err);
    }
  });

  router.post('/api/v1/integracao/notificacao/:id/ignorar', limite, auth, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ success: false, error: 'id_invalido' });
      }
      const resultado = await service.ignorar(req.dispositivo.usuarioId, id);
      return res.json({ success: true, ...resultado });
    } catch (err) {
      return responderErro(res, err);
    }
  });

  return router;
};
