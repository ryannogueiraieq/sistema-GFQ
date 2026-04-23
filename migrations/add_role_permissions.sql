-- Cria tabela de permissões por cargo para módulos do sistema
CREATE TABLE IF NOT EXISTS role_permissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role TEXT NOT NULL,
  module TEXT NOT NULL,
  can_access INTEGER NOT NULL DEFAULT 0,
  UNIQUE(role, module)
);