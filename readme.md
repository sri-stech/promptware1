# Chennai Disaster Intelligence — Netlify static build

Drag this ZIP (or the unzipped folder) onto https://app.netlify.com/drop — the site runs immediately.

This build has no server: every `/api/*` call is answered inside the browser by `js/local_api.js`
(GIS data, flood-risk engine, RAG assistant, 11-agent DAG, UTM-44N georeferencing, SAR/optical/UAV simulations).
Data you create (observations, missions, approvals, audit log) is stored in this browser's localStorage.

Demo logins (use the quick-fill buttons in the Sign In dialog):
citizen_demo, field_alpha, official_cmd, analyst_gis, sysadmin_ops, superadmin_root

Notes
- Roles/RBAC here are a client-side demo simulation, not real security.
- OpenCV, Sentinel downlinks and live GPT need the original Python backend; here they are reference simulations.
