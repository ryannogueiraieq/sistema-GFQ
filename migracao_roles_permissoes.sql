-- Criacao da tabela de cargos
CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL UNIQUE
);

-- Criacao da tabela de permissoes por cargo e modulo
CREATE TABLE IF NOT EXISTS role_permissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role TEXT NOT NULL,
  module TEXT NOT NULL,
  can_access INTEGER NOT NULL DEFAULT 0,
  UNIQUE(role, module)
);

-- Insercao dos cargos padrao
INSERT OR IGNORE INTO roles (nome) VALUES
  ('Coordenador Regional'),
  ('Vice-coordenador'),
  ('Secretario Regional'),
  ('Tesoureiro Regional'),
  ('Presidente Local'),
  ('Vice-presidente'),
  ('Secretario Local'),
  ('Tesoureiro Local'),
  ('Cooperador'),
  ('Jovem');
