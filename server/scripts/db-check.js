import { pool, mensagemErroBanco } from '../src/db.js';

if (!process.env.DATABASE_URL) {
    console.error('❌ DATABASE_URL não definida. Configure-a no arquivo .env.');
    process.exit(1);
}

try {
    const { rows: info } = await pool.query(
        'SELECT version() AS versao, current_database() AS banco, NOW() AS agora'
    );
    console.log(`✅ PostgreSQL conectado: banco "${info[0].banco}" em ${info[0].agora}`);
    console.log(`   ${info[0].versao.split(',')[0]}`);

    const { rows: objetos } = await pool.query(
        `SELECT table_name AS nome
           FROM information_schema.tables
          WHERE table_schema = 'public'`
    );
    const existentes = new Set(objetos.map(o => o.nome));
    const esperadas = ['usuarios', 'tecidos', 'rolos', 'movimentacoes', 'inventarios', 'inventario_itens'];
    const faltando = esperadas.filter(t => !existentes.has(t));
    const temView = existentes.has('vw_saldo_tecidos');

    if (!faltando.length && temView) {
        await pool.query('SELECT * FROM vw_saldo_tecidos LIMIT 1');
        const { rows: c } = await pool.query(`
            SELECT
              (SELECT COUNT(*)::int FROM usuarios)      AS usuarios,
              (SELECT COUNT(*)::int FROM tecidos)       AS tecidos,
              (SELECT COUNT(*)::int FROM rolos)         AS rolos,
              (SELECT COUNT(*)::int FROM movimentacoes) AS movimentacoes,
              (SELECT COUNT(*)::int FROM inventarios)   AS inventarios
        `);
        const r = c[0];
        console.log('✅ Estrutura pública: 6 tabelas + view vw_saldo_tecidos OK.');
        console.log(`   Usuários: ${r.usuarios} · Tecidos: ${r.tecidos} · Rolos: ${r.rolos} · Movimentações: ${r.movimentacoes} · Inventários: ${r.inventarios}`);
        console.log('\nTudo pronto. Inicie o servidor com: npm start');
    } else {
        if (faltando.length) console.error(`\n⚠  Tabelas ausentes: ${faltando.join(', ')}.`);
        if (!temView) console.error('⚠  View ausente: vw_saldo_tecidos.');
        console.error('   Prepare a estrutura com: npm run db:setup (ou npm run seed:nacional)');
        process.exitCode = 1;
    }
} catch (e) {
    console.error('\n❌ Não foi possível conectar ao PostgreSQL (Supabase).');
    if (e?.message) console.error(`Detalhe: ${e.message}`);
    console.error(mensagemErroBanco(e));
    process.exitCode = 1;
} finally {
    await pool.end().catch(() => { });
}
