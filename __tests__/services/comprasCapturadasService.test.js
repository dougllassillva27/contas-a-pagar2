// ==============================================================================
// 🧪 comprasCapturadasService — rateio de uma compra entre vários donos
// ==============================================================================
// O campo livre aceita "Eu,Casa": a compra vira N lançamentos com o valor
// dividido igualmente. Sem vírgula, nada muda em relação ao comportamento antigo.
// ==============================================================================

jest.mock('../../src/repositories/ComprasCapturadasRepository', () => ({
  marcarConfirmando: jest.fn(),
  marcarConfirmada: jest.fn().mockResolvedValue(),
  marcarDuplicada: jest.fn().mockResolvedValue(),
  marcarIgnorada: jest.fn().mockResolvedValue(),
  restaurar: jest.fn().mockResolvedValue(),
  reverterParaPendente: jest.fn().mockResolvedValue(),
  buscarEquivalenteParaVinculo: jest.fn().mockResolvedValue(null),
  listarTerceiros: jest.fn().mockResolvedValue(['Casa', 'Mãe']),
  mesFechado: jest.fn().mockResolvedValue(false),
}));

jest.mock('../../src/repositories/LancamentoRepository', () => ({
  addLancamentoComId: jest.fn().mockResolvedValue(500),
  addLancamentosComId: jest.fn().mockResolvedValue([1001, 1002]),
}));

jest.mock('../../src/repositories/RecorrenciaRepository', () => ({
  listarRecorrencias: jest.fn().mockResolvedValue([]),
}));

const capturas = require('../../src/repositories/ComprasCapturadasRepository');
const lancamentos = require('../../src/repositories/LancamentoRepository');
const { confirmar, dividirValor, ErroCaptura } = require('../../src/services/comprasCapturadasService');

const CAPTURA = {
  id: 7,
  valor: 100,
  ocorrida_em: '2026-12-01T18:00:00.000Z',
  estabelecimento: 'RESTAURANTE KAR',
  status_anterior: 'pendente',
};

beforeEach(() => {
  jest.clearAllMocks();
  capturas.marcarConfirmando.mockResolvedValue({ ...CAPTURA });
  capturas.buscarEquivalenteParaVinculo.mockResolvedValue(null);
  capturas.listarTerceiros.mockResolvedValue(['Casa', 'Mãe']);
  lancamentos.addLancamentoComId.mockResolvedValue(500);
  lancamentos.addLancamentosComId.mockResolvedValue([1001, 1002]);
});

describe('dividirValor', () => {
  test('divide igual quando dá certo', () => {
    expect(dividirValor(100, 2)).toEqual([50, 50]);
  });

  test('distribui os centavos e a soma fecha exatamente', () => {
    const partes = dividirValor(100, 3);
    expect(partes).toEqual([33.34, 33.33, 33.33]);
    expect(Number(partes.reduce((s, x) => s + x, 0).toFixed(2))).toBe(100);
  });

  test('vale para centavos pequenos', () => {
    const partes = dividirValor(0.1, 3);
    expect(partes).toEqual([0.04, 0.03, 0.03]);
    expect(Number(partes.reduce((s, x) => s + x, 0).toFixed(2))).toBe(0.1);
  });
});

describe('confirmar com vários donos', () => {
  test('"Eu,Casa" cria dois lançamentos de 50 e aponta a captura para o primeiro', async () => {
    const r = await confirmar(1, 7, { terceiro: 'Eu,Casa' });

    expect(lancamentos.addLancamentosComId).toHaveBeenCalledTimes(1);
    const lista = lancamentos.addLancamentosComId.mock.calls[0][1];
    expect(lista).toHaveLength(2);
    expect(lista.map((l) => [l.nomeTerceiro, l.valor])).toEqual([
      ['Eu', 50],
      ['Casa', 50],
    ]);

    expect(capturas.marcarConfirmada).toHaveBeenCalledTimes(1);
    expect(capturas.marcarConfirmada).toHaveBeenCalledWith(7, 1001);
    expect(r).toMatchObject({ dividido: true, lancamentoId: 1001, valor: 100 });
    expect(r.lancamentos).toEqual([
      { id: 1001, dono: 'Eu', valor: 50 },
      { id: 1002, dono: 'Casa', valor: 50 },
    ]);
  });

  test('não vincula a segunda metade à primeira (reserva antes de inserir)', async () => {
    await confirmar(1, 7, { terceiro: 'Eu,Casa' });

    // As duas buscas acontecem antes de qualquer insert e com o mesmo valor
    expect(capturas.buscarEquivalenteParaVinculo).toHaveBeenCalledTimes(2);
    const valores = capturas.buscarEquivalenteParaVinculo.mock.calls.map((c) => c[1].valor);
    expect(valores).toEqual([50, 50]);
  });

  test('reaproveita lançamento manual existente em vez de duplicar', async () => {
    capturas.buscarEquivalenteParaVinculo
      .mockResolvedValueOnce({ id: 999, descricao: 'RESTAURANTE KAR', captura_id: null })
      .mockResolvedValueOnce(null);
    lancamentos.addLancamentosComId.mockResolvedValue([1002]);

    const r = await confirmar(1, 7, { terceiro: 'Eu,Casa' });

    const lista = lancamentos.addLancamentosComId.mock.calls[0][1];
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ nomeTerceiro: 'Casa', valor: 50 });
    expect(r.lancamentos.map((l) => l.id)).toEqual([999, 1002]);
  });

  test('parcelas: cada dono recebe uma linha de 3 parcelas com o valor da parcela dividido', async () => {
    await confirmar(1, 7, { terceiro: 'Eu,Casa', parcelas: 3 });

    expect(capturas.buscarEquivalenteParaVinculo).not.toHaveBeenCalled();
    const lista = lancamentos.addLancamentosComId.mock.calls[0][1];
    // 100 em 3x = 33,34 na 1ª parcela; repartido entre 2 donos = 16,67 cada
    expect(lista.map((l) => [l.valor, l.parcelaAtual, l.totalParcelas])).toEqual([
      [16.67, 1, 3],
      [16.67, 1, 3],
    ]);
  });

  test('mais de 5 donos é recusado', async () => {
    await expect(confirmar(1, 7, { terceiro: 'Eu,Casa,Mãe,Morr,Davi,Vô' })).rejects.toMatchObject({
      codigo: 'donos_demais',
    });
    expect(lancamentos.addLancamentosComId).not.toHaveBeenCalled();
    expect(capturas.reverterParaPendente).toHaveBeenCalled();
  });
});

describe('confirmar com parcelas (Pendentes)', () => {
  const capturaDe = (valor) =>
    capturas.marcarConfirmando.mockResolvedValue({ ...CAPTURA, valor, estabelecimento: 'MAGALU.Magalu M' });

  test('4x lança o valor da parcela do mês, não o total da compra', async () => {
    capturaDe(168.32);

    const r = await confirmar(1, 7, {
      terceiro: 'Mãe',
      parcelas: 4,
      complemento: 'liquidificador Oster',
    });

    const dados = lancamentos.addLancamentoComId.mock.calls[0][1];
    expect(dados).toMatchObject({
      valor: 42.08,
      parcelaAtual: 1,
      totalParcelas: 4,
      nomeTerceiro: 'Mãe',
    });
    expect(dados.descricao).toContain('(liquidificador Oster)');
    // O total da compra volta na resposta para quem precisar fechar a captura.
    expect(r).toMatchObject({ valor: 42.08, valorCompra: 168.32, parcelas: 4 });
  });

  test('divisão quebrada põe a sobra de centavos na 1ª parcela', async () => {
    await confirmar(1, 7, { terceiro: 'Eu', parcelas: 3 });

    expect(lancamentos.addLancamentoComId.mock.calls[0][1]).toMatchObject({
      valor: 33.34,
      parcelaAtual: 1,
      totalParcelas: 3,
    });
  });

  test('"Casa 3x" digitado no celular segue a mesma regra', async () => {
    await confirmar(1, 7, { resposta: 'Casa 3x' });

    expect(lancamentos.addLancamentoComId.mock.calls[0][1]).toMatchObject({
      valor: 33.34,
      parcelaAtual: 1,
      totalParcelas: 3,
    });
  });

  test('valor pequeno demais para parcelar é recusado e a captura volta para a fila', async () => {
    capturaDe(0.01);

    await expect(confirmar(1, 7, { terceiro: 'Eu', parcelas: 4 })).rejects.toMatchObject({
      codigo: 'valor_parcela_invalido',
    });
    expect(lancamentos.addLancamentoComId).not.toHaveBeenCalled();
    expect(capturas.reverterParaPendente).toHaveBeenCalled();
  });
});

describe('confirmar com um dono (regressão)', () => {
  test('"Eu" continua indo pelo caminho antigo, um lançamento só', async () => {
    const r = await confirmar(1, 7, { terceiro: 'Eu' });

    expect(lancamentos.addLancamentosComId).not.toHaveBeenCalled();
    expect(lancamentos.addLancamentoComId).toHaveBeenCalledTimes(1);
    expect(lancamentos.addLancamentoComId.mock.calls[0][1]).toMatchObject({ nomeTerceiro: 'Eu', valor: 100 });
    expect(r).toMatchObject({ vinculado: false, lancamentoId: 500 });
  });

  test('nome composto sem vírgula continua literal', async () => {
    await confirmar(1, 7, { terceiro: 'Vô Zeca' });

    expect(lancamentos.addLancamentoComId.mock.calls[0][1]).toMatchObject({ nomeTerceiro: 'Vô Zeca' });
  });

  test('resposta da notificação sem vírgula segue a regra antiga', async () => {
    await confirmar(1, 7, { resposta: 'Casa mercado 3x' });

    expect(lancamentos.addLancamentoComId.mock.calls[0][1]).toMatchObject({
      nomeTerceiro: 'Casa',
      totalParcelas: 3,
    });
  });

  test('dono escrito como nome único não vira complemento entre parênteses', async () => {
    const eu = await confirmar(1, 7, { terceiro: 'Eu' });
    expect(lancamentos.addLancamentoComId.mock.calls[0][1].descricao).toBe('01/12 RESTAURANTE KAR');
    expect(eu.descricao).toBe('01/12 RESTAURANTE KAR');

    await confirmar(1, 7, { terceiro: 'Vô Zeca' });
    expect(lancamentos.addLancamentoComId.mock.calls[1][1].descricao).toBe('01/12 RESTAURANTE KAR');
  });

  test('resposta "Eu mercado" reconhece Eu como dono e mercado como complemento', async () => {
    await confirmar(1, 7, { resposta: 'Eu mercado' });

    expect(lancamentos.addLancamentoComId.mock.calls[0][1]).toMatchObject({
      nomeTerceiro: 'Eu',
      descricao: '01/12 RESTAURANTE KAR (mercado)',
    });
  });
});
