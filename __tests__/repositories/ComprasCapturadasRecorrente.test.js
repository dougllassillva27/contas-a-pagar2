// ==============================================================================
// 🧪 ComprasCapturadasRepository — status recorrente e devolução à fila
// ==============================================================================

jest.mock('../../src/config/db', () => ({ query: jest.fn() }));

const db = require('../../src/config/db');
const repo = require('../../src/repositories/ComprasCapturadasRepository');

beforeEach(() => jest.clearAllMocks());

describe('listar', () => {
  test('sem filtro, só traz status abertos (recorrente fica de fora)', async () => {
    db.query.mockResolvedValue({ rows: [] });
    await repo.listar(1);
    const [sql, params] = db.query.mock.calls[0];
    expect(params[1]).toEqual(['pendente', 'sem_valor']);
    expect(sql).toContain('LEFT JOIN Lancamentos');
  });

  test('status recorrente traz a descrição e o valor do lançamento vinculado', async () => {
    db.query.mockResolvedValue({ rows: [] });
    await repo.listar(1, { status: 'recorrente' });
    const [sql, params] = db.query.mock.calls[0];
    expect(params[1]).toEqual(['recorrente']);
    expect(sql).toContain('lancamento_descricao');
    expect(sql).toContain('lancamento_valor');
  });
});

describe('marcarRecorrente', () => {
  test('grava status recorrente com guarda de status aberto e de consumo 1:1', async () => {
    db.query.mockResolvedValue({ rows: [{ id: 7, status: 'recorrente', lancamento_id: 6520 }] });
    const r = await repo.marcarRecorrente(1, 7, 6520);
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('NOT EXISTS');
    expect(params).toEqual([7, 1, 'recorrente', 6520, ['pendente', 'sem_valor']]);
    expect(r.status).toBe('recorrente');
  });

  test('devolve null quando a guarda não casa', async () => {
    db.query.mockResolvedValue({ rows: [] });
    expect(await repo.marcarRecorrente(1, 7, 6520)).toBeNull();
  });
});

describe('restaurar', () => {
  test('aceita ignorada e recorrente e limpa o vínculo', async () => {
    db.query.mockResolvedValue({ rows: [{ id: 7, status: 'pendente' }] });
    await repo.restaurar(1, 7);
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('lancamento_id = NULL');
    expect(params[3]).toEqual(['ignorada', 'recorrente']);
  });

  test('confirmada não volta (query devolve vazio)', async () => {
    db.query.mockResolvedValue({ rows: [] });
    expect(await repo.restaurar(1, 7)).toBeNull();
  });
});

describe('listarLancamentosConsumidos', () => {
  test('devolve ids numéricos dos lançamentos já usados por capturas recorrentes', async () => {
    db.query.mockResolvedValue({ rows: [{ lancamento_id: '6520' }, { lancamento_id: 6548 }] });
    const ids = await repo.listarLancamentosConsumidos(1);
    expect(ids).toEqual([6520, 6548]);
  });
});
