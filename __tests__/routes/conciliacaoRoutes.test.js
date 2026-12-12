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
  forcarAtualizacao: jest.fn(),
}));

const request = require('supertest');
const express = require('express');
const session = require('express-session');

const pluggy = require('../../src/services/pluggyService');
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

describe('GET /api/conciliacao/fatura-banco — fatura aberta com o pareamento', () => {
  const compra = (desc, valor, iso) => ({
    description: desc,
    amount: valor,
    date: iso,
    status: 'PENDING',
    creditCardMetadata: { billPostDate: iso },
  });

  test('cada linha vem com o que o app tem: casado, rateio ou sem par', async () => {
    repo.getPluggySync.mockResolvedValue(
      syncCom([compra('POSTO ROTA 239', 200, '2026-12-01'), compra('PADARIA CENTRAL', 15.5, '2026-12-02')])
    );
    repo.getLancamentosCartaoMes.mockResolvedValue([
      { id: 10, descricao: '01/12 POSTO ROTA 239', valor: 200, venc: '2026-12-01' },
    ]);

    const res = await request(app).get('/api/conciliacao/fatura-banco');

    expect(res.status).toBe(200);
    expect(res.body.linhas).toHaveLength(2);
    // mais recente primeiro, como extrato de banco
    expect(res.body.linhas[0].descricao).toBe('PADARIA CENTRAL');
    expect(res.body.linhas[0].noApp).toBe('sem_par');
    expect(res.body.linhas[0].app).toBeNull();
    expect(res.body.linhas[1].descricao).toBe('POSTO ROTA 239');
    expect(res.body.linhas[1].noApp).toBe('casado');
    expect(res.body.linhas[1].app.descricao).toContain('POSTO ROTA');
    expect(res.body.resumo).toEqual({ linhas: 2, semPar: 1, valorSemPar: 15.5 });
  });

  test('valor cheio da fatura é marcado como rateio, com as partes', async () => {
    repo.getPluggySync.mockResolvedValue(syncCom([compra('PICPAY*DOUGLAS OLIVE', 146.47, '2026-12-07')]));
    repo.getLancamentosCartaoMes.mockResolvedValue([
      { id: 1, descricao: '07/12 PICPAY.DOUGLAS (IPTV mensal, 2 partes)', valor: 58.6, venc: '2026-12-07' },
      { id: 2, descricao: '07/12 PICPAY.DOUGLAS (IPTV mensal, 1 parte)', valor: 29.29, venc: '2026-12-07' },
      { id: 3, descricao: '07/12 PICPAY.DOUGLAS (IPTV mensal, 1 parte)', valor: 29.29, venc: '2026-12-07' },
      { id: 4, descricao: '07/12 PICPAY.DOUGLAS (IPTV mensal, 1 parte)', valor: 29.29, venc: '2026-12-07' },
    ]);

    const res = await request(app).get('/api/conciliacao/fatura-banco');

    expect(res.body.linhas[0].noApp).toBe('rateio');
    expect(res.body.linhas[0].partes).toHaveLength(4);
    expect(res.body.resumo.semPar).toBe(0);
  });

  test('cache dentro das 12h não chama a Pluggy', async () => {
    repo.getPluggySync.mockResolvedValue(syncCom([compra('PADARIA CENTRAL', 15.5, '2026-12-02')]));

    await request(app).get('/api/conciliacao/fatura-banco');

    expect(pluggy.listarTransacoes).not.toHaveBeenCalled();
    expect(repo.salvarPluggySync).not.toHaveBeenCalled();
  });

  test('cache com mais de 12h sincroniza antes de mostrar', async () => {
    const velho = syncCom([compra('PADARIA CENTRAL', 15.5, '2026-12-02')]);
    velho.atualizadoEm = new Date(Date.now() - 13 * 60 * 60 * 1000).toISOString();
    const novo = syncCom([compra('PADARIA CENTRAL', 15.5, '2026-12-02'), compra('MAGALU', 42.08, '2026-12-03')]);

    repo.getPluggySync.mockResolvedValueOnce(velho).mockResolvedValueOnce(novo);
    pluggy.contaCartao.mockResolvedValue({ id: 'acc-1', name: 'UNIQUE', number: '7509', fechamento: null });
    pluggy.listarFaturas.mockResolvedValue([{ id: 'f1', vencimento: '2026-12-08', total: 57.58, fecha: null }]);
    pluggy.listarTransacoes.mockResolvedValue([compra('MAGALU', 42.08, '2026-12-03')]);

    const res = await request(app).get('/api/conciliacao/fatura-banco');

    expect(pluggy.listarTransacoes).toHaveBeenCalled();
    expect(res.body.linhas).toHaveLength(2);
  });

  test('Pluggy fora do ar mantém o cache antigo com aviso', async () => {
    const velho = syncCom([compra('PADARIA CENTRAL', 15.5, '2026-12-02')]);
    velho.atualizadoEm = new Date(Date.now() - 13 * 60 * 60 * 1000).toISOString();
    repo.getPluggySync.mockResolvedValue(velho);
    pluggy.contaCartao.mockRejectedValue(new Error('Pluggy HTTP 502 em GET /accounts'));

    const res = await request(app).get('/api/conciliacao/fatura-banco');

    expect(res.status).toBe(200);
    expect(res.body.linhas).toHaveLength(1);
    expect(res.body.aviso).toContain('Pluggy HTTP 502');
  });
});

describe('POST /api/conciliacao/sincronizar', () => {
  const compra = (desc, valor, iso) => ({
    description: desc,
    amount: valor,
    date: iso,
    status: 'PENDING',
    creditCardMetadata: { billPostDate: iso },
  });

  test('pede atualização ao conector e repassa o motivo quando a Pluggy recusa', async () => {
    pluggy.contaCartao.mockResolvedValue({ id: 'acc-1', name: 'UNIQUE', number: '7509', fechamento: null });
    pluggy.listarFaturas.mockResolvedValue([{ id: 'f1', vencimento: '2026-12-08', total: 15.5, fecha: null }]);
    pluggy.listarTransacoes.mockResolvedValue([compra('PADARIA CENTRAL', 15.5, '2026-12-02')]);
    pluggy.forcarAtualizacao.mockResolvedValue({
      ok: false,
      erro: 'O conector já está sincronizando agora. Aguarde alguns minutos.',
    });

    const res = await request(app).post('/api/conciliacao/sincronizar');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(pluggy.forcarAtualizacao).toHaveBeenCalled();
    // a leitura acontece mesmo com o pedido recusado: o cache é atualizado
    expect(repo.salvarPluggySync).toHaveBeenCalled();
    expect(res.body.conectorMotivo).toContain('já está sincronizando');
  });
});
