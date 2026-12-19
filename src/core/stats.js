// Auswertungen. Reine Funktion: Daten rein, Zahlen raus.
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const SRS = node ? require('./srs') : root.SRS;
  const Model = node ? require('./model') : root.Model;
  const DAY = SRS.DAY;

  function compute(state, opts) {
    const now = opts.now || Date.now();
    const deckIds = opts.deckIds || null;
    const days = opts.days || 30;
    const items = Model.buildItems(state, deckIds);
    const cardIds = new Set(items.map(i => i.card.id));
    const allRevs = Model.liveReviews(state).filter(r => cardIds.has(r.cardId) && r.rating > 0);
    const from = days === Infinity ? 0 : Model.startOfDay(now) - (days - 1) * DAY;
    const revs = allRevs.filter(r => r.ts >= from && r.ts <= now);
    const today = Model.startOfDay(now);
    const eod = Model.endOfDay(now);

    const counts = { neu: 0, lernen: 0, jung: 0, reif: 0, gesperrt: 0, total: items.length };
    for (const i of items) { if (i.suspended) counts.gesperrt++; else counts[SRS.maturity(i.srs)]++; }

    const dueToday = items.filter(i => !i.suspended && i.srs.state !== 'new' && i.srs.due <= eod).length;
    const revsToday = allRevs.filter(r => r.ts >= today);

    // Serie: Tage in Folge mit mindestens einer Wiederholung (heute zählt, wenn schon gelernt)
    const activeDays = new Set(allRevs.map(r => Model.dayKey(r.ts)));
    let streak = 0;
    let d = activeDays.has(Model.dayKey(now)) ? today : today - DAY;
    while (activeDays.has(Model.dayKey(d))) { streak++; d -= DAY; }

    // Behaltensquote: nur Wiederholungen reifer Abfragen (nicht Lernphase), ohne Pauken
    const matureRevs = revs.filter(r => r.prevState === 'review' && !r.cram);
    const retention = matureRevs.length ? matureRevs.filter(r => r.rating > 1).length / matureRevs.length : null;
    const totalMs = revs.reduce((s, r) => s + Math.min(r.durationMs || 0, 5 * 60 * 1000), 0);

    // Pro Tag im Zeitraum (max. 365 Balken)
    const span = Math.min(days === Infinity ? Math.ceil((now - allRevs.reduce((m, r) => Math.min(m, r.ts), now)) / DAY) + 1 : days, 365);
    const perDay = [];
    const byDay = new Map();
    for (const r of revs) {
      const k = Model.dayKey(r.ts);
      if (!byDay.has(k)) byDay.set(k, { ok: 0, fail: 0, ms: 0 });
      const e = byDay.get(k);
      if (r.rating > 1) e.ok++; else e.fail++;
      e.ms += Math.min(r.durationMs || 0, 5 * 60 * 1000);
    }
    for (let i = span - 1; i >= 0; i--) {
      const k = Model.dayKey(today - i * DAY + 12 * 3600 * 1000);
      perDay.push(Object.assign({ date: k }, byDay.get(k) || { ok: 0, fail: 0, ms: 0 }));
    }

    // Prognose: fällige Abfragen der nächsten 30 Tage (Tag 0 = heute inkl. überfällig)
    const forecast = [];
    for (let i = 0; i < 30; i++) forecast.push({ date: Model.dayKey(today + i * DAY + 12 * 3600 * 1000), count: 0 });
    for (const it of items) {
      if (it.suspended || it.srs.state === 'new') continue;
      const idx = Math.max(0, Math.floor((it.srs.due - today) / DAY));
      if (idx < 30) forecast[idx].count++;
    }

    // Kalender-Heatmap: letzte 365 Tage
    const heat = new Map();
    for (const r of allRevs) if (r.ts >= today - 364 * DAY) { const k = Model.dayKey(r.ts); heat.set(k, (heat.get(k) || 0) + 1); }

    // Intervall-Verteilung
    const buckets = [['1 T', 1], ['2–3 T', 3], ['4–7 T', 7], ['1–2 W', 14], ['2–4 W', 30], ['1–3 M', 90], ['3–6 M', 180], ['6–12 M', 365], ['> 1 J', Infinity]];
    const intervals = buckets.map(([label]) => ({ label, count: 0 }));
    for (const it of items) {
      if (it.srs.state !== 'review') continue;
      const idx = buckets.findIndex(([, max]) => it.srs.interval <= max);
      intervals[idx].count++;
    }

    // Antworten nach Bewertung
    const ratings = [1, 2, 3, 4].map(n => ({ rating: n, count: revs.filter(r => r.rating === n).length }));

    // Tageszeit
    const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, count: 0, ok: 0 }));
    for (const r of revs) { const h = hours[new Date(r.ts).getHours()]; h.count++; if (r.rating > 1) h.ok++; }

    // Pro Deck (Unterdecks einzeln, nicht aufsummiert)
    const deckRows = Model.liveDecks(state)
      .filter(dk => !deckIds || deckIds.has(dk.id))
      .map(dk => {
        const its = items.filter(i => i.card.deckId === dk.id);
        const ids = new Set(its.map(i => i.card.id));
        const dr = matureRevs.filter(r => ids.has(r.cardId));
        return {
          id: dk.id, name: Model.deckPath(state, dk.id), items: its.length,
          neu: its.filter(i => i.srs.state === 'new').length,
          due: its.filter(i => !i.suspended && i.srs.state !== 'new' && i.srs.due <= eod).length,
          reif: its.filter(i => SRS.maturity(i.srs) === 'reif').length,
          reviews: revs.filter(r => ids.has(r.cardId)).length,
          retention: dr.length ? dr.filter(r => r.rating > 1).length / dr.length : null,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'de'));

    // Schwierigste Karten: viele Fehler, niedrige Leichtigkeit
    const hardest = items
      .filter(i => i.srs.lapses > 0 || i.reviews.some(r => r.rating === 1))
      .map(i => ({ key: i.key, card: i.card, dir: i.dir, lapses: i.srs.lapses, ease: i.srs.ease, fails: i.reviews.filter(r => r.rating === 1).length, total: i.reviews.filter(r => r.rating > 0).length }))
      .sort((a, b) => b.fails - a.fails || a.ease - b.ease)
      .slice(0, 20);

    return {
      counts, dueToday, reviewsToday: revsToday.length, streak, retention,
      reviewsInPeriod: revs.length, totalMinutes: totalMs / 60000,
      avgSeconds: revs.length ? totalMs / revs.length / 1000 : null,
      activeDaysInPeriod: new Set(revs.map(r => Model.dayKey(r.ts))).size,
      perDay, forecast, heat, intervals, ratings, hours, deckRows, hardest,
    };
  }

  const api = { compute };
  if (node) module.exports = api;
  else root.Stats = api;
})(this);
