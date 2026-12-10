// JcMUsiC · Inicio de YouTube: recomendaciones por temas que aprenden de lo que miras y escuchas
export const DEFAULT_TOPICS = [
  { id: 'music', name: 'Música', on: true, q: ['estrenos video oficial', 'música latina video oficial', 'rock en español video oficial', 'baladas en español video oficial', 'cumbia video oficial', 'salsa video oficial', 'pop latino video oficial 2026', 'música electrónica video oficial'] },
  { id: 'science', name: 'Ciencia', on: true, q: ['divulgación científica en español', 'documental de ciencia en español', 'física explicada fácil', 'astronomía y universo documental', 'curiosidades de biología', 'experimentos científicos explicados'] },
  { id: 'tech', name: 'Tecnología', on: true, q: ['novedades de tecnología de la semana', 'reseña smartphone 2026', 'tecnología explicada en español', 'gadgets nuevos 2026', 'noticias de hardware PC'] },
  { id: 'ai', name: 'IA', on: true, q: ['inteligencia artificial noticias', 'herramientas de IA nuevas', 'inteligencia artificial explicada en español', 'novedades ChatGPT Claude Gemini', 'tutorial de IA generativa'] },
  { id: 'horror', name: 'Terror', on: true, q: ['historias de terror reales', 'relatos de terror narrados', 'creepypastas en español', 'leyendas de terror de Latinoamérica', 'historias de miedo para no dormir'] },
];
const CACHE_MS = 3 * 60 * 60 * 1000;
const pick = (arr, n) => [...arr].sort(() => Math.random() - 0.5).slice(0, n);

export class YtHome {
  constructor(deps) {
    this.d = deps;   // { search(q), settings(), save(), kvGet, kvSet, artists(), toast }
    this.items = [];
    this.byTopic = {};
    this.filter = 'all';
    this.loading = false;
  }
  get s() { return this.d.settings(); }
  topics() {
    if (!Array.isArray(this.s.ytTopics) || !this.s.ytTopics.length) this.s.ytTopics = structuredClone(DEFAULT_TOPICS);
    return this.s.ytTopics;
  }
  active() { return this.topics().filter(t => t.on); }

  async load(force = false) {
    if (this.loading) return this.loadingP;
    const cache = await this.d.kvGet('ythome', null);
    if (!force && cache && Date.now() - cache.at < CACHE_MS && cache.byTopic) {
      this.byTopic = cache.byTopic;
      this.build();
      return;
    }
    this.loading = true;
    this.loadingP = (async () => {
      const out = {};
      const jobs = [];
      for (const t of this.active()) {
        const qs = pick(t.q || [], 2);
        // Música: suma artistas de tu biblioteca para que el feed se parezca a lo que escuchas
        if (t.id === 'music') for (const a of pick(this.d.artists(), 2)) qs.push(a + ' video oficial');
        out[t.id] = [];
        for (const q of qs) {
          jobs.push(this.d.search(q).then(list => { out[t.id].push(...list.map(x => ({ ...x, topic: t.id }))); }).catch(() => {}));
        }
      }
      await Promise.all(jobs);
      const total = Object.values(out).reduce((a, b) => a + b.length, 0);
      if (total) {
        this.byTopic = out;
        await this.d.kvSet('ythome', { at: Date.now(), byTopic: out });
      } else if (cache?.byTopic) {
        this.byTopic = cache.byTopic;
      }
      this.build();
      this.loading = false;
      if (!total) throw new Error('YouTube no respondió');
    })();
    try { await this.loadingP; } finally { this.loading = false; }
  }

  // Feed "Para ti": intercala los temas según cuánto miras de cada uno y salta lo que ya viste
  build() {
    const seen = new Set(this.s.ytSeen || []);
    const hidden = new Set(this.s.ytHidden || []);
    const w = this.s.ytWeights || {};
    const queues = {};
    for (const t of this.active()) {
      const uniq = new Map();
      for (const x of (this.byTopic[t.id] || [])) {
        if (!x.id || hidden.has(x.id) || uniq.has(x.id)) continue;
        if (x.duration && x.duration < 60) continue;   // sin shorts
        uniq.set(x.id, x);
      }
      queues[t.id] = [...uniq.values()].sort((a, b) => seen.has(a.id) - seen.has(b.id));
    }
    this.queues = queues;
    const ids = Object.keys(queues).filter(k => queues[k].length);
    const used = new Set();
    const feed = [];
    let guard = 0;
    while (ids.some(k => queues[k].length) && feed.length < 60 && guard++ < 500) {
      // Elige tema al azar con peso: 1 + lo que has mirado de ese tema
      const live = ids.filter(k => queues[k].length);
      const tot = live.reduce((a, k) => a + 1 + Math.max(0, w[k] || 0), 0);
      let r = Math.random() * tot, k = live[0];
      for (const id of live) { r -= 1 + Math.max(0, w[id] || 0); if (r <= 0) { k = id; break; } }
      const x = queues[k].shift();
      if (x && !used.has(x.id)) { used.add(x.id); feed.push(x); }
    }
    this.feed = feed;
    this.refreshView();
  }

  refreshView() {
    if (this.filter === 'all') { this.items = this.feed || []; return; }
    const seen = new Set();
    this.items = (this.byTopic[this.filter] || []).filter(x => x.id && !seen.has(x.id) && seen.add(x.id) && !(this.s.ytHidden || []).includes(x.id) && !(x.duration && x.duration < 60));
  }

  setFilter(f) { this.filter = f; this.refreshView(); }

  // Aprende: cada video que miras o escuchas desde el inicio suma al tema
  learn(x, amount = 1) {
    if (!x || !x.id) return;
    const s = this.s;
    s.ytSeen = [x.id, ...(s.ytSeen || []).filter(i => i !== x.id)].slice(0, 300);
    if (x.topic) {
      s.ytWeights = s.ytWeights || {};
      s.ytWeights[x.topic] = Math.max(-1, Math.min(20, (s.ytWeights[x.topic] || 0) + amount));
    }
    this.d.save();
  }
  hide(x) {
    const s = this.s;
    s.ytHidden = [x.id, ...(s.ytHidden || [])].slice(0, 500);
    this.learn(x, -0.5);
    this.feed = (this.feed || []).filter(i => i.id !== x.id);
    this.refreshView();
  }
  topicName(id) { return this.topics().find(t => t.id === id)?.name || ''; }
}
