// ==============================================================================
// entrada.js - modal "Pendentes" (compras capturadas do celular)
// ==============================================================================
// A compra chega pelo app Android (ou pela Pluggy) e para aqui: nada vira
// lançamento sem o dono. O dono pode ser escolhido na pílula (que só preenche o
// campo) ou digitado, porque terceiro novo aparece no meio do mês; quem lança é
// sempre o botão "Lançar".
//
// Sem modal de "Sucesso" e sem reload: a linha sai, o contador cai, o foco vai
// para a próxima. O aviso genérico de sucesso do ui.js recarrega a página, o que
// jogaria a lista para o topo a cada confirmação.
// ==============================================================================

import { escapeHTML, softRefreshCache } from './shared.js?v=198e2b84';

// Modo da tela: fila de pendentes (padrão), ignoradas ou já lançadas como recorrência.
let modo = 'pendentes';

// Sessão da fila: resumo guardado do último carregar() e flag de "lançou nesta sessão".
// O flag liga no início do POST confirmar e só é consumido no fechamento do modal, para o
// painel atrás ser atualizado uma única vez, com o HTML completo, ao sair da Pendentes.
let ultimoResumo = null;
let lancouNestaSessao = false;
let avisoVinculoAtual = null;
let confirmacoesEmVoo = 0;

const brl = (n) =>
  'R$ ' + Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function csrf() {
  const meta = document.querySelector('meta[name="csrf-token"]');
  return meta ? meta.content : '';
}

function abrirModal() {
  if (typeof window.registerModalOpen === 'function') {
    window.registerModalOpen();
    return;
  }
  // Fallback: mesmo efeito do registerModalOpen (foco, scroll travado, voltar fecha)
  if (document.activeElement) document.activeElement.blur();
  document.body.classList.add('no-scroll');
  history.pushState({ modal: true }, '');
}

function dataHora(valor) {
  if (!valor) return '';
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return '';
  const hoje = new Date();
  const mesmoDia =
    d.getDate() === hoje.getDate() && d.getMonth() === hoje.getMonth() && d.getFullYear() === hoje.getFullYear();
  const hora = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (mesmoDia) return `hoje ${hora}`;
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${hora}`;
}

function maiuscula(texto) {
  return texto ? texto.charAt(0).toUpperCase() + texto.slice(1) : texto;
}

function saude(resumo) {
  const alvo = document.getElementById('entradaSaude');
  if (!alvo) return;
  if (!resumo || !resumo.ultimaCapturaEm) {
    alvo.className = 'entrada-saude entrada-saude-alerta';
    alvo.textContent = 'nenhuma compra capturada ainda. Se a captura deveria estar ligada, confira o app no celular.';
    return;
  }
  const horas = (Date.now() - new Date(resumo.ultimaCapturaEm).getTime()) / 3600000;
  const quando = dataHora(resumo.ultimaCapturaEm);
  const total = (resumo.pendentes || 0) + (resumo.semValor || 0);
  if (horas > 48) {
    alvo.className = 'entrada-saude entrada-saude-alerta';
    alvo.textContent = `${total} para classificar · última captura em ${quando} (captura parada, confira o celular)`;
  } else {
    alvo.className = 'entrada-saude';
    alvo.textContent = `${total} para classificar · última captura ${quando}`;
  }
}

function pilulasDonos(donos) {
  // "Eu" sempre presente: a maior parte das compras do mês é de terceiros, mas a
  // própria também precisa de um toque só. O servidor normaliza "Eu" para NULL.
  // A pílula só PREENCHE o campo: quem lança é o botão.
  const lista = ['Eu', ...(donos || [])].slice(0, 5);
  return lista
    .map(
      (nome) =>
        `<button type="button" class="entrada-pilula" data-dono="${escapeHTML(nome)}">${escapeHTML(nome)}</button>`
    )
    .join('');
}

function opcoesParcelas() {
  const opcoes = ['<option value="1">Única</option>'];
  for (const n of [2, 3, 4, 5, 6, 10, 12]) {
    opcoes.push(`<option value="${n}">${n}x</option>`);
  }
  return opcoes.join('');
}

// Mesma repartição de centavos do servidor (comprasCapturadasService.dividirValor):
// a sobra vai para as primeiras parcelas. Aqui serve só para mostrar, antes de
// lançar, quanto cada parcela vai valer.
function dividirValor(valor, partes) {
  const total = Math.round(Number(valor) * 100);
  const n = Math.max(1, Math.floor(partes));
  const base = Math.floor(total / n);
  const sobra = total - base * n;
  return Array.from({ length: n }, (_, i) => (base + (i < sobra ? 1 : 0)) / 100);
}

// "4x de R$ 42,08" quando fecha exato. Quando sobra centavo, mostra o valor da 1ª,
// que é o que o lançamento do mês guarda (a cópia mensal replica esse valor).
function textoParcelas(valor, parcelas) {
  const total = Number(valor);
  if (!(parcelas > 1) || !(total > 0)) return '';
  const partes = dividirValor(total, parcelas);
  const primeira = partes[0];
  const demais = partes[partes.length - 1];
  if (primeira === demais) return `${parcelas}x de ${brl(primeira)}`;
  return `${parcelas}x · 1ª de ${brl(primeira)}`;
}

function atualizarPreviewParcelas(div) {
  if (!div) return;
  const alvo = div.querySelector('.entrada-parcela');
  if (!alvo) return;
  const seletor = div.querySelector('.entrada-parcelas');
  const parcelas = seletor ? parseInt(seletor.value, 10) : 1;
  const campo = div.querySelector('.entrada-valor-input');
  const valor = campo ? lerValorDigitado(campo.value) : Number(div.dataset.valor);
  const texto = textoParcelas(valor, parcelas);
  alvo.textContent = texto;
  alvo.hidden = !texto;
}

function linha(item, donos) {
  const valor = item.valor == null ? null : Number(item.valor);
  const titulo = item.estabelecimento || item.titulo || 'Compra no cartão';
  const final = item.cartao_final ? ` · final ${escapeHTML(item.cartao_final)}` : '';
  const semValor = valor == null;

  return `<div class="entrada-linha" data-id="${item.id}" data-valor="${valor == null ? '' : valor}">
      <div class="entrada-esq">
        <span class="entrada-desc">${escapeHTML(titulo)}</span>
        <span class="entrada-sub">${escapeHTML(maiuscula(dataHora(item.ocorrida_em || item.criado_em)))}${final}${
    item.erro_parse ? ' · não consegui ler o valor' : ''
  }</span>
      </div>
      <div class="entrada-dir">
        <div class="entrada-valor-bloco">
          ${
            semValor
              ? `<input class="entrada-valor-input" type="text" inputmode="decimal" placeholder="Valor" aria-label="Valor da compra">`
              : `<span class="entrada-valor">${brl(valor)}</span>`
          }
          <span class="entrada-parcela" hidden></span>
        </div>
        <div class="entrada-acoes">
          ${pilulasDonos(donos)}
          <input class="entrada-dono-livre" type="text" placeholder="Terceiro" aria-label="Quem fez a compra" autocomplete="off">
          <select class="entrada-parcelas" aria-label="Parcelas">${opcoesParcelas()}</select>
          <input class="entrada-compl" type="text" placeholder="(Descrição)" aria-label="Descrição entre parênteses">
          <button type="button" class="entrada-lancar">Lançar</button>
          <button type="button" class="entrada-ignorar" title="Não é despesa (estorno, teste)">&times;</button>
        </div>
      </div>
    </div>`;
}

function vazio() {
  return `<div class="entrada-vazio">Nada para classificar. Nenhuma compra esperando.</div>`;
}

function linhaRecorrente(item) {
  const valor = item.valor == null ? null : Number(item.valor);
  const titulo = item.estabelecimento || item.titulo || 'Compra no cartão';
  const final = item.cartao_final ? ` · final ${escapeHTML(item.cartao_final)}` : '';
  const lancDesc = item.lancamento_descricao ? String(item.lancamento_descricao) : '';
  const lancValor = item.lancamento_valor == null ? null : Number(item.lancamento_valor);
  const lancamento =
    lancDesc || lancValor != null
      ? `Já lançada como: ${lancDesc || 'lançamento recorrente'}${lancValor != null ? ` · ${brl(lancValor)}` : ''}`
      : 'Já lançada como recorrência do mês';
  return `<div class="entrada-linha entrada-linha-recorrente" data-id="${item.id}">
      <div class="entrada-esq">
        <span class="entrada-desc">${escapeHTML(titulo)}</span>
        <span class="entrada-sub">${escapeHTML(maiuscula(dataHora(item.ocorrida_em || item.criado_em)))}${final}</span>
        <span class="entrada-sub entrada-recorrente-em">${escapeHTML(lancamento)}</span>
      </div>
      <div class="entrada-dir">
        <span class="entrada-valor">${valor == null ? '-' : brl(valor)}</span>
        <div class="entrada-acoes">
          <button type="button" class="entrada-devolver">Devolver para pendentes</button>
        </div>
      </div>
    </div>`;
}

function vazioRecorrentes() {
  return `<div class="entrada-vazio">Nenhuma compra já lançada como recorrência.</div>`;
}

function linhaIgnorada(item) {
  const valor = item.valor == null ? null : Number(item.valor);
  const titulo = item.estabelecimento || item.titulo || 'Compra no cartão';
  const final = item.cartao_final ? ` · final ${escapeHTML(item.cartao_final)}` : '';
  return `<div class="entrada-linha entrada-linha-ignorada" data-id="${item.id}">
      <div class="entrada-esq">
        <span class="entrada-desc">${escapeHTML(titulo)}</span>
        <span class="entrada-sub">${escapeHTML(maiuscula(dataHora(item.ocorrida_em || item.criado_em)))}${final}</span>
      </div>
      <div class="entrada-dir">
        <span class="entrada-valor">${valor == null ? '-' : brl(valor)}</span>
        <div class="entrada-acoes">
          <button type="button" class="entrada-recuperar">Recuperar</button>
        </div>
      </div>
    </div>`;
}

function vazioIgnoradas() {
  return `<div class="entrada-vazio">Nenhuma compra ignorada. O que você ignorar nesta tela aparece aqui para recuperar.</div>`;
}

function atualizarBotoes(resumo) {
  const botaoIgnoradas = document.getElementById('entradaVerIgnoradas');
  const botaoRecorrentes = document.getElementById('entradaVerRecorrentes');
  const ignoradas = Number(resumo?.porStatus?.ignorada || 0);
  const recorrentes = Number(resumo?.porStatus?.recorrente || 0);

  if (botaoIgnoradas) {
    if (modo === 'ignoradas') {
      botaoIgnoradas.style.display = 'inline-block';
      botaoIgnoradas.textContent = '← voltar para pendentes';
    } else {
      botaoIgnoradas.style.display = ignoradas > 0 ? 'inline-block' : 'none';
      botaoIgnoradas.textContent = `Ignoradas (${ignoradas})`;
    }
  }
  if (botaoRecorrentes) {
    if (modo === 'recorrentes') {
      botaoRecorrentes.style.display = 'inline-block';
      botaoRecorrentes.textContent = '← voltar para pendentes';
    } else {
      botaoRecorrentes.style.display = recorrentes > 0 ? 'inline-block' : 'none';
      botaoRecorrentes.textContent = `Já lançadas (${recorrentes})`;
    }
  }
}

function render(dados) {
  const corpo = document.getElementById('entradaCorpo');
  if (!corpo) return;
  if (dados && dados.resumo) ultimoResumo = dados.resumo;
  limparAvisoVinculo();
  const itens = dados.itens || [];
  corpo.innerHTML = itens.length
    ? itens
        .map((i) => {
          if (modo === 'ignoradas') return linhaIgnorada(i);
          if (modo === 'recorrentes') return linhaRecorrente(i);
          return linha(i, dados.donos);
        })
        .join('')
    : modo === 'ignoradas'
      ? vazioIgnoradas()
      : modo === 'recorrentes'
        ? vazioRecorrentes()
        : vazio();

  const titulo = document.getElementById('entradaTitulo');
  if (titulo) titulo.textContent = modo === 'ignoradas' ? 'Ignoradas' : 'Pendentes';

  if (modo === 'ignoradas') {
    const alvo = document.getElementById('entradaSaude');
    if (alvo) {
      alvo.className = 'entrada-saude';
      alvo.textContent = `${itens.length} ignorada(s) · "Recuperar" devolve para a fila`;
    }
  } else if (modo === 'recorrentes') {
    const alvo = document.getElementById('entradaSaude');
    if (alvo) {
      alvo.className = 'entrada-saude';
      alvo.textContent = `${itens.length} já lançadas · estão no mês como lançamento recorrente`;
    }
  } else {
    saude(dados.resumo);
  }

  atualizarBadge((dados.resumo?.pendentes || 0) + (dados.resumo?.semValor || 0));
  atualizarBotoes(dados.resumo);
}

function atualizarBadge(total) {
  const badge = document.getElementById('badgeEntrada');
  if (!badge) return;
  badge.textContent = total > 0 ? String(total) : '';
  badge.style.display = total > 0 ? 'inline-block' : 'none';
}

async function carregar() {
  const corpo = document.getElementById('entradaCorpo');
  if (corpo) corpo.innerHTML = '<div class="entrada-vazio">carregando…</div>';
  try {
    const url =
      modo === 'ignoradas'
        ? '/api/compras-capturadas?status=ignorada'
        : modo === 'recorrentes'
          ? '/api/compras-capturadas?status=recorrente'
          : '/api/compras-capturadas';
    const resposta = await fetch(url, { headers: { accept: 'application/json' } });
    const dados = await resposta.json();
    if (!resposta.ok || !dados.success) throw new Error(dados.mensagem || 'Falha ao carregar');
    if (modo === 'recorrentes' && Number(dados.resumo?.porStatus?.recorrente || 0) === 0) {
      modo = 'pendentes';
      return carregar();
    }
    render(dados);
    return dados;
  } catch (err) {
    if (corpo) corpo.innerHTML = `<div class="entrada-vazio">${escapeHTML(err.message)}</div>`;
    return null;
  }
}

// Página aberta desde ontem (ou deploy no meio) pode ter um token de uma sessão
// que já não existe. Em vez de exigir recarregar, busca o token da sessão atual
// e tenta de novo uma vez.
async function renovarCsrf() {
  try {
    const resposta = await fetch('/api/csrf', { headers: { accept: 'application/json' } });
    if (!resposta.ok) return '';
    const dados = await resposta.json();
    const meta = document.querySelector('meta[name="csrf-token"]');
    if (meta && dados.token) meta.content = dados.token;
    return dados.token || '';
  } catch (erro) {
    return '';
  }
}

async function postar(id, acao, corpo, tentativa = 1) {
  const resposta = await fetch(`/api/compras-capturadas/${id}/${acao}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      'x-csrf-token': csrf(),
    },
    body: JSON.stringify(corpo || {}),
  });
  const dados = await resposta.json().catch(() => ({}));

  if (resposta.status === 403 && tentativa === 1 && /csrf/i.test(dados.error || '')) {
    const token = await renovarCsrf();
    if (token) return postar(id, acao, corpo, 2);
  }

  if (!resposta.ok || !dados.success) throw new Error(dados.mensagem || dados.error || 'Falha ao confirmar');
  return dados;
}

function lerValorDigitado(texto) {
  const limpo = String(texto || '').replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}\b)/g, '').replace(',', '.');
  const numero = Number(limpo);
  return Number.isFinite(numero) ? numero : null;
}

async function confirmarLinha(div, corpo) {
  if (div.classList.contains('entrada-processando')) return;
  const id = div.dataset.id;

  // Quem lança é o botão: o dono vem do campo, que a pílula apenas preenche.
  // Sem nome não lança - "nada é lançado sem a sua resposta".
  const campoDono = div.querySelector('.entrada-dono-livre');
  const dono = campoDono ? campoDono.value.trim() : '';
  if (!dono) {
    campoDono?.classList.add('entrada-invalido');
    campoDono?.focus();
    const alvo = document.getElementById('entradaSaude');
    if (alvo) {
      alvo.className = 'entrada-saude entrada-saude-alerta';
      alvo.textContent = 'diga de quem é a compra: toque no nome ou digite no campo terceiro.';
    }
    return;
  }
  corpo.terceiro = dono;

  const semValor = div.querySelector('.entrada-valor-input');
  if (semValor) {
    const valor = lerValorDigitado(semValor.value);
    if (!valor || valor <= 0) {
      semValor.focus();
      semValor.classList.add('entrada-invalido');
      return;
    }
    corpo.valor = valor;
  }
  const compl = div.querySelector('.entrada-compl');
  if (compl && compl.value.trim()) corpo.complemento = compl.value.trim();

  const seletor = div.querySelector('.entrada-parcelas');
  const parcelas = seletor ? parseInt(seletor.value, 10) : 1;
  if (Number.isInteger(parcelas) && parcelas > 1) corpo.parcelas = parcelas;

  div.classList.add('entrada-processando');
  lancouNestaSessao = true;
  confirmacoesEmVoo += 1;
  let sucesso = false;
  try {
    const resultado = await postar(id, 'confirmar', corpo);
    sucesso = true;
    div.remove();
    if (resultado.vinculado) {
      const aviso = document.createElement('div');
      aviso.className = 'entrada-vazio';
      aviso.textContent = 'Esse lançamento já existia. Vinculei em vez de duplicar.';
      document.getElementById('entradaCorpo')?.prepend(aviso);
      avisoVinculoAtual = aviso;
    }
    renumerar();
    if (!modalEntradaAberta()) dispararRefreshDoPainel();
  } catch (err) {
    div.classList.remove('entrada-processando');
    div.querySelector('.entrada-compl')?.classList.add('entrada-invalido');
    const alvo = document.getElementById('entradaSaude');
    if (alvo) {
      alvo.className = 'entrada-saude entrada-saude-alerta';
      alvo.textContent = err.message;
    }
  } finally {
    confirmacoesEmVoo = Math.max(0, confirmacoesEmVoo - 1);
    if (sucesso && !modalEntradaAberta()) dispararRefreshDoPainel();
  }
}

async function ignorarLinha(div) {
  if (div.classList.contains('entrada-processando')) return;
  div.classList.add('entrada-processando');
  try {
    await postar(div.dataset.id, 'ignorar', {});
    div.remove();
    renumerar({ ignorou: true });
  } catch (err) {
    div.classList.remove('entrada-processando');
    const alvo = document.getElementById('entradaSaude');
    if (alvo) {
      alvo.className = 'entrada-saude entrada-saude-alerta';
      alvo.textContent = err.message;
    }
  }
}

async function recuperarLinha(div) {
  div.classList.add('entrada-processando');
  try {
    await postar(div.dataset.id, 'restaurar', {});
    await carregar();
  } catch (err) {
    div.classList.remove('entrada-processando');
    const alvo = document.getElementById('entradaSaude');
    if (alvo) {
      alvo.className = 'entrada-saude entrada-saude-alerta';
      alvo.textContent = err.message;
    }
  }
}

// O "×" é vizinho do "Lançar": sem confirmação, um toque errado tira a compra da
// fila. Usa o mesmo modal de confirmação do resto do app.
function pedirIgnorar(div) {
  const executar = () => {
    // A flag de supressão foi ligada antes de abrir a confirmação: fecharConfirmacaoAcao
    // roteia para o fechamento com supressão e consome a flag (não fica presa para a próxima).
    if (typeof window.fecharConfirmacaoAcao === 'function') window.fecharConfirmacaoAcao();
    ignorarLinha(div);
  };
  const abrir = window.abrirConfirmacaoAcao;
  if (typeof abrir !== 'function') {
    executar();
    return;
  }
  const nome = div.querySelector('.entrada-desc')?.textContent?.trim() || 'Esta compra';
  const valor = div.querySelector('.entrada-valor')?.textContent?.trim() || '';
  if (typeof window.marcarConfirmacaoAcaoComSupressao === 'function') {
    window.marcarConfirmacaoAcaoComSupressao(true);
  }
  abrir({
    titulo: 'Ignorar compra',
    texto: `${nome}${valor ? ` · ${valor}` : ''} sai da fila e não vira lançamento.`,
    icone: 'warning',
    cor: 'var(--red)',
    rotulo: 'Sim, ignorar',
    aoConfirmar: executar,
  });
}

// Corrige contador e saúde sem recarregar a lista inteira.
function renumerar(opcoes = {}) {
  const restantes = document.querySelectorAll('#entradaCorpo .entrada-linha').length;
  atualizarBadge(restantes);
  if (ultimoResumo) {
    const ajustado = {
      ...ultimoResumo,
      pendentes: modo === 'pendentes' ? restantes : ultimoResumo.pendentes,
      porStatus: {
        ...(ultimoResumo.porStatus || {}),
        ignorada: Number(ultimoResumo.porStatus?.ignorada || 0) + (opcoes.ignorou ? 1 : 0),
      },
    };
    if (modo === 'pendentes') saude(ajustado);
    atualizarBotoes(ajustado);
    ultimoResumo = ajustado;
    return;
  }
  const alvo = document.getElementById('entradaSaude');
  if (alvo && restantes === 0) alvo.textContent = 'Nada para classificar';
  else if (alvo) alvo.textContent = `${restantes} para classificar`;
}

function limparAvisoVinculo() {
  if (avisoVinculoAtual) {
    avisoVinculoAtual.remove();
    avisoVinculoAtual = null;
  }
}

function modalEntradaAberta() {
  return !!document.getElementById('modalEntrada')?.classList.contains('active');
}

function mostrarAvisoPainelNaoAtualizou() {
  const mostrar = typeof window.mostrarAviso === 'function' ? window.mostrarAviso : null;
  if (mostrar) {
    mostrar('Painel não atualizou', 'O lançamento foi salvo, mas o painel não foi atualizado. Reabra a Pendentes ou recarregue a página.');
    return;
  }
  const corpo = document.getElementById('entradaCorpo');
  if (corpo) {
    const aviso = document.createElement('div');
    aviso.className = 'entrada-vazio';
    aviso.textContent = 'Painel não atualizou - reabra a Pendentes ou recarregue a página.';
    corpo.prepend(aviso);
    avisoVinculoAtual = aviso;
  }
}

async function dispararRefreshDoPainel() {
  if (!lancouNestaSessao) return;
  if (modalEntradaAberta()) return;
  if (confirmacoesEmVoo > 0) return;
  lancouNestaSessao = false;
  limparAvisoVinculo();
  if (typeof softRefreshCache !== 'undefined' && softRefreshCache) {
    try { softRefreshCache.clear(); } catch (e) {}
  }
  const refrescar = typeof window.softRefresh === 'function' ? window.softRefresh : null;
  if (!refrescar) {
    mostrarAvisoPainelNaoAtualizou();
    return;
  }
  try {
    const resultado = await refrescar(undefined, false, { forcarHtml: true });
    if (resultado && resultado.ok === false && !resultado.cancelado) {
      mostrarAvisoPainelNaoAtualizou();
    }
  } catch (err) {
    mostrarAvisoPainelNaoAtualizou();
  }
}

function ligarObserverFechamento() {
  const modal = document.getElementById('modalEntrada');
  if (!modal || modal.dataset.observerLigado) return;
  modal.dataset.observerLigado = '1';
  const observer = new MutationObserver((mutacoes) => {
    for (const mutacao of mutacoes) {
      if (mutacao.attributeName === 'class' && !modal.classList.contains('active')) {
        dispararRefreshDoPainel();
        break;
      }
    }
  });
  observer.observe(modal, { attributes: true, attributeFilter: ['class'] });
}

function ligarEventos() {
  const corpo = document.getElementById('entradaCorpo');
  if (!corpo || corpo.dataset.ligado) return;
  corpo.dataset.ligado = '1';

  const botoes = [
    ['entradaVerIgnoradas', 'ignoradas'],
    ['entradaVerRecorrentes', 'recorrentes'],
  ];
  for (const [idBotao, alvoModo] of botoes) {
    const botao = document.getElementById(idBotao);
    if (!botao || botao.dataset.ligado === '1') continue;
    botao.dataset.ligado = '1';
    botao.addEventListener('click', () => {
      modo = modo === alvoModo ? 'pendentes' : alvoModo;
      carregar();
    });
  }

  corpo.addEventListener('click', (evento) => {
    limparAvisoVinculo();
    const div = evento.target.closest('.entrada-linha');
    if (!div) return;

    if (evento.target.classList.contains('entrada-recuperar')) {
      recuperarLinha(div);
      return;
    }
    if (evento.target.classList.contains('entrada-devolver')) {
      recuperarLinha(div);
      return;
    }
    if (evento.target.classList.contains('entrada-pilula')) {
      const campo = div.querySelector('.entrada-dono-livre');
      if (campo) {
        campo.value = evento.target.dataset.dono;
        campo.classList.remove('entrada-invalido');
      }
      div
        .querySelectorAll('.entrada-pilula')
        .forEach((p) => p.classList.toggle('ativo', p === evento.target));
      return;
    }
    if (evento.target.classList.contains('entrada-lancar')) {
      confirmarLinha(div, {});
      return;
    }
    if (evento.target.classList.contains('entrada-ignorar')) {
      pedirIgnorar(div);
    }
  });

  // Digitar o nome desfaz a pílula marcada: o campo é a verdade.
  corpo.addEventListener('input', (evento) => {
    if (evento.target.classList.contains('entrada-valor-input')) {
      atualizarPreviewParcelas(evento.target.closest('.entrada-linha'));
      return;
    }
    if (!evento.target.classList.contains('entrada-dono-livre')) return;
    const div = evento.target.closest('.entrada-linha');
    evento.target.classList.remove('entrada-invalido');
    div?.querySelectorAll('.entrada-pilula').forEach((p) => p.classList.remove('ativo'));
  });

  // Trocar o seletor de parcelas atualiza o "4x de R$ 42,08" na hora: o valor
  // cheio da captura continua escrito, o selo diz o que vai ser lançado.
  corpo.addEventListener('change', (evento) => {
    if (!evento.target.classList.contains('entrada-parcelas')) return;
    atualizarPreviewParcelas(evento.target.closest('.entrada-linha'));
  });

  // Enter no campo de descrição lança a compra (uma mão no volante, outra no celular)
  corpo.addEventListener('keydown', (evento) => {
    if (evento.key !== 'Enter') return;
    const div = evento.target.closest('.entrada-linha');
    if (!div) return;
    evento.preventDefault();
    confirmarLinha(div, {});
  });
}

export async function abrirModalEntrada() {
  const modal = document.getElementById('modalEntrada');
  if (!modal) return;
  abrirModal();
  modal.classList.add('active');
  modo = 'pendentes';
  ligarEventos();
  ligarObserverFechamento();
  await carregar();
}

window.abrirModalEntrada = abrirModalEntrada;

// Atalho vindo da notificação do celular: /?entrada=1 abre a fila Pendentes
// direto. Sem sessão o servidor manda para /login e o parâmetro se perde.
function abrirPorParametro() {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('entrada') !== '1') return;
    if (!document.getElementById('modalEntrada')) return;
    history.replaceState(null, '', window.location.pathname);
    abrirModalEntrada().catch(() => {});
  } catch (erro) {}
}

// Badge do menu lateral já no carregamento da página: ele precisa saber que há
// compra esperando sem abrir o modal.
document.addEventListener('DOMContentLoaded', () => {
  abrirPorParametro();
  fetch('/api/compras-capturadas?limite=1', { headers: { accept: 'application/json' } })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (d?.resumo) atualizarBadge((d.resumo.pendentes || 0) + (d.resumo.semValor || 0));
    })
    .catch(() => {});
});
