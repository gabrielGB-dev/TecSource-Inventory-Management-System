/* feira-check — valida a coerência contábil do cenário no PostgreSQL (Supabase).
   Uso: npm run feira:check
   Confere: view do painel, saldo por rolo (entradas + ajustes − cortes == metragem_atual),
   série de 30 dias, total do período e datas futuras. */
import { pool } from '../src/db.js';

try {
    const { rows: v } = await pool.query(
        'SELECT codigo, nome, saldo_m, rolos_ativos, consumo_30d, cobertura_dias, situacao FROM vw_saldo_tecidos ORDER BY codigo'
    );
    console.log('VIEW vw_saldo_tecidos:');
    console.table(v);

    const { rows: coh } = await pool.query(
        `SELECT r.codigo_qr,
                ROUND(SUM(CASE WHEN m.tipo = 'entrada' THEN m.metros
                               WHEN m.tipo = 'ajuste'  THEN m.metros
                               WHEN m.tipo = 'saida'   THEN -m.metros
                               ELSE 0 END), 2) AS calculado,
                r.metragem_atual
           FROM movimentacoes m
           JOIN rolos r ON r.id = m.rolo_id
          WHERE m.cancelada_em IS NULL
          GROUP BY r.id, r.codigo_qr, r.metragem_atual`
    );
    console.log('COERÊNCIA por rolo (calculado == metragem_atual):');
    console.table(coh);
    const coerente = coh.every(l => Number(l.calculado) === Number(l.metragem_atual));

    const { rows: serie } = await pool.query(
        `SELECT (criado_em AT TIME ZONE 'America/Sao_Paulo')::date AS d,
                COUNT(*)::int AS n,
                ROUND(SUM(metros), 1) AS m
           FROM movimentacoes
          WHERE tipo = 'saida' AND cancelada_em IS NULL
            AND criado_em >= ((NOW() AT TIME ZONE 'America/Sao_Paulo')::date - INTERVAL '29 days')
          GROUP BY d ORDER BY d`
    );
    console.log(`DIAS COM CORTE na janela 30d: ${serie.length} de 30`);
    console.table(serie);

    const { rows: tot } = await pool.query(
        `SELECT ROUND(COALESCE(SUM(metros), 0), 1) AS periodo
           FROM movimentacoes
          WHERE tipo = 'saida' AND cancelada_em IS NULL
            AND criado_em >= ((NOW() AT TIME ZONE 'America/Sao_Paulo')::date - INTERVAL '29 days')`
    );
    console.log('TOTAL 30d:', tot[0].periodo);

    const { rows: tipos } = await pool.query(
        'SELECT tipo, COUNT(*)::int AS n, ROUND(SUM(metros), 1) AS total FROM movimentacoes GROUP BY tipo'
    );
    console.table(tipos);

    const { rows: futuro } = await pool.query(
        'SELECT COUNT(*)::int AS n FROM movimentacoes WHERE criado_em > NOW()'
    );
    console.log('Movimentações no futuro:', futuro[0].n);

    console.log('\nCoerência por rolo:', coerente ? 'OK' : 'FALHOU');
    if (!coerente) process.exitCode = 1;
} finally {
    await pool.end().catch(() => { });
}
