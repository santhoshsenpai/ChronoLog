let currentUser = null;
let authMode = "login";
let appState = null;
let tempDailyGoalMins = 180;

window.addEventListener("DOMContentLoaded", () => {
  const savedUser = sessionStorage.getItem("chronolog_user");
  if (savedUser) {
    currentUser = JSON.parse(savedUser);
    enterApp();
  }
});

// =========================================
// 1. AUTHENTICATION (PRESERVED FROM V1)
// =========================================
// Replace switchAuthTab and handleAuthSubmit in static/app.js:

function switchAuthTab(mode) {
  authMode = mode;
  const isRegister = mode === "register";

  document.getElementById("auth-form").reset();
  document.getElementById("name-group").classList.toggle("hidden", !isRegister);
  document.getElementById("auth-fullname").required = isRegister;
  document.getElementById("email-group").classList.toggle("hidden", !isRegister);
  document.getElementById("auth-email").required = isRegister;
  document.getElementById("switch-to-register").classList.toggle("hidden", isRegister);
  document.getElementById("switch-to-login").classList.toggle("hidden", !isRegister);

  document.getElementById("auth-heading").textContent = isRegister ? "Get Started" : "Welcome Back";
  document.getElementById("auth-submit-btn").textContent = isRegister ? "Sign Up" : "Sign in";
  document.getElementById("auth-username").autocomplete = isRegister ? "off" : "username";
  document.getElementById("auth-password").autocomplete = isRegister ? "new-password" : "current-password";
  document.getElementById("auth-error").classList.add("hidden");
}

async function handleAuthSubmit(e) {
  e.preventDefault();
  const full_name = document.getElementById("auth-fullname").value.trim();
  const username = document.getElementById("auth-username").value.trim();
  const email = document.getElementById("auth-email").value.trim();
  const password = document.getElementById("auth-password").value;
  const errEl = document.getElementById("auth-error");

  const endpoint = authMode === "login" ? "/api/login" : "/api/register";
  const payload = authMode === "login"
    ? { username, password }
    : { full_name, username, email, password };

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await res.json();

  if (!res.ok) {
    errEl.textContent = data.error || "Authentication failed.";
    errEl.classList.remove("hidden");
    return;
  }

  currentUser = data;
  sessionStorage.setItem("chronolog_user", JSON.stringify(currentUser));
  enterApp();
}

function enterApp() {
  document.getElementById("auth-view").classList.add("hidden");
  document.getElementById("app-shell").classList.remove("hidden");
  showView("dashboard");
}

function logout() {
  sessionStorage.removeItem("chronolog_user");
  currentUser = null;
  document.getElementById("app-shell").classList.add("hidden");
  document.getElementById("auth-view").classList.remove("hidden");
}

// =========================================
// 2. V2 NAVIGATION
// =========================================
function showView(viewName) {
  ["dashboard", "focus", "schedule", "insights", "profile"].forEach(name => {
    document.getElementById(`${name}-view`).classList.add("hidden");
    const navBtn = document.getElementById(`nav-${name}`);
    if (navBtn) navBtn.classList.toggle("active", name === viewName);
  });

  document.getElementById(`${viewName}-view`).classList.remove("hidden");

  if (viewName === "dashboard") {
    closeEditGoalView();
    loadAppState();
  } else if (viewName === "profile") {
    loadAppState().then(renderProfile);
  }
}

// =========================================
// 3. DASHBOARD & EDIT DAILY GOAL
// =========================================
async function loadAppState() {
  if (!currentUser) return;
  const res = await fetch(`/api/state/${currentUser.user_id}`);
  appState = await res.json();
  renderDashboard();
}

function formatRingDuration(totalMinutes) {
  const totalSeconds = Math.round((Number(totalMinutes) || 0) * 60);
  if (totalSeconds <= 0) return "0m";
  if (totalSeconds < 60) return `${totalSeconds}s`;

  const mins = Math.floor(totalSeconds / 60);
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;

  if (hrs > 0 && remMins > 0) return `${hrs}h ${remMins}m`;
  if (hrs > 0) return `${hrs}h`;
  return `${mins}m`;
}

function renderDashboard() {
  if (!appState) return;
  const { today_minutes, daily_goal, week_streak, schedules } = appState;

  // 1. Progress Ring
  const pct = daily_goal > 0 ? Math.min(100, (today_minutes / daily_goal) * 100) : 0;
  const ringEl = document.getElementById("dash-progress-ring");
  ringEl.style.setProperty("--percent", pct.toFixed(2));
  document.getElementById("dash-ring-main").textContent = formatRingDuration(today_minutes);
  document.getElementById("dash-ring-sub").textContent = `of ${formatMins(daily_goal)}`;

  // 2. Streak Headline (🔥 X Day) & Square Badges (M T W T F S S)
  const dayLetters = ["M", "T", "W", "T", "F", "S", "S"];
  const activeCount = week_streak.filter(Boolean).length;
  document.getElementById("dash-streak-headline").textContent = `${activeCount} Day`;
  document.getElementById("dash-streak-days").innerHTML = dayLetters
    .map((letter, idx) => `
      <div class="streak-square ${week_streak[idx] ? "active" : ""}">${letter}</div>
    `)
    .join("");

  // 3. Conditional Schedule Card
  const activeSchedules = (schedules || []).filter(s => s.is_active === 1);
  const emptyEl = document.getElementById("dash-schedule-empty");
  const upcomingEl = document.getElementById("dash-schedule-upcoming");

  if (activeSchedules.length === 0) {
    emptyEl.classList.remove("hidden");
    upcomingEl.classList.add("hidden");
  } else {
    emptyEl.classList.add("hidden");
    upcomingEl.classList.remove("hidden");
    document.getElementById("dash-upcoming-list").innerHTML = activeSchedules
      .slice(0, 2)
      .map(s => `
        <div class="dash-upcoming-item">
          <span class="dash-upcoming-title">${s.title}</span>
          <span class="dash-upcoming-time">${s.start_time} - ${s.end_time}</span>
        </div>
      `)
      .join("");
  }
}

function openEditGoalView() {
  tempDailyGoalMins = appState ? appState.daily_goal : 180;
  document.getElementById("goal-editor-display").textContent = formatMins(tempDailyGoalMins);
  document.getElementById("dash-home-content").classList.add("hidden");
  document.getElementById("dash-goal-editor").classList.remove("hidden");
}

function closeEditGoalView() {
  document.getElementById("dash-goal-editor").classList.add("hidden");
  document.getElementById("dash-home-content").classList.remove("hidden");
}

function adjustDailyGoal(deltaMins) {
  tempDailyGoalMins = Math.min(720, Math.max(15, tempDailyGoalMins + deltaMins));
  document.getElementById("goal-editor-display").textContent = formatMins(tempDailyGoalMins);
}

async function saveDailyGoal() {
  await fetch("/api/goals", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      user_id: currentUser.user_id,
      daily_minutes: tempDailyGoalMins
    })
  });
  closeEditGoalView();
  loadAppState();
}

function renderProfile() {
  if (!appState || !appState.user) return;
  const { user, daily_goal } = appState;
  const displayName = user.full_name || currentUser.full_name || user.username;

  document.getElementById("profile-avatar-initial").textContent = displayName.charAt(0).toUpperCase();
  document.getElementById("profile-handle-text").textContent = `@${user.username}`;
  document.getElementById("profile-val-name").textContent = displayName;
  document.getElementById("profile-val-username").textContent = user.username;
  document.getElementById("profile-val-email").textContent = user.email;

  const rawDate = user.created_at || currentUser.created_at || new Date().toISOString();
  const dt = new Date(rawDate);
  const formatted = dt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  document.getElementById("profile-joined-text").textContent = `Joined ${formatted}`;

  const hrs = Math.floor(daily_goal / 60);
  const mins = daily_goal % 60;
  const goalLabel = mins > 0 ? `${hrs}h ${mins}m` : `${hrs} ${hrs === 1 ? "hour" : "hours"}`;
  document.getElementById("profile-val-goal").textContent = `${goalLabel} >`;

  document.getElementById("profile-reminders-toggle").checked = Boolean(user.reminders_enabled);
}

function openProfileGoalEditor() {
  showView("dashboard");
  openEditGoalView();
}

async function toggleProfileReminders() {
  const enabled = document.getElementById("profile-reminders-toggle").checked ? 1 : 0;
  await fetch("/api/profile/reminders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      user_id: currentUser.user_id,
      reminders_enabled: enabled
    })
  });
}

// =========================================
// 4. HELPERS
// =========================================
function formatMins(totalMins) {
  if (totalMins < 60) return `${totalMins}m`;
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

// =========================================
// 5. FOCUS MODULE (3 MODES + WHEEL SHEETS + TAGS)
// =========================================
let focusConfig = {
  mode: "Timer",
  durationMinutes: 90,
  breaks: 1,
  breakDurationMinutes: 5,
  tag: "Untagged",
  tagColor: "#9ca3af",
  tagSelected: false
};

let tempWheelHours = 1;
let tempWheelMins = 30;
let tempWheelBreakMins = 5;
let wheelsInitialized = false;

function initFocusWheels() {
  if (wheelsInitialized) return;
  buildWheel("wheel-dur-hours", 0, 12, val => { tempWheelHours = val; });
  buildWheel("wheel-dur-mins", 0, 59, val => { tempWheelMins = val; });
  buildWheel("wheel-break-mins", 1, 20, val => { tempWheelBreakMins = val; });
  wheelsInitialized = true;
}

function buildWheel(containerId, min, max, onChange) {
  const el = document.getElementById(containerId);
  const items = [];
  for (let v = min; v <= max; v++) {
    items.push(`<div class="wheel-item" data-val="${v}" onclick="snapWheelTo('${containerId}', ${v - min})">${v}</div>`);
  }
  el.innerHTML = items.join("");

  el.addEventListener("scroll", () => {
    const idx = Math.round(el.scrollTop / 44);
    const clampedIdx = Math.max(0, Math.min(max - min, idx));
    const val = min + clampedIdx;
    onChange(val);
    el.querySelectorAll(".wheel-item").forEach((node, i) => {
      node.classList.toggle("active", i === clampedIdx);
    });
  });
}

function snapWheelTo(containerId, index) {
  const el = document.getElementById(containerId);
  if (!el) return;
  el.scrollTo({ top: index * 44, behavior: "smooth" });
}

function selectFocusMode(mode) {
  focusConfig.mode = mode;

  ["Timer", "Stopwatch", "Pomodoro"].forEach(m => {
    const btn = document.getElementById(`tab-mode-${m.toLowerCase()}`);
    if (btn) btn.classList.toggle("active", m === mode);
  });

  const standardPanel = document.getElementById("focus-standard-panel");
  const pomoPanel = document.getElementById("focus-pomodoro-panel");
  const durationRow = document.getElementById("focus-duration-row");
  const durationVal = document.getElementById("focus-duration-val");
  const durationChevron = document.getElementById("focus-duration-chevron");

  if (mode === "Pomodoro") {
    standardPanel.classList.add("hidden");
    pomoPanel.classList.remove("hidden");
  } else {
    pomoPanel.classList.add("hidden");
    standardPanel.classList.remove("hidden");

    if (mode === "Stopwatch") {
      durationRow.classList.remove("clickable");
      durationRow.onclick = null;
      durationVal.textContent = "No limit";
      if (durationChevron) durationChevron.classList.add("hidden");
    } else {
      durationRow.classList.add("clickable");
      durationRow.onclick = openDurationSheet;
      durationVal.textContent = formatDurationVerbose(focusConfig.durationMinutes);
      if (durationChevron) durationChevron.classList.remove("hidden");
    }
  }
}

function closeFocusSheets(e) {
  if (e && e.target !== e.currentTarget) return;
  ["sheet-duration", "sheet-breaks", "sheet-break-duration", "sheet-select-tag", "sheet-add-tag"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.add("hidden");
  });
}

// --- Sheet 1: Duration Wheel ---
function openDurationSheet() {
  if (focusConfig.mode !== "Timer") return;
  initFocusWheels();
  tempWheelHours = Math.floor(focusConfig.durationMinutes / 60);
  tempWheelMins = focusConfig.durationMinutes % 60;

  document.getElementById("sheet-duration").classList.remove("hidden");
  requestAnimationFrame(() => {
    document.getElementById("wheel-dur-hours").scrollTop = tempWheelHours * 44;
    document.getElementById("wheel-dur-mins").scrollTop = tempWheelMins * 44;
  });
}

function confirmDurationSheet() {
  let total = tempWheelHours * 60 + tempWheelMins;
  if (total < 1) total = 1;
  focusConfig.durationMinutes = total;
  document.getElementById("focus-duration-val").textContent = formatDurationVerbose(total);
  closeFocusSheets();
}

// --- Sheet 2: Break Count & Duration ---
function openBreaksSheet() {
  document.getElementById("sheet-break-count-val").textContent = focusConfig.breaks;
  document.getElementById("sheet-break-dur-val").textContent = `${focusConfig.breakDurationMinutes} min`;
  document.getElementById("sheet-break-dur-card").classList.toggle("disabled", focusConfig.breaks === 0);
  document.getElementById("sheet-breaks").classList.remove("hidden");
}

function stepSheetBreaks(delta) {
  focusConfig.breaks = Math.max(0, Math.min(8, focusConfig.breaks + delta));
  document.getElementById("sheet-break-count-val").textContent = focusConfig.breaks;
  document.getElementById("sheet-break-dur-card").classList.toggle("disabled", focusConfig.breaks === 0);
  syncBreaksRowLabel();
}

function syncBreaksRowLabel() {
  const { breaks } = focusConfig;
  const label = breaks === 0
    ? "No breaks"
    : `${breaks} ${breaks === 1 ? "break" : "breaks"}`;
  document.getElementById("focus-breaks-val").textContent = label;
}

function confirmBreaksSheet() {
  syncBreaksRowLabel();
  closeFocusSheets();
}

// --- Sheet 3: Break Duration Wheel (1-20 mins) ---
function openBreakDurSheet() {
  if (focusConfig.breaks === 0) return;
  initFocusWheels();
  tempWheelBreakMins = focusConfig.breakDurationMinutes;

  document.getElementById("sheet-breaks").classList.add("hidden");
  document.getElementById("sheet-break-duration").classList.remove("hidden");
  requestAnimationFrame(() => {
    document.getElementById("wheel-break-mins").scrollTop = (tempWheelBreakMins - 1) * 44;
  });
}

function confirmBreakDurSheet() {
  focusConfig.breakDurationMinutes = Math.max(1, Math.min(20, tempWheelBreakMins));
  syncBreaksRowLabel();
  document.getElementById("sheet-break-duration").classList.add("hidden");
  openBreaksSheet();
}

// --- Sheets 4 & 5: Select / Add / Edit Tag ---
let editingTagId = null;
let selectedSwatchColor = "#8b5cf6";

function getAvailableTags() {
  return (appState && Array.isArray(appState.tags)) ? appState.tags : [];
}

function applyTagBadge(badgeId, textId, tagName, tagColor) {
  const badge = document.getElementById(badgeId);
  const textEl = document.getElementById(textId);
  const color = tagColor || "#9ca3af";
  if (badge) {
    badge.style.setProperty("--tag-color", color);
  }
  if (textEl) {
    textEl.textContent = tagName || "Untagged";
  }
}

function syncFocusTagDisplay() {
  const { tag, tagColor, tagSelected } = focusConfig;
  ["std", "pomo"].forEach(suffix => {
    const badge = document.getElementById(`focus-tag-badge-${suffix}`);
    const placeholder = document.getElementById(`focus-tag-placeholder-${suffix}`);
    if (!badge || !placeholder) return;

    if (!tagSelected) {
      badge.classList.add("hidden");
      placeholder.classList.remove("hidden");
    } else {
      placeholder.classList.add("hidden");
      badge.classList.remove("hidden");
      applyTagBadge(`focus-tag-badge-${suffix}`, `focus-tag-label-${suffix}`, tag, tagColor);
    }
  });
}

function openSelectTagSheet() {
  renderTagOptionsList();
  document.getElementById("sheet-select-tag").classList.remove("hidden");
}

function renderTagOptionsList() {
  const listEl = document.getElementById("tag-options-list");
  const tags = getAvailableTags();

  const cardsHtml = tags.map(t => {
    const isSelected = focusConfig.tag === t.name;
    const safeName = t.name.replace(/'/g, "\\'");
    return `
      <div class="tag-option-card ${isSelected ? "selected" : ""}" onclick="chooseFocusTag('${safeName}', '${t.color}')">
        <div class="tag-option-left">
          <span class="tag-radio"></span>
          <span class="tag-color-circle" style="background: ${t.color};"></span>
          <span class="tag-option-name" style="color: ${t.color};">${t.name}</span>
        </div>
        <button type="button" class="tag-edit-btn" title="Edit tag" onclick="event.stopPropagation(); openEditTagSheet(${t.id}, '${safeName}', '${t.color}')">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
          </svg>
        </button>
      </div>
    `;
  }).join("");

  const untaggedSelected = focusConfig.tag === "Untagged";
  const untaggedHtml = `
    <div class="tag-option-card ${untaggedSelected ? "selected" : ""}" onclick="chooseFocusTag('Untagged', '#9ca3af')">
      <div class="tag-option-left">
        <span class="tag-radio"></span>
        <span class="tag-color-circle" style="background: #9ca3af;"></span>
        <span class="tag-option-name" style="color: #9ca3af;">Untagged</span>
      </div>
    </div>
  `;

  listEl.innerHTML = cardsHtml + untaggedHtml;
}

function chooseFocusTag(name, color) {
  focusConfig.tag = name;
  focusConfig.tagColor = color;
  focusConfig.tagSelected = true;
  syncFocusTagDisplay();
  closeFocusSheets();
}

function openAddTagSheet() {
  editingTagId = null;
  document.getElementById("add-tag-modal-title").textContent = "Add Tag";
  document.getElementById("tag-save-btn").textContent = "Add";
  document.getElementById("tag-name-input").value = "";
  pickTagColor("#8b5cf6");
  updateAddTagBtnState();

  document.getElementById("sheet-select-tag").classList.add("hidden");
  document.getElementById("sheet-add-tag").classList.remove("hidden");
  document.getElementById("tag-name-input").focus();
}

function openEditTagSheet(id, name, color) {
  editingTagId = id;
  document.getElementById("add-tag-modal-title").textContent = "Edit Tag";
  document.getElementById("tag-save-btn").textContent = "Save";
  document.getElementById("tag-name-input").value = name;
  pickTagColor(color);
  updateAddTagBtnState();

  document.getElementById("sheet-select-tag").classList.add("hidden");
  document.getElementById("sheet-add-tag").classList.remove("hidden");
  document.getElementById("tag-name-input").focus();
}

function backToSelectTag() {
  document.getElementById("sheet-add-tag").classList.add("hidden");
  openSelectTagSheet();
}

function pickTagColor(hex, btnEl) {
  selectedSwatchColor = hex;
  document.querySelectorAll("#tag-color-swatches .tag-swatch").forEach(sw => {
    sw.classList.toggle("selected", btnEl ? sw === btnEl : sw.dataset.color === hex);
  });
}

function updateAddTagBtnState() {
  const hasText = document.getElementById("tag-name-input").value.trim().length > 0;
  document.getElementById("tag-save-btn").classList.toggle("ready", hasText);
}

async function saveTagEntry() {
  const name = document.getElementById("tag-name-input").value.trim();
  if (!name) return;

  const uid = currentUser ? (currentUser.id || currentUser.user_id) : null;
  if (!appState) appState = {};
  if (!Array.isArray(appState.tags)) appState.tags = [];

  let savedTag = {
    id: editingTagId || Date.now(),
    name,
    color: selectedSwatchColor
  };

  if (uid) {
    try {
      const res = await fetch("/api/tags", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          user_id: uid,
          id: editingTagId,
          name,
          color: selectedSwatchColor
        })
      });
      if (res.ok) {
        const data = await res.json();
        if (data.tag) savedTag = data.tag;
      }
    } catch (err) {
      console.error("Tag API error:", err);
    }
  }

  if (editingTagId) {
    const idx = appState.tags.findIndex(t => t.id === editingTagId);
    if (idx !== -1) appState.tags[idx] = savedTag;
  } else {
    appState.tags.push(savedTag);
  }

  focusConfig.tag = savedTag.name;
  focusConfig.tagColor = savedTag.color;
  focusConfig.tagSelected = true;
  syncFocusTagDisplay();
  backToSelectTag();
}

function formatDurationVerbose(totalMins) {
  if (totalMins < 60) return `${totalMins}min`;
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return mins > 0 ? `${hrs}hr ${mins}min` : `${hrs}hr`;
}

// =========================================
// 6. ACTIVE FOCUS, END CONFIRMATION & SUMMARY
// =========================================
let activeSession = {
  intervalId: null,
  isRunning: false,
  isBreak: false,
  mode: "Timer",
  tag: "Untagged",
  targetSeconds: 5400,
  elapsedWorkSeconds: 0,
  pomoCycleSeconds: 0,
  breakRemainingSeconds: 300,
  breakTotalSeconds: 300,
  breaksLeft: 1,
  startDateObj: null,
  startTimeStr: ""
};

let pendingSummaryData = null;

function setFocusSubView(viewName) {
  ["focus-setup-panel", "focus-active-panel", "focus-confirm-end-panel", "focus-summary-panel"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle("hidden", id !== viewName);
  });
}

function formatClockDigits(totalSecs, forceHours = false) {
  const s = Math.max(0, Math.floor(totalSecs));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = n => String(n).padStart(2, "0");

  if (hrs > 0 || forceHours) {
    return `${hrs}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

function getCurrentTimeHHMM() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

function formatTime12Hour(dateObj) {
  let hrs = dateObj.getHours();
  const mins = String(dateObj.getMinutes()).padStart(2, "0");
  const ampm = hrs >= 12 ? "PM" : "AM";
  hrs = hrs % 12 || 12;
  return `${hrs}:${mins}${ampm}`;
}

function formatSummaryDuration(totalSeconds) {
  const totalMins = Math.floor(totalSeconds / 60);
  if (totalMins < 1) {
    return `${Math.max(1, totalSeconds)} sec`;
  }
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs > 0 && mins > 0) return `${hrs}hr ${mins} min`;
  if (hrs > 0) return `${hrs}hr`;
  return `${mins} min`;
}

function startConfiguredFocus() {
  clearInterval(activeSession.intervalId);

  const mode = focusConfig.mode;
  const targetSecs = mode === "Timer" ? focusConfig.durationMinutes * 60 : 0;
  const breakSecs = mode === "Pomodoro" ? 5 * 60 : focusConfig.breakDurationMinutes * 60;
  const now = new Date();

activeSession = {
    intervalId: null,
    isRunning: true,
    isBreak: false,
    mode,
    tag: focusConfig.tag || "Untagged",
    tagColor: focusConfig.tagColor || "#9ca3af",
    targetSeconds: targetSecs,
    elapsedWorkSeconds: 0,
    pomoCycleSeconds: 0,
    breakRemainingSeconds: breakSecs,
    breakTotalSeconds: breakSecs,
    breaksLeft: mode === "Pomodoro" ? 99 : focusConfig.breaks,
    startDateObj: now,
    startTimeStr: getCurrentTimeHHMM()
  };

  setFocusSubView("focus-active-panel");
  applyTagBadge("active-tag-badge", "active-tag-header", activeSession.tag, activeSession.tagColor);

  renderActiveTimerUI();
  activeSession.intervalId = setInterval(tickActiveSession, 1000);

}

function tickActiveSession() {
  if (!activeSession.isRunning) return;

  if (activeSession.isBreak) {
    activeSession.breakRemainingSeconds -= 1;
    if (activeSession.breakRemainingSeconds <= 0) {
      endActiveBreak();
      return;
    }
    renderActiveTimerUI();
    return;
  }

  // Work Phase
  activeSession.elapsedWorkSeconds += 1;

  if (activeSession.mode === "Timer") {
    if (activeSession.elapsedWorkSeconds >= activeSession.targetSeconds) {
      renderActiveTimerUI();
      openSessionSummary(true);
      return;
    }
  } else if (activeSession.mode === "Pomodoro") {
    activeSession.pomoCycleSeconds += 1;
    if (activeSession.pomoCycleSeconds >= 25 * 60) {
      activeSession.pomoCycleSeconds = 0;
      triggerActiveBreak();
      return;
    }
  }

  renderActiveTimerUI();
}

function renderActiveTimerUI() {
  const ringStage = document.getElementById("active-ring-box");
  const modeLabel = document.getElementById("active-mode-subtitle");
  const clockEl = document.getElementById("active-clock-display");
  const breakBtn = document.getElementById("active-break-pill");
  const runCtrls = document.getElementById("active-running-controls");
  const pauseCtrls = document.getElementById("active-paused-controls");

  runCtrls.classList.toggle("hidden", !activeSession.isRunning);
  pauseCtrls.classList.toggle("hidden", activeSession.isRunning);

  if (activeSession.isBreak) {
    ringStage.classList.add("on-break");
    modeLabel.textContent = "Break";
    clockEl.textContent = formatClockDigits(activeSession.breakRemainingSeconds, false);
    breakBtn.classList.remove("hidden");
    breakBtn.textContent = "End break";
    breakBtn.onclick = endActiveBreak;

    const pct = (activeSession.breakRemainingSeconds / activeSession.breakTotalSeconds) * 100;
    ringStage.style.setProperty("--progress", Math.max(0, Math.min(100, pct)));
    return;
  }

  ringStage.classList.remove("on-break");
  modeLabel.textContent = activeSession.mode;
  breakBtn.onclick = triggerActiveBreak;

  if (activeSession.mode === "Timer") {
    const remaining = Math.max(0, activeSession.targetSeconds - activeSession.elapsedWorkSeconds);
    clockEl.textContent = formatClockDigits(remaining, activeSession.targetSeconds >= 3600);
    const pct = (remaining / activeSession.targetSeconds) * 100;
    ringStage.style.setProperty("--progress", Math.max(0, Math.min(100, pct)));

    if (activeSession.breaksLeft > 0) {
      breakBtn.classList.remove("hidden");
      breakBtn.textContent = "Take a break";
    } else {
      breakBtn.classList.add("hidden");
    }
  } else if (activeSession.mode === "Stopwatch") {
    clockEl.textContent = formatClockDigits(activeSession.elapsedWorkSeconds, false);
    ringStage.style.setProperty("--progress", 100);

    if (activeSession.breaksLeft > 0) {
      breakBtn.classList.remove("hidden");
      breakBtn.textContent = "Take a break";
    } else {
      breakBtn.classList.add("hidden");
    }
  } else {
    // Pomodoro: automated 25-min cycle, only Pause shown during work
    clockEl.textContent = formatClockDigits(activeSession.elapsedWorkSeconds, false);
    const pct = (activeSession.pomoCycleSeconds / (25 * 60)) * 100;
    ringStage.style.setProperty("--progress", Math.max(0, Math.min(100, pct)));
    breakBtn.classList.add("hidden");
  }
}

function triggerActiveBreak() {
  if (activeSession.isBreak) return;
  if (activeSession.mode !== "Pomodoro" && activeSession.breaksLeft <= 0) return;

  if (activeSession.mode !== "Pomodoro") {
    activeSession.breaksLeft -= 1;
  }
  const bSecs = activeSession.mode === "Pomodoro" ? 5 * 60 : focusConfig.breakDurationMinutes * 60;
  activeSession.isBreak = true;
  activeSession.isRunning = true;
  activeSession.breakTotalSeconds = bSecs;
  activeSession.breakRemainingSeconds = bSecs;
  renderActiveTimerUI();
}

function endActiveBreak() {
  activeSession.isBreak = false;
  activeSession.isRunning = true;
  renderActiveTimerUI();
}

function pauseActiveFocus() {
  activeSession.isRunning = false;
  renderActiveTimerUI();
}

function resumeActiveFocus() {
  activeSession.isRunning = true;
  renderActiveTimerUI();
}

// --- End Session Confirmation Flow ---

function finishActiveFocus(completedNaturally) {
  if (completedNaturally) {
    openSessionSummary(true);
  } else {
    promptEndSession();
  }
}

function promptEndSession() {
  activeSession.isRunning = false;
  setFocusSubView("focus-confirm-end-panel");
}

function cancelEndSession() {
  setFocusSubView("focus-active-panel");
  renderActiveTimerUI();
}

function confirmEndSession() {
  openSessionSummary(false);
}

// --- Mode-Aware Session Summary ---
function openSessionSummary(completedNaturally) {
  clearInterval(activeSession.intervalId);
  activeSession.isRunning = false;

  const endObj = new Date();
  const startObj = activeSession.startDateObj || endObj;

  const effectiveSeconds = (activeSession.mode === "Timer" && completedNaturally)
    ? activeSession.targetSeconds
    : activeSession.elapsedWorkSeconds;

  // Store exact fractional minutes so seconds stay accurate (e.g., 1s = 0.0167m, not 1m)
  const loggedMinutes = Number((effectiveSeconds / 60).toFixed(4));

  pendingSummaryData = {
    mode: activeSession.mode,
    tag: activeSession.tag || "Untagged",
    durationMinutes: loggedMinutes,
    effectiveSeconds,
    startTime24: activeSession.startTimeStr || getCurrentTimeHHMM(),
    endTime24: getCurrentTimeHHMM()
  };

  document.getElementById("summary-time-range").textContent =
    `${formatTime12Hour(startObj)} - ${formatTime12Hour(endObj)}`;
  document.getElementById("summary-duration-val").textContent =
    formatSummaryDuration(effectiveSeconds);

  const modeEl = document.getElementById("summary-mode-val");
  if (modeEl) modeEl.textContent = activeSession.mode;

  applyTagBadge("summary-tag-badge", "summary-tag-val", activeSession.tag, activeSession.tagColor);

  const nameInput = document.getElementById("summary-session-name");
  if (nameInput) nameInput.value = "";
  document.getElementById("summary-task-input").value = "";

  setFocusSubView("focus-summary-panel");
}

function animateDashboardRingGain(prevMinutes, newMinutes, dailyGoal, gainedLabel) {
  const ringEl = document.getElementById("dash-progress-ring");
  const mainEl = document.getElementById("dash-ring-main");
  if (!ringEl || !mainEl || dailyGoal <= 0) return;

  const startPct = Math.min(100, (prevMinutes / dailyGoal) * 100);
  const endPct = Math.min(100, (newMinutes / dailyGoal) * 100);

  // 1. Hold at previous state momentarily so the user sees the jump
  ringEl.style.transition = "none";
  ringEl.style.setProperty("--percent", startPct.toFixed(2));
  mainEl.textContent = formatRingDuration(prevMinutes);

  // Remove any leftover toast
  const oldToast = ringEl.querySelector(".ring-gain-toast");
  if (oldToast) oldToast.remove();

  requestAnimationFrame(() => {
    setTimeout(() => {
      // 2. Trigger smooth arc sweep + emerald glow pulse
      ringEl.style.transition = "";
      ringEl.style.setProperty("--percent", endPct.toFixed(2));
      ringEl.classList.remove("celebrate-pulse");
      void ringEl.offsetWidth;
      ringEl.classList.add("celebrate-pulse");

      // 3. Floating "+X min" dopamine badge
      if (gainedLabel) {
        const toast = document.createElement("div");
        toast.className = "ring-gain-toast";
        toast.textContent = `+${gainedLabel}`;
        ringEl.appendChild(toast);
        setTimeout(() => toast.remove(), 1900);
      }

      // 4. Smoothly count up the center duration digits over 1000ms
      const durationMs = 1000;
      const startTime = performance.now();

      function stepCounter(now) {
        const progress = Math.min(1, (now - startTime) / durationMs);
        // Ease-out cubic curve matching CSS ring sweep
        const eased = 1 - Math.pow(1 - progress, 3);
        const currentVal = prevMinutes + (newMinutes - prevMinutes) * eased;
        mainEl.textContent = formatRingDuration(currentVal);

        if (progress < 1) {
          requestAnimationFrame(stepCounter);
        } else {
          mainEl.textContent = formatRingDuration(newMinutes);
        }
      }

      requestAnimationFrame(stepCounter);
    }, 180);
  });
}

async function saveCompletedSession() {
  if (!pendingSummaryData) {
    setFocusSubView("focus-setup-panel");
    return;
  }

  const uid = currentUser ? (currentUser.id || currentUser.user_id) : null;
  const sessionName = (document.getElementById("summary-session-name")?.value || "").trim();
  const focusNotes = (document.getElementById("summary-task-input")?.value || "").trim();

  let taskLabel = pendingSummaryData.tag;
  if (sessionName && focusNotes) {
    taskLabel = `${sessionName} — ${focusNotes}`;
  } else if (sessionName) {
    taskLabel = sessionName;
  } else if (focusNotes) {
    taskLabel = focusNotes;
  }

  const prevTodayMinutes = appState ? (Number(appState.today_minutes) || 0) : 0;
  const gainedMinutes = Number(pendingSummaryData.durationMinutes) || 0;
  const gainedLabel = formatSummaryDuration(pendingSummaryData.effectiveSeconds);

  if (uid) {
    try {
      await fetch("/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          user_id: uid,
          mode: pendingSummaryData.mode,
          task_label: taskLabel,
          tag: pendingSummaryData.tag,
          duration_minutes: gainedMinutes,
          start_time: pendingSummaryData.startTime24,
          end_time: pendingSummaryData.endTime24
        })
      });
      if (typeof loadAppState === "function") {
        await loadAppState();
      }
    } catch (err) {
      console.error("Failed to save session:", err);
    }
  }

  const updatedTodayMinutes = appState ? (Number(appState.today_minutes) || prevTodayMinutes + gainedMinutes) : prevTodayMinutes + gainedMinutes;
  const dailyGoal = appState ? (Number(appState.daily_goal) || 180) : 180;

  pendingSummaryData = null;
  setFocusSubView("focus-setup-panel");

  // Navigate to Dashboard and trigger the ring fill + counter roll-up
  if (typeof showView === "function") {
    showView("dashboard");
  }
  animateDashboardRingGain(prevTodayMinutes, updatedTodayMinutes, dailyGoal, gainedLabel);
}

function discardCompletedSession() {
  pendingSummaryData = null;
  setFocusSubView("focus-setup-panel");
}