#!/usr/bin/env node
// ==============================================================================
// criarDispositivo.js — gera o token do app Android (captura por notificação)
// ==============================================================================
// Uso:
//   node src/scripts/criarDispositivo.js "Galaxy S23" [usuarioId]
//   node src/scripts/criarDispositivo.js --listar
//   node src/scripts/criarDispositivo.js --revogar <id>
//
// O token é impresso UMA vez e guardado só como hash sha256. Ele vai no header
// x-device-token do app, e não dá acesso a nada além de capturar/confirmar compra
// do próprio dono (o API_TOKEN global continua sendo outro segredo).
// ==============================================================================

'use strict';

const crypto = require('crypto');
const db = require('../config/db');
const { hashToken } = require('../middlewares/deviceAuth');

async function criar(nome, usuarioId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const { rows } = await db.query(
    `INSERT INTO dispositivos (usuario_id, nome, token_hash)
     VALUES ($1, $2, $3)
     RETURNING id, nome, criado_em`,
    [usuarioId, nome, hashToken(token)]
  );
  console.log('✅ Dispositivo criado');
  console.log('   id:', rows[0].id, '| nome:', rows[0].nome, '| usuário:', usuarioId);
  console.log('');
  console.log('   TOKEN (aparece só agora, guarde no app):');
  console.log('   ' + token);
  console.log('');
}

async function listar() {
  const { rows } = await db.query(
    `SELECT d.id, d.nome, u.Nome AS usuario, d.criado_em, d.ultimo_uso_em, d.revogado_em
       FROM dispositivos d JOIN Usuarios u ON u.Id = d.usuario_id
      ORDER BY d.id`
  );
  if (!rows.length) return console.log('Nenhum dispositivo cadastrado.');
  console.table(rows);
}

async function revogar(id) {
  const { rowCount } = await db.query(
    'UPDATE dispositivos SET revogado_em = NOW() WHERE id = $1 AND revogado_em IS NULL',
    [id]
  );
  console.log(rowCount ? `✅ dispositivo ${id} revogado` : `⚠️ dispositivo ${id} não encontrado ou já revogado`);
}

async function principal() {
  const args = process.argv.slice(2);
  try {
    if (args[0] === '--listar') return await listar();
    if (args[0] === '--revogar') return await revogar(parseInt(args[1], 10));

    const nome = args[0];
    if (!nome) {
      console.error('Uso: node src/scripts/criarDispositivo.js "Galaxy S23" [usuarioId]');
      process.exitCode = 1;
      return;
    }
    const usuarioId = parseInt(args[1] || '1', 10);
    if (!Number.isInteger(usuarioId) || usuarioId <= 0) {
      console.error('usuarioId inválido');
      process.exitCode = 1;
      return;
    }
    await criar(nome, usuarioId);
  } finally {
    await db.end().catch(() => {});
  }
}

principal().catch((err) => {
  console.error('❌ Erro:', err.message);
  process.exitCode = 1;
});
