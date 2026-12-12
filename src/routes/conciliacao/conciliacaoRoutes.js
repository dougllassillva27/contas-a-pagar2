// ==============================================================================
// conciliacaoRoutes — confronto fatura do banco (Pluggy) x lançamentos do app
// ==============================================================================
// GET  /api/conciliacao/cartao      → diff do mês (usa cache da última sync)
// POST /api/conciliacao/sincronizar → busca na Pluggy e atualiza o cache
// GET  /api/recorrencias            → lista recorrências do cartão
// POST /api/recorrencias            → cria
// PATCH /api/recorrencias/:id       → atualiza (inclusive ativar/desativar)
//
// Não importa transação nenhuma para Lancamentos: a Pluggy é fonte de leitura, os
// lançamentos continuam manuais. O único caminho de escrita em lançamento é o
// botão "confirmar casados", que reusa /api/lancamentos/conferido-extrato-lote.
// ==============================================================================

const express = require('express');
const router = express.Router();
const asyncHandler = require('../../helpers/asyncHandler');
const pluggy = require('../../services/pluggyService');
const {
  conciliar,
  resolverRecorte,
  competenciaDoVencimento,
  mesDominante,
  faixaDeDatas,
  foraDaCompetencia,
  valorEmBrl,
} = require('../../services/conciliacaoService');

// A Pluggy busca fatura e transações cerca de uma vez por dia (e mediu-se ~2 dias
// entre a compra e a linha aparecer). Sincronizar de 15 em 15 min era chamada à API
// que não podia devolver nada novo: 12 h alinha a tela ao ritmo do conector. O botão
// "Sincronizar banco" continua disponível para quem quiser forçar.
const TTL_CACHE_MS = 12 * 60 * 60 * 1000;
const DIAS_JANELA = 45; // busca transações cobrindo o ciclo atual

function hojeISO() {
  return new Date().toISOString().slice(0, 10);
}

function deslocar(iso, dias) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

// Transações da fatura aberta = as ainda não faturadas (PENDING), mais as já
// postadas que ainda não entraram em nenhuma fatura fechada.
// Descarta as projeções do conector: parcela futura projetada vem com
// billForecastDate "0001-01" e billPostDate null, e não é cobrança do ciclo
// (caso real: empréstimo JIM aparecia como 1/12 e 7/12 na mesma data).
function ehProjecao(t) {
  const meta = t?.creditCardMetadata || {};
  const previsao = String(meta.billForecastDate || '');
  return !meta.billPostDate && (!previsao || previsao.startsWith('0001'));
}

// Pagamento de fatura não é compra: se entrar, a fatura "aberta" dá negativo.
function ehPagamentoFatura(t) {
  return /pagamento\s*(de\s*)?fatura|pagto\s*fatura/i.test(t.description || '');
}

// Cache compartilhado pelo diff e pelo extrato: só chama a Pluggy quando o
// pluggy_sync passou de TTL_CACHE_MS (ou não existe). Quando a chamada falha e já
// havia cache, devolve o cache antigo com aviso em vez de derrubar a tela.
async function carregarSync(userId, repo) {
  const sync = await repo.getPluggySync(userId);
  const idade = sync && sync.atualizadoEm ? Date.now() - new Date(sync.atualizadoEm).getTime() : Infinity;
  if (idade <= TTL_CACHE_MS) return { sync, aviso: null };
  try {
    await sincronizar(userId, repo);
    return { sync: await repo.getPluggySync(userId), aviso: null };
  } catch (err) {
    return { sync, aviso: err.message };
  }
}

// Fatura do banco para o painel da tela: usa o MESMO cache do diff (pluggy_sync) e
// só vai à Pluggy quando o cache passou de TTL_CACHE_MS. Cada linha vem com o que
// existe no app (casado, rateio, valor diferente, sem par), porque é isso que
// responde "essa compra o banco mostrou e eu não lancei?".
async function lerFaturaDoBanco(userId, repo) {
  if (!pluggy.estaConfigurado()) {
    return { configurado: false, motivo: 'PLUGGY_* não configurado no .env' };
  }

  const { sync, aviso } = await carregarSync(userId, repo);
  if (!sync) return { configurado: true, erro: aviso || 'Nenhuma sincronização disponível' };

  const transacoes = (sync.transacoes || []).filter((t) => !ehProjecao(t));
  const faixa = faixaDeDatas(transacoes);

  // Mesma competência de lançamentos que o diff do modal compara.
  const recorte = resolverRecorte({
    transacoes,
    faturaVencimento: sync.faturaVencimento,
    hojeMes: new Date().getMonth() + 1,
    hojeAno: new Date().getFullYear(),
  });
  const lancamentos = transacoes.length ? await repo.getLancamentosCartaoMes(userId, recorte.mes, recorte.ano) : [];
  const recorrencias = await repo.listarRecorrencias(userId, { somenteAtivas: false });
  const diff = conciliar({ transacoes, lancamentos, recorrencias, hoje: hojeISO() });

  // O motor copia as transações: o pareamento é ligado por `_indice`, a posição na
  // lista que passamos, nunca por identidade de objeto.
  const selo = new Map();
  for (const c of diff.casados) selo.set(c.banco._indice, { noApp: 'casado', app: c.app });
  for (const r of diff.rateios) selo.set(r.banco._indice, { noApp: 'rateio', partes: r.apps });
  for (const d of diff.divergentes) selo.set(d.banco._indice, { noApp: 'divergente', app: d.app });

  const linhas = transacoes
    .map((t, idx) => ({ t, idx }))
    .sort((a, b) => String(b.t.date || '').localeCompare(String(a.t.date || '')))
    .map(({ t, idx }) => {
      const s = selo.get(idx) || { noApp: 'sem_par' };
      return {
        descricao: t.description || '',
        valor: valorEmBrl(t),
        moedaOriginal:
          t.currencyCode && t.currencyCode !== 'BRL' ? { codigo: t.currencyCode, valor: Number(t.amount) || 0 } : null,
        data: formatarData(t.date),
        status: t.status || null,
        parcela:
          t.creditCardMetadata && t.creditCardMetadata.installmentNumber
            ? `${t.creditCardMetadata.installmentNumber}/${t.creditCardMetadata.totalInstallments || '?'}`
            : null,
        noApp: s.noApp,
        app: s.app ? apresentarLancamento(s.app) : null,
        partes: (s.partes || []).map(apresentarLancamento),
      };
    });

  const semPar = linhas.filter((l) => l.noApp === 'sem_par');
  return {
    configurado: true,
    cartao: { label: sync.cartaoLabel, accountId: sync.accountId },
    fatura: {
      total: Number(linhas.reduce((s, l) => s + Number(l.valor || 0), 0).toFixed(2)),
      de: faixa.de,
      ate: faixa.ate,
      vencimento: sync.faturaVencimento,
    },
    resumo: {
      linhas: linhas.length,
      semPar: semPar.length,
      valorSemPar: Number(semPar.reduce((s, l) => s + Number(l.valor || 0), 0).toFixed(2)),
    },
    atualizadoEm: sync.atualizadoEm,
    linhas,
    aviso: aviso || undefined,
  };
}
function transacoesDaFaturaAberta(transacoes) {
  return transacoes.filter((t) => {
    if (!t || ehProjecao(t)) return false;
    if (t.status === 'PENDING') return true;
    return Boolean(t.creditCardMetadata && !t.creditCardMetadata.billId);
  });
}

// Data do banco/do app em ISO (YYYY-MM-DD) ou Date -> dd/MM/yyyy para a tela
function formatarData(valor) {
  if (!valor) return null;
  const iso = String(valor).slice(0, 10);
  const [ano, mes, dia] = iso.split('-');
  return ano && mes && dia && dia.length === 2 ? `${dia}/${mes}/${ano}` : iso;
}

function apresentarLancamento(l) {
  return {
    id: l.id != null ? l.id : null,
    descricao: l.descricao || l.description || '',
    valor: Number(l.valor != null ? l.valor : l.amount) || 0,
    dono: l.dono || l.nometerceiro || null,
    origem: 'app',
    venc: formatarData(l.venc || l.datavencimento),
    parcela: l.parcelaatual ? `${l.parcelaatual}/${l.totalparcelas}` : null,
    // Marca de "já conferi este no extrato": sem isso a tela não sabe quais casados
    // ainda precisam do clique e o botão "marcar conferidos" nunca desaparecia.
    conferido: Boolean(l.conferidoextrato),
  };
}

function apresentarTransacao(t) {
  return {
    descricao: t.description || '',
    valor: valorEmBrl(t),
    // Compra no exterior: o valor que vai para a fatura é o em BRL, mas mostrar a
    // moeda original explica por que o app lançou outro número.
    moedaOriginal:
      t.currencyCode && t.currencyCode !== 'BRL'
        ? { codigo: t.currencyCode, valor: Number(t.amount) || 0 }
        : null,
    data: formatarData(t.date),
    status: t.status || null,
    origem: 'banco',
    // crédito/estorno não traz dono do banco: vem inferido do lançamento do
    // mesmo estabelecimento (null quando há mais de um dono possível)
    dono: t._donoSugerido || null,
    donoInferido: Boolean(t._donoInferido),
    parcela: t.creditCardMetadata?.installmentNumber
      ? `${t.creditCardMetadata.installmentNumber}/${t.creditCardMetadata.totalInstallments || '?'}`
      : null,
  };
}

function montarResposta(diff, meta) {
  return {
    configurado: meta.configurado,
    estado: meta.estado || 'ok',
    cartao: meta.cartao,
    // loteParcelasChegou: o banco posta as parcelas do mês num dia só; enquanto o
    // lote deste ciclo não aparece, parcela sem par está esperando, não atrasada.
    fatura: { ...meta.fatura, loteParcelasChegou: Boolean(diff.loteParcelasChegou) },
    atualizadoEm: meta.atualizadoEm,
    totais: {
      banco: diff.banco,
      app: diff.app,
      casamento: diff.casamento,
      esperadoNoApp: diff.esperadoNoApp,
      diferenca: diff.diferenca,
      residual: diff.residual,
      conciliado: diff.conciliado,
    },
    resumo: {
      casados: diff.casados.length,
      rateios: diff.rateios.length,
      divergentes: diff.divergentes.length,
      faltando: diff.faltandoApp.length,
      previstos: diff.previstos.length,
      sobrando: diff.sobrandoApp.length,
      estornos: diff.estornosApp.length,
      creditos: diff.creditosBanco.length,
    },
    casados: diff.casados.map((c) => ({ ...apresentarTransacao(c.banco), app: apresentarLancamento(c.app), motivo: c.motivo })),
    rateios: diff.rateios.map((r) => ({
      ...apresentarTransacao(r.banco),
      motivo: r.motivo,
      confianca: r.confianca || 'alta',
      partes: r.apps.map(apresentarLancamento),
    })),
    divergentes: diff.divergentes.map((d) => ({
      ...apresentarTransacao(d.banco),
      app: apresentarLancamento(d.app),
      diferenca: d.diferenca,
    })),
    faltando: diff.faltandoApp.map(apresentarTransacao),
    creditos: diff.creditosBanco.map(apresentarTransacao),
    previstos: diff.previstos.map((p) => ({
      ...apresentarLancamento(p.app),
      situacao: p.situacao,
      recorrencia: p.recorrencia ? { id: p.recorrencia.id, descricao: p.recorrencia.descricao, dia: p.recorrencia.diaCobranca } : null,
    })),
    sobrando: diff.sobrandoApp.map(apresentarLancamento),
    estornos: diff.estornosApp.map(apresentarLancamento),
  };
}

async function sincronizar(userId, repo) {
  const cfg = pluggy.config();
  if (!pluggy.estaConfigurado()) {
    return { erro: 'PLUGGY_* não configurado no .env', configurado: false };
  }

  const conta = await pluggy.contaCartao();
  if (!conta) return { erro: 'Nenhuma conta de cartão encontrada no item Pluggy', configurado: true };

  // Pedido de atualização ao conector, best-effort: a Pluggy aceita 1 por hora por
  // item e responde 409 quando já está sincronizando. Recusa aqui não impede ler o
  // que já está disponível, então só registra o motivo para a tela mostrar.
  let conector = 'nao_pedido';
  let conectorMotivo = null;
  try {
    const pedido = (await pluggy.forcarAtualizacao()) || { ok: false };
    conector = pedido.ok ? 'pedido' : 'recusado';
    if (!pedido.ok) conectorMotivo = pedido.erro || 'A Pluggy não aceitou o pedido de atualização agora.';
  } catch (err) {
    conector = 'recusado';
    conectorMotivo = err.message;
  }

  const faturas = await pluggy.listarFaturas(conta.id);
  const hoje = hojeISO();
  const transacoes = await pluggy.listarTransacoes({ accountId: conta.id, de: deslocar(hoje, -DIAS_JANELA), ate: deslocar(hoje, 1) });

  // Fatura aberta: a próxima a vencer. As transações PENDING são as que a compõem.
  // Pagamento de fatura não é compra: fora do total (senão a fatura "aberta" dá negativo).
  const proxima = faturas.find((f) => f.vencimento && f.vencimento >= hoje) || null;
  const abertas = transacoesDaFaturaAberta(transacoes).filter((t) => !ehPagamentoFatura(t));
  const totalAberto = abertas.reduce((s, t) => s + valorEmBrl(t), 0);

  const dados = {
    itemId: cfg.itemId,
    accountId: conta.id,
    cartaoLabel: conta.name ? `${conta.name}${conta.number ? ' final ' + conta.number : ''}` : cfg.label,
    faturaId: proxima?.id || null,
    faturaTotal: Number(totalAberto.toFixed(2)),
    faturaVencimento: proxima?.vencimento || null,
    dataFechamento: conta.fechamento || proxima?.fecha || null,
    // Só as transações que compõem a fatura aberta: guardar a lista inteira fazia
    // o diff comparar 4 meses de compras com um mês de lançamentos.
    transacoes: abertas,
  };

  await repo.salvarPluggySync(userId, dados);
  // Histórico: guarda/atualiza o snapshot da fatura aberta. Falha aqui não pode
  // derrubar a sincronização (o diff do mês funciona só com o pluggy_sync).
  if (typeof repo.salvarPluggyFatura === 'function' && dados.faturaId) {
    try {
      await repo.salvarPluggyFatura(userId, dados);
    } catch (err) {
      console.error('Falha ao gravar histórico da fatura:', err.message);
    }
  }
  return { ok: true, configurado: true, conector, conectorMotivo, ...dados, transacoes: undefined };
}

module.exports = function (repo) {
  // --- Diff do mês -----------------------------------------------------------
  router.get(
    '/api/conciliacao/cartao',
    asyncHandler(async (req, res) => {
      const userId = req.session.user.id;
      const mesDashboard = Number(req.query.month) || new Date().getMonth() + 1;
      const anoDashboard = Number(req.query.year) || new Date().getFullYear();

      if (!pluggy.estaConfigurado()) {
        return res.json({ configurado: false, motivo: 'PLUGGY_* não configurado no .env' });
      }

      let sync = await repo.getPluggySync(userId);
      const idadeCache = sync && sync.atualizadoEm ? Date.now() - new Date(sync.atualizadoEm).getTime() : Infinity;

      // Dentro do TTL não chama a Pluggy: o conector muda uma vez por dia e a tela
      // é a mesma coisa. Fora dele, sincroniza (registrando aviso em vez de quebrar).
      if (idadeCache > TTL_CACHE_MS) {
        try {
          await sincronizar(userId, repo);
          sync = await repo.getPluggySync(userId);
        } catch (err) {
          // Sem rede/credencial vencida: devolve o cache antigo com aviso, não quebra a tela
          if (!sync) {
            return res.status(200).json({ configurado: true, erro: err.message, totais: null });
          }
          res.locals.avisoSync = err.message;
        }
      }

      const transacoes = (sync.transacoes || []).filter((t) => !ehProjecao(t));
      const recorte = resolverRecorte({
        competencia: req.query.competencia,
        transacoes,
        faturaVencimento: sync.faturaVencimento,
        hojeMes: mesDashboard,
        hojeAno: anoDashboard,
      });
      const faixa = faixaDeDatas(transacoes);
      const desatualizado = !sync.atualizadoEm || Date.now() - new Date(sync.atualizadoEm).getTime() > TTL_CACHE_MS;
      // A fatura publicada pode ser a ANTERIOR ao ciclo que está no cache (ela
      // fechou e a próxima ainda não apareceu na Pluggy). Sem isso a tela rotula
      // compras de dezembro como "Fatura 08/12" e compara com o mês errado.
      const competenciaPublicada = competenciaDoVencimento(sync.faturaVencimento);
      const cicloAberto =
        Boolean(competenciaPublicada) &&
        (recorte.ano > competenciaPublicada.ano ||
          (recorte.ano === competenciaPublicada.ano && recorte.mes > competenciaPublicada.mes));
      const faturaMeta = {
        id: sync.faturaId,
        total: sync.faturaTotal,
        vencimento: sync.faturaVencimento,
        fechamento: sync.dataFechamento,
        // Faixa real das compras da fatura (a Pluggy não manda balanceCloseDate)
        de: faixa.de,
        ate: faixa.ate,
        // Mês de lançamentos que é comparado, e de onde ele veio
        competencia: { mes: recorte.mes, ano: recorte.ano },
        origem: recorte.origem,
        // true = o cache é o ciclo novo e a fatura publicada já fechou
        cicloAberto,
        desatualizado,
        vencida: Boolean(sync.faturaVencimento && String(sync.faturaVencimento).slice(0, 10) < hojeISO()),
        // Conferência: mês com mais compras na fatura. Divergir da competência
        // significa ciclo quebrado na virada, não recorte errado.
        cache: mesDominante(transacoes),
        foraDaCompetencia: foraDaCompetencia(transacoes, recorte.mes, recorte.ano),
      };

      // Fatura fechada e ciclo novo ainda sem compras: comparar aqui listaria as
      // parcelas do mês como "sobra no app" (medido: 43 itens, R$ 5.320,22). O
      // estado explícito evita o falso positivo e o erro de data no SQL.
      if (!transacoes.length) {
        return res.json({ configurado: true, estado: 'sem_cobrancas', fatura: faturaMeta, totais: null, resumo: null });
      }

      const lancamentos = await repo.getLancamentosCartaoMes(userId, recorte.mes, recorte.ano);
      // Inclui as inativas: o motor precisa saber que a recorrência foi desligada
      // para não tratar o lançamento órfão como "ainda vai cobrar".
      const recorrencias = await repo.listarRecorrencias(userId, { somenteAtivas: false });

      const diff = conciliar({
        transacoes,
        lancamentos,
        recorrencias,
        hoje: hojeISO(),
      });

      const resposta = montarResposta(diff, {
        configurado: true,
        estado: 'ok',
        cartao: { label: sync.cartaoLabel, accountId: sync.accountId },
        fatura: faturaMeta,
        atualizadoEm: sync.atualizadoEm,
      });
      if (res.locals.avisoSync) resposta.aviso = res.locals.avisoSync;
      return res.json(resposta);
    })
  );

  // --- Fatura como está no banco (leitura direta, sem cache) ------------------
  router.get(
    '/api/conciliacao/fatura-banco',
    asyncHandler(async (req, res) => {
      const dados = await lerFaturaDoBanco(req.session.user.id, repo);
      if (dados.configurado === false) return res.json(dados);
      if (dados.erro) return res.status(400).json(dados);
      return res.json(dados);
    })
  );

  // --- Sincronização manual --------------------------------------------------
  // Pede atualização ao conector e relê a Pluggy. O pedido ao conector pode ser
  // recusado (1 por hora por item); nesse caso a leitura segue com o que já existe
  // e a tela mostra o motivo.
  router.post(
    '/api/conciliacao/sincronizar',
    asyncHandler(async (req, res) => {
      const userId = req.session.user.id;
      const resultado = await sincronizar(userId, repo);
      if (resultado.erro) return res.status(400).json({ success: false, error: resultado.erro });
      return res.json({
        success: true,
        fatura: resultado.faturaTotal,
        vencimento: resultado.faturaVencimento,
        cartao: resultado.cartaoLabel,
        conector: resultado.conector,
        conectorMotivo: resultado.conectorMotivo,
      });
    })
  );

  // --- Recorrências ----------------------------------------------------------
  router.get(
    '/api/recorrencias',
    asyncHandler(async (req, res) => {
      const lista = await repo.listarRecorrencias(req.session.user.id, { somenteAtivas: req.query.todas !== '1' });
      res.json({ success: true, recorrencias: lista });
    })
  );

  router.post(
    '/api/recorrencias',
    asyncHandler(async (req, res) => {
      const { descricao, valorTotal, diaCobranca, participantes, cartaoLabel } = req.body || {};
      if (!descricao || !String(descricao).trim()) {
        return res.status(400).json({ success: false, error: 'descricao é obrigatória' });
      }
      if (!(Number(valorTotal) > 0)) {
        return res.status(400).json({ success: false, error: 'valorTotal deve ser maior que zero' });
      }
      if (diaCobranca != null && (Number(diaCobranca) < 1 || Number(diaCobranca) > 31)) {
        return res.status(400).json({ success: false, error: 'diaCobranca deve estar entre 1 e 31' });
      }
      const criada = await repo.criarRecorrencia(req.session.user.id, {
        descricao,
        valorTotal,
        diaCobranca,
        cartaoLabel,
        participantes,
      });
      res.status(201).json({ success: true, recorrencia: criada });
    })
  );

  // Gera os lançamentos do mês a partir das recorrências ativas (idempotente)
  router.post(
    '/api/recorrencias/gerar',
    asyncHandler(async (req, res) => {
      const agora = new Date();
      const mes = Number(req.body?.month) || agora.getMonth() + 1;
      const ano = Number(req.body?.year) || agora.getFullYear();
      if (mes < 1 || mes > 12) return res.status(400).json({ success: false, error: 'mês inválido' });
      if (ano < 2000 || ano > 2100) return res.status(400).json({ success: false, error: 'ano inválido' });

      const resultado = await repo.gerarLancamentosDoMes(req.session.user.id, mes, ano);
      res.json({
        success: true,
        mes,
        ano,
        criados: resultado.criados.length,
        vinculados: resultado.vinculados.length,
        pulados: resultado.pulados.length,
        detalhe: resultado,
      });
    })
  );

  router.patch(
    '/api/recorrencias/:id',
    asyncHandler(async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ success: false, error: 'id inválido' });
      }
      const { descricao, valorTotal, diaCobranca, participantes, ativo } = req.body || {};
      const atualizada = await repo.atualizarRecorrencia(req.session.user.id, id, {
        descricao,
        valorTotal,
        diaCobranca,
        participantes,
        ativo,
      });
      if (!atualizada) return res.status(404).json({ success: false, error: 'recorrência não encontrada' });
      res.json({ success: true, recorrencia: atualizada });
    })
  );

  return router;
};
