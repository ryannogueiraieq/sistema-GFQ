const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const sqlite3 = require("sqlite3");
const { open } = require("sqlite");

const sourceDataDir = path.join(__dirname, "data");
const sourceDbPath = path.join(sourceDataDir, "gfq.sqlite");
let runtimeDbPathPromise = null;

function isNetlifyRuntime() {
  return (
    process.env.NETLIFY === "true" ||
    process.env.NETLIFY_LOCAL === "true" ||
    Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME)
  );
}

function getWritableTmpDir() {
  return process.env.TMPDIR || process.env.TMP || process.env.TEMP || "/tmp";
}

async function resolveDbPath() {
  if (!isNetlifyRuntime()) {
    if (!fs.existsSync(sourceDataDir)) {
      fs.mkdirSync(sourceDataDir, { recursive: true });
    }
    return sourceDbPath;
  }

  if (!runtimeDbPathPromise) {
    runtimeDbPathPromise = Promise.resolve().then(() => {
      const runtimeDataDir = path.join(getWritableTmpDir(), "gfq-regiao-450");
      const runtimeDbPath = path.join(runtimeDataDir, "gfq.sqlite");

      if (!fs.existsSync(runtimeDataDir)) {
        fs.mkdirSync(runtimeDataDir, { recursive: true });
      }

      if (!fs.existsSync(runtimeDbPath) && fs.existsSync(sourceDbPath)) {
        fs.copyFileSync(sourceDbPath, runtimeDbPath);
      }

      return runtimeDbPath;
    });
  }

  return runtimeDbPathPromise;
}

const rolesSeed = [
  "Coordenador Regional",
  "Vice-coordenador",
  "Secretario Regional",
  "Tesoureiro Regional",
  "Presidente Local",
  "Vice-presidente",
  "Secretario Local",
  "Tesoureiro Local",
  "Cooperador",
  "Jovem"
];

const MODULES = [
  "dashboard",
  "aniversarios",
  "usuarios",
  "igrejas",
  "gestao",
  "financeiro",
  "relatorios",
  "administrativo"
];

const defaultRolePermissions = {
  "Coordenador Regional": ["dashboard", "aniversarios", "usuarios", "igrejas", "gestao", "financeiro", "relatorios", "administrativo"],
  "Vice-coordenador": ["dashboard", "aniversarios", "usuarios", "igrejas", "gestao", "financeiro", "relatorios", "administrativo"],
  "Secretario Regional": ["dashboard", "aniversarios", "usuarios", "igrejas", "gestao", "relatorios"],
  "Tesoureiro Regional": ["dashboard", "financeiro", "relatorios"],
  "Presidente Local": ["dashboard", "aniversarios", "usuarios", "igrejas", "gestao", "financeiro", "relatorios"],
  "Vice-presidente": ["dashboard", "aniversarios", "usuarios", "igrejas", "gestao", "financeiro", "relatorios"],
  "Secretario Local": ["dashboard", "aniversarios", "gestao"],
  "Tesoureiro Local": ["dashboard", "financeiro", "relatorios"],
  "Cooperador": ["dashboard"],
  "Jovem": ["dashboard"]
};

async function getDb() {
  const dbPath = await resolveDbPath();

  const db = await open({
    filename: dbPath,
    driver: sqlite3.Database
  });

  await db.exec(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS churches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT NOT NULL UNIQUE,
      cidade TEXT NOT NULL,
      assigned_user_id INTEGER
    );

    CREATE TABLE IF NOT EXISTS activities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      data TEXT NOT NULL,
      descricao TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tipo TEXT NOT NULL,
      mensagem TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT NOT NULL UNIQUE
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT NOT NULL,
      data_nascimento TEXT NOT NULL,
      role TEXT NOT NULL,
      church_nome TEXT NOT NULL,
      criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS youths (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT NOT NULL,
      data_nascimento TEXT NOT NULL,
      status TEXT NOT NULL,
      cooperador INTEGER NOT NULL DEFAULT 0,
      church_nome TEXT NOT NULL,
      criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      titulo TEXT NOT NULL,
      data_evento TEXT NOT NULL,
      escopo TEXT NOT NULL,
      church_nome TEXT NOT NULL,
      criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS event_attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL,
      church_nome TEXT NOT NULL,
      status_presenca TEXT NOT NULL,
      observacao TEXT,
      criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(event_id, church_nome),
      FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      titulo TEXT NOT NULL,
      descricao TEXT,
      prioridade TEXT NOT NULL,
      prazo TEXT NOT NULL,
      status TEXT NOT NULL,
      target_scope TEXT NOT NULL,
      target_church TEXT,
      criado_por TEXT NOT NULL DEFAULT 'Coordenacao',
      criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS finance_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tipo TEXT NOT NULL,
      categoria TEXT NOT NULL,
      valor REAL NOT NULL,
      escopo TEXT NOT NULL,
      church_nome TEXT,
      referencia TEXT,
      data_lancamento TEXT NOT NULL,
      observacao TEXT,
      criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS regional_fee_settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      valor_mensal REAL NOT NULL,
      atualizado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS regional_fee_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      church_nome TEXT NOT NULL,
      competencia TEXT NOT NULL,
      valor_devido REAL NOT NULL,
      valor_pago REAL NOT NULL,
      status TEXT NOT NULL,
      data_pagamento TEXT,
      UNIQUE(church_nome, competencia)
    );

    CREATE TABLE IF NOT EXISTS auth_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      role TEXT NOT NULL,
      church_nome TEXT NOT NULL,
      criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS auth_sessions (
      token TEXT PRIMARY KEY,
      account_id INTEGER NOT NULL,
      expira_em TEXT NOT NULL,
      criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (account_id) REFERENCES auth_accounts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS error_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      church_nome TEXT NOT NULL,
      mensagem TEXT NOT NULL,
      origem TEXT NOT NULL DEFAULT 'frontend',
      criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS role_permissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role TEXT NOT NULL,
      module TEXT NOT NULL,
      can_access INTEGER NOT NULL DEFAULT 0,
      UNIQUE(role, module)
    );
  `);

  await ensureColumn(db, "events", "horario_evento", "TEXT");
  await ensureColumn(db, "events", "local_nome", "TEXT");
  await ensureColumn(db, "events", "endereco_evento", "TEXT");
  await ensureColumn(db, "events", "maps_link", "TEXT");
  await ensureColumn(db, "events", "formato_evento", "TEXT");
  await ensureColumn(db, "events", "plataforma_online", "TEXT");
  await ensureColumn(db, "events", "link_online", "TEXT");

  await seedIfEmpty(db);
  return db;
}

async function ensureColumn(db, tableName, columnName, definition) {
  const columns = await db.all(`PRAGMA table_info(${tableName})`);
  const hasColumn = columns.some((column) => column.name === columnName);
  if (!hasColumn) {
    await db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
  }
}

async function seedIfEmpty(db) {
  const roleCount = await db.get("SELECT COUNT(*) AS total FROM roles");
  if (roleCount.total === 0) {
    for (const role of rolesSeed) {
      await db.run("INSERT INTO roles (nome) VALUES (?)", role);
    }
  }

  const authCount = await db.get("SELECT COUNT(*) AS total FROM auth_accounts");
  if (authCount.total === 0) {
    const adminPassword = hashPassword("123456");
    await db.run(
      `INSERT INTO auth_accounts (nome, email, password_hash, password_salt, role, church_nome)
       VALUES (?, ?, ?, ?, ?, ?)`,
      "Administrador GFQ",
      "admin@gfq.local",
      adminPassword.hash,
      adminPassword.salt,
      "Coordenador Regional",
      "Sem igreja"
    );
  }

  const permissionCount = await db.get("SELECT COUNT(*) AS total FROM role_permissions");
  if (permissionCount.total === 0) {
    for (const role of rolesSeed) {
      const allowedModules = new Set(defaultRolePermissions[role] || []);
      for (const module of MODULES) {
        await db.run(
          "INSERT INTO role_permissions (role, module, can_access) VALUES (?, ?, ?)",
          role,
          module,
          allowedModules.has(module) ? 1 : 0
        );
      }
    }
  }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
}

module.exports = { getDb };
