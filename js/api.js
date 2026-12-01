/** API client. In this static (Netlify) build every /api/* call is served by the in-browser backend (local_api.js). */

import { localRequest, buildGeoJSON, buildCSV } from "./local_api.js";

let authToken = "";
try { authToken = localStorage.getItem("cdi_token") || ""; } catch { /* storage unavailable */ }

export function setToken(token) {
  authToken = token || "";
  try {
    if (authToken) localStorage.setItem("cdi_token", authToken);
    else localStorage.removeItem("cdi_token");
  } catch { /* storage unavailable */ }
}

export function getToken() {
  return authToken;
}

export async function apiFetch(url, options = {}) {
  const headers = new Headers(options.headers || {});
  if (authToken) headers.set("Authorization", `Bearer ${authToken}`);
  if (options.body && !(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  try {
    return await localRequest(url, { ...options, headers });
  } catch (err) {
    const detail = err && err.detail ? err.detail : (err && err.message) || "Request failed";
    throw new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
  }
}

/** Client-side file export (replaces the /api/gis/export.* download endpoints). */
export function downloadExport(kind, scenario) {
  const isCsv = kind === "csv";
  const content = isCsv ? buildCSV(scenario) : JSON.stringify(buildGeoJSON(scenario), null, 2);
  const blob = new Blob([content], { type: isCsv ? "text/csv" : "application/geo+json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = isCsv ? "chennai_localities_risk.csv" : "chennai_disaster_gis.geojson";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
