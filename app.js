// --- Controle de exibição de abas conforme permissões ---
let userModulePermissions = {};

function normalizeRole(role = "") {
  return String(role || "").trim().toLowerCase();
}

function isRegionalLeadershipRole() {
  const role = normalizeRole(currentUser?.role);
  return role === "coordenador regional" || role === "vice-coordenador";
}

function canAccessModule(module) {
  return Boolean(userModulePermissions[module]);
}

function resolveTabModule(tabName = "") {
  return tabName === "agenda" ? "gestao" : tabName;
}

async function loadUserModulePermissions() {
  if (!currentUser) return;
  try {
    const data = await apiGet("/api/admin/role-permissions");
    const role = currentUser.role;
    userModulePermissions = data.permissions?.[role] || {};
  } catch (error) {
    userModulePermissions = {};
  }
}

function applyModulePermissionVisibility() {
  // Esconde/mostra abas do menu principal conforme permissões
  const mainTabs = document.querySelectorAll(".tab-btn[data-tab]");
  mainTabs.forEach((btn) => {
    const module = resolveTabModule(btn.dataset.tab);
    if (canAccessModule(module)) {
      btn.style.display = "";
    } else {
      btn.style.display = "none";
    }
  });
  // Se a aba atual sumiu, volta para dashboard
  const activeTab = document.querySelector(".tab-btn.active[data-tab]");
  if (activeTab && activeTab.style.display === "none") {
    setActiveMainTab("dashboard");
  }
}
// --- Permissões de acesso por cargo (nova UI) ---
let permConfigData = { roles: [], modules: [], permissions: {} };
let permSelectedRole = "";

async function loadPermConfig() {
  const roleSelect = document.getElementById("permRoleSelect");
  const panel = document.getElementById("permModulesPanel");
  roleSelect.innerHTML = "<option>Carregando...</option>";
  panel.innerHTML = "<p>Carregando permissões...</p>";
  try {
    const data = await apiGet("/api/admin/role-permissions");
    permConfigData = data;
    // Preenche select de cargos
    roleSelect.innerHTML = "";
    data.roles.forEach(role => {
      const opt = document.createElement("option");
      opt.value = role;
      opt.textContent = role;
      roleSelect.appendChild(opt);
    });
    permSelectedRole = data.roles[0] || "";
    renderPermModules();
  } catch (error) {
    roleSelect.innerHTML = "<option>Erro ao carregar cargos</option>";
    panel.innerHTML = `<p style='color:#a00'>Erro ao carregar permissões: ${escapeHtml(error.message)}</p>`;
  }
}

function renderPermModules() {
  const { modules, permissions } = permConfigData;
  const panel = document.getElementById("permModulesPanel");
  if (!permSelectedRole) {
    panel.innerHTML = "<p>Selecione um cargo...</p>";
    return;
  }
  let html = "<div class='perm-modules-list'>";
  modules.forEach(module => {
    const checked = permissions[permSelectedRole]?.[module] ? "checked" : "";
    html += `<label style='display:block;margin-bottom:0.5em;'><input type='checkbox' class='perm-module-checkbox' data-module='${escapeHtml(module)}' ${checked}> ${escapeHtml(capitalize(module))}</label>`;
  });
  html += "</div>";
  panel.innerHTML = html;
}

function capitalize(str) {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

document.addEventListener("DOMContentLoaded", () => {
  // Bind select de cargo
  const roleSelect = document.getElementById("permRoleSelect");
  if (roleSelect) {
    roleSelect.addEventListener("change", (e) => {
      permSelectedRole = e.target.value;
      renderPermModules();
    });
  }
  // Bind checkboxes
  const permModulesPanel = document.getElementById("permModulesPanel");
  if (permModulesPanel) {
    permModulesPanel.addEventListener("change", (e) => {
      if (e.target.classList.contains("perm-module-checkbox")) {
        const module = e.target.dataset.module;
        permConfigData.permissions[permSelectedRole][module] = e.target.checked ? 1 : 0;
      }
    });
  }
  // Bind salvar
  const permForm = document.getElementById("permForm");
  if (permForm) {
    permForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = document.getElementById("permMsg");
      msg.textContent = "";
      try {
        const perms = {};
        permConfigData.modules.forEach(module => {
          perms[module] = permConfigData.permissions[permSelectedRole][module] ? 1 : 0;
        });
        await apiPost("/api/admin/role-permissions", { role: permSelectedRole, permissions: perms });
        msg.textContent = "Permissões salvas com sucesso.";
        msg.style.color = "#2e6f45";
      } catch (error) {
        msg.textContent = "Erro ao salvar permissões: " + error.message;
        msg.style.color = "#a00";
      }
    });
  }
});

// Carregar permissões ao abrir subaba Permissões
function syncAdminPermissionsTab(subtab) {
  if (subtab === "permissoes") {
    loadPermConfig().catch(console.error);
  }
}
let dashboardData = null;
let metadata = { roles: [], churches: [] };
let birthdayFilter = "todos";
let userSubtab = "cadastro";
let youthSubtab = "cadastro";
let churchSubtab = "cadastro";
let financeSubtab = "lancamentos";
let financeLancSubtab = "cadastro";
let feeSubtab = "cadastro";
let adminSubtab = "permissoes";
let eventsCache = [];
let usersCache = [];
let youthsCache = [];
let churchesCache = [];
let agendaMonthCursor = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let authToken = localStorage.getItem("gfq_token") || "";
let currentUser = null;
let churchContext = localStorage.getItem("gfq_church_context") || "";
let isSendingErrorLog = false;
let selectedEventId = null;

function closeAgendaDayModal() {
  const modal = document.getElementById("agendaDayModal");
  if (modal) modal.hidden = true;
}

async function sendErrorLog(message, source = "frontend") {
  if (!authToken || isSendingErrorLog) return;
  isSendingErrorLog = true;
  try {
    await fetch("/api/admin/error-logs", {
      method: "POST",
      headers: getAuthHeaders(true),
      body: JSON.stringify({
        church: currentUser?.church || "Sem igreja",
        message: String(message || "Erro nao informado").slice(0, 1000),
        source
      })
    });
  } catch (_) {
    // Sem acao: evitar loop de erro de rede.
  } finally {
    isSendingErrorLog = false;
  }
}

function getAuthHeaders(includeJson = true) {
  const headers = {};
  if (includeJson) headers["Content-Type"] = "application/json";
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  if (churchContext) headers["X-Church-Context"] = churchContext;
  return headers;
}

async function apiGet(path, allow401 = false) {
  try {
    const response = await fetch(path, { headers: getAuthHeaders(false) });
    if (response.status === 401 && !allow401) {
      lockApp();
      throw new Error("Sessao expirada. Faca login novamente.");
    }
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      const message = data.error || `Erro HTTP ${response.status} em ${path}`;
      if (!path.includes("/api/admin/error-logs")) {
        sendErrorLog(message, "apiGet").catch(() => {});
      }
      throw new Error(message);
    }
    return response.json();
  } catch (error) {
    if (!path.includes("/api/admin/error-logs")) {
      sendErrorLog(error.message || `Falha de rede em ${path}`, "apiGet").catch(() => {});
    }
    throw error;
  }
}

async function apiPost(path, body, method = "POST") {
  try {
    const response = await fetch(path, {
      method,
      headers: getAuthHeaders(true),
      body: JSON.stringify(body)
    });

    if (response.status === 401) {
      lockApp();
      throw new Error("Sessao expirada. Faca login novamente.");
    }

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      const message = data.error || `Erro HTTP ${response.status} em ${path}`;
      if (!path.includes("/api/admin/error-logs")) {
        sendErrorLog(message, "apiPost").catch(() => {});
      }
      throw new Error(message || "Erro ao salvar.");
    }

    if (response.status === 204) return {};
    return response.json();
  } catch (error) {
    if (!path.includes("/api/admin/error-logs")) {
      sendErrorLog(error.message || `Falha de rede em ${path}`, "apiPost").catch(() => {});
    }
    throw error;
  }
}

function formatShortDate(dateObj) {
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  }).format(dateObj);
}

function parseLocalDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ""));
  if (match) {
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }
  return new Date(value);
}

function formatDateTime(dateIso) {
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(dateIso));
}

function brl(value) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(value || 0));
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function canManageUsersUI() {
  const role = normalizeRole(currentUser?.role);
  return canAccessModule("usuarios") && (
    role === "coordenador regional" ||
    role === "vice-coordenador" ||
    role === "secretario regional" ||
    role === "presidente local" ||
    role === "vice-presidente"
  );
}

function canManageYouthsUI() {
  const role = normalizeRole(currentUser?.role);
  return canAccessModule("gestao") && (
    role === "coordenador regional" ||
    role === "vice-coordenador" ||
    role === "secretario regional" ||
    role === "presidente local" ||
    role === "vice-presidente" ||
    role === "secretario local"
  );
}

function canManageRegionalFinanceUI() {
  const role = normalizeRole(currentUser?.role);
  return canAccessModule("financeiro") && (
    role === "coordenador regional" ||
    role === "vice-coordenador" ||
    role === "tesoureiro regional"
  );
}

function statusClass(status) {
  const key = String(status).toLowerCase();
  if (key === "estavel") return "status-estavel";
  if (key === "atencao") return "status-atencao";
  return "status-critico";
}

function renderKPIs(data) {
  const igrejas = Array.isArray(data?.igrejas) ? data.igrejas : [];
  const alertas = Array.isArray(data?.alertas) ? data.alertas : [];
  document.getElementById("totalIgrejas").textContent = igrejas.length;
  document.getElementById("totalMembros").textContent = igrejas.reduce((sum, item) => sum + Number(item?.membrosAtivos || 0), 0);
  document.getElementById("totalLideres").textContent = igrejas.reduce((sum, item) => sum + Number(item?.lideresLocais || 0), 0);
  document.getElementById("totalAlertas").textContent = alertas.length;
}

function renderStatusIgrejas(data) {
  const container = document.getElementById("igrejasStatus");
  container.innerHTML = "";
  const igrejas = Array.isArray(data?.igrejas) ? data.igrejas : [];

  if (!igrejas.length) {
    const empty = document.createElement("p");
    empty.className = "empty-row";
    empty.textContent = "Nenhuma igreja cadastrada.";
    container.appendChild(empty);
    return;
  }

  igrejas.forEach((igreja) => {
    const status = igreja.status || "Atencao";
    const membros = Number(igreja.membrosAtivos || 0);
    const lideres = Number(igreja.lideresLocais || 0);
    const item = document.createElement("div");
    item.className = "church-item";
    item.innerHTML = `
      <div class="church-head">
        <strong>${escapeHtml(igreja.nome)}</strong>
        <span class="status-pill ${statusClass(status)}">${escapeHtml(status)}</span>
      </div>
      <div class="meta-row">
        <span>Cidade: ${escapeHtml(igreja.cidade)}</span>
        <span>Membros: ${membros}</span>
        <span>Lideres: ${lideres}</span>
      </div>
    `;
    container.appendChild(item);
  });
}

function renderAtividades(data) {
  const list = document.getElementById("atividadesRecentes");
  list.innerHTML = "";
  const atividades = Array.isArray(data?.atividades) ? data.atividades : [];
  if (!atividades.length) {
    const item = document.createElement("li");
    item.textContent = "Sem atividades recentes.";
    list.appendChild(item);
    return;
  }
  atividades.forEach((atividade) => {
    const item = document.createElement("li");
    item.innerHTML = `<time>${formatDateTime(atividade.data)}</time><p>${escapeHtml(atividade.descricao)}</p>`;
    list.appendChild(item);
  });
}

function renderAlertas(data) {
  const list = document.getElementById("alertasImportantes");
  list.innerHTML = "";
  const alertas = Array.isArray(data?.alertas) ? data.alertas : [];
  if (!alertas.length) {
    const item = document.createElement("li");
    item.textContent = "Sem alertas no momento.";
    list.appendChild(item);
    return;
  }
  alertas.forEach((alerta) => {
    const item = document.createElement("li");
    item.className = String(alerta.tipo).toLowerCase() === "urgente" ? "alert-urgente" : "";
    item.innerHTML = `<span class="alert-type">${escapeHtml(alerta.tipo)}</span><p>${escapeHtml(alerta.mensagem)}</p>`;
    list.appendChild(item);
  });
}

function renderBirthdays(payload) {
  const list = document.getElementById("birthdayList");
  document.getElementById("birthdayUpcomingCount").textContent = payload.upcoming30;
  document.getElementById("birthdayTodayCount").textContent = payload.today;
  list.innerHTML = "";

  if (!payload.items.length) {
    const item = document.createElement("li");
    item.textContent = "Sem aniversariantes cadastrados.";
    list.appendChild(item);
    return;
  }

  payload.items.forEach((person) => {
    const whenLabel = person.inDays === 0 ? "Hoje" : person.inDays === 1 ? "Amanha" : `Em ${person.inDays} dias`;
    const item = document.createElement("li");
    item.innerHTML = `
      <div class="birthday-main">
        <strong>${escapeHtml(person.name)}</strong>
        <small>${escapeHtml(person.role)} - ${escapeHtml(person.church)}</small>
        <small>${formatShortDate(parseLocalDate(person.nextDate))} (${whenLabel})</small>
      </div>
      <span class="birthday-age">${person.nextAge} anos</span>
    `;
    list.appendChild(item);
  });
}

function renderUsersTable(items, filter) {
  const title = filter === "lideres"
    ? "Lista de lideranca (regional e local)"
    : filter === "membros"
      ? "Lista de jovens e cooperadores"
      : "Lista geral de usuarios";

  document.getElementById("usersTableTitle").textContent = title;
  const tbody = document.getElementById("usersTableBody");
  tbody.innerHTML = "";

  const canManageUsers = canManageUsersUI();

  if (!items.length) {
    const row = document.createElement("tr");
    row.innerHTML = '<td colspan="5" class="empty-row">Nenhum usuario cadastrado.</td>';
    tbody.appendChild(row);
    return;
  }

  items.forEach((item) => {
    const row = document.createElement("tr");
    row.innerHTML = `
      <td>${escapeHtml(item.name)}</td>
      <td>${escapeHtml(item.role)}</td>
      <td>${escapeHtml(item.church)}</td>
      <td>${item.age} anos</td>
      <td>
        ${canManageUsers
          ? `<div class="row-actions">
              <button type="button" class="tiny-btn" data-user-action="edit" data-user-id="${item.id}">Editar</button>
              <button type="button" class="tiny-btn danger" data-user-action="delete" data-user-id="${item.id}">Excluir</button>
            </div>`
          : "-"}
      </td>
    `;
    tbody.appendChild(row);
  });
}

function renderChurchesTable(items) {
  const tbody = document.getElementById("churchTableBody");
  tbody.innerHTML = "";

  if (!items.length) {
    const row = document.createElement("tr");
    row.innerHTML = '<td colspan="3" class="empty-row">Nenhuma igreja cadastrada.</td>';
    tbody.appendChild(row);
    return;
  }

  items.forEach((item) => {
    const row = document.createElement("tr");
    row.innerHTML = `
      <td>${escapeHtml(item.name)}</td>
      <td>${escapeHtml(item.city)}</td>
      <td>${escapeHtml(item.user_name || "Sem atribuicao")}</td>
    `;
    tbody.appendChild(row);
  });
}

function renderChurchManageTable(items) {
  const tbody = document.getElementById("churchManageTableBody");
  if (!tbody) return;
  tbody.innerHTML = "";

  if (!items.length) {
    const row = document.createElement("tr");
    row.innerHTML = '<td colspan="4" class="empty-row">Nenhuma igreja cadastrada.</td>';
    tbody.appendChild(row);
    return;
  }

  items.forEach((item) => {
    const row = document.createElement("tr");
    row.innerHTML = `
      <td>${escapeHtml(item.name)}</td>
      <td>${escapeHtml(item.city)}</td>
      <td>${escapeHtml(item.user_name || "Sem atribuicao")}</td>
      <td>
        <div class="row-actions">
          <button type="button" class="tiny-btn" data-church-manage-action="edit" data-church-manage-id="${item.id}">Editar</button>
          <button type="button" class="tiny-btn" data-church-manage-action="assign" data-church-manage-id="${item.id}">Atribuir</button>
          <button type="button" class="tiny-btn danger" data-church-manage-action="delete" data-church-manage-id="${item.id}">Excluir</button>
        </div>
      </td>
    `;
    tbody.appendChild(row);
  });
}

function renderYouthSummary(summary) {
  document.getElementById("youthTotal").textContent = summary.total;
  document.getElementById("youthActive").textContent = summary.ativos;
  document.getElementById("youthCooperator").textContent = summary.cooperadores;
  document.getElementById("youthInactive").textContent = summary.afastados;
}

function renderYouthTable(items, filter) {
  const title = filter === "ativos" ? "Lista de jovens ativos" : filter === "cooperadores" ? "Lista de jovens cooperadores" : "Lista geral de jovens";
  document.getElementById("youthTableTitle").textContent = title;
  const tbody = document.getElementById("youthTableBody");
  tbody.innerHTML = "";

  const canManageYouths = canManageYouthsUI();

  if (!items.length) {
    const row = document.createElement("tr");
    row.innerHTML = '<td colspan="6" class="empty-row">Nenhum jovem cadastrado.</td>';
    tbody.appendChild(row);
    return;
  }

  items.forEach((item) => {
    const row = document.createElement("tr");
    row.innerHTML = `
      <td>${escapeHtml(item.name)}</td>
      <td>${escapeHtml(item.status)}</td>
      <td>${item.cooperator ? "Sim" : "Nao"}</td>
      <td>${escapeHtml(item.church)}</td>
      <td>${item.age} anos</td>
      <td>
        ${canManageYouths
          ? `<div class="row-actions">
              <button type="button" class="tiny-btn" data-youth-action="edit" data-youth-id="${item.id}">Editar</button>
              <button type="button" class="tiny-btn danger" data-youth-action="delete" data-youth-id="${item.id}">Excluir</button>
            </div>`
          : "-"}
      </td>
    `;
    tbody.appendChild(row);
  });
}

function resetUserEditMode() {
  document.getElementById("userEditId").value = "";
  document.getElementById("userSubmitBtn").textContent = "Cadastrar usuario";
  document.getElementById("userCancelEdit").hidden = true;
  syncScopedChurchFormsUI();
}

function enableUserEditMode(item) {
  document.getElementById("userEditId").value = String(item.id);
  document.getElementById("userName").value = item.name;
  document.getElementById("userBirthDate").value = item.birthDate;
  document.getElementById("userRole").value = item.role;
  document.getElementById("userChurch").value = item.church;
  document.getElementById("userSubmitBtn").textContent = "Salvar alteracoes";
  document.getElementById("userCancelEdit").hidden = false;
  syncScopedChurchFormsUI();
  setUserSubtab("cadastro");
}

function resetYouthEditMode() {
  document.getElementById("youthEditId").value = "";
  document.getElementById("youthSubmitBtn").textContent = "Cadastrar jovem";
  document.getElementById("youthCancelEdit").hidden = true;
  syncScopedChurchFormsUI();
}

function enableYouthEditMode(item) {
  document.getElementById("youthEditId").value = String(item.id);
  document.getElementById("youthName").value = item.name;
  document.getElementById("youthBirthDate").value = item.birthDate;
  document.getElementById("youthStatus").value = item.status;
  document.getElementById("youthCooperator").checked = Boolean(item.cooperator);
  document.getElementById("youthChurch").value = item.church;
  document.getElementById("youthSubmitBtn").textContent = "Salvar alteracoes";
  document.getElementById("youthCancelEdit").hidden = false;
  syncScopedChurchFormsUI();
  setYouthSubtab("cadastro");
}

function resetChurchEditMode() {
  document.getElementById("churchEditId").value = "";
  document.getElementById("churchSubmitBtn").textContent = "Cadastrar Igreja";
  document.getElementById("churchCancelEdit").hidden = true;
}

function enableChurchEditMode(item) {
  document.getElementById("churchEditId").value = String(item.id);
  document.getElementById("churchName").value = item.name;
  document.getElementById("churchCity").value = item.city;
  document.getElementById("churchSubmitBtn").textContent = "Salvar alteracoes";
  document.getElementById("churchCancelEdit").hidden = false;
  setChurchSubtab("cadastro");
}

function resetEventEditMode() {
  document.getElementById("eventEditId").value = "";
  document.getElementById("eventSubmitBtn").textContent = "Criar evento";
  document.getElementById("eventCancelEdit").hidden = true;
}

function getEventFormatLabel(item) {
  return item.eventFormat || "Presencial";
}

function isOnlineEvent(item) {
  return getEventFormatLabel(item) === "Online";
}

function getEventVenueLabel(item) {
  if (isOnlineEvent(item)) {
    return item.onlinePlatform || "Evento online";
  }
  return item.venueName || item.church || "Sem local informado";
}

function getEventAccessLabel(item) {
  if (isOnlineEvent(item)) {
    return item.onlineLink || "";
  }
  return item.mapLink || "";
}

function getEventResponsibleLabel(item) {
  return item.scope === "Local"
    ? (item.church || "-")
    : `Coordenacao ${String(item.scope || "").toLowerCase()}`;
}

function enableEventEditMode(item) {
  document.getElementById("eventEditId").value = String(item.id);
  document.getElementById("eventTitle").value = item.title || "";
  document.getElementById("eventDate").value = item.eventDate || "";
  document.getElementById("eventTime").value = item.eventTime || "";
  document.getElementById("eventScope").value = item.scope || "Nacional";
  document.getElementById("eventFormat").value = getEventFormatLabel(item);
  syncEventFormUI();
  document.getElementById("eventChurch").value = item.church || "";
  document.getElementById("eventVenueName").value = item.venueName || "";
  document.getElementById("eventVenueAddress").value = item.venueAddress || "";
  document.getElementById("eventMapLink").value = item.mapLink || "";
  document.getElementById("eventOnlinePlatform").value = item.onlinePlatform || "Google Meet";
  document.getElementById("eventOnlineLink").value = item.onlineLink || "";
  document.getElementById("eventSubmitBtn").textContent = "Salvar alteracoes";
  document.getElementById("eventCancelEdit").hidden = false;
  setActiveMainTab("agenda");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function closeEventDetailsModal() {
  const modal = document.getElementById("eventDetailsModal");
  if (modal) modal.hidden = true;
  selectedEventId = null;
}

async function deleteEvent(eventId) {
  const agendaEvent = eventsCache.find((item) => item.id === Number(eventId));
  if (!agendaEvent) {
    throw new Error("Evento nao encontrado.");
  }

  const confirmed = window.confirm(`Excluir o evento "${agendaEvent.title}"?`);
  if (!confirmed) return false;

  await apiPost(`/api/events/${agendaEvent.id}`, {}, "DELETE");

  if (String(document.getElementById("eventEditId").value) === String(agendaEvent.id)) {
    document.getElementById("eventForm").reset();
    resetEventEditMode();
    syncEventFormUI();
  }

  if (Number(selectedEventId) === agendaEvent.id) {
    closeEventDetailsModal();
  }

  await refreshEvents();
  await refreshPresences();
  await refreshPresenceSummary();
  await refreshReports();
  return true;
}

function openEventDetailsModal(eventId) {
  const item = eventsCache.find((event) => event.id === Number(eventId));
  if (!item) return;

  const onlineEvent = isOnlineEvent(item);
  const addressField = document.getElementById("eventDetailsAddressField");
  const accessLabel = document.getElementById("eventDetailsAccessLabel");
  selectedEventId = item.id;
  document.getElementById("eventDetailsTitle").textContent = item.title || "Evento";
  document.getElementById("eventDetailsMeta").textContent = item.scope || "Agenda";
  document.getElementById("eventDetailsDateTime").textContent = `${formatShortDate(new Date(item.eventDate))}${item.eventTime ? ` às ${item.eventTime}` : ""}`;
  document.getElementById("eventDetailsResponsible").textContent = getEventResponsibleLabel(item);
  document.getElementById("eventDetailsFormat").textContent = getEventFormatLabel(item);
  document.getElementById("eventDetailsVenue").textContent = getEventVenueLabel(item);
  addressField.hidden = onlineEvent;
  accessLabel.textContent = onlineEvent ? "Link de acesso" : "Mapa / Link de acesso";
  document.getElementById("eventDetailsAddress").textContent = item.venueAddress || "-";

  const mapWrap = document.getElementById("eventDetailsMapWrap");
  if (onlineEvent && item.onlineLink) {
    mapWrap.innerHTML = `<a href="${escapeHtml(item.onlineLink)}" target="_blank" rel="noopener noreferrer">Abrir link do evento</a>`;
  } else if (item.mapLink) {
    mapWrap.innerHTML = `<a href="${escapeHtml(item.mapLink)}" target="_blank" rel="noopener noreferrer">Abrir no Google Maps</a>`;
  } else {
    mapWrap.textContent = onlineEvent ? "Link nao informado" : "Nao informado";
  }

  document.getElementById("eventDetailsModal").hidden = false;
}

function renderEventsTable(items) {
  const tbody = document.getElementById("eventsTableBody");
  tbody.innerHTML = "";
  if (!items.length) {
    const row = document.createElement("tr");
    row.innerHTML = '<td colspan="7" class="empty-row">Nenhum evento cadastrado.</td>';
    tbody.appendChild(row);
    return;
  }
  items.forEach((item) => {
    const relationLabel = getEventResponsibleLabel(item);
    const dateLabel = formatShortDate(new Date(item.eventDate));
    const venueLabel = getEventVenueLabel(item);
    const accessLabel = getEventAccessLabel(item);
    const row = document.createElement("tr");
      row.innerHTML = `
        <td>${escapeHtml(item.title)}</td>
        <td>${escapeHtml(item.scope)}<br /><small>${escapeHtml(getEventFormatLabel(item))}</small></td>
        <td>${escapeHtml(dateLabel)}</td>
      <td>${escapeHtml(item.eventTime || "-")}</td>
      <td>
        <div class="finance-cell-meta">
          <strong>${escapeHtml(venueLabel || "-")}</strong>
          <small>${escapeHtml(isOnlineEvent(item) ? "Evento online" : (item.venueAddress || "-"))}${accessLabel ? ` | <a href="${escapeHtml(accessLabel)}" target="_blank" rel="noopener noreferrer">${isOnlineEvent(item) ? "Acessar" : "Mapa"}</a>` : ""}</small>
        </div>
      </td>
      <td>${escapeHtml(relationLabel)}</td>
        <td>
          <div class="row-actions">
            <button type="button" class="tiny-btn" data-event-action="details" data-event-id="${item.id}">Ver</button>
            <button type="button" class="tiny-btn" data-event-action="edit" data-event-id="${item.id}">Editar</button>
            <button type="button" class="tiny-btn danger" data-event-action="delete" data-event-id="${item.id}">Excluir</button>
          </div>
        </td>
      `;
      tbody.appendChild(row);
  });
}

function sameDay(dateA, dateB) {
  return dateA.getFullYear() === dateB.getFullYear()
    && dateA.getMonth() === dateB.getMonth()
    && dateA.getDate() === dateB.getDate();
}

function formatAgendaMonth(dateObj) {
  return new Intl.DateTimeFormat("pt-BR", {
    month: "long",
    year: "numeric"
  }).format(dateObj);
}

function isSameAgendaMonth(dateValue, cursor = agendaMonthCursor) {
  const dateObj = new Date(dateValue);
  return dateObj.getFullYear() === cursor.getFullYear()
    && dateObj.getMonth() === cursor.getMonth();
}

function getAgendaMonthEvents(items = eventsCache) {
  return (Array.isArray(items) ? items : []).filter((item) => isSameAgendaMonth(item.eventDate));
}

function openAgendaDayModal(dateObj, items) {
  const modal = document.getElementById("agendaDayModal");
  const title = document.getElementById("agendaDayModalTitle");
  const list = document.getElementById("agendaDayModalList");
  if (!modal || !title || !list) return;

  title.textContent = `Eventos de ${formatShortDate(dateObj)}`;
  list.innerHTML = "";

  items.forEach((item) => {
    const responsibleLabel = getEventResponsibleLabel(item);
    const placeLabel = getEventVenueLabel(item);
    const card = document.createElement("button");
    card.type = "button";
    card.className = `agenda-day-modal-item agenda-event agenda-event-${normalizeRole(item.scope)}`;
    card.innerHTML = `
      <span class="agenda-day-modal-time">${escapeHtml(item.eventTime || "Sem horario")}</span>
      <strong class="agenda-day-modal-title">${escapeHtml(item.title)}</strong>
      <small class="agenda-day-modal-meta">${escapeHtml(item.scope || "Sem tipo")} | ${escapeHtml(getEventFormatLabel(item))}</small>
      <small class="agenda-day-modal-meta">Responsavel: ${escapeHtml(responsibleLabel)}</small>
      <small class="agenda-day-modal-meta">${escapeHtml(isOnlineEvent(item) ? "Acesso" : "Local")}: ${escapeHtml(placeLabel)}</small>
    `;
    card.addEventListener("click", () => {
      closeAgendaDayModal();
      openEventDetailsModal(item.id);
    });
    list.appendChild(card);
  });

  modal.hidden = false;
}

function renderAgendaCalendar(items) {
  const monthLabel = document.getElementById("agendaMonthLabel");
  const grid = document.getElementById("agendaCalendarGrid");
  if (!monthLabel || !grid) return;

  const cursor = new Date(agendaMonthCursor.getFullYear(), agendaMonthCursor.getMonth(), 1);
  monthLabel.textContent = formatAgendaMonth(cursor);
  grid.innerHTML = "";

  const firstWeekDay = cursor.getDay();
  const daysInMonth = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
  const today = new Date();
  const normalizedItems = getAgendaMonthEvents(items);

  for (let offset = 0; offset < firstWeekDay; offset += 1) {
    const emptyCell = document.createElement("div");
    emptyCell.className = "agenda-day agenda-day-empty";
    grid.appendChild(emptyCell);
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    const dateObj = new Date(cursor.getFullYear(), cursor.getMonth(), day);
    const isoDate = dateObj.toISOString().slice(0, 10);
    const dayEvents = normalizedItems.filter((item) => item.eventDate === isoDate);

    const cell = document.createElement("div");
    cell.className = "agenda-day";
    if (sameDay(dateObj, today)) {
      cell.classList.add("agenda-day-today");
    }

    const dayHeader = document.createElement("div");
    dayHeader.className = "agenda-day-number";
    dayHeader.textContent = String(day);
    cell.appendChild(dayHeader);

    if (!dayEvents.length) {
      const emptyText = document.createElement("small");
      emptyText.className = "agenda-day-empty-text";
      emptyText.textContent = "Sem eventos";
      cell.appendChild(emptyText);
      } else {
        const visibleEvents = dayEvents.slice(0, 2);
        const hiddenEvents = dayEvents.slice(2);

        visibleEvents.forEach((item) => {
          const badge = document.createElement("button");
          badge.type = "button";
          badge.className = `agenda-event agenda-event-${normalizeRole(item.scope)}`;
          badge.title = [item.title, item.scope, dateObj.toLocaleDateString("pt-BR"), item.eventTime || "", item.venueName || item.church || ""]
            .filter(Boolean)
          .join(" | ");
        badge.innerHTML = `${item.eventTime ? `<span class="agenda-event-time">${escapeHtml(item.eventTime)}</span>` : ""}${escapeHtml(item.title)}`;
          badge.addEventListener("click", () => openEventDetailsModal(item.id));
          cell.appendChild(badge);
        });

        if (hiddenEvents.length) {
          const moreButton = document.createElement("button");
          moreButton.type = "button";
          moreButton.className = "agenda-day-more";
          moreButton.textContent = `Ver mais (${hiddenEvents.length})`;
          moreButton.addEventListener("click", () => openAgendaDayModal(dateObj, dayEvents));

          cell.appendChild(moreButton);
        }
      }

      grid.appendChild(cell);
    }
  }

function shiftAgendaMonth(delta) {
  agendaMonthCursor = new Date(agendaMonthCursor.getFullYear(), agendaMonthCursor.getMonth() + delta, 1);
  renderEventsTable(getAgendaMonthEvents(eventsCache));
  renderAgendaCalendar(eventsCache);
}

function renderPresencesTable(items) {
  const tbody = document.getElementById("presenceTableBody");
  tbody.innerHTML = "";
  if (!items.length) {
    const row = document.createElement("tr");
    row.innerHTML = '<td colspan="4" class="empty-row">Sem registros de presenca.</td>';
    tbody.appendChild(row);
    return;
  }
  items.forEach((item) => {
    const row = document.createElement("tr");
    row.innerHTML = `<td>${escapeHtml(item.eventTitle)}</td><td>${escapeHtml(item.church)}</td><td>${escapeHtml(item.status)}</td><td>${escapeHtml(item.note || "-")}</td>`;
    tbody.appendChild(row);
  });
}

function canAutoAssignLocalEventChurch() {
  const role = normalizeRole(currentUser?.role);
  return role === "presidente local" || role === "vice-presidente" || role === "secretario local";
}

function syncEventFormUI() {
  const scopeSelect = document.getElementById("eventScope");
  const formatSelect = document.getElementById("eventFormat");
  const churchField = document.getElementById("eventChurchField");
  const churchSelect = document.getElementById("eventChurch");
  const churchHint = document.getElementById("eventChurchHint");
  const venueNameField = document.getElementById("eventVenueNameField");
  const venueAddressField = document.getElementById("eventVenueAddressField");
  const mapLinkField = document.getElementById("eventMapLinkField");
  const venueNameInput = document.getElementById("eventVenueName");
  const venueAddressInput = document.getElementById("eventVenueAddress");
  const onlinePlatformField = document.getElementById("eventOnlinePlatformField");
  const onlinePlatformSelect = document.getElementById("eventOnlinePlatform");
  const onlineLinkField = document.getElementById("eventOnlineLinkField");
  const onlineLinkInput = document.getElementById("eventOnlineLink");
  if (!scopeSelect || !formatSelect || !churchField || !churchSelect || !churchHint) return;

  const isLocal = scopeSelect.value === "Local";
  const isOnline = formatSelect.value === "Online";
  const canAutoAssign = isLocal && canAutoAssignLocalEventChurch() && Boolean(currentUser?.church);

  churchField.hidden = !isLocal;
  churchSelect.required = isLocal && !canAutoAssign;
  churchSelect.disabled = !isLocal || canAutoAssign;

  if (venueNameField && venueAddressField && mapLinkField && venueNameInput && venueAddressInput) {
    venueNameField.hidden = isOnline;
    venueAddressField.hidden = isOnline;
    mapLinkField.hidden = isOnline;
    venueNameInput.required = !isOnline;
    venueAddressInput.required = !isOnline;
  }

  if (onlinePlatformField && onlinePlatformSelect && onlineLinkField && onlineLinkInput) {
    onlinePlatformField.hidden = !isOnline;
    onlineLinkField.hidden = !isOnline;
    onlinePlatformSelect.required = isOnline;
    onlineLinkInput.required = false;
  }

  if (!isLocal) {
    churchSelect.value = "";
    churchHint.textContent = "";
  } else if (canAutoAssign) {
    churchSelect.value = currentUser.church;
    churchHint.textContent = `Evento local vinculado automaticamente a ${currentUser.church}.`;
  } else {
    churchHint.textContent = "Selecione a igreja responsavel apenas para evento local.";
  }
}

function renderPresenceSummary(summary) {
  document.getElementById("presenceParticipou").textContent = summary.participou;
  document.getElementById("presenceRepresentante").textContent = summary.representante;
  document.getElementById("presenceJustificou").textContent = summary.justificou;
}

function renderTasksTable(items) {
  const tbody = document.getElementById("tasksTableBody");
  tbody.innerHTML = "";

  if (!items.length) {
    const row = document.createElement("tr");
    row.innerHTML = '<td colspan="5" class="empty-row">Sem tarefas para o perfil atual.</td>';
    tbody.appendChild(row);
    return;
  }

  items.forEach((item) => {
    const row = document.createElement("tr");
    row.innerHTML = `
      <td>${escapeHtml(item.title)}</td>
      <td>${escapeHtml(item.priority)}</td>
      <td>${formatShortDate(new Date(item.dueDate))}</td>
      <td>
        <select class="task-status-select" data-task-id="${item.id}">
          <option value="Pendente" ${item.status === "Pendente" ? "selected" : ""}>Pendente</option>
          <option value="Em andamento" ${item.status === "Em andamento" ? "selected" : ""}>Em andamento</option>
          <option value="Concluida" ${item.status === "Concluida" ? "selected" : ""}>Concluida</option>
        </select>
      </td>
      <td>${item.targetScope === "todas" ? "Todas as igrejas" : escapeHtml(item.targetChurch)}</td>
    `;
    tbody.appendChild(row);
  });

  document.querySelectorAll(".task-status-select").forEach((select) => {
    select.addEventListener("change", async (event) => {
      const taskId = event.target.dataset.taskId;
      const status = event.target.value;
      await apiPost(`/api/tasks/${taskId}/status`, { status }, "PATCH");
      await refreshTasks();
      await refreshReports();
    });
  });
}

function financeTagClass(value) {
  return normalizeRole(String(value || "").replaceAll(" ", "-"));
}

function renderFinanceSummary(items) {
  const entries = Array.isArray(items) ? items : [];
  const incomeEntries = entries.filter((item) => item.type === "Entrada");
  const expenseEntries = entries.filter((item) => item.type === "Saida");
  const income = incomeEntries.reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const expense = expenseEntries.reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const balance = income - expense;

  document.getElementById("financeBalanceValue").textContent = brl(balance);
  document.getElementById("financeIncomeValue").textContent = brl(income);
  document.getElementById("financeExpenseValue").textContent = brl(expense);
  document.getElementById("financeBalanceHint").textContent = `${entries.length} movimentacoes registradas`;
  document.getElementById("financeIncomeHint").textContent = `${incomeEntries.length} lancamentos de entrada`;
  document.getElementById("financeExpenseHint").textContent = `${expenseEntries.length} lancamentos de saida`;
}

function renderFinanceTable(items) {
  renderFinanceSummary(items);
  const tbody = document.getElementById("financeTableBody");
  tbody.innerHTML = "";
  if (!items.length) {
    const row = document.createElement("tr");
    row.innerHTML = '<td colspan="6" class="empty-row">Sem movimentacoes para o perfil atual.</td>';
    tbody.appendChild(row);
    return;
  }

  items.forEach((item) => {
    const row = document.createElement("tr");
    const actions = `<td>
      <button type="button" class="action-btn edit-finance-btn" data-id="${item.id}" data-type="${escapeHtml(item.type)}" data-category="${escapeHtml(item.category)}" data-amount="${item.amount}" data-scope="${escapeHtml(item.scope)}" data-church="${escapeHtml(item.church === 'Regional' ? '' : item.church)}" data-reference="${escapeHtml(item.reference)}" data-date="${escapeHtml(item.date)}" data-note="${escapeHtml(item.note)}">Editar</button>
    </td>`;
    row.innerHTML = `
      <td><span class="finance-tag ${financeTagClass(item.type)}">${escapeHtml(item.type)}</span></td>
      <td>
        <div class="finance-cell-meta">
          <strong>${escapeHtml(item.category)}</strong>
          <small>${escapeHtml(item.reference || "Sem referencia")}</small>
        </div>
      </td>
      <td>${brl(item.amount)}</td>
      <td>
        <div class="finance-cell-meta">
          <strong>${escapeHtml(item.scope)}</strong>
          <small>${item.scope === "Igreja" ? escapeHtml(item.church) : "Caixa regional"}</small>
        </div>
      </td>
      <td>
        <div class="finance-cell-meta">
          <strong>${formatShortDate(new Date(item.date))}</strong>
          <small>${escapeHtml(item.note || "Sem observacao")}</small>
        </div>
      </td>
      ${actions}
    `;
    tbody.appendChild(row);
  });

  document.querySelectorAll(".edit-finance-btn").forEach((btn) => {
    btn.addEventListener("click", () => openEditFinanceModal(btn));
  });
}

function renderFeeData(payload) {
  const canManageRegionalFee = canManageRegionalFinanceUI();
  const payments = Array.isArray(payload.payments) ? payload.payments : [];
  const paidTotal = payments.reduce((sum, item) => sum + Number(item.paidAmount || 0), 0);
  const pendingTotal = payments.reduce((sum, item) => sum + Math.max(Number(item.dueAmount || 0) - Number(item.paidAmount || 0), 0), 0);

  document.getElementById("feeMonthlyValue").value = payload.monthlyValue || "";
  document.getElementById("feeDueAmount").value = payload.monthlyValue || "";
  document.getElementById("financeFeeValue").textContent = brl(payload.monthlyValue || 0);
  document.getElementById("financeFeeHint").textContent = canManageRegionalFee
    ? (payload.monthlyValue ? "Taxa mensal configurada" : "Nenhuma taxa definida")
    : "Apenas cargos acima podem alterar a taxa regional.";
  document.getElementById("feeRegisteredCount").textContent = String(payments.filter((item) => item.id).length);
  document.getElementById("feePaidTotal").textContent = brl(paidTotal);
  document.getElementById("feePendingTotal").textContent = brl(pendingTotal);

  const feeSettingForm = document.getElementById("feeSettingForm");
  const feePaymentForm = document.getElementById("feePaymentForm");
  const feeSettingMessage = document.getElementById("feeSettingMessage");
  if (feeSettingForm) {
    Array.from(feeSettingForm.elements).forEach((field) => {
      field.disabled = !canManageRegionalFee;
    });
  }
  if (feeSettingMessage && !canManageRegionalFee) {
    feeSettingMessage.textContent = "Apenas cargos acima podem alterar a taxa regional.";
    feeSettingMessage.style.color = "#a15c00";
    feeSettingMessage.dataset.locked = "true";
  } else if (feeSettingMessage && feeSettingMessage.dataset.locked === "true") {
    feeSettingMessage.textContent = "";
    feeSettingMessage.style.color = "";
    delete feeSettingMessage.dataset.locked;
  }
  if (feePaymentForm) {
    Array.from(feePaymentForm.elements).forEach((field) => {
      field.disabled = !canManageRegionalFee;
    });
  }

  const tbody = document.getElementById("feePaymentsTableBody");
  tbody.innerHTML = "";

  if (!payments.length) {
    const row = document.createElement("tr");
    row.innerHTML = '<td colspan="7" class="empty-row">Sem pagamentos registrados.</td>';
    tbody.appendChild(row);
    return;
  }

  payments.forEach((item) => {
    const row = document.createElement("tr");
    const canEdit = canManageRegionalFee && !!item.id;
    const statusLabel = item.isAutoCharge ? `${item.status} (cobranca)` : item.status;
    const actions = canEdit
      ? `<td><button type="button" class="action-btn edit-fee-btn" data-id="${item.id}" data-church="${escapeHtml(item.church)}" data-competence="${escapeHtml(item.competence)}" data-due="${item.dueAmount}" data-paid="${item.paidAmount}" data-status="${escapeHtml(item.status)}" data-date="${escapeHtml(item.paidDate || "")}">Editar</button></td>`
      : '<td>-</td>';
    row.innerHTML = `
      <td>${escapeHtml(item.church)}</td>
      <td>${escapeHtml(item.competence)}</td>
      <td>${brl(item.dueAmount)}</td>
      <td>${brl(item.paidAmount)}</td>
      <td><span class="finance-tag ${financeTagClass(item.status)}">${escapeHtml(statusLabel)}</span></td>
      <td>${item.paidDate ? formatShortDate(new Date(item.paidDate)) : '-'}</td>
      ${actions}
    `;
    tbody.appendChild(row);
  });

  document.querySelectorAll(".edit-fee-btn").forEach((btn) => {
    btn.addEventListener("click", () => openEditFeeModal(btn));
  });
}

function renderReportList(targetId, items, emptyMessage) {
  const list = document.getElementById(targetId);
  list.innerHTML = "";

  if (!items.length) {
    const item = document.createElement("li");
    item.textContent = emptyMessage;
    list.appendChild(item);
    return;
  }

  items.forEach((line) => {
    const item = document.createElement("li");
    item.textContent = line;
    list.appendChild(item);
  });
}

function renderReportQuickFacts(items) {
  const container = document.getElementById("reportQuickFacts");
  container.innerHTML = "";

  items.forEach((item) => {
    const card = document.createElement("div");
    card.className = "report-fact-card";
    card.innerHTML = `
      <p>${escapeHtml(item.label)}</p>
      <strong>${escapeHtml(item.value)}</strong>
      <small>${escapeHtml(item.detail)}</small>
    `;
    container.appendChild(card);
  });
}

function renderReportDiagnostics(items) {
  const container = document.getElementById("reportDiagnostics");
  container.innerHTML = "";

  items.forEach((item) => {
    const card = document.createElement("article");
    const progressValue = Math.max(6, Math.min(100, Number(item.score || 0)));
    card.className = "report-diagnostic-card";
    card.innerHTML = `
      <div class="report-diagnostic-head">
        <strong>${escapeHtml(item.title)}</strong>
        <span class="status-pill ${statusClass(item.status)}">${escapeHtml(item.status)}</span>
      </div>
      <div class="report-diagnostic-metric">${escapeHtml(item.metric)}</div>
      <div class="report-progress">
        <span style="width:${progressValue}%"></span>
      </div>
      <p>${escapeHtml(item.primary)}</p>
      <small>${escapeHtml(item.secondary)}</small>
    `;
    container.appendChild(card);
  });
}

function renderReports(summary) {
  document.getElementById("reportParticipationRate").textContent = `${summary.events.participationRate}%`;
  document.getElementById("reportTaskRate").textContent = `${summary.tasks.executionRate}%`;
  document.getElementById("reportBalance").textContent = brl(summary.finance.balance);
  document.getElementById("reportActiveYouths").textContent = summary.members.activeYouths;
  document.getElementById("reportScopeLabel").textContent = summary.scopeLabel || "Resumo consolidado";
  document.getElementById("reportGeneratedAt").textContent = summary.generatedAt
    ? `Atualizado em ${formatDateTime(summary.generatedAt)}`
    : "Atualizacao pendente.";
  document.getElementById("reportOverallScore").textContent = `${summary.overview?.score || 0}%`;
  document.getElementById("reportOverallStatus").textContent = summary.overview?.status || "Atencao";
  document.getElementById("reportOverallStatus").className = `status-pill ${statusClass(summary.overview?.status || "Atencao")}`;
  document.getElementById("reportExecutiveSummary").textContent = summary.overview?.summary || "Sem resumo executivo disponivel.";

  renderReportQuickFacts(summary.quickFacts || []);
  renderReportDiagnostics(summary.diagnostics || []);
  renderReportList("reportHighlights", summary.highlights || [
    `Participacoes em eventos registradas: ${summary.events.totalParticipations}`,
    `Tarefas concluidas: ${summary.tasks.done} de ${summary.tasks.total}`,
    `Entradas: ${brl(summary.finance.income)} | Saidas: ${brl(summary.finance.expense)}`,
    `Jovens ativos: ${summary.members.activeYouths} de ${summary.members.totalYouths}`
  ], "Sem destaques disponiveis.");
  renderReportList("reportRecommendations", summary.recommendations || [], "Nenhuma recomendacao no momento.");
}

async function downloadReportPdf() {
  const button = document.getElementById("exportReportPdfBtn");
  const status = document.getElementById("reportExportStatus");
  const originalLabel = button.textContent;

  button.disabled = true;
  button.textContent = "Gerando PDF...";
  status.textContent = "Preparando arquivo...";

  try {
    const response = await fetch("/api/reports/export.pdf", {
      headers: getAuthHeaders(false)
    });

    if (response.status === 401) {
      lockApp();
      throw new Error("Sessao expirada. Faca login novamente.");
    }

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "Erro ao exportar relatorio em PDF.");
    }

    const blob = await response.blob();
    const contentDisposition = response.headers.get("Content-Disposition") || "";
    const filenameMatch = contentDisposition.match(/filename=\"?([^"]+)\"?/i);
    const filename = filenameMatch?.[1] || "relatorio-gfq.pdf";
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);

    status.textContent = `PDF gerado em ${formatDateTime(new Date().toISOString())}.`;
  } finally {
    button.disabled = false;
    button.textContent = originalLabel;
  }
}

function renderAdminAccounts(items) {
  const tbody = document.getElementById("adminAccountsTableBody");
  tbody.innerHTML = "";

  if (!items.length) {
    const row = document.createElement("tr");
    row.innerHTML = '<td colspan="5" class="empty-row">Nenhuma conta cadastrada.</td>';
    tbody.appendChild(row);
    return;
  }

  items.forEach((item) => {
    const row = document.createElement("tr");
    row.innerHTML = `
      <td>${escapeHtml(item.name)}</td>
      <td>${escapeHtml(item.email)}</td>
      <td>${escapeHtml(item.role)}</td>
      <td>${escapeHtml(item.church)}</td>
      <td>
        <button type="button" class="tiny-btn danger" data-admin-account-action="delete" data-admin-account-id="${item.id}" data-admin-account-name="${escapeHtml(item.name)}">Excluir</button>
      </td>
    `;
    tbody.appendChild(row);
  });
}

function renderAdminLogs(items) {
  const tbody = document.getElementById("adminLogsTableBody");
  if (!tbody) return;
  tbody.innerHTML = "";

  if (!items.length) {
    const row = document.createElement("tr");
    row.innerHTML = '<td colspan="3" class="empty-row">Nenhum erro registrado.</td>';
    tbody.appendChild(row);
    return;
  }

  items.forEach((item) => {
    const row = document.createElement("tr");
    row.innerHTML = `<td>${escapeHtml(item.church)}</td><td>${escapeHtml(item.message)}</td><td>${formatDateTime(item.createdAt)}</td>`;
    tbody.appendChild(row);
  });
}

function fillAdminAccountOptions() {
  const roleSelect = document.getElementById("adminAccountRole");
  const churchSelect = document.getElementById("adminAccountChurch");
  roleSelect.innerHTML = "";
  churchSelect.innerHTML = "";

  metadata.roles
    .filter((role) => {
      const value = String(role).toLowerCase();
      return value !== "jovem" && value !== "cooperador";
    })
    .forEach((role) => {
    const option = document.createElement("option");
    option.value = role;
    option.textContent = role;
    roleSelect.appendChild(option);
  });

  metadata.churches.forEach((church) => {
    const option = document.createElement("option");
    option.value = church;
    option.textContent = church;
    churchSelect.appendChild(option);
  });
}

function fillInternalSelects() {
  const roleSelect = document.getElementById("userRole");
  const churchSelects = [
    document.getElementById("userChurch"),
    document.getElementById("youthChurch"),
    document.getElementById("eventChurch"),
    document.getElementById("presenceChurch"),
    document.getElementById("taskTargetChurch"),
    document.getElementById("financeChurch"),
    document.getElementById("feeChurch"),
    document.getElementById("editFinanceChurch"),
    document.getElementById("editFeeChurch")
  ];

  roleSelect.innerHTML = "";
  churchSelects.forEach((select) => {
    if (select) select.innerHTML = "";
  });

  metadata.roles.forEach((role) => {
    const option = document.createElement("option");
    option.value = role;
    option.textContent = role;
    roleSelect.appendChild(option);
  });

  metadata.churches.forEach((church) => {
    churchSelects.forEach((select) => {
      if (!select) return;
      const option = document.createElement("option");
      option.value = church;
      option.textContent = church;
      select.appendChild(option);
    });
  });

  syncFinanceScopedUI();
  syncScopedChurchFormsUI();
  syncEventFormUI();
}

function getScopedFormChurchUI() {
  if ((currentUser?.tier || 0) <= 2 && currentUser?.church) {
    return currentUser.church;
  }
  return "";
}

function syncScopedChurchFormsUI() {
  const scopedChurch = getScopedFormChurchUI();
  const scopedSelects = [
    document.getElementById("userChurch"),
    document.getElementById("youthChurch")
  ];

  scopedSelects.forEach((select) => {
    if (!select) return;

    if (scopedChurch) {
      select.value = scopedChurch;
      select.disabled = true;
      return;
    }

    select.disabled = false;
  });
}

function getFinanceScopedChurchUI() {
  if (churchContext) return churchContext;
  if ((currentUser?.tier || 0) <= 2) return currentUser?.church || "";
  return "";
}

function syncFinanceScopedUI() {
  const scopedChurch = getFinanceScopedChurchUI();
  const financeScope = document.getElementById("financeScope");
  const financeChurch = document.getElementById("financeChurch");
  const feeChurch = document.getElementById("feeChurch");
  const editFinanceScope = document.getElementById("editFinanceScope");
  const editFinanceChurch = document.getElementById("editFinanceChurch");
  const editFeeChurch = document.getElementById("editFeeChurch");

  if (financeScope) {
    if (scopedChurch) {
      financeScope.value = "Igreja";
      financeScope.disabled = true;
    } else {
      financeScope.disabled = false;
    }
  }

  if (financeChurch) {
    if (scopedChurch) {
      financeChurch.value = scopedChurch;
    }
    financeChurch.disabled = Boolean(scopedChurch) || financeScope?.value === "Regional";
  }

  if (feeChurch) {
    if (scopedChurch) {
      feeChurch.value = scopedChurch;
    }
    feeChurch.disabled = Boolean(scopedChurch);
  }

  if (editFinanceScope) {
    if (scopedChurch) {
      editFinanceScope.value = "Igreja";
      editFinanceScope.disabled = true;
    } else {
      editFinanceScope.disabled = false;
    }
  }

  if (editFinanceChurch) {
    if (scopedChurch) {
      editFinanceChurch.value = scopedChurch;
    }
    editFinanceChurch.disabled = Boolean(scopedChurch) || editFinanceScope?.value === "Regional";
  }

  if (editFeeChurch && scopedChurch) {
    editFeeChurch.value = scopedChurch;
  }
}

function fillEventOptions() {
  const select = document.getElementById("presenceEvent");
  select.innerHTML = "";
  eventsCache
    .filter((event) => event.requiresPresence !== false)
    .forEach((event) => {
    const option = document.createElement("option");
    option.value = String(event.id);
    option.textContent = `${event.title} (${formatShortDate(new Date(event.eventDate))}${event.eventTime ? ` ${event.eventTime}` : ""})`;
    select.appendChild(option);
  });
}

function renderCurrentUser() {
  const target = document.getElementById("currentUserInfo");
  if (!currentUser) {
    target.textContent = "Nao autenticado";
    syncEventFormUI();
    return;
  }
  const contextLabel = churchContext ? ` | Contexto: ${churchContext}` : "";
  target.textContent = `${currentUser.name} | ${currentUser.role} | ${currentUser.church}${contextLabel}`;
  syncEventFormUI();
}

function fillChurchContextOptions() {
  const select = document.getElementById("churchContextSelect");
  if (!select) return;

  select.innerHTML = '<option value="">Todas as igrejas</option>';
  metadata.churches.forEach((church) => {
    const option = document.createElement("option");
    option.value = church;
    option.textContent = church;
    select.appendChild(option);
  });

  select.value = churchContext;
  const info = document.getElementById("churchContextInfo");
  if (info) {
    info.textContent = churchContext ? `Visualizando: ${churchContext}` : "Visualizando: Todas as igrejas";
  }
}

function applyAccessToUI() {
  const canUseChurchContext = isRegionalLeadershipRole() && canAccessModule("igrejas");

  const contextBox = document.getElementById("churchContextBox");
  if (contextBox) {
    contextBox.hidden = !canUseChurchContext;
  }

  if (!canUseChurchContext && churchContext) {
    churchContext = "";
    localStorage.removeItem("gfq_church_context");
  }

  fillChurchContextOptions();
  applyModulePermissionVisibility();
  syncFinanceScopedUI();
  syncScopedChurchFormsUI();
}

function setActiveMainTab(tabName) {
  document.querySelectorAll(".tab-btn").forEach((button) => {
    button.classList.toggle("active", button.dataset.tab === tabName);
  });
  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === `tab-${tabName}`);
  });
}

function setAdminSubtab(tabName) {
  adminSubtab = tabName;
  const acessos = document.getElementById("admin-acessos");
  const permissoes = document.getElementById("admin-permissoes");
  const logs = document.getElementById("admin-logs");
  document.querySelectorAll("[data-admin-subtab]").forEach((button) => {
    button.classList.toggle("active", button.dataset.adminSubtab === tabName);
  });
  acessos.classList.toggle("active", tabName === "acessos");
  permissoes.classList.toggle("active", tabName === "permissoes");
  logs.classList.toggle("active", tabName === "logs");

  if (tabName === "permissoes") {
    syncAdminPermissionsTab(tabName);
  }

  if (tabName === "logs") {
    refreshAdminLogs().catch(console.error);
  }
}

function setBirthdaySubtab(filter) {
  birthdayFilter = filter;
  document.querySelectorAll("[data-birthday-filter]").forEach((button) => {
    button.classList.toggle("active", button.dataset.birthdayFilter === filter);
  });
  refreshBirthdays().catch(console.error);
}

function setUserSubtab(tabName) {
  userSubtab = tabName;
  const form = document.getElementById("userForm");
  const listPanel = document.getElementById("usersListPanel");
  document.querySelectorAll("[data-user-subtab]").forEach((button) => {
    button.classList.toggle("active", button.dataset.userSubtab === tabName);
  });
  if (tabName === "cadastro") {
    form.classList.add("active");
    listPanel.classList.remove("active");
  } else {
    form.classList.remove("active");
    listPanel.classList.add("active");
    refreshUsersTable().catch(console.error);
  }
}

function setYouthSubtab(tabName) {
  youthSubtab = tabName;
  const form = document.getElementById("youthForm");
  const listPanel = document.getElementById("youthListPanel");
  document.querySelectorAll("[data-youth-subtab]").forEach((button) => {
    button.classList.toggle("active", button.dataset.youthSubtab === tabName);
  });
  if (tabName === "cadastro") {
    form.classList.add("active");
    listPanel.classList.remove("active");
  } else {
    form.classList.remove("active");
    listPanel.classList.add("active");
    refreshYouthTable().catch(console.error);
  }
}

function setGestaoSubtab(tabName) {
  document.querySelectorAll("[data-gestao-subtab]").forEach((button) => {
    button.classList.toggle("active", button.dataset.gestaoSubtab === tabName);
  });
  document.querySelectorAll(".gestao-subtab-panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === `gestao-${tabName}`);
  });

  if (tabName === "presenca") {
    fillEventOptions();
    refreshPresences().catch(console.error);
    refreshPresenceSummary().catch(console.error);
  }
}

function setChurchSubtab(tabName) {
  churchSubtab = tabName;
  const form = document.getElementById("churchForm");
  const listPanel = document.getElementById("churchListPanel");
  const managePanel = document.getElementById("churchManagePanel");
  document.querySelectorAll("[data-church-subtab]").forEach((button) => {
    button.classList.toggle("active", button.dataset.churchSubtab === tabName);
  });
  form.classList.toggle("active", tabName === "cadastro");
  listPanel.classList.toggle("active", tabName === "lista");
  managePanel.classList.toggle("active", tabName === "gerenciar");

  if (tabName === "lista" || tabName === "gerenciar") {
    refreshChurchesTable().catch(console.error);
  }
}

function setFinanceSubtab(tabName) {
  financeSubtab = tabName;
  const lancamentosPanel = document.getElementById("finance-lancamentos");
  const taxaPanel = document.getElementById("finance-taxa");

  document.querySelectorAll("[data-finance-main-subtab]").forEach((button) => {
    button.classList.toggle("active", button.dataset.financeMainSubtab === tabName);
  });

  lancamentosPanel.classList.toggle("active", tabName === "lancamentos");
  taxaPanel.classList.toggle("active", tabName === "taxa");

  if (tabName === "lancamentos") {
    setFinanceLancSubtab(financeLancSubtab);
  }
  if (tabName === "taxa") {
    setFeeSubtab(feeSubtab);
    refreshTaxaTable().catch(console.error);
  }
}

function setFinanceLancSubtab(tabName) {
  financeLancSubtab = tabName;
  const cadastroPanel = document.getElementById("finance-lanc-cadastro");
  const historicoPanel = document.getElementById("finance-lanc-historico");

  document.querySelectorAll("[data-finance-lanc-subtab]").forEach((button) => {
    button.classList.toggle("active", button.dataset.financeLancSubtab === tabName);
  });

  cadastroPanel.classList.toggle("active", tabName === "cadastro");
  historicoPanel.classList.toggle("active", tabName === "historico");

  if (tabName === "historico") {
    refreshFinanceTable().catch(console.error);
  }
}

function setFeeSubtab(tabName) {
  feeSubtab = tabName;
  const cadastroPanel = document.getElementById("finance-fee-cadastro");
  const historicoPanel = document.getElementById("finance-fee-historico");

  document.querySelectorAll("[data-fee-subtab]").forEach((button) => {
    button.classList.toggle("active", button.dataset.feeSubtab === tabName);
  });

  cadastroPanel.classList.toggle("active", tabName === "cadastro");
  historicoPanel.classList.toggle("active", tabName === "historico");

  if (tabName === "historico") {
    refreshTaxaTable().catch(console.error);
  }
}

async function refreshDashboard() {
  dashboardData = await apiGet("/api/dashboard");
  renderKPIs(dashboardData);
  renderStatusIgrejas(dashboardData);
  renderAtividades(dashboardData);
  renderAlertas(dashboardData);
}

async function refreshBirthdays() {
  const data = await apiGet(`/api/birthdays?filter=${birthdayFilter}`);
  renderBirthdays(data);
}

async function refreshUsersTable() {
  const filter = userSubtab === "cadastro" ? "todos" : userSubtab;
  const data = await apiGet(`/api/users?group=${filter}`);
  usersCache = data;
  renderUsersTable(data, filter);
}

async function refreshChurchesTable() {
  const data = await apiGet("/api/churches");
  churchesCache = data;
  renderChurchesTable(data);
  renderChurchManageTable(data);
}

async function refreshYouthSummary() {
  const data = await apiGet("/api/youths/summary");
  renderYouthSummary(data);
}

async function refreshYouthTable() {
  const filter = youthSubtab === "cadastro" ? "todos" : youthSubtab;
  const data = await apiGet(`/api/youths?filter=${filter}`);
  youthsCache = data;
  renderYouthTable(data, filter);
}

async function refreshEvents() {
  const data = await apiGet("/api/events");
  eventsCache = data;
  renderEventsTable(getAgendaMonthEvents(data));
  renderAgendaCalendar(data);
  fillEventOptions();
}

async function refreshPresences() {
  const data = await apiGet("/api/presences");
  renderPresencesTable(data);
}

async function refreshPresenceSummary() {
  const data = await apiGet("/api/presences/summary");
  renderPresenceSummary(data);
}

async function refreshTasks() {
  const data = await apiGet("/api/tasks");
  renderTasksTable(data);
}

async function refreshFinanceEntries() {
  const data = await apiGet("/api/finance/entries");
  renderFinanceTable(data);
}

async function refreshRegionalFee() {
  const data = await apiGet("/api/finance/regional-fee");
  renderFeeData(data);
}

async function refreshFinanceTable() {
  const data = await apiGet("/api/finance/entries");
  renderFinanceTable(data);
}

async function refreshTaxaTable() {
  const data = await apiGet("/api/finance/regional-fee");
  renderFeeData(data);
}

function openEditFinanceModal(btn) {
  const modal = document.getElementById("editFinanceModal");
  document.getElementById("editFinanceType").value = btn.dataset.type;
  document.getElementById("editFinanceCategory").value = btn.dataset.category;
  document.getElementById("editFinanceAmount").value = btn.dataset.amount;
  document.getElementById("editFinanceScope").value = btn.dataset.scope;
  document.getElementById("editFinanceChurch").value = btn.dataset.church;
  document.getElementById("editFinanceReference").value = btn.dataset.reference;
  document.getElementById("editFinanceDate").value = btn.dataset.date;
  document.getElementById("editFinanceNote").value = btn.dataset.note;
  
  const entryId = btn.dataset.id;
  document.getElementById("editFinanceForm").dataset.entryId = entryId;
  document.getElementById("editFinanceDeleteBtn").onclick = async () => {
    if (confirm("Deletar este lancamento?")) {
      await deleteFinanceEntry(entryId);
    }
  };

  syncFinanceScopedUI();
  
  modal.hidden = false;
}

function openEditFeeModal(btn) {
  const modal = document.getElementById("editFeeModal");
  document.getElementById("editFeeChurch").value = btn.dataset.church;
  document.getElementById("editFeeCompetence").value = btn.dataset.competence;
  document.getElementById("editFeeDueAmount").value = btn.dataset.due;
  document.getElementById("editFeePaidAmount").value = btn.dataset.paid;
  document.getElementById("editFeeStatus").value = btn.dataset.status;
  document.getElementById("editFeePaidDate").value = btn.dataset.date;
  
  const paymentId = btn.dataset.id;
  document.getElementById("editFeeForm").dataset.paymentId = paymentId;
  document.getElementById("editFeeDeleteBtn").onclick = async () => {
    if (confirm("Deletar este pagamento?")) {
      await deleteFeePayment(paymentId);
    }
  };

  syncFinanceScopedUI();
  
  modal.hidden = false;
}

async function deleteFinanceEntry(entryId) {
  try {
    await apiPost(`/api/finance/entries/${entryId}`, {}, "DELETE");
    document.getElementById("editFinanceModal").hidden = true;
    await refreshFinanceTable();
  } catch (error) {
    alert("Erro ao deletar: " + error.message);
  }
}

async function deleteFeePayment(paymentId) {
  try {
    await apiPost(`/api/finance/regional-fee/payments/${paymentId}`, {}, "DELETE");
    document.getElementById("editFeeModal").hidden = true;
    await refreshTaxaTable();
    await refreshFinanceTable();
    await refreshDashboard();
    await refreshReports();
  } catch (error) {
    alert("Erro ao deletar: " + error.message);
  }
}

async function refreshReports() {
  const data = await apiGet("/api/reports/summary");
  renderReports(data);
}

async function refreshAdminAccounts() {
  if (!currentUser || !canAccessModule("administrativo")) {
    renderAdminAccounts([]);
    return;
  }
  const data = await apiGet("/api/admin/accounts");
  renderAdminAccounts(data);
}

async function refreshAdminLogs() {
  if (!currentUser || !canAccessModule("administrativo")) {
    renderAdminLogs([]);
    return;
  }
  const data = await apiGet("/api/admin/error-logs");
  renderAdminLogs(data);
}

async function clearAdminLogs() {
  const confirmed = window.confirm("Deseja limpar todos os logs de erro?");
  if (!confirmed) return;

  await apiPost("/api/admin/error-logs", {}, "DELETE");
  await refreshAdminLogs();
}

async function deleteAdminAccount(accountId, accountName = "esta conta") {
  const confirmed = window.confirm(`Excluir o acesso de "${accountName}"?`);
  if (!confirmed) return;

  await apiPost(`/api/admin/accounts/${accountId}`, {}, "DELETE");
  await refreshAdminAccounts();
}

async function refreshAllData() {
  await refreshDashboard();
  await refreshBirthdays();
  await refreshUsersTable();
  await refreshYouthSummary();
  await refreshYouthTable();
  await refreshEvents();
  await refreshPresences();
  await refreshPresenceSummary();
  await refreshTasks();
  await refreshFinanceEntries();
  await refreshRegionalFee();
  await refreshReports();
  await refreshAdminAccounts();
  await refreshAdminLogs();
  await fillChurchUserSelect();
}

function showAuthMessage(text, isError = false) {
  const el = document.getElementById("authMessage");
  el.textContent = text;
  el.style.color = isError ? "#9f2d1a" : "#2e6f45";
}

function unlockApp() {
  document.getElementById("authScreen").classList.remove("active");
  document.body.classList.remove("auth-locked");
}

function clearStoredSession() {
  authToken = "";
  localStorage.removeItem("gfq_token");
  localStorage.removeItem("gfq_church_context");
}

function lockApp(options = {}) {
  const { clearSession = true } = options;
  if (clearSession) {
    clearStoredSession();
  }
  currentUser = null;
  churchContext = clearSession ? "" : (localStorage.getItem("gfq_church_context") || "");
  const form = document.getElementById("loginForm");
  if (form) form.reset();
  renderCurrentUser();
  document.getElementById("authScreen").classList.add("active");
  document.body.classList.add("auth-locked");
}

async function loadCurrentUser() {
  if (!authToken) return false;
  try {
    const response = await fetch("/api/auth/me", { headers: getAuthHeaders(false) });
    if (response.status === 401) {
      clearStoredSession();
      return false;
    }
    if (!response.ok) {
      return false;
    }
    const payload = await response.json();
    if (!payload || !payload.user) return false;
    currentUser = payload.user;
    renderCurrentUser();
    await loadUserModulePermissions();
    applyAccessToUI();
    return true;
  } catch (_) {
    return false;
  }
}

async function loadMetadata() {
  metadata = await apiGet("/api/metadata", true);
  fillAdminAccountOptions();
  fillInternalSelects();
  fillChurchContextOptions();
}

async function fillChurchUserSelect() {
  const select = document.getElementById("churchAssignUserSelect");
  if (!select) return;

  if (!canAccessModule("igrejas")) {
    select.innerHTML = '<option value="">-- Selecionar usuário --</option>';
    return;
  }

  try {
    const users = await apiGet("/api/users-for-select", true);
    select.innerHTML = '<option value="">-- Selecionar usuário --</option>';
    users.forEach((user) => {
      const option = document.createElement("option");
      option.value = user.id;
      option.textContent = user.name;
      select.appendChild(option);
    });
  } catch (error) {
    console.error("Erro ao carregar usuários:", error);
  }
}

function bindTabs() {
  document.querySelectorAll(".tab-btn").forEach((button) => {
    button.addEventListener("click", () => {
      // Só permite trocar para aba se tiver permissão
      const tabName = button.dataset.tab;
      const module = resolveTabModule(tabName);
      if (canAccessModule(module)) {
        setActiveMainTab(tabName);
      }
    });
  });
  document.querySelectorAll("[data-birthday-filter]").forEach((button) => {
    button.addEventListener("click", () => setBirthdaySubtab(button.dataset.birthdayFilter));
  });
  document.querySelectorAll("[data-user-subtab]").forEach((button) => {
    button.addEventListener("click", () => setUserSubtab(button.dataset.userSubtab));
  });
  document.querySelectorAll("[data-youth-subtab]").forEach((button) => {
    button.addEventListener("click", () => setYouthSubtab(button.dataset.youthSubtab));
  });
  document.querySelectorAll("[data-church-subtab]").forEach((button) => {
    button.addEventListener("click", () => setChurchSubtab(button.dataset.churchSubtab));
  });
  document.querySelectorAll("[data-finance-main-subtab]").forEach((button) => {
    button.addEventListener("click", () => setFinanceSubtab(button.dataset.financeMainSubtab));
  });
  document.querySelectorAll("[data-finance-lanc-subtab]").forEach((button) => {
    button.addEventListener("click", () => setFinanceLancSubtab(button.dataset.financeLancSubtab));
  });
  document.querySelectorAll("[data-fee-subtab]").forEach((button) => {
    button.addEventListener("click", () => setFeeSubtab(button.dataset.feeSubtab));
  });
  document.querySelectorAll("[data-admin-subtab]").forEach((button) => {
    button.addEventListener("click", () => setAdminSubtab(button.dataset.adminSubtab));
  });
  document.querySelectorAll("[data-gestao-subtab]").forEach((button) => {
    button.addEventListener("click", () => setGestaoSubtab(button.dataset.gestaoSubtab));
  });

  const agendaPrevMonthBtn = document.getElementById("agendaPrevMonthBtn");
  const agendaNextMonthBtn = document.getElementById("agendaNextMonthBtn");
  const agendaTodayBtn = document.getElementById("agendaTodayBtn");
  if (agendaPrevMonthBtn) {
    agendaPrevMonthBtn.addEventListener("click", () => shiftAgendaMonth(-1));
  }
  if (agendaNextMonthBtn) {
    agendaNextMonthBtn.addEventListener("click", () => shiftAgendaMonth(1));
  }
    if (agendaTodayBtn) {
      agendaTodayBtn.addEventListener("click", () => {
        agendaMonthCursor = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
        renderEventsTable(getAgendaMonthEvents(eventsCache));
        renderAgendaCalendar(eventsCache);
      });
    }

  const contextApplyBtn = document.getElementById("churchContextApplyBtn");
  if (contextApplyBtn) {
    contextApplyBtn.addEventListener("click", async () => {
      churchContext = document.getElementById("churchContextSelect").value;
      if (churchContext) {
        localStorage.setItem("gfq_church_context", churchContext);
      } else {
        localStorage.removeItem("gfq_church_context");
      }
      renderCurrentUser();
      fillChurchContextOptions();
      syncFinanceScopedUI();
      await refreshAllData();
    });
  }
}

function bindAuth() {
  document.getElementById("loginForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const payload = await apiPost("/api/auth/login", {
        email: document.getElementById("loginEmail").value.trim(),
        password: document.getElementById("loginPassword").value
      });
      authToken = payload.token;
      localStorage.setItem("gfq_token", authToken);
      currentUser = payload.user;
      await loadMetadata();
      await loadUserModulePermissions();
      renderCurrentUser();
      applyAccessToUI();
      unlockApp();
      await refreshAllData();
      showAuthMessage("Login realizado com sucesso.");
    } catch (error) {
      showAuthMessage(error.message, true);
    }
  });

  document.getElementById("logoutButton").addEventListener("click", async () => {
    try {
      await apiPost("/api/auth/logout", {});
    } catch (error) {
      console.error(error);
    }
    lockApp();
  });

  const clearLogsButton = document.getElementById("clearAdminLogsButton");
  if (clearLogsButton) {
    clearLogsButton.addEventListener("click", async () => {
      try {
        await clearAdminLogs();
      } catch (error) {
        alert(error.message);
      }
    });
  }
}

function bindForms() {
  document.getElementById("eventScope").addEventListener("change", () => {
    syncEventFormUI();
  });
  document.getElementById("eventFormat").addEventListener("change", () => {
    syncEventFormUI();
  });

  document.getElementById("taskTargetScope").addEventListener("change", (event) => {
    document.getElementById("taskTargetChurch").disabled = event.target.value === "todas";
  });

  document.getElementById("financeScope").addEventListener("change", (event) => {
    if (getFinanceScopedChurchUI()) {
      event.target.value = "Igreja";
    }
    syncFinanceScopedUI();
  });

  document.getElementById("editFinanceScope").addEventListener("change", (event) => {
    if (getFinanceScopedChurchUI()) {
      event.target.value = "Igreja";
    }
    syncFinanceScopedUI();
  });

  document.getElementById("userForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const editId = document.getElementById("userEditId").value;
      const body = {
        name: document.getElementById("userName").value.trim(),
        birthDate: document.getElementById("userBirthDate").value,
        role: document.getElementById("userRole").value,
        church: document.getElementById("userChurch").value
      };

      if (editId) {
        await apiPost(`/api/users/${editId}`, body, "PUT");
      } else {
        await apiPost("/api/users", body);
      }

      event.target.reset();
      resetUserEditMode();
      await refreshUsersTable();
      await refreshBirthdays();
    } catch (error) {
      alert(error.message);
    }
  });

  document.getElementById("userCancelEdit").addEventListener("click", () => {
    document.getElementById("userForm").reset();
    resetUserEditMode();
  });

  document.getElementById("usersTableBody").addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-user-action]");
    if (!button) return;

    const userId = Number(button.dataset.userId);
    const action = button.dataset.userAction;
    const user = usersCache.find((item) => item.id === userId);
    if (!user) return;

    if (action === "edit") {
      enableUserEditMode(user);
      return;
    }

    if (action === "delete") {
      const confirmed = window.confirm(`Deseja excluir o usuario ${user.name}?`);
      if (!confirmed) return;
      try {
        await apiPost(`/api/users/${userId}`, {}, "DELETE");
        await refreshUsersTable();
        await refreshBirthdays();
      } catch (error) {
        alert(error.message);
      }
    }
  });

  document.getElementById("youthForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const editId = document.getElementById("youthEditId").value;
      const body = {
        name: document.getElementById("youthName").value.trim(),
        birthDate: document.getElementById("youthBirthDate").value,
        status: document.getElementById("youthStatus").value,
        cooperator: document.getElementById("youthCooperator").checked,
        church: document.getElementById("youthChurch").value
      };

      if (editId) {
        await apiPost(`/api/youths/${editId}`, body, "PUT");
      } else {
        await apiPost("/api/youths", body);
      }

      event.target.reset();
      resetYouthEditMode();
      await refreshYouthSummary();
      await refreshYouthTable();
    } catch (error) {
      alert(error.message);
    }
  });

  document.getElementById("youthCancelEdit").addEventListener("click", () => {
    document.getElementById("youthForm").reset();
    resetYouthEditMode();
  });

  document.getElementById("youthTableBody").addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-youth-action]");
    if (!button) return;

    const youthId = Number(button.dataset.youthId);
    const action = button.dataset.youthAction;
    const youth = youthsCache.find((item) => item.id === youthId);
    if (!youth) return;

    if (action === "edit") {
      enableYouthEditMode(youth);
      return;
    }

    if (action === "delete") {
      const confirmed = window.confirm(`Deseja excluir o jovem ${youth.name}?`);
      if (!confirmed) return;
      try {
        await apiPost(`/api/youths/${youthId}`, {}, "DELETE");
        await refreshYouthSummary();
        await refreshYouthTable();
      } catch (error) {
        alert(error.message);
      }
    }
  });

  document.getElementById("churchForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const editId = document.getElementById("churchEditId").value;
      const body = {
        name: document.getElementById("churchName").value.trim(),
        city: document.getElementById("churchCity").value.trim()
      };

      if (editId) {
        await apiPost(`/api/churches/${editId}`, body, "PUT");
      } else {
        await apiPost("/api/churches", body);
      }

      event.target.reset();
      resetChurchEditMode();
      await refreshChurchesTable();
      metadata.churches = (await apiGet("/api/metadata", true)).churches;
      fillInternalSelects();
      fillAdminAccountOptions();
    } catch (error) {
      alert(error.message);
    }
  });

  document.getElementById("churchCancelEdit").addEventListener("click", () => {
    document.getElementById("churchForm").reset();
    resetChurchEditMode();
  });

  document.getElementById("churchTableBody").addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-church-action]");
    if (!button) return;

    const churchId = Number(button.dataset.churchId);
    const action = button.dataset.churchAction;
    const church = churchesCache.find((item) => item.id === churchId);
    if (!church) return;

    if (action === "edit") {
      enableChurchEditMode(church);
      return;
    }

    if (action === "delete") {
      const confirmed = window.confirm(`Deseja excluir a Igreja ${church.name}?`);
      if (!confirmed) return;
      try {
        await apiPost(`/api/churches/${churchId}`, {}, "DELETE");
        await refreshChurchesTable();
        metadata.churches = (await apiGet("/api/metadata", true)).churches;
        fillInternalSelects();
        fillAdminAccountOptions();
      } catch (error) {
        alert(error.message);
      }
    }
  });

  document.getElementById("churchManageTableBody").addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-church-manage-id]");
    if (!button) return;

    const churchId = Number(button.dataset.churchManageId);
    const action = button.dataset.churchManageAction;
    const church = churchesCache.find((item) => item.id === churchId);
    if (!church) return;

    if (action === "edit") {
      enableChurchEditMode(church);
      return;
    }

    if (action === "delete") {
      const confirmed = window.confirm(`Deseja excluir a igreja ${church.name}?`);
      if (!confirmed) return;
      try {
        await apiPost(`/api/churches/${churchId}`, {}, "DELETE");
        await refreshChurchesTable();
        metadata.churches = (await apiGet("/api/metadata", true)).churches;
        fillInternalSelects();
        fillAdminAccountOptions();
      } catch (error) {
        alert(error.message);
      }
      return;
    }

    const modal = document.getElementById("churchAssignModal");
    modal.dataset.churchId = String(churchId);
    modal.hidden = false;
  });

  document.getElementById("churchAssignBtn").addEventListener("click", async () => {
    const modal = document.getElementById("churchAssignModal");
    const churchId = Number(modal.dataset.churchId || 0);
    const userId = Number(document.getElementById("churchAssignUserSelect").value);
    if (!churchId || !userId) {
      alert("Selecione a igreja e o usuario para atribuicao.");
      return;
    }

    try {
      await apiPost(`/api/churches/${churchId}/assign-user`, { user_id: userId });
      modal.hidden = true;
      await refreshChurchesTable();
    } catch (error) {
      alert(error.message);
    }
  });

  document.getElementById("churchAssignCancelBtn").addEventListener("click", () => {
    document.getElementById("churchAssignModal").hidden = true;
  });

  document.getElementById("eventsTableBody").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-event-action]");
    if (!button) return;

    const eventId = Number(button.dataset.eventId);
    const action = button.dataset.eventAction;
    const agendaEvent = eventsCache.find((item) => item.id === eventId);
    if (!agendaEvent) return;

    if (action === "details") {
      openEventDetailsModal(eventId);
      return;
    }

      if (action === "edit") {
        enableEventEditMode(agendaEvent);
        return;
      }

      if (action === "delete") {
        deleteEvent(eventId).catch((error) => {
          alert(error.message);
        });
      }
    });

  document.getElementById("eventDetailsCloseBtn").addEventListener("click", () => {
    closeEventDetailsModal();
  });

    document.getElementById("eventDetailsModal").addEventListener("click", (event) => {
      if (event.target.id === "eventDetailsModal") {
        closeEventDetailsModal();
      }
    });

    document.getElementById("agendaDayModalCloseBtn").addEventListener("click", () => {
      closeAgendaDayModal();
    });

    document.getElementById("agendaDayModal").addEventListener("click", (event) => {
      if (event.target.id === "agendaDayModal") {
        closeAgendaDayModal();
      }
    });

    document.getElementById("eventDetailsEditBtn").addEventListener("click", () => {
      const agendaEvent = eventsCache.find((item) => item.id === Number(selectedEventId));
      if (!agendaEvent) return;
      closeEventDetailsModal();
      enableEventEditMode(agendaEvent);
    });

    document.getElementById("eventDetailsDeleteBtn").addEventListener("click", async () => {
      try {
        await deleteEvent(selectedEventId);
      } catch (error) {
        alert(error.message);
      }
    });

  document.getElementById("eventForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const editId = document.getElementById("eventEditId").value;
      const body = {
        title: document.getElementById("eventTitle").value.trim(),
        eventDate: document.getElementById("eventDate").value,
        eventTime: document.getElementById("eventTime").value,
        scope: document.getElementById("eventScope").value,
        eventFormat: document.getElementById("eventFormat").value,
        church: document.getElementById("eventChurch").value,
        venueName: document.getElementById("eventVenueName").value.trim(),
        venueAddress: document.getElementById("eventVenueAddress").value.trim(),
        mapLink: document.getElementById("eventMapLink").value.trim(),
        onlinePlatform: document.getElementById("eventOnlinePlatform").value,
        onlineLink: document.getElementById("eventOnlineLink").value.trim()
      };

      if (editId) {
        await apiPost(`/api/events/${editId}`, body, "PUT");
      } else {
        await apiPost("/api/events", body);
      }

      event.target.reset();
      resetEventEditMode();
      syncEventFormUI();
      await refreshEvents();
    } catch (error) {
      alert(error.message);
    }
  });

  document.getElementById("eventCancelEdit").addEventListener("click", () => {
    document.getElementById("eventForm").reset();
    resetEventEditMode();
    syncEventFormUI();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeAgendaDayModal();
      closeEventDetailsModal();
    }
  });

  document.getElementById("presenceForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await apiPost("/api/presences", {
        eventId: Number(document.getElementById("presenceEvent").value),
        church: document.getElementById("presenceChurch").value,
        status: document.getElementById("presenceStatus").value,
        note: document.getElementById("presenceNote").value.trim()
      });
      event.target.reset();
      fillEventOptions();
      await refreshPresences();
      await refreshPresenceSummary();
      await refreshReports();
    } catch (error) {
      alert(error.message);
    }
  });

  document.getElementById("taskForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const targetScope = document.getElementById("taskTargetScope").value;
      await apiPost("/api/tasks", {
        title: document.getElementById("taskTitle").value.trim(),
        description: document.getElementById("taskDescription").value.trim(),
        priority: document.getElementById("taskPriority").value,
        dueDate: document.getElementById("taskDueDate").value,
        status: document.getElementById("taskStatus").value,
        targetScope,
        targetChurch: targetScope === "igreja" ? document.getElementById("taskTargetChurch").value : null,
        createdBy: currentUser?.role || "Coordenacao"
      });
      event.target.reset();
      await refreshTasks();
      await refreshReports();
    } catch (error) {
      alert(error.message);
    }
  });

  document.getElementById("financeForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const scope = document.getElementById("financeScope").value;
      await apiPost("/api/finance/entries", {
        type: document.getElementById("financeType").value,
        category: document.getElementById("financeCategory").value.trim(),
        amount: Number(document.getElementById("financeAmount").value),
        scope,
        church: scope === "Igreja" ? document.getElementById("financeChurch").value : null,
        reference: document.getElementById("financeReference").value.trim(),
        date: document.getElementById("financeDate").value,
        note: document.getElementById("financeNote").value.trim()
      });
      event.target.reset();
      await refreshFinanceEntries();
      await refreshReports();
    } catch (error) {
      alert(error.message);
    }
  });

  document.getElementById("feeSettingForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const messageEl = document.getElementById("feeSettingMessage");
    try {
      await apiPost("/api/finance/regional-fee", {
        monthlyValue: Number(document.getElementById("feeMonthlyValue").value)
      });
      await refreshRegionalFee();
      if (messageEl) {
        messageEl.textContent = "Taxa regional atualizada com sucesso.";
        messageEl.style.color = "#2e6f45";
        delete messageEl.dataset.locked;
      }
    } catch (error) {
      if (messageEl) {
        messageEl.textContent = error.message;
        messageEl.style.color = "#a00";
        messageEl.dataset.locked = "true";
      }
      alert(error.message);
    }
  });

  document.getElementById("feePaymentForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await apiPost("/api/finance/regional-fee/payments", {
        church: document.getElementById("feeChurch").value,
        competence: document.getElementById("feeCompetence").value.trim(),
        dueAmount: Number(document.getElementById("feeDueAmount").value),
        paidAmount: Number(document.getElementById("feePaidAmount").value),
        status: document.getElementById("feeStatus").value,
        paidDate: document.getElementById("feePaidDate").value
      });
      event.target.reset();
      await refreshRegionalFee();
      await refreshFinanceTable();
      await refreshDashboard();
      await refreshReports();
    } catch (error) {
      alert(error.message);
    }
  });

  document.getElementById("editFinanceForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const entryId = event.target.dataset.entryId;
      const scope = document.getElementById("editFinanceScope").value;
      await apiPost(`/api/finance/entries/${entryId}`, {
        type: document.getElementById("editFinanceType").value,
        category: document.getElementById("editFinanceCategory").value.trim(),
        amount: Number(document.getElementById("editFinanceAmount").value),
        scope,
        church: scope === "Igreja" ? document.getElementById("editFinanceChurch").value : null,
        reference: document.getElementById("editFinanceReference").value.trim(),
        date: document.getElementById("editFinanceDate").value,
        note: document.getElementById("editFinanceNote").value.trim()
      }, "PUT");
      document.getElementById("editFinanceModal").hidden = true;
      await refreshFinanceTable();
      await refreshReports();
    } catch (error) {
      alert(error.message);
    }
  });

  document.getElementById("editFinanceCancelBtn").addEventListener("click", () => {
    document.getElementById("editFinanceModal").hidden = true;
  });

  document.getElementById("editFeeForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const paymentId = event.target.dataset.paymentId;
      await apiPost(`/api/finance/regional-fee/payments/${paymentId}`, {
        church: document.getElementById("editFeeChurch").value,
        competence: document.getElementById("editFeeCompetence").value.trim(),
        dueAmount: Number(document.getElementById("editFeeDueAmount").value),
        paidAmount: Number(document.getElementById("editFeePaidAmount").value),
        status: document.getElementById("editFeeStatus").value,
        paidDate: document.getElementById("editFeePaidDate").value
      }, "PUT");
      document.getElementById("editFeeModal").hidden = true;
      await refreshTaxaTable();
      await refreshFinanceTable();
      await refreshDashboard();
      await refreshReports();
    } catch (error) {
      alert(error.message);
    }
  });

  document.getElementById("editFeeCancelBtn").addEventListener("click", () => {
    document.getElementById("editFeeModal").hidden = true;
  });

  const exportReportPdfBtn = document.getElementById("exportReportPdfBtn");
  if (exportReportPdfBtn) {
    exportReportPdfBtn.addEventListener("click", async () => {
      try {
        await downloadReportPdf();
      } catch (error) {
        document.getElementById("reportExportStatus").textContent = error.message;
        alert(error.message);
      }
    });
  }

  document.getElementById("adminAccountForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await apiPost("/api/admin/accounts", {
        name: document.getElementById("adminAccountName").value.trim(),
        email: document.getElementById("adminAccountEmail").value.trim(),
        password: document.getElementById("adminAccountPassword").value,
        role: document.getElementById("adminAccountRole").value,
        church: document.getElementById("adminAccountChurch").value
      });
      event.target.reset();
      await refreshAdminAccounts();
      alert("Acesso criado com sucesso.");
    } catch (error) {
      alert(error.message);
    }
  });

  document.getElementById("adminAccountsTableBody").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-admin-account-action]");
    if (!button) return;

    if (button.dataset.adminAccountAction === "delete") {
      try {
        await deleteAdminAccount(button.dataset.adminAccountId, button.dataset.adminAccountName);
      } catch (error) {
        alert(error.message);
      }
    }
  });
}

async function init() {
  bindTabs();
  bindAuth();
  bindForms();
  window.addEventListener("error", (event) => {
    const msg = event?.message || "Erro JavaScript nao tratado";
    sendErrorLog(msg, "window.onerror").catch(() => {});
  });
  window.addEventListener("unhandledrejection", (event) => {
    const reason = event?.reason;
    const msg = typeof reason === "string" ? reason : (reason?.message || "Promise rejeitada sem tratamento");
    sendErrorLog(msg, "unhandledrejection").catch(() => {});
  });

  await loadMetadata();

  const hasSession = await loadCurrentUser();

  setActiveMainTab("dashboard");
  setAdminSubtab("acessos");
  setFinanceSubtab("lancamentos");
  setFinanceLancSubtab("cadastro");
  setFeeSubtab("cadastro");
  setUserSubtab("cadastro");
  setYouthSubtab("cadastro");
  resetUserEditMode();
  resetYouthEditMode();
  if (!hasSession) {
    birthdayFilter = "todos";
    lockApp({ clearSession: false });
    return;
  }

  setBirthdaySubtab("todos");
  unlockApp();
  await refreshAllData();
}

init().catch((error) => {
  console.error(error);
  sendErrorLog(error?.message || "Falha ao iniciar sistema", "init").catch(() => {});
  lockApp();
  showAuthMessage("Falha ao iniciar sistema.", true);
});
