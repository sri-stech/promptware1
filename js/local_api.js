/**
 * Serverless "local backend" for Netlify drag-and-drop hosting.
 * Re-implements every /api/* route of the original FastAPI app inside the browser:
 * GIS data, flood-risk engine, RAG assistant, 11-agent DAG, georeferencing (UTM 44N),
 * SAR / optical / UAV simulations, RBAC and audit trail (persisted in localStorage).
 *
 * NOTE: auth/RBAC here is a client-side DEMO simulation — it is not real security.
 */
import * as D from "./data.js";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */
class HttpError extends Error {
  constructor(status, detail) { super(detail); this.status = status; this.detail = detail; }
}
const nowIso = () => new Date().toISOString();
const round = (x, n = 2) => { const p = 10 ** n; return Math.round((x + Number.EPSILON) * p) / p; };
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const clone = (o) => JSON.parse(JSON.stringify(o));
const uid = (n = 10) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => (b % 16).toString(16)).join("").toUpperCase();

function hashPw(s) {
  let h1 = 0x811c9dc5, h2 = 0x1b873593;
  for (const ch of `cdi|${s}`) {
    const c = ch.charCodeAt(0);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 + c, 2246822519) >>> 0;
  }
  return h1.toString(16) + h2.toString(16);
}

function makeRng(seed) {
  let a = (seed >>> 0) || 1;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = (mu, sd) => {
    const u = Math.max(next(), 1e-12), v = next();
    return mu + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  return { next, normal };
}
const localitySeed = (name, extra = 0) => ([...name].reduce((s, c) => s + c.charCodeAt(0), 0) + extra) % 1000;

const ROLES = { PUBLIC: "public", FIELD: "field_team", GOV: "gov_official", ANALYST: "analyst", SYSADMIN: "sys_admin", SUPER: "super_admin" };
const VALID_ROLES = Object.values(ROLES);

/* ------------------------------------------------------------------ */
/* Persistent state (localStorage with in-memory fallback)             */
/* ------------------------------------------------------------------ */
const STORE_KEY = "cdi_local_state_v1";
let memState = null;

function seedState() {
  const t = nowIso();
  const acct = [
    ["citizen_demo", "Citizen@2026!", ROLES.PUBLIC, "Chennai Citizen User", "Velachery"],
    ["field_alpha", "FieldTeam@2026!", ROLES.FIELD, "NDRF/TNDRF Field Unit Alpha", "Adyar Basin"],
    ["official_cmd", "Official@2026!", ROLES.GOV, "GCC Command Officer", "Greater Chennai Corporation"],
    ["analyst_gis", "Analyst@2026!", ROLES.ANALYST, "GIS & SAR Research Analyst", "Chennai Metropolitan Region"],
    ["sysadmin_ops", "SysAdmin@2026!", ROLES.SYSADMIN, "Platform System Administrator", "Chennai Metropolitan Region"],
    ["superadmin_root", "SuperAdmin@2026!", ROLES.SUPER, "Chief Platform Super Admin", "Chennai Metropolitan Region"],
  ];
  const mk = (id, locality, lat, lon, alt, status, notes) => ({ mission_id: id, locality, assigned_team: "field_alpha", gnss_lat: lat, gnss_lon: lon, altitude_m: alt, status, notes, updated_at: t });
  return {
    users: acct.map(([username, pw, role, display_name, assigned_region], i) => ({ id: i + 1, username, password_hash: hashPw(pw), role, display_name, assigned_region, is_active: 1, created_at: t })),
    audit: [], observations: [], runs: [], approvals: [],
    missions: [
      mk("CHN-UAV-001", "Velachery", 12.9791, 80.2209, 85.0, "in_progress", "Pallikaranai northern outfall & Velachery MRTS corridor survey"),
      mk("CHN-UAV-002", "Mudichur", 12.9125, 80.0706, 90.0, "verified", "Adyar upstream Mudichur-Varadharajapuram embankment check"),
      mk("CHN-UAV-003", "Manali", 13.1667, 80.2667, 110.0, "in_progress", "Kosasthalaiyar industrial corridor drainage inspection"),
    ],
    config: { ai_rate_limit_per_min: "20", ai_max_tokens: "900", enable_public_alerts: "true", active_study_boundary: "Chennai Metropolitan Region" },
    counters: { obs: 0, appr: 0, audit: 0 },
    ai: { total_requests: 0, total_tokens: 0, estimated_cost_usd: 0, live_gpt_calls: 0, grounded_local_rag_calls: 0 },
  };
}

function getState() {
  if (memState) return memState;
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) { memState = JSON.parse(raw); return memState; }
  } catch { /* storage unavailable */ }
  memState = seedState();
  persist();
  return memState;
}
function persist() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(memState)); } catch { /* ignore quota / private mode */ }
}
function audit(actor, role, action, resource, status, details = {}) {
  const s = getState();
  s.counters.audit += 1;
  s.audit.unshift({ id: s.counters.audit, timestamp: nowIso(), actor, role, action, resource, status, details: JSON.stringify(details) });
  s.audit = s.audit.slice(0, 200);
  persist();
}

/* ------------------------------------------------------------------ */
/* Auth (demo simulation)                                              */
/* ------------------------------------------------------------------ */
const ANON = { username: "anonymous_public", role: ROLES.PUBLIC, display_name: "Public Visitor", assigned_region: "Chennai" };

function userFromHeaders(headers) {
  const h = headers.get("Authorization") || "";
  if (!h.startsWith("Bearer ")) return null;
  try {
    const p = JSON.parse(decodeURIComponent(escape(atob(h.slice(7)))));
    if (p.exp < Date.now() / 1000) throw new HttpError(401, "Token expired");
    const row = getState().users.find((u) => u.username === p.sub);
    if (!row || !row.is_active) throw new HttpError(401, "Invalid token payload");
    return { username: row.username, role: row.role, display_name: row.display_name, assigned_region: row.assigned_region };
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(401, "Invalid token payload");
  }
}
const needAuth = (ctx) => { if (!ctx.user) throw new HttpError(401, "Authentication required"); return ctx.user; };
function needRoles(ctx, roles) {
  const u = needAuth(ctx);
  if (!roles.includes(u.role)) throw new HttpError(403, `Role '${u.role}' is not permitted to access this resource`);
  return u;
}

/* ------------------------------------------------------------------ */
/* GIS helpers + flood-risk engine (port of engines/flood_risk.py)     */
/* ------------------------------------------------------------------ */
const getLocality = (n) => D.LOCALITIES.find((l) => l.name.toLowerCase() === String(n || "").trim().toLowerCase()) || null;
const getBasin = (n) => D.WATER_BASINS.find((b) => b.name.toLowerCase() === String(n || "").trim().toLowerCase() || b.id.toLowerCase() === String(n || "").trim().toLowerCase()) || null;

export function calculateFloodRisk(name, scenario = "monsoon_surge", rain = null, satPct = null, sarPct = null) {
  const loc = getLocality(name);
  if (!loc) {
    return { locality: name, risk_category: "Insufficient Data", risk_score: null, confidence: 0.0, reason: `Locality '${name}' has no verified geographical dataset in the Chennai operational boundary.`, factors: [], data_coverage_pct: 0.0, last_updated: null };
  }
  if (scenario === "insufficient_data_test" || !loc.has_verified_sensors || loc.coverage_pct < 40.0) {
    return {
      locality: loc.name, ulb: loc.ulb, basin: loc.basin, risk_category: "Insufficient Data", risk_score: null, confidence: loc.confidence,
      reason: `Data coverage for ${loc.name} is ${loc.coverage_pct}% (verified_sensors=${loc.has_verified_sensors ? "True" : "False"}). Per safety policy, regions with insufficient data are never classified as Low risk.`,
      factors: [{ factor: "Data Coverage", value: `${loc.coverage_pct}%`, impact: "Insufficient (<40% or unverified sensors)" }],
      data_coverage_pct: loc.coverage_pct, last_updated: loc.last_updated, source: "Chennai GIS & Sensor Coverage Registry",
    };
  }
  const basin = getBasin(loc.basin);
  let rainMm = rain, rainSource;
  if (rainMm == null) {
    if (scenario === "baseline_sample") { rainMm = 28.0; rainSource = "Reference Baseline Scenario (NE Monsoon Normal Day)"; }
    else { rainMm = loc.elevation_m < 6.0 ? 165.0 : 128.0; rainSource = "Monsoon Surge Simulation Scenario (IMD Red-Alert Calibration)"; }
  } else rainSource = "User/API Provided Observation";

  const sat = satPct != null ? satPct : (scenario === "monsoon_surge" ? 24.0 : 4.5);
  const sar = sarPct != null ? sarPct : (scenario === "monsoon_surge" ? 27.5 : 5.0);
  const rainScore = Math.min(35.0, (rainMm / 200.0) * 35.0);
  const elevScore = Math.max(0.0, Math.min(25.0, ((15.0 - loc.elevation_m) / 15.0) * 25.0));
  const drainScore = (1.0 - loc.drainage_index) * 20.0;
  const rsScore = Math.min(20.0, ((sat + sar) / 2.0) * 0.65);
  const total = round(Math.min(100.0, rainScore + elevScore + drainScore + rsScore), 2);
  const cat = total >= 75 ? "Critical" : total >= 55 ? "High" : total >= 32 ? "Moderate" : "Low";

  return {
    locality: loc.name, ulb: loc.ulb, basin: loc.basin, basin_catchment_sq_km: basin ? basin.catchment_sq_km : null,
    risk_category: cat, risk_score: total, confidence: loc.confidence, population_exposed_est: loc.pop_exposed_est,
    data_coverage_pct: loc.coverage_pct, last_updated: loc.last_updated,
    reservoirs_in_basin: D.RESERVOIRS.filter((r) => r.basin === loc.basin),
    factors: [
      { factor: "24h Rainfall", value: `${rainMm.toFixed(1)} mm`, contribution_pts: round(rainScore), source: rainSource },
      { factor: "Terrain Elevation", value: `${loc.elevation_m} m ASL`, contribution_pts: round(elevScore), source: "Chennai DEM Reference" },
      { factor: "Stormwater Drainage Deficit", value: `Index ${loc.drainage_index} (deficit ${round(1 - loc.drainage_index)})`, contribution_pts: round(drainScore), source: "GCC/ULB Drainage Network Model" },
      { factor: "Satellite & SAR Flood Extent", value: `Optical ${sat.toFixed(1)}% / SAR ${sar.toFixed(1)}%`, contribution_pts: round(rsScore), source: "Multi-sensor NDWI + Sentinel-1 Backscatter" },
    ],
    explanation: `${loc.name} (${loc.basin}) scored ${total}/100 (${cat}) driven by ${rainMm.toFixed(1)} mm rainfall, ${loc.elevation_m} m elevation, drainage index ${loc.drainage_index}, and ${sar.toFixed(1)}% SAR-detected water extent.`,
  };
}

/* ------------------------------------------------------------------ */
/* Georeferencing (port of engines/georef.py, UTM zone 44N / EPSG:32644)*/
/* ------------------------------------------------------------------ */
const WGS = { a: 6378137.0, f: 1 / 298.257223563 };
WGS.e2 = WGS.f * (2 - WGS.f);
WGS.ep2 = WGS.e2 / (1 - WGS.e2);
const K0 = 0.9996, FALSE_E = 500000, deg = Math.PI / 180;

export function llToUtm(lat, lon, cmDeg = 81) {
  const { a, e2, ep2 } = WGS;
  const phi = lat * deg, lam = lon * deg, lam0 = cmDeg * deg;
  const s = Math.sin(phi), c = Math.cos(phi), t = Math.tan(phi);
  const N = a / Math.sqrt(1 - e2 * s * s), T = t * t, C = ep2 * c * c, A = (lam - lam0) * c;
  const e4 = e2 * e2, e6 = e4 * e2;
  const M = a * ((1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * phi - (3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * Math.sin(2 * phi) + (15 * e4 / 256 + 45 * e6 / 1024) * Math.sin(4 * phi) - (35 * e6 / 3072) * Math.sin(6 * phi));
  const x = K0 * N * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5) / 120) + FALSE_E;
  const y = K0 * (M + N * t * ((A * A) / 2 + ((5 - T + 9 * C + 4 * C * C) * A ** 4) / 24 + ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6) / 720));
  return { x, y };
}

export function utmToLl(x, y, cmDeg = 81) {
  const { a, e2, ep2 } = WGS;
  const e4 = e2 * e2, e6 = e4 * e2;
  const M = y / K0;
  const mu = M / (a * (1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256));
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const phi1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu) + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const s = Math.sin(phi1), c = Math.cos(phi1), t = Math.tan(phi1);
  const C1 = ep2 * c * c, T1 = t * t, N1 = a / Math.sqrt(1 - e2 * s * s), R1 = (a * (1 - e2)) / (1 - e2 * s * s) ** 1.5;
  const Dd = (x - FALSE_E) / (N1 * K0);
  const phi = phi1 - ((N1 * t) / R1) * ((Dd * Dd) / 2 - ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * Dd ** 4) / 24 + ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * Dd ** 6) / 720);
  const lam = cmDeg * deg + (Dd - ((1 + 2 * T1 + C1) * Dd ** 3) / 6 + ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * Dd ** 5) / 120) / c;
  return { lat: phi / deg, lon: lam / deg };
}

const mm3 = (A, B) => A.map((_, i) => [0, 1, 2].map((j) => A[i][0] * B[0][j] + A[i][1] * B[1][j] + A[i][2] * B[2][j]));
function rotationCamToWorld(rollDeg, pitchDeg, yawDeg) {
  const r = rollDeg * deg, p = (pitchDeg + 90) * deg, y = yawDeg * deg;
  const cy = Math.cos(-y), sy = Math.sin(-y), cp = Math.cos(p), sp = Math.sin(p), cr = Math.cos(r), sr = Math.sin(r);
  const rz = [[cy, -sy, 0], [sy, cy, 0], [0, 0, 1]];
  const rx = [[1, 0, 0], [0, cp, -sp], [0, sp, cp]];
  const ry = [[cr, 0, sr], [0, 1, 0], [-sr, 0, cr]];
  const base = [[1, 0, 0], [0, -1, 0], [0, 0, -1]];
  return mm3(mm3(mm3(rz, rx), ry), base);
}

function projectPixel(u, v, K, E) {
  const cam = llToUtm(E.latitude, E.longitude);
  const ray = [(u - K.cx) / K.fx, (v - K.cy) / K.fy, 1.0];
  const R = rotationCamToWorld(E.roll_deg ?? 0, E.pitch_deg ?? -90, E.yaw_deg ?? 0);
  const w = R.map((row) => row[0] * ray[0] + row[1] * ray[1] + row[2] * ray[2]);
  if (w[2] >= -1e-4) throw new Error("Camera ray does not intersect ground plane (pointing above horizon)");
  const t = ((E.ground_elevation_m ?? 6.0) - E.altitude_m) / w[2];
  const gx = cam.x + t * w[0], gy = cam.y + t * w[1];
  const ll = utmToLl(gx, gy);
  return { utm_easting_m: round(gx, 3), utm_northing_m: round(gy, 3), latitude: round(ll.lat, 7), longitude: round(ll.lon, 7) };
}

export function runGeoreferencing(K, E, pixelPoints = [], gcps = [], crs = "EPSG:32644") {
  if (!K || !E) return { status: "unverified", reason: "Missing camera intrinsics or UAV GNSS/orientation extrinsics; coordinates cannot be georeferenced.", crs, projected_points: [], gcp_validation: null };
  const projected = pixelPoints.map((pt) => {
    const g = projectPixel(pt.u, pt.v, K, E);
    return { label: pt.label || "detection", pixel: { u: pt.u, v: pt.v }, geographic: { latitude: g.latitude, longitude: g.longitude, crs: "EPSG:4326" }, projected_utm: { easting_m: g.utm_easting_m, northing_m: g.utm_northing_m, crs } };
  });
  if (!gcps.length) return { status: "unverified", reason: "No independent Ground Control Points (GCPs) provided; positional error is unverified.", crs, projected_points: projected, gcp_validation: null };

  const errs = [], details = [];
  for (const g of gcps) {
    const est = projectPixel(g.u, g.v, K, E);
    const ref = llToUtm(g.ref_lat, g.ref_lon);
    const err = Math.hypot(est.utm_easting_m - ref.x, est.utm_northing_m - ref.y);
    errs.push(err);
    details.push({ label: g.label, pixel: { u: g.u, v: g.v }, estimated_geo: { latitude: est.latitude, longitude: est.longitude }, reference_geo: { latitude: g.ref_lat, longitude: g.ref_lon }, error_m: round(err, 3) });
  }
  const mean = errs.reduce((a, b) => a + b, 0) / errs.length;
  const meets = mean <= 10.0;
  return {
    status: meets ? "verified" : "verified_exceeds_threshold", meets_10m_target: meets, crs, projected_points: projected,
    gcp_validation: { gcp_count: gcps.length, mean_positional_error_m: round(mean, 3), rmse_m: round(Math.sqrt(errs.reduce((a, b) => a + b * b, 0) / errs.length), 3), max_error_m: round(Math.max(...errs), 3), target_threshold_m: 10.0, details },
  };
}

/* ------------------------------------------------------------------ */
/* Sensor simulations (canvas based replacements for OpenCV / NumPy)    */
/* ------------------------------------------------------------------ */
function canvasOf(w, h) { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; }
const pngB64 = (canvas) => canvas.toDataURL("image/png").split(",")[1];

function renderRGB(w, h, pixelFn) {
  const c = canvasOf(w, h), ctx = c.getContext("2d"), img = ctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) { const [r, g, b] = pixelFn(i); img.data[i * 4] = r; img.data[i * 4 + 1] = g; img.data[i * 4 + 2] = b; img.data[i * 4 + 3] = 255; }
  ctx.putImageData(img, 0, 0);
  return c;
}

export function analyzeOpticalSatellite(locality, surge = 0.65) {
  const H = 160, W = 160, rng = makeRng(localitySeed(locality));
  const N = H * W, cl = (x, lo, hi) => clamp(x, lo, hi);
  const gPre = new Float64Array(N), nPre = new Float64Array(N), gPost = new Float64Array(N), nPost = new Float64Array(N);
  const width = 10 + Math.trunc(36 * surge);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, d = Math.abs(y - 0.55 * x - 20);
    if (d < 10) { gPre[i] = 0.44; nPre[i] = 0.14; }
    else { gPre[i] = cl(rng.normal(0.32, 0.04), 0.05, 0.95); nPre[i] = cl(rng.normal(0.48, 0.05), 0.05, 0.95); }
    if (d < width) { gPost[i] = cl(rng.normal(0.42, 0.03), 0.1, 0.9); nPost[i] = cl(rng.normal(0.11, 0.02), 0.02, 0.4); }
    else { gPost[i] = gPre[i]; nPost[i] = nPre[i]; }
  }
  let pre = 0, post = 0, fresh = 0;
  const canvas = renderRGB(W, H, (i) => {
    const wp = (gPre[i] - nPre[i]) / (gPre[i] + nPre[i] + 1e-6) > 0.15;
    const wq = (gPost[i] - nPost[i]) / (gPost[i] + nPost[i] + 1e-6) > 0.15;
    if (wp) pre++; if (wq) post++;
    if (wq && !wp) { fresh++; return [0, 229, 255]; }
    return wp ? [30, 100, 190] : [22, 34, 56];
  });
  const pct = (n) => (n / N) * 100;
  return {
    sensor_type: "OPTICAL_MULTISPECTRAL", data_mode: "reference_simulation",
    source: "Sentinel-2 L2A Reference Model (Live API not attached in static/offline mode)", acquisition_time: "2026-11-30T05:10:00Z", resolution_m: 10.0,
    processing_method: "NDWI ((B03 - B08) / (B03 + B08)) Before/After Change Detection", confidence: 0.86,
    pre_flood_water_pct: round(pct(pre)), post_flood_water_pct: round(pct(post)), flood_expansion_pct: round(pct(fresh)), affected_builtup_pct: round(pct(fresh) * 0.54),
    preview_png_b64: pngB64(canvas),
  };
}

function leeFilter(img, H, W, size = 5) {
  const r = (size - 1) / 2, refl = (i, n) => (i < 0 ? -i : i >= n ? 2 * n - 2 - i : i);
  const mean = new Float64Array(H * W), sq = new Float64Array(H * W);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0, s2 = 0;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const v = img[refl(y + dy, H) * W + refl(x + dx, W)]; s += v; s2 += v * v; }
    mean[y * W + x] = s / (size * size); sq[y * W + x] = s2 / (size * size);
  }
  let m = 0; for (const v of img) m += v; m /= img.length;
  let ov = 0; for (const v of img) ov += (v - m) ** 2; ov /= img.length;
  const out = new Float64Array(H * W);
  for (let i = 0; i < out.length; i++) {
    const v = Math.max(sq[i] - mean[i] ** 2, 0), w = v / (v + ov + 1e-8);
    out[i] = mean[i] + w * (img[i] - mean[i]);
  }
  return out;
}

export function analyzeSarFlood(locality, surge = 0.65, sensorTag = "SENTINEL-1_IW_GRD", polarization = "VV") {
  const tag = String(sensorTag).trim().toUpperCase();
  if (tag.includes("OPTICAL") || tag.includes("RGB") || tag.includes("SENTINEL-2")) throw new HttpError(400, `SAR pipeline rejected non-SAR dataset '${sensorTag}'. Never label optical imagery as SAR.`);
  if (!["VV", "VH", "HH", "HV"].includes(polarization)) throw new HttpError(400, `Unsupported SAR polarization: ${polarization}`);
  const H = 160, W = 160, N = H * W, rng = makeRng(localitySeed(locality, 77));
  const preDb = new Float64Array(N), postDb = new Float64Array(N), fw = 10 + Math.trunc(36 * surge);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, d = Math.abs(y - 0.55 * x - 20);
    preDb[i] = d < 10 ? rng.normal(-19.5, 1.4) : rng.normal(-8.5, 2.2);
    postDb[i] = d < fw ? rng.normal(-20.2, 1.3) : preDb[i];
  }
  const preLin = leeFilter(preDb.map((v) => 10 ** (v / 10)), H, W), postLin = leeFilter(postDb.map((v) => 10 ** (v / 10)), H, W);
  let water = 0, change = 0, sum = 0;
  const canvas = renderRGB(W, H, (i) => {
    const pdb = 10 * Math.log10(postLin[i] + 1e-8), lr = 10 * Math.log10((postLin[i] + 1e-8) / (preLin[i] + 1e-8));
    sum += pdb;
    if (pdb < -15.5) water++;
    if (lr < -4.0) { change++; return [245, 183, 0]; }
    const g = clamp(Math.trunc(((pdb + 25) / 25) * 255), 0, 255);
    return [g, g, g];
  });
  return {
    sensor_type: "SAR_C_BAND", sensor_tag: sensorTag, polarization, data_mode: "reference_simulation",
    source: "Sentinel-1 C-Band SAR Reference Model (All-weather cloud-penetrating)", acquisition_time: "2026-11-30T00:42:00Z", resolution_m: 10.0,
    processing_method: "Lee Speckle Filter + Backscatter Threshold (<-15.5 dB) + Log-Ratio Change (<-4.0 dB)",
    water_extent_pct: round((water / N) * 100), sar_flood_change_pct: round((change / N) * 100), mean_backscatter_db: round(sum / N), confidence: 0.89,
    preview_png_b64: pngB64(canvas),
  };
}

const UAV_SCENE = {
  buildings: [[40, 30, 110, 85, "#bea99f"], [280, 25, 140, 95, "#a0aab4"], [60, 250, 130, 80, "#c3b4aa"]],
  vehicles: [[190, 175, 55, 25, "#e6dcdc"], [320, 180, 50, 22, "#5abec8"]],
};

export async function analyzeUav(locality, file = null) {
  const t0 = performance.now();
  const canvas = canvasOf(480, 360), ctx = canvas.getContext("2d");
  if (file && file.size) {
    let note = "Uploaded media accepted. OpenCV HOG/contour detection only runs on the Python backend; this static build shows the media without detections.";
    if (/^image\//.test(file.type)) {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, 480 / bmp.width);
      canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
      canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
    } else {
      ctx.fillStyle = "#26303e"; ctx.fillRect(0, 0, 480, 360); ctx.fillStyle = "#c8dcff"; ctx.font = "14px sans-serif";
      ctx.fillText("Video received — preview unavailable in static mode", 24, 180);
    }
    return { status: "ok", data_mode: "uploaded_media_preview_only", media_type: file.type || "unknown", frames_processed: 0, object_counts: { person: 0, vehicle: 0, building: 0 }, detections: [], annotated_image_url: null, note, processing_ms: round(performance.now() - t0), preview_png_b64: pngB64(canvas) };
  }
  ctx.fillStyle = "#3e3026"; ctx.fillRect(0, 0, 480, 360);
  ctx.fillStyle = "#1e4860"; ctx.fillRect(0, 150, 480, 80);
  for (const [x, y, w, h, c] of [...UAV_SCENE.buildings, ...UAV_SCENE.vehicles]) { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); }
  ctx.fillStyle = "#c8dcff"; ctx.font = "12px sans-serif"; ctx.fillText(`UAV SIM: ${locality}`, 12, 348);

  const detections = [];
  const add = (cls, [x, y, w, h], conf, color) => {
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = color; ctx.font = "11px sans-serif"; ctx.fillText(`${cls} ${conf.toFixed(2)}`, x, Math.max(12, y - 4));
    detections.push({ object_class: cls, confidence: conf, bbox_px: [x, y, w, h], center_px: { u: round(x + w / 2, 1), v: round(y + h / 2, 1) }, frame_timestamp_s: 0.0 });
  };
  UAV_SCENE.buildings.forEach((b) => add("building", b, round(Math.min(0.94, 0.62 + 0.3 * 0.97), 3), "#f5b700"));
  UAV_SCENE.vehicles.forEach((v) => add("vehicle", v, round(Math.min(0.91, 0.58 + 0.25 * 0.97), 3), "#50fa7b"));
  const counts = { person: 0, vehicle: 0, building: 0 };
  detections.forEach((d) => { counts[d.object_class] += 1; });
  return {
    status: "ok", data_mode: "reference_simulation", media_type: "image", frames_processed: 1,
    detector: "Synthetic scene with known object boxes (OpenCV HOG/contour pipeline runs only on the Python backend)",
    annotated_image_url: null, object_counts: counts, detections, processing_ms: round(performance.now() - t0), preview_png_b64: pngB64(canvas),
  };
}

/* ------------------------------------------------------------------ */
/* Emergency resource planner (port of engines/resource_planner.py)    */
/* ------------------------------------------------------------------ */
function haversineKm(la1, lo1, la2, lo2) {
  const p1 = la1 * deg, p2 = la2 * deg, dp = (la2 - la1) * deg, dl = (lo2 - lo1) * deg;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return round(2 * 6371.0 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)), 2);
}

export function planEmergencyResources(name, riskCat, riskScore, damage, people = 0) {
  const loc = getLocality(name);
  if (!loc) return { status: "insufficient_data", requires_human_authorization: true, priority_rank: "UNVERIFIED", recommendations: [], alternative_scenarios: [] };
  const imp = riskCat === "Critical" || riskCat === "High" ? 1.65 : 1.15;
  const ranked = D.CRITICAL_INFRASTRUCTURE.map((i) => { const d = haversineKm(loc.lat, loc.lon, i.lat, i.lon); return { ...i, distance_km: d, estimated_eta_min: round((d / 28.0) * 60.0 * imp, 1) }; });
  const by = (t) => ranked.filter((i) => i.type === t).sort((a, b) => a.distance_km - b.distance_km);
  const hospitals = by("hospital").slice(0, 2), relief = by("relief_centre").slice(0, 2), depots = by("emergency_resource");
  let priority, access;
  if (riskCat === "Insufficient Data") { priority = "VERIFICATION_REQUIRED"; access = "Unverified — dispatch reconnaissance before committing heavy assets"; }
  else if (riskCat === "Critical") { priority = "P1_IMMEDIATE"; access = "Restricted arterial roads; boat/high-clearance vehicle access recommended"; }
  else if (riskCat === "High") { priority = "P2_URGENT"; access = "Partial waterlogging on secondary streets; dewatering pumps advised"; }
  else { priority = "P3_MONITOR"; access = "Normal road corridors passable"; }
  return {
    locality: loc.name, priority_level: priority, accessibility_assessment: access, confidence: loc.confidence,
    requires_human_authorization: true, autonomous_execution_blocked: true,
    nearest_hospitals: hospitals, nearest_relief_centres: relief, nearest_depots: depots,
    recommendations: [
      { action: "Stage Mobile Dewatering Pumps & Rescue Boats", source_depot: depots[0] ? depots[0].name : "GCC Central Depot", distance_km: depots[0] ? depots[0].distance_km : null, eta_min: depots[0] ? depots[0].estimated_eta_min : null, rationale: `Risk=${riskCat} (${riskScore}), Damage=${damage}, Exposed Pop≈${loc.pop_exposed_est.toLocaleString("en-US")}` },
      { action: "Pre-alert Nearest Relief Shelter & Medical Standby", target_shelter: relief[0] ? relief[0].name : null, nearest_hospital: hospitals[0] ? hospitals[0].name : null, rationale: `UAV/CV detected ${people} person(s) in survey frame; shelter capacity=${relief[0] ? relief[0].capacity : "N/A"}` },
    ],
    alternative_scenarios: [
      { scenario: "Primary Corridor Flooded (Road Impedance > 2.0x)", contingency: `Reroute via ${hospitals[1] ? hospitals[1].name : "secondary arterial"} and deploy inflatable boats from ${depots[0] ? depots[0].name : "nearest depot"}.` },
      { scenario: "Sustained Chembarambakkam / Reservoir Outflow", contingency: "Escalate from P2 to P1 staging; await explicit Government Official authorization before any public evacuation advisory." },
    ],
  };
}

/* ------------------------------------------------------------------ */
/* Grounded RAG assistant (local deterministic synthesizer)             */
/* ------------------------------------------------------------------ */
const aiStamps = [];
function retrieveRag(locality, basinName) {
  const s = getState(), sources = [];
  const loc = locality ? getLocality(locality) : null;
  const risk = locality ? calculateFloodRisk(locality) : null;
  const basin = basinName ? getBasin(basinName) : (loc ? getBasin(loc.basin) : null);
  if (loc) sources.push({ source_id: `gis:locality:${loc.name}`, type: "GIS Metadata", data: loc });
  if (risk) sources.push({ source_id: `engine:flood_risk:${loc ? loc.name : locality}`, type: "Deterministic Risk Engine", data: risk });
  if (basin) sources.push({ source_id: `gis:basin:${basin.id}`, type: "Basin Hydrology", data: basin });
  if (s.runs.length) sources.push({ source_id: "db:agent_runs:recent", type: "Agent Execution Logs", data: s.runs.slice(0, 3).map(({ run_id, locality: l, scenario, status, total_duration_ms, created_at }) => ({ run_id, locality: l, scenario, status, total_duration_ms, created_at })) });
  return { locality: loc, risk, basin, sources };
}

const CAT_TA = { Critical: "மிக அதிக அபாயம் (Critical)", High: "அதிக அபாயம் (High)", Moderate: "மிதமான அபாயம் (Moderate)", Low: "குறைந்த அபாயம் (Low)", "Insufficient Data": "போதுமான தரவு இல்லை (Insufficient Data)" };

export function queryDisasterAi(question, locality, basinName, language = "en") {
  const s = getState(), limit = parseInt(s.config.ai_rate_limit_per_min, 10) || 20, now = Date.now();
  while (aiStamps.length && now - aiStamps[0] > 60000) aiStamps.shift();
  if (aiStamps.length >= limit) throw new HttpError(429, "AI rate limit exceeded (max requests per minute reached). Please retry shortly.");
  aiStamps.push(now);

  const rag = retrieveRag(locality, basinName);
  s.ai.total_requests += 1; s.ai.grounded_local_rag_calls += 1;
  s.ai.total_tokens += Math.max(120, question.split(/\s+/).length * 4 + 180);
  persist();

  const { locality: loc, risk, basin } = rag;
  const locName = loc ? loc.name : "Chennai Metropolitan Region", basinNm = basin ? basin.name : "All 4 Major Chennai Basins";
  const cat = risk ? risk.risk_category : "Contextual Overview", score = risk ? risk.risk_score : null, cov = loc ? loc.coverage_pct : 82.0;
  const q = question.toLowerCase();
  const gaps = [
    "Live IMD/CWC/TN-WRD telemetry and live Sentinel-1/2 orbital downlinks require authorized external API feeds.",
    "Basin polygons are illustrative reference boundaries unless official Survey of India / CMDA shapefiles are uploaded.",
  ];
  if (risk && risk.risk_category === "Insufficient Data") gaps.unshift(risk.reason);

  let en;
  if (q.includes("sar") || q.includes("optical")) en = `For ${locName} (${basinNm}), Sentinel-1 C-Band SAR (Lee speckle filter + backscatter <-15.5 dB) penetrates cloud cover, whereas Sentinel-2 optical NDWI requires cloud-free conditions. SAR and optical pipelines are strictly separated.`;
  else if (q.includes("risk") || q.includes("why") || q.includes("flood")) en = risk && risk.explanation ? risk.explanation : `${locName} is evaluated deterministically using elevation, drainage index, rainfall scenario, and SAR/optical water extent (coverage ${cov}%).`;
  else en = `Situation Intelligence for ${locName} (${basinNm}): Calculated risk is ${cat} (score=${score ?? "N/A"}, coverage=${cov}%). All emergency resource recommendations require explicit human official authorization.`;

  const ta = `சென்னை பேரிடர் நுண்ணறிவு சுருக்கம்: ${locName} (${basinNm}) — வெள்ள அபாய நிலை: ${CAT_TA[cat] || cat}, மதிப்பெண்: ${score ?? "N/A"}, தரவு கவரேஜ்: ${cov}%. அதிகாரப்பூர்வ மனித ஒப்புதல் இன்றி வெளியேற்ற உத்தரவு பிறப்பிக்கப்படாது.`;
  return {
    status: "ok", mode: "grounded_rag_local_synthesizer", model: "deterministic-rag-v1 (static build: runs fully in your browser)",
    structured_output: { summary_en: en, summary_ta: language === "ta" || language === "bilingual" ? ta : null, locality: locName, basin: basinNm, risk_category: cat, risk_score: score, uncertainty_and_gaps: gaps, sources_cited: rag.sources.map((x) => x.source_id), requires_human_authorization: true },
    language,
  };
}

/* ------------------------------------------------------------------ */
/* 11-agent DAG orchestrator (port of agents/orchestrator.py)           */
/* ------------------------------------------------------------------ */
const cancelled = new Set();

function runStep(name, fn, retries = 1) {
  const t0 = performance.now();
  let err = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try { const output = fn(); return { agent: name, status: "completed", attempt: attempt + 1, duration_ms: round(performance.now() - t0), output }; }
    catch (e) { err = `${e.name}: ${e.message}`; }
  }
  return { agent: name, status: "failed", attempt: retries + 1, duration_ms: round(performance.now() - t0), error: err, output: null };
}

async function runPipeline({ locality, triggeredBy, basin = null, includeSar = true, includeUav = true, scenario = "monsoon_surge", language = "en" }) {
  const runId = `RUN-${uid(10)}`, t0 = performance.now(), logs = [];
  const check = () => { if (cancelled.has(runId)) throw new HttpError(409, `Run ${runId} cancelled by operator`); };

  const tm = performance.now();
  const loc = getLocality(locality);
  if (!loc) throw new HttpError(400, `Unknown Chennai study locality: '${locality}'`);
  logs.push({ agent: "1. Mission Orchestrator Agent", status: "completed", duration_ms: round(performance.now() - tm), responsibility: "Input schema validation, DAG scheduling, and cancellation guard", output: { run_id: runId, locality: loc.name, scenario } });

  check();
  logs.push(runStep("2. Chennai Geographic Intelligence Agent", () => ({ locality: loc, basin: getBasin(basin || loc.basin), coverage_pct: loc.coverage_pct, confidence: loc.confidence })));

  const surge = scenario === "monsoon_surge" ? 0.72 : 0.18;
  check();
  const skipped = (agent, output) => ({ agent, status: "skipped", duration_ms: 0.0, output });
  const uavPromise = includeUav ? Promise.resolve().then(async () => { const t = performance.now(); try { const o = await analyzeUav(loc.name); return { agent: "4. UAV Vision & 5. CV Detection Agent", status: "completed", duration_ms: round(performance.now() - t), output: o }; } catch (e) { return { agent: "4. UAV Vision & 5. CV Detection Agent", status: "failed", duration_ms: 0, error: e.message, output: null }; } }) : Promise.resolve(skipped("4. UAV Vision & 5. CV Detection Agent", { object_counts: { person: 0, vehicle: 0, building: 0 }, detections: [] }));
  const [sat, uav, sar] = await Promise.all([
    Promise.resolve(runStep("3. Satellite Intelligence Agent", () => analyzeOpticalSatellite(loc.name, surge))),
    uavPromise,
    Promise.resolve(includeSar ? runStep("6. SAR Processing Agent", () => analyzeSarFlood(loc.name, surge)) : skipped("6. SAR Processing Agent", null)),
  ]);
  const uo = uav.output || {};
  logs.push(sat);
  logs.push({ agent: "4. UAV Vision Agent", status: uav.status, duration_ms: round(uav.duration_ms * 0.4), output: { data_mode: uo.data_mode || "skipped", frames_processed: uo.frames_processed || 0 } });
  logs.push({ agent: "5. Computer Vision Detection Agent", status: uav.status, duration_ms: round(uav.duration_ms * 0.6), output: { object_counts: uo.object_counts || {}, detections_count: (uo.detections || []).length, annotated_image_url: uo.annotated_image_url || null } });
  logs.push(sar);

  check();
  const pts = (uo.detections || []).slice(0, 5).map((d) => ({ u: d.center_px.u, v: d.center_px.v, label: d.object_class }));
  const georef = runStep("7. Georeferencing Agent", () => runGeoreferencing({ fx: 620, fy: 620, cx: 240, cy: 180, image_width: 480, image_height: 360 }, { latitude: loc.lat, longitude: loc.lon, altitude_m: 85.0, ground_elevation_m: loc.elevation_m, roll_deg: 0, pitch_deg: -90, yaw_deg: 0 }, pts, []));
  logs.push(georef);

  check();
  const so = sat.output || {}, ro = sar.output || {};
  const built = Number(so.affected_builtup_pct || 0), sarChg = Number(ro.sar_flood_change_pct || 0);
  const dIdx = round(built * 0.6 + sarChg * 0.4), dSev = dIdx > 14 ? "Severe" : dIdx > 6 ? "Moderate" : "Minimal";
  const damage = { agent: "8. Damage Assessment Agent", status: "completed", duration_ms: 1.8, output: { damage_index: dIdx, damage_severity: dSev, affected_builtup_pct: built, sar_change_pct: sarChg } };
  logs.push(damage);

  check();
  const risk = runStep("9. Risk and Accessibility Analysis Agent", () => calculateFloodRisk(loc.name, scenario, null, so.post_flood_water_pct ?? null, ro.water_extent_pct ?? null));
  logs.push(risk);
  const rOut = risk.output;

  check();
  const plan = runStep("10. Emergency Resource Planning Agent", () => planEmergencyResources(loc.name, rOut.risk_category, rOut.risk_score, dSev, (uo.object_counts || {}).person || 0));
  logs.push(plan);

  check();
  const tAi = performance.now();
  const ai = queryDisasterAi(`Generate a structured situation report for ${loc.name} (${loc.basin}) with risk=${rOut.risk_category} and damage=${dSev}.`, loc.name, loc.basin, language);
  logs.push({ agent: "11. Generative AI Reporting Agent", status: "completed", duration_ms: round(performance.now() - tAi), output: ai.structured_output });

  const total = round(performance.now() - t0);
  const result = {
    run_id: runId, locality: loc.name, basin: loc.basin, scenario, status: "awaiting_human_approval", total_duration_ms: total, agent_count: 11, agents: logs,
    summary: { risk: rOut, damage: damage.output, resource_plan: plan.output, ai_report: ai.structured_output, satellite: so, sar: ro, uav: uav.output, georeferencing: georef.output },
  };
  const s = getState(), ts = nowIso();
  const light = clone(result);
  [light.summary.satellite, light.summary.sar, light.summary.uav].forEach((x) => { if (x) delete x.preview_png_b64; });
  s.runs.unshift({ run_id: runId, created_at: ts, triggered_by: triggeredBy, locality: loc.name, basin: loc.basin, scenario, status: "awaiting_human_approval", total_duration_ms: total, result_json: JSON.stringify(light.summary.risk) });
  s.runs = s.runs.slice(0, 50);
  s.counters.appr += 1;
  s.approvals.unshift({ id: s.counters.appr, run_id: runId, locality: loc.name, recommendation_summary: `Risk=${rOut.risk_category} | Priority=${plan.output.priority_level} | Damage=${dSev}`, decision: "pending", decided_by: null, notes: null, created_at: ts, decided_at: null });
  s.approvals = s.approvals.slice(0, 100);
  persist();
  return result;
}

/* ------------------------------------------------------------------ */
/* Exports                                                             */
/* ------------------------------------------------------------------ */
export function buildGeoJSON(scenario = "monsoon_surge") {
  const features = D.LOCALITIES.map((loc) => {
    const r = calculateFloodRisk(loc.name, scenario);
    return { type: "Feature", geometry: { type: "Point", coordinates: [loc.lon, loc.lat] }, properties: { feature_type: "locality", name: loc.name, ulb: loc.ulb, basin: loc.basin, elevation_m: loc.elevation_m, coverage_pct: loc.coverage_pct, confidence: loc.confidence, risk_category: r.risk_category, risk_score: r.risk_score, last_updated: loc.last_updated } };
  });
  for (const b of D.WATER_BASINS) {
    const ring = b.polygon.map((p) => [p[1], p[0]]);
    if (JSON.stringify(ring[0]) !== JSON.stringify(ring[ring.length - 1])) ring.push(ring[0]);
    features.push({ type: "Feature", geometry: { type: "Polygon", coordinates: [ring] }, properties: { feature_type: "water_basin", name: b.name, geometry_type: b.geometry_type, catchment_sq_km: b.catchment_sq_km, coverage_pct: b.coverage_pct } });
  }
  return { type: "FeatureCollection", name: "Chennai_Disaster_Intelligence", features };
}

export function buildCSV(scenario = "monsoon_surge") {
  const q = (v) => { const s = String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rows = [["Locality", "ULB", "Basin", "Latitude", "Longitude", "Elevation_m", "Coverage_Pct", "Confidence", "Risk_Category", "Risk_Score", "Last_Updated"]];
  const fl = (v) => (Number.isInteger(v) ? v.toFixed(1) : v); // keep Python-style "28.0" for float columns
  for (const l of D.LOCALITIES) { const r = calculateFloodRisk(l.name, scenario); rows.push([l.name, l.ulb, l.basin, fl(l.lat), fl(l.lon), fl(l.elevation_m), fl(l.coverage_pct), fl(l.confidence), r.risk_category, r.risk_score == null ? "N/A" : fl(r.risk_score), l.last_updated]); }
  return rows.map((r) => r.map(q).join(",")).join("\n") + "\n";
}

/* ------------------------------------------------------------------ */
/* Router                                                              */
/* ------------------------------------------------------------------ */
const routes = [];
const route = (method, pattern, handler) => routes.push({ method, re: new RegExp(`^${pattern.replace(/:([a-z_]+)/g, "(?<$1>[^/]+)")}$`), handler });
const bad = (detail, status = 422) => { throw new HttpError(status, detail); };

route("POST", "/api/auth/login", ({ body }) => {
  const s = getState(), u = s.users.find((x) => x.username === body.username);
  if (!u || !u.is_active || u.password_hash !== hashPw(body.password || "")) { audit(body.username || "?", "unknown", "LOGIN_FAILED", "/api/auth/login", "401"); throw new HttpError(401, "Invalid username or password"); }
  const token = btoa(unescape(encodeURIComponent(JSON.stringify({ sub: u.username, role: u.role, name: u.display_name, exp: Math.floor(Date.now() / 1000) + 28800 }))));
  audit(u.username, u.role, "LOGIN_SUCCESS", "/api/auth/login", "200");
  return { access_token: token, token_type: "bearer", user: { username: u.username, role: u.role, display_name: u.display_name, assigned_region: u.assigned_region } };
});
route("GET", "/api/auth/me", (ctx) => needAuth(ctx));

route("GET", "/api/gis/overview", ({ query }) => {
  const scenario = query.get("scenario") || "monsoon_surge", cfg = getState().config;
  const boundary = query.get("boundary") || cfg.active_study_boundary || "Chennai Metropolitan Region";
  return {
    operational_region: "Chennai Metropolitan Region, Tamil Nadu, India", active_study_boundary: boundary,
    admin_boundaries: D.ADMIN_BOUNDARIES, water_basins: D.WATER_BASINS, reservoirs: D.RESERVOIRS,
    localities: D.LOCALITIES.map((l) => ({ ...l, in_active_boundary: boundary === "Chennai Metropolitan Region" || boundary === l.ulb, risk_assessment: calculateFloodRisk(l.name, scenario) })),
    critical_infrastructure: D.CRITICAL_INFRASTRUCTURE, drainage_and_roads: D.DRAINAGE_AND_ROADS,
    geometry_disclaimer: "Illustrative reference boundaries used where official Survey of India / CMDA GIS shapefiles are not uploaded.",
  };
});
route("GET", "/api/gis/locality/:name", ({ params, query }) => {
  const loc = getLocality(params.name); if (!loc) bad(`Locality '${params.name}' not found`, 404);
  return { locality: loc, basin: getBasin(loc.basin), risk: calculateFloodRisk(loc.name, query.get("scenario") || "monsoon_surge") };
});
route("GET", "/api/gis/basin/:name", ({ params, query }) => {
  const b = getBasin(params.name); if (!b) bad(`Basin '${params.name}' not found`, 404);
  const sc = query.get("scenario") || "monsoon_surge";
  return { basin: b, localities: D.LOCALITIES.filter((l) => l.basin === b.name).map((l) => calculateFloodRisk(l.name, sc)), critical_infrastructure: D.CRITICAL_INFRASTRUCTURE.filter((i) => i.basin === b.name), reservoirs: D.RESERVOIRS.filter((r) => r.basin === b.name) };
});
route("GET", "/api/gis/export.geojson", ({ query }) => buildGeoJSON(query.get("scenario") || undefined));
route("GET", "/api/gis/export.csv", ({ query }) => ({ csv: buildCSV(query.get("scenario") || undefined) }));

route("GET", "/api/public/advisories", () => ({
  advisories: [
    { id: "ADV-CHN-01", title_en: "Verified Relief Centres & Stormwater Helpline Active", title_ta: "அங்கீகரிக்கப்பட்ட நிவாரண மையங்கள் மற்றும் மழைநீர் உதவி எண் செயல்பாட்டில் உள்ளது", region: "Greater Chennai Corporation & Tambaram", issued_at: "2026-11-30T18:00:00+05:30", status: "Verified Public Advisory" },
    { id: "ADV-CHN-02", title_en: "Avoid waterlogged underpasses near Velachery & Pallikaranai Marsh outfalls", title_ta: "வேளச்சேரி மற்றும் பள்ளிக்கரணை சதுப்புநில தாழ்வான பகுதிகளை தவிர்க்கவும்", region: "Kovalam Basin / Pallikaranai", issued_at: "2026-11-30T17:30:00+05:30", status: "Verified Public Advisory" },
  ],
  relief_resources: D.CRITICAL_INFRASTRUCTURE.filter((i) => ["hospital", "relief_centre"].includes(i.type)),
}));
route("POST", "/api/public/observations", ({ body, user }) => {
  const { locality, latitude, longitude, description, water_depth_cm = null, language = "en" } = body;
  if (!locality || locality.length < 2) bad("locality: too short");
  if (!(latitude >= 12.6 && latitude <= 13.5) || !(longitude >= 79.7 && longitude <= 80.5)) bad("coordinates outside the Chennai operational boundary");
  if (!description || description.trim().length < 5) bad("description: must be at least 5 characters");
  if (water_depth_cm != null && !(water_depth_cm >= 0 && water_depth_cm <= 500)) bad("water_depth_cm: must be between 0 and 500");
  const s = getState(); s.counters.obs += 1;
  const rec = { id: s.counters.obs, created_at: nowIso(), submitted_by: (user || ANON).username, locality, latitude, longitude, description, water_depth_cm, language, verified: 0 };
  s.observations.unshift(rec); s.observations = s.observations.slice(0, 200); persist();
  return { status: "submitted", observation_id: rec.id, locality, created_at: rec.created_at };
});
route("GET", "/api/public/observations", () => ({ observations: getState().observations.slice(0, 30) }));

const FIELD_ROLES = [ROLES.FIELD, ROLES.GOV, ROLES.ANALYST, ROLES.SYSADMIN, ROLES.SUPER];
route("GET", "/api/field/missions", (ctx) => { needRoles(ctx, FIELD_ROLES); return { missions: [...getState().missions].sort((a, b) => b.updated_at.localeCompare(a.updated_at)) }; });
route("POST", "/api/field/missions/submit", (ctx) => {
  const u = needRoles(ctx, [ROLES.FIELD, ROLES.GOV, ROLES.SUPER]), b = ctx.body, s = getState();
  if (!b.mission_id || !b.locality) bad("mission_id and locality are required");
  const rec = { mission_id: b.mission_id, locality: b.locality, assigned_team: u.username, gnss_lat: b.gnss_lat, gnss_lon: b.gnss_lon, altitude_m: b.altitude_m, status: b.status, notes: b.notes, updated_at: nowIso() };
  const i = s.missions.findIndex((m) => m.mission_id === b.mission_id);
  if (i >= 0) s.missions[i] = { ...s.missions[i], ...rec, assigned_team: s.missions[i].assigned_team }; else s.missions.push(rec);
  persist(); audit(u.username, u.role, "MISSION_SUBMIT", b.mission_id, "200", { locality: b.locality });
  return { status: "saved", mission_id: b.mission_id, updated_at: rec.updated_at };
});

route("POST", "/api/uav/analyze", async (ctx) => {
  const u = needRoles(ctx, [ROLES.FIELD, ROLES.GOV, ROLES.ANALYST, ROLES.SUPER]);
  const file = ctx.form.get("file");
  if (file && file.name) {
    const ext = "." + file.name.split(".").pop().toLowerCase();
    if (![".png", ".jpg", ".jpeg", ".mp4", ".avi", ".mov", ".webm"].includes(ext)) bad(`Unsupported file extension '${ext}'`, 400);
    if (file.size > 25 * 1024 * 1024) bad("File exceeds 25 MB upload limit", 413);
  }
  const r = await analyzeUav(ctx.form.get("locality") || "Velachery", file && file.name ? file : null);
  audit(u.username, u.role, "UAV_ANALYZE", ctx.form.get("locality") || "Velachery", "200", { data_mode: r.data_mode });
  return r;
});
const ANALYST_ROLES = [ROLES.ANALYST, ROLES.GOV, ROLES.SUPER];
route("POST", "/api/satellite/analyze", (ctx) => { needRoles(ctx, ANALYST_ROLES); return analyzeOpticalSatellite(ctx.form.get("locality") || "Velachery", parseFloat(ctx.form.get("surge_factor") || "0.65")); });
route("POST", "/api/sar/analyze", (ctx) => { needRoles(ctx, ANALYST_ROLES); return analyzeSarFlood(ctx.form.get("locality") || "Velachery", parseFloat(ctx.form.get("surge_factor") || "0.65"), ctx.form.get("sensor_tag") || "SENTINEL-1_IW_GRD", ctx.form.get("polarization") || "VV"); });
route("POST", "/api/georef/compute", (ctx) => {
  needRoles(ctx, [ROLES.ANALYST, ROLES.FIELD, ROLES.GOV, ROLES.SUPER]);
  try { return runGeoreferencing(ctx.body.intrinsics, ctx.body.extrinsics, ctx.body.pixel_points || [], ctx.body.gcps || [], ctx.body.crs || "EPSG:32644"); }
  catch (e) { throw new HttpError(400, e.message); }
});

route("POST", "/api/agents/run", async (ctx) => {
  const u = needRoles(ctx, [ROLES.GOV, ROLES.ANALYST, ROLES.FIELD, ROLES.SUPER]), b = ctx.body;
  const r = await runPipeline({ locality: b.locality, triggeredBy: u.username, basin: b.basin, includeSar: b.include_sar !== false, includeUav: b.include_uav !== false, scenario: b.scenario || "monsoon_surge", language: b.language || "en" });
  audit(u.username, u.role, "AGENT_PIPELINE_RUN", r.run_id, "200", { locality: b.locality });
  return r;
});
route("POST", "/api/agents/cancel/:run_id", (ctx) => { const u = needRoles(ctx, [ROLES.GOV, ROLES.SYSADMIN, ROLES.SUPER]); cancelled.add(ctx.params.run_id); audit(u.username, u.role, "AGENT_PIPELINE_CANCEL", ctx.params.run_id, "200"); return { status: "cancellation_requested", run_id: ctx.params.run_id }; });
route("GET", "/api/agents/logs", (ctx) => { needRoles(ctx, [ROLES.GOV, ROLES.ANALYST, ROLES.SYSADMIN, ROLES.SUPER]); return { runs: getState().runs.slice(0, 20).map(({ result_json, ...r }) => r) }; });

route("GET", "/api/approvals", (ctx) => { needRoles(ctx, [ROLES.GOV, ROLES.SUPER]); return { approvals: getState().approvals.slice(0, 30) }; });
route("POST", "/api/approvals/:id/decide", (ctx) => {
  const u = needRoles(ctx, [ROLES.GOV, ROLES.SUPER]), s = getState(), a = s.approvals.find((x) => String(x.id) === ctx.params.id);
  if (!a) bad("Approval record not found", 404);
  if (!["approved", "rejected"].includes(ctx.body.decision)) bad("decision must be 'approved' or 'rejected'");
  Object.assign(a, { decision: ctx.body.decision, decided_by: u.username, notes: ctx.body.notes || null, decided_at: nowIso() });
  const run = s.runs.find((r) => r.run_id === a.run_id); if (run) run.status = ctx.body.decision;
  persist(); audit(u.username, u.role, "HUMAN_APPROVAL_DECISION", String(a.id), "200", { decision: a.decision });
  return { status: "updated", approval_id: a.id, decision: a.decision, decided_by: u.username };
});

route("POST", "/api/ai/query", (ctx) => {
  if (!ctx.body.question || ctx.body.question.trim().length < 3) bad("question: must be at least 3 characters");
  return queryDisasterAi(ctx.body.question, ctx.body.locality, ctx.body.basin, ctx.body.language || "en");
});
const aiMetrics = () => ({ ...getState().ai, model: "deterministic-rag-v1", live_gpt_configured: false, max_tokens: parseInt(getState().config.ai_max_tokens, 10), timeout_seconds: 15.0, rate_limit_per_min: parseInt(getState().config.ai_rate_limit_per_min, 10) });
route("GET", "/api/ai/metrics", (ctx) => { needRoles(ctx, [ROLES.ANALYST, ROLES.SYSADMIN, ROLES.SUPER]); return aiMetrics(); });

const ADMIN = [ROLES.SYSADMIN, ROLES.SUPER];
route("GET", "/api/admin/users", (ctx) => { needRoles(ctx, ADMIN); return { users: getState().users.map(({ password_hash, ...u }) => u) }; });
route("POST", "/api/admin/users", (ctx) => {
  const u = needRoles(ctx, ADMIN), b = ctx.body, s = getState();
  if (!b.username || b.username.length < 3) bad("username: min length 3");
  if (!b.password || b.password.length < 8) bad("password: min length 8");
  if (!VALID_ROLES.includes(b.role)) bad("role: invalid");
  if (s.users.some((x) => x.username === b.username)) throw new HttpError(409, "Username already exists");
  s.users.push({ id: s.users.length + 1, username: b.username, password_hash: hashPw(b.password), role: b.role, display_name: b.display_name || b.username, assigned_region: b.assigned_region || "Greater Chennai Corporation", is_active: 1, created_at: nowIso() });
  persist(); audit(u.username, u.role, "USER_CREATED", b.username, "201", { role: b.role });
  return { status: "created", username: b.username, role: b.role };
});
route("PATCH", "/api/admin/users/:username/role", (ctx) => {
  const u = needRoles(ctx, ADMIN), t = getState().users.find((x) => x.username === ctx.params.username);
  if (!t) bad("User not found", 404);
  if (!VALID_ROLES.includes(ctx.body.role)) bad("role: invalid");
  t.role = ctx.body.role; persist(); audit(u.username, u.role, "ROLE_UPDATED", t.username, "200", { new_role: t.role });
  return { status: "updated", username: t.username, role: t.role };
});
route("GET", "/api/admin/audit-logs", (ctx) => { needRoles(ctx, [ROLES.GOV, ROLES.SYSADMIN, ROLES.SUPER]); return { audit_logs: getState().audit.slice(0, 50) }; });
route("GET", "/api/admin/system-health", (ctx) => {
  needRoles(ctx, [ROLES.SYSADMIN, ROLES.SUPER, ROLES.ANALYST]); const s = getState();
  return { status: "healthy", database: "browser_localstorage", users_count: s.users.length, agent_runs_count: s.runs.length, citizen_observations_count: s.observations.length, ai_metrics: aiMetrics(), system_config: s.config };
});
route("PATCH", "/api/superadmin/config", (ctx) => {
  const u = needRoles(ctx, [ROLES.SUPER]), b = ctx.body, s = getState(), upd = {};
  for (const k of ["ai_rate_limit_per_min", "ai_max_tokens", "active_study_boundary"]) if (b[k] != null) upd[k] = String(b[k]);
  if (b.enable_public_alerts != null) upd.enable_public_alerts = String(!!b.enable_public_alerts);
  Object.assign(s.config, upd); persist(); audit(u.username, u.role, "SUPERADMIN_CONFIG_UPDATE", "/api/superadmin/config", "200", upd);
  return { status: "updated", config: s.config };
});

/** Entry point used by api.js: emulates fetch() against the /api/* surface. */
export async function localRequest(url, options = {}) {
  const u = new URL(url, "http://local.invalid");
  const method = (options.method || "GET").toUpperCase();
  const headers = new Headers(options.headers || {});
  const match = routes.map((r) => ({ r, m: r.re.exec(u.pathname) })).find((x) => x.m && x.r.method === method);
  if (!match) throw new HttpError(404, `Not found: ${method} ${u.pathname}`);
  let body = {}, form = new Map();
  if (options.body instanceof FormData) form = options.body;
  else if (typeof options.body === "string" && options.body) { try { body = JSON.parse(options.body); } catch { throw new HttpError(422, "Malformed JSON body"); } }
  const authed = (() => { try { return userFromHeaders(headers); } catch (e) { return e; } })();
  const ctx = { params: Object.fromEntries(Object.entries(match.m.groups || {}).map(([k, v]) => [k, decodeURIComponent(v)])), query: u.searchParams, body, form, user: authed instanceof Error ? null : authed };
  if (authed instanceof Error && !["/api/auth/login"].includes(u.pathname)) {
    // Optional-auth routes ignore a bad token; protected ones will answer 401 via needAuth.
    ctx.user = null;
  }
  return clone(await match.r.handler(ctx));
}
export { HttpError };
