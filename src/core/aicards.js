// KI-Karten: Prompt bauen, Text in Stücke teilen, Antwort des Modells in Karten umwandeln.
(function (root) {
  const SYSTEM = 'Du erstellst Lernkarteikarten aus dem gegebenen Material. Antworte NUR mit einem JSON-Array: [{"front":"Frage","back":"Antwort"}]. ' +
    'Eine Karte = ein Fakt. Fragen klar und eigenständig, Antworten kurz. Sprache des Materials beibehalten. Nichts erfinden.';

  // Teilt an Absatzgrenzen in Stücke bis max Zeichen.
  function chunk(text, max) {
    max = max || 6000;
    const out = [];
    let cur = '';
    for (const p of String(text).split(/\n\s*\n/)) {
      if (cur && cur.length + p.length + 2 > max) { out.push(cur); cur = ''; }
      cur += (cur ? '\n\n' : '') + p;
      while (cur.length > max) { out.push(cur.slice(0, max)); cur = cur.slice(max); } // shortcut: harter Schnitt bei Riesen-Absatz
    }
    if (cur.trim()) out.push(cur);
    return out;
  }

  // Holt das erste JSON-Array aus der Antwort (auch mit ```-Zaun oder Text drumherum).
  function parseCards(reply) {
    const s = String(reply);
    const a = s.indexOf('['), b = s.lastIndexOf(']');
    if (a < 0 || b < a) return [];
    let arr;
    try { arr = JSON.parse(s.slice(a, b + 1)); } catch { return []; }
    if (!Array.isArray(arr)) return [];
    const seen = new Set();
    const cards = [];
    for (const c of arr) {
      const front = c && typeof c.front === 'string' ? c.front.trim() : '';
      const back = c && typeof c.back === 'string' ? c.back.trim() : '';
      if (!front || !back || seen.has(front.toLowerCase())) continue;
      seen.add(front.toLowerCase());
      cards.push({ front, back });
    }
    return cards;
  }

  const api = { SYSTEM, chunk, parseCards };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AICards = api;
})(this);
