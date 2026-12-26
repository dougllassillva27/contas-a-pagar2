// ==============================================================================
// comprasCapturadasService - captura, confirmação e vínculo de compras
// ==============================================================================
// Regras que valem para os dois canais (app Android e tela do app web):
//   1. Captura nunca vira lançamento sozinha.
//   2. Confirmar é uma transição atômica de status (duplo toque não duplica).
//   3. Data do lançamento é a data da COMPRA, nunca a do toque.
//   4. Mês fechado bloqueia com erro explícito.
//   5. Se já existe lançamento igual no mesmo dia, vincula em vez de criar.
// ==============================================================================

const crypto = require('crypto');
const capturas = require('../repositories/ComprasCapturadasRepository');
const lancamentos = require('../repositories/LancamentoRepository');
const notificacao = require('./notificacaoService');
const pacotes = require('./pacotesNotificacao');
const recorrente = require('./capturaRecorrenteService');
const { TIPO, STATUS } = require('../constants');

class ErroCaptura extends Error {
  constructor(mensagem, codigo, http = 400) {
    super(mensagem);
    this.codigo = codigo;
    this.http = http;
  }
}

/**
 * Captura vinda do aparelho. O banco é resolvido pela `fonte` (pacote Android);
 * o usuário do app é o dono vinculado ao banco no registro do servidor. Nenhum
 * campo do corpo escolhe usuário. Responde sempre "aceito" quando o pacote é
 * permitido: erro de leitura é um estado da linha (sem_valor), não erro HTTP,
 * senão o aparelho descarta a compra e ela some.
 */
async function registrar(corpo = {}, { dispositivoId } = {}) {
  const fonte = String(corpo.fonte || '').trim();
  if (!fonte) throw new ErroCaptura('campo "fonte" é obrigatório', 'fonte_obrigatoria');

  const pacote = pacotes.pacoteDaFonte(fonte);
  if (!pacote) {
    return { aceito: false, motivo: 'fonte_nao_permitida' };
  }

  const destino = await pacotes.usuarioDoPacote(pacote);
  if (!destino) {
    // Configuração quebrada (login do registro sem usuário): 500 para o aparelho
    // manter o item na fila e tentar de novo, sem perder a compra.
    throw new Error(`banco ${pacote.id} sem usuário configurado (login ${pacote.usuarioLogin})`);
  }
  const usuarioId = destino.id;

  const titulo = String(corpo.titulo || '').slice(0, 200);
  const texto = String(corpo.texto || '').slice(0, 2000);
  if (!titulo && !texto) throw new ErroCaptura('notificação vazia', 'notificacao_vazia');

  if (!pacote.ehCompra(titulo, texto)) {
    return { aceito: false, motivo: 'nao_e_compra' };
  }

  const recebidoEm = corpo.recebido_em || corpo.recebidoEm || new Date().toISOString();
  const lido = pacote.parse({ titulo, texto, recebidoEm });

  // O banco re-publica o aviso com chave diferente; a chave de origem não pega.
  // Sem esta checagem a fila mostra a mesma compra duas vezes. Pacote sem data no
  // texto usa janela de 2 minutos; Santander segue no minuto exato.
  const repetida = await capturas.buscarDuplicadaRecente(usuarioId, {
    valor: lido.valor,
    ocorridaEm: lido.ocorridaEm,
    estabelecimento: lido.estabelecimento,
    janelaMinutos: pacote.temDataNoTexto ? null : 2,
  });
  if (repetida) {
    return {
      aceito: true,
      criado: false,
      duplicada: true,
      id: null,
      valor: lido.valor,
      estabelecimento: lido.estabelecimento,
      destino: { id: destino.id, nome: destino.nome },
    };
  }

  // Chave de idempotência. Ideal: id da notificação no aparelho, prefixado com o
  // id do aparelho (dois celulares podem ler o mesmo banco para o mesmo usuário;
  // sem o prefixo a mesma chave de dois celulares colidiria em ON CONFLICT).
  // Sem id, cai para um hash do conteúdo (declaradamente frágil, "auto:").
  const origemIdBruto = corpo.origem_id || corpo.origemId;
  const origemIdBase = origemIdBruto
    ? String(origemIdBruto).slice(0, 140)
    : `auto:${crypto.createHash('sha256').update(`${fonte}|${titulo}|${texto}|${recebidoEm}`).digest('hex').slice(0, 40)}`;
  const origemId = `${dispositivoId ? `d${dispositivoId}:` : ''}${origemIdBase}`.slice(0, 160);

  const { criado, linha } = await capturas.criar(usuarioId, {
    origem: 'notificacao',
    fonte,
    origemId,
    titulo,
    textoBruto: texto,
    valor: lido.valor,
    estabelecimento: lido.estabelecimento,
    cartaoFinal: lido.cartaoFinal,
    ocorridaEm: lido.ocorridaEm,
    erroParse: lido.erro,
  });

  // Captura que já é recorrência lançada sai da fila na entrada (sem toque do
  // usuário). Erro ou "sem par" deixa como pendente, o fluxo de sempre.
  let statusFinal = linha?.status || null;
  if (criado && linha) {
    const classificada = await recorrente.classificarCaptura(usuarioId, linha);
    if (classificada) statusFinal = capturas.STATUS.RECORRENTE;
  }

  return {
    aceito: true,
    criado,
    id: linha?.id || null,
    status: statusFinal,
    sem_id: !origemIdBruto,
    valor: lido.valor,
    estabelecimento: lido.estabelecimento,
    ocorrida_em: lido.ocorridaEm ? lido.ocorridaEm.toISOString() : null,
    cartao_final: lido.cartaoFinal,
    destino: { id: destino.id, nome: destino.nome },
    // Donos vão junto para a notificação do celular usar os nomes reais nos botões.
    donos: (await capturas.listarTerceirosPorUso(usuarioId)).slice(0, 4),
  };
}

/** Nomes de dono aceitos no texto livre da notificação. */
async function nomesDeDono(usuarioId) {
  const lista = await capturas.listarTerceiros(usuarioId);
  // "Eu" é dono válido (o repositório normaliza para NULL). Sem ele na lista, a
  // resposta "Eu mercado" da notificação saía toda como complemento
  // ("(Eu mercado)") em vez de dono Eu + complemento "mercado".
  return ['Eu', ...lista.filter((n) => n && n.toLowerCase() !== 'dodo')];
}

// Divide em centavos para a soma fechar exatamente com o valor da compra: os
// centavos que sobram vão para os primeiros. R$ 100 em 3 = 33,34 + 33,33 + 33,33.
function dividirValor(valor, partes) {
  const total = Math.round(Number(valor) * 100);
  const n = Math.max(1, Math.floor(partes));
  const base = Math.floor(total / n);
  const sobra = total - base * n;
  return Array.from({ length: n }, (_, i) => (base + (i < sobra ? 1 : 0)) / 100);
}

// Compra dividida entre donos: um lançamento por dono, valor igual para todos
// (centavos distribuídos). Reserva os equivalentes ANTES de inserir, senão a
// segunda metade (mesmo valor) casaria com a primeira recém-criada e o split
// sairia com um lançamento só.
async function confirmarDividida({
  usuarioId,
  id,
  captura,
  donos,
  valor,
  valorCompra,
  descricao,
  parcelas,
  dataCompra,
}) {
  const valores = dividirValor(valor, donos.length);

  const reservados = [];
  if (!parcelas) {
    for (const parte of valores) {
      const equivalente = await capturas.buscarEquivalenteParaVinculo(usuarioId, {
        valor: parte,
        ocorridaEm: dataCompra,
        estabelecimento: captura.estabelecimento,
      });
      // Só reaproveita lançamento manual, e nunca o mesmo duas vezes.
      const serve =
        equivalente && !equivalente.captura_id && !reservados.some((r) => r && r.id === equivalente.id);
      reservados.push(serve ? equivalente : null);
    }
  }

  const novos = donos
    .map((dono, i) => ({ dono, valor: valores[i], reservado: Boolean(reservados[i]) }))
    .filter((x) => !x.reservado)
    .map(({ dono, valor }) => ({ dono, valor }));

  const ids = novos.length
    ? await lancamentos.addLancamentosComId(
        usuarioId,
        novos.map((n) => ({
          descricao,
          valor: n.valor,
          tipo: TIPO.CARTAO,
          categoria: null,
          status: STATUS.PENDENTE,
          parcelaAtual: parcelas ? 1 : null,
          totalParcelas: parcelas,
          nomeTerceiro: n.dono,
          dataBase: dataCompra,
        }))
      )
    : [];

  let cursor = 0;
  const criados = donos.map((dono, i) => ({
    id: reservados[i] ? reservados[i].id : ids[cursor++],
    dono,
    valor: valores[i],
  }));

  const primeiro = criados[0].id;
  await capturas.marcarConfirmada(id, primeiro);
  return {
    vinculado: false,
    dividido: true,
    lancamentoId: primeiro,
    lancamentos: criados,
    descricao,
    valor,
    valorCompra: valorCompra != null ? valorCompra : valor,
    parcelas,
  };
}

/**
 * Confirma a captura e devolve o lançamento. `dados` aceita:
 *   { resposta: "Mãe mercado 3x" }  (texto do campo de resposta)
 *   { terceiro, complemento, parcelas } ou { descricao, valor, terceiro }
 * `terceiro` com vírgula ("Eu,Casa") divide a compra entre os donos.
 */
async function confirmar(usuarioId, id, dados = {}) {
  const captura = await capturas.marcarConfirmando(usuarioId, id);
  if (!captura) {
    throw new ErroCaptura('compra já confirmada ou ignorada', 'ja_confirmada', 409);
  }

  const statusAnterior = captura.status_anterior || 'pendente';

  try {
    // Donos: campo livre da web (`terceiro`) ou resposta da notificação
    // (`resposta`). Vírgula abre o rateio; sem vírgula nada muda em relação a hoje.
    const textoLivre = typeof dados.terceiro === 'string' ? dados.terceiro.trim() : '';
    const fonte = textoLivre || (dados.resposta != null ? String(dados.resposta) : '');
    // Só consulta a lista de terceiros quando ela é usada: nome literal do campo
    // livre não precisa ser reconhecido.
    const precisaNomes = Boolean(fonte) && (dados.resposta != null || fonte.includes(','));
    const nomes = precisaNomes ? await nomesDeDono(usuarioId) : [];
    const lido = fonte ? notificacao.dividirDonos(fonte, nomes) : null;
    // Nome composto sem vírgula ("Vô Zeca") continua valendo literalmente.
    const nomeUnico = textoLivre && !textoLivre.includes(',') ? textoLivre : null;
    const donos = nomeUnico ? [nomeUnico] : lido ? lido.donos : [];

    const valor = Number(dados.valor != null ? dados.valor : captura.valor);
    if (!Number.isFinite(valor) || valor <= 0) {
      throw new ErroCaptura('informe o valor da compra', 'valor_obrigatorio');
    }

    const dataCompra = captura.ocorrida_em ? new Date(captura.ocorrida_em) : new Date();
    if (Number.isNaN(dataCompra.getTime())) {
      throw new ErroCaptura('data da compra inválida', 'data_invalida');
    }

    if (await capturas.mesFechado(usuarioId, dataCompra)) {
      throw new ErroCaptura(
        `mês ${String(dataCompra.getMonth() + 1).padStart(2, '0')}/${dataCompra.getFullYear()} está fechado. Reabra no menu lateral para lançar.`,
        'mes_fechado',
        409
      );
    }

    const descricao =
      String(dados.descricao || '').trim() ||
      notificacao.montarDescricao({
        ocorridaEm: dataCompra,
        estabelecimento: captura.estabelecimento,
        // Dono escrito como nome único (campo livre "Eu", "Vô Zeca") não vira
        // complemento entre parênteses: senão a descrição saía "26/12 LOJA (Eu)".
        complemento: dados.complemento || (nomeUnico ? '' : lido ? lido.complemento : ''),
      });

    const terceiro = donos.length === 1 ? donos[0] : null;
    const parcelasBrutas = dados.parcelas != null ? Number(dados.parcelas) : lido && lido.parcelas;
    const parcelas = Number.isFinite(parcelasBrutas) && parcelasBrutas > 1 ? Math.min(parcelasBrutas, 48) : null;

    if (donos.length > 5) {
      throw new ErroCaptura('no máximo 5 donos numa compra', 'donos_demais');
    }

    // O app guarda o valor DA PARCELA em cada lançamento: é o que a cópia mensal
    // replica e o que o SUM(Valor) do painel soma. A captura traz o total da
    // compra, então dividir aqui é o que impede o mês de nascer N vezes inflado
    // (R$ 168,32 em 4x virava 168,32 neste mês e nos três seguintes). A sobra de
    // centavos fica na primeira parcela, mesma regra do rateio.
    const partesParcela = parcelas ? dividirValor(valor, parcelas) : null;
    if (partesParcela && partesParcela.some((parte) => parte <= 0)) {
      throw new ErroCaptura('valor pequeno demais para parcelar', 'valor_parcela_invalido');
    }
    const valorLancamento = partesParcela ? partesParcela[0] : valor;

    if (donos.length > 1) {
      return await confirmarDividida({
        usuarioId,
        id,
        captura,
        donos,
        valor: valorLancamento,
        valorCompra: valor,
        descricao,
        parcelas,
        dataCompra,
      });
    }

    // Compra que já existe no app: vincula em vez de duplicar.
    // Se o lançamento equivalente já nasceu de OUTRA captura, esta notificação é
    // duplicata da mesma compra (chegou duas vezes com id diferente).
    if (!parcelas) {
      const equivalente = await capturas.buscarEquivalenteParaVinculo(usuarioId, {
        valor,
        ocorridaEm: dataCompra,
        estabelecimento: captura.estabelecimento,
      });
      if (equivalente) {
        if (equivalente.captura_id) {
          await capturas.marcarDuplicada(id);
          return {
            vinculado: true,
            duplicada: true,
            lancamentoId: equivalente.id,
            descricao: equivalente.descricao,
            valor,
          };
        }
        await capturas.marcarConfirmada(id, equivalente.id);
        return {
          vinculado: true,
          lancamentoId: equivalente.id,
          descricao: equivalente.descricao,
          valor,
        };
      }
    }

    const lancamentoId = await lancamentos.addLancamentoComId(usuarioId, {
      descricao,
      valor: valorLancamento,
      tipo: TIPO.CARTAO,
      categoria: null,
      status: STATUS.PENDENTE,
      parcelaAtual: parcelas ? 1 : null,
      totalParcelas: parcelas,
      nomeTerceiro: terceiro,
      dataBase: dataCompra,
    });

    await capturas.marcarConfirmada(id, lancamentoId);
    return {
      vinculado: false,
      lancamentoId,
      descricao,
      valor: valorLancamento,
      valorCompra: valor,
      parcelas,
    };
  } catch (err) {
    // Nunca deixa a compra presa em "confirmando": volta para o estado anterior.
    await capturas.reverterParaPendente(id, statusAnterior);
    throw err;
  }
}

async function ignorar(usuarioId, id) {
  const linha = await capturas.marcarIgnorada(usuarioId, id);
  if (!linha) throw new ErroCaptura('compra já confirmada ou ignorada', 'ja_confirmada', 409);
  return { id: linha.id, status: linha.status };
}

/** Volta uma compra ignorada ou já lançada como recorrência para a fila. */
async function restaurar(usuarioId, id) {
  const linha = await capturas.restaurar(usuarioId, id);
  if (!linha) throw new ErroCaptura('só compra ignorada ou recorrente volta para a fila', 'nao_ignorada', 409);
  return { id: linha.id, status: linha.status };
}

/**
 * Chamado sempre que um lançamento nasce por fora da tela Entrada (WhatsApp, bot,
 * widget desktop, digitação). Fecha a captura correspondente para a compra não
 * aparecer duas vezes no app.
 */
async function vincularPorLancamento(usuarioId, { valor, data, lancamentoId }) {
  try {
    const fechadas = await capturas.marcarAtendidaPorLancamento(usuarioId, { valor, data, lancamentoId });
    return fechadas;
  } catch (err) {
    // Nunca derruba o lançamento por causa da fila: a compra já foi gravada.
    console.error('⚠️ [CAPTURAS] falha ao fechar captura do lançamento:', err.message);
    return 0;
  }
}

module.exports = {
  ErroCaptura,
  dividirValor,
  pacotesPermitidos: pacotes.pacotesPermitidos,
  registrar,
  confirmar,
  ignorar,
  restaurar,
  vincularPorLancamento,
  nomesDeDono,
};
