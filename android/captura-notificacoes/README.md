# Captura de compras (app Android)

App pessoal que lê **só** a notificação de compra do banco, grava na fila local e
publica um aviso de "compra recebida" com um botão que abre o site. A
classificação (de quem é a compra) é feita na tela Pendentes do app web; o
celular não pergunta nem lança nada.

## O que ele faz e o que ele NÃO faz

- **Leitura da notificação**: lê **só** as notificações dos pacotes do banco
  escolhido na tela de ajustes (o filtro acontece antes de olhar o texto). O
  banco escolhido define os pacotes; o **destino é o dono do banco** e está no
  servidor: Santander lança em Dodo, Nubank lança em Vitoria. O app não escolhe
  usuário, só mostra "As compras deste banco vão para: X".
- Grava a compra em disco **antes** de qualquer chamada de rede.
- Sobe para `POST /api/v1/integracao/notificacao` com o token do aparelho.
- Busca bancos e donos em `GET /api/v1/integracao/notificacao/catalogo`.
- Mostra o aviso `Compra recebida` (valor, estabelecimento, data/hora e cartão final no corpo) depois que
  o servidor responde, porque é ele que tem o id da compra; o corpo e o botão padrão
  `Abrir site` abrem `/?entrada=1` no navegador (com sessão válida, cai direto
  na tela Pendentes).
- Não cria lançamento sozinho, não pergunta de quem é a compra, não lê o resto do
  celular, não guarda texto de outro app.

## Gerar o token do aparelho (uma vez, no servidor)

```bash
docker exec contas-a-pagar node src/scripts/criarDispositivo.js "Galaxy S23" 1
docker exec contas-a-pagar node src/scripts/criarDispositivo.js --listar
docker exec contas-a-pagar node src/scripts/criarDispositivo.js --revogar 1
```

O token aparece uma única vez e fica guardado só como hash.

## Build do APK

Requisitos: JDK 17, Android SDK (platform 35 + build-tools 36.1.0) e Gradle 8.13.

```bash
cd android/captura-notificacoes
gradle assembleDebug
# saída: app/build/outputs/apk/debug/app-debug.apk
```

Em host **aarch64** (esta VPS), o `aapt2` do Google é x86_64 e o build morre com
`exec format error`. Duas saídas:

1. `apt install android-sdk-build-tools` e apontar
   `android.aapt2FromMavenOverride=/usr/lib/android-sdk/build-tools/debian/aapt2`;
2. baixar os binários arm64 de `Commit451/android-arm-build-tools` e apontar o
   mesmo propriedade para `$ANDROID_HOME/build-tools/36.1.0/aapt2`.

O script de build usado nesta VPS fica em `/var/tmp/android-build/build-apk.sh`
(ele instala SDK, troca o aapt2 e compila).

## Instalar no celular

O app é instalado por arquivo, fora da Play Store:

1. copiar `app-debug.apk` para o celular e instalar (permitir instalação de
   fonte desconhecida);
2. Android 13+ exige liberar **configurações restritas** no app (App info >
   menu > Permitir configurações restritas) para conseguir dar acesso a
   notificações;
3. abrir o app, colar endereço do servidor e o token, salvar;
4. tocar em **Abrir acesso a notificações** e ligar o app;
5. tocar em **Testar conexão** (deve responder `conectado`);
6. em Samsung, tirar o app da otimização de bateria (Bateria > Sem restrições).

## Se parar de capturar

- A tela de ajustes mostra a última captura lida, a fila local e o último erro.
- A tela **Entrada** do app web mostra "captura parada há N dias" quando passa de
  48 h sem nada.
- Se nada aparecer: conferir em Ajustes > Notificações > Acesso a notificações se
  o app segue ligado (update do app pode derrubar o vínculo).
