// ==============================================================================
// notificacaoService - leitura da notificação de compra do banco
// ==============================================================================
// O app Android não decide nada: ele manda título e texto brutos. Toda a leitura
// mora aqui, para que corrigir um formato novo do banco seja deploy do servidor,
// não reinstalação de APK.
//
// Formato observado (Santander, cartão final 7089, nov/2026):
//   "Compra aprovada!"
//   "Compra no cartão final 7089, de R$ 122,59, em 25/11/26, às 14:43, em BERZERK, aprovada."
// ==============================================================================

const RE_VALOR = /R\$\s*([\d.]+,\d{2})/;
// "cartão final 7089" (Santander) e "cartão com final 4684" (Nubank).
const RE_CARTAO = /cart[ãa]o\s+(?:com\s+)?final\s+(\d{4})/i;
const RE_DATA_HORA = /(\d{2})\/(\d{2})\/(\d{2,4})\s*,?\s*[àa]s\s*(\d{2}:\d{2})/i;
// O estabelecimento é o ÚLTIMO "em ..." da frase, antes de ", aprovada." quando existe.
const RE_ESTABELECIMENTO = /[àa]s\s*\d{2}:\d{2}\s*,?\s*em\s+(.+?)(?:\s*,\s*aprovada)?\s*\.?$/i;
const RE_PARCIALMENTE = /^(compra|compra aprovada|c[oó]pia|notifica[cç][aã]o)$/i;

const MARCAS_COMPRA = [/compra\s+aprovada/i, /compra\s+no\s+cart[ãa]o/i];

/**
 * A notificação interessa? Só olhamos o que parece compra no cartão.
 * Serve para ignorar aviso de fatura, saldo, oferta e OTP que cheguem no mesmo pacote.
 */
function ehNotificacaoDeCompra(titulo, texto) {
  const junto = `${titulo || ''}\n${texto || ''}`;
  // Exige uma marca de compra: aceitar qualquer texto com "R$" capturava fatura e
  // oferta do banco assim que o filtro local do aparelho ficou genérico.
  return MARCAS_COMPRA.some((re) => re.test(junto));
}

// Nubank (formato real observado em 26/12/2026, aparelho da Vitoria):
//   título: "Compra no crédito aprovada"
//   texto:  "Compra de R$ 10,97 APROVADA em FARMACIA PRECO POPULAR para o cartão com final 4684."
//   débito (não é lançamento de cartão de crédito): título "Compra no débito aprovada"
//     texto "Compra de R$ 2,82 em BAZAR RODRIGUES" (sem "APROVADA" no texto)
//   recusada: "Compra de R$ 89,99 REPROVADA em Kabum"
//   pergunta: "Você está fazendo uma compra de R$ 529,00?"
const RE_NUBANK_COMPRA = /compra\s+de\s+r\$\s*([\d.]+,\d{2})\s+aprovada\s+em\s+([^\n]+)/i;
const RE_NUBANK_RECUSA = /reprovada|negada|recusada|cancelada|estornada/i;
const RE_NUBANK_PROMPT = /voc[eê]\s+est[aá]\s+fazendo\s+uma\s+compra/i;
const RE_NUBANK_DEBITO = /compra\s+no\s+d[eé]bito/i;
const RE_NUBANK_CREDITO = /compra\s+no\s+cr[eé]dito/i;
// O trecho depois do estabelecimento que fecha a frase do Nubank ("... para o
// cartão com final 4684."). Sai do estabelecimento; o número final vai para cartao_final.
const RE_NUBANK_FECHO_CARTAO = /\s+(?:para\s+o|no)\s+cart[ãa]o\b.*$/i;

function ehNotificacaoNubank(titulo, texto) {
  const junto = `${titulo || ''}\n${texto || ''}`;
  if (RE_NUBANK_RECUSA.test(junto) || RE_NUBANK_PROMPT.test(junto)) return false;
  // Compra no débito não é compra de cartão de crédito (e não traz final).
  if (RE_NUBANK_DEBITO.test(junto)) return false;
  if (RE_NUBANK_CREDITO.test(junto)) return RE_NUBANK_COMPRA.test(junto);
  return RE_NUBANK_COMPRA.test(junto);
}

/**
 * Leitura da notificação do Nubank. Sem data no texto, a data é a hora do SERVIDOR
 * (relógio do aparelho não decide mês da compra).
 */
function parseNotificacaoNubank({ titulo, texto } = {}) {
  const junto = `${titulo || ''}\n${texto || ''}`;
  const achado = RE_NUBANK_COMPRA.exec(junto);
  let valor = null;
  if (achado) {
    const numero = Number(achado[1].replace(/\./g, '').replace(',', '.'));
    if (Number.isFinite(numero)) valor = numero;
  }
  const cartao = RE_CARTAO.exec(junto);
  let ocorridaEm = new Date();
  const dataHora = RE_DATA_HORA.exec(junto);
  if (dataHora) {
    const [, dia, mes, anoCurto, hora] = dataHora;
    const ano = anoCurto.length === 2 ? 2000 + Number(anoCurto) : Number(anoCurto);
    const [h, min] = hora.split(':').map(Number);
    const lida = new Date(ano, Number(mes) - 1, Number(dia), h, min, 0, 0);
    if (!Number.isNaN(lida.getTime())) ocorridaEm = lida;
  }
  const estabelecimento = achado
    ? achado[2]
      .replace(RE_NUBANK_FECHO_CARTAO, '')
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/[.,;]+$/, '')
    : null;
  return {
    valor,
    cartaoFinal: cartao ? cartao[1] : null,
    ocorridaEm,
    estabelecimento: estabelecimento || null,
    erro: valor == null ? 'não foi possível ler: valor' : null,
  };
}

/** Normaliza valor "1.234,56" -> 1234.56. Devolve null quando não há valor legível. */
function lerValor(texto) {
  const m = RE_VALOR.exec(texto || '');
  if (!m) return null;
  const numero = Number(m[1].replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(numero) ? numero : null;
}

/**
 * Lê a notificação e devolve os campos. `erro` não é exceção: uma notificação que
 * não casa vira linha com valor nulo, não erro HTTP (perder a compra é pior).
 */
function parseNotificacao({ titulo, texto, recebidoEm } = {}) {
  const corpo = String(texto || '');
  const valor = lerValor(corpo);
  const cartao = RE_CARTAO.exec(corpo);
  const dataHora = RE_DATA_HORA.exec(corpo);
  const estab = RE_ESTABELECIMENTO.exec(corpo);

  let ocorridaEm = recebidoEm ? new Date(recebidoEm) : null;
  if (ocorridaEm && Number.isNaN(ocorridaEm.getTime())) ocorridaEm = null;

  if (dataHora) {
    const [, dia, mes, anoCurto, hora] = dataHora;
    const ano = anoCurto.length === 2 ? 2000 + Number(anoCurto) : Number(anoCurto);
    const [h, min] = hora.split(':').map(Number);
    // Data do banco é hora local de Brasília; o servidor roda em America/Sao_Paulo.
    const lida = new Date(ano, Number(mes) - 1, Number(dia), h, min, 0, 0);
    if (!Number.isNaN(lida.getTime())) ocorridaEm = lida;
  }

  const estabelecimento = estab ? estab[1].trim().replace(/\s+/g, ' ') : null;
  const faltando = [];
  if (valor == null) faltando.push('valor');
  if (!ocorridaEm) faltando.push('data');

  return {
    valor,
    cartaoFinal: cartao ? cartao[1] : null,
    ocorridaEm,
    estabelecimento,
    erro: faltando.length ? `não foi possível ler: ${faltando.join(', ')}` : null,
  };
}

/** Chave de comparação de nome de dono: sem acento, sem caixa. */
function normalizarChave(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

/** Data no padrão que o dono usa na descrição: DD/MM. */
function diaMes(data) {
  const d = data instanceof Date ? data : new Date(data);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Descrição no padrão do app: "DD/MM ESTABELECIMENTO (complemento)".
 * Exemplo real do banco de produção: "26/11 PICPAY.DOUGLAS (pasta Dr. Peanut)".
 */
function montarDescricao({ ocorridaEm, estabelecimento, complemento } = {}) {
  const partes = [diaMes(ocorridaEm), String(estabelecimento || '').trim()].filter(Boolean);
  const base = partes.join(' ').trim() || 'Compra no cartão';
  const extra = String(complemento || '').trim();
  return extra ? `${base} (${extra})` : base;
}

/**
 * Interpreta a resposta digitada na notificação (campo de texto do ✎).
 * Regras: "3x" no fim vira parcelamento; a primeira palavra, quando é um dono
 * conhecido, define o dono; o resto é o complemento entre parênteses.
 */
function interpretarResposta(texto, donosConhecidos = []) {
  let resto = String(texto || '').trim();
  if (!resto) return { dono: null, complemento: '', parcelas: null };

  let parcelas = null;
  const mParcela = /\s(\d{1,2})x$/i.exec(resto);
  if (mParcela) {
    parcelas = Number(mParcela[1]);
    resto = resto.slice(0, mParcela.index).trim();
  }

  const mapa = new Map(
    (donosConhecidos || [])
      .filter(Boolean)
      .map((n) => [normalizarChave(n), String(n).trim()])
  );

  let dono = null;
  const [primeira, ...outras] = resto.split(/\s+/);
  if (primeira && mapa.has(normalizarChave(primeira))) {
    dono = mapa.get(normalizarChave(primeira));
    resto = outras.join(' ');
  }

  return { dono, complemento: resto.trim(), parcelas: parcelas && parcelas > 1 ? parcelas : null };
}

// Donos de uma compra dividida. Com vírgula no texto, cada segmento é um dono
// ("Eu,Casa" = compra para dois). Sem vírgula, a regra antiga continua valendo
// (primeira palavra reconhecida = dono, resto = complemento), que é o que mantém
// "Mãe mercado 3x" funcionando.
//
// Texto com vírgula NÃO aceita complemento na mesma mensagem: na tela web o
// complemento tem campo próprio e na notificação o texto vira só donos.
function dividirDonos(texto, donosConhecidos = []) {
  const bruto = String(texto || '').trim();
  if (!bruto) return { donos: [], complemento: '', parcelas: null };

  if (!bruto.includes(',')) {
    const um = interpretarResposta(bruto, donosConhecidos);
    return { donos: um.dono ? [um.dono] : [], complemento: um.complemento, parcelas: um.parcelas };
  }

  let resto = bruto;
  let parcelas = null;
  const mParcela = /\s(\d{1,2})x$/i.exec(resto);
  if (mParcela) {
    parcelas = Number(mParcela[1]);
    resto = resto.slice(0, mParcela.index).trim();
  }

  const mapa = new Map(
    (donosConhecidos || []).filter(Boolean).map((n) => [normalizarChave(n), String(n).trim()])
  );

  const donos = [];
  const vistos = new Set();
  for (const segmento of resto.split(',')) {
    const nome = segmento.trim();
    if (!nome) continue;
    const chave = normalizarChave(nome);
    if (!chave || vistos.has(chave)) continue;
    vistos.add(chave);
    // Nome desconhecido é aceito como dono novo, igual ao campo livre.
    donos.push(mapa.get(chave) || nome);
  }

  return { donos, complemento: '', parcelas: parcelas && parcelas > 1 ? parcelas : null };
}

module.exports = {
  ehNotificacaoDeCompra,
  ehNotificacaoNubank,
  parseNotificacao,
  parseNotificacaoNubank,
  montarDescricao,
  interpretarResposta,
  dividirDonos,
  diaMes,
  // expostos para teste
  _regex: { RE_VALOR, RE_CARTAO, RE_DATA_HORA, RE_ESTABELECIMENTO, RE_PARCIALMENTE },
};
