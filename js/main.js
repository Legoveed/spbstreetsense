// Leaflet-based StreetSense game for Saint Petersburg

// DOM elements
const el = {
  current: document.getElementById('current-street'),
  score: document.getElementById('score'),
  streak: document.getElementById('streak'),
  lives: document.getElementById('lives'),
  timer: document.getElementById('timer'),
  remaining: document.getElementById('remaining'),
  message: document.getElementById('message'),
  progress: document.getElementById('progress'),
  progressFill: document.getElementById('progress-fill'),
  progressText: document.getElementById('progress-text'),
  levelSelect: document.getElementById('level-select'),
  modeSelect: document.getElementById('mode-select'),
  pauseBtn: document.getElementById('pause-btn'),
  contextToggle: document.getElementById('context-toggle'),
  soundToggle: document.getElementById('sound-toggle'),
  startBtn: document.getElementById('start-btn'),
  nextBtn: document.getElementById('next-btn'),
  skipBtn: document.getElementById('skip-btn'),
  hintBtn: document.getElementById('hint-btn'),
  modal: document.getElementById('modal'),
  summary: document.getElementById('summary'),
  restartBtn: document.getElementById('restart-btn'),
  closeModalBtn: document.getElementById('close-modal-btn')
};

// Map init
const canvasRenderer = L.canvas({ padding: 0.35 });
const map = L.map('map', {
  zoomControl: true,
  attributionControl: false,
  preferCanvas: true,
  zoomAnimation: true,
  fadeAnimation: true,
  markerZoomAnimation: true,
  renderer: canvasRenderer
}).setView([59.9386, 30.3141], 12);
// Defer heavy redraws during animated zoom for smoothness
map.on('zoomstart', () => { state.isZooming = true; });
map.on('zoomend', () => { state.isZooming = false; applyStreetsDataBasedOnZoom(); });

// Panes for draw order
const groundPane = map.createPane('groundPane');
groundPane.style.zIndex = 100;
const contextPane = map.createPane('contextPane');
contextPane.style.zIndex = 200;
const streetsPane = map.createPane('streetsPane');
streetsPane.style.zIndex = 300;

// Ground base fill under everything (recomputed per level)
let groundLayer = null;

// Street layers: high-detail and low-detail, we toggle them by zoom without re-adding data
let streetsLayerHigh = L.geoJSON(null, {
  filter: f => {
    const t = f.geometry && f.geometry.type;
    return t === 'LineString' || t === 'MultiLineString';
  },
  style: () => Object.assign({ smoothFactor: 1.1, lineCap: 'round', lineJoin: 'round' }, defaultLineStyle()),
  renderer: canvasRenderer,
  pane: 'streetsPane',
  interactive: true,
  updateWhenZooming: false,
  bubblingMouseEvents: false,
  onEachFeature
});

let streetsLayerLow = L.geoJSON(null, {
  filter: f => {
    const t = f.geometry && f.geometry.type;
    return t === 'LineString' || t === 'MultiLineString';
  },
  style: () => Object.assign({ smoothFactor: 1.8, lineCap: 'round', lineJoin: 'round' }, defaultLineStyleLowZoom()),
  renderer: canvasRenderer,
  pane: 'streetsPane',
  interactive: true,
  updateWhenZooming: false,
  bubblingMouseEvents: false,
  onEachFeature
});

let streetsLayer = streetsLayerHigh;
streetsLayer.addTo(map);

let contextGeoJsonLayer = L.geoJSON(null, {
  renderer: canvasRenderer,
  pane: 'contextPane',
  interactive: false,
  updateWhenZooming: false,
  bubblingMouseEvents: false,
  style: feature => {
    const kind = feature.properties && feature.properties.kind;
    if (kind === 'water') return { color: '#0b6bb5', weight: 1.4, opacity: 1.0, fillColor: '#0ea5ff', fillOpacity: 0.95, smoothFactor: 1.4 };
    if (kind === 'island') return { color: '#94a3b8', weight: 1.2, opacity: 0.9, fillOpacity: 0, smoothFactor: 1.4 };
    // parks/green
    return { color: '#166534', weight: 1.3, opacity: 0.95, fillColor: '#22c55e', fillOpacity: 0.9, smoothFactor: 1.4 };
  }
}).addTo(map);
const overlays = L.layerGroup().addTo(map);

// Game state
const state = {
  allFeatures: [],
  simpleFeatures: [],
  queue: [],
  current: null, // feature
  clickable: false,
  score: 0,
  streak: 0,
  lives: 3,
  answered: 0,
  correct: 0,
  usedHintThisRound: false,
  guessedNames: new Set(),
  levelKey: 'medium',
  modeKey: 'classic',
  scoreMultiplier: 1.2,
  bbox: { minLat: 59.85, minLon: 29.8, maxLat: 60.05, maxLon: 30.6 },
  isZooming: false,
  soundOn: true,
  audio: null
};
const MODES = {
  classic: {
    label: 'Классический',
    timer: 20,
    lives: (lvl) => lvl.lives,
    hintCost: 20,
    skipCost: 25,
    wrongPenalty: 50,
    bonus: (streak) => 100 + Math.min(10 * streak, 100)
  },
  time_attack: {
    label: 'На время',
    timer: 10,
    lives: (lvl) => lvl.lives,
    hintCost: 25,
    skipCost: 35,
    wrongPenalty: 60,
    bonus: (streak) => 120 + Math.min(12 * streak, 120)
  },
  survival: {
    label: 'Выживание',
    timer: 15,
    lives: () => 1,
    hintCost: 30,
    skipCost: 40,
    wrongPenalty: 100,
    bonus: (streak) => 150 + Math.min(20 * streak, 150)
  },
  zen: {
    label: 'Зен',
    timer: null,
    lives: () => Infinity,
    hintCost: 0,
    skipCost: 0,
    wrongPenalty: 0,
    bonus: () => 50
  },
  streak_rush: {
    label: 'Серия',
    timer: 15,
    lives: (lvl) => lvl.lives,
    hintCost: 25,
    skipCost: 35,
    wrongPenalty: 60,
    bonus: (streak) => 80 + streak * 50
  },
  hardcore: {
    label: 'Хардкор',
    timer: 12,
    lives: () => 1,
    hintCost: 40,
    skipCost: 50,
    wrongPenalty: 120,
    bonus: (streak) => 200 + streak * 60
  },
  daily: {
    label: 'Ежедневный',
    timer: 20,
    lives: (lvl) => lvl.lives,
    hintCost: 20,
    skipCost: 25,
    wrongPenalty: 50,
    bonus: (streak) => 100 + Math.min(10 * streak, 100),
    dailySeed: true
  },
  marathon: {
    label: 'Марафон',
    timer: 25,
    lives: (lvl) => lvl.lives + 2,
    hintCost: 15,
    skipCost: 20,
    wrongPenalty: 40,
    bonus: (streak) => 90 + Math.min(8 * streak, 80)
  }
};

const LEVELS = {
  easy: {
    label: 'Лёгкий',
    bbox: { minLat: 59.915, minLon: 30.22, maxLat: 59.98, maxLon: 30.38 }, // центр
    lives: 5,
    scoreMultiplier: 1.0
  },
  medium: {
    label: 'Средний',
    bbox: { minLat: 59.85, minLon: 29.8, maxLat: 60.05, maxLon: 30.6 }, // внутри КАД приблизительно
    lives: 3,
    scoreMultiplier: 1.2
  },
  hard: {
    label: 'Сложный',
    bbox: { minLat: 59.75, minLon: 29.5, maxLat: 60.2, maxLon: 30.8 }, // весь город и пригороды
    lives: 1,
    scoreMultiplier: 1.5
  }
};

// Styles
function defaultMarkerStyle() {
  return {
    radius: 7,
    color: 'rgba(255,255,255,0.8)',
    weight: 1,
    fillColor: '#3b82f6',
    fillOpacity: 0.9
  };
}

function defaultLineStyle() {
  return {
    color: '#8ecbff',
    weight: 2.1,
    opacity: 0.95
  };
}

function defaultLineStyleLowZoom() {
  return {
    color: '#b6e0ff',
    weight: 1.6,
    opacity: 0.9
  };
}

function highlightStyleGood(layer) {
  if (layer.getLatLng) {
    layer.setStyle({ fillColor: '#22c55e', color: 'white' });
  } else {
    layer.setStyle({ color: '#22c55e', weight: 4 });
  }
}

function highlightStyleBad(layer) {
  if (layer.getLatLng) {
    layer.setStyle({ fillColor: '#ef4444', color: 'white' });
  } else {
    layer.setStyle({ color: '#ef4444', weight: 4 });
  }
}

function applyGuessedStyle(layer) {
  layer.setStyle({ color: '#10b981', weight: 4, opacity: 0.95 });
}

function applyGuessedStylesToLayer(layerGroup) {
  const names = state.guessedNames || new Set();
  layerGroup.eachLayer(l => {
    const name = (l.feature?.properties?.name || '').trim();
    if (names.has(name)) applyGuessedStyle(l);
  });
}

function resetLayerStyle(layer) {
  const name = (layer.feature?.properties?.name || '').trim();
  if (state.guessedNames && state.guessedNames.has(name)) {
    applyGuessedStyle(layer);
    return;
  }
  layer.setStyle(defaultLineStyle());
}

// Feature binding
function onEachFeature(feature, layer) {
  // No names/labels before click
  layer.on('click', (e) => {
    const name = (feature.properties?.name || '').trim();
    if (name && state.guessedNames && state.guessedNames.has(name)) {
      const center = e && e.latlng ? e.latlng : getLayerCenter(layer);
      L.popup({ closeButton: false, autoClose: true })
        .setLatLng(center)
        .setContent(`<strong>${name}</strong>`)
        .openOn(map);
      return;
    }
    handleFeatureClick(feature, layer, e);
  });
}

// Load data
async function loadData() {
  try {
    beginProgress('Запрос к Overpass…', 5);
    let enriched = await tryFetchOverpass();
    if (enriched && enriched.features && enriched.features.length) {
      state.allFeatures = enriched.features;
    } else {
      updateProgress('Загрузка локальных данных…', 10);
      const resp = await fetchWithTimeout('data/streets.geojson', { timeoutMs: 7000 });
      const geo = await resp.json().catch(() => ({ features: [] }));
      if (!geo || !geo.features || !geo.features.length) {
        throw new Error('Нет данных об улицах');
      }
      state.allFeatures = normalizeLocalFeatures(geo.features);
      if (!state.allFeatures.length) throw new Error('Нет данных об улицах');
    }
    // Build simplified streets dataset for low-zoom performance
    updateProgress('Упрощаем улицы…', 40);
    state.simpleFeatures = simplifyFeaturesForZoom(state.allFeatures);
    updateProgress('Загружаем контекст (вода, острова, парки)…', 60);
    await loadContextLayers();
    streetsLayer.clearLayers();
    updateProgress('Отрисовка улиц…', 85);
    applyStreetsDataBasedOnZoom();
    fitToData();
    endProgress('Готово');
  } catch (e) {
    console.warn('Primary load failed', e);
    try {
      updateProgress('Резервная загрузка…', 10);
      const resp = await fetchWithTimeout('data/streets.geojson', { timeoutMs: 7000 });
      const geo = await resp.json().catch(() => ({ features: [] }));
      state.allFeatures = normalizeLocalFeatures(geo.features || []);
      if (!state.allFeatures.length) throw new Error('Fallback empty');
      updateProgress('Отрисовка улиц…', 85);
      streetsLayer.clearLayers();
      applyStreetsDataBasedOnZoom();
      fitToData();
    } catch (e2) {
      showMessage('error', 'Не удалось загрузить данные улиц. Проверьте сервер/файл data/streets.geojson.');
      console.error(e2);
    } finally {
      endProgress();
    }
  }
}

function normalizeLocalFeatures(features) {
  const out = [];
  for (const f of features || []) {
    const name = f.properties && f.properties.name;
    if (!name) continue;
    const t = f.geometry && f.geometry.type;
    if (t === 'LineString' || t === 'MultiLineString') { out.push(f); continue; }
    if (t === 'Point') {
      // Convert points to a tiny segment for playability
      const [lon, lat] = f.geometry.coordinates;
      const delta = 0.0004;
      out.push({ type: 'Feature', properties: { name }, geometry: { type: 'LineString', coordinates: [[lon - delta, lat - delta], [lon + delta, lat + delta]] } });
    }
  }
  return out;
}

function fitToData() {
  try {
    const b = streetsLayer.getBounds();
    if (b.isValid()) map.fitBounds(b.pad(0.15));
  } catch (_) {
    // ignore
  }
}

// Game controls
function startGame() {
  resetGameState();
  // Apply level settings
  const lvl = LEVELS[state.levelKey] || LEVELS.medium;
  const mode = MODES[state.modeKey] || MODES.classic;
  state.lives = Number.isFinite(mode.lives(lvl)) ? mode.lives(lvl) : 9999;
  state.scoreMultiplier = lvl.scoreMultiplier;
  state.hintCost = mode.hintCost;
  state.skipCost = mode.skipCost;
  state.wrongPenalty = mode.wrongPenalty;
  state.timerPerRound = mode.timer;
  state.bonusFunc = mode.bonus;
  state.queue = shuffle([...state.allFeatures]);
  if (!state.queue.length) {
    showMessage('error', 'Нет улиц для игры.');
    return;
  }
  setButtons({ start: true, next: false, skip: true, hint: true, enable: true });
  pickNext();
}

function resetGameState() {
  state.score = 0;
  state.streak = 0;
  state.lives = 3;
  state.answered = 0;
  state.correct = 0;
  state.usedHintThisRound = false;
  state.current = null;
  overlays.clearLayers();
  streetsLayer.eachLayer(resetLayerStyle);
  renderStats();
  showMessage('warn', 'Кликните по нужной улице на карте.');
}

function pickNext() {
  state.usedHintThisRound = false;
  overlays.clearLayers();
  streetsLayer.eachLayer(resetLayerStyle);
  if (state.queue.length === 0) {
    endGame();
    return;
  }
  state.current = state.queue.shift();
  el.current.textContent = state.current.properties.name;
  updateRemaining();
  if (state.timerPerRound != null) startRoundTimer(); else setTimerUI('—');
  state.clickable = true;
  setButtons({ next: false, skip: true, hint: true, enable: true });
}

function handleFeatureClick(feature, layer, e) {
  if (!state.clickable || !state.current) return;

  state.clickable = false;
  const isCorrect = sameStreet(feature, state.current);
  state.answered += 1;

  // Show clicked street name as popup
  try {
    const center = e && e.latlng ? e.latlng : getLayerCenter(layer);
    L.popup({ closeButton: false, autoClose: true })
      .setLatLng(center)
      .setContent(`<strong>${feature.properties?.name || 'Без названия'}</strong>`)
      .openOn(map);
  } catch (_) {}

  if (isCorrect) {
    state.streak += 1;
    const base = state.bonusFunc ? state.bonusFunc(state.streak) : (100 + Math.min(10 * state.streak, 100));
    const gained = Math.round(base * (state.scoreMultiplier || 1));
    if (!state.usedHintThisRound) state.score += gained; else state.score += Math.floor(gained * 0.5);
    state.correct += 1;
    highlightStyleGood(layer);
    showMessage('success', `Верно! +${state.usedHintThisRound ? '≈' : ''}${gained}${state.usedHintThisRound ? ' (с подсказкой)' : ''}`);
    const name = (feature.properties?.name || '').trim();
    if (name) state.guessedNames.add(name);
    sfxCorrect();
            } else {
    state.streak = 0;
    state.lives -= 1;
    state.score = state.score - (state.wrongPenalty || 50);
    highlightStyleBad(layer);
    flashCorrectTarget();
    showMessage('error', `Неверно! −${state.wrongPenalty || 50} очков`);
    sfxWrong();
  }

  renderStats();
  stopTimer();

  if (state.lives <= 0) {
    setTimeout(endGame, 600);
    return;
  }

  setTimeout(() => {
    pickNext();
  }, 650);
}

function flashCorrectTarget() {
  try {
    let targetLayer = null;
    streetsLayer.eachLayer(l => {
      if (sameStreet(l.feature, state.current)) targetLayer = l;
    });
    if (!targetLayer) return;
    const center = getLayerCenter(targetLayer);
    const circle = L.circle(center, { radius: 120, color: '#f59e0b', weight: 2, fillOpacity: 0.08 });
    overlays.addLayer(circle);
    setTimeout(() => overlays.removeLayer(circle), 1200);
  } catch (_) {}
}

function hint() {
  if (!state.current || !state.clickable) return;
  const cost = state.hintCost ?? 20;
  if (state.score < cost) {
    showMessage('warn', `Недостаточно очков для подсказки. (нужно ${cost})`);
    return;
  }
  state.score -= cost;
  state.usedHintThisRound = true;
  const where = approximateAreaOfCurrent();
  overlays.addLayer(where);
  showMessage('warn', `Подсказка: область подсвечена. −${cost} очков`);
  renderStats();
  setTimeout(() => overlays.removeLayer(where), 3000);
  sfxHint();
}

function skip() {
  if (!state.current || !state.clickable) return;
  state.clickable = false;
  state.streak = 0;
  const cost = state.skipCost ?? 25;
  state.score = state.score - cost;
  showMessage('warn', `Пропуск: −${cost} очков`);
  renderStats();
  stopTimer();
  setTimeout(() => pickNext(), 400);
  sfxSkip();
}

function endGame() {
  setButtons({ enable: false });
  const total = state.answered;
  const correct = state.correct;
  const accuracy = total ? Math.round((correct / total) * 100) : 0;
  el.summary.textContent = `Очки: ${state.score}. Верных ответов: ${correct}/${total} (${accuracy}%).`;
  // Ensure modal is above the map
  setTimeout(() => el.modal.classList.remove('hidden'), 10);
  stopTimer();
  // Save high score
  try {
    const best = Number(localStorage.getItem('ss_best') || 0);
    if (state.score > best) localStorage.setItem('ss_best', String(state.score));
  } catch (_) {}
}

function closeModal() { el.modal.classList.add('hidden'); }

// Helpers
function setButtons(opts) {
  const enable = opts.enable !== false;
  if (opts.start !== undefined) el.startBtn.disabled = !opts.start ? true : false;
  if (opts.next !== undefined) el.nextBtn.disabled = !opts.next;
  if (opts.skip !== undefined) el.skipBtn.disabled = !opts.skip;
  if (opts.hint !== undefined) el.hintBtn.disabled = !opts.hint;
  if (enable) return;
  el.startBtn.disabled = false;
  el.nextBtn.disabled = true;
  el.skipBtn.disabled = true;
  el.hintBtn.disabled = true;
}

function renderStats() {
  el.score.textContent = state.score;
  el.streak.textContent = state.streak;
  el.lives.textContent = '❤'.repeat(state.lives) + (state.lives < 3 ? ' '.repeat(0) : '');
}

function showMessage(kind, text) {
  el.message.className = 'message ' + (kind || '');
  el.message.textContent = text || '';
}

// Progress UI
function beginProgress(text, percent) {
  if (el.progress) el.progress.classList.remove('hidden');
  updateProgress(text, percent ?? 0);
}
function updateProgress(text, percent) {
  if (typeof text === 'string' && el.progressText) el.progressText.textContent = text;
  if (typeof percent === 'number' && el.progressFill) el.progressFill.style.width = Math.max(0, Math.min(100, percent)) + '%';
}
function endProgress(finalText) {
  if (finalText) updateProgress(finalText, 100);
  setTimeout(() => { if (el.progress) el.progress.classList.add('hidden'); if (el.progressFill) el.progressFill.style.width = '0%'; }, 400);
}

// Timer & UI helpers
function updateRemaining() {
  try { el.remaining.textContent = String(state.queue.length); } catch (_) {}
}
function setTimerUI(val) { try { el.timer.textContent = String(val); } catch (_) {} }
function startRoundTimer() {
  stopTimer();
  state.timeLeft = 20;
  setTimerUI(state.timeLeft);
  state.timerId = setInterval(() => {
    if (state.paused) return;
    state.timeLeft -= 1;
    setTimerUI(state.timeLeft);
    if (state.timeLeft <= 3 && state.timeLeft > 0) sfxTick();
    if (state.timeLeft <= 0) {
      stopTimer();
      // Auto-fail the round
      if (state.current && state.clickable) {
        state.clickable = false;
        state.streak = 0;
        state.lives -= 1;
        state.score = state.score - (state.wrongPenalty || 50);
        renderStats();
        showMessage('error', `Время вышло! −${state.wrongPenalty || 50} очков`);
        if (state.lives <= 0) { endGame(); return; }
        setTimeout(() => pickNext(), 400);
      }
    }
  }, 1000);
}
function stopTimer() { if (state.timerId) { clearInterval(state.timerId); state.timerId = null; setTimerUI('—'); } }

// Overpass enrichment
async function tryFetchOverpass() {
  try {
    showMessage('warn', 'Загружаем полный список улиц…');
    const bbox = LEVELS[state.levelKey]?.bbox || state.bbox;
    updateProgress('Разбиваем область на части…', 8);
    const features = await fetchOverpassChunked(bbox, 5);
    if (!features || !features.length) throw new Error('Empty from Overpass');
    updateProgress('Агрегация по улицам…', 70);
    const grouped = groupByNameToMultiLine(features, (p) => updateProgress('Агрегация по улицам…', 70 + Math.round(p * 20)));
    return { type: 'FeatureCollection', features: grouped };
  } catch (e) {
    console.warn('Overpass fetch failed', e);
    showMessage('warn', 'Не удалось загрузить расширенные данные улиц. Используем локальные.');
    return null;
  }
}

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.openstreetmap.ru/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter'
];

async function fetchOverpassChunked(bbox, grid = 4) {
  const lats = linspace(bbox.minLat, bbox.maxLat, grid);
  const lons = linspace(bbox.minLon, bbox.maxLon, grid);
  const allFeatures = [];
  let tileIdx = 0;
  const totalTiles = (lats.length - 1) * (lons.length - 1);
  for (let i = 0; i < lats.length - 1; i++) {
    for (let j = 0; j < lons.length - 1; j++) {
      tileIdx += 1;
      const tb = { minLat: lats[i], minLon: lons[j], maxLat: lats[i + 1], maxLon: lons[j + 1] };
      updateProgress(`Часть ${tileIdx}/${totalTiles}…`, 10 + Math.round((tileIdx / totalTiles) * 55));
      const tileGJ = await fetchOverpassTile(tb).catch(() => null);
      if (!tileGJ) continue;
      const features = overpassToGeoJSON(tileGJ).features;
      // filter to bbox (paranoid) and named
      for (const f of features) {
        if (!f.properties || !f.properties.name) continue;
        if (!geometryWithinBbox(f.geometry, tb)) continue;
        allFeatures.push(f);
      }
    }
  }
  return allFeatures;
}

async function fetchOverpassTile(b, timeoutMs = 10000) {
  const query = `
    [out:json][timeout:60];
    (
      way["highway"]["name"](${b.minLat},${b.minLon},${b.maxLat},${b.maxLon});
    );
    out body; >; out skel qt;
  `;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let resp = null;
  for (const url of OVERPASS_ENDPOINTS) {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, body: 'data=' + encodeURIComponent(query), signal: controller.signal });
      if (r && r.ok) { resp = r; break; }
    } catch (_) { /* try next endpoint */ }
  }
  clearTimeout(timer);
  if (!resp || !resp.ok) throw new Error('Tile fetch failed');
  return resp.json();
}

function linspace(a, b, n) {
  const arr = [];
  const step = (b - a) / n;
  for (let i = 0; i <= n; i++) arr.push(a + step * i);
  return arr;
}

function overpassToGeoJSON(overpassJson, onProgress) {
  const nodes = new Map();
  const ways = [];
  for (const el of overpassJson.elements || []) {
    if (el.type === 'node') nodes.set(el.id, [el.lon, el.lat]);
    else if (el.type === 'way') ways.push(el);
  }
  const features = [];
  const total = ways.length || 1;
  for (let i = 0; i < ways.length; i += 1) {
    const w = ways[i];
    const coords = [];
    for (const nid of w.nodes || []) {
      const n = nodes.get(nid);
      if (n) coords.push(n);
    }
    if (coords.length >= 2 && w.tags && w.tags.name) {
      features.push({
        type: 'Feature',
        properties: { name: w.tags.name, highway: w.tags.highway || null },
        geometry: { type: 'LineString', coordinates: coords }
      });
    }
    if (onProgress && i % 50 === 0) onProgress(i / total);
  }
  return { type: 'FeatureCollection', features };
}

// Context layers: water (rivers, canals), parks/green areas, landmass
async function loadContextLayers() {
  try {
    const bb = LEVELS[state.levelKey]?.bbox || state.bbox;
    const bbox = [bb.minLat, bb.minLon, bb.maxLat, bb.maxLon];
    const query = `
      [out:json][timeout:25];
      (
        relation["type"="multipolygon"]["landuse"~"residential|industrial|commercial|retail|construction|brownfield"](${bbox.join(',')});
        way["landuse"~"residential|industrial|commercial|retail|construction|brownfield"](${bbox.join(',')});
        relation["type"="multipolygon"]["natural"="water"](${bbox.join(',')});
        way["natural"="water"](${bbox.join(',')});
        way["waterway"~"river|canal"](${bbox.join(',')});
        way["natural"="coastline"](${bbox.join(',')});
        relation["type"="multipolygon"]["place"="island"](${bbox.join(',')});
        way["place"="island"](${bbox.join(',')});
        relation["leisure"="park"](${bbox.join(',')});
        way["leisure"="park"](${bbox.join(',')});
        relation["landuse"~"grass|forest|recreation_ground|cemetery"](${bbox.join(',')});
      );
      out body; >; out skel qt;
    `;
    const ctxEndpoints = [
      'https://overpass-api.de/api/interpreter',
      'https://overpass.openstreetmap.ru/api/interpreter',
      'https://overpass.kumi.systems/api/interpreter'
    ];
    let resp = null;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);
    for (const url of ctxEndpoints) {
      try {
        const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, body: 'data=' + encodeURIComponent(query), signal: controller.signal });
        if (r && r.ok) { resp = r; break; }
      } catch (_) {}
    }
    clearTimeout(timeoutId);
    if (!resp || !resp.ok) throw new Error('Context HTTP error');
    const data = await resp.json().catch(() => null);
    if (!data) throw new Error('Context invalid JSON');
    const geojson = osmToPolylinesAndPolygons(data);
    // Build ground layer fill
    if (groundLayer) { map.removeLayer(groundLayer); groundLayer = null; }
    const groundFc = { type: 'FeatureCollection', features: geojson.features.filter(f => f.properties.kind === 'ground') };
    groundLayer = L.geoJSON(groundFc, {
      renderer: canvasRenderer,
      pane: 'groundPane',
      interactive: false,
      style: { color: '#334155', weight: 0, opacity: 0, fillColor: '#0f172a', fillOpacity: 1 }
    }).addTo(map);

    // Context on top of ground
    const contextFc = { type: 'FeatureCollection', features: geojson.features.filter(f => f.properties.kind !== 'ground') };
    contextGeoJsonLayer.clearLayers();
    contextGeoJsonLayer.addData(contextFc);
  } catch (e) {
    console.warn('Context layer failed', e);
  }
}

// Fetch with timeout helper
function fetchWithTimeout(resource, options = {}) {
  const { timeoutMs = 8000, ...rest } = options;
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(resource, { ...rest, signal: controller.signal }).finally(() => clearTimeout(id));
}

function osmToPolylinesAndPolygons(overpassJson) {
  const nodes = new Map();
  const ways = new Map();
  const rels = [];
  for (const el of overpassJson.elements || []) {
    if (el.type === 'node') nodes.set(el.id, [el.lon, el.lat]);
    else if (el.type === 'way') ways.set(el.id, el);
    else if (el.type === 'relation') rels.push(el);
  }
  const features = [];
  // Ground (residential/commercial/etc.) polygons for base fill
  for (const w of ways.values()) {
    const t = w.tags || {};
    if (/residential|industrial|commercial|retail|construction|brownfield/.test(t.landuse || '')) {
      const coords = wayToCoords(w);
      if (coords.length >= 4) {
        features.push({ type: 'Feature', properties: { kind: 'ground' }, geometry: { type: 'Polygon', coordinates: [coords] } });
      }
    }
  }
  for (const r of rels) {
    const t = r.tags || {};
    if (t.type === 'multipolygon' && /residential|industrial|commercial|retail|construction|brownfield/.test(t.landuse || '')) {
      const outer = [];
      for (const m of r.members || []) {
        if (m.type === 'way') {
          const w = ways.get(m.ref);
          if (!w) continue;
          const coords = wayToCoords(w);
          if (coords.length >= 4) outer.push(coords);
        }
      }
      if (outer.length) {
        features.push({ type: 'Feature', properties: { kind: 'ground' }, geometry: { type: 'Polygon', coordinates: outer } });
      }
    }
  }
  function wayToCoords(w) {
    const coords = [];
    for (const nid of w.nodes || []) { const n = nodes.get(nid); if (n) coords.push(n); }
    return coords;
  }
  // Ways (water lines, park outlines)
  for (const w of ways.values()) {
    const t = w.tags || {};
    if (t.natural === 'water' || t.waterway || t.natural === 'coastline' || t.place === 'island' || t.leisure === 'park' || /grass|forest|recreation_ground|cemetery/.test(t.landuse || '')) {
      const coords = wayToCoords(w);
      if (coords.length >= 2) {
        const isClosed = coords.length >= 4 && coords[0][0] === coords[coords.length - 1][0] && coords[0][1] === coords[coords.length - 1][1];
        const geomType = isClosed ? 'Polygon' : 'LineString';
        const geometry = geomType === 'Polygon' ? { type: 'Polygon', coordinates: [coords] } : { type: 'LineString', coordinates: coords };
        let kind = 'park';
        if (t.place === 'island') kind = 'island';
        else if (t.waterway || t.natural === 'water' || t.natural === 'coastline') kind = 'water';
        features.push({ type: 'Feature', properties: { kind }, geometry });
      }
    }
  }
  // Simple relations (multipolygons)
  for (const r of rels) {
    const t = r.tags || {};
    if (t.type === 'multipolygon' && (t.natural === 'water' || t.place === 'island' || t.leisure === 'park' || /grass|forest|recreation_ground|cemetery/.test(t.landuse || ''))) {
      const outer = [];
      for (const m of r.members || []) {
        if (m.type === 'way') {
          const w = ways.get(m.ref);
          if (!w) continue;
          const coords = wayToCoords(w);
          if (coords.length >= 4) outer.push(coords);
        }
      }
      if (outer.length) {
        let kind = 'park';
        if (t.place === 'island') kind = 'island';
        else if (t.natural === 'water') kind = 'water';
        features.push({ type: 'Feature', properties: { kind }, geometry: { type: 'Polygon', coordinates: outer } });
      }
    }
  }
  return { type: 'FeatureCollection', features };
}

function groupByNameToMultiLine(features, onProgress) {
  const byName = new Map();
  const total = features.length || 1;
  features.forEach((f, idx) => {
    const name = (f.properties?.name || '').trim();
    if (!name) return;
    const coords = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates;
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(...coords);
    if (onProgress && idx % 200 === 0) onProgress(idx / total);
  });
  const merged = [];
  for (const [name, lines] of byName.entries()) {
    if (!lines || !lines.length) continue;
    if (lines.length === 1) {
      merged.push({ type: 'Feature', properties: { name }, geometry: { type: 'LineString', coordinates: lines[0] } });
    } else {
      merged.push({ type: 'Feature', properties: { name }, geometry: { type: 'MultiLineString', coordinates: lines } });
    }
  }
  if (onProgress) onProgress(1);
  return merged;
}

function geometryWithinBbox(geometry, bbox) {
  try {
    if (geometry.type === 'LineString') {
      return geometry.coordinates.some(([lon, lat]) => lat >= bbox.minLat && lat <= bbox.maxLat && lon >= bbox.minLon && lon <= bbox.maxLon);
    }
    if (geometry.type === 'Point') {
      const [lon, lat] = geometry.coordinates;
      return lat >= bbox.minLat && lat <= bbox.maxLat && lon >= bbox.minLon && lon <= bbox.maxLon;
    }
    if (geometry.type === 'MultiLineString') {
      return geometry.coordinates.some(line => line.some(([lon, lat]) => lat >= bbox.minLat && lat <= bbox.maxLat && lon >= bbox.minLon && lon <= bbox.maxLon));
    }
  } catch (_) {}
  return true;
}

function mergeFeatureCollections(localFeatures, enrichedFeatures) {
  const names = new Set(localFeatures.map(f => (f.properties?.name || '').trim()));
  const merged = [...localFeatures];
  for (const f of enrichedFeatures) {
    const name = (f.properties?.name || '').trim();
    if (!name || names.has(name)) continue;
    merged.push(f);
    names.add(name);
  }
  return merged;
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function sameStreet(a, b) {
  return (a?.properties?.name || '').trim() === (b?.properties?.name || '').trim();
}

function getLayerCenter(layer) {
  try {
    if (layer.getLatLng) return layer.getLatLng();
    if (layer.getBounds) return layer.getBounds().getCenter();
  } catch (_) {}
  return map.getCenter();
}

function approximateAreaOfCurrent() {
  const layer = findLayerByFeature(state.current);
  const center = getLayerCenter(layer);
  const radius = layer && layer.getBounds ? Math.max(layer.getBounds().getNorthEast().distanceTo(layer.getBounds().getSouthWest()) * 0.25, 150) : 250;
  return L.circle(center, { radius, color: '#f59e0b', weight: 2, fillOpacity: 0.08 });
}

function findLayerByFeature(feature) {
  let found = null;
  streetsLayer.eachLayer(l => {
    if (l.feature === feature) found = l;
  });
  return found;
}

// Events
el.startBtn.addEventListener('click', () => {
  startGame();
});

el.nextBtn.addEventListener('click', () => {
  if (!state.current) return;
  pickNext();
});

el.skipBtn.addEventListener('click', skip);
el.hintBtn.addEventListener('click', hint);
el.restartBtn.addEventListener('click', () => { closeModal(); startGame(); });
el.closeModalBtn.addEventListener('click', closeModal);
el.levelSelect && el.levelSelect.addEventListener('change', async (e) => {
  state.levelKey = e.target.value;
  beginProgress('Перестраиваем карту под уровень…', 5);
  // Reload everything for the new bbox
  try {
    await loadData();
    // Reset game state for new level
    resetGameState();
    const lvl = LEVELS[state.levelKey] || LEVELS.medium;
    state.lives = lvl.lives;
    state.scoreMultiplier = lvl.scoreMultiplier;
    renderStats();
    showMessage('warn', 'Нажмите «Начать игру», чтобы приступить.');
  } finally {
    endProgress('Готово');
  }
});
el.modeSelect && el.modeSelect.addEventListener('change', () => {
  state.modeKey = el.modeSelect.value;
  showMessage('warn', 'Режим изменён. Нажмите «Начать игру».');
});
el.soundToggle && el.soundToggle.addEventListener('change', () => {
  state.soundOn = !!el.soundToggle.checked;
});
el.pauseBtn && el.pauseBtn.addEventListener('click', () => {
  state.paused = !state.paused;
  el.pauseBtn.textContent = state.paused ? 'Продолжить' : 'Пауза';
  showMessage(state.paused ? 'warn' : '', state.paused ? 'Пауза' : '');
});
el.contextToggle && el.contextToggle.addEventListener('change', (e) => {
  if (e.target.checked) {
    map.addLayer(contextGeoJsonLayer);
  } else {
    map.removeLayer(contextGeoJsonLayer);
  }
});

window.addEventListener('keydown', (e) => {
  if (e.key === ' ') { e.preventDefault(); el.pauseBtn && el.pauseBtn.click(); }
  if (e.key.toLowerCase() === 's') { e.preventDefault(); el.skipBtn && !el.skipBtn.disabled && el.skipBtn.click(); }
  if (e.key.toLowerCase() === 'h') { e.preventDefault(); el.hintBtn && !el.hintBtn.disabled && el.hintBtn.click(); }
  if (e.key.toLowerCase() === 'n') { e.preventDefault(); el.nextBtn && !el.nextBtn.disabled && el.nextBtn.click(); }
});

// Dynamic streets simplification
function simplifyFeaturesForZoom(features) {
  const simplified = [];
  for (const f of features) {
    const name = f.properties?.name;
    const t = f.geometry?.type;
    if (!name || !t) continue;
    if (t === 'LineString') {
      const coords = f.geometry.coordinates;
      const step = coords.length > 600 ? 6 : coords.length > 300 ? 4 : 3;
      const thinned = thinLineByStep(coords, step);
      simplified.push({ type: 'Feature', properties: { name }, geometry: { type: 'LineString', coordinates: thinned } });
    } else if (t === 'MultiLineString') {
      const lines = [];
      for (const line of f.geometry.coordinates) {
        const step = line.length > 600 ? 6 : line.length > 300 ? 4 : 3;
        lines.push(thinLineByStep(line, step));
      }
      simplified.push({ type: 'Feature', properties: { name }, geometry: { type: 'MultiLineString', coordinates: lines } });
    }
  }
  return simplified;
}
function thinLineByStep(coords, step) {
  const out = [];
  for (let i = 0; i < coords.length; i += 1) {
    if (i === 0 || i === coords.length - 1 || i % step === 0) out.push(coords[i]);
  }
  return out;
}
function applyStreetsDataBasedOnZoom() {
  const z = map.getZoom();
  streetsLayer.clearLayers();
  const features = (z <= 12 ? state.simpleFeatures : state.allFeatures) || state.allFeatures;
  streetsLayer.addData(features);
  applyGuessedStylesToLayer(streetsLayer);
}
map.on('zoomend', () => {
  applyStreetsDataBasedOnZoom();
});

// Bootstrap
(async function init() {
  try {
    beginProgress('Загрузка…', 1);
    addTemporaryBaseGround();
    await loadData();
  } finally {
    endProgress('Готово');
  }
  renderStats();
  setButtons({ start: true, next: false, skip: false, hint: false, enable: false });
  showMessage('warn', 'Нажмите «Начать игру», чтобы приступить.');
  initAudio();
})();

function addTemporaryBaseGround() {
  try {
    const bb = LEVELS[state.levelKey]?.bbox || state.bbox;
    const rect = [
      [bb.minLat, bb.minLon],
      [bb.minLat, bb.maxLon],
      [bb.maxLat, bb.maxLon],
      [bb.maxLat, bb.minLon],
      [bb.minLat, bb.minLon]
    ];
    if (groundLayer) { map.removeLayer(groundLayer); groundLayer = null; }
    groundLayer = L.polygon(rect, { pane: 'groundPane', color: '#334155', weight: 0, fillColor: '#0f172a', fillOpacity: 1, interactive: false }).addTo(map);
  } catch (_) {}
}

function initAudio() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    state.audio = { ctx };
  } catch (e) {
    console.warn('Audio not available', e);
    state.soundOn = false;
    if (el.soundToggle) el.soundToggle.checked = false;
  }
}

function playBeep(freq = 880, durationMs = 120, type = 'sine', gain = 0.03) {
  if (!state.soundOn || !state.audio || !state.audio.ctx) return;
  const ctx = state.audio.ctx;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ctx.currentTime);
  g.gain.value = gain;
  osc.connect(g);
  g.connect(ctx.destination);
  const now = ctx.currentTime;
  osc.start(now);
  g.gain.setTargetAtTime(0, now + durationMs / 1000 * 0.7, 0.05);
  osc.stop(now + durationMs / 1000);
}

function sfxCorrect() { playBeep(880, 140, 'triangle', 0.05); }
function sfxWrong() { playBeep(220, 220, 'sawtooth', 0.04); }
function sfxHint() { playBeep(660, 120, 'sine', 0.03); }
function sfxSkip() { playBeep(300, 120, 'square', 0.03); }
function sfxTick() { playBeep(1200, 40, 'square', 0.02); }