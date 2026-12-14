// ==============================================================================
// capturaRecorrenteService — reconhece captura que já é recorrência lançada
// ==============================================================================
// A notificação do banco traz o nome do processador e o valor varia em centavos
// ("YelumSeg Parc10" R$ 185,53 x "14/03 Yellum seguro Voyage" R$ 185,55;
// "BMB CITTA" R$ 303,04 x "BMB CITTA (Estacio)" R$ 303,12). Casar só por valor
// não serve: COSTERO R$ 20,00 cai na tolerância de Claro Flex R$ 19,99.
//
// Regra:
//   1. obrigações recorrentes do mês = lançamentos CARTAO agrupados por
//      recorrência (recorrenciaid, reconhecida por recorrenciaDoLancamento ou
//      legado totalparcelas >= 99);
//   2. obrigação só serve se tem lançamento no mês;
//   3. captura casa com o TOTAL da obrigação (nunca com parte) dentro da
//      tolerância e com âncora: parcela (Parc N == parcelaatual + prefixo do
//      nome >= 4) ou similaridade de descrição >= 0,5;
//   4. candidato único e lançamento ainda não consumido por outra captura.
// ==============================================================================

const {
  similaridade,
  toleranciaPara,
  parcelaDe,
  recorrenciaDoLancamento,
  normalizarDescricao,
} = require('./conciliacaoService');
const capturas = require('../repositories/ComprasCapturadasRepository');
const lancamentos = require('../repositories/LancamentoRepository');
const recorrenciasRepo = require('../repositories/RecorrenciaRepository');

const LIMIAR_SIMILARIDADE = 0.5;
// YelumSeg x Yellum compartilham só "yel" (3) - o prefixo serve para barrar
// parcela 10 de outro estabelecimento (Loja X x Amil = 0), não para exigir
// grafia igual.
const MIN_PREFIXO = 3;

function compactar(valor) {
  return normalizarDescricao(valor).replace(/ /g, '');
}

function prefixoComum(a, b) {
  const x = compactar(a);
  const y = compactar(b);
  let i = 0;
  const max = Math.min(x.length, y.length);
  while (i < max && x[i] === y[i]) i++;
  return i;
}

function valorCompativel(a, b) {
  if (!(a > 0) || !(b > 0)) return false;
  return Math.abs(a - b) <= toleranciaPara(Math.max(Math.abs(a), Math.abs(b)));
}

// Componentes locais: `ocorrida_em` é TIMESTAMP sem fuso e `venc` já vem como
// string YYYY-MM-DD do repositório. Nunca toISOString (vira mês vizinho).
function chaveMes(data) {
  const d = data instanceof Date ? data : new Date(data);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function obrigacoesDoMes(lancamentosDoMes, recorrencias) {
  const mapa = new Map();
  for (const l of lancamentosDoMes) {
    const valor = Number(l.valor) || 0;
    if (!(valor > 0)) continue;

    let chave = null;
    let rec = null;
    if (l.recorrenciaId) {
      rec = (recorrencias || []).find((r) => String(r.id) === String(l.recorrenciaId)) || null;
      if (rec) chave = `rec:${rec.id}`;
      else chave = `rec-id:${l.recorrenciaId}`;
    }
    if (!chave) {
      const reconhecida = recorrenciaDoLancamento(l, recorrencias || []);
      // parcela 99 legado volta com id nulo: cai no ramo legado abaixo
      if (reconhecida && reconhecida.id != null) {
        rec = reconhecida;
        chave = `rec:${rec.id}`;
      }
    }
    if (!chave && Number(l.totalparcelas || 0) >= 99) chave = `leg:${l.id}`;
    if (!chave) continue;

    if (!mapa.has(chave)) {
      mapa.set(chave, {
        chave,
        descricao: rec ? rec.descricao : l.descricao,
        valorTotal: rec ? Number(rec.valorTotal) : valor,
        lancamentos: [],
      });
    }
    mapa.get(chave).lancamentos.push(l);
  }
  return [...mapa.values()];
}

/**
 * Função pura: decide se a captura já está coberta por um lançamento recorrente.
 * `lancamentos` no formato devolvido por LancamentoRepository.getLancamentosCartaoMes
 * ({ id, descricao, valor, parcelaatual, totalparcelas, dono, recorrenciaId, venc }).
 */
function classificar(captura, { lancamentos: lista = [], recorrencias = [], lancamentosUsados = [] } = {}) {
  const valor = Number(captura && captura.valor);
  if (!(valor > 0)) return null;
  const estabelecimento = String((captura && (captura.estabelecimento || captura.descricao)) || '').trim();
  const mes = chaveMes(captura && (captura.ocorridaEm || captura.ocorrida_em || captura.criado_em));
  if (!mes) return null;

  const usados = new Set((lancamentosUsados || []).map(Number));
  const doMes = (lista || []).filter((l) => String(l.venc || l.vencimento || '').slice(0, 7) === mes);
  const obrigacoes = obrigacoesDoMes(doMes, recorrencias);
  const pCaptura = parcelaDe({ descricao: estabelecimento });

  const ancoradas = [];
  for (const ob of obrigacoes) {
    if (!valorCompativel(valor, ob.valorTotal)) continue;
    if (ob.lancamentos.some((l) => usados.has(Number(l.id)))) continue;

    const descOk =
      similaridade(estabelecimento, ob.descricao) >= LIMIAR_SIMILARIDADE ||
      ob.lancamentos.some((l) => similaridade(estabelecimento, l.descricao) >= LIMIAR_SIMILARIDADE);

    let parcOk = false;
    if (pCaptura) {
      parcOk = ob.lancamentos.some((l) => {
        const p = parcelaDe(l);
        if (!p || p.atual !== pCaptura.atual) return false;
        if (pCaptura.total && p.total && pCaptura.total !== p.total) return false;
        return (
          prefixoComum(estabelecimento, l.descricao) >= MIN_PREFIXO ||
          prefixoComum(estabelecimento, ob.descricao) >= MIN_PREFIXO
        );
      });
    }

    if (descOk || parcOk) ancoradas.push({ ob, motivo: parcOk ? 'parcela' : 'descricao' });
  }

  if (ancoradas.length !== 1) return null;
  const { ob, motivo } = ancoradas[0];
  const ids = ob.lancamentos.map((l) => l.id);
  return {
    recorrente: true,
    motivo,
    obrigacao: { descricao: ob.descricao, valorTotal: ob.valorTotal },
    lancamentos: ob.lancamentos.map((l) => ({
      id: l.id,
      descricao: l.descricao,
      valor: Number(l.valor),
      venc: l.venc || l.vencimento || null,
    })),
    lancamentoId: ids.length === 1 ? ids[0] : null,
  };
}

/**
 * Busca os dados do mês da captura, classifica e grava o status `recorrente`.
 * `gravar: false` serve ao script de conferência (dry-run).
 * Nunca lança: erro aqui não pode derrubar a captura.
 */
async function classificarCaptura(usuarioId, captura, { gravar = true } = {}) {
  try {
    if (!captura || captura.id == null) return null;
    const valor = Number(captura.valor);
    if (!(valor > 0)) return null;
    const data = new Date(captura.ocorrida_em || captura.ocorridaEm || captura.criado_em);
    if (Number.isNaN(data.getTime())) return null;

    const [linhas, recs, usados] = await Promise.all([
      lancamentos.getLancamentosCartaoMes(usuarioId, data.getMonth() + 1, data.getFullYear()),
      recorrenciasRepo.listarRecorrencias(usuarioId, { somenteAtivas: true }),
      capturas.listarLancamentosConsumidos(usuarioId),
    ]);

    const achado = classificar(captura, {
      lancamentos: linhas || [],
      recorrencias: recs || [],
      lancamentosUsados: usados || [],
    });
    if (!achado) return null;
    if (!gravar) return achado;

    const marcada = await capturas.marcarRecorrente(usuarioId, captura.id, achado.lancamentoId);
    return marcada ? achado : null;
  } catch (err) {
    console.error('⚠️ [CAPTURAS] falha ao classificar recorrência:', err.message);
    return null;
  }
}

module.exports = {
  classificar,
  classificarCaptura,
  _interno: { obrigacoesDoMes, chaveMes, prefixoComum, valorCompativel },
};
