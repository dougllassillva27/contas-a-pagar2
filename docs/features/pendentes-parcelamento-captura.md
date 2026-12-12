# Parcelamento da compra capturada: o seletor `4x` divide o valor

Status: **implementado** · Data: 08/12/2026

## 1. Entendimento (confirmado pelo Douglas)

- A notificação do Santander traz o **valor cheio** da compra (R$ 168,32 numa compra em 4x). Ele quer
  que o Pendentes lance **a parcela do mês** (R$ 42,08), como ele já faz pelo bot mandando
  `Parcelar em 4x - só o mês corrente`.
- O seletor de parcelas **já existia** na linha (`Única, 2x, 3x, 4x, 5x, 6x, 10x, 12x`) e já mandava
  `parcelas` para o servidor. O defeito não era faltar controle: era o servidor marcar
  `parcelaAtual 1 / totalParcelas 4` e **manter o valor cheio**.
- Efeito do defeito, se alguém usasse: o mês nascia 4x inflado (`SUM(Valor)` cru no painel) e a cópia
  mensal replicava R$ 168,32 por mais três meses. Medido em 08/12/2026: **0 lançamentos parcelados
  vieram de captura** (`compras_capturadas.lancamento_id` × `lancamentos.totalparcelas` entre 2 e 48),
  ou seja, o caminho nunca foi exercitado.
- Decisão dele: **escolho 4x, a linha mostra "168,32 em 4x de R$ 42,08" e o lançamento nasce com
  42,08 (parcela 1 de 4). Um gesto, igual ao bot.** Sem campo novo, sem tela de confirmação.

## 2. Convenção que já existia (não inventada aqui)

O app guarda **o valor da parcela** em cada lançamento, nunca o total da compra:

- `lancamentos` de cartão parcelado no banco de produção têm valor por parcela (medido: 2x a 12x com
  valores entre R$ 10,00 e R$ 357,68 por linha);
- `copyMonth` copia a linha do mês seguinte **incrementando `ParcelaAtual` e mantendo o valor**;
- o bot `/contas` (`Parcelar em Nx`) manda `valor = total ÷ N` com `parcelaAtual 1 / totalParcelas N`;
- o painel e a conciliação somam `SUM(Valor)` sem dividir nada.

Qualquer solução que guardasse o total e dividisse só na tela quebraria os três pontos acima.

## 3. O que mudou

### Servidor (`src/services/comprasCapturadasService.js`)

Depois de resolver `valor`, `descricao` e `parcelas`:

```js
const partesParcela = parcelas ? dividirValor(valor, parcelas) : null;
if (partesParcela && partesParcela.some((parte) => parte <= 0)) throw ...('valor_parcela_invalido');
const valorLancamento = partesParcela ? partesParcela[0] : valor;
```

- `dividirValor` é a mesma função do rateio: centavos em inteiro, sobra para as primeiras parcelas.
- **Sem `parcelas`, `valorLancamento === valor`** e o caminho antigo roda inteiro.
- O rateio (`Eu,Mãe`) recebe `valor = valorLancamento` e reparte entre os donos, então
  `Eu,Mãe` + `4x` em R$ 168,32 vira duas linhas de R$ 21,04 (`parcelaAtual 1/4`). Antes o rateio
  gravava o valor da parte **sem dividir por N**, o mesmo defeito.
- A resposta ganhou `valorCompra` (o total da captura) ao lado de `valor` (o da parcela), porque a
  captura continua com o valor cheio e quem fecha a fila por valor precisa do total.
- Guarda nova: se alguma parcela sairia R$ 0,00 (compra de centavos em muitas parcelas), erro
  `valor_parcela_invalido` e a captura volta para pendente pelo `catch` existente.
- `marcarConfirmada(id, lancamentoId)` segue fechando a captura **por id**, então o valor dividido não
  atrapalha o fecho (diferente do caminho do bot, que casa por valor e precisa de `--valor-compra`).

### Front (`public/js/modules/entrada.js` + `public/css/style.css`)

- O valor cheio da captura continua escrito; embaixo dele aparece o selo em azul:
  - divisão exata: `4x de R$ 42,08`;
  - com sobra de centavos: `3x · 1ª de R$ 33,34` (o valor que o lançamento do mês leva).
- O selo recalcula ao trocar o seletor e, nas linhas sem valor lido (`sem_valor`), ao digitar no campo.
  Voltar para `Única` esconde o selo.
- Markup: `.entrada-valor-bloco` (coluna, valor em cima e selo embaixo) envolve o valor. No celular ele
  é o item do grid que fica ao lado do nome (`.entrada-dir` é `display: contents`).
- `dividirValor` e `textoParcelas` são espelho da regra do servidor: só exibição, a verdade é o
  lançamento gravado.
- Correção que veio junto (08/12/2026): nenhum `<select>` do app estilizava as `<option>`, e no
  Windows o Chrome desenha a lista com o tema do sistema e herda o texto branco do select - a lista do
  seletor de parcelas aparecia em branco no PC (só a opção realçada em azul). `select { color-scheme:
  dark }` + `select option { background-color: var(--bg-input); color: var(--text-primary) }` resolve
  para todos os selects do app, não só este.

## 4. Medição de layout (harness, CSS real, DOM real)

Mesmo markup que o módulo renderiza, `style.css` de produção, iframe do tamanho do aparelho. Antes
(`base`, sem selo) × depois (`novo`, com seletor em 4x/3x):

| viewport | nome (base → novo) | altura da linha (base → novo) | estoura horizontal |
|---|---|---|---|
| 360 | 171 → 152 | 165 → 183 | não |
| 375 | 184 → 166 | 165 → 165 | não |
| 390 | 197 → 179 | 165 → 165 | não |
| 414 | 219 → 200 | 165 → 165 | não |
| 620 | 403 → 384 | 129 → 129 | não |
| 768 | 138 → 138 | 128 → 144 | não |
| 1024 | 184 → 184 | 128 → 144 | não |
| 1440 | 231 → 231 | 85 → 101 | não |

No celular o nome perde até 19px (a coluna do valor passa a medir o selo, 105px, em vez do valor,
86px) e **não colapsa**: o piso continua sendo o texto, nunca zero. No desktop o nome não muda e a
linha cresce 16px, o preço da segunda linha com o selo.

## 5. Log de decisões

| Decisão | Alternativa descartada | Por quê |
|---|---|---|
| Dividir no lançamento (guardar a parcela) | Guardar o total e dividir na exibição | O app, a cópia mensal e a conciliação somam `SUM(Valor)`; dividir na tela quebraria os três |
| Reaproveitar `dividirValor` | Arredondamento novo só para parcelas | Duas regras de centavo no mesmo serviço divergem na primeira manutenção |
| Selo ao lado do valor | Campo editável do valor da parcela | Escolha dele ("lançar já divide"). Notificação que já traz a parcela se lança como `Única` |
| Corrigir também o rateio + parcelas | Deixar o rateio como estava | Mesma classe de defeito, uma linha de código; deixar seria armar a próxima compra dividida |
| Erro em parcela de R$ 0,00 | Gravar e deixar a cópia gerar linhas vazias | Parcela zero polui a fatura e o motor de conciliação |
| `valorCompra` na resposta | Sobrescrever `valor` | A captura mantém o total; quem fecha fila por valor precisa dele |

## 6. Limitação conhecida

Quando o total não divide exato, a cópia mensal replica o valor da 1ª parcela em todas as seguintes,
então o total das N parcelas pode sobrar ou faltar 1 centavo. É o mesmo comportamento do bot hoje
(ele avisa no relatório) e não vale complicar `copyMonth` por causa disso.

## 7. Testes

`__tests__/services/comprasCapturadasService.test.js` (15 casos): 168,32 em 4x → 42,08 com `1/4`;
100,00 em 3x → 33,34 na 1ª; `Casa 3x` digitado no celular divide igual; rateio de 2 donos em 3x →
16,67 cada; valor pequeno demais recusado e captura devolvida à fila; e a regressão de sempre (sem
parcelas, nome composto literal, caminho de um dono intocado).
