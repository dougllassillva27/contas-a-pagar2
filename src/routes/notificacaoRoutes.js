// ==============================================================================
// 📲 CAPTURA POR NOTIFICAÇÃO (app Android) - M2M com token de dispositivo
// ==============================================================================
// Montado ANTES do authMiddleware, como a integração M2M. Não usa sessão e não
// aceita usuário no corpo: o usuário destino é o DONO DO BANCO (registro em
// pacotesNotificacao.js), resolvido pela `fonte` que chegou.
//
// Contrato:
//   GET  /api/v1/integracao/notificacao/catalogo            -> bancos + destino + aparelho
//   POST /api/v1/integracao/notificacao
//     { fonte, origem_id?, titulo, texto, recebido_em? }
//     -> 202 { aceito: true, criado, id, status, valor, estabelecimento, destino }
//     -> 202 { aceito: false, motivo: 'nao_e_compra' | 'fonte_nao_permitida' }
//   GET  /api/v1/integracao/notificacao/pendentes?banco=<id>  -> fila do dono do banco
//   POST /api/v1/integracao/notificacao/:id/confirmar     { resposta? | terceiro, complemento, parcelas }
//   POST /api/v1/integracao/notificacao/:id/ignorar
// ==============================================================================

const express = require('express');
const service = require('../services/comprasCapturadasService');
const pacotes = require('../services/pacotesNotificacao');
const capturas = require('../repositories/ComprasCapturadasRepository');

function responderErro(res, err) {
  if (err instanceof service.ErroCaptura) {
    return res.status(err.http).json({ success: false, error: err.codigo, mensagem: err.message });
  }
  // Nunca logar o corpo: ele carrega texto de notificação bancária.
  console.error('❌ [NOTIFICACAO] erro:', err.message);
  return res.status(500).json({ success: false, error: 'erro_interno' });
}

/**
 * Resolve a captura pelo id e confere a consistência com o registro de bancos:
 * o dono da captura precisa ser o dono do banco da própria `fonte`. Qualquer
 * divergência (não existe, banco fora do registro, dono trocado) é "não
 * encontrada" - o 404 não serve de oráculo de existência.
 */
async function capturaDoRegistro(id) {
  const captura = await capturas.buscarPorId(id);
  if (!captura) return null;
  const pacote = pacotes.pacoteDaFonte(captura.fonte);
  if (!pacote) return null;
  const dono = await pacotes.usuarioDoPacote(pacote);
  if (!dono || Number(dono.id) !== Number(captura.usuario_id)) return null;
  return captura;
}

function semTextoBruto(itens) {
  return itens.map(({ texto_bruto, ...resto }) => resto);
}

module.exports = function ({ deviceAuth, limiter } = {}) {
  // Router criado DENTRO da factory: um `express.Router()` no topo do módulo é
  // compartilhado entre montagens e a segunda montagem herda os handlers da
  // primeira (com o auth e o limiter errados).
  const router = express.Router();
  const auth = deviceAuth || ((req, res, next) => next());
  const limite = limiter || ((req, res, next) => next());

  router.get('/api/v1/integracao/notificacao/catalogo', limite, auth, async (req, res) => {
    try {
      const padrao = await pacotes.usuarioPorId(req.dispositivo.usuarioId);
      const lista = [];
      for (const pacote of pacotes.listarPacotes()) {
        const dono = await pacotes.usuarioDoPacote(pacotes.pacotePorId(pacote.id));
        lista.push({ ...pacote, destino: dono ? { id: dono.id, nome: dono.nome } : null });
      }
      return res.json({
        success: true,
        aparelho: {
          id: req.dispositivo.id,
          nome: req.dispositivo.nome || '',
          usuario_padrao: padrao ? { id: padrao.id, nome: padrao.nome } : null,
        },
        pacotes: lista,
      });
    } catch (err) {
      return responderErro(res, err);
    }
  });

  router.post('/api/v1/integracao/notificacao', limite, auth, async (req, res) => {
    try {
      const resultado = await service.registrar(req.body || {}, { dispositivoId: req.dispositivo.id });
      return res.status(202).json({ success: true, ...resultado });
    } catch (err) {
      return responderErro(res, err);
    }
  });

  router.get('/api/v1/integracao/notificacao/pendentes', limite, auth, async (req, res) => {
    try {
      const bancoPedido = String(req.query.banco || '').trim();
      let usuarioId = req.dispositivo.usuarioId;
      let destino = null;
      if (bancoPedido) {
        const pacote = pacotes.pacotePorId(bancoPedido);
        if (!pacote) {
          return res.status(400).json({ success: false, error: 'banco_invalido' });
        }
        destino = await pacotes.usuarioDoPacote(pacote);
        if (!destino) {
          return res.status(500).json({ success: false, error: 'erro_interno' });
        }
        usuarioId = destino.id;
      }
      const [itens, resumo, donos] = await Promise.all([
        capturas.listar(usuarioId, { status: req.query.status, limite: req.query.limite }),
        capturas.resumo(usuarioId),
        capturas.listarTerceirosPorUso(usuarioId),
      ]);
      // Fila de outro usuário: o aparelho não recebe o texto bruto da notificação
      // (carrega final de cartão e valor); o app não usa esse campo.
      const visiveis = destino && Number(destino.id) !== Number(req.dispositivo.usuarioId)
        ? semTextoBruto(itens)
        : itens;
      return res.json({
        success: true,
        resumo,
        itens: visiveis,
        donos: donos.slice(0, 4),
        ...(destino ? { destino: { id: destino.id, nome: destino.nome } } : {}),
      });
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
      const captura = await capturaDoRegistro(id);
      if (!captura) {
        return res.status(404).json({ success: false, error: 'captura_nao_encontrada' });
      }
      const resultado = await service.confirmar(Number(captura.usuario_id), id, req.body || {});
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
      const captura = await capturaDoRegistro(id);
      if (!captura) {
        return res.status(404).json({ success: false, error: 'captura_nao_encontrada' });
      }
      const resultado = await service.ignorar(Number(captura.usuario_id), id);
      return res.json({ success: true, ...resultado });
    } catch (err) {
      return responderErro(res, err);
    }
  });

  return router;
};
