// ==============================================================================
// 🧪 notificacaoService — leitura da notificação de compra do Santander
// ==============================================================================
// As três primeiras amostras são notificações REAIS capturadas no Galaxy S23 do
// dono (25 e 26/11/2026). As duas últimas são variações defensivas: valor acima
// de mil e texto sem a palavra "aprovada".
// ==============================================================================

const notificacao = require('../../src/services/notificacaoService');

const AMOSTRAS = [
  {
    texto: 'Compra no cartão final 7089, de R$ 122,59, em 25/11/26, às 14:43, em BERZERK, aprovada.',
    esperado: { valor: 122.59, cartaoFinal: '7089', estabelecimento: 'BERZERK', dia: 25, mes: 11, hora: 14, minuto: 43 },
  },
  {
    texto: 'Compra no cartão final 7089, de R$ 197,52, em 26/11/26, às 18:51, em PostoRota239, aprovada.',
    esperado: { valor: 197.52, cartaoFinal: '7089', estabelecimento: 'PostoRota239', dia: 26, mes: 11, hora: 18, minuto: 51 },
  },
  {
    texto: 'Compra no cartão final 7089, de R$ 14,15, em 26/11/26, às 19:59, em PICPAY.DOUGLAS',
    esperado: { valor: 14.15, cartaoFinal: '7089', estabelecimento: 'PICPAY.DOUGLAS', dia: 26, mes: 11, hora: 19, minuto: 59 },
  },
  {
    texto: 'Compra no cartão final 7509, de R$ 1.234,56, em 01/12/26, às 09:05, em MERCADO LIVRE *LOJA, aprovada.',
    esperado: { valor: 1234.56, cartaoFinal: '7509', estabelecimento: 'MERCADO LIVRE *LOJA', dia: 1, mes: 12, hora: 9, minuto: 5 },
  },
  {
    texto: 'Compra aprovada no cartão final 7509 de R$ 89,90 em 03/12/26 às 20:10 em POSTO IPIRANGA',
    esperado: { valor: 89.9, cartaoFinal: '7509', estabelecimento: 'POSTO IPIRANGA', dia: 3, mes: 12, hora: 20, minuto: 10 },
  },
];

describe('parseNotificacao', () => {
  test.each(AMOSTRAS)('lê valor, cartão, data e estabelecimento: $texto', ({ texto, esperado }) => {
    const lido = notificacao.parseNotificacao({ titulo: 'Compra aprovada!', texto });

    expect(lido.erro).toBeNull();
    expect(lido.valor).toBe(esperado.valor);
    expect(lido.cartaoFinal).toBe(esperado.cartaoFinal);
    expect(lido.estabelecimento).toBe(esperado.estabelecimento);
    expect(lido.ocorridaEm.getDate()).toBe(esperado.dia);
    expect(lido.ocorridaEm.getMonth() + 1).toBe(esperado.mes);
    expect(lido.ocorridaEm.getFullYear()).toBe(2026);
    expect(lido.ocorridaEm.getHours()).toBe(esperado.hora);
    expect(lido.ocorridaEm.getMinutes()).toBe(esperado.minuto);
  });

  test('não estoura quando o texto vem sem valor: devolve erro e data de recebimento', () => {
    const lido = notificacao.parseNotificacao({
      titulo: 'Compra aprovada',
      texto: 'Compra aprovada no seu cartão. Confira no app.',
      recebidoEm: '2026-11-28T10:00:00.000Z',
    });

    expect(lido.valor).toBeNull();
    expect(lido.erro).toContain('valor');
    expect(lido.ocorridaEm).toBeInstanceOf(Date);
  });
});

describe('ehNotificacaoDeCompra', () => {
  test('aceita compra aprovada e compra no cartão', () => {
    expect(notificacao.ehNotificacaoDeCompra('Compra aprovada!', 'R$ 10,00')).toBe(true);
    expect(notificacao.ehNotificacaoDeCompra('', 'Compra no cartão final 7089')).toBe(true);
  });

  test('recusa aviso de fatura, oferta e saldo', () => {
    expect(notificacao.ehNotificacaoDeCompra('Sua fatura fechou', 'Vencimento em 10/12')).toBe(false);
    expect(notificacao.ehNotificacaoDeCompra('Oferta para você', 'Crédito pré-aprovado')).toBe(false);
  });
});

describe('montarDescricao', () => {
  test('usa o padrão do dono: DD/MM ESTABELECIMENTO (complemento)', () => {
    const data = new Date(2026, 10, 25, 14, 43);
    expect(notificacao.montarDescricao({ ocorridaEm: data, estabelecimento: 'BERZERK' })).toBe('25/11 BERZERK');
    expect(
      notificacao.montarDescricao({ ocorridaEm: data, estabelecimento: 'BERZERK', complemento: 'camisas' })
    ).toBe('25/11 BERZERK (camisas)');
  });

  test('sem estabelecimento, ainda devolve descrição válida', () => {
    const data = new Date(2026, 10, 26, 19, 59);
    expect(notificacao.montarDescricao({ ocorridaEm: data })).toBe('26/11');
  });
});

describe('interpretarResposta', () => {
  const donos = ['Mãe', 'Davi', 'Casa', 'Lorenzo'];

  test('primeira palavra como dono conhecido vira terceiro; resto é complemento', () => {
    expect(notificacao.interpretarResposta('Mãe mercado', donos)).toEqual({
      dono: 'Mãe',
      complemento: 'mercado',
      parcelas: null,
    });
  });

  test('aceita dono sem acento e devolve o nome canônico', () => {
    expect(notificacao.interpretarResposta('mae racao', donos)).toEqual({
      dono: 'Mãe',
      complemento: 'racao',
      parcelas: null,
    });
  });

  test('3x no fim vira parcelamento', () => {
    expect(notificacao.interpretarResposta('Davi 3x', donos)).toEqual({
      dono: 'Davi',
      complemento: '',
      parcelas: 3,
    });
  });

  test('dono desconhecido não é inventado: tudo vira complemento', () => {
    expect(notificacao.interpretarResposta('mercado da esquina', donos)).toEqual({
      dono: null,
      complemento: 'mercado da esquina',
      parcelas: null,
    });
  });

  test('texto vazio devolve tudo nulo', () => {
    expect(notificacao.interpretarResposta('', donos)).toEqual({ dono: null, complemento: '', parcelas: null });
  });
});

describe('dividirDonos (compra dividida)', () => {
  const donos = ['Casa', 'Mãe', 'Davi'];

  test('vírgula separa donos, com ou sem espaço', () => {
    expect(notificacao.dividirDonos('Eu,Casa', donos).donos).toEqual(['Eu', 'Casa']);
    expect(notificacao.dividirDonos('Eu, Casa', donos).donos).toEqual(['Eu', 'Casa']);
  });

  test('reconhece dono conhecido ignorando caixa e acento', () => {
    // "Eu" não está na lista de terceiros: vira NULL na inserção, não precisa canônico
    expect(notificacao.dividirDonos('casa,mae', donos).donos).toEqual(['Casa', 'Mãe']);
    expect(notificacao.dividirDonos('eu,mae', donos).donos).toEqual(['eu', 'Mãe']);
  });

  test('nome desconhecido é aceito como dono novo', () => {
    expect(notificacao.dividirDonos('Eu,João', donos).donos).toEqual(['Eu', 'João']);
  });

  test('nome repetido colapsa e segmento vazio é ignorado', () => {
    expect(notificacao.dividirDonos('Eu,eu,Casa,', donos).donos).toEqual(['Eu', 'Casa']);
  });

  test('vírgula não usa complemento', () => {
    expect(notificacao.dividirDonos('Eu,Casa', donos)).toEqual({ donos: ['Eu', 'Casa'], complemento: '', parcelas: null });
  });

  test('parcelas continuam sendo lidas no fim do texto', () => {
    expect(notificacao.dividirDonos('Eu,Casa 3x', donos)).toEqual({
      donos: ['Eu', 'Casa'],
      complemento: '',
      parcelas: 3,
    });
  });

  test('sem vírgula mantém a regra antiga (dono + complemento)', () => {
    expect(notificacao.dividirDonos('Mãe mercado 3x', donos)).toEqual({
      donos: ['Mãe'],
      complemento: 'mercado',
      parcelas: 3,
    });
  });

  test('texto vazio devolve lista vazia', () => {
    expect(notificacao.dividirDonos('', donos)).toEqual({ donos: [], complemento: '', parcelas: null });
  });
});
