// ==============================================================================
// 🧪 capturaRecorrenteService — captura que já é recorrência lançada
// ==============================================================================
// Casos reais de 14/12/2026: YelumSeg Parc10 R$ 185,53 (lançamento 10/12 de
// 185,55, parcela 10/12) e BMB CITTA R$ 303,04 (lançamento 303,12, 7/99).
// Falsos positivos medidos: COSTERO R$ 20,00 x Claro Flex R$ 19,99; R$ 0,00.
// ==============================================================================

jest.mock('../../src/repositories/ComprasCapturadasRepository', () => ({
  listarLancamentosConsumidos: jest.fn(),
  marcarRecorrente: jest.fn(),
}));
jest.mock('../../src/repositories/LancamentoRepository', () => ({
  getLancamentosCartaoMes: jest.fn(),
}));
jest.mock('../../src/repositories/RecorrenciaRepository', () => ({
  listarRecorrencias: jest.fn(),
}));

const capturas = require('../../src/repositories/ComprasCapturadasRepository');
const lancamentos = require('../../src/repositories/LancamentoRepository');
const recorrenciasRepo = require('../../src/repositories/RecorrenciaRepository');
const { classificar, classificarCaptura } = require('../../src/services/capturaRecorrenteService');

const REC_SEGURO = {
  id: 1,
  descricao: 'Seguro Voyage',
  valorTotal: 185.55,
  diaCobranca: null,
  participantes: [{ dono: '', valor: 185.55 }],
  ativo: true,
};
const REC_ESTACIO = {
  id: 2,
  descricao: 'Estácio',
  valorTotal: 304,
  diaCobranca: null,
  participantes: [{ dono: '', valor: 304 }],
  ativo: true,
};
const REC_LORENZO = {
  id: 8,
  descricao: 'Claro Flex Lorenzo',
  valorTotal: 34.9,
  diaCobranca: 8,
  participantes: [
    { dono: '', valor: 17.45 },
    { dono: 'Morr', valor: 17.45 },
  ],
  ativo: true,
};
const LANC_YELLUM = {
  id: 6520,
  descricao: '14/03 Yellum seguro Voyage',
  valor: 185.55,
  parcelaatual: 10,
  totalparcelas: 12,
  dono: '',
  recorrenciaId: null,
  venc: '2026-12-10',
};
const LANC_BMB = {
  id: 6548,
  descricao: 'BMB CITTA (Estacio)',
  valor: 303.12,
  parcelaatual: 7,
  totalparcelas: 99,
  dono: '',
  recorrenciaId: null,
  venc: '2026-12-10',
};
const CAPTURA_YELLUM = {
  id: 40,
  estabelecimento: 'YelumSeg Parc10',
  valor: 185.53,
  ocorrida_em: new Date(2026, 11, 14, 9, 2),
};
const CAPTURA_BMB = {
  id: 33,
  estabelecimento: 'BMB CITTA',
  valor: 303.04,
  ocorrida_em: new Date(2026, 11, 10, 1, 13),
};

describe('classificar (função pura)', () => {
  test('YelumSeg Parc10 casa pelo número da parcela e prefixo do nome', () => {
    const r = classificar(CAPTURA_YELLUM, {
      lancamentos: [LANC_YELLUM],
      recorrencias: [REC_SEGURO],
    });
    expect(r).toMatchObject({
      recorrente: true,
      motivo: 'parcela',
      lancamentoId: 6520,
      obrigacao: { descricao: 'Seguro Voyage', valorTotal: 185.55 },
    });
  });

  test('BMB CITTA casa pela descrição do lançamento recorrente', () => {
    const r = classificar(CAPTURA_BMB, {
      lancamentos: [LANC_BMB],
      recorrencias: [REC_ESTACIO],
    });
    expect(r).toMatchObject({
      recorrente: true,
      motivo: 'descricao',
      lancamentoId: 6548,
      obrigacao: { descricao: 'Estácio', valorTotal: 304 },
    });
  });

  test('rateio da mesma recorrência (2 x 17,45 = 34,90): sai da fila sem inventar vínculo', () => {
    const lorenzo = (id) => ({
      id,
      descricao: 'Claro Flex - Lorenzo dia 08',
      valor: 17.45,
      parcelaatual: 3,
      totalparcelas: 99,
      dono: 'Morr',
      recorrenciaId: null,
      venc: '2026-12-07',
    });
    const r = classificar(
      { id: 23, estabelecimento: 'CLARO FLEX.Clar', valor: 34.9, ocorrida_em: new Date(2026, 11, 7) },
      { lancamentos: [lorenzo(6552), lorenzo(6553)], recorrencias: [REC_LORENZO] }
    );
    expect(r).toMatchObject({ recorrente: true, lancamentoId: null });
    expect(r.lancamentos.map((l) => l.id)).toEqual([6552, 6553]);
  });

  test('COSTERO R$ 20,00 não casa por valor com Claro Flex R$ 19,99 (sem âncora)', () => {
    const recDodo = {
      id: 6,
      descricao: 'Claro Flex Dodo',
      valorTotal: 19.99,
      diaCobranca: 6,
      participantes: [{ dono: '', valor: 19.99 }],
      ativo: true,
    };
    const lancamento = {
      id: 6554,
      descricao: 'Claro Flex dia 06',
      valor: 19.99,
      parcelaatual: 11,
      totalparcelas: 99,
      dono: '',
      recorrenciaId: null,
      venc: '2026-12-08',
    };
    const r = classificar(
      { id: 19, estabelecimento: 'COSTERO', valor: 20, ocorrida_em: new Date(2026, 11, 1) },
      { lancamentos: [lancamento], recorrencias: [recDodo] }
    );
    expect(r).toBeNull();
  });

  test('valor nulo ou zero não classifica', () => {
    expect(classificar({ ...CAPTURA_YELLUM, valor: 0 }, { lancamentos: [LANC_YELLUM], recorrencias: [REC_SEGURO] })).toBeNull();
    expect(classificar({ ...CAPTURA_YELLUM, valor: null }, { lancamentos: [LANC_YELLUM], recorrencias: [REC_SEGURO] })).toBeNull();
  });

  test('irmãs de mesmo valor (Dodo x Morr, ambas 19,99) ficam pendentes por ambiguidade', () => {
    const recDodo = {
      id: 6,
      descricao: 'Claro Flex Dodo',
      valorTotal: 19.99,
      diaCobranca: 6,
      participantes: [{ dono: '', valor: 19.99 }],
      ativo: true,
    };
    const recMorr = {
      id: 7,
      descricao: 'Claro Flex Morr',
      valorTotal: 19.99,
      diaCobranca: 25,
      participantes: [{ dono: 'Morr', valor: 19.99 }],
      ativo: true,
    };
    const l1 = {
      id: 6554,
      descricao: 'Claro Flex dia 06',
      valor: 19.99,
      parcelaatual: 11,
      totalparcelas: 99,
      dono: '',
      recorrenciaId: 6,
      venc: '2026-12-08',
    };
    const l2 = {
      id: 6583,
      descricao: 'Todo dia 24 - Claro Flex',
      valor: 19.99,
      parcelaatual: 12,
      totalparcelas: 99,
      dono: 'Morr',
      recorrenciaId: 7,
      venc: '2026-12-08',
    };
    const r = classificar(
      { id: 50, estabelecimento: 'CLARO FLEX.Clar', valor: 19.99, ocorrida_em: new Date(2026, 11, 6) },
      { lancamentos: [l1, l2], recorrencias: [recDodo, recMorr] }
    );
    expect(r).toBeNull();
  });

  test('parcela 10 sem prefixo em comum não casa com Amil Dental', () => {
    const recAmil = {
      id: 5,
      descricao: 'Amil Dental Lorenzo',
      valorTotal: 34.29,
      diaCobranca: 16,
      participantes: [{ dono: 'Morr', valor: 34.29 }],
      ativo: true,
    };
    const lancamento = {
      id: 6525,
      descricao: '16/04 Amil Dental (Lorenzo)',
      valor: 34.29,
      parcelaatual: 10,
      totalparcelas: 12,
      dono: 'Morr',
      recorrenciaId: null,
      venc: '2026-12-10',
    };
    const r = classificar(
      { id: 51, estabelecimento: 'Loja X Parc10', valor: 34.3, ocorrida_em: new Date(2026, 12, 10) },
      { lancamentos: [lancamento], recorrencias: [recAmil] }
    );
    expect(r).toBeNull();
  });

  test('lançamento já consumido por outra captura recorrente não classifica de novo', () => {
    const r = classificar(CAPTURA_YELLUM, {
      lancamentos: [LANC_YELLUM],
      recorrencias: [REC_SEGURO],
      lancamentosUsados: [6520],
    });
    expect(r).toBeNull();
  });

  test('recorrência sem lançamento no mês não esconde a captura', () => {
    const r = classificar(CAPTURA_YELLUM, { lancamentos: [], recorrencias: [REC_SEGURO] });
    expect(r).toBeNull();
  });

  test('lançamento de outro mês não serve', () => {
    const r = classificar(CAPTURA_YELLUM, {
      lancamentos: [{ ...LANC_YELLUM, venc: '2026-11-10' }],
      recorrencias: [REC_SEGURO],
    });
    expect(r).toBeNull();
  });
});

describe('classificarCaptura (I/O)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    capturas.listarLancamentosConsumidos.mockResolvedValue([]);
    capturas.marcarRecorrente.mockResolvedValue({ id: 40, status: 'recorrente', lancamento_id: 6520 });
    lancamentos.getLancamentosCartaoMes.mockResolvedValue([LANC_YELLUM]);
    recorrenciasRepo.listarRecorrencias.mockResolvedValue([REC_SEGURO]);
  });

  test('marca como recorrente com o lançamento encontrado', async () => {
    const r = await classificarCaptura(1, CAPTURA_YELLUM);
    expect(r).toMatchObject({ recorrente: true, lancamentoId: 6520 });
    expect(capturas.marcarRecorrente).toHaveBeenCalledWith(1, 40, 6520);
    expect(lancamentos.getLancamentosCartaoMes).toHaveBeenCalledWith(1, 12, 2026);
  });

  test('dry-run não grava', async () => {
    const r = await classificarCaptura(1, CAPTURA_YELLUM, { gravar: false });
    expect(r).toMatchObject({ lancamentoId: 6520 });
    expect(capturas.marcarRecorrente).not.toHaveBeenCalled();
  });

  test('guarda de consumo: UPDATE não afeta linha e não devolve classificação', async () => {
    capturas.marcarRecorrente.mockResolvedValue(null);
    const r = await classificarCaptura(1, CAPTURA_YELLUM);
    expect(r).toBeNull();
  });

  test('erro no banco não derruba a captura', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    lancamentos.getLancamentosCartaoMes.mockRejectedValue(new Error('db fora'));
    const r = await classificarCaptura(1, CAPTURA_YELLUM);
    expect(r).toBeNull();
    spy.mockRestore();
  });

  test('captura sem valor não consulta nada', async () => {
    await classificarCaptura(1, { id: 1, valor: null, ocorrida_em: new Date() });
    expect(lancamentos.getLancamentosCartaoMes).not.toHaveBeenCalled();
  });
});
