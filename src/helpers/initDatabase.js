// ==============================================================================
// initDatabase — Inicializações de schema executadas no startup
//
// Move as migrações que antes ficavam no construtor do FinanceiroRepository   
// para uma função explícita, chamada apenas uma vez no app.js ao iniciar.    
// Isso elimina o side-effect escondido no construtor (Clean Code).
// ==============================================================================

const db = require('../config/db');

/**
 * Executa as inicializações de schema necessárias.
 * Deve ser chamada UMA VEZ no startup do servidor.
 *
 * Operações:
 * 1. Cria a tabela OrdemCards (se não existir)
 * 2. Adiciona coluna DataCriacao em Lancamentos (se não existir)
 * 3. Cria índices UNIQUE para queries UPSERT funcionarem
 * 4. Cria tabela TokensPersistentes (se não existir)
 */
async function initDatabase() {
  try {
    // Índices de Performance (B-Tree) para queries pesadas de Lancamentos
    await db.query('CREATE INDEX IF NOT EXISTS idx_lancamentos_usuarioid ON Lancamentos(UsuarioId)');     
    await db.query('CREATE INDEX IF NOT EXISTS idx_lancamentos_datavencimento ON Lancamentos(DataVencimento)');
    await db.query('CREATE INDEX IF NOT EXISTS idx_lancamentos_tipo ON Lancamentos(Tipo)');
    await db.query('CREATE INDEX IF NOT EXISTS idx_lancamentos_status ON Lancamentos(Status)');
    await db.query('CREATE INDEX IF NOT EXISTS idx_lancamentos_datacriacao ON Lancamentos(DataCriacao)'); 

    // Novos índices compostos para otimização de dashboard e inserções
    await db.query('CREATE INDEX IF NOT EXISTS idx_lancamentos_usuario_data ON Lancamentos(UsuarioId, DataVencimento)');
    await db.query('CREATE INDEX IF NOT EXISTS idx_lancamentos_usuario_ordem ON Lancamentos(UsuarioId, Ordem)');
    await db.query('CREATE INDEX IF NOT EXISTS idx_lancamentos_usuario_datacriacao ON Lancamentos(UsuarioId, DataCriacao DESC)');

    // Índice composto para query getLancamentosPorTipo (UsuarioId + Tipo + DataVencimento)
    await db.query('CREATE INDEX IF NOT EXISTS idx_lancamentos_tipo_usuario_data ON Lancamentos(Tipo, UsuarioId, DataVencimento)');

    // Índice funcional para otimizar o date_trunc na consulta de Últimos Lançamentos
    await db.query("CREATE INDEX IF NOT EXISTS idx_lancamentos_trunc_data ON Lancamentos (UsuarioId, date_trunc('second', DataCriacao) DESC)");

    // Normaliza dados legados: converte NomeTerceiro vazio para NULL
    // Permite partial index único e simplifica SQL_SEM_TERCEIRO
    await db.query(`UPDATE Lancamentos SET NomeTerceiro = NULL WHERE NomeTerceiro = ''`);

    // Partial index para contas do próprio usuário (NomeTerceiro IS NULL)
    // Cobre queries: getDashboardTotais, getLancamentosPorTipo, getResumoPessoas, getDadosTerceiros
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_lancamentos_usuario_data_sem_terceiro
      ON Lancamentos(UsuarioId, DataVencimento)
      WHERE NomeTerceiro IS NULL
    `);

    // Índice composto para queries de terceiros específicos
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_lancamentos_usuario_terceiro_data
      ON Lancamentos(UsuarioId, NomeTerceiro, DataVencimento)
      WHERE NomeTerceiro IS NOT NULL AND NomeTerceiro != ''
    `);

    // Índices para tabelas auxiliares do dashboard
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_mesesfechados_usuario_mes_ano
      ON MesesFechados(UsuarioId, Mes, Ano)
    `);
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_ordemcards_usuario
      ON OrdemCards(UsuarioId)
    `);
    
    // 1. Tabela OrdemCards
    await db.query(`
      CREATE TABLE IF NOT EXISTS OrdemCards (
          Id SERIAL PRIMARY KEY,
          Nome VARCHAR(255) NOT NULL,
          Ordem INT NOT NULL,
          UsuarioId INT DEFAULT 1
      )
     `);

    // 4. Constraints UNIQUE para UPSERTs
    await db.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_faturamanual_usuario_mes_ano
      ON FaturaManual (UsuarioId, Mes, Ano)
     `);

    // Remove o índice antigo que não considerava Mês e Ano, caso exista
    // Habilita a nova constraint UNIQUE por Usuario, Mês e Ano
    await db.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_anotacoes_usuario_mes_ano
      ON Anotacoes (UsuarioId, Mes, Ano)
     `);

    // 5. Tabela TokensPersistentes (Lembrar de mim) - Ajustada com nomes corretos
    await db.query(`
      CREATE TABLE IF NOT EXISTS TokensPersistentes (
          Id SERIAL PRIMARY KEY,
          UsuarioId INT REFERENCES Usuarios(Id) ON DELETE CASCADE,
          Token VARCHAR(255) NOT NULL UNIQUE,
          DataExpiracao TIMESTAMP NOT NULL,
          CriadoEm TIMESTAMP DEFAULT NOW()
      )
    `);

    // Índices para performance
    await db.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_tokens_token
      ON TokensPersistentes(Token)
    `);

    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_tokens_expires
      ON TokensPersistentes(DataExpiracao)
    `);

    // 6. Tabela MesesFechados
    await db.query(`
      CREATE TABLE IF NOT EXISTS MesesFechados (
          Id SERIAL PRIMARY KEY,
          UsuarioId INT REFERENCES Usuarios(Id) ON DELETE CASCADE,
          Mes INT NOT NULL,
          Ano INT NOT NULL,
          DataFechamento TIMESTAMP DEFAULT NOW(),
          UNIQUE(UsuarioId, Mes, Ano)
      )
    `);

    // 8. Tabela registros_luz (Módulo Calcular Luz integrado)
    await db.query(`
      CREATE TABLE IF NOT EXISTS registros_luz (
          id SERIAL PRIMARY KEY,
          usuario_id INT REFERENCES Usuarios(Id) ON DELETE CASCADE,
          mes_referencia VARCHAR(50) NOT NULL,
          leitura_anterior NUMERIC(10, 2) NOT NULL,
          leitura_atual NUMERIC(10, 2) NOT NULL,
          consumo_kwh NUMERIC(10, 2) NOT NULL,
          valor_estimado NUMERIC(10, 2) NOT NULL,
          data_registro TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // 8a. Tabela configuracoes_luz (Tarifas configuráveis do módulo Calcular Luz)
    // Defaults = conta referência JUL/26 (TUSD/TE com tributos, CIP e bandeira amarela)
    await db.query(`
      CREATE TABLE IF NOT EXISTS configuracoes_luz (
          usuario_id INT PRIMARY KEY REFERENCES Usuarios(Id) ON DELETE CASCADE,
          tusd NUMERIC(12, 8) NOT NULL DEFAULT 0.74627832,
          te NUMERIC(12, 8) NOT NULL DEFAULT 0.45158577,
          cip NUMERIC(10, 2) NOT NULL DEFAULT 13.57,
          bandeira_amarela NUMERIC(10, 4) NOT NULL DEFAULT 2.39,
          bandeira_vermelha1 NUMERIC(10, 4) NOT NULL DEFAULT 0.00,
          bandeira_vermelha2 NUMERIC(10, 4) NOT NULL DEFAULT 0.00,
          atualizado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // 8b. Registros de medição passam a guardar a bandeira vigente no mês
    await db.query(`ALTER TABLE registros_luz ADD COLUMN IF NOT EXISTS bandeira VARCHAR(10) NOT NULL DEFAULT 'verde'`);
    await db.query(`ALTER TABLE registros_luz ADD COLUMN IF NOT EXISTS adicional_bandeira NUMERIC(10, 2) NOT NULL DEFAULT 0`);

    // 9. Tabela Terceiros (Contatos para WhatsApp)
    await db.query(`
      CREATE TABLE IF NOT EXISTS terceiros (
          id SERIAL PRIMARY KEY,
          usuario_id INT REFERENCES Usuarios(Id) ON DELETE CASCADE,
          nome VARCHAR(100) NOT NULL,
          telefone VARCHAR(20),
          token_publico UUID DEFAULT gen_random_uuid() UNIQUE,
          UNIQUE(usuario_id, nome)
      )
    `);

    await db.query(
      `ALTER TABLE terceiros ADD COLUMN IF NOT EXISTS token_publico UUID DEFAULT gen_random_uuid() UNIQUE`
    );

    // 10. Tabela configuracoes (Preferências do usuário)
    await db.query(`
      CREATE TABLE IF NOT EXISTS configuracoes (
          usuario_id INT PRIMARY KEY REFERENCES Usuarios(Id) ON DELETE CASCADE,
          whatsapp_template TEXT,
          privacidade_global BOOLEAN DEFAULT FALSE,
          regras_sync JSONB DEFAULT '[]'::jsonb
      )
    `);

    await db.query(`ALTER TABLE configuracoes ADD COLUMN IF NOT EXISTS privacidade_global BOOLEAN DEFAULT FALSE`);
    await db.query(`ALTER TABLE configuracoes ADD COLUMN IF NOT EXISTS regras_sync JSONB DEFAULT '[]'::jsonb`);

    // Adiciona a nova coluna para o valor mínimo da divisão da casa
    await db.query(`
      ALTER TABLE configuracoes ADD COLUMN IF NOT EXISTS divisao_casa_minimo NUMERIC(10, 2) DEFAULT 750.00
    `);

    // Flag para controle de onboarding (Wave 4 SaaS)
    await db.query(`
      ALTER TABLE configuracoes ADD COLUMN IF NOT EXISTS onboarding_completed BOOLEAN DEFAULT FALSE
    `);

    // 11. Campo passwordVersion para invalidação de sessões (Feature: Alterar Senha)
    await db.query(`
      ALTER TABLE Usuarios ADD COLUMN IF NOT EXISTS passwordVersion INT DEFAULT 0
    `);

    // 12. Tabela de sessões (session store persistente — sobrevive a restart)
    await db.query(`
      CREATE TABLE IF NOT EXISTS sessoes (
          sid VARCHAR(255) PRIMARY KEY,
          sess JSON NOT NULL,
          expire TIMESTAMPTZ NOT NULL
      )
    `);
    await db.query('CREATE INDEX IF NOT EXISTS idx_sessoes_expire ON sessoes(expire)');

    // 13. Recorrências do cartão (seguro, assinaturas, mensalidades)
    // Antes eram modeladas como "TotalParcelas = 99"; agora têm identidade própria,
    // dia de cobrança e rateio por pessoa (participantes em JSONB).
    await db.query(`
      CREATE TABLE IF NOT EXISTS recorrencias (
          id SERIAL PRIMARY KEY,
          usuario_id INT NOT NULL REFERENCES Usuarios(Id) ON DELETE CASCADE,
          descricao VARCHAR(255) NOT NULL,
          valor_total NUMERIC(18, 2) NOT NULL,
          dia_cobranca INT,
          cartao_label VARCHAR(120),
          participantes JSONB NOT NULL DEFAULT '[]'::jsonb,
          ativo BOOLEAN NOT NULL DEFAULT TRUE,
          inicio_mes INT,
          inicio_ano INT,
          criado_em TIMESTAMP DEFAULT NOW()
      )
    `);
    await db.query('CREATE INDEX IF NOT EXISTS idx_recorrencias_usuario ON recorrencias(usuario_id, ativo)');

    // 13b. Vínculo do lançamento com a recorrência que o gerou.
    // Sem isso o motor casa recorrência por similaridade de texto (frágil).
    await db.query(`
      ALTER TABLE Lancamentos ADD COLUMN IF NOT EXISTS RecorrenciaId INT
        REFERENCES recorrencias(id) ON DELETE SET NULL
    `);

    // 14. Cache da última sincronização com a Pluggy (fatura aberta + transações)
    // Evita bater na API a cada render; o botão "sincronizar" atualiza.
    await db.query(`
      CREATE TABLE IF NOT EXISTS pluggy_sync (
          usuario_id INT PRIMARY KEY REFERENCES Usuarios(Id) ON DELETE CASCADE,
          item_id VARCHAR(64),
          account_id VARCHAR(64),
          cartao_label VARCHAR(120),
          fatura_id VARCHAR(64),
          fatura_total NUMERIC(18, 2),
          fatura_vencimento DATE,
          data_fechamento DATE,
          transacoes JSONB,
          atualizado_em TIMESTAMP DEFAULT NOW()
      )
    `);

    // 14b. Histórico de faturas (snapshot por fatura). O pluggy_sync guarda só a
    // fatura aberta e é sobrescrito a cada sync; sem este histórico o motor só pode
    // ser calibrado contra o mês corrente. Cada sync grava/atualiza o snapshot da
    // fatura em aberto, e o registro dela fica com o último estado antes de fechar.
    await db.query(`
      CREATE TABLE IF NOT EXISTS pluggy_faturas (
          usuario_id INT NOT NULL REFERENCES Usuarios(Id) ON DELETE CASCADE,
          fatura_id VARCHAR(64) NOT NULL,
          cartao_label VARCHAR(120),
          fatura_total NUMERIC(18, 2),
          fatura_vencimento DATE,
          data_fechamento DATE,
          transacoes JSONB NOT NULL DEFAULT '[]'::jsonb,
          criado_em TIMESTAMP DEFAULT NOW(),
          atualizado_em TIMESTAMP DEFAULT NOW(),
          PRIMARY KEY (usuario_id, fatura_id)
      )
    `);
    await db.query(
      'CREATE INDEX IF NOT EXISTS idx_pluggy_faturas_usuario_venc ON pluggy_faturas(usuario_id, fatura_vencimento)'
    );

    // 15. Dispositivos autorizados a capturar compra (app Android).
    // O token é guardado só como hash: o APK nunca carrega o API_TOKEN global, que
    // abre rotas de dono como o copiar-mensal.
    await db.query(`
      CREATE TABLE IF NOT EXISTS dispositivos (
          id SERIAL PRIMARY KEY,
          usuario_id INT NOT NULL REFERENCES Usuarios(Id) ON DELETE CASCADE,
          nome VARCHAR(80) NOT NULL,
          token_hash VARCHAR(64) NOT NULL UNIQUE,
          criado_em TIMESTAMP DEFAULT NOW(),
          ultimo_uso_em TIMESTAMP,
          revogado_em TIMESTAMP
      )
    `);

    // 16. Fila de compras capturadas (notificação ou Open Finance).
    // A captura é um fato bruto: só vira lançamento depois da confirmação humana
    // (dono/descrição), porque a maior parte das compras é de terceiros.
    // origem_id é a chave de idempotência do aparelho (id da notificação), não um
    // hash de valor + minuto, que perderia compras iguais e duplicaria no reenvio.
    await db.query(`
      CREATE TABLE IF NOT EXISTS compras_capturadas (
          id SERIAL PRIMARY KEY,
          usuario_id INT NOT NULL REFERENCES Usuarios(Id) ON DELETE CASCADE,
          origem VARCHAR(20) NOT NULL DEFAULT 'notificacao',
          fonte VARCHAR(120) NOT NULL,
          origem_id VARCHAR(160) NOT NULL,
          titulo VARCHAR(200),
          texto_bruto TEXT,
          valor NUMERIC(18, 2),
          estabelecimento VARCHAR(200),
          cartao_final VARCHAR(4),
          ocorrida_em TIMESTAMP,
          status VARCHAR(20) NOT NULL DEFAULT 'pendente',
          erro_parse TEXT,
          lancamento_id INT,
          criado_em TIMESTAMP DEFAULT NOW(),
          confirmado_em TIMESTAMP,
          CONSTRAINT uq_compras_capturadas_origem UNIQUE (usuario_id, origem_id)
      )
    `);
    await db.query(
      'CREATE INDEX IF NOT EXISTS idx_compras_capturadas_usuario_status ON compras_capturadas(usuario_id, status)'
    );
    await db.query(
      'CREATE INDEX IF NOT EXISTS idx_compras_capturadas_ocorrida ON compras_capturadas(usuario_id, ocorrida_em DESC)'
    );

    console.log('✅ Database inicializado com sucesso.');
  } catch (err) {
    console.error('❌ Erro ao inicializar o database:', err.message);
  }
}

module.exports = initDatabase;
