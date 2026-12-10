import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { pool, withTransaction, mensagemErroBanco } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '..', '.env') });
dotenv.config({ path: path.join(__dirname, '..', '.env') });

/* Falha cedo: sem JWT_SECRET e DATABASE_URL o servidor não deve subir */
if (!process.env.JWT_SECRET) {
    console.error('❌ Defina JWT_SECRET nas variáveis de ambiente.');
    process.exit(1);
}
if (!process.env.DATABASE_URL) {
    console.error('❌ Defina DATABASE_URL nas variáveis de ambiente.');
    process.exit(1);
}

/* Versão única lida do package.json */
const PKG = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const VERSAO = PKG.version;

const app = express();

/* ============ [1] HEADERS + CORS (autorizam GitHub Pages → Render) ============ */
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({
    origin: (_origin, cb) => cb(null, true),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization']
}));
app.options('*', cors());

/* ============ [2] BODY PARSER ============ */
app.use(express.json());

/* ============ [3] AUTENTICAÇÃO JWT + RATE LIMIT ============ */
function autenticar(req, res, next) {
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : null;
    if (!token) return res.status(401).json({ ok: false, erro: 'Token não enviado.' });
    try {
        req.usuario = jwt.verify(token, process.env.JWT_SECRET);
        next();
    } catch {
        res.status(401).json({ ok: false, erro: 'Token inválido ou expirado.' });
    }
}

/* Valida o token caso o header Authorization seja enviado (retornando 401 se inválido),
   permitindo transição suave enquanto o front-end estático está sendo adaptado. */
function autenticarSeEnviado(req, res, next) {
    const auth = req.headers.authorization || '';
    if (!auth.startsWith('Bearer ')) return next();
    const token = auth.slice(7).trim();
    if (!token) return next();
    try {
        req.usuario = jwt.verify(token, process.env.JWT_SECRET);
        next();
    } catch {
        res.status(401).json({ ok: false, erro: 'Token inválido ou expirado.' });
    }
}

function exigirRole(...roles) {
    return (req, res, next) => {
        if (!roles.includes(req.usuario?.role)) {
            return res.status(403).json({ ok: false, erro: 'Acesso negado.' });
        }
        next();
    };
}

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, erro: 'Muitas tentativas. Tente novamente em alguns minutos.' }
});

/* Helpers de resposta e validação */
const ok = (res, data) => res.json({ ok: true, data });

const erro = (mensagem, httpStatus = 400) => {
    const e = new Error(mensagem);
    e.httpStatus = httpStatus;
    return e;
};

const fail = (res, err, code = 400) => {
    if (err?.code === '23505') {
        return res.status(409).json({ ok: false, erro: err.mensagemNegocio || 'Registro duplicado.' });
    }
    if (err?.code === '23503') {
        return res.status(400).json({ ok: false, erro: 'Registro relacionado não encontrado.' });
    }
    const status = Number.isInteger(err?.httpStatus) ? err.httpStatus : code;
    if (typeof err?.code === 'string') {
        console.error('[TecSource] erro PostgreSQL:', err.code, err.message || err);
        return res.status(500).json({ ok: false, erro: 'Erro interno no servidor.' });
    }
    if (status >= 500) console.error('[TecSource]', err);
    return res.status(status).json({
        ok: false,
        erro: status >= 500 ? 'Erro interno no servidor.' : (err?.message || 'Erro interno.')
    });
};

const DECIMAL_MAX = 99999999.99;
const MAX_ROLOS_LOTE = 100;
const TENTATIVAS_CODIGO = 5;

const num = v => {
    if (v === '' || v === null || v === undefined || typeof v === 'boolean') return NaN;
    if (typeof v !== 'string') return Number(v);
    const s = v.trim();
    if (s.includes(',') && s.includes('.')) {
        return Number(s.lastIndexOf(',') > s.lastIndexOf('.')
            ? s.replace(/\./g, '').replace(',', '.')
            : s.replace(/,/g, ''));
    }
    return Number(s.replace(',', '.'));
};

const quantidadeRolos = v => {
    if (v === '' || v === null || v === undefined) return 1;
    return Number(v);
};

const chaveCliente = valor => {
    const s = String(valor ?? '').trim();
    return s ? s.slice(0, 64) : null;
};

const duracaoValida = v => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 50 || n > 600000) return null;
    return Math.round(n);
};

/* Expressão SQL de data local em Brasília para janelas diárias consistentes no Supabase (UTC) */
const HOJE_BR = "(NOW() AT TIME ZONE 'America/Sao_Paulo')::date";
const DATA_CRIADO_BR = "(criado_em AT TIME ZONE 'America/Sao_Paulo')::date";
const DATA_MOV_BR = "(m.criado_em AT TIME ZONE 'America/Sao_Paulo')::date";

/* ============ REGRAS DE NEGÓCIO (transacionais em PostgreSQL) ============ */

async function respostaIdempotente(conn, client_key, tipo) {
    if (!client_key) return null;
    const { rows } = await conn.query(
        `SELECT id, rolo_id, metros, saldo_antes, saldo_depois, modo_baixa, duracao_ms
           FROM movimentacoes
          WHERE client_key = $1
          LIMIT 1`,
        [client_key]
    );
    if (!rows.length) return null;
    const { rows: rolo } = await conn.query(
        'SELECT codigo_qr, metragem_atual FROM rolos WHERE id = $1',
        [rows[0].rolo_id]
    );
    const atual = rolo.length ? Number(rolo[0].metragem_atual) : 0;
    return {
        repetido: true,
        rolo_id: rows[0].rolo_id,
        codigo_qr: rolo.length ? rolo[0].codigo_qr : undefined,
        metros: Number(rows[0].metros),
        saldo_antes: rows[0].saldo_antes == null ? null : Number(rows[0].saldo_antes),
        saldo_depois: rows[0].saldo_depois == null ? atual : Number(rows[0].saldo_depois),
        modo_baixa: rows[0].modo_baixa || 'padrao',
        duracao_ms: rows[0].duracao_ms == null ? null : Number(rows[0].duracao_ms),
        metragem_atual: atual,
        ...(tipo === 'ajuste' ? { diferenca: Number(rows[0].metros) } : {})
    };
}

async function registrarSaida({ codigo_qr, metros, sobra_m, modo_baixa, duracao_ms, usuario, observacao, client_key }) {
    return withTransaction(async conn => {
        const { rows } = await conn.query(
            'SELECT * FROM rolos WHERE codigo_qr = $1 FOR UPDATE',
            [codigo_qr]
        );
        const rolo = rows[0];
        if (!rolo) throw new Error(`Rolo não encontrado (${codigo_qr}).`);
        if (rolo.status === 'esgotado') throw new Error(`Rolo ${codigo_qr} já esgotado.`);

        const repetida = await respostaIdempotente(conn, client_key, 'saida');
        if (repetida) return repetida;

        const atual = Number(rolo.metragem_atual);
        const modoReq = ['parcial', 'sobra', 'total', 'padrao'].includes(modo_baixa)
            ? modo_baixa : 'parcial';

        let metros2;
        let nova;
        let modoFinal = modoReq;

        if (modoReq === 'sobra') {
            if (!Number.isFinite(sobra_m))
                throw new Error('Informe a sobra medida no rolo (em metros).');
            const sobra2 = +Number(sobra_m).toFixed(2);
            if (sobra2 < 0)
                throw new Error('A sobra do rolo não pode ser negativa.');
            if (sobra2 > DECIMAL_MAX)
                throw new Error(`Metragem acima do permitido (máx. ${DECIMAL_MAX} m).`);
            if (sobra2 >= atual)
                throw new Error(`A sobra informada (${sobra2} m) deve ser menor que o saldo atual (${atual} m). Para aumentar o saldo, use Inventário.`);
            metros2 = +(atual - sobra2).toFixed(2);
            nova = sobra2;
        } else if (modoReq === 'total') {
            metros2 = +atual.toFixed(2);
            if (!(metros2 > 0)) throw new Error(`Rolo ${codigo_qr} já está sem saldo.`);
            nova = 0;
        } else {
            metros2 = +Number(metros).toFixed(2);
            if (!Number.isFinite(metros2) || !(metros2 > 0))
                throw new Error('Informe metragem maior que zero.');
            if (metros2 > DECIMAL_MAX)
                throw new Error(`Metragem acima do permitido (máx. ${DECIMAL_MAX} m).`);
            if (metros2 > atual)
                throw new Error(`Saldo insuficiente no rolo: disponível ${atual} m.`);
            nova = +(atual - metros2).toFixed(2);
            if (nova <= 0 && modoReq === 'parcial') modoFinal = 'total';
        }

        const durFinal = duracaoValida(duracao_ms);
        let obsFinal = observacao ? String(observacao).trim() : '';
        if (modoReq === 'sobra') {
            const notaSobra = `Sobra no rolo: ${nova} m`;
            obsFinal = obsFinal ? `${obsFinal} · ${notaSobra}` : notaSobra;
        } else if (modoFinal === 'total' && !obsFinal) {
            obsFinal = 'Baixa total (fim do rolo)';
        }

        await conn.query(
            'UPDATE rolos SET metragem_atual = $1, status = $2 WHERE id = $3',
            [nova, nova <= 0 ? 'esgotado' : 'ativo', rolo.id]
        );
        const { rows: ins } = await conn.query(
            `INSERT INTO movimentacoes
               (rolo_id, tipo, metros, saldo_antes, saldo_depois, modo_baixa, duracao_ms, usuario, observacao, client_key)
             VALUES ($1, 'saida', $2, $3, $4, $5, $6, $7, $8, $9)
             RETURNING id`,
            [rolo.id, metros2, atual, nova, modoFinal, durFinal,
                usuario || null, obsFinal ? obsFinal.slice(0, 255) : null, client_key]
        );
        return {
            movimentacao_id: ins[0].id,
            rolo_id: rolo.id,
            codigo_qr: rolo.codigo_qr,
            saldo_antes: atual,
            saldo_depois: nova,
            metragem_atual: nova,
            metros: metros2,
            modo_baixa: modoFinal,
            duracao_ms: durFinal
        };
    });
}

async function registrarAjuste({ codigo_qr, metragem_real, usuario, observacao, duracao_ms, client_key }) {
    return withTransaction(async conn => {
        const { rows } = await conn.query(
            'SELECT * FROM rolos WHERE codigo_qr = $1 FOR UPDATE',
            [codigo_qr]
        );
        const rolo = rows[0];
        if (!rolo) throw new Error(`Rolo não encontrado (${codigo_qr}).`);

        const repetida = await respostaIdempotente(conn, client_key, 'ajuste');
        if (repetida) return repetida;

        if (!Number.isFinite(metragem_real))
            throw new Error('Informe a metragem real contada.');
        if (metragem_real < 0) throw new Error('Metragem real não pode ser negativa.');
        if (metragem_real > DECIMAL_MAX)
            throw new Error(`Metragem acima do permitido (máx. ${DECIMAL_MAX} m).`);

        const atual = Number(rolo.metragem_atual);
        const real = +metragem_real.toFixed(2);
        const diff = +(real - atual).toFixed(2);
        const durFinal = duracaoValida(duracao_ms);

        await conn.query(
            'UPDATE rolos SET metragem_atual = $1, status = $2 WHERE id = $3',
            [real, real <= 0 ? 'esgotado' : 'ativo', rolo.id]
        );
        if (diff !== 0) {
            await conn.query(
                `INSERT INTO movimentacoes
                   (rolo_id, tipo, metros, saldo_antes, saldo_depois, duracao_ms, usuario, observacao, client_key)
                 VALUES ($1, 'ajuste', $2, $3, $4, $5, $6, $7, $8)`,
                [rolo.id, diff, atual, real, durFinal,
                    usuario || null, (observacao || 'Contagem física').slice(0, 255), client_key]
            );
        }
        return { rolo_id: rolo.id, saldo_antes: atual, saldo_depois: real, metragem_atual: real, diferenca: diff };
    });
}

async function registrarEstorno({ movimentacao_id, usuario, motivo }) {
    return withTransaction(async conn => {
        const { rows: movRows } = await conn.query(
            'SELECT * FROM movimentacoes WHERE id = $1 FOR UPDATE',
            [movimentacao_id]
        );
        const mov = movRows[0];
        if (!mov) throw erro('Movimentação não encontrada.', 404);
        if (mov.tipo === 'estorno') throw new Error('Não é possível estornar um estorno.');
        if (mov.cancelada_em) throw new Error('Esta movimentação já foi estornada.');

        const { rows: roloRows } = await conn.query(
            'SELECT * FROM rolos WHERE id = $1 FOR UPDATE',
            [mov.rolo_id]
        );
        const rolo = roloRows[0];
        if (!rolo) throw erro('Rolo não encontrado.', 404);

        const metrosMov = Number(mov.metros);
        const atual = Number(rolo.metragem_atual);
        const nova = mov.tipo === 'saida'
            ? +(atual + metrosMov).toFixed(2)
            : +(atual - metrosMov).toFixed(2);

        if (nova < 0)
            throw new Error('Saldo insuficiente para desfazer: o material já foi consumido.');

        await conn.query(
            'UPDATE rolos SET metragem_atual = $1, status = $2 WHERE id = $3',
            [nova, nova <= 0 ? 'esgotado' : 'ativo', rolo.id]
        );
        await conn.query(
            'UPDATE movimentacoes SET cancelada_em = NOW(), cancelada_por = $1 WHERE id = $2',
            [usuario || null, mov.id]
        );
        const { rows: estorno } = await conn.query(
            `INSERT INTO movimentacoes
               (rolo_id, tipo, metros, saldo_antes, saldo_depois, usuario, observacao, estorno_de_id)
             VALUES ($1, 'estorno', $2, $3, $4, $5, $6, $7)
             RETURNING id`,
            [rolo.id, -metrosMov, atual, nova, usuario || null,
                motivo || `Estorno do lançamento #${mov.id}`, mov.id]
        );

        return {
            estorno_id: estorno[0].id,
            movimentacao_id: mov.id,
            tipo_original: mov.tipo,
            metros_estornados: metrosMov,
            metragem_atual: nova
        };
    });
}

/* ON CONFLICT DO NOTHING evita abortar a transação do PostgreSQL (25P02) em caso raro de colisão */
async function criarRolo(conn, { tecido_id, metros, usuario, observacao, entradaEmLote }) {
    for (let tentativa = 1; tentativa <= TENTATIVAS_CODIGO; tentativa++) {
        const codigo_qr = 'ROL-' + crypto.randomBytes(6).toString('hex').toUpperCase();
        const { rows } = await conn.query(
            `INSERT INTO rolos (tecido_id, codigo_qr, metragem_inicial, metragem_atual)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (codigo_qr) DO NOTHING
             RETURNING id`,
            [tecido_id, codigo_qr, metros, metros]
        );
        if (!rows.length) continue;

        const roloId = rows[0].id;
        await conn.query(
            `INSERT INTO movimentacoes
               (rolo_id, tipo, metros, saldo_antes, saldo_depois, usuario, observacao)
             VALUES ($1, 'entrada', $2, 0, $3, $4, $5)`,
            [roloId, metros, metros, usuario || null,
                observacao || (entradaEmLote ? 'Entrada em lote' : 'Entrada de rolo')]
        );
        return {
            id: roloId,
            codigo_qr,
            metragem_inicial: metros,
            metragem_atual: metros,
            status: 'ativo'
        };
    }
    throw new Error('Não foi possível gerar um código único para o rolo. Tente novamente.');
}

async function inserirRolos(conn, { tecido_id, metros, quantidade, usuario, observacao }) {
    const rolos = [];
    for (let i = 0; i < quantidade; i++) {
        rolos.push(await criarRolo(conn, {
            tecido_id, metros, usuario, observacao,
            entradaEmLote: quantidade > 1
        }));
    }
    return rolos;
}

async function adicionarMetrosTecido({ tecido_id, metros, usuario, observacao, rolo_id, quantidade = 1 }) {
    return withTransaction(async conn => {
        const { rows: tecRows } = await conn.query(
            'SELECT * FROM tecidos WHERE id = $1 FOR UPDATE',
            [tecido_id]
        );
        const tecido = tecRows[0];
        if (!tecido) throw erro('Tecido não encontrado.', 404);

        const metros2 = +Number(metros).toFixed(2);
        if (!Number.isFinite(metros2) || !(metros2 > 0))
            throw new Error('Informe metragem maior que zero.');
        if (metros2 > DECIMAL_MAX)
            throw new Error(`Metragem acima do permitido (máx. ${DECIMAL_MAX} m).`);

        const qtd = Number(quantidade);
        if (!Number.isInteger(qtd) || qtd < 1 || qtd > MAX_ROLOS_LOTE)
            throw new Error(`Quantidade de rolos inválida (entre 1 e ${MAX_ROLOS_LOTE}).`);

        if (rolo_id) {
            if (qtd !== 1)
                throw new Error('A reposição em um rolo existente aceita apenas 1 rolo.');
            const { rows } = await conn.query(
                'SELECT * FROM rolos WHERE id = $1 AND tecido_id = $2 FOR UPDATE',
                [rolo_id, tecido_id]
            );
            const rolo = rows[0];
            if (!rolo) throw erro('Rolo não encontrado para este tecido.', 404);

            const atual = Number(rolo.metragem_atual);
            const nova = +(atual + metros2).toFixed(2);
            const inicial = +(Number(rolo.metragem_inicial) + metros2).toFixed(2);
            if (nova > DECIMAL_MAX)
                throw new Error(`Saldo do rolo acima do permitido (máx. ${DECIMAL_MAX} m).`);

            await conn.query(
                'UPDATE rolos SET metragem_inicial = $1, metragem_atual = $2, status = $3 WHERE id = $4',
                [inicial, nova, 'ativo', rolo.id]
            );
            await conn.query(
                `INSERT INTO movimentacoes
                   (rolo_id, tipo, metros, saldo_antes, saldo_depois, usuario, observacao)
                 VALUES ($1, 'entrada', $2, $3, $4, $5, $6)`,
                [rolo.id, metros2, atual, nova, usuario || null,
                    observacao || 'Reposição de metragem no rolo']
            );

            return {
                modo: 'rolo',
                tecido: { id: tecido.id, codigo: tecido.codigo, nome: tecido.nome },
                quantidade: 1,
                metros: metros2,
                total_m: metros2,
                codigo_qr: rolo.codigo_qr,
                metragem_atual: nova,
                metragem_inicial: inicial
            };
        }

        const rolos = await inserirRolos(conn, {
            tecido_id, metros: metros2, quantidade: qtd, usuario, observacao
        });

        return {
            modo: 'novo',
            tecido: { id: tecido.id, codigo: tecido.codigo, nome: tecido.nome },
            quantidade: qtd,
            metros: metros2,
            total_m: +(metros2 * qtd).toFixed(2),
            rolos,
            ...(qtd === 1 ? {
                codigo_qr: rolos[0].codigo_qr,
                metragem_atual: rolos[0].metragem_atual,
                metragem_inicial: rolos[0].metragem_inicial
            } : {})
        };
    });
}

const mapTecidoResumo = t => ({
    ...t,
    estoque_minimo_m: Number(t.estoque_minimo_m),
    saldo_m: Number(t.saldo_m),
    rolos_ativos: Number(t.rolos_ativos),
    consumo_30d: Number(t.consumo_30d),
    cortado_total_m: Number(t.cortado_total_m),
    cobertura_dias: t.cobertura_dias === null ? null : Number(t.cobertura_dias)
});

/* ============ [4] ROTAS /api/* ============ */

/* 4.a) Sonda oficial de conexão (ESTRUTURA_DE_CONEXAO.md: GET /api/ping) */
app.get('/api/ping', async (_req, res, next) => {
    try {
        const r = await pool.query('SELECT NOW() AS agora');
        res.json({ ok: true, banco: r.rows[0].agora, versao: VERSAO });
    } catch (e) { next(e); }
});

/* Diagnóstico compatível com versões anteriores */
app.get('/api/health', async (_req, res) => {
    try {
        const r = await pool.query('SELECT NOW() AS agora');
        ok(res, { status: 'ok', banco: 'conectado', agora: r.rows[0].agora, versao: VERSAO });
    } catch {
        res.status(503).json({ ok: false, erro: 'Banco de dados indisponível.' });
    }
});

/* 4.b) Autenticação JWT + bcrypt (POST /api/auth/login) */
app.post('/api/auth/login', loginLimiter, async (req, res, next) => {
    try {
        const { email, senha } = req.body || {};
        if (!email || !senha) {
            return res.status(400).json({ ok: false, erro: 'Informe e-mail e senha.' });
        }

        const r = await pool.query(
            `SELECT id, nome, email, senha, role
               FROM usuarios
              WHERE LOWER(email) = LOWER($1) AND ativo = TRUE
              LIMIT 1`,
            [String(email).trim()]
        );
        const u = r.rows[0];
        if (!u || !(await bcrypt.compare(String(senha), u.senha))) {
            return res.status(401).json({ ok: false, erro: 'Usuário ou senha incorretos.' });
        }

        const payload = { id: u.id, nome: u.nome, email: u.email, role: u.role };
        const token = jwt.sign(payload, process.env.JWT_SECRET, {
            expiresIn: process.env.JWT_EXPIRES_IN || '8h'
        });

        /* Inclui token/usuario na raiz (contrato ESTRUTURA_DE_CONEXAO.md) e em data (contrato api() do TecSource) */
        res.json({ ok: true, token, usuario: payload, data: { token, usuario: payload } });
    } catch (e) { next(e); }
});

app.get('/api/auth/me', autenticar, (req, res) => {
    res.json({ ok: true, usuario: req.usuario, data: req.usuario });
});

/* 4.c) Rotas administrativas protegidas por JWT + papel 'admin' */
app.get('/api/admin/usuarios', autenticar, exigirRole('admin'), async (_req, res, next) => {
    try {
        const r = await pool.query(
            'SELECT id, nome, email, role, ativo, criado_em FROM usuarios ORDER BY nome'
        );
        res.json({ ok: true, usuarios: r.rows, data: r.rows });
    } catch (e) { next(e); }
});

app.post('/api/admin/usuarios', autenticar, exigirRole('admin'), async (req, res) => {
    const b = req.body || {};
    const nome = String(b.nome ?? '').trim();
    const email = String(b.email ?? '').trim().toLowerCase();
    const senha = String(b.senha ?? '');
    const role = ['admin', 'operador', 'user'].includes(b.role) ? b.role : 'operador';

    if (!nome || !email || senha.length < 6) {
        return fail(res, new Error('Informe nome, e-mail e senha (mínimo 6 caracteres).'));
    }
    try {
        const hash = await bcrypt.hash(senha, 10);
        const { rows } = await pool.query(
            `INSERT INTO usuarios (nome, email, senha, role, ativo)
             VALUES ($1, $2, $3, $4, TRUE)
             RETURNING id, nome, email, role, ativo, criado_em`,
            [nome.slice(0, 100), email.slice(0, 100), hash, role]
        );
        ok(res, rows[0]);
    } catch (e) {
        if (e?.code === '23505') e.mensagemNegocio = 'Já existe usuário cadastrado com este e-mail.';
        fail(res, e);
    }
});

/* Middleware de verificação de token (quando enviado) para as rotas operacionais */
app.use('/api', autenticarSeEnviado);

/* QR Code gerado no Backend */
app.post('/api/qrcode', async (req, res) => {
    const textos = Array.isArray(req.body?.textos) ? req.body.textos : [];
    if (!textos.length) return fail(res, new Error('Informe os códigos para gerar os QR Codes.'));
    if (textos.length > MAX_ROLOS_LOTE)
        return fail(res, new Error(`Máximo de ${MAX_ROLOS_LOTE} QR Codes por requisição.`));
    try {
        const urls = await Promise.all(textos.map(t =>
            QRCode.toDataURL(String(t).slice(0, 120), { width: 240, margin: 1 })));
        ok(res, urls);
    } catch (e) { fail(res, e, 500); }
});

app.get('/api/qrcode/:texto', async (req, res) => {
    try {
        const url = await QRCode.toDataURL(req.params.texto, { width: 240, margin: 1 });
        ok(res, url);
    } catch (e) { fail(res, e, 500); }
});

/* PAINEL DE ESTOQUE */
app.get('/api/dashboard', async (req, res) => {
    try {
        const busca = String(req.query.busca || '').trim();
        const situacao = String(req.query.situacao || '').trim();

        const ORDENACAO = {
            nome: 'nome', codigo: 'codigo', saldo: 'saldo_m',
            consumo: 'consumo_30d', cortado: 'cortado_total_m', cobertura: 'cobertura_dias'
        };
        const chave = Object.prototype.hasOwnProperty.call(ORDENACAO, req.query.ordem)
            ? req.query.ordem : 'nome';
        const ordem = ORDENACAO[chave];
        const dir = String(req.query.dir ?? '').toLowerCase() === 'desc' ? 'DESC' : 'ASC';

        const clauses = [];
        const params = [];
        if (busca) {
            const p1 = params.push(`%${busca}%`);
            clauses.push(`(nome ILIKE $${p1} OR codigo ILIKE $${p1} OR COALESCE(localizacao, '') ILIKE $${p1})`);
        }
        if (situacao === 'alerta') {
            clauses.push("situacao <> 'ok'");
        } else if (['ok', 'baixo', 'critico'].includes(situacao)) {
            const pSit = params.push(situacao);
            clauses.push(`situacao = $${pSit}`);
        }
        const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';

        const { rows: itens } = await pool.query(
            `SELECT * FROM vw_saldo_tecidos ${where} ORDER BY ${ordem} ${dir}, nome ASC`,
            params
        );

        const { rows: resumoRows } = await pool.query(
            `SELECT COUNT(*)::int                                     AS total_tecidos,
                    COALESCE(SUM(saldo_m), 0)                         AS total_m,
                    COALESCE(SUM(rolos_ativos), 0)::int               AS total_rolos,
                    COUNT(*) FILTER (WHERE situacao <> 'ok')::int     AS total_alertas,
                    COUNT(*) FILTER (WHERE situacao = 'critico')::int AS total_criticos,
                    COUNT(*) FILTER (WHERE situacao = 'baixo')::int   AS total_baixos,
                    COALESCE(SUM(consumo_30d), 0)                     AS total_cortado_30d,
                    COALESCE(SUM(cortado_total_m), 0)                 AS total_cortado,
                    COALESCE(STRING_AGG(nome, ', ' ORDER BY nome) FILTER (WHERE situacao <> 'ok'), '') AS alertas_nomes
               FROM vw_saldo_tecidos`
        );
        const r = resumoRows[0];

        const { rows: hojeRows } = await pool.query(
            `SELECT COALESCE(SUM(metros), 0) AS total_m
               FROM movimentacoes
              WHERE tipo = 'saida'
                AND cancelada_em IS NULL
                AND ${DATA_CRIADO_BR} = ${HOJE_BR}`
        );

        ok(res, {
            itens: itens.map(mapTecidoResumo),
            resumo: {
                total_tecidos: Number(r.total_tecidos),
                total_m: Number(r.total_m),
                total_rolos: Number(r.total_rolos),
                total_alertas: Number(r.total_alertas),
                total_criticos: Number(r.total_criticos),
                total_baixos: Number(r.total_baixos),
                total_cortado_30d: Number(r.total_cortado_30d),
                total_cortado: Number(r.total_cortado),
                total_cortado_hoje: Number(hojeRows[0].total_m),
                alertas_nomes: r.alertas_nomes || ''
            }
        });
    } catch (e) { fail(res, e, 500); }
});

/* TECIDOS */
app.get('/api/tecidos', async (req, res) => {
    const busca = String(req.query.busca || '').trim();
    const where = busca ? "WHERE nome ILIKE $1 OR codigo ILIKE $1 OR COALESCE(localizacao, '') ILIKE $1" : '';
    const params = busca ? [`%${busca}%`] : [];
    try {
        const { rows } = await pool.query(
            `SELECT id, codigo, nome, estoque_minimo_m, localizacao, saldo_m, rolos_ativos,
                    consumo_30d, cortado_total_m, cobertura_dias, ultima_movimentacao, situacao
               FROM vw_saldo_tecidos ${where}
              ORDER BY nome`,
            params
        );
        ok(res, rows.map(mapTecidoResumo));
    } catch (e) { fail(res, e, 500); }
});

app.get('/api/tecidos/qr/:codigo', async (req, res) => {
    const codigo = String(req.params.codigo || '').trim().replace(/^TEC:/i, '');
    if (!codigo) return fail(res, new Error('QR do tecido inválido.'));
    try {
        const { rows: tecRows } = await pool.query(
            'SELECT * FROM vw_saldo_tecidos WHERE UPPER(codigo) = UPPER($1) LIMIT 1',
            [codigo]
        );
        const tecido = tecRows[0];
        if (!tecido) return fail(res, erro('Tecido não encontrado para este QR.', 404));

        const { rows: rolos } = await pool.query(
            `SELECT id, codigo_qr, metragem_inicial, metragem_atual, status, criado_em
               FROM rolos
              WHERE tecido_id = $1
              ORDER BY (status = 'ativo') DESC, criado_em ASC`,
            [tecido.id]
        );

        const { rows: resumoRows } = await pool.query(
            `SELECT COUNT(*)::int AS total_lancamentos,
                    COALESCE(SUM(m.metros), 0) AS total_m,
                    COALESCE(SUM(CASE WHEN ${DATA_MOV_BR} >= (${HOJE_BR} - INTERVAL '29 days')
                                      THEN m.metros ELSE 0 END), 0) AS consumo_30d_m,
                    COALESCE(SUM(CASE WHEN ${DATA_MOV_BR} = ${HOJE_BR}
                                      THEN m.metros ELSE 0 END), 0) AS hoje_m
               FROM movimentacoes m
               JOIN rolos r ON r.id = m.rolo_id
              WHERE r.tecido_id = $1 AND m.tipo = 'saida' AND m.cancelada_em IS NULL`,
            [tecido.id]
        );
        const resumo = resumoRows[0];

        const { rows: ultimos } = await pool.query(
            `SELECT m.id, m.metros, m.saldo_antes, m.saldo_depois, m.modo_baixa, m.duracao_ms,
                    m.usuario, m.observacao, m.criado_em, r.codigo_qr
               FROM movimentacoes m
               JOIN rolos r ON r.id = m.rolo_id
              WHERE r.tecido_id = $1 AND m.tipo = 'saida' AND m.cancelada_em IS NULL
              ORDER BY m.criado_em DESC, m.id DESC
              LIMIT 8`,
            [tecido.id]
        );

        ok(res, {
            tecido: mapTecidoResumo(tecido),
            rolos: rolos.map(r => ({
                ...r,
                metragem_inicial: Number(r.metragem_inicial),
                metragem_atual: Number(r.metragem_atual)
            })),
            cortes: {
                total_m: Number(resumo.total_m),
                total_lancamentos: Number(resumo.total_lancamentos),
                consumo_30d_m: Number(resumo.consumo_30d_m),
                hoje_m: Number(resumo.hoje_m),
                ultimo_corte_m: ultimos.length ? Number(ultimos[0].metros) : null,
                ultimos: ultimos.map(m => ({
                    ...m,
                    metros: Number(m.metros),
                    saldo_antes: m.saldo_antes == null ? null : Number(m.saldo_antes),
                    saldo_depois: m.saldo_depois == null ? null : Number(m.saldo_depois),
                    duracao_ms: m.duracao_ms == null ? null : Number(m.duracao_ms)
                }))
            }
        });
    } catch (e) { fail(res, e, 500); }
});

app.get('/api/tecidos/:id/rolos', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return fail(res, new Error('Tecido inválido.'));
    try {
        const { rows: tec } = await pool.query('SELECT id FROM tecidos WHERE id = $1', [id]);
        if (!tec.length) return fail(res, erro('Tecido não encontrado.', 404));
        const { rows } = await pool.query(
            `SELECT id, codigo_qr, metragem_inicial, metragem_atual, status, criado_em
               FROM rolos
              WHERE tecido_id = $1
              ORDER BY (status = 'ativo') DESC, criado_em DESC`,
            [id]
        );
        ok(res, rows.map(r => ({
            ...r,
            metragem_inicial: Number(r.metragem_inicial),
            metragem_atual: Number(r.metragem_atual)
        })));
    } catch (e) { fail(res, e, 500); }
});

app.post('/api/tecidos/:id/metros', async (req, res) => {
    const tecido_id = Number(req.params.id);
    const b = req.body || {};
    if (!Number.isInteger(tecido_id) || tecido_id <= 0)
        return fail(res, new Error('Tecido inválido.'));
    const rolo_id = (b.rolo_id === undefined || b.rolo_id === null || String(b.rolo_id).trim() === '')
        ? null : Number(b.rolo_id);
    if (rolo_id !== null && (!Number.isInteger(rolo_id) || rolo_id <= 0))
        return fail(res, new Error('Rolo inválido.'));
    const operador = b.usuario ?? req.usuario?.nome ?? null;
    try {
        ok(res, await adicionarMetrosTecido({
            tecido_id,
            rolo_id,
            quantidade: b.modo === 'metros' ? 1 : quantidadeRolos(b.quantidade),
            metros: num(b.metros),
            usuario: operador == null ? null : String(operador).slice(0, 100),
            observacao: b.observacao == null ? null : String(b.observacao).slice(0, 255)
        }));
    } catch (e) { fail(res, e); }
});

app.post('/api/tecidos', async (req, res) => {
    const b = req.body || {};
    const cod = String(b.codigo ?? '').trim();
    const nom = String(b.nome ?? '').trim();
    const rawMin = b.estoque_minimo_m;
    const estoque_minimo_m = (rawMin === undefined || rawMin === null || String(rawMin).trim() === '')
        ? 10 : num(rawMin);
    if (!cod || !nom) return fail(res, new Error('Informe código e nome.'));
    if (!Number.isFinite(estoque_minimo_m))
        return fail(res, new Error('Estoque mínimo inválido.'));
    const minFinal = +estoque_minimo_m.toFixed(2);
    if (minFinal < 0) return fail(res, new Error('Estoque mínimo não pode ser negativo.'));
    if (minFinal > DECIMAL_MAX)
        return fail(res, new Error(`Estoque mínimo acima do permitido (máx. ${DECIMAL_MAX}).`));

    const temMetragem = !(b.metragem === undefined || b.metragem === null || String(b.metragem).trim() === '');
    const modo = b.modo === 'metros' ? 'metros' : 'rolos';
    let metros2 = null;
    let quantidade = 1;
    if (temMetragem) {
        const metros = num(b.metragem);
        if (!Number.isFinite(metros) || !(metros > 0))
            return fail(res, new Error('Informe a metragem (maior que zero).'));
        metros2 = +metros.toFixed(2);
        if (!(metros2 > 0))
            return fail(res, new Error('Informe a metragem (maior que zero).'));
        if (metros2 > DECIMAL_MAX)
            return fail(res, new Error(`Metragem acima do permitido (máx. ${DECIMAL_MAX} m).`));
        quantidade = modo === 'metros' ? 1 : quantidadeRolos(b.quantidade);
        if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > MAX_ROLOS_LOTE)
            return fail(res, new Error(`Quantidade de rolos deve ser entre 1 e ${MAX_ROLOS_LOTE}.`));
    }
    const operador = b.usuario ?? req.usuario?.nome ?? null;
    const usuario = operador == null ? null : String(operador).slice(0, 100);
    const localizacao = b.localizacao == null ? null
        : (String(b.localizacao).trim().slice(0, 60) || null);

    try {
        const resultado = await withTransaction(async conn => {
            const { rows } = await conn.query(
                `INSERT INTO tecidos (codigo, nome, estoque_minimo_m, localizacao)
                 VALUES ($1, $2, $3, $4)
                 RETURNING *`,
                [cod.slice(0, 30), nom.slice(0, 120), minFinal, localizacao]
            );
            const novoTecido = rows[0];

            let rolos = [];
            if (temMetragem) {
                rolos = await inserirRolos(conn, {
                    tecido_id: novoTecido.id,
                    metros: metros2,
                    quantidade,
                    usuario,
                    observacao: 'Entrada inicial no cadastro do tecido'
                });
            }

            return {
                ...novoTecido,
                estoque_minimo_m: Number(novoTecido.estoque_minimo_m),
                ...(temMetragem ? {
                    modo,
                    metragem: metros2,
                    quantidade,
                    total_m: +(metros2 * quantidade).toFixed(2),
                    rolos
                } : { rolos: [] })
            };
        });
        ok(res, resultado);
    } catch (e) {
        if (e?.code === '23505') e.mensagemNegocio = 'Já existe tecido com esse código.';
        fail(res, e);
    }
});

app.patch('/api/tecidos/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return fail(res, new Error('Tecido inválido.'));
    const b = req.body || {};
    const campos = [];
    const params = [];

    if (b.localizacao !== undefined) {
        const local = b.localizacao == null ? null : (String(b.localizacao).trim().slice(0, 60) || null);
        const idx = params.push(local);
        campos.push(`localizacao = $${idx}`);
    }
    if (b.estoque_minimo_m !== undefined) {
        const min = num(b.estoque_minimo_m);
        if (!Number.isFinite(min) || min < 0)
            return fail(res, new Error('Estoque mínimo inválido.'));
        const idx = params.push(+min.toFixed(2));
        campos.push(`estoque_minimo_m = $${idx}`);
    }
    if (!campos.length)
        return fail(res, new Error('Informe a localização ou o estoque mínimo.'));

    try {
        const idxId = params.push(id);
        const r = await pool.query(
            `UPDATE tecidos SET ${campos.join(', ')} WHERE id = $${idxId}`,
            params
        );
        if (!r.rowCount) return fail(res, erro('Tecido não encontrado.', 404));
        const { rows } = await pool.query('SELECT * FROM vw_saldo_tecidos WHERE id = $1', [id]);
        ok(res, mapTecidoResumo(rows[0]));
    } catch (e) { fail(res, e); }
});

/* ROLOS */
app.post('/api/rolos', async (req, res) => {
    const b = req.body || {};
    const tecido_id = num(b.tecido_id);
    const metros = num(b.metragem);
    const operador = b.usuario ?? req.usuario?.nome ?? null;
    const usuario = operador == null ? null : String(operador).slice(0, 100);
    if (!Number.isInteger(tecido_id) || tecido_id <= 0 || !Number.isFinite(metros) || !(metros > 0))
        return fail(res, new Error('Tecido e metragem válida são obrigatórios.'));
    const metros2 = +metros.toFixed(2);
    if (!(metros2 > 0)) return fail(res, new Error('Informe metragem maior que zero.'));
    if (metros2 > DECIMAL_MAX)
        return fail(res, new Error(`Metragem acima do permitido (máx. ${DECIMAL_MAX} m).`));
    try {
        const rolo = await withTransaction(async conn => {
            const { rows: tec } = await conn.query('SELECT id FROM tecidos WHERE id = $1', [tecido_id]);
            if (!tec.length) throw erro('Tecido informado não existe.', 404);
            return criarRolo(conn, { tecido_id, metros: metros2, usuario });
        });
        ok(res, rolo);
    } catch (e) { fail(res, e); }
});

app.post('/api/rolos/lote', async (req, res) => {
    const b = req.body || {};
    const tecido_id = num(b.tecido_id);
    const metros = num(b.metragem);
    const modo = b.modo === 'metros' ? 'metros' : 'rolos';
    const quantidade = modo === 'metros' ? 1 : quantidadeRolos(b.quantidade);
    const operador = b.usuario ?? req.usuario?.nome ?? null;
    const usuario = operador == null ? null : String(operador).slice(0, 100);
    const observacao = b.observacao == null ? null : String(b.observacao).slice(0, 255);

    if (!Number.isInteger(tecido_id) || tecido_id <= 0 || !Number.isFinite(metros) || !(metros > 0))
        return fail(res, new Error('Tecido e metragem válida são obrigatórios.'));
    if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > MAX_ROLOS_LOTE)
        return fail(res, new Error(`Quantidade de rolos deve ser entre 1 e ${MAX_ROLOS_LOTE}.`));
    const metros2 = +metros.toFixed(2);
    if (!(metros2 > 0)) return fail(res, new Error('Informe metragem maior que zero.'));
    if (metros2 > DECIMAL_MAX)
        return fail(res, new Error(`Metragem acima do permitido (máx. ${DECIMAL_MAX} m).`));

    try {
        const lote = await withTransaction(async conn => {
            const { rows: tecRows } = await conn.query(
                'SELECT id, codigo, nome FROM tecidos WHERE id = $1',
                [tecido_id]
            );
            const tecido = tecRows[0];
            if (!tecido) throw erro('Tecido informado não existe.', 404);
            const rolos = await inserirRolos(conn, {
                tecido_id, metros: metros2, quantidade, usuario, observacao
            });
            return {
                tecido,
                modo,
                quantidade,
                metragem: metros2,
                total_m: +(metros2 * quantidade).toFixed(2),
                rolos
            };
        });
        ok(res, lote);
    } catch (e) { fail(res, e); }
});

app.get('/api/rolos/:codigo', async (req, res) => {
    try {
        const { rows } = await pool.query(
            `SELECT r.*, t.nome AS tecido_nome, t.codigo AS tecido_codigo
               FROM rolos r
               JOIN tecidos t ON t.id = r.tecido_id
              WHERE r.codigo_qr = $1`,
            [String(req.params.codigo).toUpperCase().trim()]
        );
        if (!rows.length) return fail(res, erro('Rolo não encontrado.', 404));
        const r = rows[0];
        ok(res, {
            ...r,
            metragem_inicial: Number(r.metragem_inicial),
            metragem_atual: Number(r.metragem_atual),
            tecidos: { nome: r.tecido_nome, codigo: r.tecido_codigo }
        });
    } catch (e) { fail(res, e, 500); }
});

/* CORTES — resumo por período */
app.get('/api/cortes/resumo', async (req, res) => {
    const parsed = parseInt(req.query.dias, 10);
    const dias = Math.min(Number.isFinite(parsed) && parsed > 0 ? parsed : 30, 365);
    const offsetDias = dias - 1;
    try {
        const { rows: periodoRows } = await pool.query(
            `SELECT COALESCE(SUM(metros), 0) AS total_m, COUNT(*)::int AS lancamentos
               FROM movimentacoes
              WHERE tipo = 'saida' AND cancelada_em IS NULL
                AND ${DATA_CRIADO_BR} >= (${HOJE_BR} - ($1::int * INTERVAL '1 day'))`,
            [offsetDias]
        );
        const { rows: hojeRows } = await pool.query(
            `SELECT COALESCE(SUM(metros), 0) AS total_m, COUNT(*)::int AS lancamentos
               FROM movimentacoes
              WHERE tipo = 'saida' AND cancelada_em IS NULL
                AND ${DATA_CRIADO_BR} = ${HOJE_BR}`
        );
        const { rows: semanaRows } = await pool.query(
            `SELECT COALESCE(SUM(metros), 0) AS total_m
               FROM movimentacoes
              WHERE tipo = 'saida' AND cancelada_em IS NULL
                AND ${DATA_CRIADO_BR} >= (${HOJE_BR} - INTERVAL '6 days')`
        );
        const { rows: serieRows } = await pool.query(
            `SELECT ${DATA_CRIADO_BR} AS dia, SUM(metros) AS metros
               FROM movimentacoes
              WHERE tipo = 'saida' AND cancelada_em IS NULL
                AND ${DATA_CRIADO_BR} >= (${HOJE_BR} - ($1::int * INTERVAL '1 day'))
              GROUP BY dia
              ORDER BY dia`,
            [offsetDias]
        );
        const { rows: tecidos } = await pool.query(
            `SELECT t.id, t.codigo, t.nome,
                    SUM(m.metros) AS total_m, COUNT(*)::int AS cortes
               FROM movimentacoes m
               JOIN rolos r ON r.id = m.rolo_id
               JOIN tecidos t ON t.id = r.tecido_id
              WHERE m.tipo = 'saida' AND m.cancelada_em IS NULL
                AND ${DATA_MOV_BR} >= (${HOJE_BR} - ($1::int * INTERVAL '1 day'))
              GROUP BY t.id, t.codigo, t.nome
              ORDER BY total_m DESC
              LIMIT 5`,
            [offsetDias]
        );
        const { rows: operadores } = await pool.query(
            `SELECT COALESCE(NULLIF(m.usuario, ''), 'Não informado') AS usuario,
                    SUM(m.metros) AS total_m, COUNT(*)::int AS cortes
               FROM movimentacoes m
              WHERE m.tipo = 'saida' AND m.cancelada_em IS NULL
                AND ${DATA_MOV_BR} >= (${HOJE_BR} - ($1::int * INTERVAL '1 day'))
              GROUP BY 1
              ORDER BY total_m DESC
              LIMIT 5`,
            [offsetDias]
        );
        const { rows: ultimos } = await pool.query(
            `SELECT m.id, m.metros, m.usuario, m.criado_em,
                    r.codigo_qr, t.nome AS tecido_nome, t.codigo AS tecido_codigo
               FROM movimentacoes m
               JOIN rolos r ON r.id = m.rolo_id
               JOIN tecidos t ON t.id = r.tecido_id
              WHERE m.tipo = 'saida' AND m.cancelada_em IS NULL
              ORDER BY m.criado_em DESC, m.id DESC
              LIMIT 10`
        );

        const chaveDia = valor => {
            if (typeof valor === 'string') return valor.slice(0, 10);
            const d = new Date(valor);
            const p = n => String(n).padStart(2, '0');
            return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
        };
        const porDia = new Map(serieRows.map(r => [chaveDia(r.dia), Number(r.metros)]));
        const serie = [];
        for (let i = dias - 1; i >= 0; i--) {
            const d = new Date();
            d.setHours(12, 0, 0, 0);
            d.setDate(d.getDate() - i);
            const p = n => String(n).padStart(2, '0');
            const ch = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
            serie.push({ dia: ch, metros: +(porDia.get(ch) || 0).toFixed(2) });
        }

        const periodo = periodoRows[0];
        const hoje = hojeRows[0];
        const semana = semanaRows[0];

        ok(res, {
            dias,
            totais: {
                periodo_m: Number(periodo.total_m),
                lancamentos: Number(periodo.lancamentos),
                hoje_m: Number(hoje.total_m),
                hoje_lancamentos: Number(hoje.lancamentos),
                sete_dias_m: Number(semana.total_m)
            },
            serie,
            tecidos: tecidos.map(t => ({ ...t, total_m: Number(t.total_m), cortes: Number(t.cortes) })),
            operadores: operadores.map(o => ({ ...o, total_m: Number(o.total_m), cortes: Number(o.cortes) })),
            ultimos: ultimos.map(m => ({ ...m, metros: Number(m.metros) }))
        });
    } catch (e) { fail(res, e, 500); }
});

/* MOVIMENTAÇÕES */
app.post('/api/movimentacoes/saida', async (req, res) => {
    const { codigo_qr, metros, sobra_m, modo_baixa, duracao_ms, usuario, observacao, client_key } = req.body || {};
    const operador = usuario ?? req.usuario?.nome ?? null;
    try {
        ok(res, await registrarSaida({
            codigo_qr: String(codigo_qr ?? '').toUpperCase().trim(),
            metros: num(metros),
            sobra_m: num(sobra_m),
            modo_baixa: modo_baixa == null ? 'parcial' : String(modo_baixa).trim(),
            duracao_ms,
            usuario: operador == null ? null : String(operador).slice(0, 100),
            observacao: observacao == null ? null : String(observacao).slice(0, 255),
            client_key: chaveCliente(client_key)
        }));
    } catch (e) { fail(res, e); }
});

app.post('/api/movimentacoes/ajuste', async (req, res) => {
    const { codigo_qr, metragem_real, usuario, observacao, duracao_ms, client_key } = req.body || {};
    const operador = usuario ?? req.usuario?.nome ?? null;
    try {
        ok(res, await registrarAjuste({
            codigo_qr: String(codigo_qr ?? '').toUpperCase().trim(),
            metragem_real: num(metragem_real),
            usuario: operador == null ? null : String(operador).slice(0, 100),
            observacao: observacao == null ? null : String(observacao).slice(0, 255),
            duracao_ms,
            client_key: chaveCliente(client_key)
        }));
    } catch (e) { fail(res, e); }
});

app.post('/api/movimentacoes/:id/estorno', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return fail(res, new Error('Movimentação inválida.'));
    const b = req.body || {};
    const operador = b.usuario ?? req.usuario?.nome ?? null;
    try {
        ok(res, await registrarEstorno({
            movimentacao_id: id,
            usuario: operador == null ? null : String(operador).slice(0, 100),
            motivo: b.motivo == null ? null : String(b.motivo).slice(0, 255)
        }));
    } catch (e) { fail(res, e); }
});

app.get('/api/movimentacoes', async (req, res) => {
    const parsed = parseInt(req.query.limit, 10);
    const limit = Math.min(Number.isFinite(parsed) && parsed > 0 ? parsed : 100, 500);
    const tipo = String(req.query.tipo || '').trim();
    const busca = String(req.query.busca || '').trim();
    const desde = String(req.query.desde || '').trim();
    const ate = String(req.query.ate || '').trim();

    const clauses = [];
    const params = [];
    if (['entrada', 'saida', 'ajuste', 'estorno'].includes(tipo)) {
        const idx = params.push(tipo);
        clauses.push(`m.tipo = $${idx}`);
    }
    if (busca) {
        const idx = params.push(`%${busca}%`);
        clauses.push(`(t.nome ILIKE $${idx} OR t.codigo ILIKE $${idx} OR r.codigo_qr ILIKE $${idx} OR COALESCE(m.usuario, '') ILIKE $${idx} OR COALESCE(m.observacao, '') ILIKE $${idx})`);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(desde)) {
        const idx = params.push(`${desde} 00:00:00-03:00`);
        clauses.push(`m.criado_em >= $${idx}::timestamptz`);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(ate)) {
        const idx = params.push(`${ate} 23:59:59-03:00`);
        clauses.push(`m.criado_em <= $${idx}::timestamptz`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const idxLimit = params.push(limit);

    try {
        const { rows } = await pool.query(
            `SELECT m.*, r.codigo_qr, t.nome AS tecido_nome, t.codigo AS tecido_codigo
               FROM movimentacoes m
               JOIN rolos r ON r.id = m.rolo_id
               JOIN tecidos t ON t.id = r.tecido_id
               ${where}
              ORDER BY m.criado_em DESC, m.id DESC
              LIMIT $${idxLimit}`,
            params
        );
        ok(res, rows.map(m => ({
            ...m,
            metros: Number(m.metros),
            saldo_antes: m.saldo_antes == null ? null : Number(m.saldo_antes),
            saldo_depois: m.saldo_depois == null ? null : Number(m.saldo_depois),
            duracao_ms: m.duracao_ms == null ? null : Number(m.duracao_ms),
            rolos: {
                codigo_qr: m.codigo_qr,
                tecidos: { nome: m.tecido_nome, codigo: m.tecido_codigo }
            }
        })));
    } catch (e) { fail(res, e, 500); }
});

/* CATÁLOGO OFFLINE */
app.get('/api/catalogo-offline', async (_req, res) => {
    try {
        const { rows: tecidos } = await pool.query(
            `SELECT id, codigo, nome, estoque_minimo_m, localizacao, saldo_m, rolos_ativos,
                    consumo_30d, cortado_total_m, cobertura_dias, situacao
               FROM vw_saldo_tecidos
              ORDER BY nome`
        );
        const { rows: rolos } = await pool.query(
            `SELECT r.id, r.tecido_id, r.codigo_qr, r.metragem_inicial, r.metragem_atual, r.status,
                    t.codigo AS tecido_codigo, t.nome AS tecido_nome
               FROM rolos r
               JOIN tecidos t ON t.id = r.tecido_id
              ORDER BY (r.status = 'ativo') DESC, r.id ASC`
        );
        ok(res, {
            atualizado_em: new Date().toISOString(),
            tecidos: tecidos.map(mapTecidoResumo),
            rolos: rolos.map(r => ({
                ...r,
                metragem_inicial: Number(r.metragem_inicial),
                metragem_atual: Number(r.metragem_atual)
            }))
        });
    } catch (e) { fail(res, e, 500); }
});

/* INVENTÁRIOS EM LOTE */
app.get('/api/inventarios', async (req, res) => {
    const parsed = parseInt(req.query.limit, 10);
    const limit = Math.min(Number.isFinite(parsed) && parsed > 0 ? parsed : 15, 50);
    try {
        const { rows: invs } = await pool.query(
            'SELECT * FROM inventarios ORDER BY criado_em DESC, id DESC LIMIT $1',
            [limit]
        );
        if (!invs.length) return ok(res, []);

        const ids = invs.map(i => i.id);
        const { rows: itens } = await pool.query(
            `SELECT ii.*, r.codigo_qr, t.codigo AS tecido_codigo, t.nome AS tecido_nome
               FROM inventario_itens ii
               JOIN rolos r ON r.id = ii.rolo_id
               JOIN tecidos t ON t.id = r.tecido_id
              WHERE ii.inventario_id = ANY($1::int[])
              ORDER BY ii.id ASC`,
            [ids]
        );
        const porInv = new Map();
        for (const it of itens) {
            if (!porInv.has(it.inventario_id)) porInv.set(it.inventario_id, []);
            porInv.get(it.inventario_id).push({
                ...it,
                esperado_m: Number(it.esperado_m),
                conferido_m: Number(it.conferido_m),
                divergencia_m: Number(it.divergencia_m),
                aplicado: Boolean(it.aplicado)
            });
        }
        ok(res, invs.map(inv => ({
            ...inv,
            esperado_total_m: Number(inv.esperado_total_m),
            conferido_total_m: Number(inv.conferido_total_m),
            divergencia_abs_m: Number(inv.divergencia_abs_m),
            acuracia_pct: Number(inv.acuracia_pct),
            ajustes_aplicados: Boolean(inv.ajustes_aplicados),
            duracao_ms: inv.duracao_ms == null ? null : Number(inv.duracao_ms),
            itens: porInv.get(inv.id) || []
        })));
    } catch (e) { fail(res, e, 500); }
});

app.post('/api/inventarios', async (req, res) => {
    const b = req.body || {};
    const lista = Array.isArray(b.itens) ? b.itens : [];
    if (!lista.length) return fail(res, new Error('Adicione ao menos um rolo para registrar a conferência.'));
    if (lista.length > 200) return fail(res, new Error('Máximo de 200 rolos por conferência.'));

    const fase = b.fase === 'antes' ? 'antes' : 'depois';
    const aplicar = b.aplicar_ajustes !== false;
    const operador = b.usuario ?? req.usuario?.nome ?? null;
    const usuario = operador == null ? null : String(operador).trim().slice(0, 100) || null;
    const observacao = b.observacao == null ? null : String(b.observacao).trim().slice(0, 255) || null;
    const duracao_ms = duracaoValida(b.duracao_ms);
    const client_key = chaveCliente(b.client_key);

    const mapaItens = new Map();
    for (const raw of lista) {
        const qr = String(raw?.codigo_qr ?? '').toUpperCase().trim();
        const conf = num(raw?.conferido_m);
        if (!qr) return fail(res, new Error('Código de rolo inválido na lista de conferência.'));
        if (!Number.isFinite(conf) || conf < 0)
            return fail(res, new Error(`Informe uma metragem conferida válida (≥ 0) para o rolo ${qr}.`));
        if (conf > DECIMAL_MAX)
            return fail(res, new Error(`Metragem conferida acima do permitido em ${qr}.`));
        mapaItens.set(qr, +conf.toFixed(2));
    }

    try {
        const resultado = await withTransaction(async conn => {
            if (client_key) {
                const { rows: ja } = await conn.query(
                    'SELECT * FROM inventarios WHERE client_key = $1 LIMIT 1',
                    [client_key]
                );
                if (ja.length) {
                    const ex = ja[0];
                    return {
                        repetido: true,
                        id: ex.id,
                        fase: ex.fase,
                        total_itens: Number(ex.total_itens),
                        itens_divergentes: Number(ex.itens_divergentes),
                        esperado_total_m: Number(ex.esperado_total_m),
                        conferido_total_m: Number(ex.conferido_total_m),
                        divergencia_abs_m: Number(ex.divergencia_abs_m),
                        acuracia_pct: Number(ex.acuracia_pct)
                    };
                }
            }

            let esperadoTotal = 0;
            let conferidoTotal = 0;
            let divergenciaAbs = 0;
            let itensDivergentes = 0;
            const processados = [];

            for (const [qr, conferido] of mapaItens.entries()) {
                const { rows } = await conn.query(
                    `SELECT r.*, t.nome AS tecido_nome, t.codigo AS tecido_codigo
                       FROM rolos r
                       JOIN tecidos t ON t.id = r.tecido_id
                      WHERE r.codigo_qr = $1
                      FOR UPDATE OF r`,
                    [qr]
                );
                const rolo = rows[0];
                if (!rolo) throw new Error(`Rolo não encontrado: ${qr}.`);

                const esperado = +Number(rolo.metragem_atual).toFixed(2);
                const diff = +(conferido - esperado).toFixed(2);
                const divergiu = diff !== 0;
                esperadoTotal = +(esperadoTotal + esperado).toFixed(2);
                conferidoTotal = +(conferidoTotal + conferido).toFixed(2);
                divergenciaAbs = +(divergenciaAbs + Math.abs(diff)).toFixed(2);
                if (divergiu) itensDivergentes++;

                let ajustou = false;
                if (aplicar && divergiu) {
                    await conn.query(
                        'UPDATE rolos SET metragem_atual = $1, status = $2 WHERE id = $3',
                        [conferido, conferido <= 0 ? 'esgotado' : 'ativo', rolo.id]
                    );
                    await conn.query(
                        `INSERT INTO movimentacoes
                           (rolo_id, tipo, metros, saldo_antes, saldo_depois, usuario, observacao)
                         VALUES ($1, 'ajuste', $2, $3, $4, $5, $6)`,
                        [rolo.id, diff, esperado, conferido, usuario,
                            (observacao ? `Inventário: ${observacao}` : 'Conferência de inventário em lote').slice(0, 255)]
                    );
                    ajustou = true;
                }

                processados.push({
                    rolo_id: rolo.id,
                    codigo_qr: rolo.codigo_qr,
                    tecido_codigo: rolo.tecido_codigo,
                    tecido_nome: rolo.tecido_nome,
                    esperado_m: esperado,
                    conferido_m: conferido,
                    divergencia_m: diff,
                    aplicado: ajustou
                });
            }

            const acuracia = esperadoTotal > 0
                ? Math.max(0, Math.min(100, +((1 - divergenciaAbs / esperadoTotal) * 100).toFixed(2)))
                : (divergenciaAbs === 0 ? 100 : 0);

            const { rows: ins } = await conn.query(
                `INSERT INTO inventarios
                   (fase, usuario, observacao, total_itens, itens_divergentes,
                    esperado_total_m, conferido_total_m, divergencia_abs_m, acuracia_pct,
                    ajustes_aplicados, duracao_ms, client_key)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
                 RETURNING id`,
                [fase, usuario, observacao, processados.length, itensDivergentes,
                    esperadoTotal, conferidoTotal, divergenciaAbs, acuracia,
                    Boolean(aplicar), duracao_ms, client_key]
            );
            const invId = ins[0].id;

            for (const it of processados) {
                await conn.query(
                    `INSERT INTO inventario_itens
                       (inventario_id, rolo_id, esperado_m, conferido_m, divergencia_m, aplicado)
                     VALUES ($1,$2,$3,$4,$5,$6)`,
                    [invId, it.rolo_id, it.esperado_m, it.conferido_m, it.divergencia_m, Boolean(it.aplicado)]
                );
            }

            return {
                id: invId,
                fase,
                usuario,
                observacao,
                total_itens: processados.length,
                itens_divergentes: itensDivergentes,
                esperado_total_m: esperadoTotal,
                conferido_total_m: conferidoTotal,
                divergencia_abs_m: divergenciaAbs,
                acuracia_pct: acuracia,
                ajustes_aplicados: Boolean(aplicar),
                duracao_ms,
                itens: processados
            };
        });
        ok(res, resultado);
    } catch (e) { fail(res, e); }
});

/* INDICADORES DE VALIDAÇÃO (Antes vs. Depois) */
app.get('/api/indicadores', async (_req, res) => {
    try {
        const { rows: temposRows } = await pool.query(
            `SELECT COUNT(*)::int AS total_cronometradas,
                    AVG(duracao_ms) AS media_ms,
                    MIN(duracao_ms) AS menor_ms,
                    AVG(CASE WHEN ${DATA_CRIADO_BR} = ${HOJE_BR} THEN duracao_ms END) AS hoje_media_ms
               FROM movimentacoes
              WHERE tipo = 'saida'
                AND cancelada_em IS NULL
                AND duracao_ms IS NOT NULL
                AND duracao_ms > 0`
        );
        const tempos = temposRows[0];

        const { rows: ultimasCrono } = await pool.query(
            `SELECT m.id, m.metros, m.duracao_ms, m.modo_baixa, m.usuario, m.criado_em,
                    r.codigo_qr, t.codigo AS tecido_codigo, t.nome AS tecido_nome
               FROM movimentacoes m
               JOIN rolos r ON r.id = m.rolo_id
               JOIN tecidos t ON t.id = r.tecido_id
              WHERE m.tipo = 'saida' AND m.cancelada_em IS NULL AND m.duracao_ms IS NOT NULL
              ORDER BY m.criado_em DESC, m.id DESC
              LIMIT 5`
        );

        const { rows: antesRows } = await pool.query(
            "SELECT * FROM inventarios WHERE fase = 'antes' ORDER BY criado_em DESC, id DESC LIMIT 1"
        );
        const { rows: depoisRows } = await pool.query(
            "SELECT * FROM inventarios WHERE fase = 'depois' ORDER BY criado_em DESC, id DESC LIMIT 1"
        );
        const { rows: contagemInv } = await pool.query(
            'SELECT COUNT(*)::int AS total FROM inventarios'
        );

        const mapInv = row => {
            if (!row) return null;
            const esp = Number(row.esperado_total_m);
            const divAbs = Number(row.divergencia_abs_m);
            const acuracia = Number(row.acuracia_pct);
            const divPct = esp > 0 ? +((divAbs / esp) * 100).toFixed(2) : +(100 - acuracia).toFixed(2);
            return {
                id: row.id,
                fase: row.fase,
                usuario: row.usuario,
                observacao: row.observacao,
                total_itens: Number(row.total_itens),
                itens_divergentes: Number(row.itens_divergentes),
                esperado_total_m: esp,
                conferido_total_m: Number(row.conferido_total_m),
                divergencia_abs_m: divAbs,
                divergencia_pct: divPct,
                acuracia_pct: acuracia,
                duracao_ms: row.duracao_ms == null ? null : Number(row.duracao_ms),
                criado_em: row.criado_em
            };
        };

        const antes = mapInv(antesRows[0]) || {
            id: null,
            fase: 'antes',
            usuario: 'Diagnóstico inicial',
            observacao: 'Referência pré-TecSource (anotação manual / planilha)',
            total_itens: 8,
            itens_divergentes: 6,
            esperado_total_m: 245,
            conferido_total_m: 206.3,
            divergencia_abs_m: 38.7,
            divergencia_pct: 15.8,
            acuracia_pct: 84.2,
            duracao_ms: 1380000,
            criado_em: null
        };

        let depois = mapInv(depoisRows[0]);
        if (!depois) {
            const { rows: ajRows } = await pool.query(
                `SELECT COALESCE(SUM(ABS(metros)), 0) AS div_m, COUNT(*)::int AS qtd
                   FROM movimentacoes
                  WHERE tipo = 'ajuste' AND cancelada_em IS NULL
                    AND ${DATA_CRIADO_BR} >= (${HOJE_BR} - INTERVAL '29 days')`
            );
            const { rows: estRows } = await pool.query(
                `SELECT COALESCE(SUM(metragem_atual), 0) AS saldo_m, COUNT(*)::int AS rolos
                   FROM rolos WHERE status = 'ativo'`
            );
            const aj = ajRows[0];
            const est = estRows[0];
            const base = Math.max(Number(est.saldo_m), 1);
            const divM = Number(aj.div_m);
            const divPct = Math.min(100, +((divM / base) * 100).toFixed(2));
            depois = {
                id: null,
                fase: 'depois',
                usuario: 'Tempo real',
                observacao: 'Calculado sobre ajustes dos últimos 30 dias',
                total_itens: Number(est.rolos),
                itens_divergentes: Number(aj.qtd),
                esperado_total_m: +Number(est.saldo_m).toFixed(2),
                conferido_total_m: +Number(est.saldo_m).toFixed(2),
                divergencia_abs_m: +divM.toFixed(2),
                divergencia_pct: divPct,
                acuracia_pct: +(100 - divPct).toFixed(2),
                duracao_ms: null,
                criado_em: null
            };
        }

        const referenciaManualS = 45;
        const mediaMs = tempos.media_ms == null ? null : Math.round(Number(tempos.media_ms));
        const mediaS = mediaMs == null ? null : +(mediaMs / 1000).toFixed(1);
        const economiaTempoPct = (mediaS !== null && mediaS < referenciaManualS)
            ? +(((referenciaManualS - mediaS) / referenciaManualS) * 100).toFixed(0)
            : null;
        const reducaoDivergenciaPct = antes.divergencia_pct > 0
            ? +(((antes.divergencia_pct - depois.divergencia_pct) / antes.divergencia_pct) * 100).toFixed(0)
            : null;

        ok(res, {
            tempo_baixa: {
                total_cronometradas: Number(tempos.total_cronometradas || 0),
                media_ms: mediaMs,
                media_s: mediaS,
                menor_s: tempos.menor_ms == null ? null : +(Number(tempos.menor_ms) / 1000).toFixed(1),
                hoje_media_s: tempos.hoje_media_ms == null ? null : +(Number(tempos.hoje_media_ms) / 1000).toFixed(1),
                referencia_manual_s: referenciaManualS,
                economia_tempo_pct: economiaTempoPct,
                ultimas: ultimasCrono.map(u => ({
                    ...u,
                    metros: Number(u.metros),
                    duracao_ms: Number(u.duracao_ms),
                    duracao_s: +(Number(u.duracao_ms) / 1000).toFixed(1)
                }))
            },
            divergencia: {
                total_conferencias: Number(contagemInv[0].total || 0),
                antes,
                depois,
                ganho_acuracia_pp: +(depois.acuracia_pct - antes.acuracia_pct).toFixed(2),
                reducao_divergencia_pct: reducaoDivergenciaPct
            }
        });
    } catch (e) { fail(res, e, 500); }
});

/* Rotas de API inexistentes → JSON 404 */
app.use('/api', (_req, res) =>
    res.status(404).json({ ok: false, erro: 'Rota não encontrada.' }));

/* ============ [5] STATIC (fallback opcional no Render) ============ */
const SEM_CACHE = new Set([
    'index.html', 'mobile.html', 'style.css', 'mobile.css',
    'config.js', 'app.js', 'mobile.js', 'fila.js', 'teclado.js', 'inventario.js',
    'sw.js', 'manifest.webmanifest'
]);
app.use(express.static(path.join(__dirname, '..', '..', 'public'), {
    setHeaders(res, arquivo) {
        if (SEM_CACHE.has(path.basename(arquivo))) {
            res.setHeader('Cache-Control', 'no-cache');
        }
    }
}));

/* ============ [6] ERROR HANDLER (sempre por último) ============ */
app.use((err, _req, res, _next) => {
    if (err?.type === 'entity.parse.failed')
        return res.status(400).json({ ok: false, erro: 'JSON inválido no corpo da requisição.' });
    if (err?.type === 'entity.too.large')
        return res.status(413).json({ ok: false, erro: 'Corpo da requisição muito grande.' });
    if (err?.code === '23505')
        return res.status(409).json({ ok: false, erro: 'Registro duplicado.' });
    console.error('[TecSource] erro não tratado:', err);
    res.status(500).json({ ok: false, erro: 'Erro interno no servidor.' });
});

const PORT = process.env.PORT || 3000;
const servidor = app.listen(PORT, async () => {
    console.log(`🧵 TecSource v${VERSAO} rodando em http://localhost:${PORT}`);
    try {
        await pool.query('SELECT 1');
        console.log('✅ PostgreSQL (Supabase) conectado.');
    } catch (e) {
        console.error('⚠  Aviso: banco ainda inacessível no arranque:', e?.message || e);
        console.error(mensagemErroBanco(e));
    }
});

/* Encerramento limpo */
const encerrar = sinal => {
    console.log(`\n[TecSource] ${sinal} recebido; encerrando...`);
    servidor.close(async () => {
        try { await pool.end(); } catch { /* pool já fechado */ }
        process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
};
process.on('SIGINT', () => encerrar('SIGINT'));
process.on('SIGTERM', () => encerrar('SIGTERM'));
