// ==============================================================================
// 🧪 TESTES DE INTEGRAÇÃO — Rotas Públicas (Login/Terceiros)
// ==============================================================================

const request = require('supertest');
const express = require('express');
const session = require('express-session');

const repo = {
  obterUsuarioPorLogin: jest.fn(),
  criarUsuario: jest.fn(),
  revogarToken: jest.fn(),
  getLancamentosCartaoPorPessoa: jest.fn().mockResolvedValue([]),
  getLancamentosPorTipo: jest.fn().mockResolvedValue([]),
  getLancamentosTerceiro: jest.fn().mockResolvedValue([]),
  isMesFechado: jest.fn().mockResolvedValue(false),
};

jest.mock('bcrypt', () => ({
  compare: jest.fn(),
  hash: jest.fn().mockResolvedValue('hashed_password'),
}));
const bcrypt = require('bcrypt');

jest.mock('../../src/middlewares/rateLimiter', () => ({
  loginLimiter: (req, res, next) => next(),
  signupLimiter: (req, res, next) => next(),
  portalTerceiroLimiter: (req, res, next) => next(),
  apiLimiter: (req, res, next) => next(),
}));

jest.mock('../../src/config/db', () => ({
  query: jest.fn(),
}));
const db = require('../../src/config/db');

const publicRoutes = require('../../src/routes/publicRoutes');

function setupApp() {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(
    session({
      secret: 'test-secret',
      resave: false,
      saveUninitialized: true,
    })
  );

  // Mock do EJS render E envia HTML para o supertest processar
  app.response.render = jest.fn(function (view, data) {
    this.send(`Rendered ${view}`);
  });

  app.use('/', publicRoutes(repo));
  return app;
}

describe('Rotas Públicas (publicRoutes)', () => {
  let app;

  beforeEach(() => {
    jest.clearAllMocks();
    app = setupApp();
  });

  test('GET /login - deve renderizar view de login', async () => {
    const res = await request(app).get('/login');
    expect(res.status).toBe(200);
    expect(app.response.render).toHaveBeenCalledWith('login', expect.any(Object));
  });

  test('GET /api/csrf - devolve o token da sessão corrente', async () => {
    const agente = request.agent(app);
    // Primeira chamada cria a sessão; o token vem no corpo e o cookie fica no agente
    const primeira = await agente.get('/api/csrf');
    expect(primeira.status).toBe(200);
    expect(typeof primeira.body.token).toBe('string');

    const segunda = await agente.get('/api/csrf');
    expect(segunda.body.token).toBe(primeira.body.token);
    expect(segunda.headers['cache-control']).toBe('no-store');
  });

  test('GET /api/csrf - sem sessão devolve 440', async () => {
    const appSemSessao = express();
    appSemSessao.use('/', publicRoutes(repo));
    const res = await request(appSemSessao).get('/api/csrf');
    expect(res.status).toBe(440);
    expect(res.body.error).toBe('sessao_ausente');
  });

  test('GET /signup - cadastro removido (404)', async () => {
    const res = await request(app).get('/signup');
    expect(res.status).toBe(404);
  });

  test('POST /signup - cadastro removido (404), ninguém é criado', async () => {
    const res = await request(app)
      .post('/signup')
      .send({ nome: 'Intruso', login: 'intruso', password: 'senha-do-douglas-2026', convite: 'qualquer' });

    expect(res.status).toBe(404);
    expect(repo.criarUsuario).not.toHaveBeenCalled();
  });

  test('GET /logout - deve recusar (405) para não permitir logout por CSRF', async () => {
    const res = await request(app).get('/logout');
    expect(res.status).toBe(405);
  });

  test('POST /logout - deve encerrar sessão e redirecionar para login', async () => {
    const res = await request(app).post('/logout');
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/login');
  });

  test('GET /contas/:tokenPublico - deve renderizar portal de terceiros com UUID', async () => {
    // Simula que o UUID existe no banco e pertence ao usuário 1 (Teste)
    db.query.mockResolvedValueOnce({ rows: [{ usuario_id: 1, nome: 'Teste' }] });
    const validUUID = '123e4567-e89b-12d3-a456-426614174000';
    const res = await request(app).get(`/contas/${validUUID}`);
    expect(res.status).toBe(200);
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('SELECT usuario_id, nome FROM terceiros'), [
      validUUID,
    ]);
  });
});
