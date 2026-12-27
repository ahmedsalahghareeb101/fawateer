/* Minimal offline bar chart */
(function () {
  function renderBarChart(el, series, currency) {
    if (!el) return;
    el.textContent = "";
    if (!series || !series.length) {
      el.textContent = "لا توجد بيانات";
      return;
    }
    const max = Math.max(...series.map((d) => Number(d.revenue) || 0), 1);
    const wrap = document.createElement("div");
    wrap.style.cssText = "display:flex;align-items:flex-end;gap:8px;height:220px;overflow-x:auto;direction:ltr";
    series.forEach((d) => {
      const value = Number(d.revenue) || 0;
      const col = document.createElement("div");
      col.style.cssText = "flex:1;min-width:34px;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:4px;height:100%";
      col.title = `${value.toLocaleString("en-US")} ${currency || ""}`;
      const num = document.createElement("small");
      num.textContent = Math.round(value).toLocaleString("en-US");
      const bar = document.createElement("div");
      bar.style.cssText = `width:100%;max-width:46px;border-radius:6px 6px 0 0;background:#0f766e;height:${(value / max) * 160}px`;
      const label = document.createElement("small");
      label.textContent = d.label || "";
      col.append(num, bar, label);
      wrap.appendChild(col);
    });
    el.appendChild(wrap);
  }
  window.Charts = { renderBarChart };
})();
