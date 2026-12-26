// ==============================================================================
// 🧪 pacotesNotificacao - registro banco -> pacote Android -> dono
// ==============================================================================

jest.mock('../../src/config/db', () => ({
  query: jest.fn(),
}));

const db = require('../../src/config/db');
const pacotes = require('../../src/services/pacotesNotificacao');

describe('registro de bancos', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    pacotes.limparCacheUsuarios();
  });

  test('união dos pacotes inclui Santander e Nubank', () => {
    const lista = pacotes.pacotesPermitidos();
    expect(lista).toContain('com.santander.app');
    expect(lista).toContain('br.com.santander.way');
    expect(lista).toContain('com.nu.production');
  });

  test('resolve banco pela fonte Android', () => {
    expect(pacotes.pacoteDaFonte('com.santander.app').id).toBe('santander');
    expect(pacotes.pacoteDaFonte('com.nu.production').id).toBe('nubank');
    expect(pacotes.pacoteDaFonte('com.whatsapp')).toBeNull();
  });

  test('resolve banco por id (usado no catálogo e em pendentes)', () => {
    expect(pacotes.pacotePorId('nubank').nome).toBe('Nubank');
    expect(pacotes.pacotePorId('santander').nome).toBe('Santander');
    expect(pacotes.pacotePorId('itau')).toBeNull();
  });

  test('catálogo público não expõe parser nem login', () => {
    const lista = pacotes.listarPacotes();
    for (const item of lista) {
      expect(Object.keys(item).sort()).toEqual(['id', 'nome', 'pacotes']);
    }
  });

  test('dono do banco vem da tabela de usuários pelo login', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: 2, nome: 'Vitoria' }] });
    const dono = await pacotes.usuarioDoPacote(pacotes.pacotePorId('nubank'));
    expect(dono).toEqual({ id: 2, nome: 'Vitoria' });
    expect(String(db.query.mock.calls[0][0])).toContain('WHERE login = $1');
    expect(db.query.mock.calls[0][1]).toEqual(['vitoria']);
  });

  test('login inexistente devolve null (configuração quebrada)', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    expect(await pacotes.usuarioDoPacote(pacotes.pacotePorId('nubank'))).toBeNull();
  });
});
