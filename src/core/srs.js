// Spaced Repetition (SM-2-Variante, Anki-ähnlich).
// Lernstand wird NICHT gespeichert, sondern aus den Reviews neu berechnet.
// Darum gibt es beim Sync nie Konflikte beim Lernfortschritt: Reviews werden nur vereinigt.
(function (root) {
  const MIN = 60 * 1000;
  const DAY = 24 * 60 * MIN;
  const MAX_INTERVAL = 36500;

  // rating: 0 = zurücksetzen, 1 = Nochmal, 2 = Schwer, 3 = Gut, 4 = Leicht
  function initial() {
    return { state: 'new', interval: 0, ease: 2.5, reps: 0, lapses: 0, due: 0, step: 0, relearn: false, last: 0 };
  }

  function graduate(s, ts, days) {
    s.state = 'review';
    s.interval = Math.min(MAX_INTERVAL, Math.max(1, Math.round(days)));
    s.due = ts + s.interval * DAY;
    s.step = 0;
    s.relearn = false;
  }

  function apply(s, r, settings) {
    const steps = (settings && settings.learnSteps && settings.learnSteps.length) ? settings.learnSteps : [1, 10];
    const ts = r.ts;
    if (r.rating === 0) return initial();
    s.reps++;
    s.last = ts;
    if (s.state === 'new' || s.state === 'learn') {
      if (s.state === 'new') { s.state = 'learn'; s.step = 0; }
      if (r.rating === 1) { s.step = 0; s.due = ts + steps[0] * MIN; }
      else if (r.rating === 2) { s.due = ts + steps[Math.min(s.step, steps.length - 1)] * MIN; }
      else if (r.rating === 3) {
        s.step++;
        if (s.step >= steps.length) graduate(s, ts, s.relearn ? s.interval : 1);
        else s.due = ts + steps[s.step] * MIN;
      } else if (r.rating === 4) {
        graduate(s, ts, s.relearn ? s.interval * 1.3 : 4);
      }
      return s;
    }
    // state review
    const late = Math.max(0, (ts - s.due) / DAY);
    const ivl = s.interval;
    if (r.rating === 1) {
      s.lapses++;
      s.ease = Math.max(1.3, s.ease - 0.2);
      s.interval = Math.max(1, Math.round(ivl * 0.5));
      s.state = 'learn';
      s.relearn = true;
      s.step = 0;
      s.due = ts + steps[0] * MIN;
      return s;
    }
    let next;
    if (r.rating === 2) { s.ease = Math.max(1.3, s.ease - 0.15); next = Math.max(ivl + 1, ivl * 1.2); }
    else if (r.rating === 3) { next = Math.max(ivl + 1, (ivl + late / 2) * s.ease); }
    else { s.ease += 0.15; next = Math.max(ivl + 1, (ivl + late) * s.ease * 1.3); }
    graduate(s, ts, next);
    return s;
  }

  // Reviews eines Items (Karte+Richtung), egal in welcher Reihenfolge, ergeben immer denselben Stand.
  function replay(reviews, settings) {
    const sorted = reviews.filter(r => !r.cram).sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1));
    let s = initial();
    for (const r of sorted) s = apply(s, r, settings);
    return s;
  }

  // Vorschau: welches Intervall ergibt welche Bewertung (für die Buttons).
  function preview(s, now, settings) {
    const out = {};
    for (const rating of [1, 2, 3, 4]) {
      const n = apply(Object.assign({}, s), { ts: now, rating }, settings);
      out[rating] = n.due - now;
    }
    return out;
  }

  function formatSpan(ms) {
    if (ms < 60 * MIN) return Math.max(1, Math.round(ms / MIN)) + ' Min';
    if (ms < DAY) return Math.round(ms / (60 * MIN)) + ' Std';
    const d = ms / DAY;
    if (d < 30) return Math.round(d) + ' T';
    if (d < 365) return (d / 30).toFixed(1).replace('.', ',') + ' Mon';
    return (d / 365).toFixed(1).replace('.', ',') + ' J';
  }

  // Reife: neu, lernen, jung (<21 T), reif (>=21 T)
  function maturity(s) {
    if (s.state === 'new') return 'neu';
    if (s.state === 'learn') return 'lernen';
    return s.interval >= 21 ? 'reif' : 'jung';
  }

  const api = { MIN, DAY, initial, apply, replay, preview, formatSpan, maturity };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SRS = api;
})(this);
