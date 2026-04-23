// ...existing code...
// ...existing code...
// ...existing code...
const path = require("path");
const crypto = require("crypto");
const express = require("express");
const { getDb } = require("./db");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname)));

// Permissões de módulos disponíveis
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

// (As rotas de permissões serão movidas para depois do middleware de autenticação)
// --- MOVER AS ROTAS DE PERMISSÕES PARA DEPOIS DO MIDDLEWARE DE AUTENTICAÇÃO ---

// Endpoint: Listar permissões de todos os cargos
app.get("/api/admin/role-permissions", async (req, res) => {
  try {
    if (!req.auth) {
      const auth = await resolveAuth(req);
      if (!auth) return res.status(401).json({ error: "Nao autenticado." });
      req.auth = auth.user;
    }
    const db = await getDb();
    // Busca todos os cargos
    const roles = await db.all("SELECT nome FROM roles ORDER BY id");
    // Busca permissões salvas
    const perms = await db.all("SELECT role, module, can_access FROM role_permissions");
    // Monta estrutura: { role: { module: can_access } }
    const result = {};
    roles.forEach(r => {
      result[r.nome] = {};
      MODULES.forEach(m => {
        result[r.nome][m] = 0;
      });
    });
    perms.forEach(p => {
      if (result[p.role]) result[p.role][p.module] = p.can_access;
    });
    const canSeeAllRoles = canManageAdministrative(req) && await hasModuleAccess(req, "administrativo");
    if (!canSeeAllRoles) {
      const role = req.auth?.role || "";
      return res.json({
        roles: [role],
        modules: MODULES,
        permissions: {
          [role]: result[role] || Object.fromEntries(MODULES.map((module) => [module, 0]))
        }
      });
    }
    res.json({ roles: roles.map(r => r.nome), modules: MODULES, permissions: result });
  } catch (error) {
    res.status(500).json({ error: "Erro ao carregar permissoes." });
  }
});

// Endpoint: Salvar permissões de um cargo
app.post("/api/admin/role-permissions", async (req, res) => {
  try {
    if (!req.auth) {
      const auth = await resolveAuth(req);
      if (!auth) return res.status(401).json({ error: "Nao autenticado." });
      req.auth = auth.user;
    }
    if (!await ensureModuleAllowed(req, res, "administrativo", canManageAdministrative(req))) return;
    const db = await getDb();
    const { role, permissions } = req.body;
    if (!role || typeof permissions !== "object") {
      return res.status(400).json({ error: "Dados invalidos." });
    }



    // Remove permissões antigas
    await db.run("DELETE FROM role_permissions WHERE role = ?", role);
    // Insere novas permissões
    for (const module of MODULES) {
      const can_access = permissions[module] ? 1 : 0;
      await db.run(
        "INSERT INTO role_permissions (role, module, can_access) VALUES (?, ?, ?)",
        role, module, can_access
      );
    }
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: "Erro ao salvar permissoes." });
  }
});

function normalizeRole(role = "") {
  return String(role).trim().toLowerCase();
}

function roleTier(role = "") {
  const value = normalizeRole(role);
  if (value === "coordenador regional") return 4;
  if (value === "vice-coordenador") return 4;
  if (value === "secretario regional" || value === "tesoureiro regional") return 3;
  if (value === "presidente local" || value === "vice-presidente") return 2;
  if (value === "secretario local" || value === "tesoureiro local") return 1;
  return 1;
}

function isFullRegionalRole(role = "") {
  const value = normalizeRole(role);
  return value === "coordenador regional" || value === "vice-coordenador";
}

function isRegionalSecretaryRole(role = "") {
  return normalizeRole(role) === "secretario regional";
}

function isRegionalTreasurerRole(role = "") {
  return normalizeRole(role) === "tesoureiro regional";
}

function isLocalPresidentRole(role = "") {
  const value = normalizeRole(role);
  return value === "presidente local" || value === "vice-presidente";
}

function isLocalSecretaryRole(role = "") {
  return normalizeRole(role) === "secretario local";
}

function isLocalTreasurerRole(role = "") {
  return normalizeRole(role) === "tesoureiro local";
}

function isChurchResponsibleRole(role = "") {
  return (
    isLocalPresidentRole(role) ||
    isLocalSecretaryRole(role) ||
    isLocalTreasurerRole(role)
  );
}

function isLocalEventScope(scope = "") {
  return normalizeRole(scope) === "local";
}

function normalizeEventFormat(format = "") {
  return String(format || "").trim().toLowerCase() === "online" ? "Online" : "Presencial";
}

function isOnlineEventFormat(format = "") {
  return normalizeEventFormat(format) === "Online";
}

function isAdminUser(req) {
  return String(req.auth?.email || "").toLowerCase() === "admin@gfq.local";
}

function canManageAdministrative(req) {
  return isAdminUser(req) || isFullRegionalRole(req.auth?.role);
}

function canManageChurches(req) {
  return canManageAdministrative(req) || isRegionalSecretaryRole(req.auth?.role);
}

function canManageUsers(req) {
  return canManageAdministrative(req) || isRegionalSecretaryRole(req.auth?.role) || isLocalPresidentRole(req.auth?.role);
}

function canManageYouths(req) {
  return canManageAdministrative(req) || isRegionalSecretaryRole(req.auth?.role) || isLocalPresidentRole(req.auth?.role) || isLocalSecretaryRole(req.auth?.role);
}

function canManageAgenda(req) {
  return canManageAdministrative(req) || isRegionalSecretaryRole(req.auth?.role) || isLocalPresidentRole(req.auth?.role) || isLocalSecretaryRole(req.auth?.role);
}

function canManageTasks(req) {
  return canManageAdministrative(req) || isRegionalSecretaryRole(req.auth?.role) || isLocalPresidentRole(req.auth?.role);
}

function canManageFinance(req) {
  return canManageAdministrative(req) || isRegionalTreasurerRole(req.auth?.role) || isLocalPresidentRole(req.auth?.role) || isLocalTreasurerRole(req.auth?.role);
}

function canManageRegionalFinance(req) {
  return canManageAdministrative(req) || isRegionalTreasurerRole(req.auth?.role);
}

async function getRoleModulePermissions(role = "") {
  const db = await getDb();
  const rows = await db.all(
    "SELECT module, can_access FROM role_permissions WHERE role = ?",
    role
  );
  const permissions = {};
  MODULES.forEach((module) => {
    permissions[module] = Boolean(rows.find((row) => row.module === module)?.can_access);
  });
  return permissions;
}

async function hasModuleAccess(req, module) {
  const role = String(req.auth?.role || "").trim();
  if (!role || !module) return false;
  if (!req.modulePermissions) {
    req.modulePermissions = await getRoleModulePermissions(role);
  }
  return Boolean(req.modulePermissions[module]);
}

async function ensureModuleAllowed(req, res, module, allowedByRole, message = "Sem permissao para esta acao.") {
  if (!allowedByRole) {
    res.status(403).json({ error: message });
    return false;
  }
  if (!(await hasModuleAccess(req, module))) {
    res.status(403).json({ error: "Modulo desativado para este cargo." });
    return false;
  }
  return true;
}

function ensureAllowed(req, res, allowed, message = "Sem permissao para esta acao.") {
  if (!allowed) {
    res.status(403).json({ error: message });
    return false;
  }
  return true;
}

function scopedChurchNames(req) {
  const scoped = getScopedChurch(req);
  if ((isScopedTier(req.auth?.tier || 0) || shouldForceScope(req)) && scoped) {
    return [scoped];
  }
  return [];
}

function isLeader(role) {
  return role !== "Jovem" && role !== "Cooperador";
}

function isScopedTier(tier) {
  return tier <= 2;
}

function withChurchScope(rows, church, tier, forceScope = false) {
  if ((isScopedTier(tier) || forceScope) && church) {
    return rows.filter((row) => (
      row.nome === church ||
      row.church === church ||
      row.church_nome === church ||
      row.target_church === church ||
      row.churchNome === church ||
      row.target_scope === "todas"
    ));
  }
  return rows;
}

function getScopedChurch(req) {
  return req.contextChurch || req.auth?.church || "";
}

function shouldForceScope(req) {
  return Boolean(req.contextChurch && (req.auth?.tier || 0) >= 4);
}

function hasChurchScopedView(req) {
  const scopedChurch = getScopedChurch(req);
  return Boolean(scopedChurch && (isScopedTier(req.auth?.tier || 0) || shouldForceScope(req)));
}

function getEffectiveScopedChurch(req) {
  return hasChurchScopedView(req) ? getScopedChurch(req) : "";
}

function filterFinanceByCurrentCashbox(rows, scopedChurch = "") {
  if (scopedChurch) {
    return rows.filter((item) => item.escopo === "Igreja" && item.church_nome === scopedChurch);
  }
  return rows.filter((item) => item.escopo === "Regional");
}

function buildRegionalFeeFinanceMarker(paymentId) {
  return `[taxa-regional:${paymentId}]`;
}

function buildRegionalFeeFinanceReference(payment) {
  return `${payment.church_nome} | ${payment.competencia}`;
}

function buildRegionalFeeFinanceNote(paymentId, cashbox) {
  return `Gerado automaticamente pelo pagamento da taxa regional ${buildRegionalFeeFinanceMarker(paymentId)} [caixa:${cashbox}]`;
}

function getRegionalFeeFinanceDate(payment) {
  if (payment.data_pagamento) return payment.data_pagamento;
  if (/^\d{4}-\d{2}$/.test(String(payment.competencia || ""))) {
    return `${payment.competencia}-01`;
  }
  return new Date().toISOString().slice(0, 10);
}

async function findRegionalFeeFinanceEntries(db, paymentId) {
  return db.all(
    "SELECT * FROM finance_entries WHERE observacao LIKE ? ORDER BY id DESC",
    `%${buildRegionalFeeFinanceMarker(paymentId)}%`
  );
}

async function findRegionalFeeFinanceEntry(db, paymentId, cashbox) {
  const marker = `%${buildRegionalFeeFinanceMarker(paymentId)}%`;
  const entry = await db.get(
    "SELECT * FROM finance_entries WHERE observacao LIKE ? AND observacao LIKE ? ORDER BY id DESC LIMIT 1",
    marker,
    `%[caixa:${cashbox}]%`
  );
  if (entry) return entry;

  if (cashbox === "igreja") {
    return db.get(
      "SELECT * FROM finance_entries WHERE observacao LIKE ? AND escopo = 'Igreja' AND tipo = 'Saida' ORDER BY id DESC LIMIT 1",
      marker
    );
  }

  return null;
}

async function syncRegionalFeePaymentFinanceEntry(db, payment, options = {}) {
  const { preserveExisting = false } = options;
  if (!payment?.id) return null;

  const paidAmount = Number(payment.valor_pago || 0);

  if (paidAmount <= 0) {
    const existingEntries = await findRegionalFeeFinanceEntries(db, payment.id);
    for (const entry of existingEntries) {
      await db.run("DELETE FROM finance_entries WHERE id = ?", entry.id);
    }
    return null;
  }

  const basePayload = {
    categoria: "Taxa Regional",
    valor: paidAmount,
    referencia: buildRegionalFeeFinanceReference(payment),
    data_lancamento: getRegionalFeeFinanceDate(payment)
  };
  const payloads = [
    {
      ...basePayload,
      cashbox: "igreja",
      tipo: "Saida",
      escopo: "Igreja",
      church_nome: payment.church_nome,
      observacao: buildRegionalFeeFinanceNote(payment.id, "igreja")
    },
    {
      ...basePayload,
      cashbox: "regional",
      tipo: "Entrada",
      escopo: "Regional",
      church_nome: payment.church_nome,
      observacao: buildRegionalFeeFinanceNote(payment.id, "regional")
    }
  ];
  const syncedEntries = [];

  for (const payload of payloads) {
    const existingEntry = await findRegionalFeeFinanceEntry(db, payment.id, payload.cashbox);

    if (existingEntry) {
      if (preserveExisting) {
        syncedEntries.push(existingEntry);
        continue;
      }

      await db.run(
        `UPDATE finance_entries
         SET tipo = ?, categoria = ?, valor = ?, escopo = ?, church_nome = ?, referencia = ?, data_lancamento = ?, observacao = ?
         WHERE id = ?`,
        payload.tipo,
        payload.categoria,
        payload.valor,
        payload.escopo,
        payload.church_nome,
        payload.referencia,
        payload.data_lancamento,
        payload.observacao,
        existingEntry.id
      );

      syncedEntries.push(await db.get("SELECT * FROM finance_entries WHERE id = ?", existingEntry.id));
      continue;
    }

    const result = await db.run(
      `INSERT INTO finance_entries (tipo, categoria, valor, escopo, church_nome, referencia, data_lancamento, observacao)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      payload.tipo,
      payload.categoria,
      payload.valor,
      payload.escopo,
      payload.church_nome,
      payload.referencia,
      payload.data_lancamento,
      payload.observacao
    );

    syncedEntries.push(await db.get("SELECT * FROM finance_entries WHERE id = ?", result.lastID));
  }

  return syncedEntries;
}

async function backfillRegionalFeeFinanceEntries(db) {
  const payments = await db.all("SELECT * FROM regional_fee_payments");
  for (const payment of payments) {
    await syncRegionalFeePaymentFinanceEntry(db, payment);
  }
}

async function syncChurchResponsibleForUser(db, nextUser, previousUser = null) {
  if (!db || !nextUser?.id) return;

  const previousChurch = String(previousUser?.church || "").trim();
  const previousRole = String(previousUser?.role || "").trim();
  const nextChurch = String(nextUser.church || "").trim();
  const nextRole = String(nextUser.role || "").trim();

  if (
    previousChurch &&
    isChurchResponsibleRole(previousRole) &&
    (!isChurchResponsibleRole(nextRole) || previousChurch !== nextChurch)
  ) {
    const previousChurchRow = await db.get(
      "SELECT assigned_user_id FROM churches WHERE nome = ?",
      previousChurch
    );
    if (Number(previousChurchRow?.assigned_user_id) === Number(nextUser.id)) {
      await db.run(
        "UPDATE churches SET assigned_user_id = NULL WHERE nome = ?",
        previousChurch
      );
    }
  }

  if (nextChurch && isChurchResponsibleRole(nextRole)) {
    await db.run(
      "UPDATE churches SET assigned_user_id = ? WHERE nome = ?",
      nextUser.id,
      nextChurch
    );
  }
}

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString("hex");
}

function sanitizePlainText(value, maxLength = 1000) {
  return String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\son\w+\s*=\s*(['"]).*?\1/gi, " ")
    .replace(/\sjavascript:/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function verifyPassword(password, salt, hash) {
  const computed = hashPassword(password, salt);
  return crypto.timingSafeEqual(Buffer.from(computed, "hex"), Buffer.from(hash, "hex"));
}

function generateToken() {
  return crypto.randomBytes(40).toString("hex");
}

function extractBearer(req) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) return "";
  return header.slice(7).trim();
}

function parseLocalDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ""));
  if (match) {
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }
  return new Date(value);
}

function calcAge(birthDate, referenceDate = new Date()) {
  const birth = parseLocalDate(birthDate);
  let age = referenceDate.getFullYear() - birth.getFullYear();
  const monthDiff = referenceDate.getMonth() - birth.getMonth();
  const dayDiff = referenceDate.getDate() - birth.getDate();
  if (monthDiff < 0 || (monthDiff === 0 && dayDiff < 0)) age -= 1;
  return age;
}

function nextBirthdayDate(birthDate, referenceDate = new Date()) {
  const birth = parseLocalDate(birthDate);
  const next = new Date(referenceDate.getFullYear(), birth.getMonth(), birth.getDate());
  const startOfToday = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());
  if (next < startOfToday) next.setFullYear(referenceDate.getFullYear() + 1);
  return next;
}

function daysUntil(targetDate, referenceDate = new Date()) {
  const ref = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());
  const target = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate());
  return Math.round((target.getTime() - ref.getTime()) / 86400000);
}

function ensureMinTier(req, res, minTier) {
  if ((req.auth?.tier || 0) < minTier) {
    res.status(403).json({ error: "Sem permissao para esta acao." });
    return false;
  }
  return true;
}

function formatCurrencyBrl(value) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL"
  }).format(Number(value || 0));
}

function formatDateTimeBrl(value = new Date()) {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "America/Sao_Paulo"
  }).format(new Date(value));
}

function clampPercent(value) {
  return Math.max(0, Math.min(100, Number(value || 0)));
}

function getRateStatus(value, stable = 75, attention = 45) {
  const rate = clampPercent(value);
  if (rate >= stable) return "Estavel";
  if (rate >= attention) return "Atencao";
  return "Critico";
}

function getFinanceHealth(balance, income, expense, totalEntries) {
  if (!totalEntries) {
    return {
      score: 55,
      status: "Atencao",
      summary: "Sem movimentacoes registradas no periodo."
    };
  }

  if (balance > 0) {
    return {
      score: 88,
      status: "Estavel",
      summary: "O caixa fechou positivo no escopo analisado."
    };
  }

  if (balance === 0) {
    return {
      score: 62,
      status: "Atencao",
      summary: income > 0 || expense > 0
        ? "Entradas e saidas ficaram equilibradas."
        : "Sem variacao financeira relevante no periodo."
    };
  }

  return {
    score: 24,
    status: "Critico",
    summary: "As saidas superaram as entradas e exigem revisao imediata."
  };
}

function buildReportNarrative(scopeLabel, overallStatus, signals) {
  const intros = {
    Estavel: `O desempenho geral de ${scopeLabel.toLowerCase()} esta consistente e com boa previsibilidade operacional.`,
    Atencao: `O panorama de ${scopeLabel.toLowerCase()} pede acompanhamento mais proximo em alguns indicadores-chave.`,
    Critico: `O relatorio de ${scopeLabel.toLowerCase()} aponta sinais criticos que merecem acao imediata.`
  };

  const priorities = [];

  if (signals.overdueTasks > 0) {
    priorities.push(`${signals.overdueTasks} tarefa(s) estao atrasadas`);
  }
  if (signals.balance < 0) {
    priorities.push("o caixa fechou negativo");
  }
  if (signals.participationRate > 0 && signals.participationRate < 70) {
    priorities.push("a participacao em eventos esta abaixo do ideal");
  }
  if (signals.memberActiveRate > 0 && signals.memberActiveRate < 70) {
    priorities.push("a ativacao de jovens precisa de reforco");
  }
  if (!signals.totalEntries) {
    priorities.push("nao ha movimentacoes financeiras registradas");
  }
  if (!signals.totalParticipations) {
    priorities.push("nao ha presencas registradas");
  }

  return priorities.length
    ? `${intros[overallStatus]} Prioridades do momento: ${priorities.join("; ")}.`
    : intros[overallStatus];
}

function statusAccentColor(status = "") {
  if (status === "Estavel") return [27, 94, 62];
  if (status === "Atencao") return [122, 74, 19];
  return [143, 46, 36];
}

function pdfColorCommand(color, operator) {
  if (!Array.isArray(color) || color.length !== 3) return "";
  return `${color.map((channel) => (Number(channel) / 255).toFixed(3)).join(" ")} ${operator}`;
}

function escapePdfText(value = "") {
  return String(value)
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function wrapPdfText(text, maxChars = 84) {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  if (!words.length) return [""];

  const lines = [];
  let current = words[0];

  for (let index = 1; index < words.length; index += 1) {
    const candidate = `${current} ${words[index]}`;
    if (candidate.length > maxChars) {
      lines.push(current);
      current = words[index];
    } else {
      current = candidate;
    }
  }

  lines.push(current);
  return lines;
}

function slugifyFilePart(value = "") {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function buildPdfBuffer(entries) {
  const commands = [];
  let cursorY = 806;

  entries.forEach((entry) => {
    if (!entry) return;

    if (entry.type === "spacer") {
      cursorY -= Number(entry.height || 12);
      return;
    }

    if (entry.type === "rect") {
      const x = Number(entry.x || 0);
      const y = Number(entry.y || 0);
      const width = Number(entry.width || 0);
      const height = Number(entry.height || 0);

      if (entry.fillColor) {
        commands.push(`${pdfColorCommand(entry.fillColor, "rg")} ${x} ${y} ${width} ${height} re f`);
      }
      if (entry.strokeColor) {
        commands.push(`${pdfColorCommand(entry.strokeColor, "RG")} ${Number(entry.lineWidth || 1)} w ${x} ${y} ${width} ${height} re S`);
      }
      return;
    }

    if (entry.type === "line") {
      commands.push(
        `${pdfColorCommand(entry.color || [210, 220, 236], "RG")} ${Number(entry.lineWidth || 1)} w ${Number(entry.x1 || 0)} ${Number(entry.y1 || 0)} m ${Number(entry.x2 || 0)} ${Number(entry.y2 || 0)} l S`
      );
      return;
    }

    const text = String(entry.text || "");
    const size = Number(entry.size || 12);
    const x = Number(entry.x || 48);
    let y = entry.y == null ? cursorY : Number(entry.y);
    const lineGap = Number(entry.lineGap == null ? 4 : entry.lineGap);

    if (!text.trim()) {
      if (entry.y == null) {
        cursorY = y - Math.max(10, Math.round(size * 0.7));
      }
      return;
    }

    const wrappedLines = wrapPdfText(
      text,
      Number(entry.maxChars || (size >= 18 ? 44 : size >= 14 ? 68 : 86))
    );

    wrappedLines.forEach((line) => {
      const colorPrefix = entry.color ? `${pdfColorCommand(entry.color, "rg")} ` : "";
      commands.push(`BT ${colorPrefix}/F1 ${size} Tf 1 0 0 1 ${x} ${y} Tm (${escapePdfText(line)}) Tj ET`);
      y -= size + lineGap;
    });

    if (entry.y == null) {
      cursorY = y;
    }
  });

  const content = commands.join("\n");
  const objects = [
    null,
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(content, "utf8")} >>\nstream\n${content}\nendstream`
  ];

  let pdf = "%PDF-1.4\n";
  const offsets = [0];

  for (let index = 1; index < objects.length; index += 1) {
    offsets[index] = Buffer.byteLength(pdf, "utf8");
    pdf += `${index} 0 obj\n${objects[index]}\nendobj\n`;
  }

  const xrefStart = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objects.length}\n`;
  pdf += "0000000000 65535 f \n";

  for (let index = 1; index < objects.length; index += 1) {
    pdf += `${String(offsets[index]).padStart(10, "0")} 00000 n \n`;
  }

  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;
  return Buffer.from(pdf, "utf8");
}

async function buildReportsSummary(req) {
  const db = await getDb();
  let presences = await db.all(
    `SELECT a.church_nome, a.status_presenca
     FROM event_attendance a
     INNER JOIN events e ON e.id = a.event_id
     WHERE lower(trim(e.escopo)) != 'local'`
  );
  let tasks = await db.all("SELECT target_scope, target_church, status, prazo FROM tasks");
  let finance = await db.all("SELECT escopo, church_nome, tipo, valor FROM finance_entries");
  let youths = await db.all("SELECT church_nome, status FROM youths");

  const scopedChurch = getEffectiveScopedChurch(req);
  const useChurchScope = Boolean(scopedChurch);

  if (useChurchScope) {
    presences = presences.filter((item) => item.church_nome === scopedChurch);
    tasks = tasks.filter((item) => item.target_scope === "todas" || item.target_church === scopedChurch);
    youths = youths.filter((item) => item.church_nome === scopedChurch);
  }
  finance = filterFinanceByCurrentCashbox(finance, scopedChurch);

  const totalTasks = tasks.length;
  const doneTasks = tasks.filter((item) => item.status === "Concluida").length;
  const tasksInProgress = tasks.filter((item) => item.status === "Em andamento").length;
  const tasksPending = tasks.filter((item) => item.status === "Pendente").length;
  const todayIso = new Date().toISOString().slice(0, 10);
  const overdueTasks = tasks.filter((item) => item.status !== "Concluida" && item.prazo && item.prazo < todayIso).length;
  const executionRate = totalTasks ? Number(((doneTasks / totalTasks) * 100).toFixed(1)) : 0;
  const taskScore = clampPercent(executionRate - Math.min(overdueTasks * 8, 24));

  const totalParticipations = presences.length;
  const participationsDone = presences.filter((item) => item.status_presenca === "Participou").length;
  const representativeCount = presences.filter((item) => item.status_presenca === "Enviou representante").length;
  const justifiedCount = presences.filter((item) => item.status_presenca === "Justificou ausencia").length;
  const participationRate = totalParticipations ? Number(((participationsDone / totalParticipations) * 100).toFixed(1)) : 0;

  const totalEntries = finance.length;
  const incomeEntries = finance.filter((item) => item.tipo === "Entrada");
  const expenseEntries = finance.filter((item) => item.tipo === "Saida");
  const income = incomeEntries
    .reduce((sum, item) => sum + Number(item.valor), 0);
  const expense = expenseEntries
    .reduce((sum, item) => sum + Number(item.valor), 0);
  const balance = Number((income - expense).toFixed(2));

  const activeYouths = youths.filter((item) => item.status === "Ativo").length;
  const inactiveYouths = youths.filter((item) => item.status !== "Ativo").length;
  const memberActiveRate = youths.length ? Number(((activeYouths / youths.length) * 100).toFixed(1)) : 0;
  const scopeLabel = useChurchScope ? `Igreja: ${scopedChurch}` : "Todas as igrejas";
  const financeMeta = getFinanceHealth(balance, income, expense, totalEntries);

  const eventsStatus = totalParticipations ? getRateStatus(participationRate, 72, 45) : "Atencao";
  const tasksStatus = totalTasks ? getRateStatus(taskScore, 75, 50) : "Atencao";
  const membersStatus = youths.length ? getRateStatus(memberActiveRate, 75, 50) : "Atencao";
  const overallScore = Math.round((clampPercent(participationRate) + taskScore + clampPercent(memberActiveRate) + financeMeta.score) / 4);
  const overallStatus = getRateStatus(overallScore, 75, 50);

  const overview = {
    score: overallScore,
    status: overallStatus,
    summary: buildReportNarrative(scopeLabel, overallStatus, {
      overdueTasks,
      balance,
      participationRate,
      executionRate: taskScore,
      memberActiveRate,
      totalEntries,
      totalParticipations
    })
  };

  const diagnostics = [
    {
      title: "Eventos",
      status: eventsStatus,
      score: clampPercent(participationRate),
      metric: `${participationRate}%`,
      primary: `${participationsDone} participacoes diretas registradas`,
      secondary: totalParticipations
        ? `${representativeCount} presencas com representante e ${justifiedCount} justificadas.`
        : "Sem presencas registradas no escopo atual."
    },
    {
      title: "Tarefas",
      status: tasksStatus,
      score: taskScore,
      metric: `${executionRate}%`,
      primary: `${doneTasks} concluidas, ${tasksInProgress} em andamento`,
      secondary: totalTasks
        ? `${tasksPending} pendentes e ${overdueTasks} atrasadas.`
        : "Nenhuma tarefa cadastrada no escopo atual."
    },
    {
      title: "Financeiro",
      status: financeMeta.status,
      score: financeMeta.score,
      metric: formatCurrencyBrl(balance),
      primary: `${totalEntries} movimentacao(oes) registradas`,
      secondary: `${incomeEntries.length} entradas e ${expenseEntries.length} saidas. ${financeMeta.summary}`
    },
    {
      title: "Juventude",
      status: membersStatus,
      score: clampPercent(memberActiveRate),
      metric: `${memberActiveRate}%`,
      primary: `${activeYouths} jovens ativos`,
      secondary: youths.length
        ? `${inactiveYouths} em acompanhamento em uma base de ${youths.length}.`
        : "Sem jovens cadastrados no escopo atual."
    }
  ];

  const quickFacts = [
    {
      label: "Representantes enviados",
      value: String(representativeCount),
      detail: "Presencas registradas por representacao"
    },
    {
      label: "Justificativas",
      value: String(justifiedCount),
      detail: "Ausencias com justificativa registrada"
    },
    {
      label: "Tarefas em atraso",
      value: String(overdueTasks),
      detail: overdueTasks ? "Demandas vencidas aguardando fechamento" : "Nenhuma pendencia vencida"
    },
    {
      label: "Movimentacoes",
      value: String(totalEntries),
      detail: `${incomeEntries.length} entradas e ${expenseEntries.length} saidas`
    }
  ];

  const recommendations = [];
  if (!totalParticipations) {
    recommendations.push("Registrar presencas de eventos com mais frequencia para destravar a analise de participacao.");
  } else if (participationRate < 70) {
    recommendations.push("Reforcar convocacao e confirmacao de presenca para elevar a participacao em eventos.");
  }
  if (overdueTasks > 0) {
    recommendations.push(`Priorizar o fechamento das ${overdueTasks} tarefa(s) atrasadas antes de abrir novas frentes.`);
  }
  if (!totalEntries) {
    recommendations.push("Regularizar os lancamentos financeiros para ter um retrato real do caixa.");
  } else if (balance < 0) {
    recommendations.push("Revisar imediatamente o fluxo de caixa e reduzir saidas ate recuperar saldo positivo.");
  }
  if (!youths.length) {
    recommendations.push("Cadastrar a base de jovens para acompanhar crescimento, ativacao e relatorios.");
  } else if (memberActiveRate < 70) {
    recommendations.push("Montar um plano de acompanhamento para reativar jovens afastados e fortalecer frequencia.");
  }
  if (!recommendations.length) {
    recommendations.push("Manter a rotina atual e revisar semanalmente os indicadores para preservar a estabilidade.");
  }

  return {
    generatedAt: new Date().toISOString(),
    scopeLabel,
    overview,
    events: {
      totalParticipations,
      participationRate,
      participated: participationsDone,
      representativeCount,
      justifiedCount,
      status: eventsStatus
    },
    tasks: {
      total: totalTasks,
      done: doneTasks,
      pending: tasksPending,
      inProgress: tasksInProgress,
      overdue: overdueTasks,
      executionRate,
      status: tasksStatus
    },
    finance: {
      income,
      expense,
      balance,
      totalEntries,
      status: financeMeta.status
    },
    members: {
      totalYouths: youths.length,
      activeYouths,
      inactiveYouths,
      activeRate: memberActiveRate,
      status: membersStatus
    },
    diagnostics,
    quickFacts,
    recommendations,
    highlights: [
      totalParticipations
        ? `Eventos: ${participationsDone} participacoes diretas em ${totalParticipations} registros de presenca.`
        : "Eventos: ainda nao ha presencas registradas para o escopo selecionado.",
      totalTasks
        ? `Tarefas: ${doneTasks} concluidas, ${tasksPending} pendentes e ${overdueTasks} em atraso.`
        : "Tarefas: nenhuma demanda operacional cadastrada no escopo atual.",
      totalEntries
        ? `Financeiro: entradas de ${formatCurrencyBrl(income)} e saidas de ${formatCurrencyBrl(expense)}, fechando em ${formatCurrencyBrl(balance)}.`
        : "Financeiro: nao ha movimentacoes registradas no periodo analisado.",
      youths.length
        ? `Juventude: ${activeYouths} jovens ativos em uma base total de ${youths.length}.`
        : "Juventude: ainda nao ha base cadastrada para acompanhamento."
    ]
  };
}

function buildReportsPdf(summary, req) {
  const diagnostics = summary.diagnostics || [];
  const quickFacts = (summary.quickFacts || []).slice(0, 4);
  const recommendations = (summary.recommendations || []).slice(0, 3);
  const highlights = (summary.highlights || []).slice(0, 3);
  const overview = summary.overview || { status: "Atencao", score: 0, summary: "Sem resumo executivo." };

  const cardPositions = [
    { x: 40, y: 548 },
    { x: 302, y: 548 },
    { x: 40, y: 456 },
    { x: 302, y: 456 }
  ];

  const factPositions = [
    { x: 52, y: 378 },
    { x: 304, y: 378 },
    { x: 52, y: 334 },
    { x: 304, y: 334 }
  ];

  const entries = [
    { type: "rect", x: 30, y: 760, width: 535, height: 54, fillColor: [21, 58, 124] },
    { text: "Relatorio Executivo", x: 44, y: 792, size: 18, color: [255, 255, 255], maxChars: 40, lineGap: 2 },
    { text: `${summary.scopeLabel} | ${formatDateTimeBrl(summary.generatedAt)}`, x: 44, y: 774, size: 10, color: [222, 235, 255], maxChars: 84, lineGap: 2 },
    { text: `Emitido por: ${req.auth?.name || "Nao identificado"} (${req.auth?.role || "Sem cargo"})`, x: 44, y: 738, size: 10, color: [97, 109, 128], maxChars: 84 },
    { type: "rect", x: 40, y: 650, width: 515, height: 72, fillColor: [246, 250, 255], strokeColor: [212, 224, 247] },
    { text: `Panorama geral: ${overview.status} | Score ${overview.score}%`, x: 54, y: 702, size: 16, color: [23, 63, 134], maxChars: 58 },
    { text: overview.summary, x: 54, y: 678, size: 11, color: [77, 90, 111], maxChars: 90 },
    { text: "Diagnostico por frente", x: 40, y: 626, size: 13, color: [23, 63, 134], maxChars: 40 }
  ];

  diagnostics.slice(0, 4).forEach((item, index) => {
    const position = cardPositions[index];
    const accent = statusAccentColor(item.status);
    entries.push(
      { type: "rect", x: position.x, y: position.y, width: 253, height: 76, fillColor: [250, 252, 255], strokeColor: [221, 230, 245] },
      { text: item.title, x: position.x + 12, y: position.y + 57, size: 12, color: [42, 62, 95], maxChars: 24, lineGap: 2 },
      { text: item.metric, x: position.x + 12, y: position.y + 34, size: 18, color: accent, maxChars: 18, lineGap: 2 },
      { text: `${item.status} | ${item.primary}`, x: position.x + 12, y: position.y + 17, size: 9, color: [86, 98, 118], maxChars: 42, lineGap: 2 }
    );
  });

  entries.push(
    { type: "line", x1: 40, y1: 430, x2: 555, y2: 430, color: [219, 227, 241] },
    { text: "Fatos rapidos", x: 40, y: 412, size: 13, color: [23, 63, 134], maxChars: 24 }
  );

  quickFacts.forEach((item, index) => {
    const position = factPositions[index];
    entries.push(
      { text: `${item.label}: ${item.value}`, x: position.x, y: position.y, size: 11, color: [41, 60, 92], maxChars: 34, lineGap: 2 },
      { text: item.detail, x: position.x, y: position.y - 14, size: 9, color: [101, 112, 130], maxChars: 38, lineGap: 2 }
    );
  });

  entries.push(
    { type: "line", x1: 40, y1: 300, x2: 555, y2: 300, color: [219, 227, 241] },
    { text: "Acoes recomendadas", x: 40, y: 282, size: 13, color: [23, 63, 134], maxChars: 36 }
  );

  recommendations.forEach((item, index) => {
    entries.push({
      text: `- ${item}`,
      x: 52,
      y: 260 - (index * 22),
      size: 10,
      color: [74, 88, 112],
      maxChars: 82,
      lineGap: 2
    });
  });

  entries.push(
    { type: "line", x1: 40, y1: 176, x2: 555, y2: 176, color: [219, 227, 241] },
    { text: "Destaques do resumo", x: 40, y: 158, size: 13, color: [23, 63, 134], maxChars: 36 }
  );

  highlights.forEach((item, index) => {
    entries.push({
      text: `- ${item}`,
      x: 52,
      y: 136 - (index * 20),
      size: 10,
      color: [74, 88, 112],
      maxChars: 82,
      lineGap: 2
    });
  });

  return buildPdfBuffer(entries);
}

async function resolveAuth(req) {
  const token = extractBearer(req);
  if (!token) return null;

  const db = await getDb();
  const session = await db.get(
    `SELECT s.token, s.expira_em, a.id, a.nome, a.email, a.role, a.church_nome
     FROM auth_sessions s
     INNER JOIN auth_accounts a ON a.id = s.account_id
     WHERE s.token = ?`,
    token
  );

  if (!session) return null;
  if (new Date(session.expira_em).getTime() <= Date.now()) {
    await db.run("DELETE FROM auth_sessions WHERE token = ?", token);
    return null;
  }

  // Se for admin@gfq.local, sempre tier 4
  const isAdminUser = String(session.email).toLowerCase() === "admin@gfq.local";
  return {
    token,
    user: {
      id: session.id,
      name: session.nome,
      email: session.email,
      role: session.role,
      church: session.church_nome,
      tier: isAdminUser ? 4 : roleTier(session.role)
    }
  };
}

app.post("/api/auth/login", async (req, res) => {
  try {
    const db = await getDb();
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: "Informe email e senha." });
    }

    const account = await db.get(
      `SELECT id, nome, email, password_hash, password_salt, role, church_nome
       FROM auth_accounts WHERE email = ?`,
      email.trim().toLowerCase()
    );

    if (!account || !verifyPassword(password, account.password_salt, account.password_hash)) {
      return res.status(401).json({ error: "Credenciais invalidas." });
    }

    const token = generateToken();
    const expires = new Date(Date.now() + 1000 * 60 * 60 * 24 * 7).toISOString();
    await db.run("INSERT INTO auth_sessions (token, account_id, expira_em) VALUES (?, ?, ?)", token, account.id, expires);

    console.log(`[LOGIN] Usuário ${account.email} entrou em ${new Date().toLocaleString()}`);
    return res.json({
      token,
      user: {
        id: account.id,
        name: account.nome,
        email: account.email,
        role: account.role,
        church: account.church_nome,
        tier: roleTier(account.role)
      }
    });
  } catch (error) {
    return res.status(500).json({ error: "Erro ao realizar login." });
  }
});

app.post("/api/auth/logout", async (req, res) => {
  try {
    const token = extractBearer(req);
    if (!token) return res.status(204).send();
    const db = await getDb();
    // Buscar email do usuário antes de deletar sessão
    const session = await db.get("SELECT a.email FROM auth_sessions s INNER JOIN auth_accounts a ON a.id = s.account_id WHERE s.token = ?", token);
    await db.run("DELETE FROM auth_sessions WHERE token = ?", token);
    if (session && session.email) {
      console.log(`[LOGOUT] Usuário ${session.email} saiu em ${new Date().toLocaleString()}`);
    }
    return res.status(204).send();
  } catch (error) {
    return res.status(500).json({ error: "Erro ao sair da sessao." });
  }
});

app.get("/api/metadata", async (_, res) => {
  try {
    const db = await getDb();
    const roles = await db.all("SELECT nome FROM roles ORDER BY id");
    const churches = await db.all("SELECT nome FROM churches ORDER BY nome");
    res.json({
      roles: roles.map((r) => r.nome),
      churches: churches.map((c) => c.nome)
    });
  } catch (error) {
    res.status(500).json({ error: "Erro ao carregar metadados." });
  }
});

app.use("/api", async (req, res, next) => {
  if (req.path === "/auth/login" || req.path === "/metadata") {
    return next();
  }

  const auth = await resolveAuth(req);
  if (!auth) {
    return res.status(401).json({ error: "Nao autenticado." });
  }

  req.auth = auth.user;

  const contextHeader = String(req.headers["x-church-context"] || "").trim();
  if (contextHeader && req.auth.tier >= 4) {
    const db = await getDb();
    const churchExists = await db.get("SELECT id FROM churches WHERE nome = ?", contextHeader);
    if (churchExists) {
      req.contextChurch = contextHeader;
    }
  }

  return next();
});

app.get("/api/auth/me", async (req, res) => {
  res.json({ user: req.auth });
});

app.get("/api/admin/accounts", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "administrativo", canManageAdministrative(req))) return;
    const db = await getDb();
    const rows = await db.all("SELECT id, nome, email, role, church_nome FROM auth_accounts ORDER BY nome");
    res.json(rows.map((item) => ({
      id: item.id,
      name: item.nome,
      email: item.email,
      role: item.role,
      church: item.church_nome
    })));
  } catch (error) {
    res.status(500).json({ error: "Erro ao carregar contas." });
  }
});

app.post("/api/admin/accounts", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "administrativo", canManageAdministrative(req))) return;

    const db = await getDb();
    const { name, email, password, role, church } = req.body;

    if (!name || !email || !password || !role || !church) {
      return res.status(400).json({ error: "Campos obrigatorios ausentes." });
    }

    if (password.length < 6) {
      return res.status(400).json({ error: "A senha deve ter ao menos 6 caracteres." });
    }

    const roleExists = await db.get("SELECT id FROM roles WHERE nome = ?", role);
    if (!roleExists) return res.status(400).json({ error: "Cargo invalido." });

    const churchExists = await db.get("SELECT id FROM churches WHERE nome = ?", church);
    if (!churchExists) return res.status(400).json({ error: "Igreja invalida." });

    const emailNormalized = email.trim().toLowerCase();
    const existing = await db.get("SELECT id FROM auth_accounts WHERE email = ?", emailNormalized);
    if (existing) return res.status(409).json({ error: "Email ja cadastrado." });

    const salt = crypto.randomBytes(16).toString("hex");
    const passwordHash = hashPassword(password, salt);

    const result = await db.run(
      `INSERT INTO auth_accounts (nome, email, password_hash, password_salt, role, church_nome)
       VALUES (?, ?, ?, ?, ?, ?)`,
      name.trim(),
      emailNormalized,
      passwordHash,
      salt,
      role,
      church
    );

    const created = await db.get("SELECT id, nome, email, role, church_nome FROM auth_accounts WHERE id = ?", result.lastID);
    return res.status(201).json({
      id: created.id,
      name: created.nome,
      email: created.email,
      role: created.role,
      church: created.church_nome
    });
  } catch (error) {
    return res.status(500).json({ error: "Erro ao criar conta." });
  }
});

app.delete("/api/admin/accounts/:id", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "administrativo", canManageAdministrative(req))) return;

    const db = await getDb();
    const accountId = Number(req.params.id);
    if (!accountId) return res.status(400).json({ error: "ID invalido." });

    if (Number(req.auth?.id) === accountId) {
      return res.status(400).json({ error: "Nao e permitido excluir a propria conta logada." });
    }

    const existing = await db.get("SELECT id FROM auth_accounts WHERE id = ?", accountId);
    if (!existing) return res.status(404).json({ error: "Conta nao encontrada." });

    await db.run("DELETE FROM auth_sessions WHERE account_id = ?", accountId);
    await db.run("DELETE FROM auth_accounts WHERE id = ?", accountId);
    return res.status(204).send();
  } catch (error) {
    return res.status(500).json({ error: "Erro ao excluir conta." });
  }
});

app.post("/api/admin/error-logs", async (req, res) => {
  try {
    const db = await getDb();
    const church = sanitizePlainText(req.body?.church || req.auth?.church || "Sem igreja", 120);
    const message = sanitizePlainText(req.body?.message || "Erro nao informado", 1000);
    const source = sanitizePlainText(req.body?.source || "frontend", 80);

    if (!message) {
      return res.status(400).json({ error: "Mensagem de erro obrigatoria." });
    }

    await db.run(
      `INSERT INTO error_logs (church_nome, mensagem, origem)
       VALUES (?, ?, ?)`,
      church || "Sem igreja",
      message,
      source
    );

    return res.status(201).json({ success: true });
  } catch (error) {
    return res.status(500).json({ error: "Erro ao registrar log." });
  }
});

app.get("/api/admin/error-logs", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "administrativo", canManageAdministrative(req))) return;

    const db = await getDb();
    const rows = await db.all(
      `SELECT id, church_nome, mensagem, origem, criado_em
       FROM error_logs
       ORDER BY id DESC
       LIMIT 500`
    );

    return res.json(rows.map((item) => ({
      id: item.id,
      church: item.church_nome,
      message: item.mensagem,
      source: item.origem,
      createdAt: item.criado_em
    })));
  } catch (error) {
    return res.status(500).json({ error: "Erro ao carregar logs." });
  }
});

app.delete("/api/admin/error-logs", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "administrativo", canManageAdministrative(req))) return;

    const db = await getDb();
    await db.run("DELETE FROM error_logs");
    return res.json({ success: true });
  } catch (error) {
    return res.status(500).json({ error: "Erro ao limpar logs." });
  }
});

app.get("/api/dashboard", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "dashboard", true)) return;
    const db = await getDb();
    let churches = await db.all("SELECT c.id, c.nome, c.cidade, c.assigned_user_id, u.nome as user_name FROM churches c LEFT JOIN users u ON c.assigned_user_id = u.id ORDER BY c.nome");
    churches = withChurchScope(churches, getScopedChurch(req), req.auth.tier, shouldForceScope(req));

    const leaderRows = await db.all(
      `SELECT church_nome, COUNT(*) AS total
       FROM users
       WHERE lower(trim(role)) NOT LIKE 'jovem%'
         AND lower(trim(role)) NOT LIKE 'cooperador%'
       GROUP BY church_nome`
    );
    const youthRows = await db.all(
      `SELECT church_nome,
              SUM(CASE WHEN lower(trim(status)) = 'ativo' THEN 1 ELSE 0 END) AS ativos
       FROM youths
       GROUP BY church_nome`
    );

    const leadersByChurch = new Map(leaderRows.map((row) => [row.church_nome, Number(row.total || 0)]));
    const membersByChurch = new Map(youthRows.map((row) => [row.church_nome, Number(row.ativos || 0)]));

    const activities = await db.all("SELECT data, descricao FROM activities ORDER BY data DESC LIMIT 10");
    const alerts = await db.all("SELECT tipo, mensagem FROM alerts ORDER BY id DESC");
    const scopedChurches = new Set(churches.map((item) => item.nome));
    let users = await db.all("SELECT church_nome FROM users");
    let youths = await db.all("SELECT church_nome FROM youths");
    if (scopedChurches.size) {
      users = users.filter((item) => scopedChurches.has(item.church_nome));
      youths = youths.filter((item) => scopedChurches.has(item.church_nome));
    }

    res.json({
      regiao: "Regiao 450",
      total_churches: churches.length,
      total_users: users.length,
      total_youths: youths.length,
      igrejas: churches.map((c) => ({
        id: c.id,
        nome: c.nome,
        cidade: c.cidade,
        responsavel: c.user_name || "Sem atribuicao",
        membrosAtivos: membersByChurch.get(c.nome) || 0,
        lideresLocais: leadersByChurch.get(c.nome) || 0,
        status: (leadersByChurch.get(c.nome) || 0) === 0
          ? "Critico"
          : ((membersByChurch.get(c.nome) || 0) === 0 ? "Atencao" : "Estavel")
      })),
      atividades: activities,
      alertas: alerts
    });
  } catch (error) {
    console.error("Dashboard error:", error);
    res.status(500).json({ error: "Erro ao carregar dashboard." });
  }
});

app.get("/api/churches", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "igrejas", true)) return;
    const db = await getDb();
    let rows = await db.all(`
      SELECT c.id, c.nome, c.cidade, c.assigned_user_id, u.nome as user_name
      FROM churches c
      LEFT JOIN users u ON c.assigned_user_id = u.id
      ORDER BY c.nome
    `);

    if (req.contextChurch && req.auth?.tier >= 4) {
      rows = rows.filter((c) => c.nome === req.contextChurch);
    } else if (req.auth?.tier < 4 && req.auth?.church) {
      rows = rows.filter((c) => c.nome === req.auth.church);
    }

    res.json(rows.map((c) => ({
      id: c.id,
      name: c.nome,
      city: c.cidade,
      assigned_user_id: c.assigned_user_id,
      user_name: c.user_name || "Sem atribuição"
    })));
  } catch (error) {
    res.status(500).json({ error: "Erro ao carregar igrejas." });
  }
});

app.post("/api/churches", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "igrejas", canManageChurches(req))) return;

    const db = await getDb();
    const { name, city, assigned_user_id } = req.body;

    if (!name || !city) {
      return res.status(400).json({ error: "Campos obrigatorios ausentes." });
    }

    const existing = await db.get("SELECT id FROM churches WHERE nome = ?", name.trim());
    if (existing) return res.status(409).json({ error: "Igreja ja cadastrada." });

    const result = await db.run(
      "INSERT INTO churches (nome, cidade, assigned_user_id) VALUES (?, ?, ?)",
      name.trim(), city.trim(), assigned_user_id ? Number(assigned_user_id) : null
    );

    console.log("Church insert result:", result);

    if (!result?.lastID) throw new Error("Falha ao inserir igreja no banco de dados");

    const created = await db.get(`
      SELECT c.id, c.nome, c.cidade, c.assigned_user_id, u.nome as user_name
      FROM churches c
      LEFT JOIN users u ON c.assigned_user_id = u.id
      WHERE c.id = ?
    `, result.lastID);
    
    return res.status(201).json({
      id: created.id,
      name: created.nome,
      city: created.cidade,
      assigned_user_id: created.assigned_user_id,
      user_name: created.user_name
    });
  } catch (error) {
    console.error("Error creating church:", error);
    return res.status(500).json({ error: "Erro ao salvar igreja." });
  }
});

app.put("/api/churches/:id", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "igrejas", canManageChurches(req))) return;

    const db = await getDb();
    const churchId = Number(req.params.id);
    const { name, city, assigned_user_id } = req.body;

    if (!churchId || !name || !city) {
      return res.status(400).json({ error: "Campos obrigatorios ausentes." });
    }

    const existing = await db.get("SELECT id FROM churches WHERE id = ?", churchId);
    if (!existing) return res.status(404).json({ error: "Igreja nao encontrada." });

    await db.run(
      "UPDATE churches SET nome = ?, cidade = ?, assigned_user_id = ? WHERE id = ?",
      name.trim(), city.trim(), assigned_user_id ? Number(assigned_user_id) : null, churchId
    );

    const updated = await db.get(`
      SELECT c.id, c.nome, c.cidade, c.assigned_user_id, u.nome as user_name
      FROM churches c
      LEFT JOIN users u ON c.assigned_user_id = u.id
      WHERE c.id = ?
    `, churchId);
    
    return res.json({
      id: updated.id,
      name: updated.nome,
      city: updated.cidade,
      assigned_user_id: updated.assigned_user_id,
      user_name: updated.user_name
    });
  } catch (error) {
    return res.status(500).json({ error: "Erro ao editar igreja." });
  }
});

app.post("/api/churches/:id/assign-user", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "igrejas", canManageChurches(req))) return;

    const db = await getDb();
    const churchId = Number(req.params.id);
    const userId = Number(req.body.user_id);

    if (!churchId || !userId) {
      return res.status(400).json({ error: "Igreja e usuario sao obrigatorios." });
    }

    const church = await db.get("SELECT id FROM churches WHERE id = ?", churchId);
    if (!church) return res.status(404).json({ error: "Igreja nao encontrada." });

    const user = await db.get("SELECT id, role FROM users WHERE id = ?", userId);
    if (!user) return res.status(404).json({ error: "Usuario nao encontrado." });

    const roleValue = String(user.role || "").trim().toLowerCase();
    if (roleValue.startsWith("jovem") || roleValue.startsWith("cooperador")) {
      return res.status(400).json({ error: "Jovens e cooperadores nao podem ser responsavel da igreja." });
    }

    await db.run("UPDATE churches SET assigned_user_id = ? WHERE id = ?", userId, churchId);
    return res.json({ success: true });
  } catch (error) {
    return res.status(500).json({ error: "Erro ao atribuir usuario a igreja." });
  }
});

app.delete("/api/churches/:id", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "igrejas", canManageChurches(req))) return;

    const db = await getDb();
    const churchId = Number(req.params.id);
    if (!churchId) return res.status(400).json({ error: "ID invalido." });

    const existing = await db.get("SELECT id FROM churches WHERE id = ?", churchId);
    if (!existing) return res.status(404).json({ error: "Igreja nao encontrada." });

    await db.run("DELETE FROM churches WHERE id = ?", churchId);
    return res.status(204).send();
  } catch (error) {
    return res.status(500).json({ error: "Erro ao excluir igreja." });
  }
});

app.get("/api/users-for-select", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "igrejas", canManageChurches(req))) return;

    const db = await getDb();
    const rows = await db.all(
      `SELECT id, nome
       FROM users
       WHERE lower(trim(role)) NOT LIKE 'jovem%'
        AND lower(trim(role)) NOT LIKE 'cooperador%'
       ORDER BY nome`
    );
    res.json(rows.map((u) => ({
      id: u.id,
      name: u.nome
    })));
  } catch (error) {
    res.status(500).json({ error: "Erro ao carregar usuarios." });
  }
});

app.get("/api/users", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "usuarios", true)) return;
    const db = await getDb();
    const group = req.query.group || "todos";
    let rows = await db.all("SELECT id, nome, data_nascimento, role, church_nome FROM users ORDER BY nome");

    if (group === "lideres") rows = rows.filter((user) => isLeader(user.role));
    if (group === "membros") rows = rows.filter((user) => user.role === "Jovem" || user.role === "Cooperador");

    rows = withChurchScope(rows, getScopedChurch(req), req.auth.tier, shouldForceScope(req));

    res.json(rows.map((u) => ({
      id: u.id,
      name: u.nome,
      birthDate: u.data_nascimento,
      role: u.role,
      church: u.church_nome,
      age: calcAge(u.data_nascimento)
    })));
  } catch (error) {
    res.status(500).json({ error: "Erro ao carregar usuarios." });
  }
});

app.post("/api/users", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "usuarios", canManageUsers(req))) return;

    const db = await getDb();
    let { name, birthDate, role, church } = req.body;
    
    if (!name || !role) {
      return res.status(400).json({ error: "Nome e role sao obrigatorios." });
    }
    
    // Se não tem data de nascimento, usa padrão
    if (!birthDate) {
      birthDate = "2000-01-01";
    }
    
    // Se não tem church, pega uma padrão
    if (!church) {
      const anyChurch = await db.get("SELECT nome FROM churches LIMIT 1");
      church = anyChurch?.nome || "Igreja Padrão";
    }

    const normalizedRole = String(role || "").trim().toLowerCase();
    if (normalizedRole.startsWith("jovem") || normalizedRole.startsWith("cooperador")) {
      return res.status(400).json({ error: "Jovem/Cooperador deve ser cadastrado na aba Gestao de Jovens." });
    }

    const roleExists = await db.get("SELECT id FROM roles WHERE nome = ?", role);
    if (!roleExists) return res.status(400).json({ error: "Cargo invalido." });

    if (isLocalPresidentRole(req.auth.role) && church !== req.auth.church) {
      return res.status(403).json({ error: "Lider local so pode cadastrar usuarios da propria igreja." });
    }

    const churchExists = await db.get("SELECT id FROM churches WHERE nome = ?", church);
    if (!churchExists) return res.status(400).json({ error: "Igreja invalida." });

    const result = await db.run(
      "INSERT INTO users (nome, data_nascimento, role, church_nome) VALUES (?, ?, ?, ?)",
      name.trim(), birthDate, role, church
    );

    const created = await db.get("SELECT id, nome, data_nascimento, role, church_nome FROM users WHERE id = ?", result.lastID);
    await syncChurchResponsibleForUser(db, {
      id: created.id,
      role: created.role,
      church: created.church_nome
    });
    return res.status(201).json({
      id: created.id,
      name: created.nome,
      birthDate: created.data_nascimento,
      role: created.role,
      church: created.church_nome,
      age: calcAge(created.data_nascimento)
    });
  } catch (error) {
    return res.status(500).json({ error: "Erro ao salvar usuario." });
  }
});

app.put("/api/users/:id", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "usuarios", canManageUsers(req))) return;

    const db = await getDb();
    const userId = Number(req.params.id);
    const { name, birthDate, role, church } = req.body;

    if (!userId || !name || !birthDate || !role || !church) {
      return res.status(400).json({ error: "Campos obrigatorios ausentes." });
    }

    const existing = await db.get("SELECT id, role, church_nome FROM users WHERE id = ?", userId);
    if (!existing) return res.status(404).json({ error: "Usuario nao encontrado." });

    if (isLocalPresidentRole(req.auth.role) && existing.church_nome !== req.auth.church) {
      return res.status(403).json({ error: "Lider local so pode editar usuarios da propria igreja." });
    }

    const normalizedRole = String(role || "").trim().toLowerCase();
    if (normalizedRole.startsWith("jovem") || normalizedRole.startsWith("cooperador")) {
      return res.status(400).json({ error: "Jovem/Cooperador deve ser cadastrado na aba Gestao de Jovens." });
    }

    const roleExists = await db.get("SELECT id FROM roles WHERE nome = ?", role);
    if (!roleExists) return res.status(400).json({ error: "Cargo invalido." });

    if (isLocalPresidentRole(req.auth.role) && church !== req.auth.church) {
      return res.status(403).json({ error: "Lider local so pode mover usuarios dentro da propria igreja." });
    }

    const churchExists = await db.get("SELECT id FROM churches WHERE nome = ?", church);
    if (!churchExists) return res.status(400).json({ error: "Igreja invalida." });

    await db.run(
      "UPDATE users SET nome = ?, data_nascimento = ?, role = ?, church_nome = ? WHERE id = ?",
      name.trim(),
      birthDate,
      role,
      church,
      userId
    );

    const updated = await db.get("SELECT id, nome, data_nascimento, role, church_nome FROM users WHERE id = ?", userId);
    await syncChurchResponsibleForUser(
      db,
      {
        id: updated.id,
        role: updated.role,
        church: updated.church_nome
      },
      {
        role: existing.role,
        church: existing.church_nome
      }
    );
    return res.json({
      id: updated.id,
      name: updated.nome,
      birthDate: updated.data_nascimento,
      role: updated.role,
      church: updated.church_nome,
      age: calcAge(updated.data_nascimento)
    });
  } catch (error) {
    return res.status(500).json({ error: "Erro ao editar usuario." });
  }
});

app.delete("/api/users/:id", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "usuarios", canManageUsers(req))) return;

    const db = await getDb();
    const userId = Number(req.params.id);
    if (!userId) return res.status(400).json({ error: "ID invalido." });

    const existing = await db.get("SELECT id, role, church_nome FROM users WHERE id = ?", userId);
    if (!existing) return res.status(404).json({ error: "Usuario nao encontrado." });

    if (isLocalPresidentRole(req.auth.role) && existing.church_nome !== req.auth.church) {
      return res.status(403).json({ error: "Lider local so pode excluir usuarios da propria igreja." });
    }

    await syncChurchResponsibleForUser(
      db,
      {
        id: existing.id,
        role: "",
        church: ""
      },
      {
        role: existing.role,
        church: existing.church_nome
      }
    );

    await db.run("DELETE FROM users WHERE id = ?", userId);
    return res.status(204).send();
  } catch (error) {
    return res.status(500).json({ error: "Erro ao excluir usuario." });
  }
});

app.get("/api/birthdays", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "aniversarios", true)) return;
    const db = await getDb();
    const filter = req.query.filter || "todos";
    let rows = await db.all("SELECT id, nome, data_nascimento, role, church_nome FROM users ORDER BY nome");

    if (filter === "jovens") rows = rows.filter((user) => user.role === "Jovem");
    if (filter === "lideres") rows = rows.filter((user) => isLeader(user.role));

    rows = withChurchScope(rows, getScopedChurch(req), req.auth.tier, shouldForceScope(req));

    const normalized = rows.map((u) => {
      const nextDate = nextBirthdayDate(u.data_nascimento);
      return {
        id: u.id,
        name: u.nome,
        role: u.role,
        church: u.church_nome,
        birthDate: u.data_nascimento,
        currentAge: calcAge(u.data_nascimento),
        nextAge: calcAge(u.data_nascimento, nextDate),
        nextDate: nextDate.toISOString(),
        inDays: daysUntil(nextDate)
      };
    }).sort((a, b) => a.inDays - b.inDays);

    res.json({
      upcoming30: normalized.filter((u) => u.inDays >= 0 && u.inDays <= 30).length,
      today: normalized.filter((u) => u.inDays === 0).length,
      items: normalized.slice(0, 8)
    });
  } catch (error) {
    res.status(500).json({ error: "Erro ao carregar aniversarios." });
  }
});

app.get("/api/youths", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "gestao", true)) return;
    const db = await getDb();
    const filter = req.query.filter || "todos";
    let rows = await db.all("SELECT id, nome, data_nascimento, status, cooperador, church_nome FROM youths ORDER BY nome");

    if (filter === "ativos") rows = rows.filter((item) => item.status === "Ativo");
    if (filter === "cooperadores") rows = rows.filter((item) => item.cooperador === 1);

    rows = withChurchScope(rows, getScopedChurch(req), req.auth.tier, shouldForceScope(req));

    res.json(rows.map((item) => ({
      id: item.id,
      name: item.nome,
      birthDate: item.data_nascimento,
      status: item.status,
      cooperator: item.cooperador === 1,
      church: item.church_nome,
      age: calcAge(item.data_nascimento)
    })));
  } catch (error) {
    res.status(500).json({ error: "Erro ao carregar jovens." });
  }
});

app.get("/api/youths/summary", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "gestao", true)) return;
    const db = await getDb();
    let rows = await db.all("SELECT status, cooperador, church_nome FROM youths");
    rows = withChurchScope(rows, getScopedChurch(req), req.auth.tier, shouldForceScope(req));

    res.json({
      total: rows.length,
      ativos: rows.filter((item) => item.status === "Ativo").length,
      cooperadores: rows.filter((item) => item.cooperador === 1).length,
      afastados: rows.filter((item) => item.status === "Afastado").length
    });
  } catch (error) {
    res.status(500).json({ error: "Erro ao carregar resumo de jovens." });
  }
});

app.post("/api/youths", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "gestao", canManageYouths(req))) return;

    const db = await getDb();
    let { name, birthDate, status, cooperator, church } = req.body;
    
    if (!name || !birthDate || !status) {
      return res.status(400).json({ error: "Campos obrigatorios ausentes." });
    }

    // Se não tem data de nascimento, usa padrão
    if (!birthDate) {
      birthDate = "2000-01-01";
    }

    // Se não tem church, pega uma padrão
    if (!church) {
      const anyChurch = await db.get("SELECT nome FROM churches LIMIT 1");
      church = anyChurch?.nome || "Igreja Padrão";
    }

    if ((isLocalPresidentRole(req.auth.role) || isLocalSecretaryRole(req.auth.role)) && church !== req.auth.church) {
      return res.status(403).json({ error: "Lider local so pode atuar na propria igreja." });
    }

    const churchExists = await db.get("SELECT id FROM churches WHERE nome = ?", church);
    if (!churchExists) {
      return res.status(400).json({ error: "Igreja invalida. Use uma igreja existente." });
    }

    const result = await db.run(
      "INSERT INTO youths (nome, data_nascimento, status, cooperador, church_nome) VALUES (?, ?, ?, ?, ?)",
      name.trim(), birthDate, status, cooperator ? 1 : 0, church
    );

    const created = await db.get("SELECT id, nome, data_nascimento, status, cooperador, church_nome FROM youths WHERE id = ?", result.lastID);
    return res.status(201).json({
      id: created.id,
      name: created.nome,
      birthDate: created.data_nascimento,
      status: created.status,
      cooperator: created.cooperador === 1,
      church: created.church_nome,
      age: calcAge(created.data_nascimento)
    });
  } catch (error) {
    console.error("Error creating youth:", error);
    return res.status(500).json({ error: "Erro ao salvar jovem." });
  }
});

app.put("/api/youths/:id", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "gestao", canManageYouths(req))) return;

    const db = await getDb();
    const youthId = Number(req.params.id);
    const { name, birthDate, status, cooperator, church } = req.body;

    if (!youthId || !name || !birthDate || !status || !church) {
      return res.status(400).json({ error: "Campos obrigatorios ausentes." });
    }

    const existing = await db.get("SELECT id, church_nome FROM youths WHERE id = ?", youthId);
    if (!existing) return res.status(404).json({ error: "Jovem nao encontrado." });

    if ((isLocalPresidentRole(req.auth.role) || isLocalSecretaryRole(req.auth.role)) && existing.church_nome !== req.auth.church) {
      return res.status(403).json({ error: "Lider local so pode editar jovem da propria igreja." });
    }

    if ((isLocalPresidentRole(req.auth.role) || isLocalSecretaryRole(req.auth.role)) && church !== req.auth.church) {
      return res.status(403).json({ error: "Lider local so pode editar jovem da propria igreja." });
    }

    const churchExists = await db.get("SELECT id FROM churches WHERE nome = ?", church);
    if (!churchExists) return res.status(400).json({ error: "Igreja invalida." });

    await db.run(
      "UPDATE youths SET nome = ?, data_nascimento = ?, status = ?, cooperador = ?, church_nome = ? WHERE id = ?",
      name.trim(),
      birthDate,
      status,
      cooperator ? 1 : 0,
      church,
      youthId
    );

    const updated = await db.get("SELECT id, nome, data_nascimento, status, cooperador, church_nome FROM youths WHERE id = ?", youthId);
    return res.json({
      id: updated.id,
      name: updated.nome,
      birthDate: updated.data_nascimento,
      status: updated.status,
      cooperator: updated.cooperador === 1,
      church: updated.church_nome,
      age: calcAge(updated.data_nascimento)
    });
  } catch (error) {
    return res.status(500).json({ error: "Erro ao editar jovem." });
  }
});

app.delete("/api/youths/:id", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "gestao", canManageYouths(req))) return;

    const db = await getDb();
    const youthId = Number(req.params.id);
    if (!youthId) return res.status(400).json({ error: "ID invalido." });

    const existing = await db.get("SELECT id, church_nome FROM youths WHERE id = ?", youthId);
    if (!existing) return res.status(404).json({ error: "Jovem nao encontrado." });

    if ((isLocalPresidentRole(req.auth.role) || isLocalSecretaryRole(req.auth.role)) && existing.church_nome !== req.auth.church) {
      return res.status(403).json({ error: "Lider local so pode excluir jovem da propria igreja." });
    }

    await db.run("DELETE FROM youths WHERE id = ?", youthId);
    return res.status(204).send();
  } catch (error) {
    return res.status(500).json({ error: "Erro ao excluir jovem." });
  }
});

app.get("/api/events", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "gestao", true)) return;
    const db = await getDb();
    let rows = await db.all(
      `SELECT id, titulo, data_evento, horario_evento, escopo, church_nome, local_nome, endereco_evento, maps_link,
              formato_evento, plataforma_online, link_online
       FROM events
       ORDER BY data_evento DESC, horario_evento ASC, id DESC`
    );
    const scopedChurch = getEffectiveScopedChurch(req);
    if (scopedChurch) {
      rows = rows.filter((item) => !isLocalEventScope(item.escopo) || item.church_nome === scopedChurch);
    }

    res.json(rows.map((item) => ({
      id: item.id,
      title: item.titulo,
      eventDate: item.data_evento,
      eventTime: item.horario_evento || "",
      scope: item.escopo,
      eventFormat: normalizeEventFormat(item.formato_evento),
      church: item.church_nome || "",
      venueName: item.local_nome || "",
      venueAddress: item.endereco_evento || "",
      mapLink: item.maps_link || "",
      onlinePlatform: item.plataforma_online || "",
      onlineLink: item.link_online || "",
      requiresPresence: !isLocalEventScope(item.escopo)
    })));
  } catch (error) {
    res.status(500).json({ error: "Erro ao carregar eventos." });
  }
});

app.post("/api/events", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "gestao", canManageAgenda(req))) return;

    const db = await getDb();
    const {
      title,
      eventDate,
      eventTime,
      scope,
      eventFormat,
      church,
      venueName,
      venueAddress,
      mapLink,
      onlinePlatform,
      onlineLink
    } = req.body;
    if (!title || !eventDate || !eventTime || !scope) {
      return res.status(400).json({ error: "Campos obrigatorios ausentes." });
    }

    const normalizedScope = String(scope || "").trim();
    const normalizedFormat = normalizeEventFormat(eventFormat);
    const onlineEvent = isOnlineEventFormat(normalizedFormat);
    const isLocalScope = isLocalEventScope(normalizedScope);
    let relatedChurch = "";

    if (isLocalScope) {
      if (isLocalPresidentRole(req.auth.role) || isLocalSecretaryRole(req.auth.role)) {
        relatedChurch = String(req.auth.church || "").trim();
        if (!relatedChurch) {
          return res.status(400).json({ error: "Usuario local precisa estar vinculado a uma igreja." });
        }
      } else {
        relatedChurch = String(church || "").trim();
        if (!relatedChurch) {
          return res.status(400).json({ error: "Igreja responsavel e obrigatoria para evento local." });
        }
      }

      const churchExists = await db.get("SELECT id FROM churches WHERE nome = ?", relatedChurch);
      if (!churchExists) return res.status(400).json({ error: "Igreja invalida." });
    }

    if (onlineEvent) {
      if (!onlinePlatform) {
        return res.status(400).json({ error: "Evento online precisa informar o tipo da transmissao." });
      }
    } else if (!venueName || !venueAddress) {
      return res.status(400).json({ error: "Evento presencial precisa de local e endereco." });
    }

    const result = await db.run(
      `INSERT INTO events (titulo, data_evento, horario_evento, escopo, church_nome, local_nome, endereco_evento, maps_link, formato_evento, plataforma_online, link_online)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      sanitizePlainText(title, 160),
      eventDate,
      String(eventTime).slice(0, 5),
      normalizedScope,
      relatedChurch,
      onlineEvent ? "" : sanitizePlainText(venueName, 160),
      onlineEvent ? "" : sanitizePlainText(venueAddress, 220),
      onlineEvent ? "" : sanitizePlainText(mapLink, 500),
      normalizedFormat,
      onlineEvent ? sanitizePlainText(onlinePlatform, 80) : "",
      onlineEvent ? sanitizePlainText(onlineLink, 500) : ""
    );

    const created = await db.get(
      `SELECT id, titulo, data_evento, horario_evento, escopo, church_nome, local_nome, endereco_evento, maps_link,
              formato_evento, plataforma_online, link_online
       FROM events
       WHERE id = ?`,
      result.lastID
    );
    return res.status(201).json({
      id: created.id,
      title: created.titulo,
      eventDate: created.data_evento,
      eventTime: created.horario_evento || "",
      scope: created.escopo,
      eventFormat: normalizeEventFormat(created.formato_evento),
      church: created.church_nome || "",
      venueName: created.local_nome || "",
      venueAddress: created.endereco_evento || "",
      mapLink: created.maps_link || "",
      onlinePlatform: created.plataforma_online || "",
      onlineLink: created.link_online || "",
      requiresPresence: !isLocalEventScope(created.escopo)
    });
  } catch (error) {
    return res.status(500).json({ error: "Erro ao salvar evento." });
  }
});

app.put("/api/events/:id", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "gestao", canManageAgenda(req))) return;

    const db = await getDb();
    const eventId = Number(req.params.id);
    const {
      title,
      eventDate,
      eventTime,
      scope,
      eventFormat,
      church,
      venueName,
      venueAddress,
      mapLink,
      onlinePlatform,
      onlineLink
    } = req.body;

    if (!eventId || !title || !eventDate || !eventTime || !scope) {
      return res.status(400).json({ error: "Campos obrigatorios ausentes." });
    }

    const existing = await db.get("SELECT id FROM events WHERE id = ?", eventId);
    if (!existing) {
      return res.status(404).json({ error: "Evento nao encontrado." });
    }

    const normalizedScope = String(scope || "").trim();
    const normalizedFormat = normalizeEventFormat(eventFormat);
    const onlineEvent = isOnlineEventFormat(normalizedFormat);
    const isLocalScope = isLocalEventScope(normalizedScope);
    let relatedChurch = "";

    if (isLocalScope) {
      if (isLocalPresidentRole(req.auth.role) || isLocalSecretaryRole(req.auth.role)) {
        relatedChurch = String(req.auth.church || "").trim();
        if (!relatedChurch) {
          return res.status(400).json({ error: "Usuario local precisa estar vinculado a uma igreja." });
        }
      } else {
        relatedChurch = String(church || "").trim();
        if (!relatedChurch) {
          return res.status(400).json({ error: "Igreja responsavel e obrigatoria para evento local." });
        }
      }

      const churchExists = await db.get("SELECT id FROM churches WHERE nome = ?", relatedChurch);
      if (!churchExists) return res.status(400).json({ error: "Igreja invalida." });
    }

    if (onlineEvent) {
      if (!onlinePlatform) {
        return res.status(400).json({ error: "Evento online precisa informar o tipo da transmissao." });
      }
    } else if (!venueName || !venueAddress) {
      return res.status(400).json({ error: "Evento presencial precisa de local e endereco." });
    }

    await db.run(
      `UPDATE events
       SET titulo = ?, data_evento = ?, horario_evento = ?, escopo = ?, church_nome = ?, local_nome = ?, endereco_evento = ?, maps_link = ?,
           formato_evento = ?, plataforma_online = ?, link_online = ?
       WHERE id = ?`,
      sanitizePlainText(title, 160),
      eventDate,
      String(eventTime).slice(0, 5),
      normalizedScope,
      relatedChurch,
      onlineEvent ? "" : sanitizePlainText(venueName, 160),
      onlineEvent ? "" : sanitizePlainText(venueAddress, 220),
      onlineEvent ? "" : sanitizePlainText(mapLink, 500),
      normalizedFormat,
      onlineEvent ? sanitizePlainText(onlinePlatform, 80) : "",
      onlineEvent ? sanitizePlainText(onlineLink, 500) : "",
      eventId
    );

    const updated = await db.get(
      `SELECT id, titulo, data_evento, horario_evento, escopo, church_nome, local_nome, endereco_evento, maps_link,
              formato_evento, plataforma_online, link_online
       FROM events
       WHERE id = ?`,
      eventId
    );

    return res.json({
      id: updated.id,
      title: updated.titulo,
      eventDate: updated.data_evento,
      eventTime: updated.horario_evento || "",
      scope: updated.escopo,
      eventFormat: normalizeEventFormat(updated.formato_evento),
      church: updated.church_nome || "",
      venueName: updated.local_nome || "",
      venueAddress: updated.endereco_evento || "",
      mapLink: updated.maps_link || "",
      onlinePlatform: updated.plataforma_online || "",
      onlineLink: updated.link_online || "",
      requiresPresence: !isLocalEventScope(updated.escopo)
    });
  } catch (error) {
    return res.status(500).json({ error: "Erro ao atualizar evento." });
  }
});

app.delete("/api/events/:id", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "gestao", canManageAgenda(req))) return;

    const db = await getDb();
    const eventId = Number(req.params.id);
    if (!eventId) {
      return res.status(400).json({ error: "ID invalido." });
    }

    const existing = await db.get(
      "SELECT id, escopo, church_nome FROM events WHERE id = ?",
      eventId
    );
    if (!existing) {
      return res.status(404).json({ error: "Evento nao encontrado." });
    }

    if (
      (isLocalPresidentRole(req.auth.role) || isLocalSecretaryRole(req.auth.role)) &&
      isLocalEventScope(existing.escopo) &&
      existing.church_nome &&
      existing.church_nome !== req.auth.church
    ) {
      return res.status(403).json({ error: "Lider local so pode excluir evento da propria igreja." });
    }

    await db.run("DELETE FROM events WHERE id = ?", eventId);
    return res.status(204).send();
  } catch (error) {
    return res.status(500).json({ error: "Erro ao excluir evento." });
  }
});

app.get("/api/presences", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "gestao", true)) return;
    const db = await getDb();
    let rows = await db.all(
      `SELECT a.id, a.event_id, e.titulo, e.data_evento, e.escopo, a.church_nome, a.status_presenca, a.observacao
       FROM event_attendance a
       INNER JOIN events e ON e.id = a.event_id
       WHERE lower(trim(e.escopo)) != 'local'
       ORDER BY a.id DESC`
    );

    rows = withChurchScope(rows, getScopedChurch(req), req.auth.tier, shouldForceScope(req));

    res.json(rows.map((item) => ({
      id: item.id,
      eventId: item.event_id,
      eventTitle: item.titulo,
      eventDate: item.data_evento,
      eventScope: item.escopo,
      church: item.church_nome,
      status: item.status_presenca,
      note: item.observacao || ""
    })));
  } catch (error) {
    res.status(500).json({ error: "Erro ao carregar presencas." });
  }
});

app.post("/api/presences", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "gestao", canManageAgenda(req))) return;

    const db = await getDb();
    const { eventId, church, status, note } = req.body;
    if (!eventId || !church || !status) {
      return res.status(400).json({ error: "Campos obrigatorios ausentes." });
    }

    if ((isLocalPresidentRole(req.auth.role) || isLocalSecretaryRole(req.auth.role)) && church !== req.auth.church) {
      return res.status(403).json({ error: "Lider local so pode registrar presenca da propria igreja." });
    }

    const eventExists = await db.get("SELECT id, escopo FROM events WHERE id = ?", eventId);
    if (!eventExists) return res.status(400).json({ error: "Evento invalido." });
    if (isLocalEventScope(eventExists.escopo)) {
      return res.status(400).json({ error: "Eventos locais nao utilizam controle de presenca." });
    }

    const churchExists = await db.get("SELECT id FROM churches WHERE nome = ?", church);
    if (!churchExists) return res.status(400).json({ error: "Igreja invalida." });

    await db.run(
      `INSERT INTO event_attendance (event_id, church_nome, status_presenca, observacao)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(event_id, church_nome)
       DO UPDATE SET status_presenca=excluded.status_presenca, observacao=excluded.observacao`,
      eventId, church, status, note || ""
    );

    const saved = await db.get(
      `SELECT a.id, a.event_id, e.titulo, a.church_nome, a.status_presenca, a.observacao
       FROM event_attendance a
       INNER JOIN events e ON e.id = a.event_id
       WHERE a.event_id = ? AND a.church_nome = ?`,
      eventId, church
    );

    return res.status(201).json({
      id: saved.id,
      eventId: saved.event_id,
      eventTitle: saved.titulo,
      church: saved.church_nome,
      status: saved.status_presenca,
      note: saved.observacao || ""
    });
  } catch (error) {
    return res.status(500).json({ error: "Erro ao salvar presenca." });
  }
});

app.get("/api/presences/summary", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "gestao", true)) return;
    const db = await getDb();
    let rows = await db.all(
      `SELECT a.status_presenca, a.church_nome
       FROM event_attendance a
       INNER JOIN events e ON e.id = a.event_id
       WHERE lower(trim(e.escopo)) != 'local'`
    );
    rows = withChurchScope(rows, getScopedChurch(req), req.auth.tier, shouldForceScope(req));

    res.json({
      participou: rows.filter((item) => item.status_presenca === "Participou").length,
      representante: rows.filter((item) => item.status_presenca === "Enviou representante").length,
      justificou: rows.filter((item) => item.status_presenca === "Justificou ausencia").length
    });
  } catch (error) {
    res.status(500).json({ error: "Erro ao carregar indicadores de presenca." });
  }
});

app.get("/api/tasks", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "gestao", true)) return;
    const db = await getDb();
    let rows = await db.all("SELECT * FROM tasks ORDER BY prazo ASC, prioridade ASC");
    if (isScopedTier(req.auth.tier) && req.auth.church) {
      rows = rows.filter((task) => task.target_scope === "todas" || task.target_church === req.auth.church);
    }

    res.json(rows.map((task) => ({
      id: task.id,
      title: task.titulo,
      description: task.descricao || "",
      priority: task.prioridade,
      dueDate: task.prazo,
      status: task.status,
      targetScope: task.target_scope,
      targetChurch: task.target_church || "Todas as igrejas",
      createdBy: task.criado_por
    })));
  } catch (error) {
    res.status(500).json({ error: "Erro ao carregar tarefas." });
  }
});

app.post("/api/tasks", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "gestao", canManageTasks(req))) return;

    const db = await getDb();
    const { title, description, priority, dueDate, status, targetScope, targetChurch, createdBy } = req.body;
    if (!title || !priority || !dueDate || !status || !targetScope) {
      return res.status(400).json({ error: "Campos obrigatorios ausentes." });
    }

    if (targetScope === "igreja" && !targetChurch) {
      return res.status(400).json({ error: "Informe a igreja alvo." });
    }

    if (isLocalPresidentRole(req.auth.role)) {
      if (targetScope !== "igreja" || targetChurch !== req.auth.church) {
        return res.status(403).json({ error: "Lider local so pode criar tarefa para sua igreja." });
      }
    }

    if (targetScope === "igreja") {
      const churchExists = await db.get("SELECT id FROM churches WHERE nome = ?", targetChurch);
      if (!churchExists) return res.status(400).json({ error: "Igreja invalida." });
    }

    const result = await db.run(
      `INSERT INTO tasks (titulo, descricao, prioridade, prazo, status, target_scope, target_church, criado_por)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      title.trim(), description || "", priority, dueDate, status, targetScope,
      targetScope === "igreja" ? targetChurch : null,
      createdBy || req.auth.role
    );

    const created = await db.get("SELECT * FROM tasks WHERE id = ?", result.lastID);
    return res.status(201).json(created);
  } catch (error) {
    return res.status(500).json({ error: "Erro ao salvar tarefa." });
  }
});

app.patch("/api/tasks/:id/status", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "gestao", canManageTasks(req) || canManageAgenda(req))) return;

    const db = await getDb();
    const taskId = Number(req.params.id);
    const { status } = req.body;
    if (!taskId || !status) return res.status(400).json({ error: "Dados invalidos." });

    const task = await db.get("SELECT * FROM tasks WHERE id = ?", taskId);
    if (!task) return res.status(404).json({ error: "Tarefa nao encontrada." });

    if (isLocalPresidentRole(req.auth.role) || isLocalSecretaryRole(req.auth.role)) {
      const allowed = task.target_scope === "todas" || task.target_church === req.auth.church;
      if (!allowed) return res.status(403).json({ error: "Sem permissao para alterar esta tarefa." });
    }

    await db.run("UPDATE tasks SET status = ? WHERE id = ?", status, taskId);
    const updated = await db.get("SELECT * FROM tasks WHERE id = ?", taskId);
    return res.json(updated);
  } catch (error) {
    return res.status(500).json({ error: "Erro ao atualizar tarefa." });
  }
});

app.get("/api/finance/entries", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "financeiro", true)) return;
    const db = await getDb();
    await backfillRegionalFeeFinanceEntries(db);
    let rows = await db.all("SELECT * FROM finance_entries ORDER BY data_lancamento DESC, id DESC");
    const scopedChurch = getEffectiveScopedChurch(req);
    rows = filterFinanceByCurrentCashbox(rows, scopedChurch);

    res.json(rows.map((item) => ({
      id: item.id,
      type: item.tipo,
      category: item.categoria,
      amount: item.valor,
      scope: item.escopo,
      church: item.church_nome || "Regional",
      reference: item.referencia || "",
      date: item.data_lancamento,
      note: item.observacao || ""
    })));
  } catch (error) {
    res.status(500).json({ error: "Erro ao carregar financeiro." });
  }
});

app.post("/api/finance/entries", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "financeiro", canManageFinance(req))) return;

    const db = await getDb();
    const { type, category, amount, scope, church, reference, date, note } = req.body;
    const scopedChurch = getEffectiveScopedChurch(req);
    const effectiveScope = scopedChurch ? "Igreja" : scope;
    const effectiveChurch = scopedChurch || church;
    if (!type || !category || !amount || !scope || !date) {
      return res.status(400).json({ error: "Campos obrigatorios ausentes." });
    }

    if (effectiveScope === "Igreja" && !effectiveChurch) {
      return res.status(400).json({ error: "Informe a igreja para lancamento local." });
    }

    if ((isLocalPresidentRole(req.auth.role) || isLocalTreasurerRole(req.auth.role)) && (effectiveScope !== "Igreja" || effectiveChurch !== req.auth.church)) {
      return res.status(403).json({ error: "Tesouraria local so pode lancar financeiro da propria igreja." });
    }

    if (effectiveScope === "Igreja") {
      const churchExists = await db.get("SELECT id FROM churches WHERE nome = ?", effectiveChurch);
      if (!churchExists) return res.status(400).json({ error: "Igreja invalida." });
    }

    const result = await db.run(
      `INSERT INTO finance_entries (tipo, categoria, valor, escopo, church_nome, referencia, data_lancamento, observacao)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      type, category, Number(amount), effectiveScope, effectiveScope === "Igreja" ? effectiveChurch : null,
      reference || "", date, note || ""
    );

    const created = await db.get("SELECT * FROM finance_entries WHERE id = ?", result.lastID);
    return res.status(201).json(created);
  } catch (error) {
    return res.status(500).json({ error: "Erro ao salvar lancamento." });
  }
});

app.put("/api/finance/entries/:id", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "financeiro", canManageFinance(req))) return;

    const db = await getDb();
    const { type, category, amount, scope, church, reference, date, note } = req.body;
    const scopedChurch = getEffectiveScopedChurch(req);
    const effectiveScope = scopedChurch ? "Igreja" : scope;
    const effectiveChurch = scopedChurch || church;
    
    if (!type || !category || !amount || !scope || !date) {
      return res.status(400).json({ error: "Campos obrigatorios ausentes." });
    }

    const entry = await db.get("SELECT * FROM finance_entries WHERE id = ?", req.params.id);
    if (!entry) return res.status(404).json({ error: "Lancamento nao encontrado." });

    if (scopedChurch && (entry.escopo !== "Igreja" || entry.church_nome !== scopedChurch)) {
      return res.status(403).json({ error: "Nao permitido editar financeiro fora da igreja em contexto." });
    }

    if ((isLocalPresidentRole(req.auth.role) || isLocalTreasurerRole(req.auth.role)) && entry.church_nome !== req.auth.church) {
      return res.status(403).json({ error: "Nao permitido editar financeiro de outra igreja." });
    }

    if ((isLocalPresidentRole(req.auth.role) || isLocalTreasurerRole(req.auth.role)) && (effectiveScope !== "Igreja" || effectiveChurch !== req.auth.church)) {
      return res.status(403).json({ error: "Tesouraria local so pode manter financeiro da propria igreja." });
    }

    if (effectiveScope === "Igreja") {
      const churchExists = await db.get("SELECT id FROM churches WHERE nome = ?", effectiveChurch);
      if (!churchExists) return res.status(400).json({ error: "Igreja invalida." });
    }

    await db.run(
      `UPDATE finance_entries SET tipo = ?, categoria = ?, valor = ?, escopo = ?, church_nome = ?, referencia = ?, data_lancamento = ?, observacao = ?
       WHERE id = ?`,
      type, category, Number(amount), effectiveScope, effectiveScope === "Igreja" ? effectiveChurch : null, reference || "", date, note || "", req.params.id
    );

    const updated = await db.get("SELECT * FROM finance_entries WHERE id = ?", req.params.id);
    return res.json(updated);
  } catch (error) {
    return res.status(500).json({ error: "Erro ao atualizar lancamento." });
  }
});

app.delete("/api/finance/entries/:id", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "financeiro", canManageFinance(req))) return;

    const db = await getDb();
    const entry = await db.get("SELECT * FROM finance_entries WHERE id = ?", req.params.id);
    const scopedChurch = getEffectiveScopedChurch(req);
    
    if (!entry) return res.status(404).json({ error: "Lancamento nao encontrado." });

    if (scopedChurch && (entry.escopo !== "Igreja" || entry.church_nome !== scopedChurch)) {
      return res.status(403).json({ error: "Nao permitido deletar financeiro fora da igreja em contexto." });
    }

    if ((isLocalPresidentRole(req.auth.role) || isLocalTreasurerRole(req.auth.role)) && entry.church_nome !== req.auth.church) {
      return res.status(403).json({ error: "Nao permitido deletar financeiro de outra igreja." });
    }

    await db.run("DELETE FROM finance_entries WHERE id = ?", req.params.id);
    return res.json({ success: true });
  } catch (error) {
    return res.status(500).json({ error: "Erro ao deletar lancamento." });
  }
});

app.get("/api/finance/regional-fee", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "financeiro", true)) return;
    const db = await getDb();
    await backfillRegionalFeeFinanceEntries(db);
    const setting = await db.get("SELECT valor_mensal FROM regional_fee_settings ORDER BY id DESC LIMIT 1");
    let payments = await db.all("SELECT * FROM regional_fee_payments ORDER BY competencia DESC, church_nome ASC");
    let churches = await db.all("SELECT nome FROM churches ORDER BY nome");
    const scopedChurch = getEffectiveScopedChurch(req);

    if (scopedChurch) {
      churches = churches.filter((item) => item.nome === scopedChurch);
    }

    const monthlyValue = setting ? Number(setting.valor_mensal) : 0;
    if (monthlyValue > 0 && churches.length) {
      const now = new Date();
      const competence = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
      const existingKeys = new Set(payments.map((item) => `${item.church_nome}::${item.competencia}`));

      churches.forEach((church) => {
        const key = `${church.nome}::${competence}`;
        if (!existingKeys.has(key)) {
          payments.push({
            id: null,
            church_nome: church.nome,
            competencia: competence,
            valor_devido: monthlyValue,
            valor_pago: 0,
            status: "Pendente",
            data_pagamento: null,
            is_auto_charge: 1
          });
        }
      });
    }

    if (scopedChurch) {
      payments = payments.filter((item) => item.church_nome === scopedChurch);
    }

    payments.sort((a, b) => {
      if (a.competencia === b.competencia) return String(a.church_nome).localeCompare(String(b.church_nome));
      return String(b.competencia).localeCompare(String(a.competencia));
    });

    res.json({
      monthlyValue,
      payments: payments.map((item) => ({
        id: item.id,
        church: item.church_nome,
        competence: item.competencia,
        dueAmount: item.valor_devido,
        paidAmount: item.valor_pago,
        status: item.status,
        paidDate: item.data_pagamento || "",
        isAutoCharge: Boolean(item.is_auto_charge)
      }))
    });
  } catch (error) {
    res.status(500).json({ error: "Erro ao carregar taxa regional." });
  }
});

app.post("/api/finance/regional-fee", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "financeiro", canManageRegionalFinance(req), "Apenas cargos acima podem alterar a taxa regional.")) return;

    const db = await getDb();
    const { monthlyValue } = req.body;
    if (!monthlyValue || Number(monthlyValue) <= 0) {
      return res.status(400).json({ error: "Valor mensal invalido." });
    }

    await db.run("INSERT INTO regional_fee_settings (valor_mensal) VALUES (?)", Number(monthlyValue));
    return res.status(201).json({ success: true });
  } catch (error) {
    return res.status(500).json({ error: "Erro ao atualizar taxa regional." });
  }
});

app.post("/api/finance/regional-fee/payments", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "financeiro", canManageRegionalFinance(req), "Apenas cargos acima podem alterar a taxa regional.")) return;

    const db = await getDb();
    const { church, competence, dueAmount, paidAmount, status, paidDate } = req.body;
    const scopedChurch = getEffectiveScopedChurch(req);
    const effectiveChurch = scopedChurch || church;
    if (!effectiveChurch || !competence || dueAmount == null || paidAmount == null || !status) {
      return res.status(400).json({ error: "Campos obrigatorios ausentes." });
    }

    await db.run(
      `INSERT INTO regional_fee_payments (church_nome, competencia, valor_devido, valor_pago, status, data_pagamento)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(church_nome, competencia)
       DO UPDATE SET valor_devido=excluded.valor_devido, valor_pago=excluded.valor_pago, status=excluded.status, data_pagamento=excluded.data_pagamento`,
      effectiveChurch, competence, Number(dueAmount), Number(paidAmount), status, paidDate || null
    );

    const payment = await db.get(
      "SELECT * FROM regional_fee_payments WHERE church_nome = ? AND competencia = ?",
      effectiveChurch,
      competence
    );
    await syncRegionalFeePaymentFinanceEntry(db, payment);

    return res.status(201).json({ success: true });
  } catch (error) {
    return res.status(500).json({ error: "Erro ao registrar pagamento da taxa." });
  }
});

app.put("/api/finance/regional-fee/payments/:id", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "financeiro", canManageRegionalFinance(req))) return;

    const db = await getDb();
    const { church, competence, dueAmount, paidAmount, status, paidDate } = req.body;
    const scopedChurch = getEffectiveScopedChurch(req);
    const effectiveChurch = scopedChurch || church;
    
    if (!effectiveChurch || !competence || dueAmount == null || paidAmount == null || !status) {
      return res.status(400).json({ error: "Campos obrigatorios ausentes." });
    }

    const payment = await db.get("SELECT * FROM regional_fee_payments WHERE id = ?", req.params.id);
    if (!payment) return res.status(404).json({ error: "Pagamento nao encontrado." });

    if (scopedChurch && payment.church_nome !== scopedChurch) {
      return res.status(403).json({ error: "Nao permitido editar taxa de outra igreja no contexto atual." });
    }

    await db.run(
      `UPDATE regional_fee_payments SET church_nome = ?, competencia = ?, valor_devido = ?, valor_pago = ?, status = ?, data_pagamento = ?
       WHERE id = ?`,
      effectiveChurch, competence, Number(dueAmount), Number(paidAmount), status, paidDate || null, req.params.id
    );

    const updated = await db.get("SELECT * FROM regional_fee_payments WHERE id = ?", req.params.id);
    await syncRegionalFeePaymentFinanceEntry(db, updated);
    return res.json(updated);
  } catch (error) {
    return res.status(500).json({ error: "Erro ao atualizar pagamento da taxa." });
  }
});

app.delete("/api/finance/regional-fee/payments/:id", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "financeiro", canManageRegionalFinance(req))) return;

    const db = await getDb();
    const payment = await db.get("SELECT * FROM regional_fee_payments WHERE id = ?", req.params.id);
    const scopedChurch = getEffectiveScopedChurch(req);
    
    if (!payment) return res.status(404).json({ error: "Pagamento nao encontrado." });

    if (scopedChurch && payment.church_nome !== scopedChurch) {
      return res.status(403).json({ error: "Nao permitido deletar taxa de outra igreja no contexto atual." });
    }

    const linkedEntries = await findRegionalFeeFinanceEntries(db, payment.id);
    for (const entry of linkedEntries) {
      await db.run("DELETE FROM finance_entries WHERE id = ?", entry.id);
    }

    await db.run("DELETE FROM regional_fee_payments WHERE id = ?", req.params.id);
    return res.json({ success: true });
  } catch (error) {
    return res.status(500).json({ error: "Erro ao deletar pagamento da taxa." });
  }
});

app.get("/api/reports/summary", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "relatorios", true)) return;
    const summary = await buildReportsSummary(req);
    res.json(summary);
  } catch (error) {
    res.status(500).json({ error: "Erro ao carregar relatorios." });
  }
});

app.get("/api/reports/export.pdf", async (req, res) => {
  try {
    if (!await ensureModuleAllowed(req, res, "relatorios", true)) return;

    const summary = await buildReportsSummary(req);
    const pdf = buildReportsPdf(summary, req);
    const scopePart = summary.scopeLabel.startsWith("Igreja: ")
      ? `-${slugifyFilePart(summary.scopeLabel.slice(8))}`
      : "";
    const datePart = String(summary.generatedAt).slice(0, 10);

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="relatorio-gfq${scopePart}-${datePart}.pdf"`);
    res.setHeader("Content-Length", String(pdf.length));
    return res.send(pdf);
  } catch (error) {
    return res.status(500).json({ error: "Erro ao exportar relatorio em PDF." });
  }
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Servidor GFQ ativo em http://localhost:${PORT}`);
  });
}

module.exports = app;
