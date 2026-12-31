/*
 * ngtime — салют на canvas.
 * Автономный модуль без зависимостей: window.NGTimeFireworks.launch(power).
 * power: "normal" (полночь в поясе) | "grand" (Киев) | "demo" (кнопка «Салют»).
 */
(function () {
  "use strict";

  const canvas = document.getElementById("fireworks");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  let reduced = reducedQuery.matches;

  const PALETTES = [
    ["#ffd166", "#ffe9a8", "#ff9f43", "#ffb347", "#ffffff"],
    ["#ff5ea8", "#ff9ecb", "#ffd166", "#ff7a7a", "#ffffff"],
    ["#4dd8ff", "#7ef0ff", "#9b8cff", "#a78bfa", "#ffffff"],
    ["#5ef2b2", "#4dd8ff", "#ffe9a8", "#7ef0ff", "#ffffff"],
    ["#ff7a7a", "#ffb347", "#ffd166", "#ff9f43", "#ffffff"],
    ["#a78bfa", "#f0abfc", "#ffd166", "#c4b5fd", "#ffffff"],
    ["#ffd93b", "#ffe9a8", "#3b82f6", "#7cc0ff", "#ffffff"],
  ];
  const GOLD_PALETTE = ["#ffd166", "#ffe9a8", "#ffb347", "#ff8fab", "#ffffff"];

  let W = 0;
  let H = 0;
  let DPR = 1;
  let scale = 1;

  /** @type {Array<any>} */
  let rockets = [];
  /** @type {Array<any>} */
  let sparks = [];
  /** @type {Array<any>} */
  let shows = [];
  let rafId = 0;
  let lastTime = 0;
  let running = false;

  const rand = (a, b) => a + Math.random() * (b - a);
  const randInt = (a, b) => Math.floor(rand(a, b + 1));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function resize() {
    W = window.innerWidth;
    H = window.innerHeight;
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    scale = clamp(Math.min(W, H) / 800, 0.62, 1.55);
  }

  function quality() {
    let q = W < 640 ? 0.72 : 1;
    if (reduced) q *= 0.55;
    return q;
  }

  function pickPalette(palette) {
    if (palette === "ua") {
      return Math.random() < 0.58 ? PALETTES[6] : GOLD_PALETTE;
    }
    if (palette === "gold") return GOLD_PALETTE;
    if (typeof palette === "number" && PALETTES[palette]) return PALETTES[palette];
    return PALETTES[randInt(0, PALETTES.length - 1)];
  }

  function addShow(count, interval, delay, big, palette) {
    const now = performance.now();
    shows.push({
      left: count,
      nextAt: now + delay * 1000,
      interval: interval * 1000,
      big: !!big,
      palette: palette == null ? null : palette,
    });
  }

  function launchRocket(show) {
    const big = show.big;
    const palette = pickPalette(show.palette);
    const startX = rand(W * 0.1, W * 0.9);
    const startY = H + 12;
    const targetY = rand(H * 0.14, H * 0.46);
    const g = rand(210, 270);
    const vy = -Math.sqrt(2 * g * (startY - targetY));
    const apexTime = Math.abs(vy) / g;
    const driftTo = rand(W * 0.5 - 90, W * 0.5 + 90);
    const vx = clamp((driftTo - startX) / Math.max(0.6, apexTime), -70, 70);

    rockets.push({
      x: startX,
      y: startY,
      px: startX,
      py: startY,
      vx,
      vy,
      g,
      palette,
      big,
      trailAcc: 0,
      life: 0,
    });
  }

  function addTrailSpark(r, dt) {
    r.trailAcc += dt;
    while (r.trailAcc > 0.016) {
      r.trailAcc -= 0.016;
      const life = rand(0.22, 0.5);
      sparks.push({
        x: r.x + rand(-1.4, 1.4),
        y: r.y + rand(0, 7),
        px: r.x,
        py: r.y,
        vx: rand(-16, 16),
        vy: rand(20, 70),
        g: 60,
        drag: 0.96,
        life,
        maxLife: life,
        size: rand(0.7, 1.5) * scale,
        color: Math.random() < 0.5 ? "#fff3d1" : r.palette[0],
        twinkle: 0,
        phase: 0,
      });
    }
  }

  function explode(r) {
    const q = quality();
    const shapeRoll = Math.random();
    const shape = shapeRoll < 0.2 ? "ring" : shapeRoll < 0.36 ? "willow" : "burst";
    const baseSpeed = (r.big ? 285 : 235) * scale * rand(0.88, 1.12);
    let count = Math.round((r.big ? 108 : 76) * q);
    if (shape === "ring") count = Math.round(count * 0.8);

    const p = r.palette;
    const c1 = p[randInt(0, p.length - 2)];
    const c2 = Math.random() < 0.45 ? p[randInt(0, p.length - 2)] : c1;
    const originX = clamp(r.x, 30, W - 30);
    const originY = Math.max(40, r.y);

    for (let i = 0; i < count; i++) {
      const angle = shape === "ring"
        ? (i / count) * Math.PI * 2 + rand(-0.035, 0.035)
        : rand(0, Math.PI * 2);
      let speed;
      if (shape === "ring") {
        speed = baseSpeed * rand(0.9, 1.04);
      } else if (shape === "willow") {
        speed = baseSpeed * rand(0.22, 0.78);
      } else {
        speed = baseSpeed * Math.pow(Math.random(), 0.55) * rand(0.55, 1);
      }
      const willow = shape === "willow";
      const life = willow ? rand(2.1, 3.0) : rand(1.0, 2.1);
      const color = Math.random() < 0.1 ? "#ffffff" : Math.random() < 0.5 ? c1 : c2;

      sparks.push({
        x: originX,
        y: originY,
        px: originX,
        py: originY,
        vx: Math.cos(angle) * speed + r.vx * 0.25,
        vy: Math.sin(angle) * speed + r.vy * 0.12,
        g: willow ? 150 : 92,
        drag: willow ? 0.975 : 0.985,
        life,
        maxLife: life,
        size: rand(1.2, 2.4) * scale,
        color,
        twinkle: Math.random() < 0.35 ? rand(0.5, 1) : 0,
        phase: rand(0, 6.28),
      });
    }

    // Небольшая яркая вспышка в центре разрыва
    const flashLife = 0.14;
    for (let i = 0; i < Math.round(10 * q); i++) {
      const a = rand(0, Math.PI * 2);
      const s = baseSpeed * 0.25;
      sparks.push({
        x: originX,
        y: originY,
        px: originX,
        py: originY,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s,
        g: 40,
        drag: 0.94,
        life: flashLife,
        maxLife: flashLife,
        size: rand(2, 3.6) * scale,
        color: "#ffffff",
        twinkle: 0,
        phase: 0,
      });
    }
  }

  function drawFrame(dt, now, tSec) {
    // Шлейфы: постепенно стираем старые кадры
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = "rgba(0,0,0,0.22)";
    ctx.fillRect(0, 0, W, H);

    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";

    // Запуск ракет по расписанию шоу
    for (let i = shows.length - 1; i >= 0; i--) {
      const show = shows[i];
      while (show.left > 0 && now >= show.nextAt) {
        launchRocket(show);
        show.left -= 1;
        show.nextAt += show.interval * rand(0.72, 1.28);
      }
      if (show.left <= 0) shows.splice(i, 1);
    }

    // Ракеты
    for (let i = rockets.length - 1; i >= 0; i--) {
      const r = rockets[i];
      r.px = r.x;
      r.py = r.y;
      r.vy += r.g * dt;
      r.x += r.vx * dt;
      r.y += r.vy * dt;
      r.life += dt;
      addTrailSpark(r, dt);

      if (r.vy >= -24) {
        explode(r);
        rockets.splice(i, 1);
        continue;
      }

      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = "#fff6dc";
      ctx.lineWidth = (r.big ? 2.6 : 2) * scale;
      ctx.beginPath();
      ctx.moveTo(r.px, r.py);
      ctx.lineTo(r.x, r.y);
      ctx.stroke();

      ctx.globalAlpha = 0.9;
      ctx.fillStyle = r.palette[0];
      ctx.beginPath();
      ctx.arc(r.x, r.y, (r.big ? 3.4 : 2.7) * scale, 0, Math.PI * 2);
      ctx.fill();
    }

    // Искры
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.life -= dt;
      if (s.life <= 0) {
        sparks.splice(i, 1);
        continue;
      }
      s.px = s.x;
      s.py = s.y;
      const drag = Math.pow(s.drag, dt * 60);
      s.vx *= drag;
      s.vy = s.vy * drag + s.g * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;

      const t = s.life / s.maxLife;
      let alpha = Math.min(1, t * 1.7);
      if (s.twinkle) {
        const flick = 0.55 + 0.45 * Math.sin(tSec * 26 + s.phase);
        alpha *= 1 - s.twinkle * (1 - flick) * 0.85;
      }
      if (alpha <= 0.01) continue;

      // длина хвоста зависит от скорости
      const tail = 0.045;
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.size * (0.45 + t * 0.75);
      ctx.beginPath();
      ctx.moveTo(s.x - s.vx * tail, s.y - s.vy * tail);
      ctx.lineTo(s.x, s.y);
      ctx.stroke();

      if (s.size > 1.8 * scale) {
        ctx.globalAlpha = alpha * 0.85;
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.size * 0.32, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.globalAlpha = 1;
  }

  function frame(now) {
    if (!running) return;
    const dt = Math.min(0.034, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    const tSec = now / 1000;

    drawFrame(dt, now, tSec);

    if (shows.length === 0 && rockets.length === 0 && sparks.length === 0) {
      running = false;
      rafId = 0;
      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, W, H);
      return;
    }
    rafId = requestAnimationFrame(frame);
  }

  function ensureRunning() {
    if (running) return;
    running = true;
    lastTime = performance.now();
    rafId = requestAnimationFrame(frame);
  }

  /**
   * Запустить салют.
   * @param {"normal"|"grand"|"demo"} [power]
   * @param {{palette?: string|number}} [options]
   */
  function launch(power, options) {
    if (!W || !H) resize();
    const opts = options || {};
    if (power === "grand") {
      addShow(8, 0.26, 0, true, "ua");
      addShow(8, 0.22, 1.25, false, "ua");
      addShow(7, 0.28, 2.65, true, "ua");
    } else if (power === "demo") {
      addShow(6, 0.25, 0, false, opts.palette != null ? opts.palette : "gold");
      addShow(5, 0.24, 1.35, true, opts.palette != null ? opts.palette : null);
    } else {
      addShow(randInt(6, 8), 0.26, 0, Math.random() < 0.35, opts.palette != null ? opts.palette : null);
    }
    ensureRunning();
  }

  function clear() {
    shows.length = 0;
    rockets.length = 0;
    sparks.length = 0;
  }

  resize();
  window.addEventListener("resize", resize, { passive: true });
  window.addEventListener("orientationchange", resize, { passive: true });
  if (reducedQuery.addEventListener) {
    reducedQuery.addEventListener("change", (e) => {
      reduced = e.matches;
    });
  }
  document.addEventListener("visibilitychange", () => {
    lastTime = performance.now();
  });

  window.NGTimeFireworks = {
    launch,
    clear,
    get active() {
      return running;
    },
  };
})();
