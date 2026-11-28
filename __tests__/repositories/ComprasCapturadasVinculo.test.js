// ==============================================================================
// 🧪 TESTES — vínculo da compra capturada com lançamento existente
// Pedágio/estacionamento repetem loja e valor no mesmo dia e são compras
// DIFERENTES: só vincula quando o lançamento nasceu de captura do mesmo horário.
// ==============================================================================

jest.mock('../../src/config/db', () => ({ query: jest.fn(), queryDireto: jest.fn() }));

const db = require('../../src/config/db');
const { buscarEquivalenteParaVinculo } = require('../../src/repositories/ComprasCapturadasRepository');

// Componentes locais: mesmo referencial do parser de notificação e do
// timestamp sem fuso do Postgres, independente do TZ do processo.
const QUANDO = new Date(2026, 10, 28, 11, 34);

function linha(over) {
  return {
    id: 1,
    valor: 6.9,
    descricao: '28/11 VIASUL ((Prova Lajeado ida))',
    captura_id: 4,
    captura_ocorrida_em: '2026-11-28 07:03:00',
    ...over,
  };
}

describe('buscarEquivalenteParaVinculo', () => {
  beforeEach(() => jest.clearAllMocks());

  test('não vincula compra repetida no mesmo dia em horário diferente', async () => {
    db.query.mockResolvedValue({ rows: [linha({})] });
    const achado = await buscarEquivalenteParaVinculo(1, {
      valor: 6.9,
      ocorridaEm: QUANDO,
      estabelecimento: 'VIASUL',
    });
    expect(achado).toBeNull();
  });

  test('vincula quando a notificação foi republicada (mesmo minuto)', async () => {
    db.query.mockResolvedValue({ rows: [linha({ captura_ocorrida_em: '2026-11-28 11:34:00' })] });
    const achado = await buscarEquivalenteParaVinculo(1, {
      valor: 6.9,
      ocorridaEm: QUANDO,
      estabelecimento: 'VIASUL',
    });
    expect(achado).not.toBeNull();
    expect(achado.id).toBe(1);
  });

  test('lançamento manual (sem captura) continua sendo vinculado', async () => {
    db.query.mockResolvedValue({ rows: [linha({ captura_id: null, captura_ocorrida_em: null })] });
    const achado = await buscarEquivalenteParaVinculo(1, {
      valor: 6.9,
      ocorridaEm: QUANDO,
      estabelecimento: 'VIASUL',
    });
    expect(achado).not.toBeNull();
  });

  test('escolhe entre vários o candidato do mesmo horário', async () => {
    db.query.mockResolvedValue({
      rows: [
        linha({ id: 10, captura_ocorrida_em: '2026-11-28 07:03:00' }),
        linha({ id: 11, captura_ocorrida_em: '2026-11-28 11:34:00' }),
      ],
    });
    const achado = await buscarEquivalenteParaVinculo(1, {
      valor: 6.9,
      ocorridaEm: QUANDO,
      estabelecimento: 'VIASUL',
    });
    expect(achado.id).toBe(11);
  });
});
