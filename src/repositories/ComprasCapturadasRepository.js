// ==============================================================================
// ComprasCapturadasRepository — fila de captura de compras (notificação / Open Finance)
// ==============================================================================
// A compra capturada é um FATO BRUTO: ela nunca nasce como lançamento. O lançamento
// só existe depois da confirmação humana (dono/descrição), porque 71% das compras
// do dono são de terceiros e um default silencioso erraria o painel todo mês.
//
// Chave de idempotência: (usuario_id, origem_id). origem_id é o id da notificação
// no aparelho, não um hash de valor + minuto (isso perderia duas compras iguais no
// mesmo minuto e duplicaria no reenvio).
// ==============================================================================

const db = require('../config/db');

const STATUS = {
  PENDENTE: 'pendente',
  SEM_VALOR: 'sem_valor',
  CONFIRMANDO: 'confirmando',
  CONFIRMADA: 'confirmada',
  IGNORADA: 'ignorada',
  DUPLICADA: 'duplicada',
  RECORRENTE: 'recorrente',
};

const STATUS_ABERTOS = [STATUS.PENDENTE, STATUS.SEM_VALOR];

function normalizarTexto(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Grava a captura. Reenvio do aparelho cai no ON CONFLICT e devolve criado: false.
 */
async function criar(usuarioId, dados) {
  const {
    origem = 'notificacao',
    fonte,
    origemId,
    titulo,
    textoBruto,
    valor,
    estabelecimento,
    cartaoFinal,
    ocorridaEm,
    erroParse,
  } = dados;

  const status = valor == null ? STATUS.SEM_VALOR : STATUS.PENDENTE;

  const resultado = await db.query(
    `INSERT INTO compras_capturadas
       (usuario_id, origem, fonte, origem_id, titulo, texto_bruto, valor,
        estabelecimento, cartao_final, ocorrida_em, status, erro_parse)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     ON CONFLICT (usuario_id, origem_id) DO NOTHING
     RETURNING *`,
    [
      usuarioId,
      origem,
      fonte,
      origemId,
      titulo || null,
      textoBruto || null,
      valor,
      estabelecimento || null,
      cartaoFinal || null,
      ocorridaEm,
      status,
      erroParse || null,
    ]
  );

  return { criado: resultado.rowCount > 0, linha: resultado.rows[0] || null };
}

/** Lista da tela Entrada. Sem filtro, devolve tudo que ainda não virou lançamento. */
async function listar(usuarioId, { status, limite = 200 } = {}) {
  const statusPedido = status || STATUS_ABERTOS;
  const lista = Array.isArray(statusPedido) ? statusPedido : [statusPedido];
  const resultado = await db.query(
    `SELECT c.*, l.Descricao AS lancamento_descricao, l.Valor::float AS lancamento_valor
       FROM compras_capturadas c
       LEFT JOIN Lancamentos l ON l.Id = c.lancamento_id AND l.UsuarioId = c.usuario_id
      WHERE c.usuario_id = $1 AND c.status = ANY($2::text[])
      ORDER BY c.ocorrida_em DESC NULLS LAST, c.id DESC
      LIMIT $3`,
    [usuarioId, lista, Math.min(Number(limite) || 200, 500)]
  );
  return resultado.rows;
}

/**
 * Devolve a compra ignorada ou já lançada como recorrência para a fila.
 * Confirmada não desfaz (o lançamento já existe por ação do usuário) e duplicada
 * é aviso repetido do banco.
 */
async function restaurar(usuarioId, id) {
  const resultado = await db.query(
    `UPDATE compras_capturadas
        SET status = $3, confirmado_em = NULL, lancamento_id = NULL
      WHERE id = $1 AND usuario_id = $2 AND status = ANY($4::text[])
      RETURNING id, status, estabelecimento, valor`,
    [id, usuarioId, STATUS.PENDENTE, [STATUS.IGNORADA, STATUS.RECORRENTE]]
  );
  return resultado.rows[0] || null;
}

/**
 * Fecha a captura como recorrência já lançada. Guardas:
 *   - só sai de status aberto (duplo toque não reclassifica);
 *   - o lançamento apontado não pode já estar em outra captura `recorrente`
 *     (consumo 1:1: duas capturas não escondem contra o mesmo lançamento).
 */
async function marcarRecorrente(usuarioId, id, lancamentoId) {
  const resultado = await db.query(
    `UPDATE compras_capturadas c
        SET status = $3, lancamento_id = $4, confirmado_em = NOW()
      WHERE c.id = $1 AND c.usuario_id = $2 AND c.status = ANY($5::text[])
        AND ($4::int IS NULL OR NOT EXISTS (
          SELECT 1 FROM compras_capturadas o
           WHERE o.usuario_id = $2 AND o.status = $3 AND o.lancamento_id = $4 AND o.id <> c.id
        ))
      RETURNING c.id, c.status, c.lancamento_id`,
    [id, usuarioId, STATUS.RECORRENTE, lancamentoId, STATUS_ABERTOS]
  );
  return resultado.rows[0] || null;
}

/** Lançamentos já usados por capturas `recorrente` (para o consumo 1:1). */
async function listarLancamentosConsumidos(usuarioId) {
  const resultado = await db.query(
    `SELECT DISTINCT lancamento_id FROM compras_capturadas
      WHERE usuario_id = $1 AND status = $2 AND lancamento_id IS NOT NULL`,
    [usuarioId, STATUS.RECORRENTE]
  );
  return resultado.rows.map((r) => Number(r.lancamento_id)).filter(Number.isFinite);
}

/**
 * Saúde da captura para o cabeçalho da tela: a última compra recebida e a
 * contagem por status. Sem isso a tela mostra "nada pendente" em verde mesmo
 * quando o serviço do celular morreu há dias.
 */
async function resumo(usuarioId) {
  const contagem = await db.query(
    `SELECT status, COUNT(*)::int AS total
       FROM compras_capturadas
      WHERE usuario_id = $1
      GROUP BY status`,
    [usuarioId]
  );
  const ultima = await db.query(
    `SELECT MAX(criado_em) AS ultima_captura_em
       FROM compras_capturadas
      WHERE usuario_id = $1`,
    [usuarioId]
  );
  const porStatus = {};
  for (const linha of contagem.rows) porStatus[linha.status] = linha.total;
  return {
    porStatus,
    pendentes: (porStatus[STATUS.PENDENTE] || 0),
    semValor: (porStatus[STATUS.SEM_VALOR] || 0),
    ultimaCapturaEm: ultima.rows[0]?.ultima_captura_em || null,
  };
}

/**
 * Guarda atômica do confirmar: só sai de pendente/sem_valor uma vez.
 * Duplo toque, retry de 4G ou duas abas recebem null na segunda tentativa.
 *
 * Devolve também `status_anterior`: o RETURNING do UPDATE traria só o valor novo
 * ("confirmando"), e usar isso como estado de rollback deixaria a compra presa.
 */
async function marcarConfirmando(usuarioId, id) {
  const resultado = await db.query(
    `WITH anterior AS (
        SELECT id, status FROM compras_capturadas
         WHERE id = $1 AND usuario_id = $2 AND status = ANY($4::text[])
     ), atualizado AS (
        UPDATE compras_capturadas c SET status = $3
          FROM anterior a
         WHERE c.id = a.id
        RETURNING c.*
     )
     SELECT atualizado.*, anterior.status AS status_anterior
       FROM atualizado, anterior`,
    [id, usuarioId, STATUS.CONFIRMANDO, STATUS_ABERTOS]
  );
  return resultado.rows[0] || null;
}

async function reverterParaPendente(id, statusAnterior) {
  await db.query(
    `UPDATE compras_capturadas SET status = $2 WHERE id = $1 AND status = $3`,
    [id, statusAnterior || STATUS.PENDENTE, STATUS.CONFIRMANDO]
  );
}

async function marcarConfirmada(id, lancamentoId) {
  await db.query(
    `UPDATE compras_capturadas
        SET status = $2, lancamento_id = $3, confirmado_em = NOW()
      WHERE id = $1`,
    [id, STATUS.CONFIRMADA, lancamentoId]
  );
}

async function marcarIgnorada(usuarioId, id) {
  const resultado = await db.query(
    `UPDATE compras_capturadas
        SET status = $3, confirmado_em = NOW()
      WHERE id = $1 AND usuario_id = $2 AND status = ANY($4::text[])
      RETURNING *`,
    [id, usuarioId, STATUS.IGNORADA, STATUS_ABERTOS]
  );
  return resultado.rows[0] || null;
}

async function marcarDuplicada(id) {
  await db.query(`UPDATE compras_capturadas SET status = $2 WHERE id = $1`, [id, STATUS.DUPLICADA]);
}

/**
 * Candidato a vínculo no confirmar: mesmo dia (data da compra é o DataVencimento
 * no cartão), mesmo valor com tolerância de 1 centavo e descrição compatível.
 *
 * Devolve também `captura_id` quando o candidato já foi gerado por outra captura:
 * aí a captura nova é DUPLICATA (foi a mesma compra notificada duas vezes), e não
 * um lançamento digitado à mão esperando vínculo.
 */
async function buscarEquivalenteParaVinculo(usuarioId, { valor, ocorridaEm, estabelecimento }) {
  if (valor == null || !ocorridaEm) return null;
  const dia = new Date(ocorridaEm);
  if (Number.isNaN(dia.getTime())) return null;
  const iso = dia.toISOString().slice(0, 10);

  const resultado = await db.query(
    `SELECT l.*, c.id AS captura_id, c.ocorrida_em AS captura_ocorrida_em
       FROM Lancamentos l
       LEFT JOIN compras_capturadas c ON c.lancamento_id = l.Id
      WHERE l.UsuarioId = $1
        AND l.DataVencimento = $2::date
        AND ABS(l.Valor - $3) <= 0.01
      ORDER BY l.Id
      LIMIT 20`,
    [usuarioId, iso, valor]
  );

  // Pedágio, café, estacionamento: mesma loja e mesmo valor repetem no dia, e são
  // compras DIFERENTES. Só é a mesma compra quando o lançamento nasceu de uma
  // captura do mesmo horário (a notificação republicada traz o minuto igual).
  // Comparação em componentes locais: `ocorrida_em` é timestamp sem fuso e o Date
  // do parser também é local, então converter via getters mantém os dois no mesmo
  // referencial (independe do TZ do processo).
  const minutosLocais = (valor) => {
    const t = new Date(valor);
    if (Number.isNaN(t.getTime())) return null;
    return Date.UTC(t.getFullYear(), t.getMonth(), t.getDate(), t.getHours(), t.getMinutes()) / 60000;
  };
  const alvoMin = minutosLocais(ocorridaEm);
  const mesmaCompra = (linha) => {
    if (!linha.captura_ocorrida_em) return true; // lançamento manual: vale vincular
    const outraMin = minutosLocais(linha.captura_ocorrida_em);
    if (outraMin == null || alvoMin == null) return false;
    return Math.abs(outraMin - alvoMin) <= 3;
  };

  const candidatos = resultado.rows.filter(mesmaCompra);
  if (!candidatos.length) return null;
  if (!normalizarTexto(estabelecimento)) return candidatos[0];

  const alvo = normalizarTexto(estabelecimento);
  const compativel = candidatos.find((l) => {
    const desc = normalizarTexto(l.descricao);
    // "26/11 PICPAY.DOUGLAS (pasta Dr. Peanut)" contém "picpay douglas"
    return desc.includes(alvo) || alvo.includes(desc.replace(/^\d{2} \d{2} /, ''));
  });
  return compativel || null;
}

/** Mês fechado bloqueia a confirmação: o lançamento não pode cair em mês já fechado. */
async function mesFechado(usuarioId, data) {
  const d = new Date(data);
  if (Number.isNaN(d.getTime())) return false;
  const resultado = await db.query(
    `SELECT 1 FROM MesesFechados WHERE UsuarioId = $1 AND Mes = $2 AND Ano = $3 LIMIT 1`,
    [usuarioId, d.getMonth() + 1, d.getFullYear()]
  );
  return resultado.rowCount > 0;
}

/**
 * A mesma compra pode ser notificada duas vezes com chaves diferentes (o banco
 * re-publica o aviso). Nesse caso a chave de origem não protege, e a fila
 * mostraria a mesma compra duas vezes. Compara valor, minuto e estabelecimento
 * entre o que ainda está aberto.
 */
async function buscarDuplicadaRecente(usuarioId, { valor, ocorridaEm, estabelecimento, janelaMinutos } = {}) {
  if (valor == null || !ocorridaEm) return null;
  const params = [usuarioId, valor, ocorridaEm, estabelecimento || '', [...STATUS_ABERTOS, STATUS.RECORRENTE]];
  // Pacote sem data no texto (Nubank) usa janela em minutos: a republicação do
  // mesmo aviso pode chegar em outro minuto. Santander continua no minuto exato.
  let comparacao = "to_char(ocorrida_em, 'YYYY-MM-DD HH24:MI') = to_char($3::timestamptz, 'YYYY-MM-DD HH24:MI')";
  const minutos = Number(janelaMinutos);
  if (Number.isFinite(minutos) && minutos > 0) {
    params.push(Math.round(minutos * 60));
    comparacao = 'ABS(EXTRACT(EPOCH FROM (ocorrida_em - $3::timestamptz))) <= $6';
  }
  const resultado = await db.query(
    `SELECT * FROM compras_capturadas
      WHERE usuario_id = $1
        AND ABS(valor - $2) <= 0.01
        AND ${comparacao}
        AND COALESCE(estabelecimento, '') = COALESCE($4, '')
        AND status = ANY($5::text[])
      ORDER BY id
      LIMIT 1`,
    params
  );
  return resultado.rows[0] || null;
}

/** Busca crua por id (as rotas do aparelho validam o dono pelo banco da fonte). */
async function buscarPorId(id) {
  const resultado = await db.query('SELECT * FROM compras_capturadas WHERE id = $1', [id]);
  return resultado.rows[0] || null;
}

/**
 * Caminho inverso do vínculo: um lançamento criado por fora (WhatsApp, bot,
 * widget, digitação) fecha a captura que ainda estava aberta no mesmo dia e valor.
 * Sem isso a mesma compra continuaria aparecendo na Entrada depois de lançada.
 */
async function marcarAtendidaPorLancamento(usuarioId, { valor, data, lancamentoId }) {
  if (valor == null || !data) return 0;
  const resultado = await db.query(
    `UPDATE compras_capturadas
        SET status = $3, lancamento_id = $4, confirmado_em = NOW()
      WHERE usuario_id = $1
        AND status = ANY($6::text[])
        AND ABS(valor - $2) <= 0.01
        AND ocorrida_em::date = $5::date`,
    [usuarioId, valor, STATUS.CONFIRMADA, lancamentoId || null, data, STATUS_ABERTOS]
  );
  return resultado.rowCount;
}

/** Nomes de dono cadastrados (usados para interpretar a resposta da notificação). */
async function listarTerceiros(usuarioId) {
  const resultado = await db.query(
    `SELECT nome FROM terceiros WHERE usuario_id = $1 ORDER BY nome`,
    [usuarioId]
  );
  return resultado.rows.map((r) => r.nome).filter(Boolean);
}

/**
 * Donos ordenados por uso nos últimos 90 dias. É o que vira pílula na tela: os
 * mais frequentes primeiro, porque 71% das compras do dono são de terceiros e
 * ele precisa de um toque, não de digitar nome.
 */
async function listarTerceirosPorUso(usuarioId) {
  const resultado = await db.query(
    `SELECT t.nome, COUNT(l.Id)::int AS usos
       FROM terceiros t
       LEFT JOIN Lancamentos l
         ON l.UsuarioId = t.usuario_id
        AND l.NomeTerceiro = t.nome
        AND l.DataVencimento >= CURRENT_DATE - INTERVAL '90 days'
      WHERE t.usuario_id = $1
      GROUP BY t.nome
      ORDER BY usos DESC, t.nome`,
    [usuarioId]
  );
  return resultado.rows.map((r) => r.nome).filter(Boolean);
}

/** Expurgo de retenção (30 dias por padrão). Nunca apaga o que ainda está aberto. */
async function expurgar(dias = 30) {
  const resultado = await db.query(
    `DELETE FROM compras_capturadas
      WHERE criado_em < NOW() - ($1 || ' days')::interval
        AND status <> ALL($2::text[])`,
    [String(Number(dias) || 30), STATUS_ABERTOS]
  );
  return resultado.rowCount;
}

module.exports = {
  STATUS,
  STATUS_ABERTOS,
  criar,
  listar,
  resumo,
  buscarPorId,
  marcarConfirmando,
  reverterParaPendente,
  marcarConfirmada,
  marcarIgnorada,
  marcarRecorrente,
  listarLancamentosConsumidos,
  restaurar,
  marcarDuplicada,
  buscarEquivalenteParaVinculo,
  buscarDuplicadaRecente,
  marcarAtendidaPorLancamento,
  mesFechado,
  expurgar,
  listarTerceiros,
  listarTerceirosPorUso,
  normalizarTexto,
};