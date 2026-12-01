/** Interactive Chennai GIS Command Center with 16 toggleable layers, search, and inspector. */

const DEFAULT_LAYERS = [
  { id: "admin", label: "Admin Boundaries", active: true },
  { id: "basins", label: "Basin Boundaries", active: true },
  { id: "rivers", label: "Rivers", active: true },
  { id: "drainage", label: "Drainage", active: true },
  { id: "roads", label: "Roads", active: false },
  { id: "reservoirs", label: "Lakes / Reservoirs", active: true },
  { id: "flood_extent", label: "Flood Extent", active: true },
  { id: "hospitals", label: "Hospitals", active: true },
  { id: "relief", label: "Relief Centres", active: true },
  { id: "resources", label: "Emergency Resources", active: false },
];

export function initGISMap(mapContainer, layerControlsEl, searchInput, inspectorEl, gisData) {
  const activeLayers = new Set(DEFAULT_LAYERS.filter((l) => l.active).map((l) => l.id));
  let searchTerm = "";
  let zoom = 1.0;

  function renderLayerButtons() {
    layerControlsEl.innerHTML = "";
    for (const layer of DEFAULT_LAYERS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `layer-pill ${activeLayers.has(layer.id) ? "active" : ""}`;
      btn.textContent = layer.label;
      btn.setAttribute("aria-pressed", String(activeLayers.has(layer.id)));
      btn.addEventListener("click", () => {
        if (activeLayers.has(layer.id)) activeLayers.delete(layer.id);
        else activeLayers.add(layer.id);
        renderLayerButtons();
        drawSVG();
      });
      layerControlsEl.appendChild(btn);
    }
  }

  // Project lat/lon to SVG 600x400 viewport around Chennai (lat 12.82..13.26, lon 79.85..80.35)
  function toXY(lat, lon) {
    const x = ((lon - 79.95) / 0.40) * 560 + 20;
    const y = ((13.26 - lat) / 0.44) * 360 + 20;
    return [x, y];
  }

  function drawSVG() {
    const svgNS = "http://www.w3.org/2000/svg";
    mapContainer.innerHTML = "";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", `0 0 ${600 / zoom} ${400 / zoom}`);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Interactive Chennai GIS Map");
    svg.style.width = "100%";
    svg.style.height = "100%";

    // Basin polygons (illustrative reference boundaries)
    if (activeLayers.has("basins")) {
      for (const b of gisData.water_basins || []) {
        const poly = document.createElementNS(svgNS, "polygon");
        const pts = (b.polygon || []).map(([la, lo]) => toXY(la, lo).join(",")).join(" ");
        poly.setAttribute("points", pts);
        poly.setAttribute("fill", "rgba(0, 229, 255, 0.07)");
        poly.setAttribute("stroke", "rgba(0, 229, 255, 0.4)");
        poly.setAttribute("stroke-dasharray", "4 3");
        poly.style.cursor = "pointer";
        poly.addEventListener("click", () => {
          inspectorEl.innerHTML = `<strong>${b.name}</strong> (${b.geometry_type})<br/>Catchment: ${b.catchment_sq_km} sq.km | Coverage: ${b.coverage_pct}% | Confidence: ${b.confidence}<br/>Outlet: ${b.primary_outlet}`;
        });
        svg.appendChild(poly);
      }
    }

    // Rivers
    if (activeLayers.has("rivers")) {
      for (const b of gisData.water_basins || []) {
        const line = document.createElementNS(svgNS, "polyline");
        line.setAttribute("points", (b.river_line || []).map(([la, lo]) => toXY(la, lo).join(",")).join(" "));
        line.setAttribute("fill", "none");
        line.setAttribute("stroke", "#00e5ff");
        line.setAttribute("stroke-width", "2.2");
        svg.appendChild(line);
      }
    }

    // Drainage
    if (activeLayers.has("drainage")) {
      for (const d of (gisData.drainage_and_roads && gisData.drainage_and_roads.drainage_corridors) || []) {
        const line = document.createElementNS(svgNS, "polyline");
        line.setAttribute("points", d.coords.map(([la, lo]) => toXY(la, lo).join(",")).join(" "));
        line.setAttribute("fill", "none");
        line.setAttribute("stroke", "#5a9cff");
        line.setAttribute("stroke-width", "1.4");
        line.setAttribute("stroke-dasharray", "2 2");
        svg.appendChild(line);
      }
    }

    // Roads
    if (activeLayers.has("roads")) {
      for (const r of (gisData.drainage_and_roads && gisData.drainage_and_roads.major_roads) || []) {
        const line = document.createElementNS(svgNS, "polyline");
        line.setAttribute("points", r.coords.map(([la, lo]) => toXY(la, lo).join(",")).join(" "));
        line.setAttribute("fill", "none");
        line.setAttribute("stroke", "#ffd24d");
        line.setAttribute("stroke-width", "1.4");
        svg.appendChild(line);
      }
    }

    // Reservoirs
    if (activeLayers.has("reservoirs")) {
      for (const res of gisData.reservoirs || []) {
        const [cx, cy] = toXY(res.lat, res.lon);
        const rect = document.createElementNS(svgNS, "rect");
        rect.setAttribute("x", cx - 5);
        rect.setAttribute("y", cy - 5);
        rect.setAttribute("width", "10");
        rect.setAttribute("height", "10");
        rect.setAttribute("fill", "#38bdf8");
        rect.setAttribute("stroke", "#ffffff");
        rect.style.cursor = "pointer";
        rect.addEventListener("click", () => {
          inspectorEl.innerHTML = `<strong>${res.name}</strong> (${res.basin})<br/>Full Capacity: ${res.full_capacity_mcft} Mcft | Mode: ${res.data_mode}<br/>Source: ${res.source}`;
        });
        svg.appendChild(rect);
      }
    }

    // Critical Infrastructure
    for (const inf of gisData.critical_infrastructure || []) {
      const show =
        (inf.type === "hospital" && activeLayers.has("hospitals")) ||
        (inf.type === "relief_centre" && activeLayers.has("relief")) ||
        (inf.type === "emergency_resource" && activeLayers.has("resources"));
      if (!show) continue;
      const [cx, cy] = toXY(inf.lat, inf.lon);
      const tri = document.createElementNS(svgNS, "circle");
      tri.setAttribute("cx", cx);
      tri.setAttribute("cy", cy);
      tri.setAttribute("r", "4");
      tri.setAttribute("fill", inf.type === "hospital" ? "#ff79c6" : "#4ce098");
      tri.style.cursor = "pointer";
      tri.addEventListener("click", () => {
        inspectorEl.innerHTML = `<strong>${inf.name}</strong> (${inf.type})<br/>Basin: ${inf.basin} | Capacity/Assets: ${inf.capacity || inf.boats + " boats, " + inf.pumps + " pumps"}`;
      });
      svg.appendChild(tri);
    }

    // Localities + Flood Extent circles
    const riskColors = {
      Critical: "#ff6b6b",
      High: "#ffb347",
      Moderate: "#f5b700",
      Low: "#4ce098",
      "Insufficient Data": "#8ea7cc",
    };

    for (const loc of gisData.localities || []) {
      if (searchTerm && !loc.name.toLowerCase().includes(searchTerm)) continue;
      const [cx, cy] = toXY(loc.lat, loc.lon);
      const cat = (loc.risk_assessment && loc.risk_assessment.risk_category) || "Insufficient Data";
      const col = riskColors[cat] || "#8ea7cc";

      if (activeLayers.has("flood_extent") && (cat === "Critical" || cat === "High")) {
        const halo = document.createElementNS(svgNS, "circle");
        halo.setAttribute("cx", cx);
        halo.setAttribute("cy", cy);
        halo.setAttribute("r", cat === "Critical" ? "16" : "11");
        halo.setAttribute("fill", col);
        halo.setAttribute("fill-opacity", "0.22");
        svg.appendChild(halo);
      }

      const dot = document.createElementNS(svgNS, "circle");
      dot.setAttribute("cx", cx);
      dot.setAttribute("cy", cy);
      dot.setAttribute("r", "5.5");
      dot.setAttribute("fill", col);
      dot.setAttribute("stroke", "#060d1f");
      dot.setAttribute("stroke-width", "1.5");
      dot.style.cursor = "pointer";
      dot.setAttribute("tabindex", "0");
      dot.setAttribute("aria-label", `${loc.name}: ${cat}`);

      const inspect = () => {
        const r = loc.risk_assessment || {};
        inspectorEl.innerHTML = `
          <strong>${loc.name}</strong> (${loc.ulb} • ${loc.basin})
          <span class="badge badge-${cat.split(" ")[0]}">${cat}</span><br/>
          Risk Score: <strong>${r.risk_score ?? "N/A"}</strong> | Elevation: ${loc.elevation_m}m |
          Coverage: <strong>${loc.coverage_pct}%</strong> | Confidence: <strong>${loc.confidence}</strong><br/>
          Updated: ${loc.last_updated}
        `;
      };
      dot.addEventListener("click", inspect);
      dot.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") inspect(); });

      const lbl = document.createElementNS(svgNS, "text");
      lbl.setAttribute("x", cx + 7);
      lbl.setAttribute("y", cy + 3);
      lbl.setAttribute("fill", "#e6f1ff");
      lbl.setAttribute("font-size", "9");
      lbl.textContent = loc.name;

      svg.appendChild(dot);
      svg.appendChild(lbl);
    }

    mapContainer.appendChild(svg);
  }

  searchInput.oninput = (e) => {
    searchTerm = (e.target.value || "").trim().toLowerCase();
    drawSVG();
  };

  renderLayerButtons();
  drawSVG();
}
