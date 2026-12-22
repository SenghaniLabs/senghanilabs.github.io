// The home page's moving parts. No libraries, no tracking.
"use strict";

document.documentElement.classList.add("js");
const $ = id => document.getElementById(id);
const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
const see = (el, options, fn) => new IntersectionObserver(fn, options).observe(el);

// Apple phones and tablets can’t open Google Play, so there every download button joins the waitlist.
if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) {
  const play = document.querySelector("[data-apple]").href;
  document.querySelectorAll("[data-apple]").forEach(a => {
    a.textContent = a.dataset.apple;
    a.href = "#waitlist";
  });
  document.querySelectorAll("[data-android]").forEach(a => {
    a.textContent = a.dataset.android;
    a.href = play;
  });
}

// The header gets a background once the page moves.
const bar = document.querySelector(".bar");
const onScroll = () => bar.classList.toggle("stuck", window.scrollY > 12);
addEventListener("scroll", onScroll, { passive: true });
onScroll();

// ---- One pizza never ruined a week ----
// The same sums as the app: a day's deficit is what was burned minus what was
// eaten, and the week is all seven added up. Walking is worked out above
// resting (4.3 MET less 1, 82 kg), as in Burn it off.
{
  const names = ["Fri", "Sat", "Sun", "Mon", "Tue", "Wed", "Thu"];
  const usual = [570, 550, 590, 540, 580, 550, 570];
  const base = 188, scale = 0.22, left = 16, pitch = 544 / 7, width = 32;
  const kcalPerMinute = (4.3 - 1) * 82 / 60;
  const svg = "http://www.w3.org/2000/svg";
  const over = $("over"), burn = $("burn");
  const group = $("bars");
  const make = (tag, cls) => {
    const e = document.createElementNS(svg, tag);
    e.setAttribute("class", cls);
    return group.appendChild(e);
  };
  const columns = names.map((name, i) => {
    const day = make("text", name === "Sat" ? "day sat" : "day");
    day.textContent = name;
    day.setAttribute("x", left + pitch * (i + 0.5));
    day.setAttribute("y", 364);
    return { main: make("path", "c-under"), extra: make("path", "c-burn"), x: left + pitch * (i + 0.5) - width / 2 };
  });
  // A column with a rounded end away from the line it grows from.
  const column = (x, from, to) => {
    const h = Math.abs(to - from);
    if (h < 0.6) return "";
    const r = Math.min(9, h), up = to < from ? 1 : -1;
    return `M${x} ${from}V${to + r * up}Q${x} ${to} ${x + r} ${to}H${x + width - r}Q${x + width} ${to} ${x + width} ${to + r * up}V${from}Z`;
  };
  const draw = (deficits, extras) => deficits.forEach((d, i) => {
    const c = columns[i], top = base - d * scale;
    c.main.setAttribute("d", column(c.x, base, top));
    c.main.setAttribute("class", d < 0 ? "c-over" : "c-under");
    const e = extras[i] * scale;
    c.extra.setAttribute("d", e > 3 ? column(c.x, top - 3, top - e) : "");
  });
  let shown = { d: usual.map(() => 0), e: usual.map(() => 0) }, frame = 0;
  const show = (d, e, slowly) => {
    cancelAnimationFrame(frame);
    if (!slowly || calm.matches) { shown = { d, e }; draw(d, e); return; }
    const from = shown, start = performance.now();
    const step = now => {
      const t = Math.min(1, (now - start) / 520), k = 1 - (1 - t) ** 3;
      shown = { d: d.map((v, i) => from.d[i] + (v - from.d[i]) * k), e: e.map((v, i) => from.e[i] + (v - from.e[i]) * k) };
      draw(shown.d, shown.e);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };
  const update = slowly => {
    const extra = Number(over.value);
    const burning = burn.getAttribute("aria-checked") === "true" && extra > 0;
    const each = burning ? extra / 5 : 0;
    const d = usual.map((v, i) => i === 1 ? v - extra : v);
    const e = usual.map((_, i) => i > 1 ? each : 0);
    show(d, e, slowly);
    const average = Math.round([...d, ...e].reduce((a, b) => a + b) / 7);
    const kg = (average * 7 / 7700).toFixed(1);
    const minutes = Math.ceil(extra / 5 / kcalPerMinute / 5) * 5;
    $("over-say").textContent = extra ? `${extra.toLocaleString("en-GB")} kcal over` : "Right on target";
    $("burn-say").textContent = extra ? `${minutes} min of brisk walking a day, Sunday to Thursday` : "Nothing to burn off";
    burn.disabled = !extra;
    $("avg").textContent = average;
    $("verdict").textContent = extra && burning ? `Right back on plan, about ${kg} kg a week.`
      : average >= 540 ? `Right on plan, about ${kg} kg a week.`
      : `Still losing, about ${kg} kg a week.`;
    over.style.setProperty("--p", `${extra / 12}%`);
  };
  over.addEventListener("input", () => update(false));
  burn.addEventListener("click", () => {
    burn.setAttribute("aria-checked", String(burn.getAttribute("aria-checked") !== "true"));
    update(true);
  });
  update(false);
  if (!calm.matches) {
    // The columns grow the first time they are seen.
    draw(usual.map(() => 0), usual.map(() => 0));
    shown = { d: usual.map(() => 0), e: usual.map(() => 0) };
    see($("demo"), { threshold: 0.3 }, (entries, o) => {
      if (entries.some(x => x.isIntersecting)) { o.disconnect(); update(true); }
    });
  }
}

// ---- Four screens: the phone follows the words ----
{
  const stops = [...document.querySelectorAll(".stop")];
  const screens = [...document.querySelectorAll(".tour-phone img")];
  const phone = document.querySelector(".tour-phone");
  const pick = i => {
    phone.dataset.stop = i;
    stops.forEach((s, n) => s.classList.toggle("on", n === i));
    screens.forEach((s, n) => s.classList.toggle("on", n === i));
  };
  stops.forEach((s, i) => see(s, { rootMargin: "-45% 0px -45% 0px" }, e => { if (e.at(-1).isIntersecting) pick(i); }));
}

// ---- Meal scan: one sweep, then the foods ----
document.querySelectorAll("[data-scan]").forEach(p => see(p, { threshold: 0.45 }, (e, o) => {
  if (e[0].isIntersecting) { o.disconnect(); p.classList.add("seen"); }
}));

// ---- The film plays only while it can be seen ----
{
  const film = $("film"), button = $("film-play"), frame = film.parentElement;
  let wanted = !calm.matches;
  const state = () => {
    frame.classList.toggle("paused", film.paused);
    button.setAttribute("aria-label", film.paused ? "Play the film" : "Pause the film");
  };
  button.hidden = false;
  film.addEventListener("play", state);
  film.addEventListener("pause", state);
  button.addEventListener("click", () => {
    wanted = film.paused;
    if (wanted) film.play().catch(state); else film.pause();
  });
  see(film, { threshold: 0.4 }, e => {
    if (e[0].isIntersecting && wanted) film.play().catch(state); else film.pause();
  });
  state();
}

// ---- Yearly or monthly ----
{
  const buttons = [...document.querySelectorAll("[data-period]")];
  const prices = {
    year: ["£4.17", "£49.99 billed once a year. That’s under 14p a day, and 48% less than paying monthly."],
    month: ["£7.99", "£7.99 billed every month."],
  };
  buttons.forEach(b => b.addEventListener("click", () => {
    buttons.forEach(o => o.setAttribute("aria-pressed", String(o === b)));
    [$("price").textContent, $("price-note").textContent] = prices[b.dataset.period];
  }));
}
