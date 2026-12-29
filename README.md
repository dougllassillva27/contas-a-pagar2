<div align="center">

# 💸 Gestão Financeira Pessoal (Micro SaaS Edition)

[![Node.js](https://img.shields.io/badge/Node.js-18+-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Neon.tech-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)](https://neon.tech/)
[![Express](https://img.shields.io/badge/Express-5.x-000000?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
[![Jest](https://img.shields.io/badge/Jest-30.x-C21325?style=for-the-badge&logo=jest&logoColor=white)](https://jestjs.io/)

Sistema web robusto, PWA-Ready e focado em altíssima performance para controle de contas a pagar, gestão de cartões de crédito em lote, organização financeira familiar distribuída e operação em formato **Micro SaaS**.

Migrado para a nuvem utilizando **PostgreSQL**, com deploy em **Render** e banco hospedado no **Neon**, permitindo acesso via celular ou desktop de qualquer lugar, com isolamento por usuário, onboarding guiado e regras declarativas de sincronização.

</div>

---

## 📖 Sobre o Projeto

Este projeto nasceu para substituir planilhas complexas por uma interface visual, intuitiva e focada em **Contas a Pagar**.

Permite:

- Controle financeiro pessoal mensal
- Separação de gastos de terceiros (familiares que utilizam o mesmo cartão)
- Organização por prioridade (ordem customizável)
- Comparação de fatura real vs sistema
- Sincronização e espelhamento automático entre contas
- Cadastro autônomo de usuários via `/signup`
- Onboarding guiado para configuração inicial
- Regras dinâmicas de sincronização e divisão usando JSONB
- Divisão manual de contas entre terceiros via menu de contexto

Originalmente desenvolvido em SQL Server local, foi modernizado para PostgreSQL, arquitetura cloud e posteriormente consolidado como uma base **Micro SaaS**, com criação autônoma de usuários, isolamento de dados por `UsuarioId` e motor de regras configurável.

---

## 🚀 Funcionalidades Principais

### 🧑‍💻 Gestão de Identidade & Acesso

- **Sign Up Autônomo** - rota `/signup` funcional para criação de novos usuários sem intervenção manual no banco de dados.
- **Login Seguro** - senhas protegidas com `bcrypt` usando 10 rounds.
- **Sessão Persistente** - autenticação com tokens seguros para manter o usuário conectado com controle de expiração.
- **Isolamento Multiusuário** - filtro rigoroso por `UsuarioId` em repositories, rotas e consultas para evitar vazamento de dados entre contas.

---

### 🧭 Onboarding & Setup Guiado

- **Wizard de Boas-vindas** - modal multi-step automático para novos usuários.
- **Setup Inicial Rápido** - configuração de parceiro principal e regras de divisão "Casa" em poucos passos.
- **Progresso Persistente** - controle do onboarding via flag `onboarding_completed` no banco de dados.
- **Experiência SaaS** - reduz fricção de entrada e elimina configuração manual para novos usuários.

---

### 📊 Dashboard & Controle

- **Visão Geral**
  - Total de Rendas (com modo privacidade 👁️)
  - Total de Contas
  - Falta Pagar
  - Saldo Previsto
- **Contas Fixas**
  - Água
  - Luz
  - Internet
  - Outras recorrentes
- **Cartão de Crédito**
  - Controle com parcelamento (`01/10`)
  - Controle por mês
  - Separação por pessoa
- **Gestão de Terceiros**
  - **Painel Centralizado (`/terceiros`)**: Área administrativa exclusiva (protegida por autenticação) para visualizar o total de gastos de cada pessoa e gerenciar o compartilhamento de links públicos de forma ágil.
  - **Notificador WhatsApp**: Disparo semi-automático de links com mensagens padronizadas diretamente para o aplicativo do destinatário.
  - **Templates Dinâmicos**: Personalize a mensagem global no próprio painel utilizando variáveis mágicas (`{nome_terceiro}`, `{mes}`, `{ano}`, `{link}`).
  - **Agenda de Contatos**: Persistência automática dos números de telefone (+55) de cada terceiro no banco de dados para envios com 1 clique.
- **Divisão de Contas**
  - Divida qualquer conta existente entre múltiplos terceiros via menu de contexto (botão direito).
  - Criação automática de lançamentos proporcionais com atualização instantânea dos cards na dashboard (soft refresh).
- **Bloco de Notas Avançado**
  - Abas para anotações Mensais e Globais (atemporais)
  - Suporte a Markdown básico e Checklists interativos salvos em nuvem

---

### 🌐 Portal de Terceiros (Acesso Público)

- **URL Inteligente e Direta** - cada terceiro acessa suas próprias contas via link único já contextualizado com o mês e ano ativos (ex: `/contas/1/Mae?month=3&year=2026`).
- **Isolamento de Dados** - garante que terceiros com o mesmo nome em contas de usuários diferentes não tenham seus dados misturados.
- **Sem necessidade de login** - acesso 100% público e _read-only_ (somente leitura) para o cliente final.
- **Navegação Histórica** - botões Anterior / Próximo para consultar faturas passadas.
- **Compartilhamento Descomplicado** - links gerados pelo administrador via tela de gestão de terceiros (com atalho direto de envio pro WhatsApp) ou menu de contexto.
- **Privacidade e SEO** - meta tags `noindex, nofollow` impedem indexação por buscadores (Google, Bing).
- **Mobile-first** - interface totalmente responsiva com design dark mode imersivo.

---

### 🤖 Bot do Telegram

- **Lançamentos via chat** - registre contas direto pelo Telegram
- **Conversa interativa** - o bot pergunta campo por campo
- **Botões inline** - selecione usuário e tipo com um toque
- **UX Minimalista** - Respostas consolidadas na mesma linha (in-place) mantendo o histórico de chat super limpo.
- **Lançamento em Lote (Bulk)** - Permite inserir múltiplos nomes separados por vírgula na etapa de terceiros para lançamentos simultâneos.
- **Segurança** - restrito ao seu Chat ID
- Documentação completa em `botTelegram/README.md`

---

### ⚡ Widget Lançamentos (Desktop)

- **Atalho Global Configurável** - pressione `Ctrl+Alt+N` (ou qualquer combinação personalizada) para abrir o formulário instantaneamente, sem abrir o navegador.
- **Lançamento Rápido** - campos Descrição, Valor, Tipo (Fixa / Única / Parcelada), Parcelas e Terceiro com validação inline e feedback visual imediato.
- **Tray Icon Persistente** - widget vive na bandeja do Windows com menu: Abrir, Configurações e Sair.
- **Tela de Configurações Premium** - capturador dinâmico de atalhos e toggle nativo de inicialização automática com o Windows (autostart via Registry).
- **Persistência Segura** - configurações gravadas no `AppData` do usuário (`userData`), sem erros de permissão em `Program Files`.
- **Motor de Logs Fatais** - captura de `uncaughtException` e `unhandledRejection` com gravação em `Log_erros.txt` e notificação nativa via dialog do sistema operacional.
- **Segurança Electron** - `contextIsolation`, `sandbox`, `nodeIntegration: false` e `contextBridge` restrito em todas as janelas.
- **Arquitetura Anti-Flicker** - técnica de opacidade zero na abertura e Auto-Sizing Absoluto via IPC para eliminar tremidas visuais no DWM do Windows.
- Documentação completa em `widgetLancamentos/README.md`

---

### 💡 Módulo de Estimativa de Luz

- **Microsserviço Integrado** - calcula e acompanha o consumo mensal de energia elétrica.
- **Precisão Real** - utiliza tarifas exatas da distribuidora (TUSD + TE + Iluminação Pública) com precisão de centavos.
- **KISS (Keep It Simple, Stupid)** - interface minimalista focada apenas nos dados essenciais: leitura anterior e atual.
- **Reutilização Inteligente** - permite puxar a última leitura com um clique para iniciar um novo mês.
- **Segurança** - rotas de API protegidas nativamente por validação de API Key.
- Documentação completa em `calcularLuz/README.md`

---

### 🕒 Módulo Data/Hora de Brasília

- **Microsserviço Independente** - consulta a World Time API via RapidAPI para obter o horário exato de Brasília.
- **Fuso Horário Blindado** - imune ao fuso horário do servidor em nuvem (Render roda em UTC), processando os dados através de string parsing para garantir a hora exata (UTC-3).
- **Suporte Multiformato (API REST)** - acessando `/dataHora` pelo navegador exibe uma interface HTML minimalista. Suporta _content negotiation_ para retornar dados estruturados em JSON, ou diretamente via endpoint `/dataHora/json` para integrações de backend/Postman.
- **Acesso Livre** - rota pública sem necessidade de autenticação no sistema.

---

### 🔗 Conciliação do Cartão (Open Finance)

- **Fatura automática**: o total da fatura aberta vem do Santander via Pluggy (Open Finance) e substitui a digitação manual no campo "Cartão de Crédito - APP"
- **Somente leitura**: o banco alimenta a comparação, mas nenhum lançamento é importado. As contas continuam sendo lançadas à mão
- **Motor de conciliação**: cruza fatura × lançamentos e classifica em cinco grupos (casados, rateios, divergentes, falta lançar, sobra no app)
- **Rateio 1:N**: uma cobrança no banco pode corresponder a vários lançamentos no app (compra dividida entre pessoas). A soma precisa bater para casar, e ambiguidade é rejeitada em vez de adivinhada
- **Respeita o ciclo da fatura**: usa o `balanceCloseDate` do cartão, então cobrança feita depois do fechamento cai na fatura seguinte
- **Previstos fora do ciclo**: cobrança recorrente que ainda não apareceu no banco fica em "Aguardando cobrança", sem virar falso positivo
- **Cache de 12h**: o cache da Pluggy (`pluggy_sync`) só é relido da API quando passa de 12 horas, porque o conector atualiza fatura e transações cerca de uma vez por dia. O botão "Sincronizar banco" continua para forçar (`POST /api/conciliacao/sincronizar`), e nesse caso também pede atualização ao conector (`PATCH /items`), que pode ser recusada com 409 (a tela mostra o motivo)
- **Fatura do banco**: o botão "Fatura do banco" (`GET /api/conciliacao/fatura-banco`) abre as compras do ciclo aberto lidas do mesmo cache do diff, cada linha com o que existe no app (casado, rateio, valor diferente ou não lancei) e a soma do que está sem par no topo
- **Marcação em lote**: os itens casados podem ser marcados como conferidos de uma vez pelo endpoint existente `/api/lancamentos/conferido-extrato-lote`
- **Histórico de faturas**: cada sincronização guarda um snapshot em `pluggy_faturas` (o `pluggy_sync` só tem a fatura aberta). Serve para testar mudanças de regra em vários meses; `src/scripts/backfillPluggyHistorico.js --meses 6 --aplicar` popula os meses anteriores pela API

---

### 🔁 Recorrências

- **Entidade própria**: assinaturas e contas fixas do cartão não dependem mais do hack `TotalParcelas = 99` (que segue aceito como fallback legado)
- **Rateio por pessoa**: uma recorrência pode gerar N lançamentos (Petz 3x R$ 97,90, Claro 2x R$ 17,45)
- **Geração do mês idempotente**: antes de inserir, procura lançamento do mesmo dono e mesmo valor sem vínculo e apenas o vincula. Clicar duas vezes em "Gerar lançamentos do mês" não duplica nada
- **Vínculo retroativo**: `src/scripts/backfillRecorrencias.js` liga lançamentos antigos às recorrências e remove duplicatas (dry-run por padrão, `--aplicar` para executar)
- **Derivação automática**: o que existe no app e não está na fatura é comparado com a recorrência do mês, separando "aguardando cobrança" de "sobra no app"

---

### 📲 Captura de Compras pelo Celular (notificação do banco)

- **Leitura da notificação**: app Android próprio (`android/captura-notificacoes/`) escuta só os pacotes do banco escolhido na tela de ajustes e manda o texto bruto para `POST /api/v1/integracao/notificacao`
- **Banco vinculado ao dono**: o registro em `src/services/pacotesNotificacao.js` declara, por banco, os pacotes Android, o filtro, o parser e o `usuarioLogin` dono (Santander = Dodo, Nubank = Vitoria). O aparelho escolhe só o banco; o usuário destino nunca vem do corpo da requisição. O APK descobre os bancos e o dono de cada um por `GET /api/v1/integracao/notificacao/catalogo`
- **Fila, não lançamento**: a compra entra em `compras_capturadas` como fato bruto. Nada vira lançamento sem a confirmação do dono, porque a maior parte das compras do mês é de terceiros
- **Aviso na bandeja**: o app publica a notificação `Compra recebida` com o corpo `valor · estabelecimento · data/hora · cartão final` e o botão padrão `Abrir site` (alinhado à esquerda pelo sistema). Tocar no corpo abre o site em `/?entrada=1` (com sessão válida, cai direto na tela Pendentes) e remove o aviso; o botão abre e mantém o aviso. O celular não pergunta mais de quem é a compra nem classifica: a classificação é sempre na web
- **Data da compra**: o lançamento nasce com a data da compra, nunca com a data do toque. Mês fechado bloqueia com erro explícito em vez de gravar escondido
- **Deduplicação em três frentes**: chave de origem do aparelho (prefixada com o id do aparelho no servidor), valor + minuto + estabelecimento (o banco republica o mesmo aviso; pacote sem data no texto, como Nubank, usa janela de 2 minutos) e vínculo com lançamento já existente (por horário quando veio de captura, por dia + valor só quando é lançamento manual). Compra repetível no mesmo dia (pedágio, café) continua sendo compra diferente
- **Token por aparelho**: a tabela `dispositivos` guarda só o hash, revogável por `node src/scripts/criarDispositivo.js --revogar <id>`. O `API_TOKEN` global nunca vai para o APK
- **Retenção**: `src/scripts/expurgarCapturas.js` apaga capturas fechadas com mais de 30 dias (`docker exec contas-a-pagar node src/scripts/expurgarCapturas.js`), pelo timer diário do host; captura aberta nunca é apagada
- **Ignorar é reversível**: o `×` pede confirmação (modal do app) e o cabeçalho da tela mostra `ignoradas (N)`, com **Recuperar** em cada linha. `POST /api/compras-capturadas/:id/restaurar` devolve para a fila; só compra `ignorada` volta
- **Tela Pendentes**: o que está aberto na fila aparece no app web (atalho `Alt + E`), com pílulas de dono que **preenchem** o campo `Terceiro` (digitável, para nome novo), seletor de parcelas e faixa de "captura parada há N dias". Quem lança é o botão **Lançar**. Ao fechar a tela depois de lançar, o painel atualiza sozinho (sem F5); ignorar no meio da fila não fecha a tela
- **Parcela do mês, não o total**: o seletor `4x` lança o **valor da parcela** (R$ 168,32 em 4x vira R$ 42,08 com `parcela 1/4`), com o selo `4x de R$ 42,08` embaixo do valor cheio que veio da notificação. Vale igual para `Davi 3x` digitado no celular e para o rateio (`Eu,Mãe` divide também a parcela). As parcelas seguintes nascem mês a mês pela cópia mensal
- **Fecha nos dois sentidos**: compra lançada pelo WhatsApp, bot, widget ou digitação também dá baixa na fila, e o que foi classificado na Pendentes não duplica na conciliação

---

## ⚙️ Ferramentas Avançadas

- **Motor de Sincronização Dinâmico (Core Engine)**
  - Regras declarativas armazenadas em `configuracoes.regras_sync` usando JSONB.
  - Processamento em background via `syncService.js`, sem travar o carregamento do dashboard.
  - Suporte ao tipo `COPIA_TOTAL` para espelhamento de lançamentos entre usuários distintos.
  - Suporte ao tipo `DIVISAO_CASA` para divisão proporcional de contas compartilhadas.
  - Compatível com valor mínimo de divisão e parceiro espelho configurável por usuário.
- **Fechamento de Mês (Month Lock)**
  - Trava de segurança que congela o mês selecionado, impedindo a criação ou exclusão acidental de lançamentos.
  - Ideal para manter a integridade dos dados após a conferência e conciliação bancária.
  - Mudanças de status rotineiras (pago/pendente/conferido) continuam liberadas na interface.
- **Mover Mês (Shift)**
  - Deslocamento ágil de contas (especialmente de Cartão de Crédito) para o mês anterior ou seguinte, corrigindo faturamentos deslocados com 1 clique.
  - Funciona individualmente (ícones `❮` e `❯` nas linhas) ou em massa (seleção múltipla no modal de Últimas Adições).
  - Respeita rigorosamente a Trava de Mês Fechado (_Month Lock_) nas duas pontas (origem e destino da alteração).
- **Divisão de Contas (Split)**
  - Divisão otimista de contas existentes entre múltiplos terceiros via menu de contexto ou modal dedicado.
  - Inserção de múltiplos nomes separados por vírgula com cálculo proporcional automático do valor.
  - **Zero Lock Contention**: abordagem sem transação exclusiva (`FOR UPDATE` eliminado) para evitar pool starvation e deadlocks de até 6min no Neon Postgres serverless.
  - **Renderização Instantânea**: dados dos terceiros retornados inline no response do POST, eliminando chamadas HTTP subsequentes e permitindo atualização cirúrgica da grid via JS puro (`renderizarTerceirosGrid`) sem reload da página ou F5 manual.
  - **Proteção Contra Race Conditions**: verificação atômica de valor no UPDATE para prevenir divisões duplicadas em cenários de concorrência.
  - **Controle de Modal Robusto**: fechamento programático com gerenciamento de `popstate` para evitar estados inconsistentes de navegação.
- **Copiar Mês**
  - Replica contas fixas
  - Replica parcelas pendentes
- **Backup JSON**
  - Exportação manual de segurança
- **Fatura Manual**
  - Campo para comparar valor calculado vs valor do app do banco
  - Preenchido automaticamente quando a conferência do cartão está configurada (ver "Conciliação do Cartão")
- **Health Check Profissional** (`/health`)
  - Verifica aplicação + banco
  - Mede latência da checagem
  - Retorna uptime do processo
  - Compatível com monitoramento e diagnóstico rápido
- **Monitoramento e Anti-Idle via Google Apps Script**
  - Mantém o serviço ativo no Render Free contornando bloqueios de bots conhecidos
  - Rota dedicada: `/ping`
  - Mais leve que runtimes de CI/CD e sem necessidade de servidores extras

---

## ⚡ Arquitetura e Alta Performance

- **Soft Refresh (DOM Diffing Nativo)**
  - O frontend intercepta requisições CRUD (Adicionar, Editar, Mover, Deletar) e atualiza a interface cirurgicamente em _background_ utilizando `DOMParser`. O tempo de resposta para o usuário cai de ~5s (F5 tradicional) para ~0.5s, criando uma experiência _App-like_.
- **Sincronização Fire-and-Forget**
  - Cálculos pesados de divisão de contas, espelhamentos de terceiros e regras SaaS rodam em background na _Event Loop_ do Node.js, não bloqueando o carregamento (SSR) do Dashboard.
- **Regras Declarativas em JSONB**
  - A coluna `configuracoes.regras_sync` permite configurar comportamentos por usuário sem hardcode, mantendo flexibilidade para novos cenários de sincronização e divisão.
- **Trava Anti-Corrida (Memory Locks)**
  - O frontend possui um state machine rigoroso (`isSubmitting`) que atua na _thread_ principal do JavaScript, impossibilitando envios duplicados mesmo com _double-clicks_ agressivos (mouse gamer ou tela touch).
- **Cache-Busting Customizado (`versionador.js`)**
  - Motor próprio de versionamento no _build-time_ que varre a aplicação inteira, calcula o MD5 dos arquivos estáticos reais e injeta as hashes `?v=hash` no HTML/CSS.
  - Blinda a aplicação contra "Service Workers zumbis" e agressividade do cache de navegadores mobile (iOS/Android).

---

## 🩺 Monitoramento e Keep Alive

Para evitar o _cold start_ (hibernação) do plano gratuito do Render, o projeto utiliza um script no Google Apps Script simulando um navegador real. Essa estratégia impede o serviço de host de abater conexões vindas de _bots conhecidos_ (como ocorria no UptimeRobot).

### Estratégia Adotada (Passo a Passo)

1. Crie um novo projeto gratuito no Google Apps Script.
2. Adicione a função responsável por fazer um GET disfarçado e salve o código:
   ```javascript
   function pingRenderHost() {
     var url = 'https://SEU_PROJETO.onrender.com/ping';
     var options = {
       method: 'get',
       muteHttpExceptions: true,
       headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0 Safari/537.36' },
     };
     UrlFetchApp.fetch(url, options);
   }
   ```
3. Configure um **Acionador (Trigger)** baseado no tempo (_Minutes timer_) para executar a função `pingRenderHost` a cada **10 minutos**.

- **Vantagem Principal**: IPs originários da infraestrutura do Google Drive não caem em filtros primários em balanceadores Cloudflare e o _spoofing_ do cabeçalho `User-Agent` finaliza a ilusão de tráfego real.

### 🔍 Endpoint `/health`

O projeto possui um endpoint de health check pensado para:

- Monitoramento de uptime profundo.
- Verificação de conectividade com o banco Neon.
- Diagnóstico rápido da aplicação.

**Exemplo de resposta saudável:**

```json
{
  "service": "contas-a-pagar",
  "status": "ok",
  "app": "online",
  "db": "online",
  "latency_ms": 32,
  "uptime": "0d 3h 15m 12s",
  "timestamp": "2026-03-10T23:05:00.000Z"
}
```

---

## ⌨️ Atalhos de Teclado (Power Users)

Focando em agilidade e ergonomia para quem utiliza o sistema pelo computador, o dashboard suporta atalhos globais:

- <kbd>Alt</kbd> + <kbd>A</kbd>: Abre o painel de **Últimas Adições**.
- <kbd>Alt</kbd> + <kbd>N</kbd>: Abre o formulário de **Novo Lançamento**.
- <kbd>Alt</kbd> + <kbd>T</kbd>: Abre a tela de **Gestão de Terceiros** preservando o mês atual.
- <kbd>Alt</kbd> + <kbd>B</kbd>: Realiza o **Backup JSON** do sistema.
- <kbd>Alt</kbd> + <kbd>C</kbd>: Alterna o status de **Fechamento do Mês** (Cadeado).
- <kbd>Alt</kbd> + <kbd>I</kbd>: Abre a tela de **Relatório/Impressão** do mês atual.
- <kbd>Alt</kbd> + <kbd>K</kbd>: Abre a **Conciliação** (fatura do banco x lançamentos do app).
- <kbd>Alt</kbd> + <kbd>R</kbd>: Abre as **Recorrências** (assinaturas e contas fixas do cartão).
- <kbd>Alt</kbd> + <kbd>E</kbd>: Abre a **Pendentes** (compras capturadas pelo celular, esperando dono).
- <kbd>Esc</kbd>: Fecha qualquer modal ativo ou menu de contexto instantaneamente.

---

## ⚡ Automação: Cópia Mensal de Contas

> ⚠️ **Legado (substituído).** O Google Apps Script abaixo foi aposentado: ele montava a URL
> com barra dupla (`//api/v1/integracao/copiar-mensal`), o Express não casava a rota e o
> request caía no CSRF global → **403**, sem cópia (incidente de 30/09/2026). A automação
> oficial agora é o timer systemd na VPS (`contas-copiar-mensal.timer`, script
> `scripts/copiar-contas-mensal.sh`). O texto abaixo fica apenas como referência histórica.

**Como a automação oficial se comporta hoje:** no último dia do mês, às 22:00, o timer chama o
endpoint; cada usuário passa pelo `copyMonth`, que é **idempotente item a item** - insere no mês
seguinte só o lançamento que ainda não existe lá (chave: descrição + tipo + terceiro + parcela) e
conta o resto como `pulados`. Consequência prática: clicar em "Copiar Contas" de novo, ou o timer
rodar depois de alguém já ter aberto o mês seguinte, não duplica nada e não perde mais a cópia
inteira por causa de uma linha só. O script avisa no grupo do WhatsApp (marcando o Douglas) e no
Discord `#avisos` com o total copiado, os pulados e o status de cada usuário.

O sistema possui um endpoint de automação que realiza a cópia das contas e dispara rotinas de sincronização de usuários de forma automática e gratuita via **Google Apps Script**.

### Como Configurar (Google Apps Script)

1. Abra seu projeto no Google Apps Script.
2. Cole a função abaixo (também disponível em scripts/google-apps-script-example.js):

```javascript
/**
 * Adicione este código ao seu Google Apps Script (GAS)
 * Configurar como: Temporizador Diário (22:00 às 23:00)
 */
function verificarEExecutarCopia() {
  const hoje = new Date();
  const amanha = new Date(hoje);
  amanha.setDate(hoje.getDate() + 1);

  if (amanha.getDate() === 1) {
    Logger.log('📅 Último dia detectado. Iniciando...');
    dispararWebhookCopia();
  }
}

function dispararWebhookCopia() {
  const URL_BASE = 'https://SUA_URL.onrender.com';
  const API_TOKEN = 'SEU_API_TOKEN';
  const url = URL_BASE + '/api/v1/integracao/copiar-mensal';

  const options = {
    method: 'post',
    headers: { 'x-api-key': API_TOKEN },
    muteHttpExceptions: true,
  };

  const response = UrlFetchApp.fetch(url, options);
  Logger.log(response.getContentText());
}
```

3. No menu lateral, vá em **Acionadores** (ícone de relógio).
4. Clique em **Adicionar Acionador**.
5. Configure:
   - **Função**: `verificarEExecutarCopia`
   - **Origem do evento**: Contagem de tempo.
   - **Tipo de acionador**: Temporizador diário.
   - **Horário**: 22:00 às 23:00 (Horário de Brasília).

> **Por que diário?** O script possui uma proteção interna que checa se "amanhã é dia 1". Ele rodará todo dia, mas a cópia real só acontece no **exato último dia do mês**.

### Segurança

O script utiliza o `API_TOKEN` definido no seu `.env` para garantir que apenas o seu robô possa disparar a cópia.

---

## 🛠️ Tecnologias Utilizadas

| Tecnologia        | Detalhes                        |
| :---------------- | :------------------------------ |
| **Runtime**       | Node.js v18+                    |
| **Framework**     | Express 5.x                     |
| **Database**      | PostgreSQL (Neon.tech)          |
| **Configuração**  | JSONB para regras por usuário   |
| **Hospedagem**    | Render.com (Plano Gratuito)     |
| **Frontend**      | EJS + Vanilla CSS (Grid/Flex)   |
| **Segurança**     | bcrypt + tokens persistentes    |
| **Monitoramento** | Google Apps Script (Triggers)   |
| **Bot Telegram**  | node-telegram-bot-api (webhook) |
| **Widget Desktop**| Electron 30 + axios             |
| **App Android**   | Kotlin nativo (NotificationListenerService + WorkManager), APK fora da loja |
| **Open Finance**  | Pluggy API (`fetch` nativo, sem SDK) |
| **Testes**        | Jest 30 + Supertest 7           |

---

## 🏗️ Arquitetura

O projeto segue uma arquitetura **modular** com separação clara de responsabilidades:

| Camada           | Diretório           | Responsabilidade                                                |
| :--------------- | :------------------ | :-------------------------------------------------------------- |
| **App**          | `src/app.js`        | Configuração do Express, sessão e montagem dos módulos          |
| **Módulos**      | `src/modules/`      | Funcionalidades independentes (Bot Telegram, Estimativa de Luz, Widget Desktop) |
| **App Android**  | `android/`          | App Kotlin que lê a notificação do banco e avisa a compra com atalho para o site |
| **Rotas**        | `src/routes/`       | Handlers de cada grupo de endpoints                             |
| **Middlewares**  | `src/middlewares/`  | Autenticação web (sessão), API (token) e logger                 |
| **Helpers**      | `src/helpers/`      | Parsing, async handler e inicialização do banco                 |
| **Dados**        | `src/repositories/` | Repositories especializados por domínio + facade                |
| **Serviços**     | `src/services/`     | Regras de sincronização, divisão e rotinas de background        |
| **Constantes**   | `src/constants.js`  | Valores centralizados (status, tipos, limites)                  |
| **Conexão**      | `src/config/`       | Pool de conexão PostgreSQL                                      |
| **Views**        | `src/views/`        | Templates EJS com partials reutilizáveis                        |
| **Frontend**     | `public/`           | CSS, JavaScript do cliente e assets estáticos                   |
| **Testes**       | `__tests__/`        | Unitários, repositórios (mock), bot, SaaS e integração          |
| **Documentação** | `docs/SaaS/`        | Guia de inicialização de novas instâncias Micro SaaS            |

---

## 📂 Estrutura do Projeto

```txt
/
├── android/
│   └── captura-notificacoes/              # App Android (Kotlin): lê a notificação e avisa com atalho para o site
├── docs/
│   ├── API.md, ARCHITECTURE.md, BUSINESS_LOGIC.md, DATABASE.md,
│   │   DEPLOY-VPS-DOCKER.md, DEPLOYMENT.md, FLOWS.md,
│   │   FRONTEND_MODULES.md, INTEGRATIONS.md, SECURITY.md,
│   │   RESPONSIVIDADE-DASHBOARD.md, Lajeado.md, SYNC-TAYA.md
│   ├── features/                        # Designs por feature (pendentes, conciliação, lote)
│   └── history/database/
│       └── schema_postgreSQL.sql        # Schema histórico do banco
├── public/
│   ├── css/
│   │   ├── style.css                      # Design system (dark mode)
│   │   └── terceiro.css                   # Estilos do Portal de Terceiros
│   ├── js/
│   │   ├── app.js                         # Entry point ESM (expõe funções no window)
│   │   ├── ui.js                          # Modais, alertas e interações globais
│   │   ├── dragdrop.js                    # Ordenação arrastando (linhas e cards)
│   │   ├── utils.js                       # Utilitários globais do front
│   │   ├── login.js                       # Lápide (limpa token antigo do localStorage)
│   │   ├── app.test.js                    # Teste jsdom do entry point
│   │   └── modules/
│   │       ├── anotacoes.js               # Bloco de notas (global e mensal)
│   │       ├── conciliacao.js             # Modal de conciliação do cartão
│   │       ├── configuracoes.js           # Configurações e wizard de onboarding
│   │       ├── dashboard.js               # Soft refresh do painel (JSON e HTML completo)
│   │       ├── entrada.js                 # Modal Pendentes (compras capturadas)
│   │       ├── lancamentos.js             # CRUD de lançamentos, copiar/deletar mês, dividir
│   │       ├── recorrencias.js            # Modal de CRUD das recorrências
│   │       ├── shared.js                  # Helpers ESM (escapeHTML, softRefreshCache)
│   │       └── terceiros.js               # Painéis e modal de terceiro
│   ├── icons/                             # Ícones do projeto (PWA/Social)
│   └── favicon.ico
├── src/
│   ├── app.js                             # Ponto de entrada
│   ├── constants.js                       # STATUS, TIPO, LIMITES centralizados
│   ├── config/
│   │   ├── db.js                          # Pool PostgreSQL
│   │   ├── db_dump.js                     # Dump alternativo do pool
│   │   ├── sessionStore.js                # Store de sessão em Postgres
│   │   └── sslConfig.js                   # TLS conforme sslmode da DATABASE_URL
│   ├── modules/
│   │   ├── botTelegram/                   # Bot Telegram (webhook)
│   │   ├── calcularLuz/                   # App de estimativa de conta de luz
│   │   ├── dataHora/                      # Microsserviço de horário de Brasília
│   │   └── widgetLancamentos/             # Widget desktop Electron (atalho global)
│   ├── helpers/
│   │   ├── asyncHandler.js                # Wrapper try/catch para rotas async
│   │   ├── cacheHelpers.js                # Helpers de cache em memória
│   │   ├── initDatabase.js                # Criação automática de tabelas
│   │   ├── parseHelpers.js                # parseValor, parcelas, etc.
│   │   ├── passwordPolicy.js              # Política de senha (troca de senha)
│   │   └── resumoCache.js                 # Cache de 5s do resumo do dashboard
│   ├── middlewares/
│   │   ├── auth.js                        # authMiddleware + createApiAuth
│   │   ├── csrf.js                        # Proteção CSRF por sessão
│   │   ├── deviceAuth.js                  # Token por aparelho (APK de captura)
│   │   ├── inputValidation.js             # Validação de entrada
│   │   ├── logger.js                      # Request logger estruturado
│   │   ├── loginBan.js                    # Banimento após tentativas de login
│   │   ├── normalizePath.js               # Normalização de caminho da requisição
│   │   └── rateLimiter.js                 # Limitadores (login, API)
│   ├── repositories/
│   │   ├── FinanceiroRepository.js        # Facade (re-exporta todos abaixo)
│   │   ├── UsuarioRepository.js           # Login, busca de usuários
│   │   ├── LancamentoRepository.js        # CRUD de lançamentos + portal
│   │   ├── AnotacaoRepository.js          # Bloco de notas
│   │   ├── ComprasCapturadasRepository.js # Fila de captura (notificação / Pluggy)
│   │   ├── ConfiguracaoRepository.js      # Configurações do usuário (cache 5min)
│   │   ├── FaturaManualRepository.js      # Fatura manual (UPSERT)
│   │   ├── OrdemCardsRepository.js        # Ordem dos cards do dashboard
│   │   ├── MesFechadoRepository.js        # Controle de congelamento de meses
│   │   ├── TokenRepository.js             # Tokens persistentes por usuário
│   │   └── RecorrenciaRepository.js       # Recorrências + cache de sincronização Pluggy
│   ├── services/
│   │   ├── syncService.js                 # Motor de regras SaaS em background
│   │   ├── conciliacaoService.js          # Motor de match fatura x lançamentos
│   │   ├── pluggyService.js               # Cliente Pluggy (Open Finance, somente leitura)
│   │   ├── notificacaoService.js          # Leitura do texto da notificação de compra
│   │   ├── pacotesNotificacao.js          # Registro de bancos lidos pela captura
│   │   ├── comprasCapturadasService.js    # Confirmar/ignorar/restaurar da fila Pendentes
│   │   └── capturaRecorrenteService.js    # Captura que já é recorrência lançada
│   ├── routes/
│   │   ├── publicRoutes.js                # Login / Logout / Portal de Terceiros
│   │   ├── authRoutes.js                  # Token, troca de senha, logout
│   │   ├── infraRoutes.js                 # Health interno
│   │   ├── integrationRoutes.js           # API Android (M2M)
│   │   ├── notificacaoRoutes.js           # Ingestão de notificação (APK, token por aparelho)
│   │   ├── apiRoutes.js                   # Montagem das APIs do dashboard
│   │   ├── comprasCapturadas/
│   │   │   └── comprasCapturadasRoutes.js # Tela Pendentes (sessão)
│   │   ├── conciliacao/
│   │   │   └── conciliacaoRoutes.js       # Conciliação do cartão + CRUD de recorrências
│   │   ├── configuracoes/
│   │   │   └── configuracoesRoutes.js     # Configurações e regras de sync
│   │   ├── dashboard/
│   │   │   ├── dashboardRoutes.js         # Dashboard, resumo JSON e relatório
│   │   │   └── navigationHelpers.js       # Contexto de navegação mês/ano
│   │   ├── lancamentos/
│   │   │   ├── lancamentosRoutes.js       # CRUD de lançamentos e lote por vírgula
│   │   │   └── classificacaoHelpers.js    # Classificação de lançamentos
│   │   ├── outros/
│   │   │   └── outrosRoutes.js            # Rotas auxiliares
│   │   └── terceiros/
│   │       ├── terceirosRoutes.js         # Painéis e links de terceiros
│   │       └── terceirosHelpers.js        # Mapa e ordenação de terceiros
│   ├── scripts/
│   │   ├── seedRecorrencias.js            # Carga inicial das recorrências
│   │   ├── backfillRecorrencias.js        # Vínculo retroativo + remoção de duplicatas
│   │   ├── backfillPluggyHistorico.js     # Snapshot histórico de faturas Pluggy
│   │   ├── classificarRecorrentes.js      # Classifica capturas já lançadas como recorrência
│   │   ├── criarDispositivo.js            # Cria/revoga token de aparelho do APK
│   │   ├── expurgarCapturas.js            # Expurgo de capturas fechadas (timer diário)
│   │   ├── pluggy-setup.js                # Setup/validação do conector Pluggy
│   │   └── google-apps-script-example.js  # Exemplo de integração via Apps Script
│   └── views/
│       ├── index.ejs                      # Dashboard principal
│       ├── login.ejs                      # Tela de login
│       ├── terceiro.ejs                   # Portal público de terceiros
│       ├── terceiros-dashboard.ejs        # Painel administrativo de terceiros
│       ├── relatorio.ejs                  # Extrato para impressão
│       └── partials/
│           ├── head.ejs                   # Meta tags, CSS, fonts
│           ├── header.ejs                 # Barra superior + navegação
│           ├── sidebar.ejs                # Menu lateral e atalhos
│           └── modals.ejs                 # Modais + menu de contexto
├── versionamento/
│   └── versionador.js                   # Injeta ?v= por hash nos assets no build
├── __tests__/
│   ├── botTelegram/, config/, dataHora/, helpers/, integration/,
│   │   middlewares/, modules/, repositories/, routes/, services/, ui/
│   ├── constants.test.js
│   └── versioning.test.js
├── Dockerfile
├── package.json
└── README.md
```

---

## 🚀 Instalação e Configuração Local

### 1️⃣ Clonar

```bash
git clone https://github.com/dougllassillva27/contas-a-pagar2.git
cd contas-a-pagar2
```

### 2️⃣ Instalar Dependências

```bash
npm install
```

### 3️⃣ Criar Banco de Dados

Execute o script SQL (disponível em `schema_postgreSQL.sql`):

```sql
-- 1. Tabela Usuarios
CREATE TABLE IF NOT EXISTS Usuarios (
    Id SERIAL PRIMARY KEY,
    Nome VARCHAR(50) NOT NULL,
    Login VARCHAR(50) NOT NULL UNIQUE,
    SenhaHash VARCHAR(255) NOT NULL,
    onboarding_completed BOOLEAN DEFAULT FALSE
);

-- Insere usuários padrão se não existirem
INSERT INTO Usuarios (Nome, Login, SenhaHash)
VALUES
('Dodo', 'dodo', '$HASH_SENHA'),
('Vitoria', 'vitoria', '$HASH_SENHA')
ON CONFLICT (Login) DO NOTHING;

-- 2. Tabela Lancamentos
CREATE TABLE IF NOT EXISTS Lancamentos (
    Id SERIAL PRIMARY KEY,
    UsuarioId INT REFERENCES Usuarios(Id),
    Descricao VARCHAR(255) NOT NULL,
    Valor DECIMAL(18, 2) NOT NULL,
    Tipo VARCHAR(20) NOT NULL, -- 'RENDA', 'FIXA', 'CARTAO'
    Categoria VARCHAR(50), -- 'Salários', 'Extra', etc
    Status VARCHAR(20) DEFAULT 'PENDENTE',
    DataVencimento DATE NOT NULL,
    ParcelaAtual INT,
    TotalParcelas INT,
    NomeTerceiro VARCHAR(100),
    Ordem INT DEFAULT 9999,
    Conferido BOOLEAN DEFAULT FALSE,
    DataCriacao TIMESTAMP DEFAULT NOW(),
    ConferidoExtrato BOOLEAN DEFAULT FALSE
);

-- 3. Tabela Anotacoes
CREATE TABLE IF NOT EXISTS Anotacoes (
    Id SERIAL PRIMARY KEY,
    UsuarioId INT REFERENCES Usuarios(Id),
    Mes INT,
    Ano INT,
    Conteudo TEXT,
    UNIQUE(UsuarioId, Mes, Ano)
);

-- 4. Tabela OrdemCards
CREATE TABLE IF NOT EXISTS OrdemCards (
    Id SERIAL PRIMARY KEY,
    UsuarioId INT REFERENCES Usuarios(Id),
    Nome VARCHAR(255) NOT NULL,
    Ordem INT NOT NULL
);

-- 5. Tabela FaturaManual
CREATE TABLE IF NOT EXISTS FaturaManual (
    Id SERIAL PRIMARY KEY,
    UsuarioId INT REFERENCES Usuarios(Id),
    Mes INT NOT NULL,
    Ano INT NOT NULL,
    Valor DECIMAL(18, 2) DEFAULT 0,
    UNIQUE(UsuarioId, Mes, Ano)
);

-- ==============================================================================
-- Tabela de Tokens Persistentes (Lembrar de mim)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS TokensPersistentes (
    Id SERIAL PRIMARY KEY,
    UsuarioId INT REFERENCES Usuarios(Id) ON DELETE CASCADE,
    Token VARCHAR(255) NOT NULL UNIQUE,
    DataExpiracao TIMESTAMP NOT NULL,
    CriadoEm TIMESTAMP DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_tokens_token ON TokensPersistentes(Token);
CREATE INDEX IF NOT EXISTS idx_tokens_expires ON TokensPersistentes(DataExpiracao);

-- ==============================================================================
-- 6. Tabela MesesFechados (Controle de Mês Trancado)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS MesesFechados (
    Id SERIAL PRIMARY KEY,
    UsuarioId INT REFERENCES Usuarios(Id) ON DELETE CASCADE,
    Mes INT NOT NULL,
    Ano INT NOT NULL,
    DataFechamento TIMESTAMP DEFAULT NOW(),
    UNIQUE(UsuarioId, Mes, Ano)
);

-- ==============================================================================
-- 7. Tabela registros_luz (Módulo Calcular Luz)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS registros_luz (
    id SERIAL PRIMARY KEY,
    usuario_id INT REFERENCES Usuarios(Id) ON DELETE CASCADE,
    mes_referencia VARCHAR(50) NOT NULL,
    leitura_anterior NUMERIC(10, 2) NOT NULL,
    leitura_atual NUMERIC(10, 2) NOT NULL,
    consumo_kwh NUMERIC(10, 2) NOT NULL,
    valor_estimado NUMERIC(10, 2) NOT NULL,
    data_registro TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ==============================================================================
-- 8. Tabela Terceiros (Contatos de Terceiros / WhatsApp)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS Terceiros (
    Id SERIAL PRIMARY KEY,
    UsuarioId INT REFERENCES Usuarios(Id) ON DELETE CASCADE,
    Nome VARCHAR(100) NOT NULL,
    Telefone VARCHAR(20),
    UNIQUE(UsuarioId, Nome)
);

-- ==============================================================================
-- 9. Tabela configuracoes (Preferências do Usuário)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS configuracoes (
    usuario_id INT PRIMARY KEY REFERENCES Usuarios(Id) ON DELETE CASCADE,
    whatsapp_template TEXT,
    privacidade_global BOOLEAN DEFAULT FALSE,
    divisao_casa_minimo NUMERIC(10, 2) DEFAULT 750.00,
    regras_sync JSONB NOT NULL DEFAULT '[]'::jsonb
);
```

### 4️⃣ Variáveis de Ambiente

Crie o arquivo `.env`:

```env
DATABASE_URL=postgres://usuario:senha@endpoint-neon.tech/neondb?sslmode=verify-full
PORT=3000
SESSION_SECRET=seu_segredo_aqui
SENHA_MESTRA=sua_senha_aqui
API_TOKEN=seu_token_api
NODE_VERSION=18

# Bot Telegram (opcional)
TELEGRAM_BOT_TOKEN=token_do_botfather
TELEGRAM_CHAT_ID=seu_chat_id
TELEGRAM_WEBHOOK_SECRET=string_aleatoria
RENDER_EXTERNAL_URL=https://seu-app.onrender.com

# Conciliação do cartão via Open Finance (opcional)
# Os quatro primeiros são obtidos em src/scripts/pluggy-setup.js (script interativo)
PLUGGY_CLIENT_ID=client_id_do_meu_pluggy
PLUGGY_CLIENT_SECRET=client_secret_do_meu_pluggy
PLUGGY_ITEM_ID=item_id_da_conexao
PLUGGY_ACCOUNT_ID=account_id_do_cartao
# Em HTTP puro (preview na VPS sem TLS) o cookie precisa disto, senão o login não persiste
COOKIE_SECURE=false

# Captura por notificação (app Android): bancos/pacotes, filtro, parser e dono de
# cada banco vivem no registro em código (src/services/pacotesNotificacao.js).
# Não existe variável de ambiente de pacotes.
```

### 5️⃣ Rodar

```bash
npm start
```

Acesse: `http://localhost:3000`

---

## 🧪 Testes Automatizados (Jest & Supertest)

A aplicação possui uma suíte de testes robusta contendo **551 testes automatizados** com execução ultrarrápida (~14s totais). Estado atual: 550 passando e 1 skipped.

- **Edição em lote no Terceiro**: `PUT /api/lancamentos/:id` com vírgula em `nome_terceiro` (ou `bulk_mode` + `terceiros[]`) expande em N contas (a editada fica com o nome atual, as novas nascem PENDENTE, irmão idêntico não duplica, teto de 20 nomes / 100 caracteres, mês fechado só no lote).
- **Captura por notificação**: parser do texto dos bancos (Santander com as notificações reais: valor, cartão, data, hora, estabelecimento; Nubank com amostras sintéticas: aprovada, recusada, prompt de confirmação e fatura/Pix), filtro do Santander endurecido, registro de bancos com dono por banco, catálogo do aparelho, rotas M2M cobrindo reenvio, pacote fora da lista, duplicata, mês fechado, compra sem valor e fila do banco (`?banco=`) com omissão de `texto_bruto` de outro usuário.

- **Unitários**: Regras de negócio, _parseHelpers_, formatadores, cálculo de datas (fuso UTC-3 blindado) e motor de regras SaaS.
- **Conciliação do cartão**: motor de _match_ testado isoladamente (parcela escrita no nome do banco, valor + similaridade, valor aproximado só com âncora ou candidato único, rateio 1:N por descrição e por recorrência cadastrada, rejeição de ambiguidade, pagamento de fatura e projeções do conector).
- **Recorrências**: geração do mês idempotente (vincula em vez de duplicar), rateio por pessoa, limite de dia em 28 e respeito ao mês já preenchido.
- **Repositórios**: Mock da biblioteca `pg`. Validação de transações (`BEGIN/COMMIT/ROLLBACK`), `UPSERTs` e lógicas de paginação sem tocar no banco de dados físico.
- **Middlewares**: Validação de injeção de tokens persistentes, `x-api-key`, falhas de sessão e isolamento por `UsuarioId`.
- **Integração M2M**: Testes fim-a-ponta na API Android e endpoints de _webhook_ do Telegram.
- **UI & DOM**: Validações anti-duplo-clique e injeção do `DOMParser` testadas em ambiente `jsdom`.
- **Memory Leaks**: Mocks dedicados de _Fetch API_ e instâncias assíncronas de Rede (Telegram) para garantir encerramento gracioso (sem _Open Handles_).
- **Widget Desktop**: Cliente HTTP do widget com mock completo do axios - validação de payload, erros de rede, autenticação e healthcheck (9 testes, 100% passando).

**Para executar a suíte localmente:**

```bash
# Todos os testes (sistema principal + widget)
npm test

# Apenas os testes do Widget Lançamentos
npm test -- src/modules/widgetLancamentos/__tests__/api.test.js

# Build do instalador Windows do Widget
npm run build:widget
```

---

## ☁️ Deploy (Render + Neon)

### Neon

- Criar projeto e copiar connection string.
- Executar o script SQL acima.
- Configurar colunas JSONB necessárias para regras SaaS, especialmente `configuracoes.regras_sync`.

### Render

- **New Web Service**: Conectar repositório GitHub.
- **Build Command**: `npm install`
- **Start Command**: `node src/app.js`
- **Environment Variables**: Adicionar todas as variáveis definidas no seu `.env`.
- Para novas instâncias isoladas, seguir o guia `docs/SaaS/Inicialização.md`.

---

## 🔒 Segurança

- **Senhas hashadas** com `bcrypt` usando 10 rounds (nunca armazenadas em texto puro).
- **Proteção contra brute-force** - delay configurável em tentativas de login.
- **Autenticação de sessão** para rotas web (`express-session`).
- **Cadastro controlado** via `/signup`, com persistência segura de credenciais.
- **Autenticação por token** para API Android (`API_TOKEN`).
- **Bot restrito por Chat ID** - Telegram aceita apenas mensagens do dono.
- **Webhook com secret** - URL protegida contra payloads falsos.
- **Async error handling** - wrapper `asyncHandler` captura exceções em rotas.
- **Isolamento de tenant lógico** - filtros por `UsuarioId` em rotas e repositories para evitar cruzamento de dados.

---

## 💡 Dicas de Uso

- **Modo Privacidade**: Use para esconder valores na tela inicial.
- **Interação Mobile**: Double Tap para ações rápidas.
- **Relatórios**: Utilize o botão "Imprimir" para gerar PDF de cobrança.
- **Monitoramento**: Monitore a saúde da aplicação via endpoint `/health`.
- **Portal de Terceiros**: Compartilhe links contextuais para que terceiros acompanhem suas contas diretamente.
- **Onboarding**: Novos usuários devem concluir o wizard inicial para configurar parceiro principal e regras de divisão.
- **Regras SaaS**: Use o setup guiado para evitar regras hardcoded e manter configurações por usuário.

---

## 🎯 Objetivos do Projeto

- Simplicidade operacional e performance.
- Organização visual e independência geográfica.
- Operação multiusuário com isolamento lógico de dados.
- Código limpo e manutenível (Clean Code).
- Cobertura de testes automatizados e boa observabilidade.
- Base reutilizável para novas instâncias Micro SaaS em Neon + Render.

---

## 📄 Licença

ISC - Desenvolvido por Douglas Silva.
💸
