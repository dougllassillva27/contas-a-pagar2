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
  buscarPorId: jest.fn(),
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

jest.mock('../../src/config/db', () => ({
  query: jest.fn(),
}));

const db = require('../../src/config/db');

const USUARIOS = {
  dodo: { id: 1, nome: 'Dodo' },
  vitoria: { id: 2, nome: 'Vitoria' },
};

function configurarUsuarios() {
  db.query.mockImplementation(async (sql, params) => {
    const texto = String(sql || '');
    if (texto.includes('FROM usuarios')) {
      if (texto.includes('WHERE login')) {
        const usuario = USUARIOS[params[0]];
        return { rows: usuario ? [usuario] : [] };
      }
      if (texto.includes('WHERE id')) {
        const usuario = Object.values(USUARIOS).find((u) => u.id === Number(params[0]));
        return { rows: usuario ? [usuario] : [] };
      }
    }
    return { rows: [] };
  });
}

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
const pacotes = require('../../src/services/pacotesNotificacao');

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
    pacotes.limparCacheUsuarios();
    configurarUsuarios();
    app = appComDispositivo();
    capturas.criar.mockResolvedValue({ criado: true, linha: { id: 5, status: 'pendente' } });
  });

  test('grava a compra e responde 202 sem criar lançamento', async () => {
    const res = await request(app)
      .post('/api/v1/integracao/notificacao')
      .send({ fonte: 'com.santander.app', origem_id: 'notif-1', titulo: 'Compra aprovada!', texto: TEXTO_REAL });

    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({
      success: true,
      aceito: true,
      criado: true,
      valor: 122.59,
      estabelecimento: 'BERZERK',
      destino: { id: 1, nome: 'Dodo' },
    });

    const enviado = capturas.criar.mock.calls[0][1];
    expect(enviado).toMatchObject({ fonte: 'com.santander.app', origemId: 'd9:notif-1', valor: 122.59, cartaoFinal: '7089' });
    expect(capturas.criar.mock.calls[0][0]).toBe(1);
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
    pacotes.limparCacheUsuarios();
    configurarUsuarios();
    app = appComDispositivo();
    capturas.buscarPorId.mockResolvedValue({
      id: 5,
      usuario_id: 1,
      fonte: 'com.santander.app',
      status: 'pendente',
    });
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
  beforeEach(() => {
    jest.clearAllMocks();
    pacotes.limparCacheUsuarios();
    configurarUsuarios();
    capturas.listar.mockResolvedValue([{ id: 1, status: 'pendente' }]);
    capturas.resumo.mockResolvedValue({ pendentes: 1, semValor: 0, ultimaCapturaEm: null });
  });

  test('devolve fila e resumo (sem banco: fila do dono do aparelho)', async () => {
    const app = appComDispositivo(2);

    const res = await request(app).get('/api/v1/integracao/notificacao/pendentes');

    expect(res.status).toBe(200);
    expect(res.body.resumo.pendentes).toBe(1);
    expect(capturas.listar).toHaveBeenCalledWith(2, expect.anything());
  });

  test('banco=nubank lista a fila da Vitoria e informa o destino', async () => {
    const app = appComDispositivo(2);

    const res = await request(app).get('/api/v1/integracao/notificacao/pendentes?banco=nubank');

    expect(res.status).toBe(200);
    expect(capturas.listar).toHaveBeenCalledWith(2, expect.anything());
    expect(res.body.destino).toEqual({ id: 2, nome: 'Vitoria' });
  });

  test('banco de outro dono omite texto_bruto na resposta', async () => {
    const app = appComDispositivo(1);
    capturas.listar.mockResolvedValue([
      { id: 1, status: 'pendente', valor: 30, texto_bruto: 'Compra sigilosa final 1234', estabelecimento: 'LOJA' },
    ]);

    const res = await request(app).get('/api/v1/integracao/notificacao/pendentes?banco=nubank');

    expect(res.status).toBe(200);
    expect(capturas.listar).toHaveBeenCalledWith(2, expect.anything());
    expect(res.body.destino).toEqual({ id: 2, nome: 'Vitoria' });
    expect(res.body.itens[0]).not.toHaveProperty('texto_bruto');
    expect(res.body.itens[0]).toMatchObject({ id: 1, valor: 30 });
  });

  test('banco desconhecido devolve 400', async () => {
    const app = appComDispositivo(2);

    const res = await request(app).get('/api/v1/integracao/notificacao/pendentes?banco=itau');

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('banco_invalido');
    expect(capturas.listar).not.toHaveBeenCalled();
  });
});

describe('GET /api/v1/integracao/notificacao/catalogo', () => {
  test('lista bancos com o dono de cada um e o aparelho', async () => {
    jest.clearAllMocks();
    pacotes.limparCacheUsuarios();
    configurarUsuarios();
    const app = appComDispositivo(2);

    const res = await request(app).get('/api/v1/integracao/notificacao/catalogo');

    expect(res.status).toBe(200);
    expect(res.body.aparelho).toMatchObject({ id: 9, usuario_padrao: { id: 2, nome: 'Vitoria' } });
    const santander = res.body.pacotes.find((p) => p.id === 'santander');
    const nubank = res.body.pacotes.find((p) => p.id === 'nubank');
    expect(santander.destino).toEqual({ id: 1, nome: 'Dodo' });
    expect(nubank.destino).toEqual({ id: 2, nome: 'Vitoria' });
    expect(nubank.pacotes).toContain('com.nu.production');
  });
});

describe('destino vinculado ao banco (sem usuário no corpo)', () => {
  let app;

  beforeEach(() => {
    jest.clearAllMocks();
    pacotes.limparCacheUsuarios();
    configurarUsuarios();
    app = appComDispositivo(1);
    capturas.criar.mockResolvedValue({ criado: true, linha: { id: 9, status: 'pendente' } });
  });

  test('Nubank grava no usuário Vitoria mesmo vindo de aparelho do Dodo', async () => {
    const res = await request(app)
      .post('/api/v1/integracao/notificacao')
      .send({
        fonte: 'com.nu.production',
        origem_id: 'nu-1',
        titulo: 'Compra aprovada',
        texto: 'Compra de R$ 45,90 APROVADA em Padaria Central.',
        usuario_id: 1,
        usuario_destino: 1,
      });

    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({ aceito: true, destino: { id: 2, nome: 'Vitoria' }, valor: 45.9 });
    expect(capturas.criar.mock.calls[0][0]).toBe(2);
    const enviado = capturas.criar.mock.calls[0][1];
    expect(enviado.estabelecimento).toBe('Padaria Central');
  });

  test('Nubank recusada não vira captura', async () => {
    const res = await request(app)
      .post('/api/v1/integracao/notificacao')
      .send({ fonte: 'com.nu.production', origem_id: 'nu-2', titulo: 'Nubank', texto: 'Compra de R$ 89,99 REPROVADA em Kabum' });

    expect(res.body).toMatchObject({ aceito: false, motivo: 'nao_e_compra' });
    expect(capturas.criar).not.toHaveBeenCalled();
  });

  test('prompt "Você está fazendo uma compra?" não vira captura', async () => {
    const res = await request(app)
      .post('/api/v1/integracao/notificacao')
      .send({ fonte: 'com.nu.production', origem_id: 'nu-3', titulo: 'Nubank', texto: 'Você está fazendo uma compra de R$ 529,00?' });

    expect(res.body).toMatchObject({ aceito: false, motivo: 'nao_e_compra' });
  });

  test('fatura Santander com R$ não passa pelo filtro', async () => {
    const res = await request(app)
      .post('/api/v1/integracao/notificacao')
      .send({ fonte: 'com.santander.app', origem_id: 's-1', titulo: 'Sua fatura fechou', texto: 'Fatura fechada em R$ 1.234,56, vence dia 10/12' });

    expect(res.body).toMatchObject({ aceito: false, motivo: 'nao_e_compra' });
    expect(capturas.criar).not.toHaveBeenCalled();
  });

  test('captura inconsistente com o dono do banco devolve o mesmo 404 de id inexistente', async () => {
    app = appComDispositivo(1);
    capturas.buscarPorId
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 5, usuario_id: 1, fonte: 'com.nu.production', status: 'pendente' });

    const inexistente = await request(app).post('/api/v1/integracao/notificacao/999/confirmar').send({});
    const inconsistente = await request(app).post('/api/v1/integracao/notificacao/5/confirmar').send({});

    expect(inexistente.status).toBe(404);
    expect(inconsistente.status).toBe(404);
    expect(inexistente.body.error).toBe('captura_nao_encontrada');
    expect(inconsistente.body.error).toBe('captura_nao_encontrada');
    expect(capturas.marcarConfirmando).not.toHaveBeenCalled();
  });

  test('confirmar captura Nubank usa o usuário do banco (Vitoria)', async () => {
    capturas.buscarPorId.mockResolvedValue({ id: 5, usuario_id: 2, fonte: 'com.nu.production', status: 'pendente' });
    capturas.marcarConfirmando.mockResolvedValue({
      id: 5,
      valor: 45.9,
      ocorrida_em: new Date(),
      estabelecimento: 'Padaria Central',
      status_anterior: 'pendente',
    });
    capturas.mesFechado.mockResolvedValue(false);
    capturas.buscarEquivalenteParaVinculo.mockResolvedValue(null);
    capturas.listarTerceiros.mockResolvedValue([]);
    lancamentos.addLancamentoComId.mockResolvedValue(88);

    const res = await request(app).post('/api/v1/integracao/notificacao/5/confirmar').send({});

    expect(res.status).toBe(200);
    expect(capturas.marcarConfirmando).toHaveBeenCalledWith(2, 5);
  });
});
