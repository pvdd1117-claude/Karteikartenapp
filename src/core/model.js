// Hilfen über dem Datenstand: Deck-Baum, Lern-Items, Lern-Warteschlange.
(function (root) {
  const SRS = (typeof module !== 'undefined' && module.exports) ? require('./srs') : root.SRS;

  function dayKey(ts) {
    const d = new Date(ts);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function startOfDay(ts) { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function endOfDay(ts) { return startOfDay(ts) + SRS.DAY - 1; }

  function liveDecks(state) { return Object.values(state.decks).filter(d => !d.deleted); }

  // Deck plus alle Unterdecks
  function deckDescendants(state, deckId) {
    const out = new Set([deckId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const d of liveDecks(state)) if (d.parentId && out.has(d.parentId) && !out.has(d.id)) { out.add(d.id); grew = true; }
    }
    return out;
  }

  function deckPath(state, deckId) {
    const parts = [];
    let d = state.decks[deckId];
    const seen = new Set();
    while (d && !seen.has(d.id)) { seen.add(d.id); parts.unshift(d.name); d = d.parentId ? state.decks[d.parentId] : null; }
    return parts.join(' › ');
  }

  function liveReviews(state) { return Object.values(state.reviews).filter(r => !r.deleted); }

  function reviewsByItem(state) {
    const map = new Map();
    for (const r of liveReviews(state)) {
      const k = r.cardId + ':' + (r.dir || 'f');
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(r);
    }
    return map;
  }

  // Ein Item = eine Lernrichtung einer Karte (vorwärts, optional rückwärts).
  function buildItems(state, deckIds) {
    const byItem = reviewsByItem(state);
    const items = [];
    for (const c of Object.values(state.cards)) {
      if (c.deleted || !state.decks[c.deckId] || state.decks[c.deckId].deleted) continue;
      if (deckIds && !deckIds.has(c.deckId)) continue;
      for (const dir of c.reverse ? ['f', 'r'] : ['f']) {
        const key = c.id + ':' + dir;
        const revs = byItem.get(key) || [];
        items.push({ key, card: c, dir, reviews: revs, srs: SRS.replay(revs, state.settings), suspended: !!c.suspended });
      }
    }
    return items;
  }

  // Warteschlange: fällige Lern-Items, fällige Wiederholungen, dann neue (Tageslimit).
  function buildQueue(state, deckIds, now) {
    const items = buildItems(state, deckIds).filter(i => !i.suspended);
    const today = startOfDay(now);
    const eod = endOfDay(now);
    const newToday = new Set();
    for (const r of liveReviews(state)) {
      if (r.ts >= today && r.firstReview) newToday.add(r.cardId + ':' + (r.dir || 'f'));
    }
    const limit = Math.max(0, (state.settings.newPerDay || 0) - newToday.size);
    const learn = items.filter(i => i.srs.state === 'learn' && i.srs.due <= eod).sort((a, b) => a.srs.due - b.srs.due);
    const review = items.filter(i => i.srs.state === 'review' && i.srs.due <= eod).sort((a, b) => a.srs.due - b.srs.due);
    const fresh = items.filter(i => i.srs.state === 'new').sort((a, b) => a.card.createdAt - b.card.createdAt || (a.key < b.key ? -1 : 1)).slice(0, limit);
    return { learn, review, fresh };
  }

  const api = { liveReviews, dayKey, startOfDay, endOfDay, liveDecks, deckDescendants, deckPath, buildItems, buildQueue };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Model = api;
})(this);
