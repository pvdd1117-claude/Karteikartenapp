// Sync-Merge für mehrere Geräte.
// Decks/Karten: neuester Stand gewinnt (updatedAt), Löschen = Grabstein (deleted: true).
// Reviews: Vereinigung über id; Rückgängig = Grabstein (deleted) mit neuerem updatedAt.
(function (root) {
  function emptyState() {
    return { version: 1, decks: {}, cards: {}, reviews: {}, settings: { newPerDay: 20, learnSteps: [1, 10], updatedAt: 0 } };
  }

  function newer(a, b) {
    if (!a) return b;
    if (!b) return a;
    if ((b.updatedAt || 0) !== (a.updatedAt || 0)) return (b.updatedAt || 0) > (a.updatedAt || 0) ? b : a;
    // Gleichstand: deterministisch, damit alle Geräte gleich entscheiden.
    return JSON.stringify(b) > JSON.stringify(a) ? b : a;
  }

  function mergeMap(a, b) {
    const out = Object.assign({}, a);
    for (const id of Object.keys(b || {})) out[id] = newer(out[id], b[id]);
    return out;
  }

  function merge(local, remote) {
    const l = Object.assign(emptyState(), local);
    const r = Object.assign(emptyState(), remote);
    return {
      version: 1,
      decks: mergeMap(l.decks, r.decks),
      cards: mergeMap(l.cards, r.cards),
      reviews: mergeMap(l.reviews, r.reviews),
      settings: newer(l.settings, r.settings),
    };
  }

  // Prüft Fremddaten (Sync-Datei, Import) grob, bevor sie gemischt werden.
  function validate(s) {
    if (!s || typeof s !== 'object') throw new Error('Keine gültigen Daten');
    for (const k of ['decks', 'cards', 'reviews']) {
      if (s[k] !== undefined && (typeof s[k] !== 'object' || Array.isArray(s[k]))) throw new Error('Feld ' + k + ' ungültig');
    }
    for (const c of Object.values(s.cards || {})) {
      if (!c.id || typeof c.front !== 'string' || typeof c.back !== 'string') throw new Error('Karte ungültig');
    }
    for (const r of Object.values(s.reviews || {})) {
      if (!r.id || !r.cardId || typeof r.ts !== 'number' || ![0, 1, 2, 3, 4].includes(r.rating)) throw new Error('Review ungültig');
    }
    return s;
  }

  const api = { emptyState, merge, validate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Merge = api;
})(this);
