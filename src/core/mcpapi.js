// MCP-Werkzeuge (JSON-RPC) auf dem Datenstand. Rein: bekommt state, gibt neuen state zurück.
(function (root) {
  const Model = (typeof module !== 'undefined' && module.exports) ? require('./model') : root.Model;

  const TOOLS = [
    { name: 'list_decks', description: 'Alle Decks mit Pfad und Kartenzahl.', inputSchema: { type: 'object', properties: {} } },
    { name: 'list_cards', description: 'Karten eines Decks (inkl. Unterdecks) lesen.', inputSchema: { type: 'object', properties: { deck: { type: 'string', description: 'Deck-Pfad, z. B. "Anatomie › Herz"' }, limit: { type: 'number' } }, required: ['deck'] } },
    { name: 'add_cards', description: 'Karten hinzufügen. Fehlendes Deck wird angelegt (Unterdecks mit " › " trennen).', inputSchema: { type: 'object', properties: { deck: { type: 'string' }, cards: { type: 'array', items: { type: 'object', properties: { front: { type: 'string' }, back: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } }, required: ['front', 'back'] } }, reverse: { type: 'boolean', description: 'Auch rückwärts abfragen' } }, required: ['deck', 'cards'] } },
  ];

  const text = (t, isError) => ({ content: [{ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t, null, 1) }], isError: !!isError });

  function ensureDeck(s, path, ctx) {
    let parent = null;
    for (const name of String(path).split('›').map(p => p.trim()).filter(Boolean)) {
      let d = Model.liveDecks(s).find(x => x.name === name && (x.parentId || null) === parent);
      if (!d) { d = { id: ctx.uid(), name, parentId: parent, createdAt: ctx.now, updatedAt: ctx.now }; s.decks[d.id] = d; }
      parent = d.id;
    }
    if (!parent) throw new Error('Deck-Name fehlt');
    return parent;
  }

  function callTool(state, name, args, ctx) {
    const s = Object.assign({}, state, { decks: Object.assign({}, state.decks), cards: Object.assign({}, state.cards) });
    args = args || {};
    if (name === 'list_decks') {
      return { state, result: text(Model.liveDecks(s).map(d => ({ deck: Model.deckPath(s, d.id), cards: Object.values(s.cards).filter(c => !c.deleted && c.deckId === d.id).length }))) };
    }
    if (name === 'list_cards') {
      const d = Model.liveDecks(s).find(x => Model.deckPath(s, x.id) === String(args.deck).replace(/\s*›\s*/g, ' › '));
      if (!d) throw new Error('Deck nicht gefunden');
      const ids = Model.deckDescendants(s, d.id);
      const cards = Object.values(s.cards).filter(c => !c.deleted && ids.has(c.deckId)).slice(0, Math.min(args.limit || 100, 500));
      return { state, result: text(cards.map(c => ({ front: c.front, back: c.back, tags: c.tags || [], deck: Model.deckPath(s, c.deckId) }))) };
    }
    if (name === 'add_cards') {
      if (!Array.isArray(args.cards) || !args.cards.length) throw new Error('cards fehlt');
      const deckId = ensureDeck(s, args.deck, ctx);
      let n = 0;
      for (const c of args.cards.slice(0, 500)) {
        const front = typeof c.front === 'string' ? c.front.trim() : '', back = typeof c.back === 'string' ? c.back.trim() : '';
        if (!front || !back) continue;
        const card = { id: ctx.uid(), deckId, front, back, tags: Array.isArray(c.tags) ? c.tags.map(String) : [], reverse: !!args.reverse, createdAt: ctx.now + n, updatedAt: ctx.now };
        s.cards[card.id] = card;
        n++;
      }
      return { state: s, result: text(n + ' Karten in „' + args.deck + '“ angelegt') };
    }
    throw new Error('Unbekanntes Werkzeug: ' + name);
  }

  // Eine JSON-RPC-Nachricht. response = null bei Notifications.
  function handle(state, msg, ctx) {
    const ok = result => ({ jsonrpc: '2.0', id: msg.id, result });
    const fail = (code, message) => ({ jsonrpc: '2.0', id: msg.id, error: { code, message } });
    if (msg.id === undefined) return { state, response: null };
    switch (msg.method) {
      case 'initialize': return { state, response: ok({ protocolVersion: (msg.params && msg.params.protocolVersion) || '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'karteikarten', version: '1.0.0' } }) };
      case 'ping': return { state, response: ok({}) };
      case 'tools/list': return { state, response: ok({ tools: TOOLS }) };
      case 'tools/call':
        try {
          const r = callTool(state, msg.params && msg.params.name, msg.params && msg.params.arguments, ctx);
          return { state: r.state, response: ok(r.result) };
        } catch (e) { return { state, response: ok(text(e.message, true)) }; }
      default: return { state, response: fail(-32601, 'Methode unbekannt') };
    }
  }

  const api = { handle, TOOLS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.McpApi = api;
})(this);
