let currentUser = null;
let authMode = "login";
let dashboardData = null;

// Timer state
let timerMode = "Pomodoro";
let targetSeconds = 25 * 60;
let remainingSeconds = 25 * 60;
let elapsedSeconds = 0;
let timerInterval = null;
let isRunning = false;

const DAILY_RING_CIRCUMFERENCE = 2 * Math.PI * 94;
const TIMER_RING_CIRCUMFERENCE = 2 * Math.PI * 112;

window.addEventListener("DOMContentLoaded", () => {
  const dailyCircle = document.getElementById("daily-ring-circle");
  const timerCircle = document.getElementById("timer-ring-circle");
  dailyCircle.style.strokeDasharray = DAILY_RING_CIRCUMFERENCE;
  timerCircle.style.strokeDasharray = TIMER_RING_CIRCUMFERENCE;

  const savedUser = sessionStorage.getItem("chronolog_user");
  if (savedUser) {
    currentUser = JSON.parse(savedUser);
    enterApp();
  }
});

// --- AUTHENTICATION ---
/* =========================================
   1. AUTHENTICATION UI & SUBMISSION
   ========================================= */

function switchAuthTab(mode) {
  authMode = mode;
  const isRegister = mode === 'register';

  document.getElementById('email-group').classList.toggle('hidden', !isRegister);
  document.getElementById('auth-email').required = isRegister;
  document.getElementById('switch-to-register').classList.toggle('hidden', isRegister);
  document.getElementById('switch-to-login').classList.toggle('hidden', !isRegister);

  document.getElementById('auth-heading').textContent = isRegister ? 'Get Started' : 'Welcome Back';
  document.getElementById('auth-submit-btn').textContent = isRegister ? 'Sign Up' : 'Sign in';
  document.getElementById('auth-password').autocomplete = isRegister ? 'new-password' : 'current-password';
  document.getElementById('auth-error').classList.add('hidden');
}

// Keep your existing handleAuthSubmit(event) logic below (it uses authMode, #auth-username, #auth-email, #auth-password, and #auth-error)

async function handleAuthSubmit(e) {
  e.preventDefault();
  const username = document.getElementById("auth-username").value.trim();
  const email = document.getElementById("auth-email").value.trim();
  const password = document.getElementById("auth-password").value;
  const errEl = document.getElementById("auth-error");

  const endpoint = authMode === "login" ? "/api/login" : "/api/register";
  const payload = authMode === "login" ? { username, password } : { username, email, password };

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
  document.getElementById("user-display").textContent = currentUser.username;
  loadDashboard();
  showView("dashboard");
}

function logout() {
  stopTimerInterval();
  sessionStorage.removeItem("chronolog_user");
  currentUser = null;
  document.getElementById("app-shell").classList.add("hidden");
  document.getElementById("auth-view").classList.remove("hidden");
}

// --- NAVIGATION ---
function showView(viewName) {
  ["dashboard-view", "timer-view", "analytics-view"].forEach(id => {
    document.getElementById(id).classList.add("hidden");
  });
  document.getElementById(`${viewName}-view`).classList.remove("hidden");

  document.getElementById("nav-dashboard").classList.toggle("active", viewName === "dashboard");
  document.getElementById("nav-analytics").classList.toggle("active", viewName === "analytics");

  if (viewName === "dashboard" || viewName === "analytics") {
    loadDashboard();
  }
}

// --- DASHBOARD & ANALYTICS DATA ---
async function loadDashboard() {
  if (!currentUser) return;
  const res = await fetch(`/api/dashboard/${currentUser.user_id}`);
  dashboardData = await res.json();

  const { today_minutes, week_minutes, month_minutes, goals, streak, chart_days, mode_breakdown, recent_sessions } = dashboardData;

  document.getElementById("streak-pill").textContent = `🔥 ${streak} Day Streak`;

  // Hero Ring
  const pct = Math.min(100, Math.round((today_minutes / goals.daily_minutes) * 100));
  const offset = DAILY_RING_CIRCUMFERENCE - (pct / 100) * DAILY_RING_CIRCUMFERENCE;
  document.getElementById("daily-ring-circle").style.strokeDashoffset = offset;
  document.getElementById("ring-today-time").textContent = formatMins(today_minutes);
  document.getElementById("ring-goal-sub").textContent = `of ${formatMins(goals.daily_minutes)} daily goal`;
  document.getElementById("ring-percent").textContent = `${pct}%`;

  // Rollup Cards
  document.getElementById("stat-today").textContent = formatMins(today_minutes);
  document.getElementById("stat-week").textContent = formatMins(week_minutes);
  document.getElementById("stat-month").textContent = formatMins(month_minutes);

  document.getElementById("bar-today").style.width = `${Math.min(100, (today_minutes / goals.daily_minutes) * 100)}%`;
  document.getElementById("bar-week").style.width = `${Math.min(100, (week_minutes / goals.weekly_minutes) * 100)}%`;
  document.getElementById("bar-month").style.width = `${Math.min(100, (month_minutes / goals.monthly_minutes) * 100)}%`;

  renderAnalytics(chart_days, mode_breakdown, recent_sessions);
}

function renderAnalytics(chartDays, modeBreakdown, sessions) {
  const chartEl = document.getElementById("weekly-chart");
  const maxMins = Math.max(60, ...chartDays.map(d => d.minutes));
  chartEl.innerHTML = chartDays.map(d => {
    const heightPct = Math.round((d.minutes / maxMins) * 100);
    return `
      <div class="chart-col">
        <span class="chart-val">${d.minutes}m</span>
        <div class="chart-bar" style="height: ${Math.max(4, heightPct)}%"></div>
        <span class="chart-day">${d.date}</span>
      </div>
    `;
  }).join("");

  const modesEl = document.getElementById("mode-breakdown-list");
  const entries = Object.entries(modeBreakdown);
  modesEl.innerHTML = entries.length
    ? entries.map(([mode, mins]) => `
        <div class="breakdown-item">
          <span>${mode}</span>
          <strong>${formatMins(mins)}</strong>
        </div>
      `).join("")
    : `<p class="muted-text">No sessions logged yet.</p>`;

  const tbody = document.getElementById("session-history-body");
  tbody.innerHTML = sessions.length
    ? sessions.map(s => `
        <tr>
          <td>${s.session_date}</td>
          <td>${s.task_label}</td>
          <td>${s.mode}</td>
          <td>${s.duration_minutes} mins</td>
          <td>${s.status}</td>
        </tr>
      `).join("")
    : `<tr><td colspan="5" class="muted-text">Complete your first session to see logs here.</td></tr>`;
}

// --- TIMER WORKSPACE ---
function launchTimerMode(mode, defaultMins) {
  stopTimerInterval();
  timerMode = mode;
  elapsedSeconds = 0;

  document.getElementById("active-mode-badge").textContent = mode.toUpperCase();
  document.getElementById("custom-duration-row").classList.toggle("hidden", mode !== "Custom Timer");
  document.getElementById("blocker-status-note").textContent = "";

  if (mode === "Stopwatch") {
    targetSeconds = 0;
    remainingSeconds = 0;
  } else {
    targetSeconds = defaultMins * 60;
    remainingSeconds = targetSeconds;
  }

  updateTimerDisplay();
  resetTimerButtons();
  showView("timer");
}

function updateCustomDuration() {
  const mins = Math.max(1, parseInt(document.getElementById("custom-minutes-input").value || "25", 10));
  targetSeconds = mins * 60;
  remainingSeconds = targetSeconds;
  updateTimerDisplay();
}

async function startTimer() {
  if (isRunning) return;
  isRunning = true;

  document.getElementById("btn-timer-start").classList.add("hidden");
  document.getElementById("btn-timer-pause").classList.remove("hidden");
  document.getElementById("btn-timer-finish").classList.remove("hidden");
  document.getElementById("timer-status-text").textContent = "Focus session in progress...";

  if (document.getElementById("site-blocker-checkbox").checked) {
    const res = await fetch("/api/blocker", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enable: true })
    });
    const data = await res.json();
    document.getElementById("blocker-status-note").textContent = data.note;
  }

  timerInterval = setInterval(() => {
    elapsedSeconds++;
    if (timerMode !== "Stopwatch") {
      remainingSeconds--;
      if (remainingSeconds <= 0) {
        completeSession(false);
        return;
      }
    }
    updateTimerDisplay();
  }, 1000);
}

function pauseTimer() {
  stopTimerInterval();
  document.getElementById("btn-timer-start").textContent = "Resume";
  document.getElementById("btn-timer-start").classList.remove("hidden");
  document.getElementById("btn-timer-pause").classList.add("hidden");
  document.getElementById("timer-status-text").textContent = "Paused";
}

async function completeSession(isEarlyFinish) {
  stopTimerInterval();
  playChime();

  const loggedMinutes = timerMode === "Stopwatch" || isEarlyFinish
    ? Math.max(1, Math.round(elapsedSeconds / 60))
    : Math.round(targetSeconds / 60);

  const taskLabel = document.getElementById("session-task-input").value.trim() || "General Study";

  await fetch("/api/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      user_id: currentUser.user_id,
      mode: timerMode,
      task_label: taskLabel,
      duration_minutes: loggedMinutes,
      status: "completed"
    })
  });

  showView("dashboard");
}

async function cancelTimer() {
  stopTimerInterval();
  await fetch("/api/blocker", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enable: false })
  });
  showView("dashboard");
}

function stopTimerInterval() {
  isRunning = false;
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
}

function resetTimerButtons() {
  document.getElementById("btn-timer-start").textContent = "Start Session";
  document.getElementById("btn-timer-start").classList.remove("hidden");
  document.getElementById("btn-timer-pause").classList.add("hidden");
  document.getElementById("btn-timer-finish").classList.add("hidden");
  document.getElementById("timer-status-text").textContent = "Ready to begin";
}

function updateTimerDisplay() {
  const displaySecs = timerMode === "Stopwatch" ? elapsedSeconds : remainingSeconds;
  const mins = Math.floor(displaySecs / 60);
  const secs = displaySecs % 60;
  document.getElementById("timer-clock-display").textContent =
    `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;

  const ringEl = document.getElementById("timer-ring-circle");
  if (timerMode === "Stopwatch") {
    const cycle = (elapsedSeconds % 3600) / 3600;
    ringEl.style.strokeDashoffset = TIMER_RING_CIRCUMFERENCE * (1 - cycle);
  } else {
    const ratio = targetSeconds > 0 ? remainingSeconds / targetSeconds : 0;
    ringEl.style.strokeDashoffset = TIMER_RING_CIRCUMFERENCE * (1 - ratio);
  }
}

// --- GOAL MODAL ---
function openGoalModal() {
  if (!dashboardData) return;
  document.getElementById("goal-daily-input").value = dashboardData.goals.daily_minutes;
  document.getElementById("goal-weekly-input").value = dashboardData.goals.weekly_minutes;
  document.getElementById("goal-monthly-input").value = dashboardData.goals.monthly_minutes;
  document.getElementById("goal-modal").classList.remove("hidden");
}

function closeGoalModal() {
  document.getElementById("goal-modal").classList.add("hidden");
}

async function saveGoals() {
  const daily_minutes = parseInt(document.getElementById("goal-daily-input").value, 10);
  const weekly_minutes = parseInt(document.getElementById("goal-weekly-input").value, 10);
  const monthly_minutes = parseInt(document.getElementById("goal-monthly-input").value, 10);

  await fetch("/api/goals", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      user_id: currentUser.user_id,
      daily_minutes,
      weekly_minutes,
      monthly_minutes
    })
  });

  closeGoalModal();
  loadDashboard();
}

// --- HELPERS ---
function formatMins(totalMins) {
  if (totalMins < 60) return `${totalMins}m`;
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

function playChime() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.8);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.8);
  } catch (_) {}
}