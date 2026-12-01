/** Main Application Controller for Chennai Disaster Intelligence Platform. */

import { apiFetch, downloadExport, getToken, setToken } from "./api.js";
import { renderRoleDashboard } from "./dashboards.js";
import { t } from "./i18n.js";

const DEMO_ROLES = [
  { label: "Citizen", user: "citizen_demo", pass: "Citizen@2026!" },
  { label: "Field Team", user: "field_alpha", pass: "FieldTeam@2026!" },
  { label: "Gov Official", user: "official_cmd", pass: "Official@2026!" },
  { label: "GIS Analyst", user: "analyst_gis", pass: "Analyst@2026!" },
  { label: "Sys Admin", user: "sysadmin_ops", pass: "SysAdmin@2026!" },
  { label: "Super Admin", user: "superadmin_root", pass: "SuperAdmin@2026!" },
];

let state = {
  lang: "en",
  scenario: "monsoon_surge",
  boundary: "Chennai Metropolitan Region",
  force2D: false,
  user: { username: "anonymous_public", role: "public", display_name: "Public / Citizen" },
  gisData: null,
};

const worker = typeof Worker !== "undefined" ? new Worker("js/worker.js") : null;

function applyTranslations() {
  document.documentElement.lang = state.lang;
  document.getElementById("app-title").textContent = t(state.lang, "appTitle");
  document.getElementById("app-subtitle").textContent = t(state.lang, "appSubtitle");
  document.getElementById("auth-modal-btn").textContent = t(state.lang, "signInBtn");
  document.getElementById("active-role-badge").textContent = `${t(state.lang, "rolePrefix")}: ${state.user.display_name} (${state.user.role})`;
}

function renderKPIs(metrics) {
  const strip = document.getElementById("kpi-strip");
  const c = metrics.counts || {};
  strip.innerHTML = `
    <div class="kpi-card"><div class="kpi-label">Critical / High Localities</div><div class="kpi-value">${(c.Critical || 0) + (c.High || 0)} / ${metrics.localityCount}</div></div>
    <div class="kpi-card"><div class="kpi-label">Insufficient Data Regions</div><div class="kpi-value">${c["Insufficient Data"] || 0}</div></div>
    <div class="kpi-card"><div class="kpi-label">Est. Exposed Population</div><div class="kpi-value">${(metrics.totalExposed || 0).toLocaleString()}</div></div>
    <div class="kpi-card"><div class="kpi-label">Avg Regional Coverage</div><div class="kpi-value">${metrics.avgCoverage}%</div></div>
  `;
}

function renderBasinsPanel(gisData) {
  const root = document.getElementById("basins-root");
  const basinsHtml = (gisData.water_basins || []).map((b) => `
    <tr>
      <td><strong>${b.name}</strong><br/><span class="hint-text">${b.geometry_type}</span></td>
      <td>${b.catchment_sq_km} sq.km</td>
      <td>${b.key_reservoir}</td>
      <td>${b.coverage_pct}% (Conf: ${b.confidence})</td>
      <td>${(b.flood_history || []).join(", ")}</td>
    </tr>
  `).join("");

  const resHtml = (gisData.reservoirs || []).map((r) => `
    <tr><td>${r.name}</td><td>${r.basin}</td><td>${r.full_capacity_mcft} Mcft</td><td>${r.data_mode}</td></tr>
  `).join("");

  root.innerHTML = `
    <h2>Chennai 4 Major Water Basins &amp; Pallikaranai Marsh</h2>
    <p class="hint-text">${gisData.geometry_disclaimer}</p>
    <table class="data-table">
      <thead><tr><th>Basin</th><th>Catchment</th><th>Key Reservoir / Wetland</th><th>Coverage &amp; Confidence</th><th>Flood History</th></tr></thead>
      <tbody>${basinsHtml}</tbody>
    </table>
    <h3 style="margin-top:1.1rem">Major Chennai Reservoirs (Reference Telemetry Metadata)</h3>
    <table class="data-table">
      <thead><tr><th>Reservoir</th><th>Basin</th><th>Full Capacity</th><th>Data Mode</th></tr></thead>
      <tbody>${resHtml}</tbody>
    </table>
  `;
}

async function refreshAll() {
  const url = `/api/gis/overview?scenario=${encodeURIComponent(state.scenario)}&boundary=${encodeURIComponent(state.boundary)}`;
  state.gisData = await apiFetch(url);

  // Offload aggregation to Web Worker when available
  if (worker) {
    worker.onmessage = (e) => {
      if (e.data && e.data.type === "METRICS_READY") renderKPIs(e.data.payload);
    };
    worker.postMessage({ type: "AGGREGATE_METRICS", payload: { localities: state.gisData.localities } });
  }

  // Lazy-load 3D Scene & GIS Map modules via dynamic import()
  const [{ render3DScene }, { initGISMap }] = await Promise.all([
    import("./scene3d.js"),
    import("./gis_map.js"),
  ]);

  render3DScene(document.getElementById("scene3d-container"), state.gisData, state.force2D);
  initGISMap(
    document.getElementById("gis-map-container"),
    document.getElementById("layer-controls"),
    document.getElementById("gis-search"),
    document.getElementById("gis-inspector"),
    state.gisData
  );

  renderBasinsPanel(state.gisData);
  renderRoleDashboard(document.getElementById("role-dashboard-root"), state.user, state.gisData, state.lang, state.scenario);

  // Populate AI locality selector
  const aiLoc = document.getElementById("ai-locality");
  aiLoc.innerHTML = (state.gisData.localities || []).map((l) => `<option value="${l.name}">${l.name} (${l.basin})</option>`).join("");
}

function setupTabs() {
  const tabs = document.querySelectorAll(".tab-btn");
  const panels = document.querySelectorAll(".tab-panel");
  tabs.forEach((btn) => {
    btn.addEventListener("click", () => {
      tabs.forEach((b) => { b.classList.remove("active"); b.setAttribute("aria-selected", "false"); });
      panels.forEach((p) => { p.hidden = true; p.classList.remove("active"); });
      btn.classList.add("active");
      btn.setAttribute("aria-selected", "true");
      const target = document.getElementById(`panel-${btn.dataset.tab}`);
      if (target) {
        target.hidden = false;
        target.classList.add("active");
      }
    });
  });
}

function setupAuthModal() {
  const dialog = document.getElementById("auth-dialog");
  const presets = document.getElementById("role-presets");
  presets.innerHTML = DEMO_ROLES.map((r) => `<button type="button" class="btn btn-sm btn-outline preset-btn" data-u="${r.user}" data-p="${r.pass}">${r.label}</button>`).join("");

  presets.querySelectorAll(".preset-btn").forEach((b) => {
    b.addEventListener("click", () => {
      document.getElementById("login-username").value = b.dataset.u;
      document.getElementById("login-password").value = b.dataset.p;
    });
  });

  document.getElementById("auth-modal-btn").addEventListener("click", () => dialog.showModal());
  document.getElementById("close-auth-dialog").addEventListener("click", () => dialog.close());

  document.getElementById("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("login-error");
    errEl.textContent = "";
    try {
      const res = await apiFetch("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({
          username: document.getElementById("login-username").value,
          password: document.getElementById("login-password").value,
        }),
      });
      setToken(res.access_token);
      state.user = res.user;
      applyTranslations();
      dialog.close();
      renderRoleDashboard(document.getElementById("role-dashboard-root"), state.user, state.gisData, state.lang, state.scenario);
    } catch (err) {
      errEl.textContent = err.message;
    }
  });
}

async function boot() {
  setupTabs();
  setupAuthModal();

  if (getToken()) {
    try {
      state.user = await apiFetch("/api/auth/me");
    } catch {
      setToken("");
    }
  }

  document.getElementById("lang-toggle").addEventListener("click", () => {
    state.lang = state.lang === "en" ? "ta" : "en";
    applyTranslations();
    if (state.gisData) {
      renderRoleDashboard(document.getElementById("role-dashboard-root"), state.user, state.gisData, state.lang, state.scenario);
    }
  });

  document.getElementById("scenario-select").addEventListener("change", (e) => {
    state.scenario = e.target.value;
    refreshAll();
  });

  document.getElementById("boundary-select").addEventListener("change", (e) => {
    state.boundary = e.target.value;
    refreshAll();
  });

  document.getElementById("export-geojson").addEventListener("click", () => downloadExport("geojson", state.scenario));
  document.getElementById("export-csv").addEventListener("click", () => downloadExport("csv", state.scenario));

  document.getElementById("toggle-2d-fallback").addEventListener("click", async () => {
    state.force2D = !state.force2D;
    const { render3DScene } = await import("./scene3d.js");
    if (state.gisData) render3DScene(document.getElementById("scene3d-container"), state.gisData, state.force2D);
  });

  document.getElementById("ai-query-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const out = document.getElementById("ai-response-box");
    out.textContent = "Querying grounded RAG Disaster Intelligence...";
    try {
      const res = await apiFetch("/api/ai/query", {
        method: "POST",
        body: JSON.stringify({
          question: document.getElementById("ai-question").value,
          locality: document.getElementById("ai-locality").value,
          language: document.getElementById("ai-language").value,
        }),
      });
      const so = res.structured_output;
      out.innerHTML = `
        <strong>Mode:</strong> ${res.mode}<br/>
        <p>${so.summary_en}</p>
        ${so.summary_ta ? `<p><strong>தமிழ்:</strong> ${so.summary_ta}</p>` : ""}
        <p class="hint-text"><strong>Sources:</strong> ${(so.sources_cited || []).join(", ")}</p>
        <p class="hint-text"><strong>Uncertainty:</strong> ${(so.uncertainty_and_gaps || []).join(" | ")}</p>
      `;
    } catch (err) {
      out.textContent = `Error: ${err.message}`;
    }
  });

  applyTranslations();
  await refreshAll();
}

boot();
