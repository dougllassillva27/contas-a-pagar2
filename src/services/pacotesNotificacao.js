// ==============================================================================
// pacotesNotificacao - registro de bancos lidos pela captura
// ==============================================================================
// Cada banco declara:
//   - os pacotes Android cuja notificação pode ser lida;
//   - o login do usuário do app que RECEBE as compras (vínculo banco -> usuário,
//     decidido no servidor; o aparelho não escolhe usuário);
//   - se o texto da notificação traz data/hora (quando não traz, a data é a hora
//     do servidor no recebimento);
//   - o filtro (ehCompra) e o parser (parse) daquele banco.
//
// Adicionar banco novo = editar este registro + deploy do servidor. O APK lê a
// lista pelo catálogo (GET /api/v1/integracao/notificacao/catalogo).
// ==============================================================================

const db = require('../config/db');
const notificacao = require('./notificacaoService');

const PACOTES = [
  {
    id: 'santander',
    nome: 'Santander',
    pacotes: ['com.santander.app', 'br.com.santander.way'],
    usuarioLogin: 'dodo',
    temDataNoTexto: true,
    ehCompra: notificacao.ehNotificacaoDeCompra,
    parse: notificacao.parseNotificacao,
  },
  {
    id: 'nubank',
    nome: 'Nubank',
    pacotes: ['com.nu.production'],
    usuarioLogin: 'vitoria',
    temDataNoTexto: false,
    ehCompra: notificacao.ehNotificacaoNubank,
    parse: notificacao.parseNotificacaoNubank,
  },
];

const CACHE_MS = 60 * 1000;
const cacheUsuarios = new Map();

function pacotesPermitidos() {
  return PACOTES.flatMap((p) => p.pacotes);
}

function pacoteDaFonte(fonte) {
  const nome = String(fonte || '').trim();
  if (!nome) return null;
  return PACOTES.find((p) => p.pacotes.includes(nome)) || null;
}

function pacotePorId(id) {
  const alvo = String(id || '').trim();
  if (!alvo) return null;
  return PACOTES.find((p) => p.id === alvo) || null;
}

/** Lista pública (catálogo): sem parser nem login do usuário. */
function listarPacotes() {
  return PACOTES.map((p) => ({ id: p.id, nome: p.nome, pacotes: [...p.pacotes] }));
}

async function buscarUsuario(login) {
  const guardado = cacheUsuarios.get(login);
  if (guardado && Date.now() - guardado.em < CACHE_MS) return guardado.usuario;
  const resultado = await db.query('SELECT id, nome FROM usuarios WHERE login = $1 LIMIT 1', [login]);
  const linha = resultado?.rows?.[0];
  const usuario = linha ? { id: Number(linha.id), nome: linha.nome } : null;
  if (usuario) cacheUsuarios.set(login, { usuario, em: Date.now() });
  return usuario;
}

/** Dono do banco (vínculo banco -> usuário). null = configuração quebrada. */
async function usuarioDoPacote(pacote) {
  if (!pacote || !pacote.usuarioLogin) return null;
  return buscarUsuario(pacote.usuarioLogin);
}

async function usuarioPorId(id) {
  const resultado = await db.query('SELECT id, nome FROM usuarios WHERE id = $1 LIMIT 1', [id]);
  const linha = resultado?.rows?.[0];
  return linha ? { id: Number(linha.id), nome: linha.nome } : null;
}

/** Só para teste: evita cache entre casos. */
function limparCacheUsuarios() {
  cacheUsuarios.clear();
}

module.exports = {
  PACOTES,
  pacotesPermitidos,
  pacoteDaFonte,
  pacotePorId,
  listarPacotes,
  usuarioDoPacote,
  usuarioPorId,
  limparCacheUsuarios,
};
