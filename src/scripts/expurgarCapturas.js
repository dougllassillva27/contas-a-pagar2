#!/usr/bin/env node
// ==============================================================================
// expurgarCapturas.js - retenção de 30 dias da fila de capturas
// ==============================================================================
// Apaga capturas FECHADAS mais antigas que o prazo (texto bruto da notificação é
// dado sensível: final de cartão e valor). Nunca apaga o que está aberto.
// Roda no timer do host: docker exec contas-a-pagar node src/scripts/expurgarCapturas.js [dias]
// ==============================================================================

'use strict';

const capturas = require('../repositories/ComprasCapturadasRepository');
const db = require('../config/db');

async function principal() {
  const dias = Number(process.argv[2]) || 30;
  try {
    const removidas = await capturas.expurgar(dias);
    console.log(`✅ Expurgo de ${dias} dias: ${removidas} captura(s) removida(s)`);
  } catch (err) {
    console.error('❌ Erro no expurgo de capturas:', err.message);
    process.exitCode = 1;
  } finally {
    await db.end().catch(() => {});
  }
}

principal();
