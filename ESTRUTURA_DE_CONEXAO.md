# Estrutura de código das conexões
## Front-end (GitHub Pages) → API (Render) → Banco (Supabase)

Este documento tem duas partes: **diagnóstico** (seções 2–4: como o código deste projeto conecta os serviços) e **receita** (seções 6–9: o esqueleto copiável, a ordem de montagem, os critérios de aceite e um prompt para outra IA replicar). O objetivo é que o mesmo processo, com as adaptações de domínio indicadas, funcione em outro projeto.

**Publicação final:** o site fica no **GitHub Pages** (`https://<usuario>.github.io/<repo>/`), gratuito e com HTTPS. Render e Supabase entram apenas como back-end dos planos free (ver 1.1).

Sumário rápido: [o que conecta o quê](#1-o-que-conecta-o-quê) · [banco](#2-camada-do-banco-supabase) · [API](#3-camada-da-api-render) · [front](#4-camada-do-front-github-pages) · [receita](#6-receita-de-replicação-do-zero-na-ordem-que-funciona) · [reutilizável x domínio](#7-o-que-é-reutilizável-e-o-que-é-do-domínio) · [prova da conexão](#8-como-provar-que-a-conexão-foi-replicada-critérios-de-aceite) · [pontos de atenção](#11-pontos-de-atenção-encontrados-no-projeto)

---

## 1. O que conecta o quê

| Conexão | Onde está no código | Tecnologia |
|---|---|---|
| Front ↔ API | `login.js` e `admin.js` (constante `API_URL` + `fetch`) | HTTP/JSON |
| API ↔ Banco | `server.js` (objeto `pool` do pacote `pg`) | Protocolo PostgreSQL |
| API ↔ Navegador | `server.js` (middleware `cors`) | CORS |
| Hospedagem do front | `server.js` (`express.static`) **e** GitHub Pages | Arquivos estáticos |
| Configuração sensível | `.env` (local) / Environment Variables (Render) | Variáveis de ambiente |

```
GitHub Pages (URL final, grátis)   Render (API, free)              Supabase (DB, free)
────────────────────────────────   ─────────────────               ────────────────────
index.html ─┐
login.html ─┼─ login.js ──fetch──> server.js ──pool.query()──────> PostgreSQL
admin.html ─┘  admin.js   (HTTPS)     │  (pg + ssl)
                                     └─ express.static (fallback opcional)
```

Estrutura de arquivos e responsabilidade:

```
PortfolioVirtual/
├── index.html          # front (estático) — servido pelo Pages e pelo Render
├── login.html          # front (estático)
├── admin.html          # front (estático)
├── script.js           # front: sessão (localStorage) + redirecionamentos
├── login.js            # CONEXÃO 1: chama POST /api/auth/login
├── admin.js            # CONEXÃO 1: chama /api/admin/usuarios (com Bearer token)
├── style.css           # front (estático)
├── .env                # credenciais locais (NÃO versionado)
├── package.json        # define "npm start" → node server.js
└── server.js           # CONEXÕES 2, 3 e 4: banco, CORS e arquivos estáticos
```

### 1.1 O site final é o GitHub Pages (e é gratuito)

- **URL que a banca acessa (neste projeto):** `https://gabrielgb-dev.github.io/PortfolioVirtual/` — arquivos estáticos, HTTPS incluso, sem domínio próprio e sem custo. Em outro projeto, o formato é `https://<usuario>.github.io/<repo>/`.
- O **Render não é o site**: é a API que o Pages consome. O `express.static` do `server.js` existe apenas como *fallback* (`onrender.com/login.html`); a URL divulgada e avaliada é a do Pages.
- O Pages grátis exige repositório **público**.
- O Pages **não executa Node**; por isso a API precisa do Render. É exatamente essa limitação que origina a arquitetura de 3 camadas deste documento.
- Como o `script.js` exige sessão, a primeira tela na URL do Pages é o **login**: as credenciais de demonstração devem ser entregues à banca separadamente (nunca no repositório).

Custos e limites do fluxo gratuito:

| Serviço | Limite do plano free | Efeito prático | Mitigação |
|---|---|---|---|
| GitHub Pages | repositório público; ~1 GB; ~100 GB/mês | site sempre no ar | nenhuma |
| Render | instância free dorme após ~15 min sem acesso | 1ª chamada leva 30–60 s | avisar a banca; keep-alive (Passo 8) |
| Supabase | projeto free pausa após ~7 dias sem atividade | login falha até reativar | keep-alive (Passo 8) |

Nenhum cartão é necessário nesse fluxo. Plano pago só muda desempenho (Render sem dormir) e limites — não muda a estrutura de código.

---

## 2. Camada do banco (Supabase)

O projeto **não usa o SDK `@supabase/supabase-js`**. Ele conecta direto no PostgreSQL do Supabase pelo driver `pg`, usando a *connection string* que o Supabase fornece.

### 2.1 A variável de conexão

`server.js` (início):

```js
require('dotenv').config();   // carrega o .env local
```

```js
// .env (modelo)
DATABASE_URL=postgresql://postgres:SENHA@db.PROJECT_REF.supabase.co:5432/postgres
JWT_SECRET=uma-string-aleatoria-longa
```

No Render **não existe arquivo `.env`**: as mesmas variáveis são cadastradas no painel (Environment) e o `dotenv` simplesmente não encontra o arquivo (sem erro).

> **Se o Render não conectar na porta 5432** (rede/IPv4 ou limite de conexões), troque apenas a string para o *pooler*: `postgresql://postgres.PROJECT_REF:SENHA@aws-0-REGIAO.pooler.supabase.com:6543/postgres`. O código não muda.

### 2.2 O pool de conexões

`server.js`, linhas 60–64:

```js
const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
});
```

- `Pool` mantém conexões abertas e as reaproveita entre requisições.
- `ssl` é **obrigatório** no Supabase; `rejectUnauthorized: false` aceita o certificado do provedor.
- Nenhuma credencial fica escrita no código: tudo vem de `process.env`.

### 2.3 Como o código consulta o banco

Todas as consultas usam `pool.query` com **parâmetros posicionais** (`$1`, `$2`), o que evita SQL injection:

```js
// login: procura o e-mail em cada tabela de perfil
const result = await pool.query(
    `SELECT id, nome, email, senha FROM ${tabela} WHERE email = $1 AND ativo = TRUE LIMIT 1`,
    [email]
);
```

```js
// listagem de eixos (usada também como teste de conexão)
app.get('/api/eixos', asyncHandler(async (req, res) => {
    const result = await pool.query('SELECT * FROM eixos ORDER BY ordem');
    res.json(result.rows);
}));
```

Observações de estrutura:

- O nome da tabela vem de um mapa fixo, nunca do usuário:

```js
const TABELAS = { admin: 'admins', professor: 'professores', estudante: 'estudantes' };
```

- `asyncHandler` transforma erro de Promise em resposta HTTP:

```js
const asyncHandler = fn => (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch(next);
```

- O erro de unicidade do PostgreSQL (`23505`) é traduzido para HTTP 409:

```js
app.use((err, req, res, next) => {
    if (err.code === '23505') return res.status(409).json({ erro: 'Registro duplicado.' });
    res.status(500).json({ erro: 'Erro interno do servidor.' });
});
```

### 2.4 Senhas

O banco guarda **hash bcrypt**, nunca a senha:

```js
const hash = await bcrypt.hash(senha, 10);                    // ao criar
if (await bcrypt.compare(senha, u.senha)) { /* autentica */ } // ao logar
```

---

## 3. Camada da API (Render)

### 3.1 O que o Render executa

`package.json`:

```json
"main": "server.js",
"scripts": { "start": "node server.js" }
```

O Render apenas roda `npm install` e `npm start`. O servidor escuta na porta injetada por ele:

```js
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Servidor rodando em http://localhost:${PORT}`));
```

### 3.2 CORS: a ligação entre github.io e onrender.com

Front e API ficam em **domínios diferentes** (`*.github.io` e `*.onrender.com`). Sem essa configuração, o navegador bloquearia o `fetch`. É o middleware que autoriza a chamada:

```js
app.use(cors({
    origin: function (origin, callback) {
        return callback(null, true);   // aceita qualquer origem (inclusive sem origem)
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization']
}));

app.options('*', cors()); // responde ao preflight do navegador
```

> Para produção, o `origin` pode ser trocado por uma lista fixa (ex.: só a URL do Pages). A estrutura continua a mesma.
>
> A origem considerada pelo navegador é o **domínio**: `https://<usuario>.github.io`. O subcaminho do repositório (`/PortfolioVirtual/`) **não** entra na regra de CORS.

### 3.3 JWT: como a API mantém a sessão

O login gera um token assinado com `JWT_SECRET`:

```js
const token = jwt.sign(
    { id: usuario.id, nome: usuario.nome, email: usuario.email, role: usuario.role },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '2h' }
);
res.json({ token, usuario });
```

As rotas protegidas leem esse token do header `Authorization`:

```js
function autenticar(req, res, next) {
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
    if (!token) return res.status(401).json({ erro: 'Token não enviado.' });
    try {
        req.usuario = jwt.verify(token, process.env.JWT_SECRET);
        next();
    } catch {
        res.status(401).json({ erro: 'Token inválido.' });
    }
}
```

E o perfil é verificado por papel:

```js
app.get('/api/admin/usuarios/:tipo', autenticar, exigirRole('admin'), /* ... */);
```

Só `admin` passa; aluno/professor recebem `403`. É a **autorização real** — a checagem feita no front é só conveniência.

### 3.4 O Render também serve o front (fallback, não é a URL do site)

```js
app.use(express.static(path.join(__dirname), { index: 'login.html' }));
```

Consequência: os mesmos arquivos HTML/CSS/JS publicados no GitHub Pages também rodam em `https://portfoliovirtual.onrender.com/login.html`. Isso não cria uma segunda API nem substitui o site — é apenas uma segunda cópia do front, útil para testar a API isoladamente. **A URL divulgada e avaliada é a do GitHub Pages.**

Há uma proteção extra que só existe no Render:

```js
app.get('/admin.html', (req, res, next) => {
    const token = req.query.token;
    if (!token) return res.redirect('/login.html');
    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        if (decoded.role !== 'admin') return res.redirect('/login.html');
        next();
    } catch { res.redirect('/login.html'); }
});
```

No GitHub Pages esse middleware não existe (é hospedagem estática); lá a proteção é só no cliente (`admin.js` redireciona quem não é admin).

---

## 4. Camada do front (GitHub Pages)

O GitHub Pages **não executa back-end**: ele só entrega os arquivos. Portanto, toda a conexão com a API é feita no JavaScript do navegador.

### 4.1 O ponto único de endereço da API

`login.js` e `admin.js`, linha 2:

```js
const API_URL = 'https://portfoliovirtual.onrender.com';
```

É a URL **absoluta** do Render — necessária porque o front está em outro domínio. `script.js` também declara a constante, mas não a utiliza.

### 4.2 Login: POST com JSON

`login.js`:

```js
fetch(`${API_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha })
})
    .then(resp => resp.json())
    .then(dados => {
        if (dados.erro) throw new Error(dados.erro);
        localStorage.setItem('token', dados.token);
        localStorage.setItem('usuario', JSON.stringify(dados.usuario));
        window.location.href = 'index.html';
    });
```

O que acontece: a resposta da API é guardada no `localStorage` e usada nas próximas chamadas.

### 4.3 Chamadas autenticadas: header Bearer

`admin.js`:

```js
async function api(path, opts = {}) {
    const headers = { Authorization: `Bearer ${token}` };
    if (opts.body) headers['Content-Type'] = 'application/json';

    const resp = await fetch(`${API_URL}/api` + path, { ...opts, headers });

    if (resp.status === 401) {           // token expirado/inválido
        localStorage.clear();
        window.location.href = 'login.html';
        return;
    }

    const dados = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(dados.erro || 'Erro na requisição.');
    return dados;
}
```

Toda operação do painel passa por essa função: `GET`, `POST`, `PUT` e `DELETE` em `/api/admin/usuarios`.

### 4.4 Sessão no navegador

`script.js` decide se o usuário pode ver o portfólio:

```js
const token = localStorage.getItem('token');
if (!token || !usuario) {
    window.location.href = 'login.html';   // sem sessão, volta ao login
    return;
}
```

E, para admin, monta o link do painel com o token na query string:

```js
if (usuario.role === 'admin') {
    const linkAdmin = document.getElementById('link-admin');
    linkAdmin.href = 'admin.html?token=' + encodeURIComponent(token);
}
```

### 4.5 Por que os caminhos dos assets são relativos

O site é publicado em um **subcaminho** (`/PortfolioVirtual/`). Por isso o HTML usa `./img/...`, `./CV/...`, `./Portfólio Vertical/...`:

```html
<img src="./img/Foto Portfólio.png" alt="Gabriel Feitosa">
```

Se fosse `/img/...`, o navegador procuraria em `usuario.github.io/img/...` e a imagem quebraria. Regra: **nunca usar caminho absoluto no front**.

---

## 5. O fluxo completo, em ordem de código

```
1. Navegador abre https://gabrielgb-dev.github.io/PortfolioVirtual/
      └─ script.js (linhas 240-246): sem token → redireciona para login.html

2. login.html → login.js
      └─ fetch(`${API_URL}/api/auth/login`, { email, senha })

3. Render: server.js
      ├─ cors()          → autoriza a origem github.io
      ├─ express.json()  → lê o corpo da requisição
      ├─ loginLimiter    → 30 tentativas / 15 min
      ├─ pool.query()    → consulta admins, professores, estudantes
      ├─ bcrypt.compare  → valida a senha
      └─ jwt.sign        → devolve { token, usuario }

4. login.js salva token/usuario no localStorage → index.html

5. Ações do painel → admin.js → fetch com Authorization: Bearer <token>
      └─ server.js: autenticar → exigirRole('admin') → pool.query()
```

---

## 6. Receita de replicação (do zero, na ordem que funciona)

Use esta sequência em qualquer projeto. Cada passo depende do anterior.

### Passo 1 — dependências

```bash
npm init -y
npm i express cors helmet express-rate-limit pg bcrypt jsonwebtoken dotenv
npm i -D nodemon
```

`package.json` precisa expor o start (é o comando que o Render executa):

```json
"main": "server.js",
"scripts": { "start": "node server.js", "dev": "nodemon server.js" }
```

### Passo 2 — as variáveis (a "tomada" de cada conexão)

`.env` local **e** Environment Variables no Render usam exatamente os mesmos nomes:

```dotenv
DATABASE_URL=postgresql://postgres:SENHA@db.PROJECT_REF.supabase.co:5432/postgres
JWT_SECRET=uma-string-aleatoria-longa
JWT_EXPIRES_IN=2h
```

Regra: **o código só lê `process.env`** — nunca escreva a URL do banco ou o segredo dentro de `.js`. O `.env` fica no `.gitignore` (junto com `node_modules/`); no Render ele é substituído pelo painel.

### Passo 3 — `server.js`: esqueleto copiável

Este é o arquivo que concentra as conexões. Copie, e troque apenas o que estiver marcado como `[DOMÍNIO]`:

```js
require('dotenv').config();

const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { Pool } = require('pg');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

// Falha cedo: sem segredo não há token válido
if (!process.env.JWT_SECRET) {
  console.error('Defina JWT_SECRET');
  process.exit(1);
}

const app = express();

// ---------- [1] HEADERS + CORS: autorizam o front de outro domínio ----------
app.use(helmet({ contentSecurityPolicy: false })); // CSP off se o HTML usa onclick/onsubmit
app.use(cors({
  origin: (origin, cb) => cb(null, true), // produção: ['https://usuario.github.io']
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
app.options('*', cors());              // responde ao preflight

app.use(express.json());               // antes das rotas que recebem body

// ---------- [2] BANCO: única porta para o Supabase ----------
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

// ---------- [3] AUTH: token chega pelo header ----------
function autenticar(req, res, next) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token) return res.status(401).json({ erro: 'Token não enviado.' });
  try {
    req.usuario = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ erro: 'Token inválido.' });
  }
}

function exigirRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.usuario?.role)) return res.status(403).json({ erro: 'Acesso negado.' });
    next();
  };
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: { erro: 'Muitas tentativas. Tente novamente em alguns minutos.' }
});

// ---------- [4] ROTAS ----------
// 4.a) sonda de conexão (não depende do domínio)
app.get('/api/ping', async (req, res, next) => {
  try {
    const r = await pool.query('select now() as agora');
    res.json({ ok: true, banco: r.rows[0].agora });
  } catch (e) { next(e); }
});

// 4.b) [DOMÍNIO] login: troque a tabela e as colunas do seu projeto
// (no projeto original, a mesma lógica é aplicada a admins, professores e estudantes)
app.post('/api/auth/login', loginLimiter, async (req, res, next) => {
  try {
    const { email, senha } = req.body;
    if (!email || !senha) return res.status(400).json({ erro: 'Informe e-mail e senha.' });

    const r = await pool.query(
      'SELECT id, nome, email, senha, role FROM usuarios WHERE email = $1 AND ativo = TRUE LIMIT 1',
      [email]
    );
    const u = r.rows[0];
    if (!u || !(await bcrypt.compare(senha, u.senha))) {
      return res.status(401).json({ erro: 'Usuário ou senha incorretos.' });
    }

    const token = jwt.sign(
      { id: u.id, nome: u.nome, email: u.email, role: u.role },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '2h' }
    );
    res.json({ token, usuario: { id: u.id, nome: u.nome, email: u.email, role: u.role } });
  } catch (e) { next(e); }
});

// 4.c) [DOMÍNIO] rota protegida de exemplo
app.get('/api/admin/usuarios', autenticar, exigirRole('admin'), async (req, res, next) => {
  try {
    const r = await pool.query('SELECT id, nome, email, ativo FROM usuarios ORDER BY nome');
    res.json(r.rows);
  } catch (e) { next(e); }
});

// ---------- [5] STATIC: o front também roda no Render ----------
app.use(express.static(path.join(__dirname), { index: 'login.html' }));

// ---------- [6] ERROS: sempre por último ----------
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ erro: 'Erro interno do servidor.' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Servidor em http://localhost:${PORT}`));
```

### Passo 4 — por que essa ordem de blocos importa

| Ordem | Bloco | Se inverter, quebra |
|---|---|---|
| 1º | `helmet()` | o header CSP pode bloquear scripts inline (`onsubmit=`) |
| 2º | `cors()` | o front em outro domínio recebe bloqueio de CORS |
| 3º | `express.json()` | `req.body` chega `undefined` nas rotas POST |
| 4º | rotas `/api/*` | o `express.static` pode responder antes da API |
| 5º | `express.static` | o front não é servido no Render |
| 6º | error handler | erros voltam como HTML padrão em vez de JSON |

### Passo 5 — o contrato front ↔ API

O front não precisa saber de banco; ele só precisa cumprir este contrato:

| Ação | Front envia | API devolve | Prova de que a conexão existe |
|---|---|---|---|
| Login | `POST /api/auth/login` com `{ email, senha }` | `200` + `{ token, usuario }` | query + `bcrypt.compare` + `jwt.sign` |
| Chamada autenticada | header `Authorization: Bearer <token>` | `200` + JSON | middleware `autenticar` |
| Token inválido/expirado | — | `401` | `jwt.verify` falhou |
| Papel sem permissão | — | `403` | `exigirRole` barrou |
| Logout | `localStorage.clear()` | — | não há sessão no servidor |

Implementação mínima no front (o restante é UI):

```js
// config.js — UM lugar só para a URL
window.APP_CONFIG = { API_URL: 'https://SUA-API.onrender.com' };

// chamada autenticada reutilizável
async function api(path, opts = {}) {
  const token = localStorage.getItem('token');
  const headers = { Authorization: `Bearer ${token}` };
  if (opts.body) headers['Content-Type'] = 'application/json';

  const resp = await fetch(window.APP_CONFIG.API_URL + '/api' + path, { ...opts, headers });
  if (resp.status === 401) { localStorage.clear(); location.href = 'login.html'; }
  const dados = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(dados.erro || 'Erro na requisição.');
  return dados;
}
```

Cada HTML carrega o config **antes** dos demais scripts:

```html
<script src="config.js"></script>
<script src="login.js"></script>
```

### Passo 6 — o banco precisa existir antes

O `server.js` **não cria tabelas**: ele só consulta. Então, antes do primeiro login, o schema tem que estar aplicado (SQL Editor do Supabase). Estrutura mínima para o esqueleto acima:

```sql
create table usuarios (
  id serial primary key,
  nome varchar(100) not null,
  email varchar(100) unique not null,
  senha varchar(255) not null,     -- hash bcrypt, nunca texto puro
  role varchar(20) not null default 'user',
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
```

O admin inicial é criado por script local (hash bcrypt), não pela API.

### Passo 7 — onde cada coisa roda

| Peça | Comando/configuração | O que muda no código |
|---|---|---|
| Front (site público) | GitHub Pages: branch `main`, pasta `/(root)` | `API_URL` (uma linha) |
| API | Render: `npm install` + `npm start`, variáveis de ambiente | nada |
| Banco | schema aplicado no Supabase, `DATABASE_URL` no Render | nada |

> O deploy não altera a estrutura de conexão. Ele só fornece **valores** para as mesmas três variáveis. A URL final do site é `https://<usuario>.github.io/<repo>/`.

### Passo 8 — manter o gratuito ativo (opcional, recomendado para a banca)

No plano free, o Render dorme após ~15 min e o Supabase pausa o projeto após ~7 dias sem atividade. Um ping periódico resolve os dois. Em repositório público, o GitHub Actions é gratuito:

```yaml
# .github/workflows/keep-alive.yml
name: keep-alive
on:
  schedule: [{ cron: '0 9 */3 * *' }]   # a cada 3 dias
  workflow_dispatch:
jobs:
  ping:
    runs-on: ubuntu-latest
    steps:
      - run: curl -sS --max-time 120 https://SUA-API.onrender.com/api/ping
```

Isso **não altera o código da aplicação**: apenas mantém a API acordada e registra atividade no banco. O `api/ping` é a mesma sonda do esqueleto (seção 6, Passo 3).

---

## 7. O que é reutilizável e o que é do domínio

Esta é a separação que garante que a receita funcione em outro projeto:

| Reutilizável (conexão) | Específico do domínio (adaptar) |
|---|---|
| `new Pool({ connectionString, ssl })` | nome das tabelas e colunas |
| `app.use(cors({...}))` + `app.options('*', cors())` | rotas (`/api/...`) |
| `autenticar` / `exigirRole` (JWT) | consulta SQL do login |
| `loginLimiter` | regras de negócio |
| `express.static` + `PORT` | HTML/CSS/JS do front |
| `fetch` com `API_URL` absoluta + Bearer | telas e formulários |
| error handler + códigos `401/403/409/500` | mensagens de erro exibidas |

Regra prática: **se o código fala com o Supabase, com o domínio do front ou com variável de ambiente, ele é de conexão e não muda. Se ele fala de “usuário, produto, pedido...”, é do domínio e muda.**

---

## 8. Como provar que a conexão foi replicada (critérios de aceite)

Execute na ordem. Cada teste isola uma camada:

| # | Teste | Comando/ação | Resultado que prova |
|---|---|---|---|
| 1 | Servidor sobe | `npm start` | log `Servidor em http://localhost:3000` sem crash |
| 2 | Banco conectado | `GET /api/ping` | `200` + `{ ok: true, banco: "<timestamp>" }` |
| 3 | SSL ativo | `GET /api/ping` no Render | `200` e **nenhum** `self signed certificate` no log |
| 4 | Login | `POST /api/auth/login` com usuário criado | `200` + `token` |
| 5 | Senha errada | mesmo POST com senha inválida | `401` |
| 6 | Autorização | `GET /api/admin/...` sem header | `401`; com token de outro papel → `403` |
| 7 | CORS | abrir o front publicado e olhar o DevTools | requisição `200`, **sem** erro de CORS |
| 8 | Front correto | login pela URL do Pages | redireciona para `index.html` e mantém sessão ao recarregar |
| 9 | Static no Render | abrir `https://SUA-API.onrender.com/login.html` | mesma tela de login |
| 10 | URL final gratuita | abrir `https://<usuario>.github.io/<repo>/` em aba anônima | site carrega sem domínio próprio e login funciona |
| 11 | Portabilidade | trocar `DATABASE_URL`/`API_URL` para outro projeto | testes 1–10 continuam passando |

Se os 11 passam, a estrutura de conexão foi replicada — independentemente do domínio do novo projeto.

---

## 9. Prompt de replicação para outra IDE/agente

```text
Tarefa: replicar a ESTRUTURA DE CONEXÃO (não o domínio) de um projeto
Front estático + API Node/Express + PostgreSQL, no padrão do repositório.

Leia ESTRUTURA_DE_CONEXAO.md e implemente, nesta ordem:
1. Instalar: express cors helmet express-rate-limit pg bcrypt jsonwebtoken dotenv.
2. Criar server.js com os blocos na ordem: helmet -> cors -> express.json ->
   rotas /api -> express.static -> error handler. O bloco [DOMÍNIO] deve ser
   adaptado às tabelas do novo projeto, mantendo o restante idêntico.
3. Usar SOMENTE estas variáveis: DATABASE_URL, JWT_SECRET, JWT_EXPIRES_IN.
   O pool deve usar ssl: { rejectUnauthorized: false }.
4. No front, centralizar a URL em config.js (window.APP_CONFIG.API_URL) e
   consumir a API com fetch + header Authorization: Bearer <token>.
5. Manter caminhos relativos nos assets do front.
6. Publicar o front no GitHub Pages (branch main, pasta raiz). A URL final do
   site é a do Pages; o express.static do Render é apenas fallback.
7. Provar a conexão com os 11 testes da seção 8, mostrando a saída de cada um.

Restrições:
- Não inventar nomes de tabelas/rotas sem ler o projeto.
- Não escrever segredos no código nem versionar .env.
- Não trocar o driver pg por SDK do Supabase: o contrato é PostgreSQL.
- Se algo divergir do padrão, listar a divergência antes de alterar.
```

---

## 10. Adaptando para outro projeto: só três pontos mudam

| O que trocar | Onde | Efeito |
|---|---|---|
| `DATABASE_URL` | `.env` (local) e Environment do Render | aponta para outro banco |
| `JWT_SECRET` | `.env` e Environment do Render | assina os tokens do novo sistema |
| `API_URL` | `config.js` (ou `login.js`/`admin.js`) | aponta o front para a nova API |

O restante da estrutura é reutilizável: `pool` + `cors` + rotas parametrizadas + `fetch` com Bearer.

### Checklist de conexão (5 itens)

- [ ] `DATABASE_URL` válida e com `ssl: { rejectUnauthorized: false }` no pool
- [ ] `JWT_SECRET` definido (o `server.js` encerra o processo sem ele)
- [ ] `cors()` registrado **antes** das rotas
- [ ] `API_URL` com **HTTPS**, sem barra no final
- [ ] `express.static` servindo a raiz (para o fallback no Render)

### Erros de conexão e o que significam no código

| Erro | Origem no código | Causa |
|---|---|---|
| `relation "admins" does not exist` | `pool.query` | tabela não criada no banco |
| `getaddrinfo ENOTFOUND` | `new Pool` | `DATABASE_URL` inválida |
| `self signed certificate` | `new Pool` | falta a opção `ssl` |
| `blocked by CORS policy` | `app.use(cors())` | middleware ausente/restritivo |
| `401 Token não enviado` | `autenticar` | front não enviou `Authorization` |
| `403 Acesso negado` | `exigirRole` | usuário não é `admin` |
| Imagem quebrada no Pages | `src` no HTML | caminho absoluto em vez de relativo |

---

## 11. Pontos de atenção encontrados no projeto

1. `database.sql` está em **MySQL** (`AUTO_INCREMENT`, `TINYINT`), mas o Supabase é PostgreSQL. O código não usa esse arquivo — o schema real é PostgreSQL.
2. `seed.js` importa `mysql2`, que não está no `package.json`; `npm run seed` falha.
3. O `.env` local usa `SUPABASE_URL`, mas o código lê `DATABASE_URL`.
4. `API_URL` aparece em `login.js`, `admin.js` e `script.js` — só os dois primeiros usam. Centralizar em `config.js` evita esquecimento na replicação.

---

**Resumo:** a conexão não está em ferramentas mágicas — está em quatro trechos de código: o `pool` do `pg` (banco), o `cors()` (navegador), o `express.static` (front) e o `fetch` com `API_URL` absoluto (cliente). Trocar `DATABASE_URL`, `JWT_SECRET` e `API_URL` move a aplicação inteira para outra conta ou outro projeto.
