-- =============================================================================
--  0010 — Banco de Fornecedores para Pesquisa de Preços
--
--  Migration incremental: não altera nem apaga nenhuma tabela existente.
--  Armazena fornecedores, contatos, e-mails, categorias e palavras-chave de
--  itens, com coluna `texto_busca` normalizada (minúsculas e sem acentos) para
--  pesquisa rápida no Cloudflare D1 / SQLite.
-- =============================================================================

CREATE TABLE IF NOT EXISTS fornecedores (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  razao_social      TEXT NOT NULL,
  nome_fantasia     TEXT,
  cnpj              TEXT,
  cnpj_digitos      TEXT,
  email_principal   TEXT,
  emails_extras     TEXT,
  telefone          TEXT,
  contato_nome      TEXT,
  categorias        TEXT,
  palavras_chave    TEXT,
  cidade_uf         TEXT,
  observacoes       TEXT,
  ativo             INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  texto_busca       TEXT NOT NULL DEFAULT '',
  criado_em         TEXT NOT NULL DEFAULT (datetime('now')),
  atualizado_em     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_fornecedores_cnpj_digitos
  ON fornecedores(cnpj_digitos)
  WHERE cnpj_digitos IS NOT NULL AND cnpj_digitos <> '';

CREATE INDEX IF NOT EXISTS idx_fornecedores_ativo
  ON fornecedores(ativo);

CREATE INDEX IF NOT EXISTS idx_fornecedores_razao
  ON fornecedores(razao_social COLLATE NOCASE);

CREATE INDEX IF NOT EXISTS idx_fornecedores_busca
  ON fornecedores(texto_busca);

CREATE TRIGGER IF NOT EXISTS trg_fornecedores_atualizado
AFTER UPDATE ON fornecedores
FOR EACH ROW
BEGIN
  UPDATE fornecedores SET atualizado_em = datetime('now') WHERE id = OLD.id;
END;
