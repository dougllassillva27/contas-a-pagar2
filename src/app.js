// ==============================================================================
// ✅ app.js — Ponto de entrada (modularizado)
// Apenas configuração do Express, sessão e montagem dos módulos...
// ==============================================================================

// CARREGA VARIÁVEIS DE AMBIENTE
require('dotenv').config();

const express = require('express');
const session = require('express-session');
const cookieParser = require('cookie-parser');
const compression = require('compression');
const helmet = require('helmet');
const path = require('path');

// Módulos internos
const db = require('./config/db');
const repo = require('./repositories/FinanceiroRepository');
const { authMiddleware, createApiAuth, createAuthHybrid } = require('./middlewares/auth');
const { criarDeviceAuth } = require('./middlewares/deviceAuth');
const requestLogger = require('./middlewares/logger');
const initDatabase = require('./helpers/initDatabase');
const infraRoutes = require('./routes/infraRoutes');
const publicRoutes = require('./routes/publicRoutes');
const integrationRoutes = require('./routes/integrationRoutes');
const notificacaoRoutes = require('./routes/notificacaoRoutes');
const apiRoutes = require('./routes/apiRoutes');
const authRoutes = require('./routes/authRoutes');
const telegramRoutes = require('./modules/botTelegram/telegramRoutes');
const dataHoraRoutes = require('./modules/dataHora/dataHoraRoutes');
const calcularLuzRoutes = require('./modules/calcularLuz/calcularLuzRoutes');
const { apiLimiter, notificacaoLimiter } = require('./middlewares/rateLimiter');
const { csrfProtect } = require('./middlewares/csrf');
const normalizePath = require('./middlewares/normalizePath');
const { loginBanMiddleware } = require('./middlewares/loginBan');
const { PostgresSessionStore } = require('./config/sessionStore');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;

const isProd = process.env.NODE_ENV === 'production';
const ENV_SESSION_SECRET = process.env.SESSION_SECRET;
const ENV_API_TOKEN = process.env.API_TOKEN;

if (isProd && (!ENV_SESSION_SECRET || !ENV_API_TOKEN)) {
  console.error('❌ ERRO CRÍTICO DE SEGURANÇA: SESSION_SECRET e API_TOKEN são obrigatórios em produção.');
  process.exit(1);
}

// Validação de segurança: API_TOKEN não deve ser igual a SESSION_SECRET
if (ENV_API_TOKEN && ENV_SESSION_SECRET && ENV_API_TOKEN === ENV_SESSION_SECRET) {
  console.warn('⚠️  ALERTA DE SEGURANÇA: API_TOKEN é igual ao SESSION_SECRET. Use valores distintos para reduzir superfície de ataque.');
}

const safeSessionSecret = ENV_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const safeApiToken = ENV_API_TOKEN || crypto.randomBytes(32).toString('hex');
app.locals.API_TOKEN = safeApiToken;

// ==============================================================================
// Configuração do Express
// ==============================================================================

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(compression());
// Helmet aplicado após nonce middleware (ver abaixo)
app.use(express.static(path.join(__dirname, '../public')));
app.use(express.json({ limit: '100kb' })); // Previne DoS por payload massivo
app.use(express.urlencoded({ extended: true, limit: '100kb' }));
app.use(cookieParser()); // Necessário para ler tokens persistentes
// ✅ Normalização de path (colapsa barras duplas: //api/... → /api/...) antes
// de qualquer roteamento/validação — defesa contra a causa raiz do incidente 30/09.
app.use(normalizePath);
app.use(requestLogger);

app.set('trust proxy', 1); // Confia no proxy do Render para habilitar cookies Secure em HTTPS

// Sessão persistente no Postgres: sobrevive a restart e não acumula memória.
// Em teste fica o MemoryStore para não exigir banco.
const sessionStore = process.env.NODE_ENV === 'test' ? undefined : new PostgresSessionStore();

// Cookie Secure só funciona sobre HTTPS: servido por HTTP, o navegador descarta o
// Set-Cookie e a sessão nunca é criada (sintoma: login sempre volta pra tela de login).
// Default continua sendo NODE_ENV === 'production'; o override existe para ambientes
// de teste servidos por HTTP (preview na Tailscale, localhost) — nunca use em produção.
function resolverCookieSecure() {
  const override = String(process.env.COOKIE_SECURE || '').trim().toLowerCase();
  if (['false', '0', 'off', 'nao', 'não'].includes(override)) return false;
  if (['true', '1', 'on', 'sim'].includes(override)) return true;
  return process.env.NODE_ENV === 'production';
}

// Ambiente servido por HTTP (preview/localhost). Governa duas coisas que só fazem
// sentido em HTTPS: o cookie Secure e o `upgrade-insecure-requests` da CSP — este
// último faz o navegador pedir CSS/manifest/favicon por https:// e falha com
// ERR_SSL_PROTOCOL_ERROR quando o servidor fala HTTP puro.
const servindoPorHttps = resolverCookieSecure();

app.use(
  session({
    secret: safeSessionSecret,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    cookie: {
      secure: servindoPorHttps,
      httpOnly: true, // Previne acesso via JavaScript (XSS)
      sameSite: 'strict', // Proteção contra CSRF
      maxAge: 24 * 60 * 60 * 1000, // 24 horas (tempo padrão da sessão)
    },
  })
);

// ==============================================================================
// Rotas de Infraestrutura (sem autenticação)
// ==============================================================================

app.use(infraRoutes);

// ==============================================================================
// Montagem de Rotas
// ==============================================================================

// 1. Integração Android (API com token) — antes do authMiddleware
app.use(integrationRoutes(repo, createApiAuth(safeApiToken)));

// 1.2 Captura por notificação do celular — token de APARELHO, não o API_TOKEN global
app.use(
  notificacaoRoutes({
    deviceAuth: criarDeviceAuth(),
    limiter: notificacaoLimiter,
  })
);

// 1.5 Bot Telegram (webhook) — antes do authMiddleware
app.use(telegramRoutes(repo));

// 2. Rotas públicas (login/logout) — antes de qualquer autenticação
// Login ban: bloqueia IPs com muitas falhas (antes do rate limiter)
app.use('/login', loginBanMiddleware);
// CSRF protection: gera token para formulários, valida em POSTs
app.use(csrfProtect);

// CSP Nonce: gera nonce único por request para scripts inline
app.use((req, res, next) => {
  res.locals.cspNonce = crypto.randomBytes(16).toString('base64');
  next();
});

// Helmet com CSP habilitado via nonce (substitui o placeholder acima)
// Removemos o helmet placeholder e aplicamos aqui com CSP dinâmico
app.use((req, res, next) => {
  // Aplica headers do helmet manualmente com CSP nonce-aware
  const nonce = res.locals.cspNonce;
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", `'nonce-${nonce}'`, "https://fonts.googleapis.com", "https://cdn.jsdelivr.net", "https://cdn.sheetjs.com"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https://fonts.gstatic.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com"],
        imgSrc: ["'self'", "data:", "https:"],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        scriptSrcAttr: ["'unsafe-inline'"], // Necessario: EJS usa onclick/onchange inline
        // Só em HTTPS: em HTTP o navegador reescreveria assets para https:// e quebraria
        upgradeInsecureRequests: servindoPorHttps ? [] : null,
      },
    },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    crossOriginEmbedderPolicy: false, // Desativado: EJS/CDNs externos podem quebrar
    crossOriginOpenerPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-origin' },
  })(req, res, next);
});

app.use(publicRoutes(repo));

// 2.5 Módulo Data/Hora — Protegido por Autenticação Híbrida (Sessão Web ou API Key para M2M)
app.use('/dataHora', createAuthHybrid(safeApiToken), dataHoraRoutes);

// ✅ Módulo Calcular Luz (protegido por sessão) - Rota versionada para cache busting
// Serve a interface estática (HTML/CSS/JS) do módulo.
app.use('/calcularLuz-v2', authMiddleware, express.static(path.join(__dirname, 'modules/calcularLuz/public')));

// Monta as rotas da API do módulo, também protegidas.
app.use('/calcularLuz-v2/api', authMiddleware, calcularLuzRoutes);

// 3. Middlewares de Autenticação
// ✅ Proteção principal: exige que exista user na session (restaurado ou logado agora)
app.use(authMiddleware);

// 4. Rotas protegidas (dashboard, CRUD, APIs)
// Aplica o rate limiter geral para todas as chamadas de API internas do dashboard
app.use('/api', apiLimiter);
app.use(apiRoutes(repo));
app.use(authRoutes(repo));

// ==============================================================================
// Error Handler Global (Failsafe final da esteira)
// Garante que exceções não tratadas retornem payloads JSON estruturados para o front
// ==============================================================================
app.use((err, req, res, next) => {
  console.error('[Global Error]', err.stack);
  const status = err.status || 500;
  const message = err.message || 'Erro Interno do Servidor';

  if (req.originalUrl.startsWith('/api') || req.xhr || req.headers.accept?.includes('application/json')) {
    return res.status(status).json({ success: false, error: message });
  }
  res.status(status).send(`<h1>Erro ${status}</h1><p>${message}</p>`);
});

// ==============================================================================
// Iniciar Servidor (apenas quando rodado diretamente, não em testes)
// ==============================================================================

if (require.main === module) {
  initDatabase().then(() => {
    console.log('====================================================');
    console.log('🚀 Servidor rodando na porta ' + PORT);
    console.log('📅 Data: ' + new Date().toLocaleString('pt-BR'));
    console.log('🌐 Ambiente: ' + (process.env.NODE_ENV || 'development'));
    console.log('🔗 Link: http://localhost:' + PORT);
    console.log('====================================================');
    app.listen(PORT);
  });
}

// Exporta para uso em testes (supertest)
module.exports = app;
