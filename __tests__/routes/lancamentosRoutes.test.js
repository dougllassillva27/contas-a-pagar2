// ==============================================================================
// 🧪 TESTES — PUT /api/lancamentos/:id com lote no campo Terceiro
//
// Editar uma conta com "123, 321" no campo Terceiro passa a virar lote (politica do
// criar): a linha editada fica com o nome atual (quando esta na lista) ou o primeiro
// nome, e os demais nomes viram contas novas. O caminho sem virgula nao muda.
// ==============================================================================

jest.mock('../../src/config/db', () => ({ query: jest.fn(), getClient: jest.fn() }));

const request = require('supertest');
const express = require('express');

const { normalizarTerceiro } = require('../../src/repositories/LancamentoRepository');
const lancamentosRoutes = require('../../src/routes/lancamentos/lancamentosRoutes');

const USUARIO = { id: 1, nome: 'Dodo', login: 'dodo' };

const repo = {
  normalizarTerceiro,
  getLancamento: jest.fn(),
  isMesFechado: jest.fn(),
  updateLancamento: jest.fn(),
  updateLancamentoComTerceiros: jest.fn(),
  invalidateDashboardCache: jest.fn(),
  getConfiguracoes: jest.fn(),
  addLancamentosBulk: jest.fn(),
};

const app = express();
app.use(express.json());
app.use((req, res, next) => {
  req.session = { user: USUARIO };
  next();
});
app.use(lancamentosRoutes(repo));
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));

// Conta do teste que originou o bug (id 6706, Teste1, 500, CARTAO, terceiro 123).
// datavencimento como Date local (o driver pg devolve DATE assim).
const CONTA = {
  id: 6706,
  descricao: 'Teste1',
  valor: 500,
  datavencimento: new Date(2026, 11, 10), // 10/12/2026
  nometerceiro: '123',
};

const corpoEdicao = (nomeTerceiro, extra = {}) => ({
  descricao: 'Teste1',
  valor: '500,00',
  tipo_transacao: 'CONTA',
  sub_tipo: 'Única',
  nome_terceiro: nomeTerceiro,
  ...extra,
});

beforeEach(() => {
  jest.clearAllMocks();
  repo.getLancamento.mockResolvedValue(CONTA);
  repo.isMesFechado.mockResolvedValue(false);
  repo.updateLancamento.mockResolvedValue(undefined);
  repo.updateLancamentoComTerceiros.mockResolvedValue({ atualizados: 1, criados: 1, existentes: 0 });
  repo.getConfiguracoes.mockResolvedValue(null);
  repo.addLancamentosBulk.mockResolvedValue({ criados: 2 });
});

describe('PUT /api/lancamentos/:id — Terceiro com vírgula vira lote', () => {
  test('"123, 321" cria a conta do 321 e mantém o 123 na linha editada', async () => {
    const res = await request(app).put('/api/lancamentos/6706').send(corpoEdicao('123, 321'));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, criados: 1, existentes: 0, total: 2, valor: 500 });
    expect(repo.updateLancamentoComTerceiros).toHaveBeenCalledTimes(1);

    const [userId, id, dados, nomes] = repo.updateLancamentoComTerceiros.mock.calls[0];
    expect(userId).toBe(1);
    expect(String(id)).toBe('6706');
    expect(dados).toMatchObject({ descricao: 'Teste1', valor: 500, tipo: 'CARTAO' });
    expect(nomes).toEqual(['123', '321']);
    expect(repo.updateLancamento).not.toHaveBeenCalled();
  });

  test('nome atual aparece em qualquer posição da lista e fica na linha editada', async () => {
    await request(app).put('/api/lancamentos/6706').send(corpoEdicao('321, 123'));
    expect(repo.updateLancamentoComTerceiros.mock.calls[0][3]).toEqual(['123', '321']);
  });

  test('atual fora da lista: linha editada fica com o primeiro nome', async () => {
    repo.getLancamento.mockResolvedValue({ ...CONTA, nometerceiro: '999' });
    await request(app).put('/api/lancamentos/6706').send(corpoEdicao('321, 456'));
    expect(repo.updateLancamentoComTerceiros.mock.calls[0][3]).toEqual(['321', '456']);
  });

  test('Eu, Casa: Eu vira null (conta própria) e total conta contas', async () => {
    repo.getLancamento.mockResolvedValue({ ...CONTA, nometerceiro: null });
    const res = await request(app).put('/api/lancamentos/6706').send(corpoEdicao('Eu, Casa'));

    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(repo.updateLancamentoComTerceiros.mock.calls[0][3]).toEqual([null, 'Casa']);
  });

  test('resposta com irmão idêntico já existente não conta como criado', async () => {
    repo.updateLancamentoComTerceiros.mockResolvedValue({ atualizados: 1, criados: 0, existentes: 1 });
    const res = await request(app).put('/api/lancamentos/6706').send(corpoEdicao('123, 321'));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, criados: 0, existentes: 1, total: 2, valor: 500 });
  });

  test('bulk_mode + terceiros[] segue a mesma regra do POST', async () => {
    const res = await request(app)
      .put('/api/lancamentos/6706')
      .send({ descricao: 'Teste1', valor: '500,00', tipo_transacao: 'CONTA', sub_tipo: 'Única', bulk_mode: true, terceiros: ['123', '321'] });

    expect(res.status).toBe(200);
    expect(repo.updateLancamentoComTerceiros.mock.calls[0][3]).toEqual(['123', '321']);
  });

  test('bulk_mode com terceiros vazio responde 400', async () => {
    const res = await request(app)
      .put('/api/lancamentos/6706')
      .send({ descricao: 'Teste1', valor: '500,00', tipo_transacao: 'CONTA', sub_tipo: 'Única', bulk_mode: true, terceiros: [] });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Nenhum terceiro válido informado.');
    expect(repo.updateLancamentoComTerceiros).not.toHaveBeenCalled();
  });
});

describe('PUT /api/lancamentos/:id — limites do lote', () => {
  test('mais de 20 nomes responde 400', async () => {
    const nomes = Array.from({ length: 21 }, (_, i) => `T${i}`);
    const res = await request(app).put('/api/lancamentos/6706').send(corpoEdicao(nomes.join(',')));

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Limite de 20 terceiros por lote excedido.');
    expect(repo.updateLancamentoComTerceiros).not.toHaveBeenCalled();
  });

  test('nome com mais de 100 caracteres responde 400', async () => {
    const res = await request(app).put('/api/lancamentos/6706').send(corpoEdicao(`123, ${'x'.repeat(101)}`));

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Nome do terceiro muito longo (máximo 100 caracteres).');
    expect(repo.updateLancamentoComTerceiros).not.toHaveBeenCalled();
  });

  test('mês fechado responde 403 pelo mês do vencimento (não o mês corrente)', async () => {
    repo.getLancamento.mockResolvedValue({ ...CONTA, datavencimento: new Date(2026, 10, 15) });
    repo.isMesFechado.mockResolvedValue(true);

    const res = await request(app).put('/api/lancamentos/6706').send(corpoEdicao('123, 321'));

    expect(res.status).toBe(403);
    expect(res.body.error).toBe('Este mês está fechado. Reabra-o no menu lateral para adicionar ou remover contas.');
    expect(repo.isMesFechado).toHaveBeenCalledWith(1, 11, 2026);
    expect(repo.updateLancamentoComTerceiros).not.toHaveBeenCalled();
  });

  test('conta inexistente responde 404 sem escrita', async () => {
    repo.getLancamento.mockResolvedValue(undefined);

    const res = await request(app).put('/api/lancamentos/6706').send(corpoEdicao('123, 321'));

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Conta não encontrada.');
    expect(repo.updateLancamentoComTerceiros).not.toHaveBeenCalled();
  });

  test('conta some entre a leitura e a escrita: 404', async () => {
    repo.updateLancamentoComTerceiros.mockResolvedValue({ atualizados: 0, criados: 0, existentes: 0 });

    const res = await request(app).put('/api/lancamentos/6706').send(corpoEdicao('123, 321'));

    expect(res.status).toBe(404);
  });

  test('conta FIXA em lote mantém o tipo FIXA', async () => {
    repo.getLancamento.mockResolvedValue({ ...CONTA, nometerceiro: 'Vô' });
    const res = await request(app)
      .put('/api/lancamentos/6706')
      .send({ ...corpoEdicao('Vô, Casa'), sub_tipo: 'Fixa' });

    expect(res.status).toBe(200);
    expect(repo.updateLancamentoComTerceiros.mock.calls[0][2].tipo).toBe('FIXA');
  });
});

describe('PUT /api/lancamentos/:id — caminho normal (sem lote)', () => {
  test('sem vírgula grava como antes e invalida o cache do mês do vencimento', async () => {
    const res = await request(app).put('/api/lancamentos/6706').send(corpoEdicao('123'));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true });
    expect(repo.updateLancamento).toHaveBeenCalledTimes(1);
    expect(repo.updateLancamentoComTerceiros).not.toHaveBeenCalled();
    expect(repo.updateLancamento.mock.calls[0][2]).toMatchObject({
      descricao: 'Teste1',
      valor: 500,
      tipo: 'CARTAO',
      nomeTerceiro: '123',
    });
    expect(repo.invalidateDashboardCache).toHaveBeenCalledWith(1, 12, 2026);
  });

  test('"123," grava 123 (trim) sem criar conta', async () => {
    await request(app).put('/api/lancamentos/6706').send(corpoEdicao('123,'));
    expect(repo.updateLancamento.mock.calls[0][2].nomeTerceiro).toBe('123');
    expect(repo.updateLancamentoComTerceiros).not.toHaveBeenCalled();
  });

  test('"," limpa o terceiro (null)', async () => {
    await request(app).put('/api/lancamentos/6706').send(corpoEdicao(','));
    expect(repo.updateLancamento.mock.calls[0][2].nomeTerceiro).toBeNull();
  });

  test('"Eu" vira null (conta própria)', async () => {
    await request(app).put('/api/lancamentos/6706').send(corpoEdicao('Eu'));
    expect(repo.updateLancamento.mock.calls[0][2].nomeTerceiro).toBeNull();
  });

  test('"Eu, Dodo" deduplica para uma conta própria só (caminho normal)', async () => {
    await request(app).put('/api/lancamentos/6706').send(corpoEdicao('Eu, Dodo'));
    expect(repo.updateLancamentoComTerceiros).not.toHaveBeenCalled();
    expect(repo.updateLancamento.mock.calls[0][2].nomeTerceiro).toBeNull();
  });

  test('"Casa, casa" e "123, 123" deduplicam e ficam no caminho normal', async () => {
    await request(app).put('/api/lancamentos/6706').send(corpoEdicao('Casa, casa'));
    expect(repo.updateLancamento.mock.calls[0][2].nomeTerceiro).toBe('Casa');

    jest.clearAllMocks();
    repo.getLancamento.mockResolvedValue(CONTA);
    repo.updateLancamento.mockResolvedValue(undefined);
    await request(app).put('/api/lancamentos/6706').send(corpoEdicao('123, 123'));
    expect(repo.updateLancamento.mock.calls[0][2].nomeTerceiro).toBe('123');
    expect(repo.updateLancamentoComTerceiros).not.toHaveBeenCalled();
  });

  test('nome com espaço nas pontas é trimado', async () => {
    await request(app).put('/api/lancamentos/6706').send(corpoEdicao('   Casa   '));
    expect(repo.updateLancamento.mock.calls[0][2].nomeTerceiro).toBe('Casa');
  });

  test('nome_terceiro numérico vindo do JSON vira texto em vez de dar 500', async () => {
    const res = await request(app).put('/api/lancamentos/6706').send(corpoEdicao(123));

    expect(res.status).toBe(200);
    expect(repo.updateLancamento.mock.calls[0][2].nomeTerceiro).toBe('123');
  });
});

describe('POST /api/lancamentos — criar continua igual', () => {
  test('bulk_mode chama addLancamentosBulk', async () => {
    const res = await request(app).post('/api/lancamentos').send({
      descricao: 'Teste1',
      valor: '500,00',
      tipo_transacao: 'CONTA',
      sub_tipo: 'Única',
      terceiros: ['123', '321'],
      bulk_mode: true,
      context_month: 12,
      context_year: 2026,
    });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, criados: 2 });
    expect(repo.addLancamentosBulk).toHaveBeenCalledTimes(1);
  });
});
