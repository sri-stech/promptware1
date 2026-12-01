/** Interactive 3D Chennai Basin & Locality Elevation Twin with 2D Fallback & Reduced-Motion support. */

export function render3DScene(container, gisData, force2D = false) {
  container.innerHTML = "";
  const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const use2D = force2D || reducedMotion;

  const canvas = document.createElement("canvas");
  canvas.width = container.clientWidth || 560;
  canvas.height = container.clientHeight || 390;
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  container.appendChild(canvas);

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    container.innerHTML = "<p class='hint-text'>Canvas 2D/3D context unavailable on this device.</p>";
    return;
  }

  let yaw = 0.55;
  let pitch = 0.58;
  let dragging = false;
  let lastX = 0;
  let lastY = 0;

  const riskColors = {
    Critical: "#ff6b6b",
    High: "#ffb347",
    Moderate: "#f5b700",
    Low: "#4ce098",
    "Insufficient Data": "#8ea7cc",
  };

  function project3D(lat, lon, elev) {
    // Normalize around Chennai center (13.05, 80.20)
    const x0 = (lon - 80.18) * 14.0;
    const z0 = (13.05 - lat) * 14.0;
    const y0 = elev;

    if (use2D) {
      return {
        sx: canvas.width * 0.5 + x0 * 95,
        sy: canvas.height * 0.5 + z0 * 95,
        depth: 0,
      };
    }

    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);

    const x1 = x0 * cy - z0 * sy;
    const z1 = x0 * sy + z0 * cy;
    const y2 = y0 * cp - z1 * sp;
    const z2 = y0 * sp + z1 * cp + 5.2;

    const scale = 330 / Math.max(1.2, z2);
    return {
      sx: canvas.width * 0.5 + x1 * scale,
      sy: canvas.height * 0.56 - y2 * scale,
      depth: z2,
    };
  }

  function draw() {
    ctx.fillStyle = "#040917";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Draw reference grid
    ctx.strokeStyle = "rgba(0, 229, 255, 0.14)";
    ctx.lineWidth = 1;
    for (let g = -1.5; g <= 1.5; g += 0.5) {
      const a = project3D(13.05 - g * 0.08, 80.18 - 0.12, 0);
      const b = project3D(13.05 - g * 0.08, 80.18 + 0.12, 0);
      ctx.beginPath();
      ctx.moveTo(a.sx, a.sy);
      ctx.lineTo(b.sx, b.sy);
      ctx.stroke();
    }

    // Draw 4 rivers in cyan
    ctx.strokeStyle = "#00e5ff";
    ctx.lineWidth = 2;
    for (const basin of gisData.water_basins || []) {
      ctx.beginPath();
      (basin.river_line || []).forEach(([lat, lon], idx) => {
        const pt = project3D(lat, lon, 0.02);
        if (idx === 0) ctx.moveTo(pt.sx, pt.sy);
        else ctx.lineTo(pt.sx, pt.sy);
      });
      ctx.stroke();
    }

    // Draw locality risk columns
    const locs = (gisData.localities || []).map((loc) => {
      const score = (loc.risk_assessment && loc.risk_assessment.risk_score) || 15;
      const cat = (loc.risk_assessment && loc.risk_assessment.risk_category) || "Insufficient Data";
      const h = use2D ? 0 : (score / 100) * 1.15 + 0.12;
      const base = project3D(loc.lat, loc.lon, 0);
      const top = project3D(loc.lat, loc.lon, h);
      return { loc, cat, base, top };
    });

    locs.sort((a, b) => b.base.depth - a.base.depth);

    for (const item of locs) {
      const color = riskColors[item.cat] || "#8ea7cc";
      if (!use2D) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(item.base.sx, item.base.sy);
        ctx.lineTo(item.top.sx, item.top.sy);
        ctx.stroke();
      }
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(item.top.sx, item.top.sy, 5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#e6f1ff";
      ctx.font = "11px system-ui, sans-serif";
      ctx.fillText(item.loc.name, item.top.sx + 7, item.top.sy + 3);
    }

    ctx.fillStyle = "#ffd24d";
    ctx.font = "600 12px system-ui, sans-serif";
    ctx.fillText(
      use2D ? "2D Fallback Mode (Reduced Motion / Accessible View)" : "3D Twin (Drag to Orbit • Height = Risk Score)",
      12,
      22
    );
  }

  if (!use2D) {
    canvas.addEventListener("pointerdown", (e) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
    });
    window.addEventListener("pointerup", () => { dragging = false; });
    canvas.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      yaw += (e.clientX - lastX) * 0.008;
      pitch = Math.max(0.15, Math.min(1.3, pitch + (e.clientY - lastY) * 0.006));
      lastX = e.clientX;
      lastY = e.clientY;
      draw();
    });
  }

  draw();
}
