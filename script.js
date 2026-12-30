const FIREBASE_URL = "https://aerospace-ece-default-rtdb.firebaseio.com/aerosense/live.json";
const POLL_INTERVAL_MS = 1500;
const ADC_THRESHOLD = 1600;
const ADC_MAX_SCALE = 3200;
const MAX_HISTORY_POINTS = 20;
const MAX_NOTIFICATIONS = 25;

const state = {
  demoMode: false,
  wasInAlert: null,
  lastCloudMsg: null,
  notifications: [],
  history: {
    mq137: [],
    mq4: []
  }
};

const dom = {
  connBadge: document.getElementById("connBadge"),
  connText: document.getElementById("connText"),
  simBtn: document.getElementById("simBtn"),
  alertBanner: document.getElementById("alertBanner"),
  alertText: document.getElementById("alertText"),
  canvas: document.getElementById("trendCanvas"),
  notifList: document.getElementById("notifList"),
  clearNotifBtn: document.getElementById("clearNotifBtn")
};

function updateSimButton() {
  dom.simBtn.textContent = state.demoMode ? "Demo Mode: ON" : "Demo Mode: OFF";
  dom.simBtn.classList.toggle("active", state.demoMode);
  dom.simBtn.setAttribute("aria-pressed", String(state.demoMode));
}

function setConnectionStatus(isOnline, label) {
  dom.connBadge.className = `badge ${isOnline ? "live" : "offline"}`;
  dom.connText.textContent = label;
}

function addNotification(type, tag, message) {
  const entry = {
    type,
    tag,
    message,
    time: new Date().toLocaleTimeString()
  };
  state.notifications.unshift(entry);
  if (state.notifications.length > MAX_NOTIFICATIONS) {
    state.notifications.pop();
  }
  renderNotifications();
}

function renderNotifications() {
  if (state.notifications.length === 0) {
    dom.notifList.innerHTML =
      '<li class="notif-empty">No alerts yet. Monitoring live telemetry...</li>';
    return;
  }

  dom.notifList.innerHTML = "";
  state.notifications.forEach((item) => {
    const li = document.createElement("li");
    li.className = `notif-item type-${item.type}`;

    const main = document.createElement("div");
    main.className = "notif-main";

    const tagEl = document.createElement("span");
    tagEl.className = "notif-tag";
    tagEl.textContent = item.tag;

    const msgEl = document.createElement("span");
    msgEl.className = "notif-msg";
    msgEl.textContent = item.message;

    const timeEl = document.createElement("span");
    timeEl.className = "notif-time";
    timeEl.textContent = item.time;

    main.appendChild(tagEl);
    main.appendChild(msgEl);
    li.appendChild(main);
    li.appendChild(timeEl);
    dom.notifList.appendChild(li);
  });
}

function updateGasCard({ cardId, valId, unitId, barId, value, enabled }) {
  const card = document.getElementById(cardId);
  const valEl = document.getElementById(valId);
  const unitEl = unitId ? document.getElementById(unitId) : null;
  const barEl = document.getElementById(barId);

  if (!enabled) {
    valEl.textContent = "OFF";
    if (unitEl) unitEl.style.display = "none";
    barEl.style.width = "0%";
    card.classList.remove("is-alert");
    card.classList.add("is-disabled");
    return;
  }

  const numericVal = Number(value) || 0;
  const isOverThreshold = numericVal > ADC_THRESHOLD;
  const pct = Math.min(100, Math.round((numericVal / ADC_MAX_SCALE) * 100));

  valEl.textContent = numericVal;
  if (unitEl) unitEl.style.display = "inline";
  barEl.style.width = `${pct}%`;
  barEl.style.backgroundColor = isOverThreshold ? "#dc2626" : "#0284c7";

  card.classList.remove("is-disabled");
  card.classList.toggle("is-alert", isOverThreshold);
}

function updateClimateCard(valId, value) {
  const el = document.getElementById(valId);
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    el.textContent = "ERR";
    return;
  }
  el.textContent = Number(value).toFixed(1);
}

function updateAlertBanner(data) {
  const leaks = [];
  if (Number(data.mq137) > ADC_THRESHOLD) {
    leaks.push(`Ammonia MQ-137 (${Number(data.mq137)} ADC)`);
  }
  if (data.useMQ4 && Number(data.mq4) > ADC_THRESHOLD) {
    leaks.push(`Methane MQ-4 (${Number(data.mq4)} ADC)`);
  }

  const isAlert = Boolean(data.alert) || leaks.length > 0;
  const icon = dom.alertBanner.querySelector(".banner-icon");

  if (isAlert) {
    dom.alertBanner.className = "banner alert";
    icon.innerHTML = "&#9888;";
    dom.alertText.textContent =
      leaks.length > 0
        ? `CRITICAL ALERT: ${leaks.join(" & ")} LEAK DETECTED!`
        : "CRITICAL ALERT: ESP32 HARDWARE ALARM ACTIVE!";
  } else {
    dom.alertBanner.className = "banner normal";
    icon.innerHTML = "&#10003;";
    dom.alertText.textContent = "STATUS: AIR QUALITY NORMAL — ALL SENSORS WITHIN SAFE LIMITS";
  }

  // Mirror cloud message if ESP32 writes message/notification to Firebase
  const cloudMsg = data.message || data.notification || data.telegramMsg || null;
  if (cloudMsg && cloudMsg !== state.lastCloudMsg) {
    state.lastCloudMsg = cloudMsg;
    addNotification(isAlert ? "alert" : "info", "Telegram / ESP32", String(cloudMsg));
  }

  // Log state transitions (Normal -> Alert and Alert -> Normal)
  if (state.wasInAlert === null) {
    state.wasInAlert = isAlert;
    if (isAlert && !cloudMsg) {
      const detail = leaks.length > 0 ? leaks.join(", ") : "ESP32 Alert Active";
      addNotification("alert", "Gas Alert", `${detail} — Temp: ${data.temp ?? "--"}°C, Hum: ${data.hum ?? "--"}%`);
    }
  } else if (isAlert !== state.wasInAlert) {
    state.wasInAlert = isAlert;
    if (isAlert) {
      const detail = leaks.length > 0 ? leaks.join(", ") : "ESP32 Alert Active";
      addNotification("alert", "Gas Alert", `${detail} — Temp: ${data.temp ?? "--"}°C, Hum: ${data.hum ?? "--"}%`);
    } else {
      addNotification("normal", "Resolved", "Air quality returned to normal — all sensors within safe limits.");
    }
  }
}

function pushHistory(key, value) {
  state.history[key].push(value);
  if (state.history[key].length > MAX_HISTORY_POINTS) {
    state.history[key].shift();
  }
}

function drawChart() {
  const canvas = dom.canvas;
  const rect = canvas.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;

  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);

  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);

  const w = rect.width;
  const h = rect.height;
  const pad = { top: 12, right: 12, bottom: 20, left: 42 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  ctx.clearRect(0, 0, w, h);

  // Horizontal grid lines & Y-axis labels
  ctx.font = "11px system-ui, -apple-system, sans-serif";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";

  const gridSteps = 4;
  for (let i = 0; i <= gridSteps; i++) {
    const val = Math.round((ADC_MAX_SCALE / gridSteps) * i);
    const y = pad.top + plotH - (i / gridSteps) * plotH;

    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(w - pad.right, y);
    ctx.stroke();

    ctx.fillStyle = "#64748b";
    ctx.fillText(String(val), pad.left - 8, y);
  }

  // Threshold dashed line
  const threshY = pad.top + plotH - (ADC_THRESHOLD / ADC_MAX_SCALE) * plotH;
  ctx.strokeStyle = "rgba(220, 38, 38, 0.55)";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 5]);
  ctx.beginPath();
  ctx.moveTo(pad.left, threshY);
  ctx.lineTo(w - pad.right, threshY);
  ctx.stroke();
  ctx.setLineDash([]);

  const drawSeries = (series, color) => {
    if (series.length < 2) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.25;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();

    series.forEach((val, idx) => {
      const clamped = Math.max(0, Math.min(ADC_MAX_SCALE, Number(val) || 0));
      const x = pad.left + (idx / (MAX_HISTORY_POINTS - 1)) * plotW;
      const y = pad.top + plotH - (clamped / ADC_MAX_SCALE) * plotH;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  };

  drawSeries(state.history.mq137, "#0284c7");
  drawSeries(state.history.mq4, "#7c3aed");
}

function renderDashboard(data, sourceLabel) {
  const timeStr = new Date().toLocaleTimeString();
  setConnectionStatus(true, `${sourceLabel} • ${timeStr}`);

  updateGasCard({
    cardId: "card137",
    valId: "val137",
    barId: "bar137",
    value: data.mq137,
    enabled: true
  });

  updateGasCard({
    cardId: "card4",
    valId: "val4",
    unitId: "unit4",
    barId: "bar4",
    value: data.mq4,
    enabled: Boolean(data.useMQ4)
  });

  updateClimateCard("valTemp", data.temp);
  updateClimateCard("valHum", data.hum);
  updateAlertBanner(data);

  pushHistory("mq137", Number(data.mq137) || 0);
  pushHistory("mq4", data.useMQ4 ? Number(data.mq4) || 0 : 0);
  drawChart();
}

function getSimulatedPayload() {
  const rand = (base, spread) => Math.round(base + (Math.random() - 0.5) * spread);
  const mq137 = rand(950, 120);
  const mq4 = rand(820, 100);

  return {
    mq137,
    mq4,
    useMQ4: true,
    temp: +(24.5 + (Math.random() - 0.5) * 0.6).toFixed(1),
    hum: +(54.0 + (Math.random() - 0.5) * 1.5).toFixed(1),
    alert: mq137 > ADC_THRESHOLD || mq4 > ADC_THRESHOLD
  };
}

async function pollData() {
  if (state.demoMode) {
    renderDashboard(getSimulatedPayload(), "SIMULATION");
    return;
  }

  try {
    const res = await fetch(FIREBASE_URL, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data || typeof data !== "object") throw new Error("Empty telemetry payload");
    renderDashboard(data, "LIVE CLOUD");
  } catch (err) {
    setConnectionStatus(false, "Waiting for ESP32...");
  }
}

dom.simBtn.addEventListener("click", () => {
  state.demoMode = !state.demoMode;
  updateSimButton();
  pollData();
});

dom.clearNotifBtn.addEventListener("click", () => {
  state.notifications = [];
  renderNotifications();
});

window.addEventListener("resize", drawChart);

updateSimButton();
pollData();
setInterval(pollData, POLL_INTERVAL_MS);
