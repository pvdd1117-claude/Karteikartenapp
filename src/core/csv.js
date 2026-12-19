// CSV lesen/schreiben (Trenner ; , oder Tab, Anführungszeichen erlaubt).
(function (root) {
  function detect(text) {
    const line = text.split(/\r?\n/).find(l => l.trim()) || '';
    const counts = { ';': 0, ',': 0, '\t': 0 };
    let q = false;
    for (const ch of line) { if (ch === '"') q = !q; else if (!q && ch in counts) counts[ch]++; }
    return Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
  }

  function parse(text, sep) {
    text = text.replace(/^\uFEFF/, '');
    sep = sep || detect(text);
    const rows = [];
    let row = [], field = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
        else if (ch === '"') q = false;
        else field += ch;
      } else if (ch === '"' && field === '') q = true;
      else if (ch === sep) { row.push(field); field = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(field); field = '';
        if (row.some(f => f.trim() !== '')) rows.push(row);
        row = [];
      } else field += ch;
    }
    row.push(field);
    if (row.some(f => f.trim() !== '')) rows.push(row);
    return rows;
  }

  function cell(v) {
    v = String(v == null ? '' : v);
    return /[";\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }
  function stringify(rows) { return '\uFEFF' + rows.map(r => r.map(cell).join(';')).join('\r\n'); }

  const api = { parse, stringify, detect };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CSV = api;
})(this);
