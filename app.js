/* OPE Urgencias — app de tests (sin dependencias, funciona sin conexión) */
(() => {
'use strict';

const DATA = window.OPO_DATA;
const RESP = window.OPO_RESPUESTAS || { PROVISIONAL: true, POR_DEFECTO: 'a', respuestas: {} };
const EXPL = (window.OPO_EXPLICACIONES && window.OPO_EXPLICACIONES.explicaciones) || {};
const QS = DATA.questions;
const QMAP = Object.fromEntries(QS.map(q => [q.id, q]));
const TOPICS = Object.fromEntries(DATA.topics.map(t => [t.id, t]));
const CASES = Object.fromEntries(DATA.cases.map(c => [c.id, c]));
const CASE_QS = {}; // caso -> sus preguntas, en orden
QS.forEach(q => { if (q.c) (CASE_QS[q.c] = CASE_QS[q.c] || []).push(q); });
Object.values(CASE_QS).forEach(list => list.sort((a, b) => a.n - b.n));
const LETTERS = 'abcd';
const DAY = 86400000;
const INTERVALS = [0, 1, 3, 7, 15, 30]; // días por caja (repetición espaciada)
const STORE_KEY = 'opoUrg.v1';
const OLD_HOST = 'app-opo-4jk.pages.dev';
const NEW_URL = 'https://ope-urgencias.pages.dev/';

const BIBLIO = [
  'Tintinalli. Medicina de Urgencias. 9.ª ed. 2023. McGraw-Hill.',
  'McRae Traumatología. Tratamiento de las fracturas en urgencias. 4.ª ed. 2024. Elsevier.',
  'ERC (European Resuscitation Council). Soporte vital avanzado. Guías ERC 2025.',
  'Ecografía del enfermo crítico. Pablo Blanco. 2.ª ed. 2021. Elsevier.',
  'Manual de protocolos y actuación en urgencias. Coord. Agustín Julián Jiménez. 5.ª ed. (reimpr. 2021).',
  'Soporte vital avanzado en Trauma (ATLS). Manual del curso para estudiantes. 10.ª ed. 2023.',
  'Manual de soporte vital avanzado en trauma. Elsevier-Masson. 2.ª ed. 2008.',
  'Medicina de Urgencias y Emergencias. Guía diagnóstica y protocolos de actuación. Jiménez Murillo. 7.ª ed. 2023.',
  'Intoxicaciones agudas. Bases para el tratamiento en un Servicio de Urgencias. Santiago Nogué Xarau.',
  'Manual de Ventilación Mecánica No Invasiva en Medicina de Urgencias y Emergencias. Lora Martínez. 1.ª ed. 2015.',
  'Manual de Urgencias de Pediatría Hospital 12 de Octubre. Calderón. 2.ª ed. 2019. Ergon.',
  'UpToDate.',
  'Manual de Urgencias. 3.ª ed. 2018. Coord. Carlos Bibiano Guillén. Saned.',
];

/* ------------------------------------------------------------------ */
/* Estado persistente                                                  */
/* ------------------------------------------------------------------ */
const DEFAULT_SETTINGS = {
  theme: 'auto', fs: 'm', goal: 30, shuffle: true, penalty: 0,
  simGen: 20, simEsp: 80, simCases: 2, simMin: 120,
};
let S = load();
function load() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(STORE_KEY)); } catch (e) { s = null; }
  s = s || {};
  s.q = s.q || {};
  s.days = s.days || {};
  s.history = s.history || [];
  s.settings = Object.assign({}, DEFAULT_SETTINGS, s.settings || {});
  s.cfg = Object.assign({ bank: 'all', n: 20, mode: 'study', filter: 'all', order: 'random', topics: null, caseMode: 'study' }, s.cfg || {});
  // Los temas guardados con una versión anterior de los datos pueden no existir ya
  if (s.cfg.topics) s.cfg.topics = s.cfg.topics.filter(t => TOPICS[t]);
  if (s.cfg.topics && !s.cfg.topics.length) s.cfg.topics = null;
  // Al cargar las respuestas de los sindicatos, los resultados guardados de las generales cuya
  // correcta ya no es la «a» se midieron mal: se ponen a cero (se conservan notas, marcas y correcciones).
  if (s.migr !== 'gen-sindicatos-1') {
    let reset = 0;
    const r = (RESP.respuestas || {});
    for (const id in s.q) {
      const st = s.q[id];
      if (id[0] !== 'G' || !st.s || st.ans === 0 || st.ans || !r[id] || r[id] === 'a') continue;
      st.s = 0; st.c = 0; st.w = 0; st.box = 0; delete st.last; delete st.due; delete st.ts;
      reset++;
    }
    s.migr = 'gen-sindicatos-1';
    if (reset) s.migrNotice = reset;
  }
  // Lo mismo al cargar las específicas según la bibliografía (antes todas eran «a»).
  if (s.migrE !== 'esp-biblio-1') {
    let reset = 0;
    const r = (RESP.respuestas || {});
    for (const id in s.q) {
      const st = s.q[id];
      if (id[0] !== 'E' || !st.s || st.ans === 0 || st.ans || !r[id] || r[id] === 'a') continue;
      st.s = 0; st.c = 0; st.w = 0; st.box = 0; delete st.last; delete st.due; delete st.ts;
      reset++;
    }
    s.migrE = 'esp-biblio-1';
    if (reset) s.migrNoticeE = reset;
  }
  // Respuestas específicas que han cambiado de letra después de cargarlas: se ponen a cero
  // sus resultados (salvo que el usuario la hubiera corregido a mano).
  const CAMBIOS_E = { 'esp-2026-12-13': ['E252', 'E474'], 'esp-2026-12-20': ['E76', 'E145', 'E272', 'E417', 'E459', 'E454', 'E465'] };
  s.migrCambios = s.migrCambios || [];
  for (const k in CAMBIOS_E) {
    if (s.migrCambios.includes(k)) continue;
    for (const id of CAMBIOS_E[k]) {
      const st = s.q[id];
      if (!st || !st.s || st.ans === 0 || st.ans) continue;
      st.s = 0; st.c = 0; st.w = 0; st.box = 0; delete st.last; delete st.due; delete st.ts;
    }
    s.migrCambios.push(k);
  }
  return s;
}
let saveTimer = null;
function save(now) {
  clearTimeout(saveTimer);
  const doit = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch (e) { toast('No se pudo guardar el progreso'); } };
  if (now) doit(); else saveTimer = setTimeout(doit, 300);
}
function qs(id) { return S.q[id] || (S.q[id] = { s: 0, c: 0, w: 0, box: 0 }); }
function peekQ(id) { return S.q[id] || {}; }

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */
const $app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const todayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const pct = (a, b) => b ? Math.round(100 * a / b) : 0;
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const fmtTime = secs => { secs = Math.max(0, Math.round(secs)); const h = Math.floor(secs / 3600), m = Math.floor(secs % 3600 / 60), s = secs % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0'); };
const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;
const NORM_TEXT = Object.fromEntries(QS.map(q => [q.id, norm(q.q + ' ' + q.o.join(' '))]));

// Copia de seguridad del progreso como archivo .json
function progressFile() {
  const blob = new Blob([JSON.stringify({ app: 'opo-urgencias', exported: new Date().toISOString(), state: S })], { type: 'application/json' });
  return { blob, name: `progreso-ope-urgencias-${todayKey()}.json` };
}
function downloadBlob(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => { t.hidden = true; }, 2200);
}

function applyTheme() {
  const st = S.settings;
  const dark = st.theme === 'dark' || (st.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.dataset.fs = st.fs;
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);

/* ------------------------------------------------------------------ */
/* Respuestas                                                          */
/* ------------------------------------------------------------------ */
function officialIdx(id) {
  const r = (RESP.respuestas && RESP.respuestas[id]) || RESP.POR_DEFECTO || 'a';
  const i = LETTERS.indexOf(String(r).toLowerCase().trim());
  return i < 0 ? 0 : i;
}
function correctIdx(id) {
  const u = peekQ(id).ans;
  return (u === 0 || u) ? u : officialIdx(id);
}
function answerStatus(id) {
  const u = peekQ(id).ans;
  if (u === 0 || u) return 'user';
  if (RESP.votos && RESP.votos[id] && RESP.respuestas && RESP.respuestas[id]) return 'sindicatos';
  if (id[0] === 'E' && RESP.ESPECIFICAS === 'bibliografia' && RESP.respuestas && RESP.respuestas[id]) return 'biblio';
  if (!RESP.PROVISIONAL && RESP.respuestas && RESP.respuestas[id]) return 'official';
  return 'provisional';
}
function countProvisional() { return QS.filter(q => answerStatus(q.id) === 'provisional').length; }

/* Votos de los sindicatos (solo generales) */
const VOTOS = RESP.votos || {};
const SIND = RESP.SINDICATOS || [];
// Específicas respondidas con la bibliografía que quedan dudosas (de memoria, por descarte o impugnables)
const DUDOSAS = new Set(RESP.dudosas || []);
const isDudosa = id => DUDOSAS.has(id);
const isDisputed = id => { const v = VOTOS[id]; return (!!v && !/^([abcd])\1{4}$/.test(v)) || isDudosa(id); };
const DISPUTED_N = QS.filter(q => q.b === 'G' && isDisputed(q.id)).length;
const DUDOSAS_N = QS.filter(q => isDudosa(q.id)).length;
const BIBLIO_N = QS.filter(q => q.b === 'E' && RESP.ESPECIFICAS === 'bibliografia' && RESP.respuestas && RESP.respuestas[q.id]).length;
// Pinta qué dice cada sindicato, con las letras tal como se ven en pantalla (las opciones pueden ir barajadas)
function votesLine(id, order) {
  const v = VOTOS[id]; if (!v) return '';
  const disp = ch => {
    if (ch === 'n') return 'pide anular';
    if (!/[abcd]/.test(ch)) return 'sin respuesta';
    const orig = LETTERS.indexOf(ch);
    return (order ? LETTERS[order.indexOf(orig)] : ch) + ')';
  };
  if (!isDisputed(id)) return `<div class="votes ok">✓ Los ${SIND.length} sindicatos coinciden</div>`;
  return `<div class="votes">⚖️ <b>Los sindicatos no coinciden:</b> ${[...v].map((ch, i) => `${esc(SIND[i] || '')} ${disp(ch)}`).join(' · ')}</div>`;
}

/* No barajar opciones que se refieren a otras opciones */
const REF_RE = /(anteriores|todas las|todas son|ninguna de|ninguna es|son correctas|son incorrectas|son falsas|son ciertas|son verdaderas|ambas|\b[abcd]\)\s*(y|,|e|o)\s*[abcd]\)|\b[abcd] y [abcd]\b|las opciones|respuestas? [abcd]\b)/;
const topicOf = q => (S.q[q.id] && S.q[q.id].topic) || q.t;
const topicLabel = q => q.c ? `Caso clínico ${q.c}` : (TOPICS[topicOf(q)] ? TOPICS[topicOf(q)].name : '');
// Tampoco las que llevan una nota que cita letras concretas
const canShuffle = q => !(RESP.notas && RESP.notas[q.id]) && !q.o.some(o => REF_RE.test(norm(o)));

/* Resaltar palabras trampa del enunciado */
const TRAP_RE = /\b(INCORRECTAS?|INCORRECTOS?|FALSAS?|FALSOS?|NO|EXCEPTO|MENOS|NUNCA|CIERTAS?|CIERTOS?|CORRECTAS?|CORRECTOS?|VERDADERAS?|VERDADEROS?|MAYOR|MENOR|PRIMERA|PRIMER|ÚNICA|SIEMPRE|TODAS?)\b/g;
const traps = s => esc(s).replace(TRAP_RE, '<mark class="trap">$1</mark>');

/* ------------------------------------------------------------------ */
/* Estadísticas                                                        */
/* ------------------------------------------------------------------ */
function record(id, ok) {
  const st = qs(id);
  st.s++; ok ? st.c++ : st.w++;
  st.last = ok ? 1 : 0;
  st.box = ok ? Math.min((st.box || 0) + 1, INTERVALS.length - 1) : 0;
  st.due = Date.now() + INTERVALS[st.box] * DAY;
  st.ts = Date.now();
  const k = todayKey();
  S.days[k] = (S.days[k] || 0) + 1;
  // Foto diaria de preguntas «dominadas» (acertadas varias veces seguidas) para el gráfico de evolución
  S.mastery = S.mastery || {};
  let m = 0; for (const qid in S.q) if ((S.q[qid].box || 0) >= 3) m++;
  S.mastery[k] = m;
}
function globalStats() {
  let seen = 0, c = 0, w = 0, due = 0, failed = 0, star = 0, notes = 0, doubt = 0, worst = 0;
  const now = Date.now();
  for (const q of QS) {
    const st = S.q[q.id];
    if (!st) continue;
    if (st.s) { seen++; c += st.c; w += st.w; if ((st.due || 0) <= now) due++; if (st.last === 0) failed++; }
    if (st.star) star++;
    if (st.doubt) doubt++;
    if ((st.w || 0) >= 2) worst++;
    if (st.note) notes++;
  }
  return { seen, c, w, due, failed, star, notes, doubt, worst, total: QS.length, unseen: QS.length - seen };
}
function streak() {
  let n = 0; const d = new Date();
  if (!S.days[todayKey(d)]) d.setDate(d.getDate() - 1);
  while (S.days[todayKey(d)]) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
function topicStats(tid) {
  let total = 0, seen = 0, c = 0, w = 0;
  for (const q of QS) if (topicOf(q) === tid) {
    total++; const st = S.q[q.id];
    if (st && st.s) { seen++; c += st.c; w += st.w; }
  }
  return { total, seen, c, w, acc: pct(c, c + w) };
}

/* ------------------------------------------------------------------ */
/* Sesiones de test                                                    */
/* ------------------------------------------------------------------ */
function poolFor(cfg) {
  const now = Date.now();
  const topics = cfg.topics ? new Set(cfg.topics) : null;
  return QS.filter(q => {
    if (cfg.bank === 'G' && q.b !== 'G') return false;
    if (cfg.bank === 'E' && q.b !== 'E') return false;
    if (topics && !topics.has(topicOf(q))) return false;
    const st = S.q[q.id] || {};
    switch (cfg.filter) {
      case 'new': return !st.s;
      case 'failed': return st.last === 0;
      case 'star': return !!st.star;
      case 'doubt': return !!st.doubt;
      case 'worst': return (st.w || 0) >= 2;
      case 'disc': return isDisputed(q.id);
      case 'due': return st.s && (st.due || 0) <= now;
      case 'notes': return !!st.note;
      default: return true;
    }
  });
}
function makeItem(q) {
  const order = (S.settings.shuffle && canShuffle(q)) ? shuffle([0, 1, 2, 3]) : [0, 1, 2, 3];
  return { id: q.id, order };
}
/* Los casos clínicos se hacen siempre completos y en orden.
   Convierte una lista de preguntas en «unidades» (pregunta suelta o caso entero),
   elige hasta n preguntas y deja los casos al final, como en el examen. */
function withCaseBlocks(list, { n = Infinity, randomize = true } = {}) {
  const singles = [], caseIds = [];
  for (const q of list) {
    if (q.c) { if (!caseIds.includes(q.c)) caseIds.push(q.c); }
    else singles.push(q);
  }
  let units = singles.map(q => ({ qs: [q] })).concat(caseIds.map(id => ({ c: id, qs: CASE_QS[id] })));
  if (randomize) units = shuffle(units);
  const picked = []; let count = 0;
  for (const u of units) {
    if (count >= n) break;
    if (u.c && count > 0 && count + u.qs.length > n) continue; // no partir casos ni pasarse
    picked.push(u); count += u.qs.length;
  }
  const s = picked.filter(u => !u.c), c = picked.filter(u => u.c);
  if (!randomize) c.sort((a, b) => a.c - b.c);
  return s.flatMap(u => u.qs).concat(c.flatMap(u => u.qs));
}
function startSession({ title, kind = 'test', mode = 'study', questions, limitMin = 0, startAt = 0 }) {
  if (!questions.length) { toast('No hay preguntas con esos filtros'); return; }
  S.session = {
    title, kind, mode,
    items: questions.map(makeItem),
    answers: {}, recorded: {},
    cur: startAt, elapsed: 0, limit: limitMin ? limitMin * 60 : 0,
    started: Date.now(), finished: false,
  };
  save(true);
  go('quiz');
}
function startFromConfig(cfg) {
  let pool = poolFor(cfg);
  const pdf = cfg.order === 'pdf';
  if (pdf) pool.sort((a, b) => (a.b === b.b ? a.n - b.n : a.b === 'G' ? -1 : 1));
  const qsList = withCaseBlocks(pool, { n: cfg.n === 'all' ? Infinity : cfg.n, randomize: !pdf });
  startSession({ title: cfg.title || 'Test', mode: cfg.mode, questions: qsList });
}
function startQuick() {
  startSession({ title: 'Test rápido', questions: shuffle(QS.filter(q => !q.c)).slice(0, 10) });
}
function startDue() {
  const now = Date.now();
  const due = QS.filter(q => { const st = S.q[q.id]; return st && st.s && (st.due || 0) <= now; })
    .sort((a, b) => (S.q[a.id].box - S.q[b.id].box) || (S.q[b.id].w - S.q[a.id].w));
  startSession({ title: 'Repaso inteligente', kind: 'review', questions: withCaseBlocks(due, { n: 30, randomize: false }) });
}
function startSimulacro() {
  const st = S.settings;
  const g = shuffle(QS.filter(q => q.b === 'G')).slice(0, st.simGen);
  const e = shuffle(QS.filter(q => q.b === 'E' && !q.c)).slice(0, st.simEsp);
  const cs = shuffle(Object.keys(CASE_QS).map(Number)).slice(0, st.simCases).sort((a, b) => a - b).flatMap(id => CASE_QS[id]);
  startSession({ title: 'Simulacro', kind: 'sim', mode: 'exam', questions: g.concat(e, cs), limitMin: st.simMin });
}
function startCase(id) {
  const c = CASES[id];
  startSession({ title: `Caso clínico ${id}`, kind: 'case', mode: S.cfg.caseMode, questions: CASE_QS[id] });
  return c;
}

function isCorrect(item, chosen) { return chosen === correctIdx(item.id); }

function pick(origIdx) {
  const ss = S.session; if (!ss || ss.finished || ss.mode === 'read') return;
  const i = ss.cur, item = ss.items[i];
  if (ss.mode === 'study') {
    if (ss.answers[i] !== undefined) return;
    ss.answers[i] = origIdx;
    const ok = isCorrect(item, origIdx);
    record(item.id, ok);
    ss.recorded[i] = ok;
    if (navigator.vibrate) navigator.vibrate(ok ? 15 : [30, 40, 30]);
  } else {
    ss.answers[i] = ss.answers[i] === origIdx ? undefined : origIdx;
  }
  save();
  render();
}
function finishSession(auto) {
  const ss = S.session; if (!ss || ss.finished) return;
  if (ss.mode === 'exam') {
    ss.items.forEach((item, i) => {
      const a = ss.answers[i];
      if (a !== undefined) { const ok = isCorrect(item, a); record(item.id, ok); ss.recorded[i] = ok; }
    });
  }
  ss.finished = true;
  ss.cur = 0;
  const r = sessionResult(ss);
  if (ss.kind !== 'single') {
    S.history.unshift({ ts: Date.now(), title: ss.title, mode: ss.mode, n: r.n, ok: r.ok, bad: r.bad, blank: r.blank, secs: Math.round(ss.elapsed), nota: r.nota });
    S.history = S.history.slice(0, 60);
  }
  save(true);
  if (auto) toast('Se acabó el tiempo');
  go('results');
}
function sessionResult(ss) {
  let ok = 0, bad = 0, blank = 0;
  ss.items.forEach((item, i) => {
    const a = ss.answers[i];
    if (a === undefined) blank++; else if (isCorrect(item, a)) ok++; else bad++;
  });
  const n = ss.items.length;
  const raw = ok - bad * (S.settings.penalty || 0);
  const nota = Math.max(0, raw) / n * 10;
  return { ok, bad, blank, n, raw, nota };
}

/* Cambiar la respuesta correcta de una pregunta (corrección del usuario) */
function setCorrect(id, idx) {
  const before = correctIdx(id);
  qs(id).ans = idx;
  qs(id).ansTs = Date.now();
  // Ajustar el resultado de la sesión actual si ya se había contado
  const ss = S.session;
  if (ss) ss.items.forEach((item, i) => {
    if (item.id !== id || ss.recorded[i] === undefined) return;
    const a = ss.answers[i];
    const was = a === before, now = a === idx;
    if (was !== now) {
      const st = qs(id);
      if (now) { st.c++; st.w = Math.max(0, st.w - 1); st.last = 1; }
      else { st.w++; st.c = Math.max(0, st.c - 1); st.last = 0; }
      ss.recorded[i] = now;
    }
  });
  save();
}

/* ------------------------------------------------------------------ */
/* Router                                                              */
/* ------------------------------------------------------------------ */
let view = 'home', params = {};
let tick = null;
function go(v, p = {}) {
  view = v; params = p;
  render();
  window.scrollTo(0, 0);
}
function render() {
  applyTheme();
  clearInterval(tick); tick = null;
  const fn = VIEWS[view] || VIEWS.home;
  $app.innerHTML = fn();
  if (view === 'quiz') startTick();
  if (view === 'stats') bindCharts();
  onScroll();
}
function bar(title, left = '', right = '') {
  return `<header class="bar"><div class="side">${left}</div><h1>${esc(title)}</h1><div class="side right">${right}</div></header>`;
}
const back = (to = 'home', label = 'Inicio') => `<button class="link" data-act="go" data-arg="${to}">‹ ${label}</button>`;
function onScroll() { const b = document.querySelector('.bar'); if (b) b.classList.toggle('scrolled', window.scrollY > 4); }
window.addEventListener('scroll', onScroll, { passive: true });

/* ------------------------------------------------------------------ */
/* Vistas                                                              */
/* ------------------------------------------------------------------ */
const VIEWS = {};

VIEWS.home = () => {
  const g = globalStats();
  const today = S.days[todayKey()] || 0;
  const goal = S.settings.goal || 30;
  const prov = countProvisional();
  const ss = S.session && !S.session.finished && S.session.kind !== 'single' ? S.session : null;
  const ring = pct(g.seen, g.total);
  const C = 2 * Math.PI * 42;
  return `
  <div style="height:calc(14px + env(safe-area-inset-top))"></div>
  <div class="big-title">OPE Urgencias</div>
  <p class="subtitle">FEM Urgencias Hospitalarias · ${g.total} preguntas</p>
  ${location.hostname === OLD_HOST ? `<div class="banner" style="background:var(--accent-soft);color:var(--accent)"><span>📦</span><span><b>La app tiene nueva dirección: ${NEW_URL.replace('https://', '')}</b><br>
     1) Ajustes → Exportar mi progreso. 2) Abre la nueva dirección en Safari, añádela a la pantalla de inicio e importa el archivo. 3) Borra este icono.<br>
     <a href="${NEW_URL}" style="color:inherit;font-weight:700">Abrir la nueva dirección ›</a></span></div>` : ''}
  ${prov || BIBLIO_N || Object.keys(VOTOS).length ? `<div class="banner"><span>⚠️</span><span>${Object.keys(VOTOS).length ? `<b>Generales:</b> respuestas según la comparativa de sindicatos (${DISPUTED_N} discutidas). ` : ''}${BIBLIO_N ? `<b>Específicas:</b> respuestas según la bibliografía oficial (${DUDOSAS_N} dudosas). ` : ''}${prov ? `<b>${prov}</b> con respuesta provisional (la a). ` : ''}Aún no hay plantilla oficial. Puedes corregir cualquiera en «Corregir respuestas».</span></div>` : ''}
  ${ss ? `<button class="card row" style="margin-bottom:12px" data-act="go" data-arg="quiz">
      <span class="ico" style="background:var(--accent)">▶︎</span>
      <span class="txt"><b>Continuar: ${esc(ss.title)}</b><small>Pregunta ${ss.cur + 1} de ${ss.items.length} · ${ss.mode === 'exam' ? 'modo examen' : 'modo estudio'}</small></span>
      <span class="chev">›</span></button>` : ''}
  <div class="card pad">
    <div class="hero">
      <div class="ring">
        <svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="42" fill="none" stroke="var(--card-2)" stroke-width="10"/>
        <circle cx="50" cy="50" r="42" fill="none" stroke="var(--accent)" stroke-width="10" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - ring / 100)}"/></svg>
        <div class="num"><div>${ring}%<small>vistas</small></div></div>
      </div>
      <div class="kpis">
        <div class="kpi"><b>${g.c + g.w ? pct(g.c, g.c + g.w) + '%' : '—'}</b><span>acierto</span></div>
        <div class="kpi"><b>${g.seen}</b><span>de ${g.total} vistas</span></div>
        <div class="kpi"><b>${streak()}</b><span>días de racha</span></div>
        <div class="kpi"><b>${g.c + g.w}</b><span>respuestas</span></div>
      </div>
    </div>
    <div class="goal"><div class="lbl"><span>Objetivo de hoy</span><span>${today} / ${goal}</span></div>
      <div class="meter ${today >= goal ? 'ok' : ''}"><i style="width:${Math.min(100, pct(today, goal))}%"></i></div></div>
  </div>
  <div class="quick">
    <button class="tile primary" data-act="quick"><span class="ico">⚡️</span><b>Test rápido</b><small>10 preguntas al azar</small></button>
    <button class="tile" data-act="go" data-arg="sim"><span class="ico">⏱️</span><b>Simulacro</b><small>${simTotal()} preguntas · ${S.settings.simMin} min</small></button>
    <button class="tile" data-act="due" ${g.due ? '' : 'disabled'}><span class="ico">🧠</span><b>Repaso inteligente</b><small>${g.due ? plural(g.due, 'pendiente', 'pendientes') : 'Nada pendiente hoy'}</small></button>
    <button class="tile" data-act="preset" data-arg="failed"><span class="ico">❌</span><b>Falladas</b><small>${plural(g.failed, 'pregunta', 'preguntas')}</small></button>
  </div>
  <div class="section-title">Practicar</div>
  <div class="card list">
    <button class="row" data-act="go" data-arg="config"><span class="ico" style="background:#0a84ff">☰</span><span class="txt">Test personalizado<small>Por temas, número de preguntas y modo</small></span><span class="chev">›</span></button>
    <button class="row" data-act="go" data-arg="cases"><span class="ico" style="background:#ff375f">🩺</span><span class="txt">Casos clínicos<small>10 casos completos, en orden (específicas 451–500)</small></span><span class="val">${casesDone()}/10</span><span class="chev">›</span></button>
    <button class="row" data-act="preset" data-arg="new"><span class="ico" style="background:#5e5ce6">✦</span><span class="txt">Nunca vistas</span><span class="val">${g.unseen}</span><span class="chev">›</span></button>
    <button class="row" data-act="readMode"><span class="ico" style="background:#64d2ff">👁</span><span class="txt">Repaso rápido<small>Ver las preguntas con la respuesta, sin contestar</small></span><span class="chev">›</span></button>
    <button class="row" data-act="preset" data-arg="worst"><span class="ico" style="background:#ff453a">⚠︎</span><span class="txt">Mis peores preguntas<small>Falladas 2 veces o más</small></span><span class="val">${g.worst}</span><span class="chev">›</span></button>
    <button class="row" data-act="preset" data-arg="star"><span class="ico" style="background:#ff9f0a">★</span><span class="txt">Marcadas</span><span class="val">${g.star}</span><span class="chev">›</span></button>
    ${DISPUTED_N + DUDOSAS_N ? `<button class="row" data-act="preset" data-arg="disc"><span class="ico" style="background:#ff9f0a">≠</span><span class="txt">Respuestas discutidas o dudosas<small>Generales sin acuerdo de los sindicatos (${DISPUTED_N}) y específicas dudosas (${DUDOSAS_N})</small></span><span class="val">${DISPUTED_N + DUDOSAS_N}</span><span class="chev">›</span></button>` : ''}
    <button class="row" data-act="go" data-arg="doubts"><span class="ico" style="background:#bf5af2">⚑</span><span class="txt">Dudosas / impugnables<small>Lista para revisar o compartir</small></span><span class="val">${g.doubt}</span><span class="chev">›</span></button>
    <button class="row" data-act="go" data-arg="search"><span class="ico" style="background:#30b0c7">⌕</span><span class="txt">Buscar pregunta</span><span class="chev">›</span></button>
  </div>
  <div class="section-title">Seguimiento</div>
  <div class="card list">
    <button class="row" data-act="go" data-arg="stats"><span class="ico" style="background:#34c759">▤</span><span class="txt">Estadísticas<small>Por tema, actividad e historial</small></span><span class="chev">›</span></button>
    <button class="row" data-act="go" data-arg="answers"><span class="ico" style="background:#30d158">✓</span><span class="txt">Corregir respuestas<small>Cambia la correcta de una pregunta por su número</small></span><span class="val">${QS.filter(q => answerStatus(q.id) === 'user').length || ''}</span><span class="chev">›</span></button>
    <button class="row" data-act="go" data-arg="biblio"><span class="ico" style="background:#8e8e93">📚</span><span class="txt">Bibliografía</span><span class="chev">›</span></button>
    <button class="row" data-act="go" data-arg="settings"><span class="ico" style="background:#636366">⚙︎</span><span class="txt">Ajustes y copia de seguridad</span><span class="chev">›</span></button>
  </div>
  <p class="center small muted mt">Tu progreso se guarda solo en este iPhone.</p>`;
};

/* ---------- corregir respuestas ---------- */
let ansBank = 'E', ansNum = '';
function ansCard() {
  const id = ansNum ? ansBank + ansNum : null;
  const q = id ? QMAP[id] : null;
  let card = '';
  if (ansNum && !q) card = `<div class="card empty">No existe la ${ansBank === 'G' ? 'general' : 'específica'} nº ${esc(ansNum)} (${ansBank === 'G' ? '1–200' : '1–500'}).</div>`;
  else if (q) {
    const corr = correctIdx(q.id), status = answerStatus(q.id), st = peekQ(q.id);
    const ctx = caseContext(q);
    card = `<div class="card pad">
      <div class="qmeta"><span class="chip red">${q.b === 'G' ? 'General' : 'Específica'} nº ${q.n}</span><span class="chip">${esc(topicLabel(q))}</span></div>
      ${ctx && ctx.text ? `<details class="case"><summary>Ver caso clínico ${ctx.c.id}</summary><div class="body">${esc(ctx.text)}</div></details>` : ''}
      <div class="qtext" style="font-size:var(--fs)">${traps(q.q)}</div>
      <p class="small muted" style="margin:-6px 0 10px">Toca la respuesta correcta (letras como en el PDF):</p>
      <div class="opts">${q.o.map((o, i) => `<button class="opt ${i === corr ? 'right' : ''}" data-act="setAns" data-arg="${i}"><span class="l">${LETTERS[i]}</span><span class="t">${esc(o)}</span></button>`).join('')}</div>
      <p class="small mt" style="color:${status === 'user' ? 'var(--ok)' : 'var(--warn)'}">${status === 'user'
        ? `✓ Corregida por ti el ${new Date(st.ansTs || Date.now()).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' })}: ${LETTERS[corr]})`
        : status === 'official' ? `Respuesta oficial: ${LETTERS[corr]})`
        : status === 'sindicatos' ? `Respuesta según los sindicatos: ${LETTERS[corr]})`
        : status === 'biblio' ? `Respuesta según la bibliografía: ${LETTERS[corr]})${isDudosa(q.id) ? ' · ⚠️ dudosa' : ''}` : `Respuesta provisional: ${LETTERS[corr]}) (a falta de la plantilla)`}</p>
      ${EXPL[q.id] ? `<div class="expl small">📚 ${esc(EXPL[q.id])}</div>` : ''}
      ${VOTOS[q.id] ? votesLine(q.id, null) : ''}
      ${RESP.notas && RESP.notas[q.id] ? `<div class="expl small">⚠️ ${esc(RESP.notas[q.id])}</div>` : ''}
      ${status === 'user' ? `<button class="btn secondary" data-act="unsetAns">Quitar mi corrección (volver a la original: ${LETTERS[officialIdx(q.id)]})</button>` : ''}
    </div>`;
  }
  return card;
}
VIEWS.answers = () => {
  const fixed = QS.filter(x => answerStatus(x.id) === 'user').sort((a, b) => (peekQ(b.id).ansTs || 0) - (peekQ(a.id).ansTs || 0));
  return `${bar('Corregir respuestas', back())}
  <p class="muted small" style="margin:4px 4px 14px">Si te dicen que la correcta de una pregunta es otra, cámbiala aquí. Se guarda en este iPhone con tu progreso y se aplica en todos los tests. Puedes cambiarla las veces que quieras.</p>
  <div class="card"><div class="field"><label>Pregunta</label>
    <div style="display:flex;gap:10px;align-items:center">
      <div class="seg" style="flex:1"><button class="${ansBank === 'G' ? 'on' : ''}" data-act="ansBank" data-arg="G">General</button><button class="${ansBank === 'E' ? 'on' : ''}" data-act="ansBank" data-arg="E">Específica</button></div>
      <input type="number" id="ansNum" inputmode="numeric" min="1" max="${ansBank === 'G' ? 200 : 500}" placeholder="nº" value="${esc(ansNum)}" style="width:90px;text-align:center;font-size:20px;font-weight:600">
    </div></div></div>
  <div class="mt" id="ansCard">${ansCard()}</div>
  <div class="section-title">Tus correcciones (${fixed.length})</div>
  ${fixed.length ? `<div class="card list">${fixed.map(x => `<button class="review-item" data-act="loadAns" data-arg="${x.id}">
      <span class="dot ok"></span><span class="txt"><b>${x.b === 'G' ? 'General' : 'Específica'} ${x.n} → ${LETTERS[correctIdx(x.id)]})</b> ${esc(x.q.length > 90 ? x.q.slice(0, 90) + '…' : x.q)}
      <small>${peekQ(x.id).ansTs ? 'Corregida el ' + new Date(peekQ(x.id).ansTs).toLocaleDateString('es-ES') : 'Corregida'}</small></span></button>`).join('')}</div>`
    : `<div class="card empty">Aún no has corregido ninguna respuesta.</div>`}`;
};

/* ---------- dudosas ---------- */
const doubtList = () => QS.filter(q => peekQ(q.id).doubt);
VIEWS.doubts = () => {
  const list = doubtList();
  return `${bar('Dudosas', back())}
  <p class="muted small" style="margin:4px 4px 14px">Preguntas que has marcado con ⚑ porque crees que la respuesta es dudosa, ambigua o impugnable. Márcalas o desmárcalas con ⚑ desde la propia pregunta.</p>
  ${list.length ? `<div class="btn-row" style="margin-bottom:14px">
      <button class="btn secondary" data-act="shareDoubts">Compartir lista</button>
      <button class="btn" data-act="preset" data-arg="doubt">Hacer test (${list.length})</button></div>
    <div class="card list">${list.map(q => `<button class="review-item" data-act="openQ" data-arg="${q.id}">
      <span class="dot" style="background:#bf5af2"></span>
      <span class="txt">${esc(q.q.length > 160 ? q.q.slice(0, 160) + '…' : q.q)}<small>${q.b === 'G' ? 'General' : 'Específica'} ${q.n} · ${esc(topicLabel(q))}${peekQ(q.id).note ? ' · 📝 ' + esc(peekQ(q.id).note.slice(0, 60)) : ''}</small></span></button>`).join('')}</div>`
    : `<div class="card empty">Todavía no has marcado ninguna pregunta como dudosa.<br>Usa el botón ⚐ arriba a la derecha en cualquier pregunta.</div>`}`;
};
function doubtsText() {
  const lines = ['Preguntas dudosas · OPE Urgencias Hospitalarias', ''];
  doubtList().forEach(q => {
    const c = correctIdx(q.id), st = peekQ(q.id);
    lines.push(`${q.b === 'G' ? 'General' : 'Específica'} nº ${q.n}: ${q.q}`);
    q.o.forEach((o, i) => lines.push(`   ${LETTERS[i]}) ${o}${i === c ? '   ← dada por correcta' + (answerStatus(q.id) === 'provisional' ? ' (provisional)' : '') : ''}`));
    if (st.note) lines.push(`   Nota: ${st.note}`);
    lines.push('');
  });
  return lines.join('\n');
}

/* ---------- casos clínicos ---------- */
function caseStats(id) {
  const list = CASE_QS[id];
  let seen = 0, ok = 0;
  for (const q of list) { const st = S.q[q.id]; if (st && st.s) { seen++; if (st.last === 1) ok++; } }
  return { n: list.length, seen, ok };
}
function casesDone() { return Object.keys(CASE_QS).filter(id => { const s = caseStats(id); return s.seen === s.n; }).length; }
function simTotal() {
  const st = S.settings;
  const avgCase = QS.filter(q => q.c).length / Object.keys(CASE_QS).length;
  return st.simGen + st.simEsp + Math.round(st.simCases * avgCase);
}
VIEWS.cases = () => {
  const ids = Object.keys(CASE_QS).map(Number).sort((a, b) => a - b);
  const mode = S.cfg.caseMode;
  return `${bar('Casos clínicos', back())}
  <p class="muted small" style="margin:4px 4px 14px">Las últimas 50 preguntas específicas son 10 casos clínicos. Cada caso tiene una historia común y preguntas encadenadas, así que se hace <b>entero y en orden</b>. En cualquier test, si sale un caso, aparece completo y al final.</p>
  <div class="card"><div class="field"><label>Modo</label><div class="seg">
    <button class="${mode === 'study' ? 'on' : ''}" data-act="caseMode" data-arg="study">Estudio</button>
    <button class="${mode === 'exam' ? 'on' : ''}" data-act="caseMode" data-arg="exam">Examen</button></div>
    <p class="small muted" style="margin:8px 0 0">${mode === 'study' ? 'Ves la respuesta de cada pregunta antes de pasar a la siguiente.' : 'Haces el caso entero y lo corriges al final.'}</p></div></div>
  <div class="section-title">Elige un caso</div>
  <div class="card list">${ids.map(id => {
    const c = CASES[id], s = caseStats(id);
    const done = s.seen === s.n;
    return `<button class="row" data-act="startCase" data-arg="${id}">
      <span class="ico" style="background:${done ? 'var(--ok)' : s.seen ? '#ff9f0a' : 'var(--card-2)'};color:${s.seen ? '#fff' : 'var(--muted)'};font-weight:700">${id}</span>
      <span class="txt">${esc(c.title || 'Caso clínico ' + id)}<small>Preguntas ${c.from}–${c.to} · ${plural(s.n, 'pregunta', 'preguntas')}${s.seen ? ` · ${s.seen}/${s.n} hechas · ${s.ok} bien` : ''}${c.img || CASE_QS[id].some(q => q.img) ? ' · con imágenes' : ''}</small></span>
      <span class="chev">›</span></button>`;
  }).join('')}</div>
  <div class="btn-row">
    <button class="btn secondary" data-act="randomCase">Caso al azar</button>
    <button class="btn" data-act="allCases">Los 10 seguidos</button>
  </div>`;
};

/* ---------- configurar test ---------- */
let draft = null;
VIEWS.config = () => {
  if (!draft) draft = JSON.parse(JSON.stringify(S.cfg));
  if (!draft.topics) draft.topics = DATA.topics.map(t => t.id);
  const sel = new Set(draft.topics);
  const base = Object.assign({}, draft, { topics: null });
  const avail = poolFor(draft).length;
  const n = draft.n === 'all' ? avail : Math.min(draft.n, avail);
  const seg = (key, opts) => `<div class="seg">${opts.map(([v, l]) => `<button class="${String(draft[key]) === String(v) ? 'on' : ''}" data-act="cfg" data-arg="${key}:${v}">${l}</button>`).join('')}</div>`;
  const topicList = bank => {
    const ts = DATA.topics.filter(t => t.b === bank);
    if (draft.bank !== 'all' && draft.bank !== bank) return '';
    return `<div class="section-title" style="display:flex;justify-content:space-between">
        <span>${bank === 'G' ? 'Temario general' : 'Temario específico'}</span>
        <span><button class="link small" data-act="topicsAll" data-arg="${bank}:1">Todos</button> · <button class="link small" data-act="topicsAll" data-arg="${bank}:0">Ninguno</button></span></div>
      <div class="card list">${ts.map(t => {
        const cnt = poolFor(Object.assign({}, base, { topics: [t.id] })).length;
        const tsx = topicStats(t.id);
        return `<button class="topic-row ${sel.has(t.id) ? 'on' : ''}" data-act="topic" data-arg="${t.id}">
          <span class="check">${sel.has(t.id) ? '✓' : ''}</span>
          <span class="txt">${esc(t.name)}<small>${t.id === 'e20' ? 'Siempre completos y al final · ' : ''}${cnt} disponibles ·${tsx.seen}/${tsx.total} vistas${tsx.c + tsx.w ? ' · ' + tsx.acc + '% acierto' : ''}</small></span>
          <span class="mini-meter"><i style="width:${pct(tsx.seen, tsx.total)}%"></i></span></button>`;
      }).join('')}</div>`;
  };
  return `${bar('Test personalizado', back())}
  <div class="card">
    <div class="field"><label>Preguntas de</label>${seg('bank', [['all', 'Todas'], ['G', 'Generales'], ['E', 'Específicas']])}</div>
    <hr class="sep"><div class="field"><label>Cuántas</label>${seg('n', [[10, '10'], [20, '20'], [30, '30'], [50, '50'], [100, '100'], ['all', 'Todas']])}</div>
    <hr class="sep"><div class="field"><label>Cuáles</label>${seg('filter', [['all', 'Todas'], ['new', 'Nuevas'], ['failed', 'Falladas'], ['star', '★'], ['doubt', '⚑'], ['disc', '≠'], ['notes', '📝']])}</div>
    <hr class="sep"><div class="field"><label>Modo</label>${seg('mode', [['study', 'Estudio'], ['exam', 'Examen'], ['read', 'Repaso']])}
      <p class="small muted" style="margin:8px 0 0">${draft.mode === 'study' ? 'Ves la respuesta correcta nada más contestar.' : draft.mode === 'exam' ? 'Contestas todo y ves la corrección al final.' : 'Ves cada pregunta ya con la respuesta correcta, sin contestar. No cuenta en las estadísticas.'}</p></div>
    <hr class="sep"><div class="field"><label>Orden</label>${seg('order', [['random', 'Aleatorio'], ['pdf', 'Como en el PDF']])}</div>
  </div>
  ${topicList('G')}${topicList('E')}
  <button class="btn" data-act="startCfg" ${n ? '' : 'disabled'}>${n ? `Empezar · ${plural(n, 'pregunta', 'preguntas')}` : 'No hay preguntas con estos filtros'}</button>`;
};

/* ---------- simulacro ---------- */
VIEWS.sim = () => {
  const st = S.settings;
  const segP = [[0, 'No restan'], [0.25, '−1/4'], [1 / 3, '−1/3']];
  return `${bar('Simulacro', back())}
  <p class="muted small" style="margin:4px 4px 14px">Examen cronometrado con preguntas al azar de los dos bloques. No ves las respuestas hasta terminar. Ajusta la composición a la de tu convocatoria.</p>
  <div class="card">
    <div class="switch-row"><span>Preguntas generales<small>de 200</small></span><input type="number" min="0" max="200" inputmode="numeric" style="width:90px;text-align:right" value="${st.simGen}" data-set="simGen"></div>
    <hr class="sep"><div class="switch-row"><span>Preguntas específicas<small>de 450 (sin contar los casos)</small></span><input type="number" min="0" max="450" inputmode="numeric" style="width:90px;text-align:right" value="${st.simEsp}" data-set="simEsp"></div>
    <hr class="sep"><div class="switch-row"><span>Casos clínicos completos<small>de 10 · van al final, cada uno con sus 5–6 preguntas</small></span><input type="number" min="0" max="10" inputmode="numeric" style="width:90px;text-align:right" value="${st.simCases}" data-set="simCases"></div>
    <hr class="sep"><div class="switch-row"><span>Tiempo (minutos)</span><input type="number" min="1" max="600" inputmode="numeric" style="width:90px;text-align:right" value="${st.simMin}" data-set="simMin"></div>
    <hr class="sep"><div class="field"><label>Las respuestas mal contestadas</label><div class="seg">${segP.map(([v, l]) => `<button class="${Math.abs(st.penalty - v) < 1e-6 ? 'on' : ''}" data-act="penalty" data-arg="${v}">${l}</button>`).join('')}</div></div>
  </div>
  <button class="btn" data-act="startSim">Empezar simulacro</button>`;
};

/* ---------- pregunta ---------- */
function startTick() {
  const ss = S.session;
  if (!ss || ss.finished) return;
  let last = Date.now();
  tick = setInterval(() => {
    const now = Date.now();
    if (document.hidden) { last = now; return; }
    ss.elapsed += (now - last) / 1000; last = now;
    const el = document.getElementById('timer');
    if (el) {
      if (ss.limit) {
        const left = ss.limit - ss.elapsed;
        el.textContent = '⏱ ' + fmtTime(left);
        el.classList.toggle('low', left < 300);
        if (left <= 0) { finishSession(true); return; }
      } else el.textContent = '⏱ ' + fmtTime(ss.elapsed);
    }
    if (Math.round(ss.elapsed) % 10 === 0) save();
  }, 1000);
}
function caseContext(q) {
  if (!q.c) return null;
  const c = CASES[q.c];
  let text = c.text;
  if (!text && q.n !== c.from) text = QMAP['E' + c.from].q;
  return { c, text, img: c.img || [] };
}
function figs(list) {
  if (!list || !list.length) return '';
  return `<div class="figs">${list.map(src => `<img src="${esc(src)}" alt="Imagen de la pregunta" loading="lazy" data-zoom="${esc(src)}">`).join('')}<div class="hint">Toca la imagen para ampliarla</div></div>`;
}
function similarBlock(q) {
  if (!q.sim || !q.sim.length) return '';
  return `<details class="similar"><summary>⇄ Preguntas parecidas (${q.sim.length}) · fíjate en el matiz</summary>
    ${q.sim.map(id => {
      const r = QMAP[id]; if (!r) return '';
      return `<div class="sim-item"><div class="small muted">${r.b === 'G' ? 'General' : 'Específica'} nº ${r.n}${answerStatus(id) === 'provisional' ? ' · respuesta provisional' : ''}</div>
        <div class="sim-q">${traps(r.q)}</div>
        <div class="sim-a">✓ ${esc(r.o[correctIdx(id)])}</div></div>`;
    }).join('')}</details>`;
}
VIEWS.quiz = () => {
  const ss = S.session;
  if (!ss) return VIEWS.home();
  const i = ss.cur, item = ss.items[i], q = QMAP[item.id], st = peekQ(q.id);
  const chosen = ss.answers[i];
  const readMode = ss.mode === 'read';
  const reveal = readMode || ss.finished || (ss.mode === 'study' && chosen !== undefined);
  const corr = correctIdx(q.id);
  const total = ss.items.length;
  const topic = TOPICS[topicOf(q)];
  const ctx = caseContext(q);
  const status = answerStatus(q.id);

  const opts = item.order.map((orig, pos) => {
    let cls = '';
    if (reveal) {
      if (orig === corr) cls = 'right';
      else if (orig === chosen) cls = 'wrong';
    } else if (orig === chosen) cls = 'sel';
    return `<button class="opt ${cls}" data-act="pick" data-arg="${orig}" ${reveal ? 'disabled' : ''}>
      <span class="l">${LETTERS[pos]}</span><span class="t">${esc(q.o[orig])}</span></button>`;
  }).join('');

  let fb = '';
  if (reveal) {
    const dispCorr = LETTERS[item.order.indexOf(corr)];
    const res = readMode ? `<div class="res ok">Respuesta correcta: ${dispCorr})</div>`
      : chosen === undefined ? `<div class="res bad">Sin contestar · correcta: ${dispCorr})</div>`
      : chosen === corr ? `<div class="res ok">✓ Correcto</div>` : `<div class="res bad">✗ Incorrecto · correcta: ${dispCorr})</div>`;
    const expl = EXPL[q.id];
    fb = `<div class="feedback">${res}
      ${status === 'provisional' ? `<div class="prov">Respuesta provisional (a falta de la plantilla oficial).</div>` : status === 'user' ? `<div class="prov">Respuesta corregida por ti.</div>`
        : status === 'biblio' ? `<div class="prov">${isDudosa(q.id) ? '⚠️ Respuesta DUDOSA según la bibliografía (de memoria, por descarte o impugnable).' : 'Respuesta según la bibliografía oficial (a falta de la plantilla).'}</div>` : ''}
      ${VOTOS[q.id] ? votesLine(q.id, item.order) : ''}
      ${RESP.notas && RESP.notas[q.id] ? `<div class="expl">⚠️ ${esc(RESP.notas[q.id])}</div>` : ''}
      ${expl ? `<div class="expl">${q.b === 'E' ? '📚' : '💡'} ${esc(expl)}</div>` : ''}
      ${q.s ? `<div class="src">📚 Fuente probable: ${esc(q.s)}</div>` : ''}
      ${st.note ? `<div class="mt" style="white-space:pre-wrap">📝 ${esc(st.note)}</div>` : ''}
      <div class="actions">
        <button class="pill ${st.star ? 'on' : ''}" data-act="star">${st.star ? '★ Marcada' : '☆ Marcar'}</button>
        <button class="pill doubt ${st.doubt ? 'on' : ''}" data-act="doubt">${st.doubt ? '⚑ Dudosa' : '⚐ Dudosa'}</button>
        <button class="pill" data-act="note">✎ ${st.note ? 'Editar nota' : 'Añadir nota'}</button>
        <button class="pill" data-act="fix">✓ Cambiar respuesta correcta</button>
        ${q.c ? '' : `<button class="pill" data-act="retopic">🏷 Cambiar tema</button>`}
      </div></div>
      ${similarBlock(q)}`;
  }

  const isLast = i === total - 1;
  let nav;
  if (readMode) {
    nav = `<button class="btn secondary" data-act="prev" ${i ? '' : 'disabled'}>‹</button>
      ${isLast ? `<button class="btn" data-act="endRead">Terminar repaso</button>` : `<button class="btn" data-act="next">Siguiente ›</button>`}`;
  } else if (ss.finished) {
    nav = `<button class="btn secondary" data-act="prev" ${i ? '' : 'disabled'}>‹</button>
      ${isLast ? `<button class="btn" data-act="go" data-arg="results">Resultados</button>` : `<button class="btn" data-act="next">Siguiente ›</button>`}`;
  } else if (ss.mode === 'study') {
    nav = `<button class="btn secondary" data-act="prev" ${i ? '' : 'disabled'}>‹</button>
      ${isLast ? `<button class="btn" data-act="finish" ${chosen === undefined ? 'disabled' : ''}>Ver resultado</button>`
               : `<button class="btn" data-act="next">${chosen === undefined ? 'Saltar ›' : 'Siguiente ›'}</button>`}`;
  } else {
    nav = `<button class="btn secondary" data-act="prev" ${i ? '' : 'disabled'}>‹</button>
      <button class="btn secondary" data-act="grid">Índice</button>
      ${isLast ? `<button class="btn" data-act="finishAsk">Terminar</button>` : `<button class="btn" data-act="next">Siguiente ›</button>`}`;
  }
  const answered = Object.values(ss.answers).filter(v => v !== undefined).length;

  return `${bar(`${i + 1} / ${total}`,
      ss.finished ? back('results', 'Resultados') : `<button class="link" data-act="exitQuiz">‹ Salir</button>`,
      `<button class="icon-btn doubt-btn ${st.doubt ? 'on' : ''}" data-act="doubt" aria-label="Marcar como dudosa">${st.doubt ? '⚑' : '⚐'}</button>
       <button class="icon-btn star-btn ${st.star ? 'on' : ''}" data-act="star" aria-label="Marcar">${st.star ? '★' : '☆'}</button>`)}
  <div class="progress"><i style="width:${pct(ss.finished || readMode ? i + 1 :(ss.mode === 'exam' ? answered : i + (chosen !== undefined ? 1 : 0)), total)}%"></i></div>
  <div class="qmeta">
    <span class="chip red">${q.b === 'G' ? 'General' : 'Específica'} nº ${q.n}</span>
    ${reveal && isDisputed(q.id) ? `<span class="chip warn">${VOTOS[q.id] ? '≠ Discutida' : '⚠️ Dudosa'}</span>` : ''}
    ${ctx ? `<span class="chip">Caso ${ctx.c.id} · pregunta ${q.n - ctx.c.from + 1} de ${ctx.c.to - ctx.c.from + 1}</span>`
          : `<span class="chip">${esc(topic ? topic.name : '')}</span>`}
    ${st.s ? `<span class="chip">${st.c}✓ ${st.w}✗</span>` : ''}
    ${!ss.finished && (ss.limit || ss.mode === 'exam') ? `<span class="timer" id="timer">⏱ ${fmtTime(ss.limit ? ss.limit - ss.elapsed : ss.elapsed)}</span>` : ''}
  </div>
  ${ctx ? `<details class="case" open><summary>Caso clínico ${ctx.c.id}${ctx.c.title ? ' · ' + esc(ctx.c.title) : ''}</summary>
     ${ctx.text || ctx.img.length ? `<div class="body">${esc(ctx.text || '')}${figs(ctx.img)}</div>` : ''}</details>` : ''}
  <div class="qtext">${traps(q.q)}</div>
  ${figs(q.img)}
  ${q.noimg ? `<div class="noimg">El PDF menciona una imagen para esta pregunta, pero no la incluye.</div>` : ''}
  <div class="opts">${opts}</div>
  ${fb}
  <nav class="quiz-nav">${nav}</nav>`;
};

/* ---------- resultados ---------- */
VIEWS.results = () => {
  const ss = S.session;
  if (!ss || !ss.finished) return VIEWS.home();
  const r = sessionResult(ss);
  const prov = ss.items.some(it => answerStatus(it.id) === 'provisional');
  const wrongIdx = ss.items.map((_, i) => i).filter(i => { const a = ss.answers[i]; return a === undefined || !isCorrect(ss.items[i], a); });
  return `${bar('Resultado', back())}
  <div class="card score">
    <div class="big">${r.nota.toFixed(2).replace('.', ',')}<small> / 10</small></div>
    <div class="sub">${esc(ss.title)} · ${plural(r.n, 'pregunta', 'preguntas')} · ${fmtTime(ss.elapsed)}</div>
    <div class="stats3">
      <div><b class="ok">${r.ok}</b><span>aciertos</span></div>
      <div><b class="bad">${r.bad}</b><span>fallos</span></div>
      <div><b>${r.blank}</b><span>en blanco</span></div>
    </div>
    ${S.settings.penalty ? `<p class="small muted" style="margin:12px 0 0">Los fallos restan ${S.settings.penalty === 0.25 ? '1/4' : '1/3'} de acierto. Puntos netos: ${r.raw.toFixed(2).replace('.', ',')}</p>` : ''}
  </div>
  ${prov ? `<div class="banner mt"><span>⚠️</span><span>La nota usa respuestas provisionales (la a) en todas). Es orientativa hasta tener la plantilla oficial.</span></div>` : ''}
  <div class="btn-row">
    <button class="btn secondary" data-act="reviewAll">Revisar todo</button>
    <button class="btn" data-act="retryWrong" ${wrongIdx.length ? '' : 'disabled'}>Repetir falladas (${wrongIdx.length})</button>
  </div>
  <div class="section-title">Preguntas</div>
  <div class="card list">${ss.items.map((it, i) => {
    const q = QMAP[it.id], a = ss.answers[i];
    const cls = a === undefined ? '' : isCorrect(it, a) ? 'ok' : 'bad';
    return `<button class="review-item" data-act="reviewAt" data-arg="${i}"><span class="dot ${cls}"></span>
      <span class="txt">${esc(q.q.length > 140 ? q.q.slice(0, 140) + '…' : q.q)}<small>${q.b === 'G' ? 'General' : 'Específica'} ${q.n} · ${esc(topicLabel(q))}</small></span></button>`;
  }).join('')}</div>
  <button class="btn secondary" data-act="go" data-arg="home">Volver al inicio</button>`;
};

/* ---------- buscar ---------- */
let searchTerm = '';
VIEWS.search = () => `${bar('Buscar', back())}
  <input type="search" id="q" placeholder="Palabra o número (p. ej. amiodarona, E120)" value="${esc(searchTerm)}" autocomplete="off" autocorrect="off" spellcheck="false">
  <div id="results" class="mt">${searchResults()}</div>`;
function searchResults() {
  const t = norm(searchTerm.trim());
  if (t.length < 2) return `<div class="empty">Escribe al menos 2 letras.<br>Busca en enunciados y respuestas.</div>`;
  let res;
  const m = t.match(/^([ge])\s*(\d{1,3})$/);
  if (m) res = QS.filter(q => q.id === m[1].toUpperCase() + m[2]);
  else {
    const words = t.split(/\s+/);
    res = QS.filter(q => words.every(w => NORM_TEXT[q.id].includes(w)));
  }
  if (!res.length) return `<div class="empty">Sin resultados</div>`;
  const shown = res.slice(0, 60);
  return `<p class="small muted" style="margin:0 4px 8px">${plural(res.length, 'resultado', 'resultados')}${res.length > 60 ? ' (se muestran 60)' : ''}</p>
    <div class="card list">${shown.map(q => `<button class="review-item" data-act="openQ" data-arg="${q.id}">
      <span class="dot ${peekQ(q.id).last === 1 ? 'ok' : peekQ(q.id).last === 0 ? 'bad' : ''}"></span>
      <span class="txt">${esc(q.q.length > 160 ? q.q.slice(0, 160) + '…' : q.q)}<small>${q.b === 'G' ? 'General' : 'Específica'} ${q.n} · ${esc(topicLabel(q))}${peekQ(q.id).star ? ' · ★' : ''}</small></span></button>`).join('')}</div>
    ${res.length > 1 ? `<button class="btn" data-act="testSearch">Hacer test con estos resultados (${Math.min(res.length, 100)})</button>` : ''}`;
}

/* ---------- gráficos de línea (una serie, con lectura al tocar) ---------- */
function lineChart(pts, { yMax, cls = '', fmt = v => v, area = false }) {
  if (pts.length < 2) return '';
  const W = 320, H = 150, L = 30, R = 12, T = 18, B = 22;
  const n = pts.length;
  const x = i => L + (W - L - R) * (n === 1 ? 0.5 : i / (n - 1));
  const y = v => T + (H - T - B) * (1 - v / yMax);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.y).toFixed(1)}`).join('');
  const ticks = [0, yMax / 2, yMax];
  const last = pts[n - 1];
  const data = esc(JSON.stringify(pts.map((p, i) => ({ x: +x(i).toFixed(1), y: +y(p.y).toFixed(1), t: p.label + ': ' + fmt(p.y) }))));
  return `<svg viewBox="0 0 ${W} ${H}" data-chart="${data}" role="img">
    ${ticks.map(t => `<line class="axis" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" ${t ? 'stroke-dasharray="2 4"' : ''}/><text class="tick" x="${L - 6}" y="${y(t) + 3}" text-anchor="end">${fmt(t)}</text>`).join('')}
    <text class="tick" x="${L}" y="${H - 6}">${esc(pts[0].label)}</text>
    <text class="tick" x="${W - R}" y="${H - 6}" text-anchor="end">${esc(last.label)}</text>
    ${area ? `<path class="area" d="${d}L${x(n - 1)},${y(0)}L${x(0)},${y(0)}Z"/>` : ''}
    <path class="line ${cls}" d="${d}"/>
    ${n <= 30 ? pts.map((p, i) => `<circle class="pt" cx="${x(i)}" cy="${y(p.y)}" r="3" ${cls === 'ok' ? 'style="stroke:var(--ok)"' : ''}/>`).join('') : ''}
    <text class="lbl" x="${Math.min(x(n - 1), W - R)}" y="${y(last.y) - 8}" text-anchor="end">${fmt(last.y)}</text>
    <line class="cross" x1="0" x2="0" y1="${T}" y2="${H - B}" stroke="var(--muted)" stroke-width="1" visibility="hidden"/>
    <circle class="cross-pt" r="5" fill="var(--card)" stroke="var(--text)" stroke-width="2" visibility="hidden"/>
    <rect x="${L}" y="0" width="${W - L - R}" height="${H}" fill="transparent"/>
  </svg>`;
}
function bindCharts() {
  document.querySelectorAll('svg[data-chart]').forEach(svg => {
    const pts = JSON.parse(svg.dataset.chart);
    const out = svg.closest('.card').querySelector('.chart-read');
    const cross = svg.querySelector('.cross'), cp = svg.querySelector('.cross-pt');
    const show = e => {
      const r = svg.getBoundingClientRect();
      const vx = (e.clientX - r.left) / r.width * svg.viewBox.baseVal.width;
      let best = pts[0]; for (const p of pts) if (Math.abs(p.x - vx) < Math.abs(best.x - vx)) best = p;
      cross.setAttribute('x1', best.x); cross.setAttribute('x2', best.x); cross.setAttribute('visibility', 'visible');
      cp.setAttribute('cx', best.x); cp.setAttribute('cy', best.y); cp.setAttribute('visibility', 'visible');
      if (out) out.textContent = best.t;
    };
    svg.addEventListener('pointermove', show);
    svg.addEventListener('pointerdown', show);
    svg.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); cp.setAttribute('visibility', 'hidden'); if (out) out.textContent = out.dataset.def; });
  });
}
let chartKind = 'sim';
function evolutionCharts() {
  const shortDate = ts => new Date(ts).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
  const hist = S.history.filter(h => chartKind === 'all' || h.title === 'Simulacro').slice(0, 30).reverse();
  const notes = hist.map(h => ({ label: shortDate(h.ts), y: Math.round(h.nota * 100) / 100 }));
  const fmtNota = v => (Math.round(v * 10) / 10).toString().replace('.', ',');
  // Dominadas: últimos 60 días con datos, arrastrando el último valor conocido
  const ms = S.mastery || {};
  const days = []; let lastVal = null;
  for (let k = 59; k >= 0; k--) {
    const d = new Date(); d.setDate(d.getDate() - k);
    const key = todayKey(d);
    if (ms[key] !== undefined) lastVal = ms[key];
    if (lastVal !== null) days.push({ label: d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }), y: Math.round(1000 * lastVal / QS.length) / 10 });
  }
  const maxDom = Math.max(10, Math.ceil(Math.max(...days.map(p => p.y), 0) / 10) * 10);
  const defN = notes.length ? `Última: ${fmtNota(notes[notes.length - 1].y)} · media ${fmtNota(notes.reduce((a, p) => a + p.y, 0) / notes.length)}` : '';
  const defD = days.length ? `Hoy: ${days[days.length - 1].y.toString().replace('.', ',')}% de las ${QS.length} preguntas` : '';
  return `
  <div class="section-title">Evolución de la nota</div>
  <div class="card">
    <div class="field" style="padding-bottom:0"><div class="seg">
      <button class="${chartKind === 'sim' ? 'on' : ''}" data-act="chartKind" data-arg="sim">Simulacros</button>
      <button class="${chartKind === 'all' ? 'on' : ''}" data-act="chartKind" data-arg="all">Todos los tests</button></div></div>
    ${notes.length >= 2 ? `<div class="chart">${lineChart(notes, { yMax: 10, fmt: fmtNota })}</div><p class="chart-note chart-read" data-def="${esc(defN)}">${esc(defN)}</p>`
      : `<p class="chart-note" style="padding-top:12px">${chartKind === 'sim' ? 'Haz al menos 2 simulacros' : 'Termina al menos 2 tests'} para ver la evolución.</p>`}
  </div>
  <div class="section-title">Preguntas dominadas</div>
  <div class="card">
    ${days.length >= 2 ? `<div class="chart">${lineChart(days, { yMax: maxDom, cls: 'ok', area: true, fmt: v => Math.round(v) + '%' })}</div><p class="chart-note chart-read" data-def="${esc(defD)}">${esc(defD)}</p>`
      : `<p class="chart-note" style="padding-top:12px">${defD ? defD + '. ' : ''}La curva aparecerá cuando estudies al menos 2 días.</p>`}
    <p class="chart-note">«Dominada» = acertada al menos 3 veces seguidas. Toca los gráficos para ver cada valor.</p>
  </div>`;
}

/* ---------- estadísticas ---------- */
VIEWS.stats = () => {
  const g = globalStats();
  const rows = bank => DATA.topics.filter(t => t.b === bank).map(t => {
    const s = topicStats(t.id);
    return { t, s };
  });
  const block = (bank, title) => {
    const rs = rows(bank);
    return `<div class="section-title">${title}</div><div class="card bars">${rs.map(({ t, s }) => `
      <div class="bar-row"><span class="name">${esc(t.name)}<br><small>${s.seen}/${s.total} vistas</small></span>
      <span class="pct" style="color:${s.c + s.w ? (s.acc >= 70 ? 'var(--ok)' : s.acc >= 50 ? 'var(--warn)' : 'var(--bad)') : 'var(--muted)'}">${s.c + s.w ? s.acc + '%' : '—'}</span>
      <div class="meter ok"><i style="width:${pct(s.seen, s.total)}%"></i></div></div>`).join('')}</div>`;
  };
  const days = [];
  for (let k = 29; k >= 0; k--) { const d = new Date(); d.setDate(d.getDate() - k); days.push(S.days[todayKey(d)] || 0); }
  const goal = S.settings.goal || 30;
  const lvl = v => !v ? '' : v < goal / 2 ? 'l1' : v < goal ? 'l2' : 'l3';
  return `${bar('Estadísticas', back())}
  <div class="card pad">
    <div class="kpis" style="grid-template-columns:repeat(3,1fr);text-align:center">
      <div class="kpi"><b>${g.seen}</b><span>vistas</span></div>
      <div class="kpi"><b>${g.c + g.w ? pct(g.c, g.c + g.w) + '%' : '—'}</b><span>acierto</span></div>
      <div class="kpi"><b>${streak()}</b><span>racha</span></div>
    </div>
  </div>
  ${evolutionCharts()}
  <div class="section-title">Últimos 30 días</div>
  <div class="card"><div class="days">${days.map(v => `<i class="${lvl(v)}" title="${v}"></i>`).join('')}</div>
    <p class="small muted" style="margin:0 16px 12px">Verde intenso = objetivo diario cumplido (${goal}).</p></div>
  ${block('E', 'Temario específico')}
  ${block('G', 'Temario general')}
  <div class="section-title">Historial de tests</div>
  ${S.history.length ? `<div class="card list">${S.history.slice(0, 30).map(h => `
    <div class="row"><span class="txt">${esc(h.title)} · ${h.mode === 'exam' ? 'examen' : 'estudio'}<small>${new Date(h.ts).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · ${h.ok}✓ ${h.bad}✗ ${h.blank ? h.blank + ' en blanco · ' : ''}${fmtTime(h.secs)}</small></span>
    <span class="val"><b>${h.nota.toFixed(1).replace('.', ',')}</b></span></div>`).join('')}</div>`
    : `<div class="card empty">Todavía no has terminado ningún test.</div>`}`;
};

/* ---------- bibliografía ---------- */
VIEWS.biblio = () => `${bar('Bibliografía', back())}
  <p class="small muted" style="margin:4px 4px 12px">Bibliografía oficial del temario específico. En cada pregunta específica verás la «fuente probable», deducida de su tema (es orientativa).</p>
  <div class="card list">${BIBLIO.map((b, i) => `<div class="row"><span class="ico" style="background:var(--card-2);color:var(--muted);font-weight:700">${i + 1}</span><span class="txt" style="font-size:15px">${esc(b)}</span></div>`).join('')}</div>`;

/* ---------- ajustes ---------- */
VIEWS.settings = () => {
  const st = S.settings;
  const seg = (key, opts) => `<div class="seg">${opts.map(([v, l]) => `<button class="${String(st[key]) === String(v) ? 'on' : ''}" data-act="setting" data-arg="${key}:${v}">${l}</button>`).join('')}</div>`;
  const userFixed = QS.filter(q => answerStatus(q.id) === 'user').length;
  const prov = countProvisional();
  return `${bar('Ajustes', back())}
  <div class="section-title">Aspecto</div>
  <div class="card">
    <div class="field"><label>Tema</label>${seg('theme', [['auto', 'Automático'], ['light', 'Claro'], ['dark', 'Oscuro']])}</div>
    <hr class="sep"><div class="field"><label>Tamaño de letra</label>${seg('fs', [['s', 'A−'], ['m', 'A'], ['l', 'A+'], ['xl', 'A++']])}</div>
  </div>
  <div class="section-title">Estudio</div>
  <div class="card">
    <div class="switch-row"><span>Barajar el orden de las respuestas<small>No se barajan las que dicen «todas las anteriores», «a) y b)», etc.</small></span>
      <label class="switch"><input type="checkbox" data-toggle="shuffle" ${st.shuffle ? 'checked' : ''}><span></span></label></div>
    <hr class="sep"><div class="switch-row"><span>Objetivo diario (preguntas)</span><input type="number" min="1" max="500" inputmode="numeric" style="width:90px;text-align:right" value="${st.goal}" data-set="goal"></div>
    <hr class="sep"><div class="field"><label>Los fallos restan</label>${seg('penalty', [[0, 'Nada'], [0.25, '1/4'], [1 / 3, '1/3']])}</div>
  </div>
  <div class="section-title">Respuestas</div>
  <div class="card pad small">
    ${Object.keys(VOTOS).length ? `<div><b>${Object.keys(VOTOS).length}</b> generales según la comparativa de sindicatos: ${Object.keys(VOTOS).length - DISPUTED_N} en las que coinciden todos y ${DISPUTED_N} discutidas (se toma la más votada).</div>` : ''}
    ${BIBLIO_N ? `<div class="mt"><b>${BIBLIO_N}</b> específicas según la bibliografía oficial (libro y página al corregir): ${BIBLIO_N - DUDOSAS_N} seguras y ${DUDOSAS_N} dudosas.</div>` : ''}
    <div class="${Object.keys(VOTOS).length ? 'mt' : ''}">${prov ? `<b>${prov}</b> preguntas con respuesta provisional (la a).` : 'Todas las preguntas tienen respuesta.'}</div>
    <div class="muted mt">${userFixed} corregidas por ti desde la app.</div>
    <button class="btn secondary" data-act="go" data-arg="answers">Corregir respuestas por número</button>
    ${userFixed ? `<button class="btn danger" data-act="clearFixes">Quitar mis correcciones de respuestas</button>` : ''}
  </div>
  <div class="section-title">Copia de seguridad</div>
  <div class="card list">
    <button class="row" data-act="export"><span class="ico" style="background:#0a84ff">⇪</span><span class="txt">Exportar mi progreso<small>Compártelo por WhatsApp, correo, AirDrop… (progreso, notas y marcadas)</small></span></button>
    <button class="row" data-act="download"><span class="ico" style="background:#5856d6">⤓</span><span class="txt">Descargar mi progreso<small>Lo guarda en Descargas (en iPhone: app Archivos → Descargas)</small></span></button>
    <label class="row" style="cursor:pointer"><span class="ico" style="background:#34c759">⇩</span><span class="txt">Importar progreso<small>Recupera un archivo exportado antes</small></span>
      <input type="file" accept="application/json,.json" data-import hidden></label>
  </div>
  <button class="btn danger" data-act="reset">Borrar todo mi progreso</button>
  <p class="center small muted mt">OPE Urgencias · ${QS.length} preguntas · datos v${DATA.version}</p>`;
};

/* ------------------------------------------------------------------ */
/* Hojas (modales)                                                     */
/* ------------------------------------------------------------------ */
function sheet(html) {
  closeSheet();
  const bg = document.createElement('div');
  bg.className = 'sheet-bg'; bg.id = 'sheet';
  bg.innerHTML = `<div class="sheet"><div class="grab"></div>${html}</div>`;
  bg.addEventListener('click', e => { if (e.target === bg) closeSheet(); });
  document.body.appendChild(bg);
  return bg;
}
function closeSheet() { document.getElementById('sheet')?.remove(); }

function gridSheet() {
  const ss = S.session;
  sheet(`<h2>Índice de preguntas</h2>
    <p class="small muted" style="margin-top:-6px">${Object.values(ss.answers).filter(v => v !== undefined).length} de ${ss.items.length} contestadas</p>
    <div class="grid-nav">${ss.items.map((it, i) => {
      let cls = i === ss.cur ? 'cur ' : '';
      const a = ss.answers[i];
      if (ss.finished) cls += a === undefined ? '' : isCorrect(it, a) ? 'right' : 'wrong';
      else if (a !== undefined) cls += 'ans';
      if (peekQ(it.id).star) cls += ' star';
      return `<button class="${cls}" data-sheet-go="${i}">${i + 1}</button>`;
    }).join('')}</div>
    ${ss.finished ? '' : `<button class="btn" data-sheet-act="finishAsk">Terminar examen</button>`}`)
    .addEventListener('click', e => {
      const b = e.target.closest('[data-sheet-go]');
      if (b) { ss.cur = +b.dataset.sheetGo; closeSheet(); save(); render(); window.scrollTo(0, 0); }
      if (e.target.closest('[data-sheet-act="finishAsk"]')) { closeSheet(); finishAsk(); }
    });
}
function finishAsk() {
  const ss = S.session;
  const blank = ss.items.length - Object.values(ss.answers).filter(v => v !== undefined).length;
  if (confirm(blank ? `Te quedan ${blank} sin contestar. ¿Terminar y corregir?` : '¿Terminar y corregir?')) finishSession();
}
function noteSheet() {
  const ss = S.session, id = ss.items[ss.cur].id;
  const bg = sheet(`<h2>Nota personal</h2>
    <textarea id="noteText" placeholder="Tu apunte para esta pregunta…">${esc(peekQ(id).note || '')}</textarea>
    <button class="btn" data-sheet-act="saveNote">Guardar</button>`);
  setTimeout(() => bg.querySelector('textarea').focus(), 50);
  bg.addEventListener('click', e => {
    if (e.target.closest('[data-sheet-act="saveNote"]')) {
      const v = bg.querySelector('textarea').value.trim();
      if (v) qs(id).note = v; else if (S.q[id]) delete S.q[id].note;
      save(); closeSheet(); render();
    }
  });
}
function retopicSheet() {
  const ss = S.session, q = QMAP[ss.items[ss.cur].id];
  const cur = topicOf(q);
  const opts = DATA.topics.filter(t => t.b === q.b && t.id !== 'e20');
  const bg = sheet(`<h2>¿A qué tema pertenece?</h2>
    <p class="small muted" style="margin-top:-6px">Tema asignado automáticamente: ${esc(TOPICS[q.t].name)}. El cambio se aplica a tests y estadísticas.</p>
    <div class="card list">${opts.map(t => `<button class="topic-row ${t.id === cur ? 'on' : ''}" data-sheet-topic="${t.id}"><span class="check">${t.id === cur ? '✓' : ''}</span><span class="txt">${esc(t.name)}</span></button>`).join('')}</div>`);
  bg.addEventListener('click', e => {
    const b = e.target.closest('[data-sheet-topic]'); if (!b) return;
    const tid = b.dataset.sheetTopic;
    if (tid === q.t) { if (S.q[q.id]) delete S.q[q.id].topic; } else qs(q.id).topic = tid;
    save(); closeSheet(); render(); toast('Tema cambiado: ' + TOPICS[tid].name);
  });
}
function fixSheet() {
  const ss = S.session, item = ss.items[ss.cur], q = QMAP[item.id];
  const corr = correctIdx(q.id);
  const bg = sheet(`<h2>¿Cuál es la respuesta correcta?</h2>
    <p class="small muted" style="margin-top:-6px">Se guarda para esta pregunta en todos los tests.</p>
    <div class="opts">${item.order.map((orig, pos) => `<button class="opt ${orig === corr ? 'right' : ''}" data-sheet-fix="${orig}"><span class="l">${LETTERS[pos]}</span><span class="t">${esc(q.o[orig])}</span></button>`).join('')}</div>
    ${answerStatus(q.id) === 'user' ? `<button class="btn secondary" data-sheet-fix="reset">Volver a la respuesta original (${LETTERS[item.order.indexOf(officialIdx(q.id))]})</button>` : ''}`);
  bg.addEventListener('click', e => {
    const b = e.target.closest('[data-sheet-fix]'); if (!b) return;
    if (b.dataset.sheetFix === 'reset') { setCorrect(q.id, officialIdx(q.id)); delete qs(q.id).ans; save(); }
    else setCorrect(q.id, +b.dataset.sheetFix);
    closeSheet(); render(); toast('Respuesta correcta actualizada');
  });
}

/* ------------------------------------------------------------------ */
/* Eventos                                                             */
/* ------------------------------------------------------------------ */
const ACTIONS = {
  go: a => { if (a === 'config') draft = null; go(a); },
  quick: startQuick,
  due: startDue,
  preset: f => {
    const titles = { failed: 'Falladas', new: 'Nunca vistas', star: 'Marcadas', doubt: 'Dudosas', worst: 'Mis peores preguntas', disc: 'Respuestas discutidas' };
    const empty = { disc: 'No hay respuestas discutidas', failed: 'No tienes preguntas falladas', star: 'No tienes preguntas marcadas', doubt: 'No tienes preguntas dudosas', worst: 'Ninguna pregunta fallada 2 veces o más', new: 'Ya las has visto todas' };
    const cfg = { bank: 'all', n: (f === 'doubt' || f === 'disc') ? 'all' : 20, mode: 'study', filter: f, order: 'random', topics: null, title: titles[f] };
    if (!poolFor(cfg).length) { toast(empty[f]); return; }
    startFromConfig(cfg);
  },
  cfg: a => { const [k, v] = a.split(':'); draft[k] = (k === 'n' && v !== 'all') ? +v : v; render(); },
  topic: id => { const s = new Set(draft.topics); s.has(id) ? s.delete(id) : s.add(id); draft.topics = [...s]; render(); },
  topicsAll: a => {
    const [bank, on] = a.split(':'); const s = new Set(draft.topics);
    DATA.topics.filter(t => t.b === bank).forEach(t => on === '1' ? s.add(t.id) : s.delete(t.id));
    draft.topics = [...s]; render();
  },
  startCfg: () => {
    const all = draft.topics.length === DATA.topics.length;
    S.cfg = Object.assign({}, draft, { topics: all ? null : draft.topics });
    startFromConfig(Object.assign({}, S.cfg, { title: S.cfg.mode === 'read' ? 'Repaso rápido' : 'Test personalizado' }));
    draft = null;
  },
  penalty: v => { S.settings.penalty = +v; save(); render(); },
  startSim: () => {
    const st = S.settings;
    if (st.simGen + st.simEsp + st.simCases < 1) { toast('Pon al menos una pregunta'); return; }
    startSimulacro();
  },
  pick: a => pick(+a),
  next: () => { const ss = S.session; if (ss.cur < ss.items.length - 1) { ss.cur++; save(); render(); window.scrollTo(0, 0); } },
  prev: () => { const ss = S.session; if (ss.cur > 0) { ss.cur--; save(); render(); window.scrollTo(0, 0); } },
  grid: gridSheet,
  finish: () => finishSession(),
  finishAsk,
  exitQuiz: () => { save(true); go('home'); },
  star: () => {
    const ss = S.session, id = view === 'quiz' && ss ? ss.items[ss.cur].id : null; if (!id) return;
    const st = qs(id); st.star = !st.star; save(); render(); toast(st.star ? 'Pregunta marcada' : 'Marca quitada');
  },
  doubt: () => {
    const ss = S.session, id = view === 'quiz' && ss ? ss.items[ss.cur].id : null; if (!id) return;
    const st = qs(id); st.doubt = !st.doubt; save(); render(); toast(st.doubt ? 'Marcada como dudosa ⚑' : 'Ya no es dudosa');
  },
  shareDoubts: async () => {
    const text = doubtsText();
    if (navigator.share) { try { await navigator.share({ title: 'Preguntas dudosas', text }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    try { await navigator.clipboard.writeText(text); toast('Lista copiada al portapapeles'); }
    catch (e) { alert(text); }
  },
  readMode: () => { draft = Object.assign(JSON.parse(JSON.stringify(S.cfg)), { mode: 'read' }); go('config'); },
  endRead: () => { S.session = null; save(true); go('home'); toast('Repaso terminado'); },
  retopic: retopicSheet,
  chartKind: k => { chartKind = k; render(); },
  ansBank: b => { ansBank = b; render(); document.getElementById('ansNum')?.focus(); },
  setAns: i => {
    const id = ansBank + ansNum; if (!QMAP[id]) return;
    if (+i === correctIdx(id) && answerStatus(id) !== 'user' && !confirm(`La respuesta actual ya es la ${LETTERS[+i]}). ¿Guardarla como corregida por ti?`)) return;
    setCorrect(id, +i); save(true); render(); toast(`${ansBank === 'G' ? 'General' : 'Específica'} ${ansNum}: correcta la ${LETTERS[+i]})`);
  },
  unsetAns: () => {
    const id = ansBank + ansNum; if (!QMAP[id]) return;
    setCorrect(id, officialIdx(id)); delete qs(id).ans; delete qs(id).ansTs; save(true); render(); toast('Corrección quitada');
  },
  loadAns: id => { ansBank = id[0]; ansNum = id.slice(1); render(); window.scrollTo(0, 0); },
  note: noteSheet,
  fix: fixSheet,
  reviewAll: () => { S.session.cur = 0; go('quiz'); },
  reviewAt: i => { S.session.cur = +i; go('quiz'); },
  retryWrong: () => {
    const ss = S.session;
    const ids = ss.items.filter((it, i) => { const a = ss.answers[i]; return a === undefined || !isCorrect(it, a); }).map(it => QMAP[it.id]);
    startSession({ title: 'Repetir falladas', questions: withCaseBlocks(ids) });
  },
  openQ: id => {
    const q = QMAP[id];
    if (q.c) {
      // Una pregunta de caso clínico se abre dentro de su caso, en su sitio
      const list = CASE_QS[q.c];
      startSession({ title: `Caso clínico ${q.c}`, kind: 'single', questions: list, startAt: list.indexOf(q) });
    } else startSession({ title: 'Pregunta ' + id, kind: 'single', questions: [q] });
  },
  testSearch: () => {
    const t = norm(searchTerm.trim()), words = t.split(/\s+/);
    const res = QS.filter(q => words.every(w => NORM_TEXT[q.id].includes(w)));
    startSession({ title: 'Búsqueda: ' + searchTerm.trim(), questions: withCaseBlocks(res, { n: 100 }) });
  },
  startCase: id => startCase(+id),
  randomCase: () => startCase(shuffle(Object.keys(CASE_QS).map(Number))[0]),
  allCases: () => startSession({ title: 'Todos los casos clínicos', kind: 'case', mode: S.cfg.caseMode, questions: Object.keys(CASE_QS).map(Number).sort((a, b) => a - b).flatMap(id => CASE_QS[id]) }),
  caseMode: m => { S.cfg.caseMode = m; save(); render(); },
  setting: a => { const [k, v] = a.split(':'); S.settings[k] = (k === 'penalty') ? +v : v; save(); render(); },
  clearFixes: () => {
    if (!confirm('¿Quitar todas tus correcciones de respuestas?')) return;
    for (const id in S.q) { delete S.q[id].ans; delete S.q[id].ansTs; }
    save(true); render(); toast('Correcciones quitadas');
  },
  export: async () => {
    const { blob, name } = progressFile();
    const file = new File([blob], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'Progreso OPE Urgencias' }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    downloadBlob(blob, name);
  },
  download: () => {
    const { blob, name } = progressFile();
    downloadBlob(blob, name);
    toast('Guardado en Descargas');
  },
  reset: () => {
    if (!confirm('Se borrará todo tu progreso, notas, marcadas y correcciones de este dispositivo. No se puede deshacer. ¿Continuar?')) return;
    const settings = S.settings;
    localStorage.removeItem(STORE_KEY);
    S = load(); S.settings = settings; save(true); go('home'); toast('Progreso borrado');
  },
};

$app.addEventListener('click', e => {
  const z = e.target.closest('[data-zoom]');
  if (z) { const lb = document.getElementById('lightbox'); lb.querySelector('img').src = z.dataset.zoom; lb.hidden = false; return; }
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const fn = ACTIONS[el.dataset.act];
  if (fn) fn(el.dataset.arg);
});
document.getElementById('lightbox').addEventListener('click', e => { e.currentTarget.hidden = true; });

$app.addEventListener('input', e => {
  if (e.target.id === 'ansNum') {
    ansNum = String(e.target.value || '').replace(/\D/g, '').replace(/^0+/, '');
    document.getElementById('ansCard').innerHTML = ansCard();
    return;
  }
  if (e.target.id === 'q') {
    searchTerm = e.target.value;
    document.getElementById('results').innerHTML = searchResults();
  }
});
$app.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.set) {
    const lim = { goal: [1, 500], simGen: [0, 200], simEsp: [0, 450], simCases: [0, 10], simMin: [1, 600] }[t.dataset.set];
    let v = Math.round(+t.value || 0); v = Math.max(lim[0], Math.min(lim[1], v));
    S.settings[t.dataset.set] = v; t.value = v; save();
  }
  if (t.dataset.toggle) { S.settings[t.dataset.toggle] = t.checked; save(); }
  if (t.hasAttribute('data-import') && t.files[0]) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const obj = JSON.parse(reader.result);
        const st = obj.state || obj;
        if (!st || typeof st.q !== 'object') throw new Error('formato');
        if (!confirm('Se sustituirá el progreso de este dispositivo por el del archivo. ¿Continuar?')) return;
        localStorage.setItem(STORE_KEY, JSON.stringify(st));
        S = load(); save(true); go('home'); toast('Progreso importado');
      } catch (err) { alert('El archivo no es una copia de seguridad válida.'); }
    };
    reader.readAsText(t.files[0]);
  }
});

/* Teclado (por si se usa en ordenador): 1-4 / a-d responden, flechas navegan */
document.addEventListener('keydown', e => {
  if (view !== 'quiz' || !S.session || e.target.matches('input, textarea') || document.getElementById('sheet')) return;
  const ss = S.session, item = ss.items[ss.cur];
  const k = e.key.toLowerCase();
  const pos = '1234'.indexOf(k) >= 0 ? '1234'.indexOf(k) : 'abcd'.indexOf(k);
  if (pos >= 0 && k.length === 1) pick(item.order[pos]);
  else if (e.key === 'ArrowRight' || e.key === 'Enter') ACTIONS.next();
  else if (e.key === 'ArrowLeft') ACTIONS.prev();
});

document.addEventListener('visibilitychange', () => { if (document.hidden) save(true); });
window.addEventListener('pagehide', () => save(true));

render();
if (S.migrNotice) {
  alert(`Se han cargado las respuestas de las generales según los sindicatos.\n\nTus resultados de ${S.migrNotice} preguntas generales se habían medido con la respuesta provisional (a) y se han puesto a cero. Tus notas, marcas y correcciones se mantienen.`);
  delete S.migrNotice; save(true); render();
}
if (S.migrNoticeE) {
  alert(`Se han cargado las respuestas de las específicas según la bibliografía oficial.\n\nTus resultados de ${S.migrNoticeE} preguntas específicas se habían medido con la respuesta provisional (a) y se han puesto a cero. Tus notas, marcas y correcciones se mantienen.`);
  delete S.migrNoticeE; save(true); render();
}
})();
