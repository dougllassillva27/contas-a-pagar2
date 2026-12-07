// ==============================================================================
// conciliacao.js - modal "Conciliação" (Pluggy x lançamentos do app)
// ==============================================================================
// Só lê: busca o diff em /api/conciliacao/cartao e desenha as listas.
// O único write é o botão "confirmar casados", que reusa o endpoint em lote que
// já existia (/api/lancamentos/conferido-extrato-lote).
// ==============================================================================

import { escapeHTML } from './shared.js?v=198e2b84';

const brl = (n) =>
  'R$ ' + Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Valor em moeda estrangeira: sem o "R$" do brl(), senão sai "USD R$ 10,00"
const moedaEstrangeira = (m) =>
  `${m.codigo} ${Number(m.valor || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function csrf() {
  const meta = document.querySelector('meta[name="csrf-token"]');
  return meta ? meta.content : '';
}

// dd/MM a partir de ISO (YYYY-MM-DD) ou do próprio dd/MM/yyyy da API
function formatarDataCurta(valor) {
  if (!valor) return '';
  const iso = String(valor).slice(0, 10);
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}` : iso;
}

const MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MESES_LONGOS = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];

// 2026-12-08 -> 08/12/2026
function formatarDataCompleta(valor) {
  const iso = String(valor || '').slice(0, 10);
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

// Vencimento do ciclo aberto: a fatura publicada é a anterior, então o vencimento
// da que está enchendo é o mesmo dia do mês seguinte. Marcado como "previsto" na
// tela porque a Pluggy não devolve a data de fechamento deste cartão (vem null).
function proximoVencimento(iso) {
  const m = String(iso || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const dia = Number(m[3]);
  const ano = Number(m[2]) === 12 ? Number(m[1]) + 1 : Number(m[1]);
  const mes = Number(m[2]) === 12 ? 1 : Number(m[2]) + 1;
  const ultimoDia = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  const d = String(Math.min(dia, ultimoDia)).padStart(2, '0');
  return `${d}/${String(mes).padStart(2, '0')}/${ano}`;
}

// Cabeçalho: qual fatura está sendo comparada e com qual mês de lançamentos.
// O recorte vem do servidor (fatura.competencia), nunca do mês do dashboard.
// O nome usa o MÊS DO CICLO ("fatura de dezembro"), que é como ele fala. Antes
// dizia "fatura 08/12 já fechou" e ele ia procurar a fatura errada.
function descreverFatura(dados) {
  const f = (dados && dados.fatura) || {};
  const partes = [];
  if (f.competencia && f.competencia.mes) {
    partes.push(`Fatura de ${MESES_LONGOS[f.competencia.mes - 1]}/${f.competencia.ano}`);
  }
  if (f.cicloAberto && f.vencimento) {
    partes.push(`vence em ${proximoVencimento(f.vencimento)} (previsto)`);
  } else if (f.vencimento) {
    partes.push(`vence em ${formatarDataCompleta(f.vencimento)}`);
  }
  if (f.de && f.ate) partes.push(`compras de ${formatarDataCurta(f.de)} a ${formatarDataCurta(f.ate)}`);
  if (f.origem === 'pedida') partes.push('mês pedido por você');

  const avisos = [];
  if (f.desatualizado) avisos.push('sincronização desatualizada');
  if (f.vencida && !f.cicloAberto) avisos.push('fatura já venceu, sincronize');
  if (dados && dados.aviso) avisos.push(dados.aviso);
  return { texto: partes.join(' · '), avisos };
}

function preencherCabecalhoFatura(dados) {
  const el = document.getElementById('conciliacaoFatura');
  if (!el) return;
  const { texto, avisos } = descreverFatura(dados);
  el.textContent = avisos.length ? `${texto} · ⚠ ${avisos.join(' · ')}` : texto || '-';
  el.style.color = avisos.length ? 'var(--red)' : 'var(--text-secondary)';
}

const pill = (texto, cor = 'azul') =>
  texto ? `<span class="conciliacao-pill conciliacao-pill-${cor}">${escapeHTML(texto)}</span>` : '';

// dd/MM/yyyy (formato que a API manda) -> yyyyMMdd, para ordenar por data
function chaveData(valor) {
  const m = String(valor || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  return m ? Number(`${m[3]}${m[2]}${m[1]}`) : 0;
}

// Mais recente primeiro; item sem data vai para o fim.
function porData(lista, campo) {
  return (lista || []).slice().sort((a, b) => chaveData(b[campo]) - chaveData(a[campo]));
}

// Uma linha do diff: descrição + selos à esquerda, valor à direita.
// `sub` renderiza uma segunda linha (usada no rateio).
function linha({ descricao, selos = [], valor, valorCor = '', sub = '', destaque = false, dica = '' }) {
  return `<div class="conciliacao-linha${destaque ? ' conciliacao-linha-destaque' : ''}">
      <div class="conciliacao-esq">
        <span class="conciliacao-desc" title="${escapeHTML(dica || descricao)}">${escapeHTML(descricao)}</span>
        ${selos.filter(Boolean).join('')}
      </div>
      <div class="conciliacao-dir"${valorCor ? ` style="color:${valorCor}"` : ''}>${valor}</div>
      ${sub ? `<div class="conciliacao-sub">${sub}</div>` : ''}
    </div>`;
}

// Cabeçalho de uma coluna: título + contador + total
function cabecalhoColuna(titulo, itens, cor) {
  const total = (itens || []).reduce((s, x) => s + Number(x.valor != null ? x.valor : 0), 0);
  const quantidade = (itens || []).length;
  return `<div class="conciliacao-col-cab">
      <span style="color:${cor}">${titulo} ${quantidade ? `<span class="conciliacao-contador">${quantidade}</span>` : ''}</span>
      ${quantidade ? `<span class="conciliacao-total" style="color:${cor}">${brl(total)}</span>` : ''}
    </div>`;
}

// Uma coluna = cabeçalho + corpo (com estado vazio)
// `explicacao` é a frase em português claro logo abaixo do título: sem ela o card
// é só um número e ele tem que lembrar o que aquele balde significa.
function coluna({ titulo, itens, cor, vazio, corpo, classe = '', explicacao = '' }) {
  const conteudo = corpo || (itens && itens.length ? '' : `<p class="conciliacao-vazio">${vazio}</p>`);
  return `<section class="conciliacao-col ${classe}">
      ${cabecalhoColuna(titulo, itens, cor)}
      <div class="conciliacao-col-corpo">${explicacao ? `<p class="conciliacao-explica">${explicacao}</p>` : ''}${conteudo}</div>
    </section>`;
}

// dd/MM/yyyy HH:mm:ss sem depender do locale do navegador
function formatarDataHora(valor) {
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return String(valor);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function render(dados) {
  const corpo = document.getElementById('conciliacaoCorpo');
  const residual = document.getElementById('conciliacaoResidual');
  const fonte = document.getElementById('conciliacaoFonte');
  if (!corpo) return;
  preencherCabecalhoFatura(dados);

  if (dados.configurado === false) {
    corpo.innerHTML = `<p style="color: var(--text-secondary);">Pluggy não configurada. Rode <code>scripts/pluggy-setup.js</code> no servidor.</p>`;
    if (residual) residual.textContent = '-';
    return;
  }
  if (dados.erro && !dados.totais) {
    corpo.innerHTML = `<p style="color: var(--red);">Erro ao sincronizar: ${escapeHTML(dados.erro)}</p>`;
    return;
  }

  if (dados.estado === 'sem_cobrancas') {
    corpo.innerHTML = `<p class="conciliacao-vazio">A fatura fechou e ainda não há compras no ciclo novo. Sincronize o banco mais tarde.</p>`;
    if (residual) {
      residual.textContent = '-';
      residual.classList.remove('verde', 'vermelho', 'laranja');
      residual.style.color = 'var(--text-secondary)';
    }
    return;
  }

  const t = dados.totais;
  if (!t) {
    corpo.innerHTML = `<p style="color: var(--text-secondary);">Sem dados ainda. Clique em <b>Sincronizar banco</b>.</p>`;
    return;
  }

  const faltando = (dados.resumo && dados.resumo.faltando) || 0;
  const divergentes = (dados.resumo && dados.resumo.divergentes) || 0;
  const previstosQtd = (dados.resumo && dados.resumo.previstos) || 0;
  // Pendência é só o que o banco cobrou e o app não tem. Ter mais no app que no
  // banco é o normal no meio do ciclo (falta cair), então não entra no selo -
  // senão o selo fica vermelho o mês inteiro por um motivo que não é erro.
  const pendencias = faltando + divergentes;

  if (fonte) {
    // só o carimbo da sincronização: total da fatura e contagem já estão na 1ª coluna
    const quando = dados.atualizadoEm ? formatarDataHora(dados.atualizadoEm) : '-';
    fonte.textContent = `Última sincronização: ${quando}`;
  }
  if (residual) {
    // O selo diz o que FALTA RESOLVER, não a diferença bruta: "fechado" colidia com
    // o Fechar Mês, e o número exibido (app - banco) assusta sem indicar pendência.
    const sobra = Number(t.residual) || 0;

    residual.classList.remove('verde', 'vermelho', 'laranja');
    // A cor vem do style, não da classe: o `color` inline do modals.ejs vencia a
    // classe e o selo ficava sempre cinza, mesmo com pendência.
    residual.style.color = 'var(--text-secondary)';
    if (pendencias > 0) {
      const partes = [];
      if (faltando) partes.push(`${faltando} cobrado no banco, falta lançar`);
      if (divergentes) partes.push(`${divergentes} com valor diferente`);
      if (previstosQtd) partes.push(`${previstosQtd} ainda vão cair no banco`);
      residual.textContent = `${pendencias} ${pendencias === 1 ? 'pendência' : 'pendências'}`;
      residual.title = `Falta resolver: ${partes.join(' · ')}`;
      residual.classList.add('vermelho');
      residual.style.color = 'var(--red)';
    } else if (Math.abs(sobra) < 0.5) {
      residual.textContent = 'conferido';
      residual.title = `Nada cobrado sem lançamento. ${
        previstosQtd ? `${previstosQtd} lançamentos ainda vão cair no banco · ` : ''
      }diferença de centavos: ${brl(sobra)}`;
      residual.classList.add('verde');
      residual.style.color = 'var(--green)';
    } else {
      residual.textContent = `diferença ${brl(sobra)}`;
      residual.title = 'Nenhuma cobrança sem par, mas a soma do app não fecha com a fatura';
      residual.classList.add('laranja');
      residual.style.color = 'var(--orange)';
    }
  }

  const totalCasado =
    (dados.casados || []).reduce((s, c) => s + c.valor, 0) + (dados.rateios || []).reduce((s, r) => s + r.valor, 0);
  const fechou = Math.abs(t.residual) < 0.5;
  const casadosComId = (dados.casados || []).filter((c) => c.app && c.app.id);

  // ---------- Coluna 1: a fatura e o fechamento ----------------------------
  // Com pendência aberta a linha não pode sair verde "Confere": o selo do topo já
  // está vermelho e a tela mostrava dois vereditos contraditórios.
  // E quando a diferença é exatamente a soma dos "valor diferente", ela está
  // explicada: chamar de "não explicada" com o motivo logo ao lado ensina o
  // usuário a ignorar o vermelho.
  const somaDiferencas = (dados.divergentes || []).reduce((s, d) => s + (Number(d.diferenca) || 0), 0);
  const divergentesQtd = (dados.resumo && dados.resumo.divergentes) || 0;
  const explicadoPorDiferenca = !fechou && divergentesQtd > 0 && Math.abs(t.residual - somaDiferencas) < 0.5;
  const centavosResidual = Number((t.residual - somaDiferencas).toFixed(2));

  let rotuloResidual;
  let corResidual;
  if (explicadoPorDiferenca) {
    rotuloResidual = `Diferença de ${divergentesQtd} ${divergentesQtd === 1 ? 'valor diferente' : 'valores diferentes'}`;
    corResidual = 'var(--orange)';
  } else if (!fechou) {
    rotuloResidual = 'Diferença não explicada';
    corResidual = 'var(--red)';
  } else if (pendencias > 0) {
    rotuloResidual = `Soma confere, com ${pendencias} ${pendencias === 1 ? 'pendência' : 'pendências'}`;
    corResidual = 'var(--text-secondary)';
  } else {
    rotuloResidual = 'Confere (centavos)';
    corResidual = 'var(--green)';
  }
  const dicaResidual = explicadoPorDiferenca
    ? `${brl(somaDiferencas)} em ${divergentesQtd} ${
        divergentesQtd === 1 ? 'valor diferente' : 'valores diferentes'
      } + ${brl(centavosResidual)} de centavos de parcela`
    : '';

  // ---------- Topo: três números no lugar de cinco linhas de conta ----------
  // "Cartão cobrou / Você lançou / Diferença" responde de bater o olho. A conta
  // completa (esperado no app, aguardando, residual) fica no title de cada número.
  const pctCiclo = t.app.total > 0 ? Math.round((t.banco.total / t.app.total) * 100) : 0;
  const corVeredito = pendencias > 0 ? 'var(--red)' : fechou ? 'var(--green)' : explicadoPorDiferenca ? 'var(--orange)' : 'var(--red)';
  const veredito =
    pendencias > 0
      ? `${pendencias} ${pendencias === 1 ? 'pendência' : 'pendências'}`
      : fechou
        ? 'conferido'
        : explicadoPorDiferenca
          ? 'explicada pelos valores diferentes'
          : 'não explicada';

  const tiles = `<div class="conciliacao-tiles">
      <div class="conciliacao-tile" title="O cartão já cobrou ${t.banco.quantidade} compras neste ciclo">
        <div class="conciliacao-tile-rotulo">Cartão cobrou</div>
        <div class="conciliacao-tile-valor">${brl(t.banco.total)}</div>
        <div class="conciliacao-tile-nota">${pctCiclo}% do ciclo já caiu</div>
      </div>
      <div class="conciliacao-tile" title="Você lançou ${t.app.quantidade} lançamentos neste ciclo">
        <div class="conciliacao-tile-rotulo">Você lançou</div>
        <div class="conciliacao-tile-valor">${brl(t.app.total)}</div>
        <div class="conciliacao-tile-nota">${t.app.quantidade} lançamentos</div>
      </div>
      <div class="conciliacao-tile" title="${escapeHTML(dicaResidual ? `${rotuloResidual} (${dicaResidual})` : rotuloResidual)}">
        <div class="conciliacao-tile-rotulo">Diferença</div>
        <div class="conciliacao-tile-valor" style="color: ${corVeredito}">${brl(t.residual)}</div>
        <div class="conciliacao-tile-nota" style="color: ${corVeredito}">${veredito}</div>
      </div>
    </div>`;

  // Compras da fatura que caem fora do mês comparado: sem isso o usuário procura
  // em vão uma compra de 25/10 numa lista de competência de novembro.
  const fora = (dados.fatura && dados.fatura.foraDaCompetencia) || {};
  const foraQtd = Math.max(0, Number(fora.quantidade) || 0);

  const rodape = `<div class="conciliacao-rodape">
      <span>${dados.resumo.casados} de ${t.banco.quantidade} cobranças casadas · ${brl(totalCasado)}</span>
      ${
        foraQtd
          ? `<span>${foraQtd} ${
              foraQtd === 1 ? 'compra desta fatura fica' : 'compras desta fatura ficam'
            } fora da competência (${brl(fora.valor)})</span>`
          : ''
      }
      ${
        casadosComId.length
          ? `<button class="btn-secondary conciliacao-btn-rodape" onclick="confirmarCasados()">Marcar ${casadosComId.length} casados como conferidos</button>`
          : ''
      }
    </div>`;

  // ---------- Coluna 2: o que o banco cobrou e o app não tem ---------------
  const itensForaDoSistema = [...(dados.faltando || []), ...(dados.divergentes || [])];
  const linhasFaltando = porData(dados.faltando, 'data')
    .map((x) =>
      linha({
        descricao: x.descricao,
        selos: [pill(x.data, 'cinza'), pill(x.parcela, 'azul')],
        valor: brl(x.valor),
        destaque: true,
      })
    )
    .join('');

  const linhasDivergentes = porData(dados.divergentes, 'data')
    .map((x) =>
      linha({
        descricao: x.descricao,
        selos: [
          pill(x.data, 'cinza'),
          // Compra no exterior: mostra a moeda original para explicar a diferença
          x.moedaOriginal ? pill(moedaEstrangeira(x.moedaOriginal), 'cinza') : '',
          pill(x.app.dono || 'eu', 'verde'),
        ],
        valor: `${x.diferenca > 0 ? '+' : ''}${brl(x.diferenca)}`,
        valorCor: 'var(--blue)',
        sub: `<span class="conciliacao-sub-item">app: ${pill(brl(x.app.valor), 'cinza')}</span>`,
      })
    )
    .join('');

  const corpoForaDoApp = [
    itensForaDoSistema.length ? '' : '<p class="conciliacao-vazio">O cartão não cobrou nada que você não tenha lançado ✓</p>',
    linhasFaltando,
    linhasDivergentes
      ? `<div class="conciliacao-sub-cab">🔀 Valor diferente <span class="conciliacao-contador">${dados.divergentes.length}</span></div>${linhasDivergentes}`
      : '',
  ].join('');

  const colForaDoApp = coluna({
    titulo: '🟥 Falta lançar no app',
    // Só o que o banco cobrou e o app não tem. O inverso (app tem, banco não) mora
    // no card "Falta cair no banco": dois cards para o mesmo assunto era a confusão.
    itens: itensForaDoSistema,
    cor: 'var(--red)',
    vazio: 'O cartão não cobrou nada que você não tenha lançado ✓',
    explicacao: 'O cartão cobrou e você não lançou. É o único card que pede uma ação sua.',
    corpo: corpoForaDoApp,
  });

  // ---------- Coluna 3: o app tem e o banco ainda não mostrou na fatura -------
  // Tudo o que cai aqui é a mesma coisa: você lançou e o banco ainda não mostrou.
  // Não existe "já venceu" nem "vai cair": data passada não é veredito, porque o
  // banco leva de 1 a 3 dias nas compras (medido em 249 compras dele: 91% em até
  // 2 dias, 96% em até 3) e posta todas as parcelas do mês num dia só. O que
  // informa é o TEMPO de espera, mostrado em cada dia: "hoje", "ontem", "há 6 dias".
  // Só o que ele incluiu: compra única, sem parcela. Parcela e recorrência são
  // compromissos que ele já conhece e que caem em lote todo mês - ficam no total
  // como nota de rodapé, não como linha para vigiar.
  const listaTudoEsperando = [...(dados.previstos || []), ...(dados.sobrando || [])];
  const listaEsperando = listaTudoEsperando.filter((x) => !x.parcela);
  const listaParcelasEsperando = listaTudoEsperando.filter((x) => x.parcela);
  const somaLista = (lista) => lista.reduce((s, x) => s + Number(x.valor || 0), 0);

  // Diferença em dias de calendário, não em horas: 01/12 lido às 18h de 07/12 são
  // 6 dias, e não 7 por causa do arredondamento.
  const diasDesde = (chave) => {
    if (!chave) return null;
    const s = String(chave);
    const hoje = new Date();
    const alvo = Date.UTC(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8)));
    const agora = Date.UTC(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
    return Math.round((agora - alvo) / 86400000);
  };
  const rotuloIdade = (chave) => {
    const d = diasDesde(chave);
    if (d == null) return '';
    if (d === 0) return 'hoje';
    if (d === 1) return 'ontem';
    if (d === -1) return 'amanhã';
    if (d > 1) return `há ${d} dias`;
    return `em ${Math.abs(d)} dias`;
  };

  // Ordem: primeiro o que já era para estar na fatura (hoje, ontem, há 2 dias...),
  // depois o que ainda vai aparecer (amanhã, em 3 dias...). Assim a leitura de cima
  // para baixo é "quanto tempo esperando", e não uma mistura de passado e futuro.
  const posicaoNaOrdem = (x) => {
    const d = diasDesde(chaveData(x.venc));
    if (d == null) return 9999;
    return d >= 0 ? d : 1000 + Math.abs(d);
  };
  const linhasEsperando = (() => {
    const grupos = new Map();
    for (const x of listaEsperando
      .slice()
      .sort((a, b) => posicaoNaOrdem(a) - posicaoNaOrdem(b) || chaveData(b.venc) - chaveData(a.venc))) {
      const dia = String(x.venc || '').slice(0, 5) || 'sem data';
      if (!grupos.has(dia)) grupos.set(dia, []);
      grupos.get(dia).push(x);
    }
    return [...grupos.entries()]
      .map(
        ([dia, itens]) =>
          `<div class="conciliacao-grupo-cab"><span>${dia}</span><span class="conciliacao-idade">${rotuloIdade(
            chaveData(itens[0].venc)
          )}</span><span class="conciliacao-contador">${itens.length}</span><span class="conciliacao-total">${brl(
            somaLista(itens)
          )}</span></div>` +
          itens
            .map((x) =>
              linha({
                descricao: x.descricao,
                // todas as linhas aqui são compra única: a pílula "sem parcela" seria
                // repetida em cada uma, então só o dono aparece
                selos: [pill(x.dono || 'eu', 'verde')],
                valor: brl(x.valor),
                valorCor: 'var(--text-secondary)',
              })
            )
            .join('')
      )
      .join('');
  })();

  const loteChegou = Boolean(dados.fatura && dados.fatura.loteParcelasChegou);
  const explicacaoFaltaAparecer =
    'Compras que você incluiu e o banco ainda não mostrou. Compra no cartão leva de 1 a 3 dias para aparecer na fatura.';

  // As parcelas continuam no total do servidor, mas fora da lista: é compromisso que
  // ele já conhece e que cai em lote todo mês. A nota diz quantas são e quanto somam.
  const notaParcelas = listaParcelasEsperando.length
    ? `<p class="conciliacao-nota">${listaParcelasEsperando.length} ${
        listaParcelasEsperando.length === 1 ? 'parcela' : 'parcelas'
      } do mês (${brl(somaLista(listaParcelasEsperando))}) não aparecem nesta lista</p>`
    : '';

  const colFaltaAparecer = coluna({
    titulo: '🟨 Falta aparecer na fatura',
    itens: listaEsperando,
    cor: 'var(--orange)',
    vazio: 'Nenhuma compra sua esperando aparecer ✓',
    explicacao: explicacaoFaltaAparecer,
    corpo: [
      listaEsperando.length
        ? `<details class="conciliacao-bloco"><summary class="conciliacao-ver">ver os ${listaEsperando.length}, por dia</summary>${linhasEsperando}</details>`
        : '',
      notaParcelas,
    ].join(''),
  });

  // ---------- Coluna 4: rateios --------------------------------------------
  const tituloRateio =
    (dados.rateios || []).length && dados.rateios[0].motivo === 'rateio_estorno'
      ? '🔗 Estorno rateado'
      : (dados.rateios || []).length && dados.rateios[0].motivo === 'rateio_valor'
        ? '🔗 Rateio (por valor)'
        : '🔗 Rateio';

  const colRateios = coluna({
    titulo: tituloRateio,
    itens: dados.rateios,
    cor: 'var(--text-secondary)',
    vazio: 'Nenhuma cobrança dividida',
    corpo: (dados.rateios || [])
      .map((x) => {
        const partes = x.partes
          .map(
            (p) =>
              `<span class="conciliacao-parte">${pill(p.dono || 'eu', 'verde')}<span class="conciliacao-parte-valor">${brl(
                p.valor
              )}</span></span>`
          )
          .join('');
        return linha({
          descricao: x.descricao,
          selos: [pill(x.data, 'cinza')],
          valor: brl(x.valor),
          sub: `<div class="conciliacao-partes">${partes}</div>`,
        });
      })
      .join(''),
  });

  // ---------- Coluna 5: estornos / créditos --------------------------------
  const semPar = [...(dados.estornos || []), ...(dados.creditos || [])];
  const colEstornos = coluna({
    titulo: '💸 Estornos / créditos',
    itens: semPar,
    cor: 'var(--text-secondary)',
    vazio: 'Nenhum crédito solto',
    corpo: semPar
      .map((x) =>
        linha({
          descricao: x.descricao,
          selos: [
            pill(x.data || x.venc, 'cinza'),
            pill(x.dono || (x.origem === 'banco' ? 'sem dono' : 'eu'), 'verde'),
          ],
          valor: brl(x.valor),
          valorCor: 'var(--text-secondary)',
        })
      )
      .join(''),
  });

  const html = `${tiles}${rodape}<div class="conciliacao-grid">${colForaDoApp}${colFaltaAparecer}${colRateios}${colEstornos}</div>`;

  corpo.innerHTML = html;
  window.__conciliacaoCasados = casadosComId.map((c) => c.app.id);
  window.__conciliacaoCarregada = true;

  // Preenche o campo "APP:" com o total do banco (o valor que ele somava na mão)
  const inputApp = document.querySelector('.app-compare-input');
  if (inputApp && t.banco.total > 0) {
    inputApp.value = brl(t.banco.total);
    inputApp.title = 'Preenchido pela fatura do banco (Pluggy)';
    inputApp.dataset.origem = 'pluggy';
  }
}

// Abre o modal do menu lateral. Sempre recarrega: a Pluggy fica em cache de 15 min,
// mas os lançamentos do app são lidos do banco a cada GET - ou seja, o que você
// acabou de cadastrar aparece sem F5.
export function abrirModalConciliacao() {
  const modal = document.getElementById('modalConciliacao');
  if (!modal) return;
  if (document.querySelector('.modal-overlay.active')) return;

  const registerModalOpen =
    typeof window.registerModalOpen === 'function'
      ? window.registerModalOpen
      : () => {
          // Mesmo efeito de registerModalOpen do ui.js (ele não é exposto no window)
          if (document.activeElement) document.activeElement.blur();
          document.body.classList.add('no-scroll');
          history.pushState({ modal: true }, '', '');
        };
  registerModalOpen();
  modal.classList.add('active');
  carregarConciliacao();
}

export async function carregarConciliacao() {
  const corpo = document.getElementById('conciliacaoCorpo');
  if (!corpo) return;
  if (!window.__conciliacaoCarregada) {
    corpo.innerHTML = `<p style="color: var(--text-secondary);">Carregando conciliação…</p>`;
  }
  try {
    // Sem month/year: o servidor deriva a competência da fatura aberta. O mês do
    // dashboard não corresponde ao ciclo do cartão (era a causa dos 74 itens em
    // "falta lançar" na virada do mês).
    const res = await fetch('/api/conciliacao/cartao');
    const dados = await res.json();
    render(dados);
  } catch (err) {
    corpo.innerHTML = `<p style="color: var(--red);">Falha ao carregar a conciliação: ${escapeHTML(err.message)}</p>`;
  }
}

export async function sincronizarBanco() {
  const corpo = document.getElementById('conciliacaoCorpo');
  if (corpo) corpo.innerHTML = '<p style="color: var(--text-secondary);">Sincronizando com o banco…</p>';
  try {
    const res = await fetch('/api/conciliacao/sincronizar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf() },
      body: '{}',
    });
    const dados = await res.json();
    if (!res.ok || dados.success === false) throw new Error(dados.error || 'falha na sincronização');
    await carregarConciliacao();
  } catch (err) {
    if (corpo) corpo.innerHTML = `<p style="color: var(--red);">${escapeHTML(err.message)}</p>`;
  }
}

export async function confirmarCasados() {
  const ids = window.__conciliacaoCasados || [];
  if (!ids.length) return;
  try {
    const res = await fetch('/api/lancamentos/conferido-extrato-lote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf() },
      body: JSON.stringify({ ids, conferido: true }),
    });
    if (!res.ok) throw new Error('não foi possível confirmar');
    await carregarConciliacao();
  } catch (err) {
    console.error('[conciliacao] confirmar:', err);
  }
}

window.sincronizarBanco = sincronizarBanco;
window.confirmarCasados = confirmarCasados;
window.abrirModalConciliacao = abrirModalConciliacao;

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', carregarConciliacao);
} else {
  carregarConciliacao();
}
