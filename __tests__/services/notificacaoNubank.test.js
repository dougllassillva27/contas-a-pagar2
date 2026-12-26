// ==============================================================================
// 🧪 notificacaoService — banco Nubank (filtro e parse) + filtro Santander
// ==============================================================================
// Os textos do Nubank aqui são SINTÉTICOS, com a estrutura relatada em fóruns e
// reclamações públicas ("Compra de R$ X APROVADA em <loja>") até chegar a amostra
// real do aparelho da Vitoria. Nenhuma amostra pessoal entra em fixture.
// ==============================================================================

const notificacao = require('../../src/services/notificacaoService');

describe('filtro do Santander endurecido', () => {
  test('aceita compra no cartão e compra aprovada', () => {
    expect(notificacao.ehNotificacaoDeCompra('Compra aprovada!', 'de R$ 10,00')).toBe(true);
    expect(notificacao.ehNotificacaoDeCompra('', 'Compra no cartão final 7089')).toBe(true);
  });

  test('recusa aviso que só tem R$ (fatura, oferta, saldo)', () => {
    expect(notificacao.ehNotificacaoDeCompra('Sua fatura fechou', 'Valor total R$ 1.234,56')).toBe(false);
    expect(notificacao.ehNotificacaoDeCompra('Oferta para você', 'Crédito de R$ 5.000,00')).toBe(false);
  });
});

describe('filtro do Nubank', () => {
  test('aceita compra aprovada', () => {
    expect(
      notificacao.ehNotificacaoNubank('Nubank', 'Compra de R$ 8,99 APROVADA em Google playstore.')
    ).toBe(true);
    expect(
      notificacao.ehNotificacaoNubank('Compra aprovada', 'Compra de R$ 1.460,53 APROVADA em Magazine Luiza')
    ).toBe(true);
  });

  test('recusa compra reprovada, negada e estornada', () => {
    expect(notificacao.ehNotificacaoNubank('Nubank', 'Compra de R$ 89,99 REPROVADA em Kabum')).toBe(false);
    expect(notificacao.ehNotificacaoNubank('', 'Compra de R$ 20,00 negada em Loja X')).toBe(false);
    expect(notificacao.ehNotificacaoNubank('', 'Compra de R$ 20,00 estornada em Loja X')).toBe(false);
  });

  test('recusa o prompt de confirmação de compra', () => {
    expect(
      notificacao.ehNotificacaoNubank('Nubank', 'Você está fazendo uma compra de R$ 529,00?')
    ).toBe(false);
    expect(
      notificacao.ehNotificacaoNubank('Você está fazendo uma compra de R$ 529,00?', 'Para continuar, abra o App')
    ).toBe(false);
  });

  test('recusa fatura, Pix e oferta', () => {
    expect(notificacao.ehNotificacaoNubank('Nubank', 'Sua fatura fechou. Valor R$ 1.200,00')).toBe(false);
    expect(notificacao.ehNotificacaoNubank('Nubank', 'Pix de R$ 50,00 recebido')).toBe(false);
    expect(notificacao.ehNotificacaoNubank('Nubank', 'Oferta de crédito de R$ 10.000,00')).toBe(false);
  });

  test('aceita o formato real do crédito e recusa o do débito', () => {
    expect(
      notificacao.ehNotificacaoNubank(
        'Compra no crédito aprovada',
        'Compra de R$ 10,97 APROVADA em FARMACIA EXEMPLO para o cartão com final 1234.'
      )
    ).toBe(true);
    expect(
      notificacao.ehNotificacaoNubank('Compra no débito aprovada', 'Compra de R$ 2,82 em BAZAR EXEMPLO')
    ).toBe(false);
    expect(
      notificacao.ehNotificacaoNubank('Compra no débito aprovada', 'Compra de R$ 2,82 APROVADA em BAZAR EXEMPLO')
    ).toBe(false);
  });
});

describe('parseNotificacaoNubank', () => {
  test('lê valor e estabelecimento do formato aprovada em', () => {
    const lido = notificacao.parseNotificacaoNubank({
      titulo: 'Nubank',
      texto: 'Compra de R$ 8,99 APROVADA em Google playstore.',
    });
    expect(lido.erro).toBeNull();
    expect(lido.valor).toBe(8.99);
    expect(lido.estabelecimento).toBe('Google playstore');
    expect(lido.cartaoFinal).toBeNull();
    expect(lido.ocorridaEm).toBeInstanceOf(Date);
  });

  test('lê valor acima de mil com separador de milhar', () => {
    const lido = notificacao.parseNotificacaoNubank({
      titulo: '',
      texto: 'Compra de R$ 1.460,53 APROVADA em Magazine Luiza',
    });
    expect(lido.valor).toBe(1460.53);
    expect(lido.estabelecimento).toBe('Magazine Luiza');
  });

  test('sem data no texto usa a hora do servidor (não o relógio do aparelho)', () => {
    const antes = Date.now();
    const lido = notificacao.parseNotificacaoNubank({
      titulo: 'Nubank',
      texto: 'Compra de R$ 20,00 APROVADA em Padaria',
      recebidoEm: '2020-01-01T03:00:00.000Z',
    });
    const depois = Date.now();
    expect(lido.ocorridaEm.getTime()).toBeGreaterThanOrEqual(antes - 1000);
    expect(lido.ocorridaEm.getTime()).toBeLessThanOrEqual(depois + 1000);
  });

  test('se o texto trouxer data/hora, usa a do texto', () => {
    const lido = notificacao.parseNotificacaoNubank({
      titulo: '',
      texto: 'Compra de R$ 30,00 APROVADA em Loja X em 03/12/26 às 20:10',
    });
    expect(lido.ocorridaEm.getDate()).toBe(3);
    expect(lido.ocorridaEm.getMonth() + 1).toBe(12);
    expect(lido.ocorridaEm.getHours()).toBe(20);
  });

  test('texto sem valor devolve erro de valor sem estourar', () => {
    const lido = notificacao.parseNotificacaoNubank({
      titulo: 'Nubank',
      texto: 'Compra de R$ aprovada em Loja X',
    });
    expect(lido.valor).toBeNull();
    expect(lido.erro).toContain('valor');
  });

  test('formato real do crédito: tira o final do cartão do estabelecimento e lê o final', () => {
    const lido = notificacao.parseNotificacaoNubank({
      titulo: 'Compra no crédito aprovada',
      texto: 'Compra de R$ 10,97 APROVADA em FARMACIA EXEMPLO para o cartão com final 1234.',
    });
    expect(lido.erro).toBeNull();
    expect(lido.valor).toBe(10.97);
    expect(lido.estabelecimento).toBe('FARMACIA EXEMPLO');
    expect(lido.cartaoFinal).toBe('1234');
  });
});
