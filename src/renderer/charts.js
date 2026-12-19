// Kleine SVG-Diagramme ohne Bibliothek. Hover-Tooltip über <title>, Tabelle als Alternative.
(function (root) {
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function niceMax(v) {
    if (v <= 5) return 5;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
    return v;
  }

  // Säulen (gestapelt bei mehreren Reihen). data: [{label, ...werte}], series: [{key, name, color}]
  function bars(data, series, opts = {}) {
    const W = 640, H = opts.height || 200, L = 34, B = 22, T = 8;
    const totals = data.map(d => series.reduce((s, se) => s + (d[se.key] || 0), 0));
    const max = niceMax(Math.max(0, ...totals));
    const n = data.length || 1;
    const slot = (W - L) / n;
    const bw = Math.max(1, Math.min(28, slot - 2));
    const y = v => T + (H - T - B) * (1 - v / max);
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.title || 'Diagramm')}">`;
    for (const t of [0, max / 2, max]) {
      svg += `<line class="grid" x1="${L}" x2="${W}" y1="${y(t)}" y2="${y(t)}"/><text class="axis" x="${L - 6}" y="${y(t) + 3}" text-anchor="end">${Math.round(t * 10) / 10}</text>`;
    }
    const every = Math.ceil(n / 12);
    data.forEach((d, i) => {
      const x = L + i * slot + (slot - bw) / 2;
      let base = 0;
      const parts = series.filter(se => d[se.key] > 0);
      parts.forEach((se, pi) => {
        const v = d[se.key];
        const y0 = y(base), y1 = y(base + v);
        // 2px Abstand zwischen gestapelten Segmenten, oben abgerundet
        const h = Math.max(1, y0 - y1 - (pi > 0 ? 2 : 0));
        const r = pi === parts.length - 1 ? Math.min(4, bw / 2, h) : 0;
        svg += `<path fill="${se.color}" d="${roundTop(x, y0 - (pi > 0 ? 2 : 0) - h, bw, h, r)}"/>`;
        base += v;
      });
      const tip = esc(d.label + ': ' + series.map(se => se.name + ' ' + fmt(d[se.key] || 0)).join(', '));
      svg += `<rect x="${L + i * slot}" y="${T}" width="${slot}" height="${H - T - B}" fill="transparent"><title>${tip}</title></rect>`;
      if (i % every === 0) svg += `<text class="axis" x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${esc(d.short || d.label)}</text>`;
    });
    svg += '</svg>';
    const legend = series.length > 1 ? `<div class="legend">${series.map(se => `<span><i style="background:${se.color}"></i>${esc(se.name)}</span>`).join('')}</div>` : '';
    return `<div class="chart">${legend}${svg}${table(data, series)}</div>`;
  }

  function roundTop(x, y, w, h, r) {
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }

  function fmt(v) { return Number.isInteger(v) ? v : v.toFixed(1).replace('.', ','); }

  function table(data, series) {
    return `<details><summary>Als Tabelle</summary><table><tr><th></th>${series.map(s => `<th class="num">${esc(s.name)}</th>`).join('')}</tr>` +
      data.map(d => `<tr><td>${esc(d.label)}</td>${series.map(s => `<td class="num">${fmt(d[s.key] || 0)}</td>`).join('')}</tr>`).join('') + '</table></details>';
  }

  // Kalender der letzten 365 Tage. heat: Map dayKey -> Anzahl
  function heatmap(heat, now, dayKey) {
    const DAY = 86400000;
    const end = new Date(now); end.setHours(12, 0, 0, 0);
    const start = new Date(end.getTime() - 364 * DAY);
    const offset = (start.getDay() + 6) % 7; // Montag = 0
    const max = Math.max(1, ...heat.values());
    const cell = 11, gap = 2, L = 24, T = 14;
    const cols = Math.ceil((365 + offset) / 7);
    let svg = `<svg viewBox="0 0 ${L + cols * (cell + gap)} ${T + 7 * (cell + gap)}" role="img" aria-label="Lernkalender">`;
    ['Mo', '', 'Mi', '', 'Fr', '', ''].forEach((t, i) => { if (t) svg += `<text class="axis" x="0" y="${T + i * (cell + gap) + 9}">${t}</text>`; });
    let lastMonth = -1;
    for (let i = 0; i < 365; i++) {
      const d = new Date(start.getTime() + i * DAY);
      const k = dayKey(d.getTime());
      const v = heat.get(k) || 0;
      const pos = i + offset;
      const cx = L + Math.floor(pos / 7) * (cell + gap), cy = T + (pos % 7) * (cell + gap);
      const level = v === 0 ? 0 : Math.min(5, 1 + Math.floor((v / max) * 4.999));
      if (d.getMonth() !== lastMonth && pos % 7 === 0) {
        lastMonth = d.getMonth();
        svg += `<text class="axis" x="${cx}" y="10">${d.toLocaleDateString('de-DE', { month: 'short' })}</text>`;
      }
      svg += `<rect x="${cx}" y="${cy}" width="${cell}" height="${cell}" rx="2" fill="var(--heat-${level})"><title>${d.toLocaleDateString('de-DE')}: ${v} Abfragen</title></rect>`;
    }
    svg += '</svg>';
    const scale = [0, 1, 2, 3, 4, 5].map(l => `<i style="background:var(--heat-${l})"></i>`).join('');
    return `<div class="chart">${svg}<div class="legend"><span>weniger ${scale} mehr</span></div></div>`;
  }

  root.Charts = { bars, heatmap, esc };
})(this);
