import pg from 'pg';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { Pool } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

/* Carrega .env da raiz (padrão ESTRUTURA_DE_CONEXAO.md) e, se existir, server/.env como fallback local.
   No Render nenhum arquivo .env existe: as variáveis vêm de process.env no painel Environment. */
dotenv.config({ path: path.join(__dirname, '..', '..', '.env') });
dotenv.config({ path: path.join(__dirname, '..', '.env') });

export const FUSO = 'America/Sao_Paulo';

export const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
});

/* Alinha o fuso da sessão do PostgreSQL ao horário de Brasília. */
pool.on('connect', client => {
    client.query(`SET TIME ZONE '${FUSO}'`).catch(() => { });
});

/* Transação atômica no PostgreSQL: ou executa tudo, ou desfaz tudo */
export async function withTransaction(fn) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
    } catch (e) {
        try { await client.query('ROLLBACK'); } catch { /* conexão já encerrada */ }
        throw e;
    } finally {
        client.release();
    }
}

/* Traduz os erros mais comuns de PostgreSQL / Supabase em instruções acionáveis. */
export function mensagemErroBanco(e) {
    const dicas = [];
    if (!process.env.DATABASE_URL) {
        dicas.push('A variável DATABASE_URL não está definida.');
        dicas.push('Configure DATABASE_URL no arquivo .env (local) ou em Environment Variables (Render).');
        return dicas.join('\n');
    }

    switch (e?.code) {
        case 'ENOTFOUND':
        case 'EAI_AGAIN':
            dicas.push('Host do banco não encontrado (DATABASE_URL inválida ou sem rede).');
            dicas.push('No Render (IPv4), use a string do Connection Pooler do Supabase (aws-0-REGIAO.pooler.supabase.com:6543 ou :5432).');
            break;
        case 'ENETUNREACH':
        case 'ECONNREFUSED':
        case 'ETIMEDOUT':
            dicas.push('Não foi possível alcançar o PostgreSQL.');
            dicas.push('Se estiver usando db.<PROJECT_REF>.supabase.co:5432 (somente IPv6), troque para a URL do Pooler IPv4 do Supabase.');
            break;
        case '28P01':
        case '28000':
            dicas.push('Falha de autenticação no PostgreSQL (usuário ou senha incorretos em DATABASE_URL).');
            dicas.push('Se a senha tiver caracteres especiais (@, #, :, /), codifique-os em URL-encode na DATABASE_URL.');
            break;
        case '42P01':
            dicas.push('Tabelas ainda não existem no banco do Supabase.');
            dicas.push('Aplique sql/schema.sql e sql/view.sql no SQL Editor do Supabase ou execute: npm run db:setup');
            break;
        case 'SELF_SIGNED_CERT_IN_CHAIN':
        case 'DEPTH_ZERO_SELF_SIGNED_CERT':
            dicas.push('Erro de certificado SSL. Confirme ssl: { rejectUnauthorized: false } no Pool.');
            break;
        default:
            dicas.push('Confira DATABASE_URL no .env / Render.');
            dicas.push('Para diagnosticar localmente, execute: npm run db:check');
    }
    return dicas.join('\n');
}
