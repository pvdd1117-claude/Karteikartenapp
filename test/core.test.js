const test = require('node:test');
const assert = require('node:assert');
const SRS = require('../src/core/srs');
const Merge = require('../src/core/merge');
const Model = require('../src/core/model');
const Stats = require('../src/core/stats');
const CSV = require('../src/core/csv');

const DAY = SRS.DAY;
const T0 = new Date(2026, 0, 10, 10).getTime();

test('SRS: neue Karte durchläuft Lernschritte und wird zur Wiederholung', () => {
  let s = SRS.initial();
  s = SRS.apply(s, { ts: T0, rating: 3 }, {});
  assert.equal(s.state, 'learn');
  assert.equal(s.due, T0 + 10 * SRS.MIN);
  s = SRS.apply(s, { ts: T0 + 10 * SRS.MIN, rating: 3 }, {});
  assert.equal(s.state, 'review');
  assert.equal(s.interval, 1);
  s = SRS.apply(s, { ts: s.due, rating: 3 }, {});
  assert.ok(s.interval >= 2);
});

test('SRS: Fehler senkt Leichtigkeit, Rückgängig-Grabstein und Reset wirken', () => {
  const revs = [
    { id: 'a', ts: T0, rating: 4 },
    { id: 'b', ts: T0 + 4 * DAY, rating: 1 },
  ];
  const s = SRS.replay(revs, {});
  assert.equal(s.lapses, 1);
  assert.equal(s.state, 'learn');
  assert.ok(s.ease < 2.5);
  assert.equal(SRS.replay(revs.concat({ id: 'c', ts: T0 + 5 * DAY, rating: 0 }), {}).state, 'new');
  // Reihenfolge der Eingabe egal
  assert.deepEqual(SRS.replay(revs.slice().reverse(), {}), s);
  // Pauken beeinflusst Planung nicht
  assert.deepEqual(SRS.replay(revs.concat({ id: 'd', ts: T0 + 6 * DAY, rating: 1, cram: true }), {}), s);
});

function base() {
  const s = Merge.emptyState();
  s.decks.d1 = { id: 'd1', name: 'Bio', updatedAt: 1 };
  s.decks.d2 = { id: 'd2', name: 'Zelle', parentId: 'd1', updatedAt: 1 };
  s.cards.c1 = { id: 'c1', deckId: 'd2', front: 'F', back: 'B', createdAt: 1, updatedAt: 1, reverse: true };
  return s;
}

test('Merge: neuester Stand gewinnt, Reviews werden vereinigt, Grabsteine wirken', () => {
  const a = base(), b = base();
  a.cards.c1 = Object.assign({}, a.cards.c1, { front: 'A neu', updatedAt: 5 });
  b.cards.c1 = Object.assign({}, b.cards.c1, { deleted: true, updatedAt: 3 });
  a.reviews.r1 = { id: 'r1', cardId: 'c1', ts: T0, updatedAt: T0, rating: 3 };
  b.reviews.r2 = { id: 'r2', cardId: 'c1', ts: T0 + 1, updatedAt: T0 + 1, rating: 3 };
  const ab = Merge.merge(a, b), ba = Merge.merge(b, a);
  assert.deepEqual(ab, ba, 'Merge ist kommutativ');
  assert.equal(ab.cards.c1.front, 'A neu');
  assert.ok(!ab.cards.c1.deleted);
  assert.deepEqual(Object.keys(ab.reviews).sort(), ['r1', 'r2']);
  b.reviews.r1 = Object.assign({}, a.reviews.r1, { deleted: true, updatedAt: T0 + 99 });
  assert.ok(Merge.merge(a, b).reviews.r1.deleted);
  assert.throws(() => Merge.validate({ cards: { x: { id: 'x' } } }));
});

test('Model: Unterdecks, Rückwärts-Items, Tageslimit für neue Karten', () => {
  const s = base();
  assert.deepEqual([...Model.deckDescendants(s, 'd1')].sort(), ['d1', 'd2']);
  assert.equal(Model.deckPath(s, 'd2'), 'Bio › Zelle');
  assert.equal(Model.buildItems(s, null).length, 2);
  s.settings.newPerDay = 1;
  assert.equal(Model.buildQueue(s, null, T0).fresh.length, 1);
  s.reviews.r = { id: 'r', cardId: 'c1', dir: 'f', ts: T0, rating: 3, firstReview: true };
  const q = Model.buildQueue(s, null, T0 + 1);
  assert.equal(q.fresh.length, 0);
  assert.equal(q.learn.length, 1);
});

test('Stats: Zahlen für Zeitraum, Serie, Prognose', () => {
  const s = base();
  s.reviews.r1 = { id: 'r1', cardId: 'c1', dir: 'f', ts: T0 - DAY, rating: 4, durationMs: 4000, prevState: 'new' };
  s.reviews.r2 = { id: 'r2', cardId: 'c1', dir: 'f', ts: T0 + 3 * DAY, rating: 1, durationMs: 6000, prevState: 'review' };
  const st = Stats.compute(s, { now: T0 + 3 * DAY + 1000, days: 30 });
  assert.equal(st.reviewsInPeriod, 2);
  assert.equal(st.retention, 0);
  assert.equal(st.avgSeconds, 5);
  assert.equal(st.streak, 1);
  assert.equal(st.perDay.length, 30);
  assert.equal(st.ratings.find(r => r.rating === 1).count, 1);
  assert.equal(st.hardest[0].fails, 1);
  assert.equal(st.counts.neu + st.counts.lernen, 2);
  assert.ok(Stats.compute(s, { now: T0, days: Infinity }).perDay.length >= 1);
});

test('CSV: Trenner erkennen, Anführungszeichen, Rundreise', () => {
  const rows = CSV.parse('Vorderseite;Rückseite\n"Hallo; Welt";"Zeile1\nZeile2"\n\nA;B');
  assert.deepEqual(rows, [['Vorderseite', 'Rückseite'], ['Hallo; Welt', 'Zeile1\nZeile2'], ['A', 'B']]);
  assert.deepEqual(CSV.parse('a\tb\nc\td'), [['a', 'b'], ['c', 'd']]);
  assert.deepEqual(CSV.parse(CSV.stringify(rows)), rows);
});

test('KI-Karten: Antwort parsen, Duplikate raus, Text teilen', () => {
  const AI = require('../src/core/aicards');
  const r = AI.parseCards('Hier:\n```json\n[{"front":"A?","back":"a"},{"front":"a?","back":"x"},{"front":"","back":"y"},{"front":"B?","back":" b "}]\n```');
  assert.deepEqual(r, [{ front: 'A?', back: 'a' }, { front: 'B?', back: 'b' }]);
  assert.deepEqual(AI.parseCards('kaputt'), []);
  const parts = AI.chunk('aaa\n\nbbb\n\nccc', 8);
  assert.deepEqual(parts, ['aaa\n\nbbb', 'ccc']);
});

test('MCP: Deck anlegen, Karten hinzufügen, lesen', () => {
  const Mcp = require('../src/core/mcpapi');
  let n = 0;
  const ctx = { now: 1000, uid: () => 'id' + ++n };
  const call = (s, name, args) => Mcp.handle(s, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, ctx);
  let r = call(Merge.emptyState(), 'add_cards', { deck: 'Anatomie › Herz', cards: [{ front: 'A?', back: 'a' }, { front: '', back: 'x' }] });
  assert.match(r.response.result.content[0].text, /^1 Karten/);
  r = call(r.state, 'add_cards', { deck: 'Anatomie › Herz', cards: [{ front: 'B?', back: 'b', tags: ['t'] }] });
  assert.equal(Object.keys(r.state.decks).length, 2); // Deck wiederverwendet
  const list = JSON.parse(call(r.state, 'list_cards', { deck: 'Anatomie' }).response.result.content[0].text);
  assert.deepEqual(list.map(c => c.front), ['A?', 'B?']);
  assert.equal(call(r.state, 'nix', {}).response.result.isError, true);
  assert.equal(Mcp.handle(r.state, { jsonrpc: '2.0', method: 'notifications/initialized' }, ctx).response, null);
});
