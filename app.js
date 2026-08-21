import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./config.js";
import { TRANSLATIONS, detectDefaultLanguage } from "./i18n.js";

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

const STATUS_ORDER = ["not_started", "in_progress", "needs_approval", "done"];
const STATUS_LABEL_KEYS = {
  not_started: "columnNotStarted",
  in_progress: "columnInProgress",
  needs_approval: "columnNeedsApproval",
  done: "columnDone",
};
const EMPTY_STATE_KEYS = {
  not_started: "emptyNotStarted",
  in_progress: "emptyInProgress",
  needs_approval: "emptyNeedsApproval",
  done: "emptyDone",
};
const PRIORITY_LABEL_KEYS = { low: "priorityLow", medium: "priorityMedium", high: "priorityHigh" };
const NUDGE_THRESHOLD_DAYS = 3;

const STATUS_COLORS = {
  not_started: "#7c3aed",
  in_progress: "#2563eb",
  needs_approval: "#d97706",
  done: "#16a34a",
};
const PRIORITY_COLORS = { low: "#6b7280", medium: "#d97706", high: "#dc2626", none: "#9ca3af" };
const EMPTY_STATE_ICONS = { not_started: "📋", in_progress: "🔥", needs_approval: "⏳", done: "🎉" };

const TAG_PALETTE = [
  { bg: "#fee2e2", text: "#b91c1c" },
  { bg: "#ffedd5", text: "#c2410c" },
  { bg: "#fef9c3", text: "#a16207" },
  { bg: "#dcfce7", text: "#15803d" },
  { bg: "#dbeafe", text: "#1d4ed8" },
  { bg: "#ede9fe", text: "#6d28d9" },
  { bg: "#fce7f3", text: "#be185d" },
];

function tagColor(tag) {
  let hash = 0;
  for (let i = 0; i < tag.length; i++) hash = (hash * 31 + tag.charCodeAt(i)) >>> 0;
  return TAG_PALETTE[hash % TAG_PALETTE.length];
}

let tasks = [];
let editingTaskId = null; // null => modal is in "create" mode
let sortState = { key: "updated_at", dir: "desc" };
let headerLineText = "";

const SETTINGS_KEY = "task-board-settings";
let settings = loadSettings();

function loadSettings() {
  let stored = {};
  try {
    stored = JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {};
  } catch {
    stored = {};
  }
  return {
    language: stored.language || detectDefaultLanguage(),
    boardName: stored.boardName || "",
    theme: stored.theme || "default",
    celebrations: stored.celebrations !== undefined ? stored.celebrations : true,
  };
}

function saveSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function t(key, ...args) {
  const entry = TRANSLATIONS[settings.language][key];
  return typeof entry === "function" ? entry(...args) : entry;
}

// ---------- Data layer ----------

async function loadTasks() {
  const { data, error } = await supabase
    .from("tasks")
    .select("*")
    .order("created_at", { ascending: true });

  if (error) {
    showToast(t("loadFailed", error.message), true);
    return;
  }
  tasks = data;
  renderAll();
}

async function insertTask(fields) {
  const { data, error } = await supabase.from("tasks").insert(fields).select().single();
  if (error) {
    showToast(t("createFailed", error.message), true);
    return null;
  }
  tasks.push(data);
  return data;
}

async function updateTask(id, fields) {
  const { data, error } = await supabase.from("tasks").update(fields).eq("id", id).select().single();
  if (error) {
    showToast(t("saveFailed", error.message), true);
    return null;
  }
  const idx = tasks.findIndex((t) => t.id === id);
  if (idx !== -1) tasks[idx] = data;
  return data;
}

async function deleteTask(id) {
  const { error } = await supabase.from("tasks").delete().eq("id", id);
  if (error) {
    showToast(t("deleteFailed", error.message), true);
    return false;
  }
  tasks = tasks.filter((t) => t.id !== id);
  return true;
}

function renderAll() {
  renderBoard();
  renderAllTasks();
  renderStats();
}

// ---------- Rendering: Board ----------

function renderBoard() {
  for (const status of STATUS_ORDER) {
    const list = document.querySelector(`.card-list[data-status="${status}"]`);
    list.innerHTML = "";
    const columnTasks = tasks.filter((t) => t.status === status);

    document.getElementById(`count-${status}`).textContent = columnTasks.length;

    if (columnTasks.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      const icon = document.createElement("span");
      icon.className = "empty-state-icon";
      icon.textContent = EMPTY_STATE_ICONS[status];
      empty.appendChild(icon);
      const text = document.createElement("span");
      text.textContent = t(EMPTY_STATE_KEYS[status]);
      empty.appendChild(text);
      list.appendChild(empty);
      continue;
    }

    for (const task of columnTasks) {
      list.appendChild(renderCard(task));
    }
  }
}

function renderCard(task) {
  const card = document.createElement("div");
  card.className = "card";
  card.draggable = true;
  card.dataset.id = task.id;
  card.style.setProperty("--card-accent", STATUS_COLORS[task.status]);

  const titleRow = document.createElement("p");
  titleRow.className = "card-title card-title-row";
  if (task.emoji) {
    const emojiSpan = document.createElement("span");
    emojiSpan.className = "card-emoji";
    emojiSpan.textContent = task.emoji;
    titleRow.appendChild(emojiSpan);
  }
  const titleText = document.createElement("span");
  titleText.textContent = task.name;
  titleRow.appendChild(titleText);
  card.appendChild(titleRow);

  const meta = document.createElement("div");
  meta.className = "card-meta";
  if (task.priority) {
    const badge = document.createElement("span");
    badge.className = `badge priority-${task.priority}`;
    badge.textContent = t(PRIORITY_LABEL_KEYS[task.priority]);
    meta.appendChild(badge);
  }
  if (task.due_date) {
    const badge = document.createElement("span");
    badge.className = "badge due";
    badge.textContent = t("dueLabel") + " " + formatDate(task.due_date);
    meta.appendChild(badge);
  }
  if (meta.children.length > 0) card.appendChild(meta);

  if (task.tags && task.tags.length > 0) {
    const tagsRow = document.createElement("div");
    tagsRow.className = "card-tags";
    for (const tag of task.tags) {
      const chip = document.createElement("span");
      chip.className = "tag-chip";
      const colors = tagColor(tag);
      chip.style.background = colors.bg;
      chip.style.color = colors.text;
      chip.textContent = tag;
      tagsRow.appendChild(chip);
    }
    card.appendChild(tagsRow);
  }

  if (task.status_summary) {
    const summary = document.createElement("p");
    summary.className = "card-summary";
    summary.textContent = task.status_summary;
    card.appendChild(summary);
  }

  const nudgeDays = getNudgeDays(task);
  if (nudgeDays !== null) {
    const nudge = document.createElement("span");
    nudge.className = "nudge-badge";
    nudge.textContent = t("nudgeLabel", nudgeDays);
    card.appendChild(nudge);
  }

  card.addEventListener("click", () => openEditModal(task.id));
  card.addEventListener("dragstart", (e) => {
    card.classList.add("dragging");
    e.dataTransfer.setData("text/plain", task.id);
    e.dataTransfer.effectAllowed = "move";
  });
  card.addEventListener("dragend", () => card.classList.remove("dragging"));

  return card;
}

function getNudgeDays(task) {
  if (task.status !== "needs_approval" || !task.status_changed_at) return null;
  const changed = new Date(task.status_changed_at);
  const days = Math.floor((Date.now() - changed.getTime()) / 86400000);
  return days >= NUDGE_THRESHOLD_DAYS ? days : null;
}

function setupDragTargets() {
  document.querySelectorAll(".card-list").forEach((list) => {
    list.addEventListener("dragover", (e) => {
      e.preventDefault();
      list.classList.add("drag-over");
    });
    list.addEventListener("dragleave", () => list.classList.remove("drag-over"));
    list.addEventListener("drop", async (e) => {
      e.preventDefault();
      list.classList.remove("drag-over");
      const id = e.dataTransfer.getData("text/plain");
      const newStatus = list.dataset.status;
      const task = tasks.find((t) => t.id === id);
      if (!task || task.status === newStatus) return;

      const fields = { status: newStatus };
      const becomingDone = newStatus === "done" && task.status !== "done";
      if (newStatus === "done") {
        fields.finished_date = todayISO();
      } else if (task.status === "done") {
        fields.finished_date = null;
      }
      const updated = await updateTask(id, fields);
      if (updated) {
        renderAll();
        if (becomingDone) celebrateCompletion();
      }
    });
  });
}

// ---------- Rendering: All Tasks ----------

function getFilteredSortedTasks() {
  const search = document.getElementById("search-input").value.trim().toLowerCase();
  const statusFilter = document.getElementById("filter-status").value;
  const priorityFilter = document.getElementById("filter-priority").value;
  const tagFilter = document.getElementById("filter-tag").value.trim().toLowerCase();
  const dateFrom = document.getElementById("filter-date-from").value;
  const dateTo = document.getElementById("filter-date-to").value;

  let filtered = tasks.filter((t) => {
    if (search) {
      const haystack = (t.name + " " + (t.status_summary || "")).toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    if (statusFilter && t.status !== statusFilter) return false;
    if (priorityFilter && t.priority !== priorityFilter) return false;
    if (tagFilter && !(t.tags || []).some((tag) => tag.toLowerCase().includes(tagFilter))) return false;
    if (dateFrom || dateTo) {
      const relevant = t.due_date || t.start_date || t.finished_date;
      if (!relevant) return false;
      if (dateFrom && relevant < dateFrom) return false;
      if (dateTo && relevant > dateTo) return false;
    }
    return true;
  });

  const { key, dir } = sortState;
  filtered.sort((a, b) => {
    let av = a[key];
    let bv = b[key];
    if (key === "tags") {
      av = (a.tags || []).join(", ");
      bv = (b.tags || []).join(", ");
    }
    if (key === "status") {
      av = STATUS_ORDER.indexOf(a.status);
      bv = STATUS_ORDER.indexOf(b.status);
    }
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    if (av < bv) return dir === "asc" ? -1 : 1;
    if (av > bv) return dir === "asc" ? 1 : -1;
    return 0;
  });

  return filtered;
}

function renderAllTasks() {
  const tbody = document.getElementById("all-tasks-body");
  tbody.innerHTML = "";
  const rows = getFilteredSortedTasks();

  if (rows.length === 0) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 8;
    td.className = "empty-state";
    td.textContent = t("noTasksMatch");
    tr.appendChild(td);
    tbody.appendChild(tr);
  } else {
    for (const task of rows) {
      const tr = document.createElement("tr");
      tr.dataset.id = task.id;
      const nameCell = (task.emoji ? task.emoji + " " : "") + task.name;
      const tagsCell = (task.tags || [])
        .map((tag) => {
          const c = tagColor(tag);
          return `<span class="tag-chip" style="background:${c.bg};color:${c.text}">${escapeHtml(tag)}</span>`;
        })
        .join(" ");
      tr.innerHTML = `
        <td>${escapeHtml(nameCell)}</td>
        <td><span class="status-pill" style="--dot-color:${STATUS_COLORS[task.status]}">${t(STATUS_LABEL_KEYS[task.status])}</span></td>
        <td>${task.priority ? `<span style="color:${PRIORITY_COLORS[task.priority]};font-weight:600">${t(PRIORITY_LABEL_KEYS[task.priority])}</span>` : "—"}</td>
        <td>${tagsCell || "—"}</td>
        <td>${formatDate(task.start_date)}</td>
        <td>${formatDate(task.due_date)}</td>
        <td>${formatDate(task.finished_date)}</td>
        <td>${formatDateTime(task.updated_at)}</td>
      `;
      tr.addEventListener("click", () => openEditModal(task.id));
      tbody.appendChild(tr);
    }
  }

  document.querySelectorAll("#all-tasks-table th[data-sort]").forEach((th) => {
    th.classList.toggle("sorted", th.dataset.sort === sortState.key);
    th.classList.toggle("desc", th.dataset.sort === sortState.key && sortState.dir === "desc");
  });
}

function setupSorting() {
  document.querySelectorAll("#all-tasks-table th[data-sort]").forEach((th) => {
    th.addEventListener("click", () => {
      const key = th.dataset.sort;
      if (sortState.key === key) {
        sortState.dir = sortState.dir === "asc" ? "desc" : "asc";
      } else {
        sortState = { key, dir: "asc" };
      }
      renderAllTasks();
    });
  });
}

function setupFilters() {
  const ids = ["search-input", "filter-status", "filter-priority", "filter-tag", "filter-date-from", "filter-date-to"];
  ids.forEach((id) => {
    document.getElementById(id).addEventListener("input", renderAllTasks);
  });
  document.getElementById("clear-filters-btn").addEventListener("click", () => {
    ids.forEach((id) => (document.getElementById(id).value = ""));
    renderAllTasks();
  });
}

// ---------- Rendering: Statistics ----------

function computeStats() {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfWeek = new Date(startOfToday);
  startOfWeek.setDate(startOfWeek.getDate() - startOfWeek.getDay());
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

  const doneTasks = tasks.filter((t) => t.status === "done" && t.finished_date);

  const countSince = (since) =>
    doneTasks.filter((t) => new Date(t.finished_date + "T00:00:00") >= since).length;

  const completedWeek = countSince(startOfWeek);
  const completedMonth = countSince(startOfMonth);
  const completedAllTime = doneTasks.length;

  const totalActive = tasks.length;
  const completionRate = totalActive > 0 ? Math.round((doneTasks.length / totalActive) * 100) : null;

  const durations = doneTasks
    .map((t) => {
      const startStr = t.start_date || t.created_at.slice(0, 10);
      const start = new Date(startStr + "T00:00:00");
      const end = new Date(t.finished_date + "T00:00:00");
      return Math.round((end - start) / 86400000);
    })
    .filter((d) => d >= 0);
  const avgDays = durations.length > 0 ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null;

  const byStatus = {};
  STATUS_ORDER.forEach((s) => (byStatus[s] = 0));
  tasks.forEach((t) => (byStatus[t.status] = (byStatus[t.status] || 0) + 1));

  const byPriority = { low: 0, medium: 0, high: 0, none: 0 };
  tasks.forEach((t) => (byPriority[t.priority || "none"] = (byPriority[t.priority || "none"] || 0) + 1));

  const finishedDays = new Set(doneTasks.map((t) => t.finished_date));
  let streak = 0;
  let cursor = new Date(startOfToday);
  while (finishedDays.has(isoDate(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }

  return { completedWeek, completedMonth, completedAllTime, completionRate, avgDays, byStatus, byPriority, streak, totalActive };
}

function isoDate(d) {
  return d.toISOString().slice(0, 10);
}

function renderStats() {
  const stats = computeStats();
  const grid = document.getElementById("stats-grid");
  grid.innerHTML = "";

  const tiles = [
    [t("statsCompletedWeek"), stats.completedWeek, "#7c3aed"],
    [t("statsCompletedMonth"), stats.completedMonth, "#2563eb"],
    [t("statsCompletedAllTime"), stats.completedAllTime, "#16a34a"],
    [t("statsCompletionRate"), stats.completionRate === null ? "—" : `${stats.completionRate}%`, "#d97706"],
    [t("statsAvgTimeToDone"), stats.avgDays === null ? t("statsNoData") : t("unitDaysAvg", stats.avgDays), "#0891b2"],
    [t("statsStreak"), t("statsStreakDays", stats.streak), "#db2777"],
  ];

  for (const [label, value, accent] of tiles) {
    const tile = document.createElement("div");
    tile.className = "stat-tile";
    tile.style.setProperty("--tile-accent", accent);
    const isPhrase = typeof value === "string" && value.length > 7;
    tile.innerHTML = `<div class="stat-value${isPhrase ? " small" : ""}">${value}</div><div class="stat-label">${label}</div>`;
    grid.appendChild(tile);
  }

  renderBreakdown("stats-breakdown-status", stats.byStatus, STATUS_ORDER, (k) => t(STATUS_LABEL_KEYS[k]), (k) => STATUS_COLORS[k]);
  renderBreakdown(
    "stats-breakdown-priority",
    stats.byPriority,
    ["high", "medium", "low", "none"],
    (k) => (k === "none" ? t("priorityNone") : t(PRIORITY_LABEL_KEYS[k])),
    (k) => PRIORITY_COLORS[k]
  );
}

function renderBreakdown(containerId, counts, order, labelFn, colorFn) {
  const container = document.getElementById(containerId);
  container.innerHTML = "";
  const max = Math.max(1, ...order.map((k) => counts[k] || 0));
  for (const key of order) {
    const count = counts[key] || 0;
    const color = colorFn(key);
    const row = document.createElement("div");
    row.className = "breakdown-row";
    row.innerHTML = `
      <span class="breakdown-label"><span class="breakdown-dot" style="background:${color}"></span>${labelFn(key)}</span>
      <span class="breakdown-bar-track"><span class="breakdown-bar-fill" style="width:${(count / max) * 100}%;background:${color}"></span></span>
      <span class="breakdown-count">${count}</span>
    `;
    container.appendChild(row);
  }
}

// ---------- Modal ----------

const modal = document.getElementById("task-modal");

function openCreateModal(status) {
  editingTaskId = null;
  document.getElementById("modal-title").textContent = t("newTaskTitle");
  document.getElementById("field-name").value = "";
  document.getElementById("field-emoji").value = "";
  document.getElementById("field-status").value = status;
  document.getElementById("field-summary").value = "";
  document.getElementById("field-start-date").value = "";
  document.getElementById("field-due-date").value = "";
  document.getElementById("field-priority").value = "";
  document.getElementById("field-tags").value = "";
  document.getElementById("field-nudge-line").textContent = "";
  document.getElementById("field-finished-line").textContent = "";
  document.getElementById("field-meta-line").textContent = "";
  document.getElementById("delete-task-btn").style.display = "none";
  modal.classList.add("open");
  document.getElementById("field-name").focus();
}

function openEditModal(id) {
  const task = tasks.find((t) => t.id === id);
  if (!task) return;
  editingTaskId = id;
  document.getElementById("modal-title").textContent = t("editTaskTitle");
  document.getElementById("field-name").value = task.name;
  document.getElementById("field-emoji").value = task.emoji || "";
  document.getElementById("field-status").value = task.status;
  document.getElementById("field-summary").value = task.status_summary || "";
  document.getElementById("field-start-date").value = task.start_date || "";
  document.getElementById("field-due-date").value = task.due_date || "";
  document.getElementById("field-priority").value = task.priority || "";
  document.getElementById("field-tags").value = (task.tags || []).join(", ");

  const nudgeDays = getNudgeDays(task);
  document.getElementById("field-nudge-line").textContent = nudgeDays !== null ? t("nudgeLabel", nudgeDays) : "";
  document.getElementById("field-nudge-line").classList.toggle("nudge", nudgeDays !== null);

  document.getElementById("field-finished-line").textContent = task.finished_date
    ? `${t("finishedLabel")}: ${formatDate(task.finished_date)}`
    : "";
  document.getElementById("field-meta-line").textContent = t(
    "createdUpdatedLabel",
    formatDateTime(task.created_at),
    formatDateTime(task.updated_at)
  );
  document.getElementById("delete-task-btn").style.display = "";
  modal.classList.add("open");
}

function closeModal() {
  modal.classList.remove("open");
  editingTaskId = null;
}

async function handleSave() {
  const name = document.getElementById("field-name").value.trim();
  if (!name) {
    showToast(t("taskNameRequired"), true);
    return;
  }
  const status = document.getElementById("field-status").value;
  const tags = document
    .getElementById("field-tags")
    .value.split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const fields = {
    name,
    status,
    emoji: document.getElementById("field-emoji").value.trim() || null,
    status_summary: document.getElementById("field-summary").value.trim() || null,
    start_date: document.getElementById("field-start-date").value || null,
    due_date: document.getElementById("field-due-date").value || null,
    priority: document.getElementById("field-priority").value || null,
    tags,
  };

  let becomingDone = false;

  if (editingTaskId) {
    const existing = tasks.find((t) => t.id === editingTaskId);
    becomingDone = status === "done" && existing.status !== "done";
    if (becomingDone) {
      fields.finished_date = todayISO();
    } else if (status !== "done" && existing.status === "done") {
      fields.finished_date = null;
    }
    const updated = await updateTask(editingTaskId, fields);
    if (!updated) return;
    showToast(t("taskSaved"));
  } else {
    becomingDone = fields.status === "done";
    if (becomingDone) fields.finished_date = todayISO();
    const created = await insertTask(fields);
    if (!created) return;
    showToast(t("taskCreated"));
  }

  closeModal();
  renderAll();
  if (becomingDone) celebrateCompletion();
}

function askConfirm(message) {
  return new Promise((resolve) => {
    const overlay = document.getElementById("confirm-modal");
    document.getElementById("confirm-message").textContent = message;
    overlay.classList.add("open");

    function cleanup(result) {
      overlay.classList.remove("open");
      okBtn.removeEventListener("click", onOk);
      cancelBtn.removeEventListener("click", onCancel);
      overlay.removeEventListener("click", onOverlay);
      resolve(result);
    }
    const okBtn = document.getElementById("confirm-ok-btn");
    const cancelBtn = document.getElementById("confirm-cancel-btn");
    function onOk() { cleanup(true); }
    function onCancel() { cleanup(false); }
    function onOverlay(e) { if (e.target === overlay) cleanup(false); }

    okBtn.addEventListener("click", onOk);
    cancelBtn.addEventListener("click", onCancel);
    overlay.addEventListener("click", onOverlay);
  });
}

async function handleDelete() {
  if (!editingTaskId) return;
  const confirmed = await askConfirm(t("confirmDeleteMessage"));
  if (!confirmed) return;
  const ok = await deleteTask(editingTaskId);
  if (!ok) return;
  closeModal();
  renderAll();
  showToast(t("taskDeleted"));
}

// ---------- Celebration ----------

function celebrateCompletion() {
  const messages = t("celebrationMessages");
  const message = messages[Math.floor(Math.random() * messages.length)];
  showToast(message);
  if (settings.celebrations) spawnConfetti();
}

function spawnConfetti() {
  const layer = document.getElementById("confetti-layer");
  const colors = ["#2563eb", "#16a34a", "#d97706", "#dc2626", "#7c3aed"];
  const pieceCount = 36;
  for (let i = 0; i < pieceCount; i++) {
    const piece = document.createElement("div");
    piece.className = "confetti-piece";
    piece.style.left = Math.random() * 100 + "vw";
    piece.style.background = colors[Math.floor(Math.random() * colors.length)];
    const duration = 1.4 + Math.random() * 1.2;
    piece.style.animationDuration = duration + "s";
    piece.style.animationDelay = Math.random() * 0.3 + "s";
    layer.appendChild(piece);
    setTimeout(() => piece.remove(), (duration + 0.3) * 1000);
  }
}

// ---------- Tabs ----------

function setupTabs() {
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById(btn.dataset.view + "-view").classList.add("active");
      if (btn.dataset.view === "stats") renderStats();
    });
  });
}

// ---------- Settings ----------

function setupSettings() {
  const overlay = document.getElementById("settings-modal");
  const langSelect = document.getElementById("setting-language");
  const nameInput = document.getElementById("setting-board-name");
  const themeSelect = document.getElementById("setting-theme");
  const celebrationsCheckbox = document.getElementById("setting-celebrations");

  function openSettings() {
    langSelect.value = settings.language;
    nameInput.value = settings.boardName;
    themeSelect.value = settings.theme;
    celebrationsCheckbox.checked = settings.celebrations;
    overlay.classList.add("open");
  }
  function closeSettings() {
    overlay.classList.remove("open");
  }

  document.getElementById("settings-btn").addEventListener("click", openSettings);
  document.getElementById("settings-close-btn").addEventListener("click", closeSettings);
  document.getElementById("settings-done-btn").addEventListener("click", closeSettings);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeSettings();
  });

  langSelect.addEventListener("change", () => {
    settings.language = langSelect.value;
    saveSettings();
    applyLanguage();
  });

  nameInput.addEventListener("input", () => {
    settings.boardName = nameInput.value;
    saveSettings();
    renderHeaderLine();
  });

  themeSelect.addEventListener("change", () => {
    settings.theme = themeSelect.value;
    saveSettings();
    applyTheme();
  });

  celebrationsCheckbox.addEventListener("change", () => {
    settings.celebrations = celebrationsCheckbox.checked;
    saveSettings();
  });
}

function applyTheme() {
  if (settings.theme === "default") {
    document.body.removeAttribute("data-theme");
  } else {
    document.body.setAttribute("data-theme", settings.theme);
  }
}

function renderHeaderLine() {
  const el = document.getElementById("header-line");
  if (settings.boardName.trim()) {
    el.textContent = settings.boardName.trim();
  } else {
    el.textContent = headerLineText;
  }
}

function pickHeaderLine() {
  const lines = t("headerLines");
  headerLineText = lines[Math.floor(Math.random() * lines.length)];
}

// ---------- Static text (i18n) ----------

function applyStaticTranslations() {
  document.documentElement.lang = settings.language;
  document.getElementById("page-title").textContent = t("appTitle");
  document.getElementById("app-title").textContent = t("appTitle");
  document.getElementById("tab-board").textContent = t("tabBoard");
  document.getElementById("tab-all-tasks").textContent = t("tabAllTasks");
  document.getElementById("tab-stats").textContent = t("tabStats");
  document.getElementById("settings-btn").title = t("settingsBtn");

  STATUS_ORDER.forEach((status) => {
    document.getElementById(`col-title-${status}`).textContent = t(STATUS_LABEL_KEYS[status]);
    document.getElementById(`add-btn-${status}`).textContent = t("addTask");
    const opt = document.getElementById(`opt-status-${status}`);
    if (opt) opt.textContent = t(STATUS_LABEL_KEYS[status]);
    const modalOpt = document.getElementById(`opt-modal-status-${status}`);
    if (modalOpt) modalOpt.textContent = t(STATUS_LABEL_KEYS[status]);
  });

  document.getElementById("search-input").placeholder = t("searchPlaceholder");
  document.getElementById("opt-all-statuses").textContent = t("filterAllStatuses");
  document.getElementById("opt-all-priorities").textContent = t("filterAllPriorities");
  ["low", "medium", "high"].forEach((p) => {
    document.getElementById(`opt-priority-${p}`).textContent = t(PRIORITY_LABEL_KEYS[p]);
    document.getElementById(`opt-modal-priority-${p}`).textContent = t(PRIORITY_LABEL_KEYS[p]);
  });
  document.getElementById("opt-modal-priority-none").textContent = t("priorityNone");
  document.getElementById("filter-tag").placeholder = t("filterTagPlaceholder");
  document.getElementById("label-date-from").textContent = t("dateFromLabel");
  document.getElementById("label-date-to").textContent = t("dateToLabel");
  document.getElementById("clear-filters-btn").textContent = t("clearFilters");

  document.getElementById("th-name").firstChild.textContent = t("colName");
  document.getElementById("th-status").firstChild.textContent = t("colStatus");
  document.getElementById("th-priority").firstChild.textContent = t("colPriority");
  document.getElementById("th-tags").firstChild.textContent = t("colTags");
  document.getElementById("th-start").firstChild.textContent = t("colStart");
  document.getElementById("th-due").firstChild.textContent = t("colDue");
  document.getElementById("th-finished").firstChild.textContent = t("colFinished");
  document.getElementById("th-updated").firstChild.textContent = t("colUpdated");

  setLabelText("label-name", t("fieldName"));
  document.getElementById("field-name").placeholder = t("fieldNamePlaceholder");
  setLabelText("label-emoji", t("fieldEmoji"));
  document.getElementById("field-emoji").placeholder = t("emojiPlaceholder");
  setLabelText("label-status", t("fieldStatus"));
  setLabelText("label-summary", t("fieldSummary"));
  document.getElementById("field-summary").placeholder = t("fieldSummaryPlaceholder");
  setLabelText("label-start-date", t("fieldStartDate"));
  setLabelText("label-due-date", t("fieldDueDate"));
  setLabelText("label-priority", t("fieldPriority"));
  setLabelText("label-tags", t("fieldTags"), "tags-hint");
  document.getElementById("tags-hint").textContent = t("tagsHint");
  document.getElementById("field-tags").placeholder = t("tagsPlaceholder");
  document.getElementById("delete-task-btn").textContent = t("deleteTask");
  document.getElementById("cancel-task-btn").textContent = t("cancel");
  document.getElementById("save-task-btn").textContent = t("save");

  document.getElementById("confirm-cancel-btn").textContent = t("confirmCancel");
  document.getElementById("confirm-ok-btn").textContent = t("confirmDelete");

  document.getElementById("settings-title").textContent = t("settingsTitle");
  setLabelText("label-language", t("languageLabel"));
  setLabelText("label-board-name", t("boardNameLabel"));
  document.getElementById("setting-board-name").placeholder = t("boardNamePlaceholder");
  setLabelText("label-theme", t("themeLabel"));
  document.getElementById("opt-theme-default").textContent = t("themeDefault");
  document.getElementById("opt-theme-green").textContent = t("themeGreen");
  document.getElementById("label-celebrations").textContent = t("celebrationsLabel");
  document.getElementById("settings-done-btn").textContent = t("closeSettings");

  document.getElementById("stats-breakdown-status-title").textContent = t("statsBreakdownStatus");
  document.getElementById("stats-breakdown-priority-title").textContent = t("statsBreakdownPriority");
}

function setLabelText(labelId, text, excludeChildId) {
  const label = document.getElementById(labelId);
  for (const node of label.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      node.textContent = text + " ";
      return;
    }
  }
}

function applyLanguage() {
  applyStaticTranslations();
  pickHeaderLine();
  renderHeaderLine();
  renderAll();
}

// ---------- Utilities ----------

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

function formatDate(value) {
  if (!value) return "—";
  const d = new Date(value + "T00:00:00");
  const locale = settings.language === "es" ? "es-ES" : "en-US";
  return d.toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" });
}

function formatDateTime(value) {
  if (!value) return "—";
  const d = new Date(value);
  const locale = settings.language === "es" ? "es-ES" : "en-US";
  return d.toLocaleString(locale, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

let toastTimer = null;
function showToast(message, isError = false) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.classList.toggle("error", isError);
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 3000);
}

// ---------- Init ----------

function init() {
  applyTheme();
  applyStaticTranslations();
  pickHeaderLine();
  renderHeaderLine();

  setupTabs();
  setupDragTargets();
  setupSorting();
  setupFilters();
  setupSettings();

  document.querySelectorAll(".add-task-btn").forEach((btn) => {
    btn.addEventListener("click", () => openCreateModal(btn.dataset.status));
  });

  document.getElementById("modal-close-btn").addEventListener("click", closeModal);
  document.getElementById("cancel-task-btn").addEventListener("click", closeModal);
  document.getElementById("save-task-btn").addEventListener("click", handleSave);
  document.getElementById("delete-task-btn").addEventListener("click", handleDelete);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && modal.classList.contains("open")) closeModal();
  });

  loadTasks();
}

init();
