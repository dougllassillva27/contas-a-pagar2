# Rateio de compra capturada: vários donos no campo livre

Status: **implementado (abordagem A)** · Data: 02/12/2026

## 1. Entendimento (confirmado pelo Douglas)

- Hoje a classificação da compra capturada aceita **um** dono. Na tela Pendentes, `Eu,Casa` vira o
  nome literal `Eu,Casa` (`public/js/modules/entrada.js:269-275`). Na notificação, o ✎ manda texto
  livre para `interpretarResposta`, que reconhece um doador só: `Eu,Casa` não bate com nenhum dono
  conhecido e o texto inteiro cai no complemento (`src/services/notificacaoService.js:108-133`).
- O que ele quer: **N lançamentos, um por dono, com o valor dividido igualmente** (R$ 100 em
  `Eu,Casa` = R$ 50 para cada).
- Parcelas: **2 lançamentos com 3 parcelas cada** (não 6 lançamentos de uma parcela).
- Entrada: **só pelo campo livre**. As pílulas continuam preenchendo um nome só.

## 2. Regra de entrada (parsing)

Uma função nova no serviço de notificação, usada pelos dois clientes:

```
dividirDonos(texto, donosConhecidos) -> { donos: string[], complemento: string, parcelas: number|null }
```

1. Extrai o sufixo de parcelas (`... 3x`) igual a hoje, antes de tudo.
2. **Se o resto tem vírgula**: cada segmento separado por vírgula é um dono. Sem complemento nesse
   caminho (na web ele vem do campo "(Descrição)"; na notificação, texto com vírgula é só donos).
3. **Sem vírgula**: comportamento atual intacto (primeira palavra reconhecida = dono, resto =
   complemento). O caso `Mãe mercado 3x` continua funcionando.
4. Nome comparado sem acento e sem caixa contra os donos conhecidos, mas **nome desconhecido é
   aceito** (igual ao campo livre de hoje).
5. Nomes repetidos são colapsados (`Eu,eu` = um dono). Segmento vazio é ignorado (`Eu,` = `Eu`).
6. Mais de 5 donos: erro claro, não rateio de compra.

## 3. Divisão do valor

`dividirValor(valor, n)` em centavos: `base = floor(centavos / n)` e os centavos que sobram vão para
os primeiros. A soma **fecha exatamente** com o valor da captura, que é o que o rateio da
conciliação exige (regra 4 do motor: a soma das partes precisa bater).

Exemplos: 100,00 em 2 = 50,00 + 50,00. 100,00 em 3 = 33,34 + 33,33 + 33,33. 0,10 em 3 = 0,04 + 0,03 + 0,03.

## 4. Inserts e dedupe (abordagem A)

Em `comprasCapturadasService.confirmar`, depois de resolver valor, descrição e parcelas:

1. Resolve `donos` pelo parsing da §2. **Com um dono, o caminho atual roda sem nenhuma mudança**
   (zero regressão).
2. Com 2+ donos, para cada metade:
   - busca equivalente (`buscarEquivalenteParaVinculo`) **excluindo** os lançamentos criados por esta
     mesma confirmação e **excluindo** lançamentos cujo `captura_id` é esta captura;
   - achou: reaproveita esse lançamento (mesma proteção de hoje contra duplicar compra já lançada);
   - não achou: insere com `nomeTerceiro = dono` (Eu vira NULL, como já é) e `parcelaAtual 1 /
     totalParcelas N`.
3. `marcarConfirmada(id, primeiroLancamentoId)` **uma vez**, no fim. A resposta ganha
   `lancamentos: [{ id, valor, dono }]` além dos campos de hoje.

Atomicidade: o repo não tem transação (`src/config/db.js` só comenta sobre o Neon). Duas opções:

- **(i) INSERT único com N linhas** (`addLancamentosComId`), `Ordem` calculada com
  `MAX(Ordem) + row_number()`. Atômico por natureza, sem código de limpeza. Custo: SQL novo no
  repositório.
- **(ii) N inserts sequenciais** com `DELETE` compensatório das metades já criadas se uma falhar.
  Simples, mas deixa janela de erro parcial.

Recomendo (i): o problema de "metade órfã" some de graça.

## 5. Bordas

| Caso | Comportamento |
|---|---|
| Um dono só | caminho atual, sem alteração |
| Valor que não divide | centavos distribuídos, soma exata (§3) |
| Dono repetido | colapsa em um |
| Segmento vazio (`Eu,`) | ignorado |
| Mais de 5 donos | erro 400 com mensagem clara |
| Captura sem valor lido | o front já exige digitar o valor antes de lançar; se vier nulo, erro antes de dividir |
| Complemento vindo da notificação | aplica a mesma descrição em todas as metades |
| parcelas > 1 | cada dono recebe `parcelaAtual 1 / totalParcelas N` |

## 6. Testes

- Unidade `dividirDonos`: vírgula com e sem espaço, nome desconhecido, repetido, vazio, 6 nomes,
  texto sem vírgula (regressão do `Mãe mercado 3x`).
- Unidade `dividirValor`: 100 em 2, 100 em 3, 0,10 em 3, valor negativo (estorno).
- Serviço: split em 2 cria dois lançamentos 50/50 com donos `null` e `Casa`; split não vincula a
  segunda metade à primeira; split de compra já lançada à mão reaproveita em vez de duplicar; um dono
  só continua idêntico ao de hoje (mesma resposta, mesmos efeitos).

## 7. Riscos e limitações aceitas

- **`compras_capturadas.lancamento_id` é 1:1**: a captura aponta para a primeira metade. As outras
  nascem sem vínculo. Apagar a primeira deixa a captura apontando para um id inexistente (é o
  comportamento de hoje em qualquer exclusão; não piora, mas fica visível no split).
- **Texto com vírgula na notificação não aceita complemento** na mesma mensagem. Limitação da §2,
  documentada na tela de ajuda do app.
- Se o valor da captura não for o valor real da compra (parcial), o split divide o valor errado; a
  conciliação acusa depois, como já faria sem split.

## 8. Decision Log

| # | Decisão | Alternativas | Racional |
|---|---|---|---|
| D1 | N lançamentos com divisão igual | valor por pessoa (rateio de recorrência), um lançamento com dois nomes | escolha do Douglas: "compra de R$ 100 em Eu,Casa vira Eu R$ 50 e Casa R$ 50" |
| D2 | Split no servidor, em `confirmar` | no cliente com array `terceiros` | web e notificação passam pelo mesmo ponto; um cliente só deixaria o ✎ de fora |
| D3 | Dedupe por metade, com exclusão da própria captura | insert direto sem dedupe | mantém a proteção contra duplicar compra já lançada; o insert direto duplicaria |
| D4 | Vírgula como separador | espaço (`Eu Casa`), pílulas acumulativas | espaço colide com a sintaxe atual da notificação (`Mãe mercado 3x`); pílula é só preenchimento |
| D5 | INSERT único com N linhas | N inserts + delete compensatório | atomicidade sem transação; evita metade órfã |
| D6 | Parcelas: 2 lançamentos de 3 parcelas | 6 lançamentos de 1 parcela | escolha do Douglas |
| D7 | Limite de 5 donos | sem limite | acima disso é rateio de recorrência, não compra |
| D8 | Vínculo captura→lançamento fica 1:1 | coluna nova / tabela de vínculo | fora do escopo pedido; limitação registrada na §7 |

## 9. Pergunta em aberto

Qual abordagem: **A** (dedupe por metade, recomendada), **B** (split sem dedupe, mais simples e pode
duplicar) ou **C** (split no cliente, notificação fica sem)? -> **A**, escolhida pelo Douglas.

## 10. Implementação (02/12/2026)

- `src/services/notificacaoService.js`: `dividirDonos(texto, donosConhecidos)`, usada pelos dois
  clientes. Sem vírgula delega para `interpretarResposta` (regra antiga intacta).
- `src/services/comprasCapturadasService.js`: `dividirValor` (centavos distribuídos, soma exata),
  `confirmarDividida` (reserva equivalentes antes de inserir, um lançamento por dono, `marcarConfirmada`
  uma vez com o primeiro id) e o desvio no `confirmar` quando há 2 a 5 donos.
- `src/repositories/LancamentoRepository.js`: `addLancamentosComId`, N inserts dentro de uma
  transação, devolvendo os ids na ordem. A transação substitui o INSERT único da §4(i): mesma
  atomicidade, no padrão que o arquivo já usava (`addLancamentosBulk`).
- Sem mudança no front: o campo livre já manda o texto cru em `terceiro`.

Verificado:

- `dividirDonos('Eu,Casa')` -> `['Eu','Casa']`; `('eu, mae')` -> `['eu','Mãe']`;
  `('Mãe mercado 3x')` -> dono `Mãe`, complemento `mercado`, 3 parcelas.
- `dividirValor(100,3)` -> `[33.34, 33.33, 33.33]`; `(0.1,3)` -> `[0.04, 0.03, 0.03]`.
- `addLancamentosComId` executado no banco real com 2 linhas de teste (R$ 0,01, "TESTE RATEIO"):
  ids na ordem, `NomeTerceiro` NULL para "Eu" e `Casa` para o outro, `ParcelaAtual 1 /
  TotalParcelas 3`, `MesVencimento 12 / AnoVencimento 2026`, `Ordem` sequencial. As duas linhas foram
  apagadas em seguida (`sobras de teste: 0`).
- Suíte: 445 testes passando (19 novos).

Pendência de aceite: o primeiro split real é do Douglas, na tela Pendentes (`Eu,Casa`), e a
conciliação deve casar a cobrança do banco com os dois lançamentos pela regra de rateio.

