/** Role-specific dashboards for all 6 user roles (A through F). */

import { apiFetch } from "./api.js";
import { t } from "./i18n.js";

function renderPublicDashboard(root, gisData, lang) {
  const locOptions = (gisData.localities || [])
    .map((l) => `<option value="${l.name}" data-lat="${l.lat}" data-lon="${l.lon}">${l.name} (${l.basin})</option>`)
    .join("");

  root.innerHTML = `
    <h2>${t(lang, "publicPortalTitle")}</h2>
    <div class="split-2col">
      <div>
        <h3>${t(lang, "submitObsBtn")}</h3>
        <form id="citizen-obs-form" class="form-grid">
          <div>
            <label for="obs-locality">Chennai Locality</label>
            <select id="obs-locality">${locOptions}</select>
          </div>
          <div>
            <label for="obs-depth">Water Depth (cm, optional)</label>
            <input id="obs-depth" type="number" min="0" max="500" placeholder="e.g. 35" />
          </div>
          <div class="full-span">
            <label for="obs-desc">Observation Details</label>
            <textarea id="obs-desc" rows="2" required placeholder="Describe waterlogging or road condition..."></textarea>
          </div>
          <div><button type="submit" class="btn btn-gold">${t(lang, "submitObsBtn")}</button></div>
        </form>
        <div id="obs-status" class="result-box" aria-live="polite"></div>
      </div>
      <div>
        <h3>${t(lang, "advisoriesTitle")}</h3>
        <div id="public-advisories-box" class="result-box">Loading verified advisories...</div>
      </div>
    </div>
  `;

  apiFetch("/api/public/advisories").then((data) => {
    const box = document.getElementById("public-advisories-box");
    if (!box) return;
    const advHtml = (data.advisories || [])
      .map((a) => `<p><strong>${lang === "ta" ? a.title_ta : a.title_en}</strong><br/><span class="hint-text">${a.region} • ${a.issued_at}</span></p>`)
      .join("");
    const relHtml = (data.relief_resources || [])
      .slice(0, 4)
      .map((r) => `<li>${r.name} (${r.basin}, Cap: ${r.capacity})</li>`)
      .join("");
    box.innerHTML = `${advHtml}<h4>Nearby Verified Relief &amp; Medical Hubs</h4><ul>${relHtml}</ul>`;
  }).catch(() => {});

  const form = document.getElementById("citizen-obs-form");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const sel = document.getElementById("obs-locality");
    const opt = sel.options[sel.selectedIndex];
    const depthVal = document.getElementById("obs-depth").value;
    const statusBox = document.getElementById("obs-status");
    try {
      const res = await apiFetch("/api/public/observations", {
        method: "POST",
        body: JSON.stringify({
          locality: sel.value,
          latitude: parseFloat(opt.dataset.lat),
          longitude: parseFloat(opt.dataset.lon),
          description: document.getElementById("obs-desc").value,
          water_depth_cm: depthVal ? parseFloat(depthVal) : null,
          language: lang,
        }),
      });
      statusBox.innerHTML = `Observation #${res.observation_id} recorded for <strong>${res.locality}</strong> at ${res.created_at}.`;
      form.reset();
    } catch (err) {
      statusBox.textContent = `Error: ${err.message}`;
    }
  });
}

function renderFieldDashboard(root, gisData) {
  const locOptions = (gisData.localities || []).map((l) => `<option value="${l.name}">${l.name}</option>`).join("");
  root.innerHTML = `
    <h2>Field Response Team – UAV &amp; GNSS Mission Dashboard</h2>
    <div class="split-2col">
      <div>
        <h3>Assigned Missions &amp; GNSS Submission</h3>
        <div id="field-missions-list" class="result-box">Loading missions...</div>
        <form id="field-submit-form" class="form-grid" style="margin-top:0.75rem">
          <div><label for="fm-id">Mission ID</label><input id="fm-id" value="CHN-UAV-001" required /></div>
          <div><label for="fm-loc">Locality</label><select id="fm-loc">${locOptions}</select></div>
          <div><label for="fm-lat">GNSS Lat</label><input id="fm-lat" type="number" step="0.0001" value="12.9791" required /></div>
          <div><label for="fm-lon">GNSS Lon</label><input id="fm-lon" type="number" step="0.0001" value="80.2209" required /></div>
          <div><label for="fm-alt">Altitude (m)</label><input id="fm-alt" type="number" step="0.1" value="85.0" required /></div>
          <div><label for="fm-status">Status</label><select id="fm-status"><option value="in_progress">in_progress</option><option value="verified">verified</option><option value="completed">completed</option></select></div>
          <div class="full-span"><label for="fm-notes">Field Notes</label><input id="fm-notes" required value="Drainage outfall verified" /></div>
          <div><button type="submit" class="btn btn-gold">Submit GNSS &amp; Mission</button></div>
        </form>
      </div>
      <div>
        <h3>UAV Object Detection (People / Vehicles / Buildings)</h3>
        <form id="uav-upload-form" class="form-grid">
          <div><label for="uav-loc">Locality</label><select id="uav-loc">${locOptions}</select></div>
          <div><label for="uav-file">UAV Image/Video (optional, uses simulated frame if empty)</label><input id="uav-file" type="file" accept=".png,.jpg,.jpeg,.mp4,.avi,.mov,.webm" /></div>
          <div><button type="submit" class="btn btn-gold">Run UAV CV Detection</button></div>
        </form>
        <div id="uav-result-box" class="result-box" aria-live="polite">Upload a UAV image/video or run on simulated UAV scene.</div>
      </div>
    </div>
  `;

  apiFetch("/api/field/missions").then((d) => {
    const el = document.getElementById("field-missions-list");
    if (!el) return;
    el.innerHTML = `<table class="data-table"><thead><tr><th>ID</th><th>Locality</th><th>GNSS</th><th>Status</th></tr></thead><tbody>${(d.missions || [])
      .map((m) => `<tr><td>${m.mission_id}</td><td>${m.locality}</td><td>${m.gnss_lat}, ${m.gnss_lon}</td><td>${m.status}</td></tr>`)
      .join("")}</tbody></table>`;
  }).catch((e) => { document.getElementById("field-missions-list").textContent = e.message; });

  document.getElementById("field-submit-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const res = await apiFetch("/api/field/missions/submit", {
      method: "POST",
      body: JSON.stringify({
        mission_id: document.getElementById("fm-id").value,
        locality: document.getElementById("fm-loc").value,
        gnss_lat: parseFloat(document.getElementById("fm-lat").value),
        gnss_lon: parseFloat(document.getElementById("fm-lon").value),
        altitude_m: parseFloat(document.getElementById("fm-alt").value),
        status: document.getElementById("fm-status").value,
        notes: document.getElementById("fm-notes").value,
      }),
    });
    alert(`Saved ${res.mission_id}`);
  });

  document.getElementById("uav-upload-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData();
    fd.append("locality", document.getElementById("uav-loc").value);
    const f = document.getElementById("uav-file").files[0];
    if (f) fd.append("file", f);
    const box = document.getElementById("uav-result-box");
    box.textContent = "Processing UAV computer vision detections...";
    try {
      const r = await apiFetch("/api/uav/analyze", { method: "POST", body: fd });
      box.innerHTML = `
        <strong>Mode:</strong> ${r.data_mode} | <strong>Counts:</strong> ${JSON.stringify(r.object_counts)} | <strong>Time:</strong> ${r.processing_ms} ms<br/>
        ${r.preview_png_b64 ? `<img src="data:image/png;base64,${r.preview_png_b64}" alt="Annotated UAV Detection Frame" style="max-width:100%;margin-top:0.5rem;border-radius:6px;" />` : ""}
      `;
    } catch (err) {
      box.textContent = err.message;
    }
  });
}

function renderGovOfficialDashboard(root, gisData, scenario) {
  const locOptions = (gisData.localities || []).map((l) => `<option value="${l.name}">${l.name}</option>`).join("");
  root.innerHTML = `
    <h2>Government Official – Regional Command &amp; Human Approval Workflow</h2>
    <p class="hint-text">Autonomous evacuation execution is disabled. Every AI/Agent recommendation requires explicit official approval.</p>
    <form id="run-agents-form" class="form-grid">
      <div><label for="cmd-loc">Target Locality</label><select id="cmd-loc">${locOptions}</select></div>
      <div><label for="cmd-lang">Report Language</label><select id="cmd-lang"><option value="en">English</option><option value="ta">Tamil</option></select></div>
      <div style="display:flex;align-items:flex-end"><button type="submit" class="btn btn-gold">Execute 11-Agent Assessment</button></div>
    </form>
    <div id="agent-run-output" class="result-box" aria-live="polite"></div>
    <h3 style="margin-top:1rem">Pending &amp; Recent Human Approvals</h3>
    <div id="approvals-list" class="result-box">Loading approvals...</div>
  `;

  async function loadApprovals() {
    const data = await apiFetch("/api/approvals");
    const box = document.getElementById("approvals-list");
    if (!box) return;
    box.innerHTML = `<table class="data-table"><thead><tr><th>Locality</th><th>Recommendation</th><th>Decision</th><th>Action</th></tr></thead><tbody>${(data.approvals || [])
      .map((a) => `<tr>
        <td>${a.locality}</td>
        <td>${a.recommendation_summary}</td>
        <td>${a.decision}</td>
        <td>${a.decision === "pending" ? `<button class="btn btn-sm btn-gold approve-btn" data-id="${a.id}">Approve</button> <button class="btn btn-sm btn-outline reject-btn" data-id="${a.id}">Reject</button>` : (a.decided_by || "Done")}</td>
      </tr>`).join("")}</tbody></table>`;

    box.querySelectorAll(".approve-btn, .reject-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const decision = btn.classList.contains("approve-btn") ? "approved" : "rejected";
        await apiFetch(`/api/approvals/${btn.dataset.id}/decide`, {
          method: "POST",
          body: JSON.stringify({ decision, notes: `Official ${decision} via Command Dashboard` }),
        });
        loadApprovals();
      });
    });
  }
  loadApprovals().catch(() => {});

  document.getElementById("run-agents-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const out = document.getElementById("agent-run-output");
    out.textContent = "Running 11-agent dependency DAG...";
    try {
      const res = await apiFetch("/api/agents/run", {
        method: "POST",
        body: JSON.stringify({
          locality: document.getElementById("cmd-loc").value,
          scenario,
          language: document.getElementById("cmd-lang").value,
        }),
      });
      out.innerHTML = `
        <strong>Run ${res.run_id}</strong> (${res.total_duration_ms} ms) — Status: <strong>${res.status}</strong><br/>
        <strong>Risk:</strong> ${res.summary.risk.risk_category} (${res.summary.risk.risk_score ?? "N/A"}) |
        <strong>Damage:</strong> ${res.summary.damage.damage_severity}<br/>
        <strong>AI Report:</strong> ${res.summary.ai_report.summary_en}
      `;
      loadApprovals();
    } catch (err) {
      out.textContent = err.message;
    }
  });
}

function renderAnalystDashboard(root, gisData) {
  const locOptions = (gisData.localities || []).map((l) => `<option value="${l.name}">${l.name}</option>`).join("");
  root.innerHTML = `
    <h2>Engineering / GIS / Research Analyst Workspace</h2>
    <div class="split-2col">
      <div>
        <h3>Camera Georeferencing &amp; GCP Error Validation (&le; 10m Target)</h3>
        <button type="button" id="run-georef-test" class="btn btn-gold">Run UTM 44N (EPSG:32644) Georef &amp; GCP Check</button>
        <div id="georef-output" class="result-box"></div>
      </div>
      <div>
        <h3>SAR vs Optical Satellite Separation</h3>
        <div style="display:flex;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.5rem">
          <select id="ana-loc">${locOptions}</select>
          <button type="button" id="run-sat-btn" class="btn btn-outline">Run Optical NDWI</button>
          <button type="button" id="run-sar-btn" class="btn btn-gold">Run Sentinel-1 SAR</button>
        </div>
        <div id="sar-sat-output" class="result-box"></div>
      </div>
    </div>
  `;

  document.getElementById("run-georef-test").addEventListener("click", async () => {
    const out = document.getElementById("georef-output");
    const res = await apiFetch("/api/georef/compute", {
      method: "POST",
      body: JSON.stringify({
        intrinsics: { fx: 620, fy: 620, cx: 240, cy: 180, image_width: 480, image_height: 360 },
        extrinsics: { latitude: 12.9791, longitude: 80.2209, altitude_m: 100.0, ground_elevation_m: 4.0, roll_deg: 0, pitch_deg: -90, yaw_deg: 0 },
        pixel_points: [{ u: 240, v: 180, label: "Nadir Center" }, { u: 300, v: 220, label: "Vehicle" }],
        gcps: [{ u: 240, v: 180, ref_lat: 12.9791, ref_lon: 80.2209, label: "GCP-Velachery-01" }],
      }),
    });
    out.innerHTML = `Status: <strong>${res.status}</strong> | Mean Error: <strong>${res.gcp_validation.mean_positional_error_m} m</strong> | Meets &le;10m: <strong>${res.gcp_validation.meets_10m_target ?? res.meets_10m_target}</strong>`;
  });

  const runSensor = async (endpoint) => {
    const fd = new FormData();
    fd.append("locality", document.getElementById("ana-loc").value);
    const res = await apiFetch(endpoint, { method: "POST", body: fd });
    document.getElementById("sar-sat-output").innerHTML = `
      <strong>Sensor:</strong> ${res.sensor_type} | <strong>Method:</strong> ${res.processing_method}<br/>
      <strong>Water Extent:</strong> ${res.water_extent_pct ?? res.post_flood_water_pct}% | <strong>Confidence:</strong> ${res.confidence}<br/>
      <img src="data:image/png;base64,${res.preview_png_b64}" alt="${res.sensor_type} output" style="margin-top:0.5rem;border-radius:6px;" />
    `;
  };
  document.getElementById("run-sat-btn").addEventListener("click", () => runSensor("/api/satellite/analyze"));
  document.getElementById("run-sar-btn").addEventListener("click", () => runSensor("/api/sar/analyze"));
}

function renderAdminDashboard(root, isSuperAdmin) {
  root.innerHTML = `
    <h2>${isSuperAdmin ? "Super Administrator – Global Policy & Configuration" : "System Administrator – Users, Health & Audit Logs"}</h2>
    <div id="admin-health-box" class="result-box">Loading system health...</div>
    <div id="admin-users-box" class="result-box" style="margin-top:0.75rem"></div>
    <div id="admin-audit-box" class="result-box" style="margin-top:0.75rem"></div>
  `;

  Promise.all([
    apiFetch("/api/admin/system-health"),
    apiFetch("/api/admin/users"),
    apiFetch("/api/admin/audit-logs"),
  ]).then(([health, users, audit]) => {
    document.getElementById("admin-health-box").innerHTML = `
      <strong>Status:</strong> ${health.status} | <strong>Users:</strong> ${health.users_count} |
      <strong>Agent Runs:</strong> ${health.agent_runs_count} | <strong>Live GPT Configured:</strong> ${health.ai_metrics.live_gpt_configured}
    `;
    document.getElementById("admin-users-box").innerHTML = `<h3>Registered Users</h3><table class="data-table"><thead><tr><th>Username</th><th>Role</th><th>Region</th></tr></thead><tbody>${(users.users || [])
      .map((u) => `<tr><td>${u.username}</td><td>${u.role}</td><td>${u.assigned_region}</td></tr>`).join("")}</tbody></table>`;
    document.getElementById("admin-audit-box").innerHTML = `<h3>Recent Security Audit Logs</h3><table class="data-table"><thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Status</th></tr></thead><tbody>${(audit.audit_logs || [])
      .slice(0, 8).map((l) => `<tr><td>${l.timestamp}</td><td>${l.actor}</td><td>${l.action}</td><td>${l.status}</td></tr>`).join("")}</tbody></table>`;
  }).catch((e) => {
    document.getElementById("admin-health-box").textContent = e.message;
  });
}

export function renderRoleDashboard(root, user, gisData, lang, scenario) {
  const role = (user && user.role) || "public";
  if (role === "field_team") return renderFieldDashboard(root, gisData);
  if (role === "gov_official") return renderGovOfficialDashboard(root, gisData, scenario);
  if (role === "analyst") return renderAnalystDashboard(root, gisData);
  if (role === "sys_admin") return renderAdminDashboard(root, false);
  if (role === "super_admin") return renderAdminDashboard(root, true);
  return renderPublicDashboard(root, gisData, lang);
}
