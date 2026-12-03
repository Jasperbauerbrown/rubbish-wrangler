// Photo/video slideshow: autoplay, crossfade, fullscreen, keyboard + swipe, expo (kiosk) mode.
// Images show for data-seconds (default 6); videos play to the end (or data-seconds, if set), muted.
// Only the current and next slides hold media, so long-running expo sessions stay light.
const IDLE_MS = 2500;      // hide controls + cursor after this long without input (fullscreen / expo)
const STALL_MS = 12000;    // skip a video that makes no progress for this long

export function mount(root) {
  const slides = [...root.querySelectorAll('.ss-slide')];
  const $ = (s) => root.querySelector(s);
  const playBtn = $('.ss-play'), fsBtn = $('.ss-fs'), count = $('.ss-count'), bar = $('.ss-progress span');
  const expo = root.dataset.mode === 'expo';
  const params = new URLSearchParams(location.search);
  const defaultSecs = parseFloat(params.get('s')) || parseFloat(root.dataset.seconds) || 6;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!slides.length) { root.classList.add('ss-none'); return; }
  if (slides.length === 1) root.classList.add('ss-single');

  let i = 0, playing = expo || !reduced, visible = false, started = false, fresh = true, timer = 0, t0 = 0, elapsed = 0, raf = 0, lastProgress = 0;
  const secsOf = (s) => parseFloat(s.dataset.seconds) || defaultSecs;
  const media = (s) => s.querySelector('video, img');

  function load(s, eager) {
    const m = media(s);
    if (m.dataset.loaded) return;
    m.dataset.loaded = '1';
    if (s.dataset.poster) { m.poster = s.dataset.poster; s.style.setProperty('--ss-bg', `url("${s.dataset.poster}")`); }
    else if (s.dataset.type === 'image') s.style.setProperty('--ss-bg', `url("${s.dataset.src}")`);
    if (m.tagName === 'VIDEO') { m.preload = eager ? 'auto' : 'metadata'; m.muted = true; }
    m.src = s.dataset.src;
  }
  function unload(s) {
    const m = media(s);
    if (m.tagName !== 'VIDEO' || !m.dataset.loaded) return;
    m.pause(); m.removeAttribute('src'); m.load(); delete m.dataset.loaded;
  }

  function show(n) {
    started = true;
    const prev = slides[i];
    i = (n + slides.length) % slides.length;
    const cur = slides[i];
    if (prev !== cur) { prev.classList.remove('on'); prev.setAttribute('aria-hidden', 'true'); const pm = media(prev); if (pm.tagName === 'VIDEO') pm.pause(); }
    cur.classList.add('on'); cur.removeAttribute('aria-hidden');
    load(cur, true);
    if (slides.length > 1) load(slides[(i + 1) % slides.length], false);
    // Free video buffers more than one slide away.
    slides.forEach((s, k) => { const d = Math.min(Math.abs(k - i), slides.length - Math.abs(k - i)); if (d > 1) unload(s); });
    count.textContent = `${i + 1} / ${slides.length}`;
    elapsed = 0; fresh = true; start();
  }

  function stop() { clearTimeout(timer); cancelAnimationFrame(raf); const m = media(slides[i]); if (m.tagName === 'VIDEO') m.pause(); }
  function start() {
    stop();
    const s = slides[i], m = media(s);
    if (!(playing && visible) || slides.length < 2) {
      bar.style.width = '0%';
      if (m.tagName === 'VIDEO' && visible && slides.length < 2) { m.loop = true; m.play().catch(() => {}); }
      return;
    }
    if (m.tagName === 'VIDEO') {
      if (fresh || m.ended) { if (m.currentTime) m.currentTime = 0; m._lastT = 0; }
      fresh = false;
      lastProgress = performance.now();
      m.play().catch(() => { timer = setTimeout(next, 3000); });
    }
    t0 = performance.now() - elapsed;
    tick();
  }
  function tick() {
    const s = slides[i], m = media(s), now = performance.now();
    let frac;
    if (m.tagName === 'VIDEO') {
      const cap = parseFloat(s.dataset.seconds);
      const dur = cap ? Math.min(cap, m.duration || cap) : m.duration;
      frac = dur ? m.currentTime / dur : 0;
      if (cap && m.currentTime >= cap) return next();
      if (!m.paused && m.currentTime > (m._lastT || 0)) { m._lastT = m.currentTime; lastProgress = now; }
      if (now - lastProgress > STALL_MS) return next();
    } else {
      elapsed = now - t0;
      frac = elapsed / (secsOf(s) * 1000);
      if (frac >= 1) return next();
    }
    bar.style.width = (Math.min(frac, 1) * 100).toFixed(2) + '%';
    raf = requestAnimationFrame(tick);
  }
  const next = () => show(i + 1), prev = () => show(i - 1);

  function setPlaying(p) {
    playing = p;
    playBtn.setAttribute('aria-label', p ? 'Pause slideshow' : 'Play slideshow');
    root.classList.toggle('ss-paused', !p);
    if (p) start(); else { stop(); if (media(slides[i]).tagName !== 'VIDEO') elapsed = performance.now() - t0; }
  }

  slides.forEach((s) => {
    const m = media(s);
    s.setAttribute('aria-hidden', 'true');
    if (m.tagName === 'VIDEO') {
      m.addEventListener('ended', () => { if (s === slides[i] && playing && slides.length > 1) next(); });
      m.addEventListener('error', () => { if (s === slides[i] && m.getAttribute('src')) timer = setTimeout(next, 1500); });
    } else {
      m.addEventListener('error', () => { if (s === slides[i]) timer = setTimeout(next, 1500); });
    }
  });

  // Fullscreen: real Fullscreen API where available, CSS fallback (iPhone Safari) otherwise.
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
  const isFs = () => fsEl() === root || root.classList.contains('ss-max');
  function toggleFs() {
    if (isFs()) {
      if (fsEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      root.classList.remove('ss-max'); syncFs();
    } else {
      const req = root.requestFullscreen || root.webkitRequestFullscreen;
      if (req) Promise.resolve(req.call(root)).catch(() => { root.classList.add('ss-max'); syncFs(); });
      else { root.classList.add('ss-max'); syncFs(); }
    }
  }
  function syncFs() {
    const fs = isFs();
    root.classList.toggle('ss-fs-on', fs);
    fsBtn.setAttribute('aria-label', fs ? 'Exit full screen' : 'Full screen');
    poke();
  }
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);

  // Auto-hide controls and cursor when idle (fullscreen or expo).
  let idleT = 0;
  function poke() {
    root.classList.remove('ss-idle'); clearTimeout(idleT);
    if (isFs() || expo) idleT = setTimeout(() => root.classList.add('ss-idle'), IDLE_MS);
  }
  root.addEventListener('pointermove', poke);

  playBtn.addEventListener('click', () => { setPlaying(!playing); poke(); });
  $('.ss-next').addEventListener('click', () => { next(); poke(); });
  $('.ss-prev').addEventListener('click', () => { prev(); poke(); });
  fsBtn.addEventListener('click', toggleFs);

  const keyTarget = expo ? document : root;
  keyTarget.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const k = e.key;
    if (k === 'ArrowRight') next();
    else if (k === 'ArrowLeft') prev();
    else if ((k === ' ' && !e.target.closest('button')) || k === 'k') setPlaying(!playing);
    else if (k === 'f' || k === 'F') toggleFs();
    else if (k === 'Escape' && root.classList.contains('ss-max')) toggleFs();
    else return;
    e.preventDefault(); poke();
  });

  // Swipe (touch) and tap-to-fullscreen in expo mode.
  let sx = null, sy = 0;
  const stage = $('.ss-stage');
  stage.addEventListener('pointerdown', (e) => { sx = e.clientX; sy = e.clientY; });
  stage.addEventListener('pointerup', (e) => {
    if (sx === null) return;
    const dx = e.clientX - sx, dy = e.clientY - sy; sx = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) { (dx < 0 ? next : prev)(); poke(); }
    else if (expo && !isFs() && Math.abs(dx) < 6 && Math.abs(dy) < 6) toggleFs();
  });

  // Only run while on screen and the tab is visible.
  function setVisible(v) {
    if (v === visible) return; visible = v;
    if (v && !started) { started = true; show(0); } else if (v) start(); else stop();
  }
  document.addEventListener('visibilitychange', () => setVisible(!document.hidden && (expo || onScreen)));
  let onScreen = expo;
  if (expo) setVisible(true);
  if (!expo) {
    new IntersectionObserver((ents) => { onScreen = ents.some((e) => e.isIntersecting); setVisible(onScreen && !document.hidden); },
      { threshold: 0.25 }).observe(root);
  }

  // Keep the expo monitor awake.
  if (expo && 'wakeLock' in navigator) {
    const lock = () => navigator.wakeLock.request('screen').catch(() => {});
    lock(); document.addEventListener('visibilitychange', () => { if (!document.hidden) lock(); });
  }

  setPlaying(playing);
  count.textContent = `1 / ${slides.length}`;
  if (expo) { root.focus({ preventScroll: true }); poke(); }
  root.__ss = { next, prev, show, setPlaying, get index() { return i; }, get playing() { return playing; } }; // for tests
}

document.querySelectorAll('[data-ss]').forEach(mount);
