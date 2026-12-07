// ==============================================================================
// 🧪 TESTES — Conciliação: qual mês de lançamentos é comparado com a fatura
//
// O recorte saiu do mês do dashboard e passou a vir da fatura aberta. Estes
// casos cobrem a precedência e o estado de cache vazio, que antes levava
// `undefined` para o SQL (erro de data) e listava 43 parcelas como sobra.
// ==============================================================================

jest.mock('../../src/services/pluggyService', () => ({
  estaConfigurado: () => true,
  config: () => ({ itemId: 'item-1', accountId: 'acc-1', label: 'Cartão' }),
  contaCartao: jest.fn(),
  listarFaturas: jest.fn(),
  listarTransacoes: jest.fn(),
}));

const request = require('supertest');
const express = require('express');
const session = require('express-session');

const conciliacaoRoutes = require('../../src/routes/conciliacao/conciliacaoRoutes');

const USUARIO = { id: 1, nome: 'Dodo', login: 'dodo' };

// Compra real sempre traz creditCardMetadata: sem ele a rota trata como projeção
// de parcela (billForecastDate) e descarta antes de comparar.
const t = (iso, valor = 10) => ({
  description: 'COMPRA TESTE',
  amount: valor,
  date: iso,
  status: 'PENDING',
  creditCardMetadata: { billPostDate: iso },
});

const syncCom = (transacoes) => ({
  itemId: 'item-1',
  accountId: 'acc-1',
  cartaoLabel: 'UNIQUE final 7509',
  faturaId: 'fatura-1',
  faturaTotal: transacoes.reduce((s, x) => s + x.amount, 0),
  faturaVencimento: '2026-12-08',
  dataFechamento: null,
  transacoes,
  atualizadoEm: new Date().toISOString(),
});

const repo = {
  getPluggySync: jest.fn(),
  getLancamentosCartaoMes: jest.fn().mockResolvedValue([]),
  listarRecorrencias: jest.fn().mockResolvedValue([]),
  salvarPluggySync: jest.fn(),
  salvarPluggyFatura: jest.fn(),
};

const app = express();
app.use(session({ secret: 'teste', resave: false, saveUninitialized: true, cookie: { secure: false } }));
app.use((req, res, next) => {
  req.session.user = USUARIO;
  next();
});
app.use(conciliacaoRoutes(repo));
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));

beforeEach(() => {
  jest.clearAllMocks();
  repo.getLancamentosCartaoMes.mockResolvedValue([]);
  repo.listarRecorrencias.mockResolvedValue([]);
});

describe('GET /api/conciliacao/cartao — recorte', () => {
  test('fatura que vence em 08/12 compara os lançamentos de novembro', async () => {
    repo.getPluggySync.mockResolvedValue(syncCom([t('2026-10-25'), t('2026-11-05'), t('2026-11-20')]));

    const res = await request(app).get('/api/conciliacao/cartao');

    expect(res.status).toBe(200);
    expect(res.body.estado).toBe('ok');
    expect(res.body.fatura.competencia).toEqual({ mes: 11, ano: 2026 });
    expect(res.body.fatura.origem).toBe('derivada_por_compra');
    expect(res.body.fatura.cicloAberto).toBe(false);
    expect(repo.getLancamentosCartaoMes).toHaveBeenCalledWith(1, 11, 2026);
  });

  test('ciclo aberto: compras de dezembro com fatura de 08/12 publicada', async () => {
    // Caso real de 07/12/2026: a fatura de 08/12 fechou e o cache é o ciclo novo
    repo.getPluggySync.mockResolvedValue(syncCom([t('2026-12-01'), t('2026-12-02')]));

    const res = await request(app).get('/api/conciliacao/cartao');

    expect(res.status).toBe(200);
    expect(res.body.fatura.competencia).toEqual({ mes: 12, ano: 2026 });
    expect(res.body.fatura.cicloAberto).toBe(true);
    expect(res.body.fatura.de).toBe('2026-12-01');
    expect(repo.getLancamentosCartaoMes).toHaveBeenCalledWith(1, 12, 2026);
  });

  test('mês do dashboard não muda mais o recorte (cliente com bundle velho)', async () => {
    repo.getPluggySync.mockResolvedValue(syncCom([t('2026-11-05')]));

    const res = await request(app).get('/api/conciliacao/cartao?month=12&year=2026');

    expect(res.status).toBe(200);
    expect(res.body.fatura.competencia).toEqual({ mes: 11, ano: 2026 });
    expect(repo.getLancamentosCartaoMes).toHaveBeenCalledWith(1, 11, 2026);
  });

  test('?competencia explícita tem prioridade', async () => {
    repo.getPluggySync.mockResolvedValue(syncCom([t('2026-11-05')]));

    const res = await request(app).get('/api/conciliacao/cartao?competencia=2026-09');

    expect(res.status).toBe(200);
    expect(res.body.fatura.origem).toBe('pedida');
    expect(res.body.fatura.competencia).toEqual({ mes: 9, ano: 2026 });
    expect(repo.getLancamentosCartaoMes).toHaveBeenCalledWith(1, 9, 2026);
  });

  test('cache vazio devolve estado sem_cobrancas e não consulta lançamentos', async () => {
    repo.getPluggySync.mockResolvedValue(syncCom([]));

    const res = await request(app).get('/api/conciliacao/cartao');

    expect(res.status).toBe(200);
    expect(res.body.estado).toBe('sem_cobrancas');
    expect(res.body.totais).toBeNull();
    // A prova do bug antigo: nenhum mês indefinido pode chegar ao SQL
    expect(repo.getLancamentosCartaoMes).not.toHaveBeenCalled();
    expect(Number.isInteger(res.body.fatura.competencia.mes)).toBe(true);
  });

  test('avisa quando a fatura já venceu', async () => {
    const sync = syncCom([t('2026-11-05')]);
    sync.faturaVencimento = '2020-01-08';
    repo.getPluggySync.mockResolvedValue(sync);

    const res = await request(app).get('/api/conciliacao/cartao');

    expect(res.body.fatura.vencida).toBe(true);
  });

  test('informa quantas compras da fatura ficam fora da competência', async () => {
    repo.getPluggySync.mockResolvedValue(syncCom([t('2026-10-25', 30), t('2026-11-05', 10)]));

    const res = await request(app).get('/api/conciliacao/cartao');

    expect(res.body.fatura.foraDaCompetencia).toEqual({ quantidade: 1, valor: 30 });
    expect(res.body.fatura.de).toBe('2026-10-25');
    expect(res.body.fatura.ate).toBe('2026-11-05');
  });

  test('compra em dólar entra pelo valor em reais, não pelo valor em USD', async () => {
    const usd = {
      description: 'OPENCODE',
      amount: 10,
      amountInAccountCurrency: 61.46,
      currencyCode: 'USD',
      date: '2026-11-28',
      status: 'PENDING',
      creditCardMetadata: { billPostDate: '2026-11-28' },
    };
    repo.getPluggySync.mockResolvedValue(syncCom([usd]));

    const res = await request(app).get('/api/conciliacao/cartao');

    expect(res.body.totais.banco.total).toBe(61.46);
    expect(res.body.faltando[0].valor).toBe(61.46);
    expect(res.body.faltando[0].moedaOriginal).toEqual({ codigo: 'USD', valor: 10 });
  });
});
