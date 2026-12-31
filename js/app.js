/*
 * ngtime — логика новогодней волны.
 * Всё время считается через Intl/IANA прямо в браузере.
 *
 * Демо-режим для проверки: откройте сайт с ?at=2026-12-31T22:00:05Z — часы
 * начнут отсчёт с указанного момента (удобно посмотреть салют в Киеве заранее).
 */
(function () {
  "use strict";

  // ───────────── Необязательная «машина времени» через ?at=... ─────────────
  (function applyTimeShift() {
    try {
      const at = new URLSearchParams(window.location.search).get("at");
      if (!at) return;
      const parsed = Date.parse(at);
      if (!Number.isFinite(parsed)) return;
      const realNow = Date.now.bind(Date);
      const shift = parsed - realNow();
      Date.now = function () {
        return realNow() + shift;
      };
    } catch (_) {
      /* ignore */
    }
  })();

  // ───────────── Константы и DOM ─────────────
  const KYIV_TZ = "Europe/Kyiv";
  const KYIV_KEY = "ua";
  const HOUR_MS = 3600000;
  const OFFSET_MAX = 14; // UTC+14 — первая полночь
  const OFFSET_MIN = -12; // UTC−12 — последняя
  const OFFSET_SPAN = OFFSET_MAX - OFFSET_MIN; // 26 часов
  const WAVE_LENGTH_H = 26; // полночь идёт от +14 до −12 ровно 26 часов
  const WAVE_START_OFFSET_H = 10; // 31 декабря, 10:00 UTC — полночь в UTC+14
  const AXIS_OFFSETS = [14, 12, 10, 8, 6, 4, 2, 0, -2, -4, -6, -8, -10, -12];
  const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const els = {};

  // ───────────── Состояние ─────────────
  const state = {
    builtYear: null,
    targetYear: null,
    now: 0,
    lastTick: 0,
    lastSec: null,
    kyivOffset: 120,
    kyivNY: 0,
    groups: [],
    places: [],
    uniqueCount: 0,
    filter: "all",
    activeGroup: null,
    waveP: null,
    fireworkBusy: false,
  };

  // ───────────── Время и часовые пояса ─────────────
  const partsFmtCache = new Map();

  function partsFormatter(tz) {
    let fmt = partsFmtCache.get(tz);
    if (!fmt) {
      fmt = new Intl.DateTimeFormat("en-GB", {
        timeZone: tz,
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
      partsFmtCache.set(tz, fmt);
    }
    return fmt;
  }

  function getParts(tz, date) {
    const out = {};
    for (const part of partsFormatter(tz).formatToParts(date)) {
      if (part.type !== "literal") out[part.type] = Number(part.value);
    }
    return out;
  }

  /** Смещение пояса в минутах относительно UTC на конкретный момент. */
  function tzOffset(tz, date) {
    const p = getParts(tz, date);
    const asUTC = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const ts = Math.floor(date.getTime() / 1000) * 1000;
    return Math.round((asUTC - ts) / 60000);
  }

  /** UTC-метка локальной полуночи 1 января года year в поясе tz. */
  function localMidnightUTC(year, tz) {
    const target = Date.UTC(year, 0, 1, 0, 0, 0);
    let ts = target;
    for (let i = 0; i < 4; i++) {
      const off = tzOffset(tz, new Date(ts));
      const next = target - off * 60000;
      if (next === ts) break;
      ts = next;
    }
    return ts;
  }

  /**
   * Какой Новый год сейчас «на волне».
   * Волна года Y идёт с 31 декабря (Y−1) 10:00 UTC до 1 января Y 13:00 UTC.
   */
  function getCycle(now) {
    const utcYear = new Date(now).getUTCFullYear();
    for (let y = utcYear; y <= utcYear + 2; y++) {
      const start = Date.UTC(y - 1, 11, 31, 10, 0, 0);
      const end = Date.UTC(y, 0, 1, 13, 0, 0);
      if (now < start) return { year: y, phase: "before", start, end };
      if (now < end) return { year: y, phase: "live", start, end };
    }
    return { year: utcYear + 2, phase: "before", start: 0, end: 0 };
  }

  /** Прогресс волны: 0 — старт (UTC+14), 1 — все пояса прошли (UTC−12). */
  function waveProgress(now, year) {
    const start = Date.UTC(year - 1, 11, 31, WAVE_START_OFFSET_H, 0, 0);
    const end = start + (WAVE_LENGTH_H + 1) * HOUR_MS; // +1 час «хвоста» после UTC−12
    if (now < start) return { p: 0, state: "before" };
    if (now >= end) return { p: 1, state: "after" };
    const dayStart = Date.UTC(year - 1, 11, 31, 0, 0, 0);
    const hours = (now - dayStart) / HOUR_MS;
    const p = (hours - WAVE_START_OFFSET_H) / WAVE_LENGTH_H;
    return { p: Math.max(0, Math.min(1, p)), state: "live" };
  }

  // ───────────── Форматирование ─────────────
  const pad2 = (n) => String(n).padStart(2, "0");

  function plural(n, one, few, many) {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return one;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
    return many;
  }

  function fmtSeconds(total) {
    const t = Math.max(0, Math.floor(total));
    const d = Math.floor(t / 86400);
    const h = Math.floor((t % 86400) / 3600);
    const m = Math.floor((t % 3600) / 60);
    const s = t % 60;
    if (d > 0) return `${d} дн. ${pad2(h)}:${pad2(m)}:${pad2(s)}`;
    return `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
  }

  /** Обратный отсчёт: округляем вверх, чтобы 00:00:01 держалось до последнего. */
  const fmtHMS = (ms) => fmtSeconds(Math.ceil(Math.max(0, ms) / 1000));
  /** Прошедшее время: округляем вниз. */
  const fmtHMSFloor = (ms) => fmtSeconds(Math.floor(Math.max(0, ms) / 1000));

  function fmtAgo(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    if (total < 5) return "только что";
    if (total < 60) return `${total} сек назад`;
    const mins = Math.floor(total / 60);
    if (mins < 60) return `${mins} мин назад`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h < 24) return m ? `${h} ч ${m} мин назад` : `${h} ч назад`;
    const d = Math.floor(h / 24);
    return `${d} дн. назад`;
  }

  function fmtDur(minutes) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (h && m) return `${h} ч ${m} мин`;
    if (h) return `${h} ч`;
    return `${m} мин`;
  }

  function offsetLabel(offsetMin) {
    const sign = offsetMin < 0 ? "−" : "+";
    const abs = Math.abs(offsetMin);
    const h = Math.floor(abs / 60);
    const m = abs % 60;
    return `UTC${sign}${h}${m ? ":" + pad2(m) : ""}`;
  }

  function offsetKey(offsetMin) {
    const abs = Math.abs(offsetMin);
    return (offsetMin < 0 ? "m" : "p") + pad2(Math.floor(abs / 60)) + pad2(abs % 60);
  }

  function offsetToPct(offsetMin) {
    const p = ((OFFSET_MAX - offsetMin / 60) / OFFSET_SPAN) * 100;
    return Math.max(0, Math.min(100, p));
  }

  function setText(el, text) {
    if (el && el.textContent !== text) el.textContent = text;
  }

  const ESC_MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC_MAP[c]);

  // ───────────── Модель ─────────────
  function rebuild(now, year) {
    const firstBuild = state.builtYear === null;
    state.builtYear = year;
    state.targetYear = year;

    const date = new Date(now);
    state.kyivOffset = tzOffset(KYIV_TZ, date);
    state.kyivNY = localMidnightUTC(year, KYIV_TZ);

    const places = PLACES.map((p, index) => {
      const offset = tzOffset(p.tz, date);
      return {
        k: p.k,
        f: p.f,
        n: p.n,
        c: p.c || "",
        tz: p.tz,
        index,
        offset,
        ny: localMidnightUTC(year, p.tz),
      };
    });

    const map = new Map();
    for (const p of places) {
      let g = map.get(p.offset);
      if (!g) {
        g = { offset: p.offset, places: [], kyiv: false, ny: p.ny };
        map.set(p.offset, g);
      }
      g.places.push(p);
      if (p.k === KYIV_KEY) {
        g.kyiv = true;
        g.ny = p.ny;
      }
    }

    const groups = Array.from(map.values());
    for (const g of groups) {
      g.places.sort((a, b) => {
        const ua = a.k === KYIV_KEY ? 0 : 1;
        const ub = b.k === KYIV_KEY ? 0 : 1;
        return ua - ub || a.n.localeCompare(b.n, "ru") || a.c.localeCompare(b.c, "ru");
      });
      if (!g.kyiv) g.ny = g.places[0].ny;
      g.tz = g.kyiv ? KYIV_TZ : g.places[0].tz;
      g.dateFmt = new Intl.DateTimeFormat("ru-RU", {
        timeZone: g.tz,
        weekday: "short",
        day: "numeric",
        month: "long",
      });
      g.status = null;
      g.time = null;
      g.date = null;
      g.note = null;
    }
    groups.sort((a, b) => b.offset - a.offset);

    state.groups = groups;
    state.places = places;
    state.uniqueCount = new Set(places.map((p) => p.k)).size;
    state.lastTick = firstBuild ? now - 45000 : now;
    state.lastSec = null;
    state.waveP = null;
    state.activeGroup = null;

    renderTimeline();
  }

  // ───────────── Отрисовка карточек и навигации ─────────────
  function relationHtml(g) {
    const diff = g.offset - state.kyivOffset;
    const arrowLeft =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5m0 0 6-6m-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    const arrowRight =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m0 0-6-6m6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    const star =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.4c.6 5.7 4.9 10 10.6 10.6-5.7.6-10 4.9-10.6 10.6C11.4 16.9 7.1 12.6 1.4 12 7.1 11.4 11.4 7.1 12 1.4Z" fill="currentColor"/></svg>';
    if (diff > 0) {
      return { cls: "is-earlier", icon: arrowLeft, text: `раньше Киева на ${fmtDur(diff)}` };
    }
    if (diff < 0) {
      return { cls: "is-later", icon: arrowRight, text: `позже Киева на ${fmtDur(-diff)}` };
    }
    return { cls: "is-same", icon: star, text: "одновременно с Киевом" };
  }

  function chipHtml(p) {
    const ua = p.k === KYIV_KEY;
    const flag = esc(p.f);
    return (
      `<li class="chip${ua ? " is-ua" : ""}">` +
      `<img src="https://flagcdn.com/w40/${flag}.png" srcset="https://flagcdn.com/w80/${flag}.png 2x" width="26" height="19" alt="" loading="lazy" decoding="async">` +
      `<span class="chip-text">` +
      `<span class="chip-name">${esc(p.n)}</span>` +
      (p.c ? `<span class="chip-city">${esc(p.c)}</span>` : "") +
      `</span></li>`
    );
  }

  function renderTimeline() {
    const cards = [];
    const navButtons = [];
    const ticks = [];

    state.groups.forEach((g, idx) => {
      g.id = "tz-" + offsetKey(g.offset);
      const relation = relationHtml(g);
      const chipCount = g.places.length;

      const card = document.createElement("article");
      card.className = "tz" + (g.kyiv ? " is-kyiv" : "");
      card.id = g.id;
      card.dataset.offset = String(g.offset);
      card.style.setProperty("--delay", Math.min(idx * 22, 260) + "ms");
      card.innerHTML =
        `<div class="tz-side">` +
          (g.kyiv
            ? `<div class="tz-kyiv-tag"><img src="https://flagcdn.com/w40/ua.png" width="18" height="13" alt="" loading="lazy">Киев — ваш ориентир</div>`
            : "") +
          `<div class="tz-badge" id="${g.id}-badge">${offsetLabel(g.offset)}</div>` +
          `<div class="tz-time" aria-hidden="true">--:--:--</div>` +
          `<div class="tz-date">—</div>` +
          `<div class="tz-status">` +
            `<span class="status-pill waiting">Ещё ждут</span>` +
            `<span class="tz-note">—</span>` +
          `</div>` +
          `<div class="tz-relation ${relation.cls}">${relation.icon}<span>${relation.text}</span></div>` +
        `</div>` +
        `<div class="tz-body">` +
          `<div class="tz-body-head">` +
            `<span class="tz-list-label">${g.kyiv ? "В этом поясе — вместе с Киевом" : "Страны и территории"}</span>` +
            `<span class="tz-count">${chipCount} ${plural(chipCount, "локация", "локации", "локаций")}</span>` +
          `</div>` +
          `<ul class="chips" aria-label="Локации в поясе ${offsetLabel(g.offset)}">${g.places.map(chipHtml).join("")}</ul>` +
        `</div>`;
      card.setAttribute("aria-labelledby", g.id + "-badge");

      g.el = card;
      g.timeEl = $(".tz-time", card);
      g.dateEl = $(".tz-date", card);
      g.pillEl = $(".status-pill", card);
      g.noteEl = $(".tz-note", card);

      cards.push(card);

      const navBtn = document.createElement("button");
      navBtn.type = "button";
      navBtn.className = "offset-chip" + (g.kyiv ? " is-kyiv" : "");
      navBtn.dataset.offset = String(g.offset);
      navBtn.setAttribute("aria-label", `Перейти к ${offsetLabel(g.offset)} — ${chipCount} ${plural(chipCount, "локация", "локации", "локаций")}`);
      navBtn.innerHTML = `${offsetLabel(g.offset)} <i>${chipCount}</i>`;
      g.navEl = navBtn;
      navButtons.push(navBtn);

      const tick = document.createElement("span");
      tick.className = "wave-tick" + (g.kyiv ? " is-kyiv" : "");
      tick.style.left = offsetToPct(g.offset).toFixed(3) + "%";
      g.tickEl = tick;
      ticks.push(tick);
    });

    els.timeline.replaceChildren(...cards);
    els.offsetNav.replaceChildren(...navButtons);
    els.waveTicks.replaceChildren(...ticks);

    buildAxis();
    updateYearLabels();

    state.waveP = null;
    applyFilter(state.filter, false);
  }

  function buildAxis() {
    const kyivHours = state.kyivOffset / 60;
    const major = new Set([14, 8, 2, -4, -10]);
    els.waveKyiv.style.left = offsetToPct(state.kyivOffset).toFixed(3) + "%";
    els.waveAxis.innerHTML = AXIS_OFFSETS.map((off) => {
      const label = off > 0 ? `+${off}` : off < 0 ? `−${Math.abs(off)}` : "0";
      const cls =
        "wave-axis-label" +
        (major.has(off) ? " is-major" : "") +
        (off === kyivHours ? " is-kyiv" : "");
      return `<span class="${cls}" style="left:${offsetToPct(off * 60).toFixed(3)}%">${label}</span>`;
    }).join("");
  }

  function updateYearLabels() {
    const year = String(state.targetYear);
    setText(els.targetYear, year);
    for (const el of els.yearEls) setText(el, year);
  }

  // ───────────── Обновление интерфейса ─────────────
  function updateAll(now) {
    const date = new Date(now);
    updateUtc(date);
    updateKyiv(now, date);
    updateGroups(now, date);
    updateCounts(now);
    updateInfo(now);
  }

  function updateUtc(date) {
    setText(els.utcClock, `${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}:${pad2(date.getUTCSeconds())}`);
  }

  function updateKyiv(now, date) {
    const parts = getParts(KYIV_TZ, date);
    setText(els.kyivTime, `${pad2(parts.hour)}:${pad2(parts.minute)}:${pad2(parts.second)}`);

    const dparts = els.kyivDateFmt.formatToParts(date);
    let weekday = "";
    let day = "";
    let month = "";
    let year = "";
    for (const part of dparts) {
      if (part.type === "weekday") weekday = part.value;
      else if (part.type === "day") day = part.value;
      else if (part.type === "month") month = part.value;
      else if (part.type === "year") year = part.value;
    }
    setText(els.kyivDate, `${day} ${month} ${year}, ${weekday}`);
    setText(els.eyebrowDate, `${day} ${month}`);

    const off = offsetLabel(state.kyivOffset);
    setText(els.kyivUtc, off);
    setText(els.waveKyivOffset, off);

    const diff = state.kyivNY - now;
    const celebrating = diff <= 0;
    els.kyivCard.classList.toggle("is-celebrating", celebrating);

    if (!celebrating) {
      setBadge("Ориентир");
      setText(els.kyivCountLabel, "До Нового года в Киеве");
      setText(els.kyivCountdown, fmtHMS(diff));
      els.kyivCountdown.classList.toggle("has-days", diff >= 86400000);
      setText(els.kyivCountNote, `1 января ${state.targetYear} · 00:00 по киевскому времени`);
    } else {
      const elapsed = now - state.kyivNY;
      setBadge(`Уже ${state.targetYear}`);
      setText(els.kyivCountLabel, "С Новым годом, Украина!");
      setText(els.kyivCountdown, fmtHMSFloor(elapsed));
      els.kyivCountdown.classList.remove("has-days");
      setText(els.kyivCountNote, "прошло с момента полуночи в Киеве");
    }
  }

  function setBadge(text) {
    if (state._badge === text) return;
    state._badge = text;
    els.kyivBadge.innerHTML = `<span class="pin-dot" aria-hidden="true"></span> ${esc(text)}`;
  }

  function groupDateLabel(g, date) {
    const parts = g.dateFmt.formatToParts(date);
    let weekday = "";
    let day = "";
    let month = "";
    for (const part of parts) {
      if (part.type === "weekday") weekday = part.value.replace(/\.$/, "");
      else if (part.type === "day") day = part.value;
      else if (part.type === "month") month = part.value;
    }
    return `${day} ${month} · ${weekday}`;
  }

  function updateGroups(now, date) {
    let visibilityChanged = false;

    for (const g of state.groups) {
      const p = getParts(g.tz, date);
      const time = `${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`;
      if (g.time !== time) {
        g.time = time;
        g.timeEl.textContent = time;
      }

      const dateLabel = groupDateLabel(g, date);
      if (g.date !== dateLabel) {
        g.date = dateLabel;
        g.dateEl.textContent = dateLabel;
      }

      const status = now < g.ny ? "waiting" : now < g.ny + HOUR_MS ? "now" : "passed";
      if (g.status !== status) {
        g.status = status;
        g.el.classList.toggle("is-passed", status !== "waiting");
        g.el.classList.toggle("is-now", status === "now");
        g.pillEl.className = "status-pill " + status;
        g.note = null;
        g.tickEl.classList.toggle("is-passed", status !== "waiting");
        g.navEl.classList.toggle("is-passed", status !== "waiting");

        if (state.filter !== "all") {
          const show = groupVisible(g, state.filter);
          if (g.el.hidden === show) {
            g.el.hidden = !show;
            visibilityChanged = true;
          }
        }
      }

      let pillText;
      let note;
      if (status === "waiting") {
        pillText = "Ещё ждут";
        note = `до полуночи ${fmtHMS(g.ny - now)}`;
      } else {
        pillText = status === "now" ? "Празднуют сейчас" : `Уже ${state.targetYear}`;
        note = `полночь была ${fmtAgo(now - g.ny)}`;
      }

      if (g.pillEl.textContent !== pillText) g.pillEl.textContent = pillText;
      if (g.note !== note) {
        g.note = note;
        g.noteEl.textContent = note;
      }
    }

    if (visibilityChanged) updateEmpty();
  }

  function groupVisible(g, filter) {
    if (filter === "all") return true;
    const passed = state.now >= g.ny;
    return filter === "passed" ? passed : !passed;
  }

  function applyFilter(filter, silent) {
    state.filter = filter;
    for (const btn of els.filterBtns) {
      const active = btn.dataset.filter === filter;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
    for (const g of state.groups) {
      g.el.hidden = !groupVisible(g, filter);
    }
    updateEmpty();
    if (!silent) onScroll();
  }

  function updateEmpty() {
    const anyVisible = state.groups.some((g) => !g.el.hidden);
    els.empty.hidden = anyVisible;
    if (anyVisible) return;

    if (state.filter === "passed") {
      setText(els.emptyTitle, "Пока никто не встретил Новый год");
      setText(
        els.emptyText,
        "Самая первая полночь — в UTC+14, в Кирибати. Она наступает задолго до киевской. Загляните сюда, когда волна начнётся."
      );
    } else if (state.filter === "waiting") {
      setText(els.emptyTitle, "Все уже встретили Новый год!");
      setText(
        els.emptyText,
        "Волна прошла всю планету. Следующая начнётся 31 декабря в 10:00 UTC — первыми снова будут острова Лайн в Кирибати."
      );
    }
  }

  function updateCounts(now) {
    let passedLoc = 0;
    let waitingLoc = 0;
    for (const g of state.groups) {
      if (now >= g.ny) passedLoc += g.places.length;
      else waitingLoc += g.places.length;
    }
    setText(els.statPassed, String(passedLoc));
    setText(els.statWaiting, String(waitingLoc));
    setText(els.statTotal, String(state.uniqueCount));
    setText(els.statPassedUnit, plural(passedLoc, "локация", "локации", "локаций"));
    setText(els.statWaitingUnit, plural(waitingLoc, "локация", "локации", "локаций"));
    setText(els.countAll, String(state.places.length));
    setText(els.countPassed, String(passedLoc));
    setText(els.countWaiting, String(waitingLoc));
    setText(els.sectionCount, String(state.places.length));
  }

  function uniqueNames(places) {
    const seen = new Set();
    const names = [];
    for (const p of places) {
      const name = p.k === KYIV_KEY ? "Украина" : p.n;
      if (!seen.has(name)) {
        seen.add(name);
        names.push(name);
      }
    }
    return names;
  }

  function previewNames(places, max) {
    const names = uniqueNames(places);
    let text = names.slice(0, max).join(", ");
    if (names.length > max) text += ` и ещё ${names.length - max}`;
    return text;
  }

  function updateInfo(now) {
    let next = null;
    let lastWait = null;
    const current = [];
    let currentLocations = 0;

    for (const g of state.groups) {
      if (g.ny > now) {
        if (!next || g.ny < next.ny) next = g;
        if (!lastWait || g.ny > lastWait.ny) lastWait = g;
      } else if (now < g.ny + HOUR_MS) {
        current.push(g);
        currentLocations += g.places.length;
      }
    }

    // Следующий Новый год
    if (next) {
      setText(els.nextPlace, `${offsetLabel(next.offset)} · ${previewNames(next.places, 3)}`);
      setText(els.nextCountdown, `через ${fmtHMS(next.ny - now)}`);
    } else {
      setText(els.nextPlace, "Все пояса уже встретили Новый год");
      setText(els.nextCountdown, "—");
    }

    // Празднуют прямо сейчас
    if (current.length) {
      const offsets = current.map((g) => offsetLabel(g.offset)).join(" · ");
      setText(els.currentPlace, `${offsets} · ${previewNames(current.flatMap((g) => g.places), 3)}`);
      setText(
        els.currentCount,
        `${currentLocations} ${plural(currentLocations, "локация празднует", "локации празднуют", "локаций празднуют")}`
      );
    } else {
      setText(els.currentPlace, "Пока никого");
      const wp = waveProgress(now, state.targetYear);
      if (wp.state === "before") {
        setText(els.currentCount, "Старт волны — 31 декабря, 10:00 UTC");
      } else if (next) {
        setText(els.currentCount, `Следующая полночь — через ${fmtHMS(next.ny - now)}`);
      } else {
        setText(els.currentCount, "Волна завершилась");
      }
    }

    // Последними встретят
    if (lastWait) {
      setText(els.lastPlace, `${offsetLabel(lastWait.offset)} · ${previewNames(lastWait.places, 3)}`);
      setText(els.lastAgo, `через ${fmtHMS(lastWait.ny - now)}`);
    } else {
      setText(els.lastPlace, "Все уже встретили Новый год");
      setText(els.lastAgo, "—");
    }
  }

  function updateWave(now) {
    if (!state.targetYear) return;
    const wp = waveProgress(now, state.targetYear);
    const p = Math.max(0, Math.min(1, wp.p));
    const pct = (p * 100).toFixed(3) + "%";

    if (state.waveP !== pct) {
      state.waveP = pct;
      els.waveDone.style.width = pct;
      els.waveNow.style.left = pct;
    }

    let labelText;
    let labelClass;
    if (wp.state === "before") {
      labelText = "Старт волны";
      labelClass = "wave-now-label is-idle";
    } else if (wp.state === "after") {
      labelText = `Все встретили ${state.targetYear}`;
      labelClass = "wave-now-label is-done";
    } else {
      labelText = "Полночь сейчас";
      labelClass = "wave-now-label";
    }
    setText(els.waveNowLabel, labelText);
    if (els.waveNowLabel.className !== labelClass) els.waveNowLabel.className = labelClass;
    els.waveNow.classList.toggle("is-idle", wp.state !== "live");

    // Держим подпись «Полночь сейчас» внутри полотна, чтобы она не обрезалась.
    const stageW = els.waveNowLabel.parentElement.clientWidth;
    const labelW = els.waveNowLabel.offsetWidth;
    const minX = labelW / 2 + 2;
    const maxX = Math.max(minX, stageW - labelW / 2 - 2);
    const x = Math.min(maxX, Math.max(minX, p * stageW));
    els.waveNowLabel.style.left = x.toFixed(1) + "px";
  }

  // ───────────── Салют и поздравление ─────────────
  let celebrationTimer = 0;

  function showCelebration(title, sub, duration) {
    setText(els.celebrationTitle, title);
    setText(els.celebrationSub, sub);
    els.celebration.classList.add("is-visible");
    window.clearTimeout(celebrationTimer);
    celebrationTimer = window.setTimeout(() => {
      els.celebration.classList.remove("is-visible");
    }, duration);
  }

  function celebrate(groups) {
    const fw = window.NGTimeFireworks;
    const single = groups.length === 1 ? groups[0] : null;
    const kyivGroup = groups.find((g) => g.kyiv);
    const power = kyivGroup ? "grand" : "normal";

    let title;
    let sub;
    if (single && single.kyiv) {
      title = "С Новым годом, Украина!";
      sub = `Киев · ${offsetLabel(single.offset)} · 00:00 · ${state.targetYear} год наступил`;
    } else if (single) {
      const names = uniqueNames(single.places);
      title =
        names.length <= 2
          ? names.join(" и ")
          : `${names[0]}, ${names[1]} и ещё ${names.length - 2}`;
      sub = `${offsetLabel(single.offset)} · полночь · ${state.targetYear} год уже здесь`;
    } else {
      title = "Новый год шагает по миру";
      sub = groups
        .map((g) => `${offsetLabel(g.offset)} — ${previewNames(g.places, 2)}`)
        .join(" · ");
    }

    if (fw && typeof fw.launch === "function") {
      try {
        fw.launch(power);
      } catch (err) {
        console.error("Не удалось запустить салют:", err);
      }
    }
    showCelebration(title, sub, kyivGroup ? 11500 : 9000);
  }

  function checkFireworks(now) {
    const fired = [];
    for (const g of state.groups) {
      if (g.ny > state.lastTick && g.ny <= now && now - g.ny <= 120000) {
        fired.push(g);
      }
    }
    if (fired.length) celebrate(fired);
  }

  function demoFireworks() {
    const fw = window.NGTimeFireworks;
    if (fw && typeof fw.launch === "function") {
      try {
        fw.launch("demo");
      } catch (err) {
        console.error("Не удалось запустить салют:", err);
      }
    }
    showCelebration("Пробный салют", "В полночь в каждом поясе он запустится автоматически", 5500);
  }

  // ───────────── Прокрутка и навигация ─────────────
  let scrollRaf = 0;

  function setActiveGroup(g) {
    if (state.activeGroup === g) return;
    state.activeGroup = g;
    for (const x of state.groups) {
      if (x.navEl) x.navEl.classList.toggle("is-active", x === g);
    }
    if (g && g.navEl) {
      const nav = els.offsetNav;
      const target = g.navEl.offsetLeft - nav.offsetLeft - (nav.clientWidth - g.navEl.offsetWidth) / 2;
      if (nav.scrollTo) {
        nav.scrollTo({ left: Math.max(0, target), behavior: prefersReduced ? "auto" : "smooth" });
      }
    }
  }

  function onScroll() {
    if (scrollRaf) return;
    scrollRaf = window.requestAnimationFrame(() => {
      scrollRaf = 0;
      const y = window.scrollY || window.pageYOffset || 0;
      els.toTop.classList.toggle("is-visible", y > 700);

      let current = null;
      const threshold = 140;
      for (const g of state.groups) {
        if (g.el.hidden) continue;
        const rect = g.el.getBoundingClientRect();
        if (rect.top <= threshold) current = g;
        else break;
      }
      setActiveGroup(current);
    });
  }

  function bindEvents() {
    for (const btn of els.filterBtns) {
      btn.addEventListener("click", () => applyFilter(btn.dataset.filter));
    }

    els.offsetNav.addEventListener("click", (event) => {
      const btn = event.target.closest(".offset-chip");
      if (!btn) return;
      const offset = Number(btn.dataset.offset);
      const g = state.groups.find((x) => x.offset === offset);
      if (!g) return;
      if (g.el.hidden) applyFilter("all");
      setActiveGroup(g);
      g.el.scrollIntoView({ behavior: prefersReduced ? "auto" : "smooth", block: "start" });
    });

    els.toTop.addEventListener("click", () => {
      window.scrollTo({ top: 0, behavior: prefersReduced ? "auto" : "smooth" });
    });

    for (const btn of [els.testFireworks, els.heroFireworks]) {
      if (btn) btn.addEventListener("click", demoFireworks);
    }

    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) tick();
    });
  }

  // ───────────── Фон: звёзды и снег ─────────────
  function buildSky() {
    if (prefersReduced) return;
    const rand = (a, b) => a + Math.random() * (b - a);

    const starFrag = document.createDocumentFragment();
    const starCount = window.innerWidth < 640 ? 55 : 95;
    for (let i = 0; i < starCount; i++) {
      const star = document.createElement("span");
      const size = Math.random() < 0.86 ? rand(1, 2.1) : rand(2.1, 3);
      star.style.left = rand(0, 100).toFixed(2) + "%";
      star.style.top = rand(0, 100).toFixed(2) + "%";
      star.style.width = size.toFixed(2) + "px";
      star.style.height = size.toFixed(2) + "px";
      star.style.setProperty("--o", rand(0.25, 0.85).toFixed(2));
      star.style.setProperty("--dur", rand(2.6, 6.5).toFixed(2) + "s");
      star.style.setProperty("--delay", (-rand(0, 6)).toFixed(2) + "s");
      starFrag.appendChild(star);
    }
    els.stars.replaceChildren(starFrag);

    const snowFrag = document.createDocumentFragment();
    const flakes = window.innerWidth < 640 ? 22 : 38;
    for (let i = 0; i < flakes; i++) {
      const flake = document.createElement("span");
      const size = rand(2.2, 5.2);
      flake.style.left = rand(0, 100).toFixed(2) + "%";
      flake.style.width = size.toFixed(2) + "px";
      flake.style.height = size.toFixed(2) + "px";
      flake.style.setProperty("--o", rand(0.25, 0.75).toFixed(2));
      flake.style.setProperty("--dur", rand(14, 30).toFixed(2) + "s");
      flake.style.setProperty("--delay", (-rand(0, 30)).toFixed(2) + "s");
      flake.style.setProperty("--drift", rand(-80, 80).toFixed(0) + "px");
      snowFrag.appendChild(flake);
    }
    els.snow.replaceChildren(snowFrag);
  }

  // ───────────── Тик ─────────────
  function tick() {
    const now = Date.now();
    state.now = now;
    const cycle = getCycle(now);

    if (state.builtYear !== cycle.year) {
      rebuild(now, cycle.year);
    }

    const sec = Math.floor(now / 1000);
    if (state.lastSec !== sec) {
      state.lastSec = sec;
      updateAll(now);
    }
    updateWave(now);
    checkFireworks(now);
    state.lastTick = now;
  }

  // ───────────── Старт ─────────────
  function init() {
    els.utcClock = $("#utc-clock");
    els.targetYear = $("#target-year");
    els.yearEls = $$(".year-inline");
    els.eyebrowDate = $("#eyebrow-date");
    els.statPassed = $("#stat-passed");
    els.statWaiting = $("#stat-waiting");
    els.statTotal = $("#stat-total");
    els.statPassedUnit = $("#stat-passed-unit");
    els.statWaitingUnit = $("#stat-waiting-unit");
    els.kyivCard = $("#kyiv-card");
    els.kyivUtc = $("#kyiv-utc");
    els.kyivBadge = $("#kyiv-badge");
    els.kyivTime = $("#kyiv-time");
    els.kyivDate = $("#kyiv-date");
    els.kyivCountLabel = $("#kyiv-count-label");
    els.kyivCountdown = $("#kyiv-countdown");
    els.kyivCountNote = $("#kyiv-count-note");
    els.waveKyivOffset = $("#wave-kyiv-offset");
    els.waveKyiv = $("#wave-kyiv");
    els.waveNowLabel = $("#wave-now-label");
    els.waveDone = $("#wave-done");
    els.waveTicks = $("#wave-ticks");
    els.waveNow = $("#wave-now");
    els.waveAxis = $("#wave-axis");
    els.nextPlace = $("#next-place");
    els.nextCountdown = $("#next-countdown");
    els.currentPlace = $("#current-place");
    els.currentCount = $("#current-count");
    els.lastPlace = $("#last-place");
    els.lastAgo = $("#last-ago");
    els.sectionCount = $("#section-count");
    els.timeline = $("#timeline");
    els.empty = $("#empty");
    els.emptyTitle = $("#empty-title");
    els.emptyText = $("#empty-text");
    els.offsetNav = $("#offset-nav");
    els.countAll = $("#count-all");
    els.countPassed = $("#count-passed");
    els.countWaiting = $("#count-waiting");
    els.filterBtns = $$(".filter");
    els.celebration = $("#celebration");
    els.celebrationTitle = $("#celebration-title");
    els.celebrationSub = $("#celebration-sub");
    els.toTop = $("#to-top");
    els.testFireworks = $("#test-fireworks");
    els.heroFireworks = $("#hero-fireworks");
    els.stars = $("#stars");
    els.snow = $("#snow");

    els.kyivDateFmt = new Intl.DateTimeFormat("ru-RU", {
      timeZone: KYIV_TZ,
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });

    state.uniqueCount = new Set(PLACES.map((p) => p.k)).size;

    buildSky();
    bindEvents();
    tick();
    window.setInterval(tick, 250);
    onScroll();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
