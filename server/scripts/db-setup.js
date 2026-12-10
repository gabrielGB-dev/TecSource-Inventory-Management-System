import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcrypt';
import { pool, mensagemErroBanco } from '../src/db.js';

const raizProjeto = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const comDemo = process.argv.includes('--demo');
const comFeira = process.argv.includes('--feira');
const comNacional = process.argv.includes('--nacional');
const limparExplicito = process.argv.includes('--limpar');
const resetar = process.argv.includes('--reset');
const confirmado = process.env.CONFIRMAR_RESET === '1' || process.argv.includes('--yes');

if (!process.env.DATABASE_URL) {
    console.error('❌ Defina DATABASE_URL no arquivo .env antes de executar o setup.');
    console.error('   Modelo disponível em .env.example');
    process.exit(1);
}

if (resetar && !confirmado) {
    console.error('⚠  O comando db:reset recria as tabelas de estoque e apaga os dados atuais.');
    console.error('   Para confirmar, execute: CONFIRMAR_RESET=1 npm run db:reset');
    console.error('   Para popular TEX-001..TEX-008 SEM apagar dados: npm run seed:nacional');
    process.exit(1);
}

const OPERADORES = ['Ana Paula', 'Carlos Menezes', 'Juliana Reis', 'Marcos Silva'];
const DIAS_HISTORICO = 60;

const CENARIO = [
    { codigo: 'TEX-101', nome: 'Linho Off-White', minimo: 20, local: 'Corredor A · Prateleira 1', rolos: [[45, 32], [30, 26]] },
    { codigo: 'TEX-102', nome: 'Veludo Bordô', minimo: 15, local: 'Corredor A · Prateleira 2', rolos: [[25, 9]] },
    { codigo: 'TEX-103', nome: 'Seda Marfim', minimo: 10, local: 'Corredor B · Prateleira 1', rolos: [[18, 0]] },
    { codigo: 'TEX-104', nome: 'Juta Natural', minimo: 25, local: 'Corredor B · Prateleira 3', rolos: [[40, 10], [20, 8]] },
    { codigo: 'TEX-105', nome: 'Sarja Azul Marinho', minimo: 30, local: 'Corredor C · Prateleira 1', rolos: [[60, 48], [60, 44]] },
    { codigo: 'TEX-106', nome: 'Tricoline Branca', minimo: 40, local: 'Corredor C · Prateleira 2', rolos: [[100, 35]] },
    { codigo: 'TEX-107', nome: 'Oxford Cinza', minimo: 20, local: 'Corredor C · Prateleira 3', rolos: [[35, 30], [35, 28]] },
    { codigo: 'TEX-108', nome: 'Cetim Nude', minimo: 12, local: 'Corredor D · Prateleira 1', rolos: [[20, 0]] },
    { codigo: 'TEX-109', nome: 'Organza Cristal', minimo: 10, local: 'Corredor D · Prateleira 2', rolos: [[25, 21]] },
    { codigo: 'TEX-110', nome: 'Tafetá Rosa', minimo: 15, local: 'Corredor D · Prateleira 3', rolos: [[30, 12]] },
    { codigo: 'TEX-111', nome: 'Gorgurão Preto', minimo: 20, local: 'Corredor E · Prateleira 1', rolos: [[50, 41], [50, 33]] },
    { codigo: 'TEX-112', nome: 'Chiffon Verde Água', minimo: 8, local: 'Corredor E · Prateleira 2', rolos: [[16, 7]] },
    { codigo: 'TEX-113', nome: 'Brim Caqui', minimo: 25, local: 'Corredor F · Prateleira 1', rolos: [[70, 58], [70, 52]] },
    { codigo: 'TEX-114', nome: 'Lã Cinza Mescla', minimo: 18, local: 'Corredor F · Prateleira 2', rolos: [[40, 36]] }
];

const CENARIO_FEIRA = [
    { codigo: 'TEX-001', nome: 'Linho Off-White', minimo: 10, local: 'Corredor A · Prateleira 1', rolos: [['ROL-0ED0E1A3', 30, 20], ['ROL-2F1F33C2F8C0', 30, 20]] },
    { codigo: 'TEX-002', nome: 'Linho Bege White', minimo: 10, local: 'Corredor A · Prateleira 2', rolos: [['ROL-4F38FB85', 50, 5]] },
    { codigo: 'TEX-003', nome: 'Veludo Dark Olive', minimo: 10, local: 'Corredor B · Prateleira 1', rolos: [['ROL-6E7FD4041F22', 55, 30]] },
    { codigo: 'TEX-004', nome: 'Veludo Deep Black', minimo: 10, local: 'Corredor B · Prateleira 2', rolos: [['ROL-A97B8205EEC7', 45, 30]] }
];

const CENARIO_NACIONAL = [
    { codigo: 'TEX-001', nome: 'Linho Off-White', minimo: 15, local: 'Corredor A · Prateleira 1', rolos: [['ROL-0ED0E1A3', 30, 18.5], ['ROL-2F1F33C2F8C0', 30, 22]] },
    { codigo: 'TEX-002', nome: 'Linho Bege White', minimo: 12, local: 'Corredor A · Prateleira 2', rolos: [['ROL-4F38FB85', 50, 6.5]] },
    { codigo: 'TEX-003', nome: 'Veludo Dark Olive', minimo: 10, local: 'Corredor B · Prateleira 1', rolos: [['ROL-6E7FD4041F22', 55, 32]] },
    { codigo: 'TEX-004', nome: 'Veludo Deep Black', minimo: 10, local: 'Corredor B · Prateleira 2', rolos: [['ROL-A97B8205EEC7', 45, 28]] },
    { codigo: 'TEX-005', nome: 'Sarja Areia Natural', minimo: 15, local: 'Corredor C · Prateleira 1', rolos: [['ROL-5C91A2B40005', 40, 0]] },
    { codigo: 'TEX-006', nome: 'Linho Violeta', minimo: 25, local: 'Corredor C · Prateleira 2', rolos: [['ROL-D6D79018D2F1', 40, 34]] },
    { codigo: 'TEX-007', nome: 'Linho Pink', minimo: 15, local: 'Corredor D · Prateleira 1', rolos: [['ROL-4CF25C9B816D', 35, 11.5]] },
    { codigo: 'TEX-008', nome: 'Oxford Branco Puro', minimo: 15, local: 'Corredor D · Prateleira 2', rolos: [['ROL-F0DF6A6CDFFF', 45, 29.5]] }
];

let client;

try {
    console.log('Conectando ao PostgreSQL (Supabase)...');
    client = await pool.connect();

    if (resetar) {
        await client.query('DROP VIEW IF EXISTS vw_saldo_tecidos CASCADE');
        await client.query('DROP TABLE IF EXISTS inventario_itens, inventarios, movimentacoes, rolos, tecidos CASCADE');
        console.log('🗑  Tabelas de estoque recriadas do zero (tabela usuarios preservada).');
    }

    const arquivoSchema = path.join(raizProjeto, 'sql', 'schema.sql');
    const arquivoView = path.join(raizProjeto, 'sql', 'view.sql');

    await client.query(fs.readFileSync(arquivoSchema, 'utf8'));
    console.log('✅ Tabelas PostgreSQL criadas/verificadas.');

    /* Migração aditiva segura caso alguma tabela já existisse em versão anterior */
    const colunas = [
        ['tecidos', 'localizacao', 'ADD COLUMN localizacao VARCHAR(60) NULL'],
        ['movimentacoes', 'saldo_antes', 'ADD COLUMN saldo_antes NUMERIC(10,2) NULL DEFAULT NULL'],
        ['movimentacoes', 'saldo_depois', 'ADD COLUMN saldo_depois NUMERIC(10,2) NULL DEFAULT NULL'],
        ['movimentacoes', 'modo_baixa', "ADD COLUMN modo_baixa VARCHAR(12) NOT NULL DEFAULT 'padrao'"],
        ['movimentacoes', 'duracao_ms', 'ADD COLUMN duracao_ms INTEGER NULL DEFAULT NULL'],
        ['movimentacoes', 'client_key', 'ADD COLUMN client_key VARCHAR(64) NULL UNIQUE'],
        ['movimentacoes', 'cancelada_em', 'ADD COLUMN cancelada_em TIMESTAMPTZ NULL DEFAULT NULL'],
        ['movimentacoes', 'cancelada_por', 'ADD COLUMN cancelada_por VARCHAR(100) NULL'],
        ['movimentacoes', 'estorno_de_id', 'ADD COLUMN estorno_de_id INTEGER NULL']
    ];
    for (const [tabela, coluna, ddl] of colunas) {
        const { rows } = await client.query(
            `SELECT COUNT(*)::int AS n
               FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2`,
            [tabela, coluna]
        );
        if (rows[0].n === 0) {
            await client.query(`ALTER TABLE "${tabela}" ${ddl}`);
            console.log(`✅ Coluna adicionada: ${tabela}.${coluna}`);
        }
    }

    await client.query(fs.readFileSync(arquivoView, 'utf8'));
    console.log('✅ View vw_saldo_tecidos criada/atualizada.');

    await garantirUsuariosIniciais(client);

    if (comNacional) {
        if (limparExplicito && confirmado) {
            const resumo = await inserirCenario(client, CENARIO_NACIONAL, {
                semente: 20261210,
                ajusteEm: ['TEX-003', 'TEX-007'],
                limpar: true,
                corte: [0.5, 6]
            });
            await garantirInventariosBase(client);
            console.log('✅ Cenário Etapa Nacional recriado por completo (TEX-001 a TEX-008).');
            console.log(`   ${resumo.tecidos} tecidos · ${resumo.rolos} rolos · ${resumo.movimentacoes} movimentações`);
            console.log(`   Saldo total: ${resumo.total} m`);
        } else {
            const resumo = await garantirCenarioNacional(client, CENARIO_NACIONAL, {
                semente: 20261210,
                ajusteEm: ['TEX-003', 'TEX-007'],
                corte: [0.5, 6]
            });
            const backfilled = await preencherAuditoriaExistente(client);
            await garantirInventariosBase(client);
            console.log('✅ Seed Etapa Nacional garantido sem apagar dados existentes (TEX-001 a TEX-008).');
            console.log(`   Novos tecidos: ${resumo.tecidosNovos} · Novos rolos: ${resumo.rolosNovos} · Novas movimentações: ${resumo.movsNovas}`);
            if (backfilled > 0) console.log(`   Trilha saldo_antes/depois preenchida em ${backfilled} movimentação(ões).`);
        }
    } else if (comFeira) {
        const resumo = await inserirCenario(client, CENARIO_FEIRA, {
            semente: 20261104,
            ajusteEm: ['TEX-003', 'TEX-004'],
            limpar: true,
            corte: [0.5, 6]
        });
        await garantirInventariosBase(client);
        console.log('✅ Cenário da feira restaurado (TEX-001 a TEX-004).');
        console.log(`   ${resumo.tecidos} tecidos · ${resumo.rolos} rolos · ${resumo.movimentacoes} movimentações`);
    } else if (comDemo) {
        const { rows: tecidos } = await client.query('SELECT COUNT(*)::int AS n FROM tecidos');
        if (tecidos[0].n > 0) {
            console.log('ℹ  Já existem tecidos cadastrados; dados de demonstração não foram inseridos.');
            console.log('   Para completar TEX-001..TEX-008 sem apagar dados: npm run seed:nacional');
        } else {
            const resumo = await inserirCenario(client, CENARIO, {
                semente: 20261030,
                ajusteEm: ['TEX-105', 'TEX-110']
            });
            await garantirInventariosBase(client);
            console.log('✅ Dados de demonstração inseridos.');
            console.log(`   ${resumo.tecidos} tecidos · ${resumo.rolos} rolos · ${resumo.movimentacoes} movimentações`);
        }
    }

    const { rows: totais } = await client.query(`
        SELECT
          (SELECT COUNT(*)::int FROM usuarios)      AS usuarios,
          (SELECT COUNT(*)::int FROM tecidos)       AS tecidos,
          (SELECT COUNT(*)::int FROM rolos)         AS rolos,
          (SELECT COUNT(*)::int FROM movimentacoes) AS movimentacoes,
          (SELECT COUNT(*)::int FROM inventarios)   AS inventarios
    `);
    const t = totais[0];

    console.log('\n────────────────────────────────────────────');
    console.log('Setup PostgreSQL concluído com sucesso.');
    console.log(`Usuários: ${t.usuarios} · Tecidos: ${t.tecidos} · Rolos: ${t.rolos} · Movimentações: ${t.movimentacoes} · Inventários: ${t.inventarios}`);
    console.log('────────────────────────────────────────────');
} catch (e) {
    console.error('\n❌ Não foi possível preparar o banco de dados PostgreSQL.');
    if (e?.message) console.error(`Detalhe: ${e.message}`);
    console.error(mensagemErroBanco(e));
    process.exitCode = 1;
} finally {
    if (client) client.release();
    await pool.end().catch(() => { });
}

/* Cria ou atualiza admin inicial via hash bcrypt (Passo 6 de ESTRUTURA_DE_CONEXAO.md),
   sem gravar segredos fixos no código-fonte. */
async function garantirUsuariosIniciais(conn) {
    const emailEnv = process.env.ADMIN_EMAIL ? String(process.env.ADMIN_EMAIL).trim().toLowerCase() : null;
    const senhaEnv = process.env.ADMIN_SENHA ? String(process.env.ADMIN_SENHA) : null;
    const nomeEnv = process.env.ADMIN_NOME ? String(process.env.ADMIN_NOME).trim() : 'Administrador TecSource';

    if (emailEnv && senhaEnv) {
        const hash = await bcrypt.hash(senhaEnv, 10);
        await conn.query(
            `INSERT INTO usuarios (nome, email, senha, role, ativo)
             VALUES ($1, $2, $3, 'admin', TRUE)
             ON CONFLICT (email) DO UPDATE
               SET nome = EXCLUDED.nome, senha = EXCLUDED.senha, role = 'admin', ativo = TRUE`,
            [nomeEnv, emailEnv, hash]
        );
        console.log(`✅ Usuário admin configurado via ambiente: ${emailEnv}`);
        return;
    }

    const { rows } = await conn.query('SELECT COUNT(*)::int AS n FROM usuarios');
    if (rows[0].n > 0) return;

    const senhaGerada = crypto.randomBytes(9).toString('base64url');
    const hash = await bcrypt.hash(senhaGerada, 10);
    await conn.query(
        `INSERT INTO usuarios (nome, email, senha, role, ativo)
         VALUES ($1, $2, $3, 'admin', TRUE),
                ($4, $5, $3, 'operador', TRUE)
         ON CONFLICT (email) DO NOTHING`,
        ['Administrador MAITE', 'admin@tecsource.com', hash, 'Ana Paula (Mesa de Corte)', 'operador@tecsource.com']
    );
    console.log('\n🔑 Usuários iniciais criados com hash bcrypt (anote a senha gerada):');
    console.log(`   Admin:    admin@tecsource.com`);
    console.log(`   Operador: operador@tecsource.com`);
    console.log(`   Senha:    ${senhaGerada}`);
    console.log('   (Para definir sua própria senha, rode: ADMIN_EMAIL=... ADMIN_SENHA=... npm run db:setup)\n');
}

function geradorAleatorio(semente) {
    let a = semente >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function dividirEmCortes(total, rnd, [minimo, maximo] = [0.5, 15]) {
    if (total <= 0) return [];
    const partes = [];
    let restante = +total.toFixed(2);
    while (restante > 0.4) {
        const limite = Math.min(maximo, restante);
        const valor = +Math.min(limite, Math.max(minimo, +(minimo + rnd() * (maximo - minimo)).toFixed(1))).toFixed(1);
        const parte = +Math.min(valor, restante).toFixed(2);
        if (parte <= 0) break;
        partes.push(parte);
        restante = +(restante - parte).toFixed(2);
    }
    if (restante > 0) {
        if (!partes.length) partes.push(+restante.toFixed(2));
        else partes[partes.length - 1] = +(partes[partes.length - 1] + restante).toFixed(2);
    }
    return partes;
}

async function inserirCenario(conn, cenario, { semente, ajusteEm = [], limpar = false, corte = [0.5, 15] } = {}) {
    const rnd = geradorAleatorio(semente);
    const agora = Date.now();
    const dia = ms => new Date(ms);
    const dataEntre = (diasMin, diasMax) => {
        const dias = diasMin + Math.floor(rnd() * (diasMax - diasMin + 1));
        const hora = 8 + Math.floor(rnd() * 9);
        const minuto = Math.floor(rnd() * 60);
        const d = new Date(agora - dias * 86400000);
        d.setHours(hora, minuto, 0, 0);
        if (d.getTime() > agora) return new Date(agora - (5 + Math.floor(rnd() * 50)) * 60000);
        return d;
    };

    let totalRolos = 0;
    let totalMov = 0;
    let totalSaldo = 0;
    let ordemAjuste = 0;

    await conn.query('BEGIN');
    try {
        if (limpar) {
            await conn.query('DELETE FROM inventario_itens');
            await conn.query('DELETE FROM inventarios');
            await conn.query('DELETE FROM movimentacoes');
            await conn.query('DELETE FROM rolos');
            await conn.query('DELETE FROM tecidos');
        }

        for (const tecido of cenario) {
            const { rows: tRows } = await conn.query(
                `INSERT INTO tecidos (codigo, nome, estoque_minimo_m, localizacao)
                 VALUES ($1, $2, $3, $4) RETURNING id`,
                [tecido.codigo, tecido.nome, tecido.minimo, tecido.local]
            );
            const tecidoId = tRows[0].id;

            for (const [indice, roloDef] of tecido.rolos.entries()) {
                const [codigoRolo, inicial, saldo] = typeof roloDef[0] === 'string'
                    ? roloDef
                    : [null, roloDef[0], roloDef[1]];
                const sufixo = String(indice + 1).padStart(2, '0');
                const codigo = codigoRolo || `ROL-${tecido.codigo.replace('TEX-', '')}${sufixo}`;
                const status = saldo > 0 ? 'ativo' : 'esgotado';
                const { rows: rRows } = await conn.query(
                    `INSERT INTO rolos (tecido_id, codigo_qr, metragem_inicial, metragem_atual, status)
                     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
                    [tecidoId, codigo, inicial, saldo, status]
                );
                const roloId = rRows[0].id;
                totalRolos++;
                totalSaldo += saldo;

                const ajuste = (indice === 0 && ajusteEm.includes(tecido.codigo))
                    ? (ordemAjuste++ % 2 === 0 ? -1.5 : 0.8)
                    : 0;
                const reposicao = (saldo >= 15 && rnd() < 0.45)
                    ? +(5 + rnd() * 15).toFixed(2)
                    : 0;
                const consumo = Math.max(0, +(inicial + reposicao + ajuste - saldo).toFixed(2));

                const movs = [{
                    tipo: 'entrada', metros: inicial, obs: 'Entrada inicial de estoque',
                    quando: dia(agora - (DIAS_HISTORICO + 5) * 86400000)
                }];
                if (reposicao) movs.push({
                    tipo: 'entrada', metros: reposicao, obs: 'Reposição de metragem no rolo',
                    quando: dataEntre(3, 23)
                });
                if (ajuste) movs.push({
                    tipo: 'ajuste', metros: ajuste, obs: 'Contagem física',
                    quando: dataEntre(2, 20)
                });

                const recente = +(consumo * (0.55 + rnd() * 0.15)).toFixed(2);
                const antigo = +(consumo - recente).toFixed(2);
                for (const metros of dividirEmCortes(antigo, rnd, corte))
                    movs.push({ tipo: 'saida', metros, obs: null, quando: dataEntre(30, DIAS_HISTORICO - 1) });
                for (const metros of dividirEmCortes(recente, rnd, corte))
                    movs.push({ tipo: 'saida', metros, obs: null, quando: dataEntre(0, 29) });

                movs.sort((a, b) => a.quando - b.quando);
                const ultimoCorte = movs.findLastIndex(m => m.tipo === 'saida');
                if (ultimoCorte >= 0 && rnd() < 0.6) {
                    movs[ultimoCorte].quando = dataEntre(0, 0);
                    movs.sort((a, b) => a.quando - b.quando);
                }

                let saldoCorrente = 0;
                for (const mov of movs) {
                    const antes = +saldoCorrente.toFixed(2);
                    const delta = mov.tipo === 'saida' ? -mov.metros : mov.metros;
                    const depois = Math.max(0, +(antes + delta).toFixed(2));
                    saldoCorrente = depois;
                    const ehSaida = mov.tipo === 'saida';
                    const modoBaixa = !ehSaida ? 'padrao' : (depois === 0 ? 'total' : (rnd() < 0.2 ? 'sobra' : 'parcial'));
                    const duracaoMs = ehSaida ? Math.round(3200 + rnd() * 5200) : null;
                    const obsFinal = mov.obs || (modoBaixa === 'sobra' ? `Sobra conferida no rolo (${depois} m)` : null);

                    await conn.query(
                        `INSERT INTO movimentacoes
                           (rolo_id, tipo, metros, saldo_antes, saldo_depois, modo_baixa, duracao_ms, usuario, observacao, criado_em)
                         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
                        [roloId, mov.tipo, mov.metros, antes, depois, modoBaixa, duracaoMs,
                        OPERADORES[Math.floor(rnd() * OPERADORES.length)], obsFinal, mov.quando]
                    );
                    totalMov++;
                }
            }
        }

        await conn.query('COMMIT');
    } catch (e) {
        await conn.query('ROLLBACK').catch(() => { });
        throw e;
    }

    return {
        tecidos: cenario.length,
        rolos: totalRolos,
        movimentacoes: totalMov,
        dias: DIAS_HISTORICO,
        total: +totalSaldo.toFixed(2)
    };
}

async function garantirCenarioNacional(conn, cenario, { semente = 20261210, ajusteEm = [], corte = [0.5, 6] } = {}) {
    const rnd = geradorAleatorio(semente);
    const agora = Date.now();
    const dia = ms => new Date(ms);
    const dataEntre = (diasMin, diasMax) => {
        const dias = diasMin + Math.floor(rnd() * (diasMax - diasMin + 1));
        const hora = 8 + Math.floor(rnd() * 9);
        const minuto = Math.floor(rnd() * 60);
        const d = new Date(agora - dias * 86400000);
        d.setHours(hora, minuto, 0, 0);
        if (d.getTime() > agora) return new Date(agora - (5 + Math.floor(rnd() * 50)) * 60000);
        return d;
    };

    let tecidosNovos = 0;
    let rolosNovos = 0;
    let movsNovas = 0;
    let ordemAjuste = 0;

    await conn.query('BEGIN');
    try {
        for (const tecido of cenario) {
            const { rows: exist } = await conn.query(
                'SELECT id, localizacao FROM tecidos WHERE codigo = $1 LIMIT 1',
                [tecido.codigo]
            );
            let tecidoId;
            if (exist.length) {
                tecidoId = exist[0].id;
                if (!exist[0].localizacao && tecido.local) {
                    await conn.query(
                        'UPDATE tecidos SET localizacao = $1 WHERE id = $2',
                        [tecido.local, tecidoId]
                    );
                }
            } else {
                const { rows: ins } = await conn.query(
                    `INSERT INTO tecidos (codigo, nome, estoque_minimo_m, localizacao)
                     VALUES ($1, $2, $3, $4) RETURNING id`,
                    [tecido.codigo, tecido.nome, tecido.minimo, tecido.local]
                );
                tecidoId = ins[0].id;
                tecidosNovos++;
            }

            const { rows: rolosExist } = await conn.query(
                'SELECT COUNT(*)::int AS n FROM rolos WHERE tecido_id = $1',
                [tecidoId]
            );
            if (rolosExist[0].n > 0) continue;

            for (const [indice, roloDef] of tecido.rolos.entries()) {
                const [codigoRolo, inicial, saldo] = typeof roloDef[0] === 'string'
                    ? roloDef
                    : [null, roloDef[0], roloDef[1]];
                const sufixo = String(indice + 1).padStart(2, '0');
                let codigo = codigoRolo || `ROL-${tecido.codigo.replace('TEX-', '')}${sufixo}`;

                const { rows: qrOcupado } = await conn.query(
                    'SELECT id FROM rolos WHERE codigo_qr = $1 LIMIT 1',
                    [codigo]
                );
                if (qrOcupado.length) {
                    codigo = `ROL-${tecido.codigo.replace('TEX-', '')}N${sufixo}`;
                }

                const status = saldo > 0 ? 'ativo' : 'esgotado';
                const { rows: rRows } = await conn.query(
                    `INSERT INTO rolos (tecido_id, codigo_qr, metragem_inicial, metragem_atual, status)
                     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
                    [tecidoId, codigo, inicial, saldo, status]
                );
                const roloId = rRows[0].id;
                rolosNovos++;

                const ajuste = (indice === 0 && ajusteEm.includes(tecido.codigo))
                    ? (ordemAjuste++ % 2 === 0 ? -1.5 : 0.8)
                    : 0;
                const reposicao = (saldo >= 15 && rnd() < 0.4)
                    ? +(5 + rnd() * 12).toFixed(2)
                    : 0;
                const consumo = Math.max(0, +(inicial + reposicao + ajuste - saldo).toFixed(2));

                const movs = [{
                    tipo: 'entrada', metros: inicial, obs: 'Entrada inicial de estoque',
                    quando: dia(agora - (DIAS_HISTORICO + 5) * 86400000)
                }];
                if (reposicao) movs.push({
                    tipo: 'entrada', metros: reposicao, obs: 'Reposição de metragem no rolo',
                    quando: dataEntre(3, 23)
                });
                if (ajuste) movs.push({
                    tipo: 'ajuste', metros: ajuste, obs: 'Contagem física',
                    quando: dataEntre(2, 20)
                });

                const recente = +(consumo * (0.55 + rnd() * 0.15)).toFixed(2);
                const antigo = +(consumo - recente).toFixed(2);
                for (const metros of dividirEmCortes(antigo, rnd, corte))
                    movs.push({ tipo: 'saida', metros, obs: null, quando: dataEntre(30, DIAS_HISTORICO - 1) });
                for (const metros of dividirEmCortes(recente, rnd, corte))
                    movs.push({ tipo: 'saida', metros, obs: null, quando: dataEntre(0, 29) });

                movs.sort((a, b) => a.quando - b.quando);
                const ultimoCorte = movs.findLastIndex(m => m.tipo === 'saida');
                if (ultimoCorte >= 0 && rnd() < 0.6) {
                    movs[ultimoCorte].quando = dataEntre(0, 0);
                    movs.sort((a, b) => a.quando - b.quando);
                }

                let saldoCorrente = 0;
                for (const mov of movs) {
                    const antes = +saldoCorrente.toFixed(2);
                    const delta = mov.tipo === 'saida' ? -mov.metros : mov.metros;
                    const depois = Math.max(0, +(antes + delta).toFixed(2));
                    saldoCorrente = depois;
                    const ehSaida = mov.tipo === 'saida';
                    const modoBaixa = !ehSaida ? 'padrao' : (depois === 0 ? 'total' : (rnd() < 0.2 ? 'sobra' : 'parcial'));
                    const duracaoMs = ehSaida ? Math.round(3200 + rnd() * 5000) : null;
                    const obsFinal = mov.obs || (modoBaixa === 'sobra' ? `Sobra conferida no rolo (${depois} m)` : null);

                    await conn.query(
                        `INSERT INTO movimentacoes
                           (rolo_id, tipo, metros, saldo_antes, saldo_depois, modo_baixa, duracao_ms, usuario, observacao, criado_em)
                         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
                        [roloId, mov.tipo, mov.metros, antes, depois, modoBaixa, duracaoMs,
                        OPERADORES[Math.floor(rnd() * OPERADORES.length)], obsFinal, mov.quando]
                    );
                    movsNovas++;
                }
            }
        }

        await conn.query('COMMIT');
    } catch (e) {
        await conn.query('ROLLBACK').catch(() => { });
        throw e;
    }

    return { tecidosNovos, rolosNovos, movsNovas };
}

async function preencherAuditoriaExistente(conn) {
    const { rows: pendentes } = await conn.query(
        'SELECT DISTINCT rolo_id FROM movimentacoes WHERE saldo_antes IS NULL'
    );
    if (!pendentes.length) return 0;

    const rnd = geradorAleatorio(20261211);
    let atualizadas = 0;

    await conn.query('BEGIN');
    try {
        for (const { rolo_id } of pendentes) {
            const { rows: movs } = await conn.query(
                `SELECT id, tipo, metros, saldo_antes, duracao_ms
                   FROM movimentacoes
                  WHERE rolo_id = $1
                  ORDER BY criado_em ASC, id ASC`,
                [rolo_id]
            );
            let saldo = 0;
            for (const m of movs) {
                const antes = +saldo.toFixed(2);
                const metros = Number(m.metros);
                let depois = antes;
                if (m.tipo === 'saida') depois = Math.max(0, +(antes - metros).toFixed(2));
                else if (m.tipo === 'entrada' || m.tipo === 'ajuste') depois = Math.max(0, +(antes + metros).toFixed(2));
                else if (m.tipo === 'estorno') depois = Math.max(0, +(antes - metros).toFixed(2));
                saldo = depois;

                if (m.saldo_antes === null) {
                    const dur = (m.tipo === 'saida' && !m.duracao_ms)
                        ? Math.round(3500 + rnd() * 4800)
                        : m.duracao_ms;
                    await conn.query(
                        'UPDATE movimentacoes SET saldo_antes = $1, saldo_depois = $2, duracao_ms = COALESCE(duracao_ms, $3) WHERE id = $4',
                        [antes, depois, dur, m.id]
                    );
                    atualizadas++;
                }
            }
        }
        await conn.query('COMMIT');
    } catch (e) {
        await conn.query('ROLLBACK').catch(() => { });
        throw e;
    }
    return atualizadas;
}

async function garantirInventariosBase(conn) {
    const { rows: antesRows } = await conn.query("SELECT id FROM inventarios WHERE fase = 'antes' LIMIT 1");
    if (!antesRows.length) {
        await conn.query(
            `INSERT INTO inventarios
               (fase, usuario, observacao, total_itens, itens_divergentes, esperado_total_m, conferido_total_m,
                divergencia_abs_m, acuracia_pct, ajustes_aplicados, duracao_ms, client_key, criado_em)
             VALUES ('antes', 'Equipe MAITE', 'Diagnóstico inicial pré-TecSource (controle manual em planilha)',
                     8, 6, 245.00, 206.30, 38.70, 84.20, FALSE, 1380000, 'seed-inv-antes-v1', NOW() - INTERVAL '35 days')
             ON CONFLICT (client_key) DO NOTHING`
        );
    }

    const { rows: depoisRows } = await conn.query("SELECT id FROM inventarios WHERE fase = 'depois' LIMIT 1");
    if (!depoisRows.length) {
        const { rows: rolos } = await conn.query(
            "SELECT id, metragem_atual FROM rolos ORDER BY (status = 'ativo') DESC, id ASC LIMIT 8"
        );
        if (rolos.length) {
            let esperadoTotal = 0;
            let conferidoTotal = 0;
            let divAbs = 0;
            let qtdDiv = 0;
            const itens = rolos.map((r, idx) => {
                const esp = Number(r.metragem_atual);
                const diff = (idx === 1 && esp >= 1) ? -0.5 : 0;
                const conf = +(esp + diff).toFixed(2);
                esperadoTotal += esp;
                conferidoTotal += conf;
                divAbs += Math.abs(diff);
                if (diff !== 0) qtdDiv++;
                return { rolo_id: r.id, esp, conf, diff };
            });
            const acuracia = esperadoTotal > 0
                ? Math.max(0, Math.min(100, +((1 - divAbs / esperadoTotal) * 100).toFixed(2)))
                : 100;
            const { rows: inv } = await conn.query(
                `INSERT INTO inventarios
                   (fase, usuario, observacao, total_itens, itens_divergentes, esperado_total_m, conferido_total_m,
                    divergencia_abs_m, acuracia_pct, ajustes_aplicados, duracao_ms, client_key, criado_em)
                 VALUES ('depois', 'Ana Paula', 'Conferência semanal por QR Code (pós-TecSource)',
                         $1, $2, $3, $4, $5, $6, FALSE, 195000, 'seed-inv-depois-v1', NOW() - INTERVAL '1 day')
                 ON CONFLICT (client_key) DO NOTHING
                 RETURNING id`,
                [itens.length, qtdDiv, +esperadoTotal.toFixed(2), +conferidoTotal.toFixed(2), +divAbs.toFixed(2), acuracia]
            );
            if (inv.length) {
                for (const it of itens) {
                    await conn.query(
                        `INSERT INTO inventario_itens (inventario_id, rolo_id, esperado_m, conferido_m, divergencia_m, aplicado)
                         VALUES ($1, $2, $3, $4, $5, FALSE)`,
                        [inv[0].id, it.rolo_id, it.esp, it.conf, it.diff]
                    );
                }
            }
        }
    }
}
