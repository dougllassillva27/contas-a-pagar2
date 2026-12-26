// ==============================================================================
// deviceAuth — autenticação do app Android por token de DISPOSITIVO
// ==============================================================================
// O app do celular NÃO recebe o API_TOKEN global: aquele token abre rotas de dono
// (ex.: copiar-mensal) e um APK vazado copiaria o mês inteiro da conta.
//
// Aqui cada aparelho tem um token próprio, guardado só como hash (sha256), com
// usuário dono, nome, último uso e revogação. O usuário do request vem SEMPRE do
// token, nunca do corpo.
//
// Token novo: node src/scripts/criarDispositivo.js "Galaxy S23" <usuarioId>
// ==============================================================================

const crypto = require('crypto');
const db = require('../config/db');

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

/** Compara duas strings em tempo constante (tamanhos diferentes nunca são iguais). */
function compararSeguro(a, b) {
  const bufA = Buffer.from(String(a || ''));
  const bufB = Buffer.from(String(b || ''));
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function criarDeviceAuth() {
  return async function deviceAuth(req, res, next) {
    try {
      const token = String(req.headers['x-device-token'] || '').trim();
      if (!token) {
        return res.status(401).json({ success: false, error: 'dispositivo não autenticado' });
      }

      const hash = hashToken(token);
      const resultado = await db.query(
        `SELECT id, usuario_id, nome, token_hash FROM dispositivos
          WHERE token_hash = $1 AND revogado_em IS NULL
          LIMIT 1`,
        [hash]
      );
      const linha = resultado.rows[0];
      if (!linha || !compararSeguro(linha.token_hash, hash)) {
        return res.status(401).json({ success: false, error: 'dispositivo não autorizado' });
      }

      req.dispositivo = { id: linha.id, usuarioId: linha.usuario_id, nome: linha.nome || '' };
      // Telemetria de uso não pode derrubar a captura da compra.
      db.query('UPDATE dispositivos SET ultimo_uso_em = NOW() WHERE id = $1', [linha.id]).catch(() => {});
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

module.exports = { criarDeviceAuth, hashToken, compararSeguro };
