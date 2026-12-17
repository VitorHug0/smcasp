-- =============================================================================
--  0011 — suporte a múltiplos empenhos vindos do mesmo PDF agrupado
--
--  Anteriormente o índice idx_compras_nota_hash era único apenas em (nota_hash),
--  o que impedia gravar dois ou mais empenhos extraídos de um mesmo arquivo PDF.
--  Agora a unicidade considera o par (nota_hash, numero_empenho), além do
--  UNIQUE (numero_empenho) já existente na tabela compras.
-- =============================================================================

DROP INDEX IF EXISTS idx_compras_nota_hash;

CREATE UNIQUE INDEX IF NOT EXISTS idx_compras_nota_hash_empenho
  ON compras(nota_hash, numero_empenho)
  WHERE nota_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_compras_nota_hash
  ON compras(nota_hash)
  WHERE nota_hash IS NOT NULL;
