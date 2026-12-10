-- ============================================================
-- TecSource — estrutura do banco de dados PostgreSQL (Supabase)
--
-- Idempotente: pode ser executado mais de uma vez com segurança
-- no SQL Editor do Supabase ou via `npm run db:setup`, sem apagar
-- nenhum dado existente.
-- ============================================================

CREATE TABLE IF NOT EXISTS usuarios (
  id        SERIAL PRIMARY KEY,
  nome      VARCHAR(100) NOT NULL,
  email     VARCHAR(100) UNIQUE NOT NULL,
  senha     VARCHAR(255) NOT NULL, -- hash bcrypt, nunca texto puro
  role      VARCHAR(20)  NOT NULL DEFAULT 'operador'
              CHECK (role IN ('admin', 'operador', 'user')),
  ativo     BOOLEAN      NOT NULL DEFAULT TRUE,
  criado_em TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tecidos (
  id               SERIAL PRIMARY KEY,
  codigo           VARCHAR(30)   NOT NULL UNIQUE,
  nome             VARCHAR(120)  NOT NULL,
  estoque_minimo_m NUMERIC(10,2) NOT NULL DEFAULT 10.00,
  localizacao      VARCHAR(60)   NULL,
  criado_em        TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tecidos_nome ON tecidos (nome);
CREATE INDEX IF NOT EXISTS idx_tecidos_local ON tecidos (localizacao);

CREATE TABLE IF NOT EXISTS rolos (
  id               SERIAL PRIMARY KEY,
  tecido_id        INTEGER       NOT NULL REFERENCES tecidos(id),
  codigo_qr        VARCHAR(20)   NOT NULL UNIQUE,
  metragem_inicial NUMERIC(10,2) NOT NULL,
  metragem_atual   NUMERIC(10,2) NOT NULL,
  status           VARCHAR(12)   NOT NULL DEFAULT 'ativo'
                     CHECK (status IN ('ativo', 'esgotado')),
  criado_em        TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rolos_tecido_stat ON rolos (tecido_id, status);

-- client_key: chave de idempotência enviada pelo cliente (fila offline).
-- saldo_antes / saldo_depois: trilha auditável completa do saldo do rolo.
-- modo_baixa: identifica baixa parcial, sobra do rolo ou baixa total.
-- duracao_ms: tempo medido entre leitura/abertura do rolo e confirmação da baixa.
-- cancelada_em / cancelada_por / estorno_de_id: estorno auditável sem exclusão.
CREATE TABLE IF NOT EXISTS movimentacoes (
  id            SERIAL PRIMARY KEY,
  rolo_id       INTEGER       NOT NULL REFERENCES rolos(id),
  tipo          VARCHAR(12)   NOT NULL
                  CHECK (tipo IN ('entrada', 'saida', 'ajuste', 'estorno')),
  metros        NUMERIC(10,2) NOT NULL,
  saldo_antes   NUMERIC(10,2) NULL DEFAULT NULL,
  saldo_depois  NUMERIC(10,2) NULL DEFAULT NULL,
  modo_baixa    VARCHAR(12)   NOT NULL DEFAULT 'padrao'
                  CHECK (modo_baixa IN ('padrao', 'parcial', 'sobra', 'total')),
  duracao_ms    INTEGER       NULL DEFAULT NULL,
  usuario       VARCHAR(100)  NULL,
  observacao    VARCHAR(255)  NULL,
  client_key    VARCHAR(64)   NULL UNIQUE,
  cancelada_em  TIMESTAMPTZ   NULL DEFAULT NULL,
  cancelada_por VARCHAR(100)  NULL,
  estorno_de_id INTEGER       NULL,
  criado_em     TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mov_criado ON movimentacoes (criado_em);
CREATE INDEX IF NOT EXISTS idx_mov_tipo_criado ON movimentacoes (tipo, criado_em);
CREATE INDEX IF NOT EXISTS idx_mov_estorno ON movimentacoes (estorno_de_id);

-- Sessões de conferência de inventário (leitura em lote e comparativo antes/depois)
CREATE TABLE IF NOT EXISTS inventarios (
  id                SERIAL PRIMARY KEY,
  fase              VARCHAR(10)   NOT NULL DEFAULT 'depois'
                      CHECK (fase IN ('antes', 'depois')),
  usuario           VARCHAR(100)  NULL,
  observacao        VARCHAR(255)  NULL,
  total_itens       INTEGER       NOT NULL DEFAULT 0,
  itens_divergentes INTEGER       NOT NULL DEFAULT 0,
  esperado_total_m  NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  conferido_total_m NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  divergencia_abs_m NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  acuracia_pct      NUMERIC(5,2)  NOT NULL DEFAULT 100.00,
  ajustes_aplicados BOOLEAN       NOT NULL DEFAULT TRUE,
  duracao_ms        INTEGER       NULL DEFAULT NULL,
  client_key        VARCHAR(64)   NULL UNIQUE,
  criado_em         TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_inv_fase_criado ON inventarios (fase, criado_em);

CREATE TABLE IF NOT EXISTS inventario_itens (
  id            SERIAL PRIMARY KEY,
  inventario_id INTEGER       NOT NULL REFERENCES inventarios(id) ON DELETE CASCADE,
  rolo_id       INTEGER       NOT NULL REFERENCES rolos(id),
  esperado_m    NUMERIC(10,2) NOT NULL,
  conferido_m   NUMERIC(10,2) NOT NULL,
  divergencia_m NUMERIC(10,2) NOT NULL,
  aplicado      BOOLEAN       NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_inv_itens_inv ON inventario_itens (inventario_id);
