#!/usr/bin/env node
// ==============================================================================
// classificarRecorrentes.js — fecha capturas abertas que já são recorrência lançada
// ==============================================================================
// Uso (dry-run por padrão):
//   docker exec -w /app contas-a-pagar node src/scripts/classificarRecorrentes.js
//   docker exec -w /app contas-a-pagar node src/scripts/classificarRecorrentes.js --aplicar
//
// Só olha capturas com status aberto (pendente/sem_valor). Usa a MESMA regra do
// registro (capturaRecorrenteService): obrigação recorrente com lançamento no mês,
// valor total dentro da tolerância, âncora por parcela ou descrição, candidato
// único e lançamento ainda não consumido.
// ==============================================================================

'use strict';

const db = require('../config/db');
const capturas = require('../repositories/ComprasCapturadasRepository');
const service = require('../services/capturaRecorrenteService');

const arg = (nome, padrao = null) => {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : padrao;
};
const APLICAR = process.argv.includes('--aplicar');
const USUARIO_ID = Number(arg('usuario', 1));

const brl = (n) => 'R$ ' + Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dia = (v) => {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '?';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
};

async function main() {
  console.log(`\n${APLICAR ? 'APLICANDO' : 'DRY-RUN'} — usuário ${USUARIO_ID}\n`);

  const abertas = await capturas.listar(USUARIO_ID, { limite: 500 });
  console.log(`capturas abertas: ${abertas.length}`);

  let encontradas = 0;
  let gravadas = 0;

  for (const captura of abertas) {
    const achado = await service.classificarCaptura(USUARIO_ID, captura, { gravar: false });
    if (!achado) continue;
    encontradas += 1;

    const alvos = achado.lancamentos
      .map((l) => `#${l.id} "${l.descricao}" ${brl(l.valor)} venc ${l.venc || '-'}`)
      .join(' + ');
    console.log(
      `   #${captura.id} ${captura.estabelecimento} ${brl(captura.valor)} ${dia(captura.ocorrida_em)}` +
        ` -> recorrência "${achado.obrigacao.descricao}" (${brl(achado.obrigacao.valorTotal)}, ${achado.motivo}): ${alvos}`
    );

    if (APLICAR) {
      const gravado = await service.classificarCaptura(USUARIO_ID, captura);
      if (gravado) gravadas += 1;
    }
  }

  console.log(`\nclassificáveis: ${encontradas}`);
  if (!APLICAR) {
    console.log('Nada foi alterado. Rode com --aplicar para executar.\n');
    return;
  }
  console.log(`✓ ${gravadas} capturas marcadas como recorrente.\n`);
}

main()
  .catch(async (err) => {
    console.error('✗ classificarRecorrentes falhou:', err.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.pool?.end?.().catch(() => {});
  });
