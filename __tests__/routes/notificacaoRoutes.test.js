// ==============================================================================
// 🧪 ROTAS DE CAPTURA POR NOTIFICAÇÃO (M2M com token de aparelho)
// ==============================================================================
// Cobre o que a rodada de review apontou como bloqueante:
//   - reenvio do aparelho não duplica (chave de origem);
//   - pacote fora da lista é descartado sem gravar texto;
//   - notificação que não é compra não vira linha;
//   - confirmar é atômico (segunda tentativa recebe 409);
//   - mês fechado bloqueia e reverte o status;
//   - lançamento já existente é vinculado, não duplicado.
// ==============================================================================

const request = require('supertest');
const express = require('express');

jest.mock('../../src/repositories/ComprasCapturadasRepository', () => ({
  criar: jest.fn(),
  listar: jest.fn(),
  resumo: jest.fn(),
  marcarConfirmando: jest.fn(),
  reverterParaPendente: jest.fn(),
  marcarConfirmada: jest.fn(),
  marcarDuplicada: jest.fn(),
  marcarIgnorada: jest.fn(),
  buscarEquivalenteParaVinculo: jest.fn(),
  buscarDuplicadaRecente: jest.fn().mockResolvedValue(null),
  mesFechado: jest.fn(),
  listarTerceiros: jest.fn(),
  listarTerceirosPorUso: jest.fn().mockResolvedValue(['Mãe', 'Casa', 'Davi', 'Vô']),
}));

jest.mock('../../src/repositories/LancamentoRepository', () => ({
  addLancamentoComId: jest.fn(),
  normalizarTerceiro: jest.fn((nome) => {
    const normalizado = String(nome || '').trim();
    if (!normalizado || ['eu', 'dodo'].includes(normalizado.toLowerCase())) return null;
    return normalizado;
  }),
}));

jest.mock('../../src/repositories/RecorrenciaRepository', () => ({
  listarRecorrencias: jest.fn().mockResolvedValue([]),
}));

const capturas = require('../../src/repositories/ComprasCapturadasRepository');
const lancamentos = require('../../src/repositories/LancamentoRepository');
const notificacaoRoutes = require('../../src/routes/notificacaoRoutes');

const TEXTO_REAL = 'Compra no cartão final 7089, de R$ 122,59, em 25/11/26, às 14:43, em BERZERK, aprovada.';

function appComDispositivo(usuarioId = 1) {
  const app = express();
  app.use(express.json());
  app.use(
    notificacaoRoutes({
      deviceAuth: (req, res, next) => {
        req.dispositivo = { id: 9, usuarioId };
        next();
      },
      limiter: (req, res, next) => next(),
    })
  );
  return app;
}

describe('POST /api/v1/integracao/notificacao', () => {
  let app;

  beforeEach(() => {
    jest.clearAllMocks();
    app = appComDispositivo();
    capturas.criar.mockResolvedValue({ criado: true, linha: { id: 5, status: 'pendente' } });
  });

  test('grava a compra e responde 202 sem criar lançamento', async () => {
    const res = await request(app)
      .post('/api/v1/integracao/notificacao')
      .send({ fonte: 'com.santander.app', origem_id: 'notif-1', titulo: 'Compra aprovada!', texto: TEXTO_REAL });

    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({ success: true, aceito: true, criado: true, valor: 122.59, estabelecimento: 'BERZERK' });

    const enviado = capturas.criar.mock.calls[0][1];
    expect(enviado).toMatchObject({ fonte: 'com.santander.app', origemId: 'notif-1', valor: 122.59, cartaoFinal: '7089' });
    expect(lancamentos.addLancamentoComId).not.toHaveBeenCalled();
  });

  test('reenvio do mesmo aparelho não cria segunda linha', async () => {
    capturas.criar.mockResolvedValue({ criado: false, linha: { id: 5, status: 'pendente' } });

    const res = await request(app)
      .post('/api/v1/integracao/notificacao')
      .send({ fonte: 'com.santander.app', origem_id: 'notif-1', titulo: 'Compra aprovada!', texto: TEXTO_REAL });

    expect(res.status).toBe(202);
    expect(res.body.criado).toBe(false);
  });

  test('pacote fora da lista é descartado sem gravar', async () => {
    const res = await request(app)
      .post('/api/v1/integracao/notificacao')
      .send({ fonte: 'com.whatsapp', origem_id: 'x', titulo: 'oi', texto: 'Compra aprovada' });

    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({ aceito: false, motivo: 'fonte_nao_permitida' });
    expect(capturas.criar).not.toHaveBeenCalled();
  });

  test('notificação que não é compra não vira linha', async () => {
    const res = await request(app)
      .post('/api/v1/integracao/notificacao')
      .send({ fonte: 'com.santander.app', origem_id: 'y', titulo: 'Sua fatura fechou', texto: 'Vencimento em 10/12' });

    expect(res.body).toMatchObject({ aceito: false, motivo: 'nao_e_compra' });
    expect(capturas.criar).not.toHaveBeenCalled();
  });

  test('sem fonte devolve 400', async () => {
    const res = await request(app).post('/api/v1/integracao/notificacao').send({ titulo: 'x', texto: TEXTO_REAL });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('fonte_obrigatoria');
  });

  test('sem token de aparelho devolve 401', async () => {
    const appReal = express();
    appReal.use(express.json());
    appReal.use(
      notificacaoRoutes({
        deviceAuth: (req, res) => res.status(401).json({ success: false, error: 'dispositivo não autenticado' }),
        limiter: (req, res, next) => next(),
      })
    );
    const res = await request(appReal)
      .post('/api/v1/integracao/notificacao')
      .send({ fonte: 'com.santander.app', texto: TEXTO_REAL });
    expect(res.status).toBe(401);
  });
});

describe('POST /api/v1/integracao/notificacao/:id/confirmar', () => {
  let app;
  const captura = {
    id: 5,
    status: 'pendente',
    valor: 122.59,
    estabelecimento: 'BERZERK',
    ocorrida_em: new Date(2026, 10, 25, 14, 43),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    app = appComDispositivo();
    capturas.marcarConfirmando.mockResolvedValue(captura);
    capturas.mesFechado.mockResolvedValue(false);
    capturas.buscarEquivalenteParaVinculo.mockResolvedValue(null);
    capturas.listarTerceiros.mockResolvedValue(['Mãe', 'Davi', 'Casa']);
    lancamentos.addLancamentoComId.mockResolvedValue(77);
    capturas.marcarConfirmada.mockResolvedValue();
  });

  test('cria o lançamento com a data da compra e o padrão de descrição', async () => {
    const res = await request(app)
      .post('/api/v1/integracao/notificacao/5/confirmar')
      .send({ resposta: 'Mãe mercado' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, vinculado: false, lancamentoId: 77 });

    const dados = lancamentos.addLancamentoComId.mock.calls[0][1];
    expect(dados.descricao).toBe('25/11 BERZERK (mercado)');
    expect(dados.nomeTerceiro).toBe('Mãe');
    expect(dados.valor).toBe(122.59);
    expect(dados.tipo).toBe('CARTAO');
    expect(dados.dataBase).toEqual(new Date(2026, 10, 25, 14, 43));
    expect(capturas.marcarConfirmada).toHaveBeenCalledWith(5, 77);
  });

  test('parcela vem do "3x" digitado', async () => {
    await request(app).post('/api/v1/integracao/notificacao/5/confirmar').send({ resposta: 'Davi 3x' });

    const dados = lancamentos.addLancamentoComId.mock.calls[0][1];
    expect(dados).toMatchObject({ parcelaAtual: 1, totalParcelas: 3, nomeTerceiro: 'Davi' });
  });

  test('segunda tentativa recebe 409 e não cria nada', async () => {
    capturas.marcarConfirmando.mockResolvedValue(null);

    const res = await request(app).post('/api/v1/integracao/notificacao/5/confirmar').send({});

    expect(res.status).toBe(409);
    expect(res.body.error).toBe('ja_confirmada');
    expect(lancamentos.addLancamentoComId).not.toHaveBeenCalled();
  });

  test('mês fechado bloqueia e devolve a compra para a fila', async () => {
    capturas.mesFechado.mockResolvedValue(true);

    const res = await request(app).post('/api/v1/integracao/notificacao/5/confirmar').send({});

    expect(res.status).toBe(409);
    expect(res.body.error).toBe('mes_fechado');
    expect(lancamentos.addLancamentoComId).not.toHaveBeenCalled();
    expect(capturas.reverterParaPendente).toHaveBeenCalledWith(5, 'pendente');
  });

  test('lançamento igual já existente é vinculado em vez de duplicado', async () => {
    capturas.buscarEquivalenteParaVinculo.mockResolvedValue({
      id: 42,
      descricao: '25/11 BERZERK (camisas Bezerk)',
    });

    const res = await request(app).post('/api/v1/integracao/notificacao/5/confirmar').send({});

    expect(res.body).toMatchObject({ vinculado: true, lancamentoId: 42 });
    expect(lancamentos.addLancamentoComId).not.toHaveBeenCalled();
    expect(capturas.marcarConfirmada).toHaveBeenCalledWith(5, 42);
  });

  test('notificação repetida de compra já capturada vira duplicada, sem lançamento novo', async () => {
    capturas.buscarEquivalenteParaVinculo.mockResolvedValue({
      id: 42,
      descricao: '25/11 BERZERK (camisas Bezerk)',
      captura_id: 3,
    });

    const res = await request(app).post('/api/v1/integracao/notificacao/5/confirmar').send({});

    expect(res.body).toMatchObject({ vinculado: true, duplicada: true, lancamentoId: 42 });
    expect(lancamentos.addLancamentoComId).not.toHaveBeenCalled();
    expect(capturas.marcarDuplicada).toHaveBeenCalledWith(5);
  });

  test('rollback usa o status ANTERIOR, não "confirmando"', async () => {
    capturas.marcarConfirmando.mockResolvedValue({ ...captura, status: 'confirmando', status_anterior: 'sem_valor' });
    capturas.mesFechado.mockResolvedValue(true);

    await request(app).post('/api/v1/integracao/notificacao/5/confirmar').send({ valor: 10 });

    expect(capturas.reverterParaPendente).toHaveBeenCalledWith(5, 'sem_valor');
  });

  test('compra sem valor só confirma com valor informado', async () => {
    capturas.marcarConfirmando.mockResolvedValue({ ...captura, valor: null, status: 'sem_valor' });

    const semValor = await request(app).post('/api/v1/integracao/notificacao/5/confirmar').send({});
    expect(semValor.status).toBe(400);
    expect(semValor.body.error).toBe('valor_obrigatorio');
    expect(capturas.reverterParaPendente).toHaveBeenCalled();

    const comValor = await request(app)
      .post('/api/v1/integracao/notificacao/5/confirmar')
      .send({ valor: 50.5, descricao: '25/11 BERZERK' });
    expect(comValor.status).toBe(200);
  });

  test('id inválido devolve 400', async () => {
    const res = await request(app).post('/api/v1/integracao/notificacao/abc/confirmar').send({});
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('id_invalido');
  });
});

describe('GET /api/v1/integracao/notificacao/pendentes', () => {
  test('devolve fila e resumo', async () => {
    const app = appComDispositivo(2);
    capturas.listar.mockResolvedValue([{ id: 1, status: 'pendente' }]);
    capturas.resumo.mockResolvedValue({ pendentes: 1, semValor: 0, ultimaCapturaEm: null });

    const res = await request(app).get('/api/v1/integracao/notificacao/pendentes');

    expect(res.status).toBe(200);
    expect(res.body.resumo.pendentes).toBe(1);
    expect(capturas.listar).toHaveBeenCalledWith(2, expect.anything());
  });
});
