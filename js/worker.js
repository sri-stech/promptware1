/** Web Worker for off-main-thread spatial filtering and basin risk aggregation. */

self.addEventListener("message", (event) => {
  const { type, payload } = event.data || {};
  if (type === "AGGREGATE_METRICS") {
    const localities = payload.localities || [];
    const counts = { Critical: 0, High: 0, Moderate: 0, Low: 0, "Insufficient Data": 0 };
    let totalExposed = 0;
    let coverageSum = 0;

    for (const loc of localities) {
      const cat = (loc.risk_assessment && loc.risk_assessment.risk_category) || "Insufficient Data";
      counts[cat] = (counts[cat] || 0) + 1;
      if (cat === "Critical" || cat === "High") {
        totalExposed += loc.pop_exposed_est || 0;
      }
      coverageSum += loc.coverage_pct || 0;
    }

    const avgCoverage = localities.length ? +(coverageSum / localities.length).toFixed(1) : 0;
    self.postMessage({
      type: "METRICS_READY",
      payload: { counts, totalExposed, avgCoverage, localityCount: localities.length },
    });
  }
});
