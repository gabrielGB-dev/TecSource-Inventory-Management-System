-- ============================================================
-- TecSource — Seed não-destrutivo Etapa Nacional (PostgreSQL / Supabase)
--
-- Seguro para rodar no SQL Editor do Supabase (após schema.sql e view.sql)
-- ou via script local `npm run seed:nacional` (que também gera histórico
-- detalhado de 60 dias e cria o utilizador admin com hash bcrypt).
-- ============================================================

-- 1. Tecidos TEX-001 a TEX-008 (não destrutivo)
INSERT INTO tecidos (codigo, nome, estoque_minimo_m, localizacao)
VALUES
  ('TEX-001', 'Linho Off-White',      15.00, 'Corredor A · Prateleira 1'),
  ('TEX-002', 'Linho Bege White',     12.00, 'Corredor A · Prateleira 2'),
  ('TEX-003', 'Veludo Dark Olive',    10.00, 'Corredor B · Prateleira 1'),
  ('TEX-004', 'Veludo Deep Black',    10.00, 'Corredor B · Prateleira 2'),
  ('TEX-005', 'Sarja Areia Natural',  15.00, 'Corredor C · Prateleira 1'),
  ('TEX-006', 'Linho Violeta',        25.00, 'Corredor C · Prateleira 2'),
  ('TEX-007', 'Linho Pink',           15.00, 'Corredor D · Prateleira 1'),
  ('TEX-008', 'Oxford Branco Puro',   15.00, 'Corredor D · Prateleira 2')
ON CONFLICT (codigo) DO UPDATE
  SET localizacao = COALESCE(tecidos.localizacao, EXCLUDED.localizacao);

-- 2. Rolos padrão (apenas os códigos QR que ainda não existirem)
INSERT INTO rolos (tecido_id, codigo_qr, metragem_inicial, metragem_atual, status)
SELECT id, 'ROL-0ED0E1A3',     30.00, 18.50, 'ativo'    FROM tecidos WHERE codigo = 'TEX-001'
UNION ALL
SELECT id, 'ROL-2F1F33C2F8C0', 30.00, 22.00, 'ativo'    FROM tecidos WHERE codigo = 'TEX-001'
UNION ALL
SELECT id, 'ROL-4F38FB85',     50.00,  6.50, 'ativo'    FROM tecidos WHERE codigo = 'TEX-002'
UNION ALL
SELECT id, 'ROL-6E7FD4041F22', 55.00, 32.00, 'ativo'    FROM tecidos WHERE codigo = 'TEX-003'
UNION ALL
SELECT id, 'ROL-A97B8205EEC7', 45.00, 28.00, 'ativo'    FROM tecidos WHERE codigo = 'TEX-004'
UNION ALL
SELECT id, 'ROL-5C91A2B40005', 40.00,  0.00, 'esgotado' FROM tecidos WHERE codigo = 'TEX-005'
UNION ALL
SELECT id, 'ROL-D6D79018D2F1', 40.00, 34.00, 'ativo'    FROM tecidos WHERE codigo = 'TEX-006'
UNION ALL
SELECT id, 'ROL-4CF25C9B816D', 35.00, 11.50, 'ativo'    FROM tecidos WHERE codigo = 'TEX-007'
UNION ALL
SELECT id, 'ROL-F0DF6A6CDFFF', 45.00, 29.50, 'ativo'    FROM tecidos WHERE codigo = 'TEX-008'
ON CONFLICT (codigo_qr) DO NOTHING;

-- 3. Movimentações iniciais para rolos recém-criados sem histórico
INSERT INTO movimentacoes (rolo_id, tipo, metros, saldo_antes, saldo_depois, modo_baixa, usuario, observacao, criado_em)
SELECT r.id, 'entrada', r.metragem_inicial, 0.00, r.metragem_inicial, 'padrao',
       'Ana Paula', 'Entrada inicial de estoque', NOW() - INTERVAL '15 days'
  FROM rolos r
 WHERE NOT EXISTS (SELECT 1 FROM movimentacoes m WHERE m.rolo_id = r.id);

INSERT INTO movimentacoes (rolo_id, tipo, metros, saldo_antes, saldo_depois, modo_baixa, duracao_ms, usuario, observacao, criado_em)
SELECT r.id, 'saida', ROUND(r.metragem_inicial - r.metragem_atual, 2),
       r.metragem_inicial, r.metragem_atual, 'parcial', 5200,
       'Carlos Menezes', 'Corte mesa principal', NOW() - INTERVAL '1 day'
  FROM rolos r
 WHERE r.metragem_inicial > r.metragem_atual
   AND (SELECT COUNT(*) FROM movimentacoes m WHERE m.rolo_id = r.id) = 1;

-- 4. Indicadores comparativos Antes vs. Depois (idempotentes por client_key)
INSERT INTO inventarios
  (fase, usuario, observacao, total_itens, itens_divergentes, esperado_total_m, conferido_total_m,
   divergencia_abs_m, acuracia_pct, ajustes_aplicados, duracao_ms, client_key, criado_em)
SELECT 'antes', 'Equipe MAITE', 'Diagnóstico pré-TecSource (controle manual em planilha)',
       8, 6, 245.00, 206.30, 38.70, 84.20, FALSE, 1380000, 'seed-inv-antes-v1', NOW() - INTERVAL '35 days'
 WHERE NOT EXISTS (SELECT 1 FROM inventarios WHERE fase = 'antes')
ON CONFLICT (client_key) DO NOTHING;

INSERT INTO inventarios
  (fase, usuario, observacao, total_itens, itens_divergentes, esperado_total_m, conferido_total_m,
   divergencia_abs_m, acuracia_pct, ajustes_aplicados, duracao_ms, client_key, criado_em)
SELECT 'depois', 'Ana Paula', 'Conferência semanal com leitura QR (pós-TecSource)',
       8, 1, 182.50, 182.00, 0.50, 99.73, TRUE, 195000, 'seed-inv-depois-v1', NOW() - INTERVAL '2 days'
 WHERE NOT EXISTS (SELECT 1 FROM inventarios WHERE fase = 'depois')
ON CONFLICT (client_key) DO NOTHING;
