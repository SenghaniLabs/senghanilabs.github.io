// Defio on the web, for Premium members: sign in, dashboard, add food,
// import CSV files. Reads the phone's cloud backup (read only) and puts
// anything added here in the account's web inbox, which the phone collects
// into the food diary (health_app: lib/web_inbox.dart, supabase/web_app.sql).
// No inline scripts: the page's security policy blocks them.
"use strict";

// Do not work inside someone else's page (stops click-tricks through a hidden frame).
if (window.top !== window.self) {
  document.documentElement.style.display = "none";
  try { window.top.location = window.self.location.href; } catch { /* sandboxed frame: stay hidden */ }
}

// None of these are secrets: the publishable key only lets the page ask,
// and the database's own rules decide what each signed-in person may see.
const CONFIG = {
  supabaseUrl: "https://cycglagonzjqirhbxtbc.supabase.co",
  supabaseKey: "sb_publishable_pfFMQCdiypx-o-M7dRce6Q_58NptJgY",
  googleClientId: "696291659829-pvhlte11o6b82jnl8742r5vijqqt1jlo.apps.googleusercontent.com",
  play: "https://play.google.com/apps/testing/com.senghanilabs.health",
};

const MEALS = [
  ["extras", "Miscellaneous"], ["breakfast", "Breakfast"], ["lunch", "Lunch"], ["dinner", "Dinner"], ["snacks", "Snacks"],
];
const MEAL_LABEL = Object.fromEntries(MEALS);
const ACCENT = "#4FE3A4", OVER = "#F4A38C", TRACK = "#1A201D", GRID = "#1E2421", INK_DIM = "#8A928D";

const $ = id => document.getElementById(id);

/** Builds an element. Text always goes in as text, never as HTML. */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const SVGNS = "http://www.w3.org/2000/svg";
function s(tag, attrs, ...kids) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v !== null && v !== undefined) el.setAttribute(k, v);
  for (const kid of kids.flat()) if (kid) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return el;
}

// ---- dates and numbers ----

const pad = n => String(n).padStart(2, "0");
const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromKey = k => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };
const plusDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); };
const sameDay = (a, b) => dayKey(a) === dayKey(b);
const fmtDay = d => d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const kcalText = v => Math.round(v).toLocaleString("en-GB");
const gramText = v => (v === null || v === undefined ? "–" : v < 10 ? (Math.round(v * 10) / 10).toString() : Math.round(v).toString());
const shortNum = v => (Number.isInteger(v) ? String(v) : String(Math.round(v * 10) / 10));

function ago(date) {
  const mins = Math.round((Date.now() - date.getTime()) / 60000);
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

// ---- state ----

const sb = window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: "defio-web-auth" },
});

const state = {
  user: null,
  access: null,
  backupSaved: null,
  prefs: {},
  diary: {},
  inbox: [],
  day: today(),
  summary: null,
  profile: null,
  units: ["kg", "cm", "km"],
};

function show(view) {
  for (const id of ["boot", "signin", "gate", "dash"]) $(id).hidden = id !== view;
  document.title = view === "dash" ? "Dashboard — Defio" : "Sign in — Defio";
  window.scrollTo(0, 0);
}

function toast(text) {
  const t = $("toast");
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 4200);
}

// ---- start ----

async function boot() {
  const logo = $("logo").content;
  document.querySelectorAll("[data-logo]").forEach(el => el.append(logo.cloneNode(true)));
  document.querySelectorAll("[data-play]").forEach(a => { a.href = CONFIG.play; a.rel = "noopener"; a.target = "_blank"; });
  wireSignIn();
  wireDashboard();
  sb.auth.onAuthStateChange(event => {
    if (event === "SIGNED_OUT" && !$("dash").hidden) showSignIn();
  });
  const { data } = await sb.auth.getSession();
  if (data.session) await enter();
  else showSignIn();
}

// ---- signing in ----

let googleReady = false, rawNonce = "";

function showSignIn(message) {
  show("signin");
  const note = $("email-form").querySelector(".form-note");
  note.textContent = message || "";
  note.className = "form-note" + (message ? " err" : "");
  loadGoogle();
}

function randomText(bytes) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return Array.from(a, b => b.toString(16).padStart(2, "0")).join("");
}

async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, "0")).join("");
}

/** Google's own button (Google Identity Services). Gives an ID token that
 *  Supabase checks, the same way the app signs in with Google. */
function loadGoogle() {
  if (googleReady) { renderGoogle(); return; }
  if (document.getElementById("gsi")) return;
  const script = h("script", { id: "gsi", src: "https://accounts.google.com/gsi/client", async: true });
  script.onload = () => { googleReady = true; renderGoogle(); };
  script.onerror = () => { $("google-wrap").hidden = true; $("or-line").hidden = true; };
  document.head.append(script);
}

async function renderGoogle() {
  if (!window.google?.accounts?.id) return;
  rawNonce = randomText(16);
  window.google.accounts.id.initialize({
    client_id: CONFIG.googleClientId,
    callback: onGoogle,
    nonce: await sha256(rawNonce),
    auto_select: false,
    cancel_on_tap_outside: true,
    use_fedcm_for_button: true,
  });
  const box = $("google-btn");
  box.replaceChildren();
  window.google.accounts.id.renderButton(box, {
    theme: "filled_black", size: "large", shape: "pill", text: "continue_with", logo_alignment: "left",
    width: Math.max(220, Math.min(360, box.clientWidth || 360)),
  });
}

async function onGoogle(response) {
  const note = $("email-form").querySelector(".form-note");
  note.className = "form-note"; note.textContent = "Signing in…";
  const { error } = await sb.auth.signInWithIdToken({ provider: "google", token: response.credential, nonce: rawNonce });
  if (error) {
    note.className = "form-note err";
    note.textContent = "Google sign-in didn't work. Try again, or use your email.";
    renderGoogle();
    return;
  }
  await enter();
}

function wireSignIn() {
  const form = $("email-form");
  const note = form.querySelector(".form-note");
  const btn = form.querySelector("button");
  form.addEventListener("submit", async e => {
    e.preventDefault();
    if (btn.disabled) return;
    const email = form.elements.email.value.trim();
    const password = form.elements.password.value;
    const say = (t, kind) => { note.className = "form-note" + (kind ? " " + kind : ""); note.textContent = t; };
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) { say("Please enter your email address.", "err"); form.elements.email.focus(); return; }
    if (!password) { say("Please enter your password.", "err"); form.elements.password.focus(); return; }
    btn.disabled = true; btn.textContent = "Signing in…"; say("");
    const { error } = await sb.auth.signInWithPassword({ email, password });
    btn.disabled = false; btn.textContent = "Sign in";
    if (error) {
      const code = error.code || "";
      if (code === "invalid_credentials" || /invalid login/i.test(error.message)) {
        form.elements.password.value = "";
        showGate("noaccount");
      } else if (code === "email_not_confirmed") {
        say("Confirm your email first: enter the code we emailed you in the DEFIO app.", "err");
      } else if (error.status === 429 || code === "over_request_rate_limit") {
        say("Too many tries. Please wait a few minutes and try again.", "err");
      } else {
        say("We couldn't reach DEFIO. Check your connection and try again.", "err");
      }
      return;
    }
    form.reset();
    await enter();
  });
  $("gate-back").addEventListener("click", () => showSignIn());
}

const GATES = {
  noaccount: {
    icon: "?",
    title: "We couldn't sign you in",
    text: "That email and password don't match a DEFIO account. If you're new, accounts are made in the DEFIO app, where Premium is set up too.",
    steps: ["Get DEFIO from Google Play.", "In the app, open Settings › Account and create your account.", "Come back here and sign in with the same email."],
    cta: "Get DEFIO on Google Play",
    back: "Try again",
  },
  nogoogle: {
    icon: "?",
    title: "No DEFIO account yet",
    text: "There's no DEFIO account for that Google account. Accounts are made in the app, where Premium is set up too. Nothing was saved.",
    steps: ["Get DEFIO from Google Play.", "In the app, open Settings › Account › Continue with Google.", "Come back here and sign in the same way."],
    cta: "Get DEFIO on Google Play",
    back: "Back to sign in",
  },
  premium: {
    icon: "✦",
    title: "DEFIO on the web is part of Premium",
    text: "Your dashboard, food diary and imports on a computer come with DEFIO Premium.",
    steps: ["Open DEFIO on your phone.", "Go to Settings › Account and choose Premium.", "Come back here and sign in again."],
    cta: "Open DEFIO on Google Play",
    back: "Back to sign in",
  },
  problem: {
    icon: "!",
    title: "We couldn't check your account",
    text: "Something went wrong on our side. Please try again in a few minutes.",
    steps: [],
    cta: "Get DEFIO on Google Play",
    back: "Back to sign in",
  },
};

function showGate(kind, extra) {
  const g = GATES[kind];
  $("gate-icon").textContent = g.icon;
  $("gate-title").textContent = g.title;
  $("gate-text").textContent = extra ? `${g.text} ${extra}` : g.text;
  $("gate-steps").replaceChildren(...g.steps.map((t, i) => h("div", {}, h("b", { text: i + 1 }), h("span", { text: t }))));
  $("gate-steps").hidden = g.steps.length === 0;
  $("gate-cta").textContent = g.cta;
  $("gate-back").textContent = g.back;
  show("gate");
}

/** After sign-in: Premium members see the dashboard; anyone else is signed
 *  out again and told why. Checked by the database (web_access). */
async function enter() {
  show("boot");
  const { data: userData } = await sb.auth.getUser();
  state.user = userData?.user || null;
  if (!state.user) { showSignIn(); return; }
  const { data: access, error } = await sb.rpc("web_access");
  if (error || !access) {
    await sb.auth.signOut();
    showGate("problem");
    return;
  }
  state.access = access;
  if (access.web_only_new) {
    // Made a moment ago by the Google button here: not a real DEFIO account.
    await sb.rpc("cancel_web_signup");
    await signOut(false);
    showGate("nogoogle");
    return;
  }
  if (!access.premium) {
    await signOut(false);
    let extra = "";
    if (access.trial_ends_at) {
      const ended = new Date(access.trial_ends_at);
      extra = `Your free trial ended on ${ended.toLocaleDateString("en-GB", { day: "numeric", month: "long" })}.`;
    }
    showGate("premium", extra);
    return;
  }
  await loadData();
  show("dash");
  render();
}

async function signOut(reload) {
  try { window.google?.accounts?.id?.disableAutoSelect(); } catch { /* not loaded */ }
  await sb.auth.signOut();
  state.user = null; state.prefs = {}; state.diary = {}; state.inbox = [];
  if (reload) showSignIn();
}

// ---- data ----

function pref(key) {
  const v = state.prefs[key];
  return v && typeof v === "object" && "v" in v ? v.v : v;
}

function prefJson(key, fallback) {
  const v = pref(key);
  if (typeof v !== "string") return fallback;
  try { return JSON.parse(v); } catch { return fallback; }
}

async function loadData() {
  const [backup, inbox] = await Promise.all([
    sb.from("cloud_backups").select("data, saved_at").maybeSingle(),
    sb.from("web_inbox").select("id, kind, day, payload, created_at, origin").order("created_at"),
  ]);
  state.prefs = {};
  state.backupSaved = null;
  if (backup.data?.data) {
    try {
      const parsed = JSON.parse(backup.data.data);
      state.prefs = parsed.prefs || {};
      state.backupSaved = new Date(backup.data.saved_at);
    } catch { /* unreadable: shown as no backup */ }
  }
  state.inbox = inbox.data || [];
  state.diary = prefJson("food_diary_v1", {});
  state.profile = prefJson("profile", null);
  state.summary = prefJson("web_summary_v1", null);
  const units = pref("units_v1");
  if (Array.isArray(units) && units.length === 3) state.units = units;
}

/** Nutrients of a diary entry: the food's figures × portion × amount. */
function entryNutrients(e) {
  const n = e.food?.nutrients || {};
  const t = (e.portion?.bases || 0) * (e.count || 0);
  const out = { kcal: (n.kcal || 0) * t };
  for (const k of ["protein", "carbs", "fat", "fibre", "sugar", "satFat", "salt"]) out[k] = n[k] === undefined || n[k] === null ? null : n[k] * t;
  return out;
}

function addUp(list) {
  const sum = { kcal: 0, protein: null, carbs: null, fat: null, fibre: null };
  for (const e of list) {
    const n = entryNutrients(e);
    sum.kcal += n.kcal;
    for (const k of ["protein", "carbs", "fat", "fibre"]) if (n[k] !== null) sum[k] = (sum[k] || 0) + n[k];
  }
  return sum;
}

function amountText(e) {
  const l = e.portion?.label || "";
  return l === "g" || l === "ml" ? `${shortNum(e.count)} ${l}` : `${shortNum(e.count)} × ${l}`;
}

/** The day's entries: from the backup, plus food added here that the phone
 *  hasn't collected yet (pending). */
function entriesOn(day) {
  const key = dayKey(day);
  const saved = (state.diary[key] || []).map(e => ({ ...e, pending: false }));
  const waiting = state.inbox.filter(r => r.kind === "food" && r.day === key).map(r => ({ ...r.payload, pending: true, rowId: r.id }));
  return [...saved, ...waiting];
}

function targetOn(day) {
  const t = prefJson("day_targets_v1", {})[dayKey(day)];
  if (typeof t === "number") return t;
  if (t && typeof t.c === "number") return t.c;
  return state.summary?.calories ?? null;
}

function dayLog(day) { return prefJson("day_log_v1", {})[dayKey(day)] || null; }

function weightUnit() { return state.units[0] || "kg"; }

function weightText(kg) {
  const u = weightUnit();
  if (u === "lb") return `${shortNum(Math.round(kg / 0.45359237 * 10) / 10)} lb`;
  if (u === "st") {
    const lb = kg / 0.45359237;
    let st = Math.floor(lb / 14), rest = Math.round(lb - st * 14);
    if (rest === 14) { st++; rest = 0; }
    return `${st} st ${rest} lb`;
  }
  return `${shortNum(Math.round(kg * 10) / 10)} kg`;
}

function weighIns() {
  const list = [];
  for (const w of prefJson("weight_log_v1", [])) {
    const at = new Date(w.at);
    if (!isNaN(at) && typeof w.kg === "number") list.push({ day: dayKey(at), kg: w.kg, pending: false });
  }
  const p = state.profile;
  if (p?.weightKg && p.weightAt) {
    const at = new Date(p.weightAt);
    if (!isNaN(at)) list.push({ day: dayKey(at), kg: p.weightKg, pending: false });
  }
  for (const r of state.inbox) if (r.kind === "weight") list.push({ day: r.day, kg: r.payload.kg, pending: true });
  const byDay = new Map();
  for (const w of list) byDay.set(w.day, w); // the last one that day wins
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
}

// ---- dashboard ----

function render() {
  const day = state.day, isToday = sameDay(day, today());
  const name = state.profile?.name?.trim();
  const hour = new Date().getHours();
  const hello = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  $("hello").textContent = name ? `${hello}, ${name}` : hello;
  $("hello-eyebrow").textContent = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  $("day-label").textContent = isToday ? "Today" : sameDay(day, plusDays(today(), -1)) ? "Yesterday" : fmtDay(day);
  $("next-day").disabled = isToday;

  const email = state.user?.email || "";
  $("me-email").textContent = email;
  $("me-name").textContent = name || "Your account";
  const pic = state.user?.user_metadata?.avatar_url;
  const av = $("avatar");
  av.replaceChildren(pic && /^https:\/\/lh3\.googleusercontent\.com\//.test(pic)
    ? h("img", { src: pic, alt: "", referrerpolicy: "no-referrer" })
    : (name || email || "?").trim().charAt(0).toUpperCase());

  const sync = $("sync");
  if (state.backupSaved) {
    sync.textContent = `Phone backup ${ago(state.backupSaved)}`;
    sync.title = state.backupSaved.toLocaleString("en-GB");
    sync.classList.toggle("stale", Date.now() - state.backupSaved > 24 * 3600e3);
  } else {
    sync.textContent = "No phone backup yet";
    sync.classList.add("stale");
  }

  const notice = $("notice");
  if (!state.backupSaved) {
    notice.hidden = false;
    notice.replaceChildren(h("strong", { text: "Your phone hasn't backed up yet. " }),
      "Open DEFIO on your phone and go to Settings › Account › Back up now. Your diary and progress then show here. You can already add food below.");
  } else if (!state.summary) {
    notice.hidden = false;
    notice.replaceChildren(h("strong", { text: "Update DEFIO on your phone " }),
      "to see your macro targets and goal here. Everything else is up to date.");
  } else notice.hidden = true;

  renderToday(day);
  renderMacros(day);
  renderGoal();
  renderMeals(day);
  renderWeek(day);
  renderWeight();
  renderSteps(day);
}

function renderToday(day) {
  const entries = entriesOn(day);
  const eaten = addUp(entries).kcal;
  const target = targetOn(day);
  const log = dayLog(day);
  const burned = typeof log?.b === "number" ? log.b : null;
  const isToday = sameDay(day, today());
  $("today-sub").textContent = isToday ? "So far today" : fmtDay(day);

  const share = target ? eaten / target : 0;
  const over = target && eaten > target;
  const size = 168, r = 72, c = 2 * Math.PI * r;
  const arc = s("circle", {
    class: "ring-arc", cx: 84, cy: 84, r, fill: "none", stroke: over ? OVER : "url(#ringGrad)", "stroke-width": 12,
    "stroke-linecap": "round", "stroke-dasharray": c, "stroke-dashoffset": c, transform: "rotate(-90 84 84)",
  });
  const svg = s("svg", { width: size, height: size, viewBox: `0 0 ${size} ${size}`, role: "img",
    "aria-label": target ? `${kcalText(eaten)} of ${kcalText(target)} kcal eaten` : `${kcalText(eaten)} kcal eaten` },
    s("defs", {}, s("linearGradient", { id: "ringGrad", x1: 0, y1: 1, x2: 1, y2: 0 },
      s("stop", { offset: 0, "stop-color": "#3FC98E" }), s("stop", { offset: 1, "stop-color": "#C8FF2E" }))),
    s("circle", { cx: 84, cy: 84, r, fill: "none", stroke: TRACK, "stroke-width": 12 }), arc);
  const left = target ? target - eaten : null;
  const mid = h("div", { class: "ring-mid" },
    h("b", { text: left === null ? kcalText(eaten) : kcalText(Math.abs(left)) }),
    h("span", { text: left === null ? "kcal eaten" : left >= 0 ? "kcal left" : "kcal over" }));
  $("ring").replaceChildren(svg, mid);
  requestAnimationFrame(() => arc.setAttribute("stroke-dashoffset", c * (1 - Math.min(1, share))));

  const stat = (label, value, unit, cls) => h("div", {}, h("dt", { text: label }), h("dd", { class: cls || null }, value, unit ? h("small", { text: unit }) : null));
  const deficit = burned !== null && eaten > 0 ? burned - eaten : null;
  const steps = typeof log?.s === "number" ? log.s : null;
  $("today-stats").replaceChildren(
    stat("Eaten", kcalText(eaten), "kcal"),
    stat("Target", target ? kcalText(target) : "–", target ? "kcal" : ""),
    stat("Burned", burned !== null ? kcalText(burned) : "–", burned !== null ? "kcal" : ""),
    stat(deficit !== null && deficit < 0 ? "Surplus" : "Deficit", deficit !== null ? kcalText(Math.abs(deficit)) : "–", deficit !== null ? "kcal" : "", deficit === null ? null : state.summary?.goal === "lose" || !state.summary ? (deficit >= 0 ? "good" : "warn") : null),
    stat("Steps", steps !== null ? steps.toLocaleString("en-GB") : "–"),
    stat("Foods", String(entries.length)),
  );
}

function renderMacros(day) {
  const sum = addUp(entriesOn(day));
  const t = state.summary;
  $("macros-sub").textContent = t ? "Eaten / target" : "Eaten";
  const rows = [["Protein", "protein"], ["Carbs", "carbs"], ["Fat", "fat"], ["Fibre", "fibre"]].map(([label, k]) => {
    const v = sum[k], goal = t?.[k];
    const share = goal ? Math.min(1, (v || 0) / goal) : 0;
    const over = goal && k !== "protein" && k !== "fibre" && (v || 0) > goal * 1.05;
    return h("div", {},
      h("div", { class: "macro-top" }, h("b", { text: label }), h("span", { text: goal ? `${gramText(v || 0)} / ${goal} g` : v === null ? "Not listed" : `${gramText(v)} g` })),
      h("div", { class: "track" }, h("i", { class: over ? "over" : null, style: `width:${goal ? Math.round(share * 100) : 0}%` })));
  });
  $("macros").replaceChildren(...rows);
}

function renderGoal() {
  const t = state.summary, p = state.profile;
  const box = $("goal");
  if (!p) { $("goal-sub").textContent = ""; box.replaceChildren(h("p", { class: "muted", text: "Your goal shows here once your phone has backed up." })); return; }
  const goal = t?.goalLabel || { lose: "Lose fat", maintain: "Maintain", muscle: "Build muscle", gain: "Gain mass" }[p.goal] || "Goal";
  $("goal-sub").textContent = goal;
  const ws = weighIns();
  const current = ws.length ? ws[ws.length - 1].kg : p.weightKg;
  const target = p.targetWeightKg;
  const lines = [];
  if (p.goal !== "maintain" && target) {
    const diff = Math.abs(current - target);
    lines.push(["Target", weightText(target)]);
    lines.push([p.goal === "lose" ? "To lose" : "To gain", diff < 0.05 ? "Reached" : weightText(diff)]);
    if (t?.weeksToTarget) {
      const when = plusDays(today(), t.weeksToTarget * 7);
      lines.push(["Goal date", when.toLocaleDateString("en-GB", { month: "long", year: "numeric" })]);
    }
  }
  if (t?.calories) lines.push(["Daily target", `${kcalText(t.calories)} kcal`]);
  const debt = currentDebt();
  if (p.goal === "lose" && debt !== null) lines.push(["Calorie debt", debt > 0 ? `${kcalText(debt)} kcal` : "None"]);
  box.replaceChildren(
    h("div", { class: "goal-big" }, weightText(current), h("small", { text: "now" })),
    h("div", { class: "goal-lines" }, ...lines.map(([a, b]) => h("div", {}, h("span", { text: a }), h("span", { text: b })))));
}

function currentDebt() {
  const ledger = prefJson("calorie_debt_v2", null);
  if (!ledger || typeof ledger !== "object") return null;
  const days = Object.keys(ledger).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort();
  if (!days.length) return null;
  const last = ledger[days[days.length - 1]];
  return typeof last?.x === "number" ? last.x : null;
}

function renderMeals(day) {
  const entries = entriesOn(day);
  const total = addUp(entries).kcal;
  $("diary-sub").textContent = entries.length ? `${kcalText(total)} kcal · ${fmtDay(day)}` : fmtDay(day);
  const cards = [];
  for (const [meal, label] of MEALS) {
    const list = entries.filter(e => e.meal === meal);
    if (meal === "extras" && !list.length) continue;
    const kcal = addUp(list).kcal;
    cards.push(h("div", { class: "meal" },
      h("div", { class: "meal-head" }, h("h3", { text: label }), h("span", { class: "kcal", text: list.length ? `${kcalText(kcal)} kcal` : "" })),
      list.length ? list.map(e => {
        const n = entryNutrients(e);
        const sub = [e.food?.brand, amountText(e), n.protein !== null ? `P ${gramText(n.protein)} g` : null].filter(Boolean).join(" · ");
        return h("div", { class: "item" },
          h("div", { class: "item-main" },
            h("div", { class: "item-name", title: e.food?.name || "", text: e.food?.name || "Food" }),
            h("div", { class: "item-sub" }, e.pending ? h("span", { class: "pending", title: "Reaches your phone next time you open DEFIO", text: "Waiting for phone" }) : null, sub)),
          h("span", { class: "item-kcal", text: kcalText(n.kcal) }),
          e.pending ? h("button", { type: "button", class: "x", "aria-label": `Remove ${e.food?.name || "food"}`, title: "Remove", onclick: () => removePending(e.rowId) }, "✕") : null);
      }) : h("div", { class: "meal-empty", text: "Nothing logged" }),
      h("button", { type: "button", class: "add", onclick: () => openAdd(meal) }, `+ Add to ${label}`)));
  }
  $("meals").replaceChildren(...cards);
}

async function removePending(id) {
  const { error } = await sb.from("web_inbox").delete().eq("id", id);
  if (error) { toast("Couldn't remove it. Check your connection."); return; }
  state.inbox = state.inbox.filter(r => r.id !== id);
  render();
  toast("Removed");
}

// ---- charts ----

const tip = $("tip");
function showTip(evt, title, lines) {
  tip.replaceChildren(h("b", { text: title }), ...lines.map(l => h("div", { text: l })));
  tip.hidden = false;
  const x = Math.min(window.innerWidth - tip.offsetWidth - 12, evt.clientX + 14);
  const y = Math.max(12, evt.clientY - tip.offsetHeight - 12);
  tip.style.left = `${x}px`; tip.style.top = `${y}px`;
}
function hideTip() { tip.hidden = true; }

function niceMax(v) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

/** Bars for one series with a reference mark per bar (the target). */
function barChart(box, data, opts) {
  const W = 360, H = 200, L = 40, R = 6, T = 10, B = 26;
  const hasAny = data.some(d => d.value > 0);
  if (!hasAny) { box.replaceChildren(h("div", { class: "empty", text: opts.empty })); return; }
  const top = niceMax(Math.max(...data.map(d => Math.max(d.value || 0, d.ref || 0))) * 1.08);
  const y = v => T + (H - T - B) * (1 - v / top);
  const slot = (W - L - R) / data.length, bw = Math.min(28, slot * 0.52);
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": opts.label });
  for (const f of [0, 0.5, 1]) {
    const v = top * f;
    svg.append(s("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: GRID, "stroke-width": 1 }));
    svg.append(s("text", { x: L - 8, y: y(v) + 4, "text-anchor": "end", fill: INK_DIM, "font-size": 10, "font-family": "Inter, sans-serif" }, opts.axis(v)));
  }
  data.forEach((d, i) => {
    const cx = L + slot * i + slot / 2;
    const v = d.value || 0;
    if (v > 0) {
      const x = cx - bw / 2, y0 = y(0), y1 = y(v), r = Math.min(4, (y0 - y1) / 2, bw / 2);
      const path = `M${x},${y0} V${y1 + r} Q${x},${y1} ${x + r},${y1} H${x + bw - r} Q${x + bw},${y1} ${x + bw},${y1 + r} V${y0} Z`;
      svg.append(s("path", { d: path, fill: d.over ? OVER : ACCENT, opacity: d.dim ? 0.45 : 1 }));
    }
    if (d.ref) svg.append(s("line", { x1: cx - slot * 0.38, x2: cx + slot * 0.38, y1: y(d.ref), y2: y(d.ref), stroke: "#B7BFBA", "stroke-width": 1.5, "stroke-dasharray": "3 3" }));
    svg.append(s("text", { x: cx, y: H - 8, "text-anchor": "middle", fill: d.strong ? "#F2F5F3" : INK_DIM, "font-size": 10.5, "font-weight": d.strong ? 600 : 400, "font-family": "Inter, sans-serif" }, d.label));
    const hit = s("rect", { x: cx - slot / 2, y: T, width: slot, height: H - T - B + 4, fill: "transparent" });
    hit.addEventListener("mousemove", e => showTip(e, d.tipTitle, d.tip));
    hit.addEventListener("mouseleave", hideTip);
    svg.append(hit);
  });
  box.replaceChildren(svg, opts.foot || "");
}

function renderWeek(day) {
  const days = Array.from({ length: 7 }, (_, i) => plusDays(day, i - 6));
  let sum = 0, n = 0;
  const data = days.map(d => {
    const entries = entriesOn(d);
    const eaten = addUp(entries).kcal;
    const target = targetOn(d);
    if (entries.length) { sum += eaten; n++; }
    const log = dayLog(d);
    const lines = [entries.length ? `Eaten ${kcalText(eaten)} kcal` : "Nothing logged"];
    if (target) lines.push(`Target ${kcalText(target)} kcal`);
    if (typeof log?.b === "number") lines.push(`Burned ${kcalText(log.b)} kcal`);
    return {
      label: d.toLocaleDateString("en-GB", { weekday: "short" }).slice(0, 3), value: eaten, ref: entries.length ? target : null,
      over: target && eaten > target * 1.0, strong: sameDay(d, day), tipTitle: fmtDay(d), tip: lines,
    };
  });
  $("week-sub").textContent = n ? `Average ${kcalText(sum / n)} kcal` : "";
  barChart($("week-chart"), data, {
    label: "Calories eaten each day for the last 7 days", empty: "No food logged in these 7 days yet.",
    axis: v => (v >= 1000 ? `${shortNum(v / 1000)}k` : String(Math.round(v))),
    foot: h("div", { class: "chart-foot" }, h("span", { class: "key" }, h("i", {}), "Daily target"), h("span", {}, "Over target bars in ", h("b", { text: "coral" }))),
  });
}

function renderSteps(day) {
  const days = Array.from({ length: 7 }, (_, i) => plusDays(day, i - 6));
  const goal = state.summary?.stepsGoal || state.profile?.stepsGoal || null;
  let sum = 0, n = 0;
  const data = days.map(d => {
    const log = dayLog(d);
    const v = typeof log?.s === "number" ? log.s : 0;
    if (v > 0) { sum += v; n++; }
    return {
      label: d.toLocaleDateString("en-GB", { weekday: "short" }).slice(0, 3), value: v, ref: goal, strong: sameDay(d, day),
      tipTitle: fmtDay(d), tip: [v ? `${v.toLocaleString("en-GB")} steps` : "Not synced", goal ? `Goal ${goal.toLocaleString("en-GB")}` : ""].filter(Boolean),
    };
  });
  $("steps-sub").textContent = n ? `Average ${Math.round(sum / n).toLocaleString("en-GB")}` : "";
  barChart($("steps-chart"), data, {
    label: "Steps each day for the last 7 days", empty: "Steps show here once your phone has synced them.",
    axis: v => (v >= 1000 ? `${shortNum(v / 1000)}k` : String(Math.round(v))),
    foot: goal ? h("div", { class: "chart-foot" }, h("span", { class: "key" }, h("i", {}), `Goal ${goal.toLocaleString("en-GB")} steps`)) : null,
  });
}

function renderWeight() {
  const box = $("weight-chart");
  const from = dayKey(plusDays(today(), -89));
  const pts = weighIns().filter(w => w.day >= from);
  if (pts.length < 2) {
    box.replaceChildren(h("div", { class: "empty", text: pts.length ? `Latest: ${weightText(pts[0].kg)}. Add another weigh-in to see the trend.` : "Weigh-ins you add show here." }));
    return;
  }
  const W = 360, H = 200, L = 44, R = 10, T = 12, B = 26;
  const u = weightUnit();
  const conv = kg => (u === "kg" ? kg : kg / 0.45359237);
  const vals = pts.map(p => conv(p.kg));
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const padV = Math.max(0.5, (hi - lo) * 0.25); lo -= padV; hi += padV;
  const t0 = fromKey(pts[0].day).getTime(), t1 = Math.max(t0 + 864e5, fromKey(pts[pts.length - 1].day).getTime());
  const x = d => L + (W - L - R) * ((fromKey(d).getTime() - t0) / (t1 - t0));
  const y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Weight from ${weightText(pts[0].kg)} to ${weightText(pts[pts.length - 1].kg)}` });
  svg.append(s("defs", {}, s("linearGradient", { id: "wfill", x1: 0, y1: 0, x2: 0, y2: 1 },
    s("stop", { offset: 0, "stop-color": ACCENT, "stop-opacity": 0.18 }), s("stop", { offset: 1, "stop-color": ACCENT, "stop-opacity": 0 }))));
  for (const f of [0, 0.5, 1]) {
    const v = lo + (hi - lo) * f;
    svg.append(s("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: GRID }));
    svg.append(s("text", { x: L - 8, y: y(v) + 4, "text-anchor": "end", fill: INK_DIM, "font-size": 10, "font-family": "Inter, sans-serif" }, shortNum(Math.round(v * 10) / 10)));
  }
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(p.day).toFixed(1)},${y(conv(p.kg)).toFixed(1)}`).join(" ");
  svg.append(s("path", { d: `${line} L${x(pts[pts.length - 1].day)},${H - B} L${x(pts[0].day)},${H - B} Z`, fill: "url(#wfill)" }));
  svg.append(s("path", { d: line, fill: "none", stroke: ACCENT, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
  const cross = s("line", { y1: T, y2: H - B, stroke: "#B7BFBA", "stroke-width": 1, opacity: 0 });
  const dot = s("circle", { r: 5, fill: ACCENT, stroke: "#111412", "stroke-width": 2, opacity: 0 });
  svg.append(cross);
  for (const p of pts) svg.append(s("circle", { cx: x(p.day), cy: y(conv(p.kg)), r: 3, fill: p.pending ? "#E8B65A" : ACCENT }));
  svg.append(dot);
  const first = fromKey(pts[0].day), last = fromKey(pts[pts.length - 1].day);
  const lab = d => d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  svg.append(s("text", { x: L, y: H - 8, fill: INK_DIM, "font-size": 10.5, "font-family": "Inter, sans-serif" }, lab(first)));
  svg.append(s("text", { x: W - R, y: H - 8, "text-anchor": "end", fill: INK_DIM, "font-size": 10.5, "font-family": "Inter, sans-serif" }, lab(last)));
  const hit = s("rect", { x: L, y: T, width: W - L - R, height: H - T - B, fill: "transparent" });
  hit.addEventListener("mousemove", e => {
    const rect = svg.getBoundingClientRect();
    const mx = (e.clientX - rect.left) * (W / rect.width);
    let best = pts[0];
    for (const p of pts) if (Math.abs(x(p.day) - mx) < Math.abs(x(best.day) - mx)) best = p;
    const bx = x(best.day), by = y(conv(best.kg));
    cross.setAttribute("x1", bx); cross.setAttribute("x2", bx); cross.setAttribute("opacity", 0.5);
    dot.setAttribute("cx", bx); dot.setAttribute("cy", by); dot.setAttribute("opacity", 1);
    showTip(e, fmtDay(fromKey(best.day)), [weightText(best.kg), best.pending ? "Waiting for your phone" : ""].filter(Boolean));
  });
  hit.addEventListener("mouseleave", () => { cross.setAttribute("opacity", 0); dot.setAttribute("opacity", 0); hideTip(); });
  svg.append(hit);
  const change = pts[pts.length - 1].kg - pts[0].kg;
  box.replaceChildren(svg, h("div", { class: "chart-foot" },
    h("span", {}, "Latest ", h("b", { text: weightText(pts[pts.length - 1].kg) })),
    h("span", {}, "Change ", h("b", { text: `${change < 0 ? "−" : change > 0 ? "+" : ""}${weightText(Math.abs(change))}` }))));
}

// ---- dashboard controls ----

function wireDashboard() {
  $("prev-day").addEventListener("click", () => { state.day = plusDays(state.day, -1); render(); });
  $("next-day").addEventListener("click", () => { if (!sameDay(state.day, today())) { state.day = plusDays(state.day, 1); render(); } });
  $("day-label").addEventListener("click", () => { state.day = today(); render(); });
  const meBtn = $("me-btn"), menu = $("me-menu");
  meBtn.addEventListener("click", e => { e.stopPropagation(); menu.hidden = !menu.hidden; meBtn.setAttribute("aria-expanded", String(!menu.hidden)); });
  document.addEventListener("click", e => { if (!menu.hidden && !menu.contains(e.target)) { menu.hidden = true; meBtn.setAttribute("aria-expanded", "false"); } });
  $("signout").addEventListener("click", () => { menu.hidden = true; signOut(true); });
  $("refresh").addEventListener("click", async () => { menu.hidden = true; await loadData(); render(); toast("Up to date with your phone's latest backup"); });
  $("open-add").addEventListener("click", () => openAdd(null));
  $("open-import").addEventListener("click", openImport);
  $("open-weight").addEventListener("click", openWeight);
  for (const d of document.querySelectorAll("dialog")) {
    d.addEventListener("click", e => { if (e.target === d) d.close(); });
    d.querySelectorAll("[data-close]").forEach(b => b.addEventListener("click", () => d.close()));
  }
  wireAdd();
  wireImport();
  wireWeight();
}

async function addToInbox(rows) {
  const { data, error } = await sb.from("web_inbox").insert(rows).select("id, kind, day, payload, created_at, origin");
  if (error) {
    if (error.code === "42501") throw new Error("Adding from the web needs DEFIO Premium. Check your Premium in the app.");
    if (error.code === "P0001") throw new Error(error.message);
    throw new Error("Couldn't save. Check your connection and try again.");
  }
  state.inbox.push(...(data || []));
  return data || [];
}

// ---- add food ----

const add = { meal: null, food: null, results: [], token: 0, timer: 0 };

function mealForNow() {
  const hr = new Date().getHours();
  return hr < 11 ? "breakfast" : hr < 15 ? "lunch" : hr < 21 ? "dinner" : "snacks";
}

function openAdd(meal) {
  add.meal = meal || (sameDay(state.day, today()) ? mealForNow() : "snacks");
  $("add-h").textContent = meal ? `Add to ${MEAL_LABEL[meal]}` : "Add food";
  showPick(false);
  setTab("search");
  renderList("mine"); renderList("recent");
  $("add-dialog").showModal();
  $("search-q").focus();
}

function setTab(tab) {
  document.querySelectorAll("#add-dialog [data-tab]").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
  document.querySelectorAll("#add-dialog [data-pane]").forEach(p => { p.hidden = p.dataset.pane !== tab; });
}

function showPick(on) {
  $("pick").hidden = !on;
  document.querySelector("#add-dialog .sheet-body").hidden = on;
  document.querySelector("#add-dialog .tabs").hidden = on;
}

function foodKey(f) { return f.barcode || f.id || `${f.source}:${(f.name || "").toLowerCase()}:${f.brand || ""}`; }

function per100Line(f) {
  const n = f.nutrients || {};
  const basis = f.basis || "100 g";
  return { kcal: n.kcal || 0, basis: basis === "serving" ? "per serving" : `per ${basis}` };
}

function resultRow(f) {
  const p = per100Line(f);
  return h("li", {}, h("button", { type: "button", class: "result", onclick: () => pickFood(f) },
    h("div", { class: "item-main" },
      h("div", { class: "item-name", text: f.name }),
      h("div", { class: "item-sub", text: [f.brand, f.source === "usda" ? "USDA" : f.source === "openFoodFacts" ? null : f.source === "mine" ? "My food" : null].filter(Boolean).join(" · ") || " " })),
    h("div", { class: "item-kcal" }, `${kcalText(p.kcal)} kcal`, h("small", { text: p.basis })),
    h("span", { class: "plus", "aria-hidden": "true" }, "+")));
}

function renderList(which) {
  const all = prefJson(which === "mine" ? "my_foods_v1" : "recent_foods_v1", []);
  const q = $(`${which}-q`).value.trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  const list = all.filter(f => !words.length || words.every(w => `${f.name} ${f.brand || ""}`.toLowerCase().includes(w)));
  const ul = $(`${which}-results`);
  if (!list.length) {
    ul.replaceChildren(h("li", { class: "meal-empty", text: all.length ? "Nothing matches." : which === "mine" ? "Foods you create in the app show here." : "Foods you log on your phone show here." }));
  } else ul.replaceChildren(...list.slice(0, 80).map(resultRow));
}

function wireAdd() {
  document.querySelectorAll("#add-dialog [data-tab]").forEach(b => b.addEventListener("click", () => setTab(b.dataset.tab)));
  $("mine-q").addEventListener("input", () => renderList("mine"));
  $("recent-q").addEventListener("input", () => renderList("recent"));
  $("search-form").addEventListener("submit", e => { e.preventDefault(); clearTimeout(add.timer); runSearch(true); });
  $("search-q").addEventListener("input", () => {
    clearTimeout(add.timer);
    if ($("search-q").value.trim().length >= 3) add.timer = setTimeout(() => runSearch(false), 450);
  });
  $("quick-form").addEventListener("submit", e => {
    e.preventDefault();
    const f = e.target.elements;
    const num = el => { const v = el.value.trim(); if (!v) return null; const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : NaN; };
    const kcal = num(f.kcal), protein = num(f.protein), carbs = num(f.carbs), fat = num(f.fat);
    const name = f.name.value.trim();
    if (!name || kcal === null || [kcal, protein, carbs, fat].some(Number.isNaN) || kcal > 5000) { toast("Add a name and the calories (up to 5,000)."); return; }
    const nutrients = { kcal };
    if (protein !== null) nutrients.protein = protein;
    if (carbs !== null) nutrients.carbs = carbs;
    if (fat !== null) nutrients.fat = fat;
    pickFood({ name: name.slice(0, 80), nutrients, basis: "serving", portions: [{ label: "serving", bases: 1 }], source: "mine" });
  });
  $("pick-back").addEventListener("click", () => showPick(false));
  for (const id of ["pick-count", "pick-portion"]) $(id).addEventListener("input", pickSum);
  $("pick-add").addEventListener("click", pickAdd);
}

async function runSearch(full) {
  const q = $("search-q").value.trim();
  if (q.length < 2) return;
  const token = ++add.token;
  const ul = $("search-results");
  ul.replaceChildren(...Array.from({ length: 5 }, () => h("li", { class: "skeleton" })));
  $("search-note").textContent = "Searching…";
  const tasks = [searchOff(q)];
  if (full) tasks.push(searchUsda(q));
  const settled = await Promise.allSettled(tasks);
  if (token !== add.token) return;
  const lists = settled.map(r => (r.status === "fulfilled" ? r.value : []));
  const merged = [], seen = new Set();
  const max = Math.max(...lists.map(l => l.length));
  for (let i = 0; i < max; i++) for (const l of lists) {
    const f = l[i]; if (!f) continue;
    const k = foodKey(f); if (seen.has(k)) continue;
    seen.add(k); merged.push(f);
  }
  if (!merged.length) {
    const failed = settled.every(r => r.status === "rejected");
    ul.replaceChildren(h("li", { class: "meal-empty", text: failed ? "The food databases didn't answer. Try again in a moment." : "No foods found. Try fewer words, or use Quick add." }));
  } else ul.replaceChildren(...merged.slice(0, 40).map(resultRow));
  $("search-note").textContent = full ? "Open Food Facts and USDA databases." : "Press Search to include USDA too.";
}

const OFF_FIELDS = "code,product_name,product_name_en,generic_name,brands,nutriments,serving_size,serving_quantity,quantity,product_quantity,product_quantity_unit,nutriscore_grade";

async function getJson(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { Accept: "application/json" }, credentials: "omit", referrerPolicy: "no-referrer" });
    if (!res.ok) throw new Error(String(res.status));
    return await res.json();
  } finally { clearTimeout(timer); }
}

async function searchOff(q) {
  const data = await getJson(`https://search.openfoodfacts.org/search?q=${encodeURIComponent(q)}&page_size=24&fields=${OFF_FIELDS}`);
  return (data.hits || []).map(foodFromOff).filter(Boolean);
}

async function searchUsda(q) {
  const data = await getJson(`https://api.nal.usda.gov/fdc/v1/foods/search?api_key=DEMO_KEY&query=${encodeURIComponent(q)}&pageSize=20&dataType=${encodeURIComponent("Foundation,SR Legacy,Survey (FNDDS),Branded")}`);
  return (data.foods || []).map(foodFromUsda).filter(Boolean);
}

const num = v => { const n = typeof v === "string" ? parseFloat(v.replace(",", ".")) : v; return typeof n === "number" && Number.isFinite(n) ? n : null; };
const txt = v => (typeof v === "string" && v.trim() ? v.trim() : null);

/** The last weight or volume in label text: "2 biscuits (25 g)" -> 25 g. */
function readAmount(text) {
  const all = [...String(text).matchAll(/(\d+(?:[.,]\d+)?)\s*(kg|g|ml|cl|dl|l)\b/gi)];
  if (!all.length) return null;
  const m = all[all.length - 1];
  const v = parseFloat(m[1].replace(",", ".")), u = m[2].toLowerCase();
  const map = { g: [1, "g"], kg: [1000, "g"], ml: [1, "ml"], cl: [10, "ml"], dl: [100, "ml"], l: [1000, "ml"] };
  return { amount: v * map[u][0], unit: map[u][1] };
}

/** Same rules as the app (lib/food/food_search.dart foodFromOpenFoodFacts). */
function foodFromOff(p) {
  const name = txt(p.product_name) || txt(p.product_name_en) || txt(p.generic_name);
  if (!name) return null;
  const n = p.nutriments || {};
  const read = suffix => {
    const v = k => num(n[`${k}${suffix}`]);
    const kj = v("energy-kj");
    const kcal = v("energy-kcal") ?? (kj === null ? null : kj / 4.184);
    if (kcal === null) return null;
    const out = { kcal };
    for (const [k, key] of [["protein", "proteins"], ["carbs", "carbohydrates"], ["fat", "fat"], ["fibre", "fiber"], ["sugar", "sugars"], ["satFat", "saturated-fat"], ["salt", "salt"]]) {
      const x = v(key); if (x !== null) out[k] = x;
    }
    return out;
  };
  const liquid = (txt(p.product_quantity_unit) || "").toLowerCase() === "ml" || /\d\s*(ml|cl|l)\b/i.test(txt(p.quantity) || "");
  const unit = liquid ? "ml" : "g";
  const servingText = txt(p.serving_size);
  let servingAmount = num(p.serving_quantity);
  if (!(servingAmount > 0)) {
    const r = servingText ? readAmount(servingText) : null;
    servingAmount = r && r.unit === unit ? r.amount : null;
  }
  const servingLabel = t => (/^\s*[\d.,]+\s*(g|ml)\s*$/i.test(t) ? `1 serving (${t.trim()})` : t);
  const per100 = read("_100g"), perServing = read("_serving");
  let nutrients, basis; const portions = [];
  if (per100) {
    nutrients = per100; basis = `100 ${unit}`;
    if (servingAmount > 0) portions.push({ label: servingText ? servingLabel(servingText) : `1 serving (${shortNum(servingAmount)} ${unit})`, bases: servingAmount / 100 });
    portions.push({ label: unit, bases: 0.01 }, { label: `100 ${unit}`, bases: 1 });
  } else if (perServing) {
    nutrients = perServing; basis = "serving";
    portions.push({ label: servingText ? servingLabel(servingText) : "1 serving", bases: 1 });
    if (servingAmount > 0) portions.push({ label: unit, bases: 1 / servingAmount });
  } else return null;
  const code = txt(p.code);
  const grade = (txt(p.nutriscore_grade) || "").toLowerCase();
  const brand = txt(p.brands)?.split(",")[0].trim();
  const food = { name, nutrients, basis, portions, source: "openFoodFacts" };
  if (brand) food.brand = brand;
  if (code) { food.barcode = code; food.id = `off:${code}`; }
  if (/^[a-e]$/.test(grade)) food.nutriScore = grade;
  return food;
}

/** Same rules as the app (foodFromUsda). */
function foodFromUsda(f) {
  const description = txt(f.description);
  if (!description) return null;
  const values = {}, units = {};
  for (const it of f.foodNutrients || []) {
    const id = it.nutrientId, v = num(it.value);
    if (id === undefined || v === null) continue;
    values[id] = v; units[id] = String(it.unitName || "").toUpperCase();
  }
  const kcalFrom = id => (units[id] === "KCAL" ? values[id] : undefined);
  const kcal = kcalFrom(1008) ?? kcalFrom(2048) ?? kcalFrom(2047) ?? (values[1062] !== undefined ? values[1062] / 4.184 : undefined);
  if (kcal === undefined) return null;
  const liquid = String(f.servingSizeUnit || "").toLowerCase() === "ml";
  const unit = liquid ? "ml" : "g";
  const portions = [];
  const serving = num(f.servingSize);
  if (serving > 0) {
    const household = txt(f.householdServingFullText);
    portions.push({ label: household ? `${household} (${shortNum(serving)} ${unit})` : `1 serving (${shortNum(serving)} ${unit})`, bases: serving / 100 });
  }
  for (const m of f.foodMeasures || []) {
    const label = txt(m.disseminationText), grams = num(m.gramWeight);
    if (!label || !(grams > 0) || /quantity not specified/i.test(label)) continue;
    portions.push({ label: `${label} (${shortNum(grams)} g)`, bases: grams / 100 });
    if (portions.length >= 8) break;
  }
  portions.push({ label: unit, bases: 0.01 }, { label: `100 ${unit}`, bases: 1 });
  const nutrients = { kcal };
  const put = (k, v) => { if (v !== undefined && v !== null) nutrients[k] = v; };
  put("protein", values[1003]); put("carbs", values[1005]); put("fat", values[1004]); put("fibre", values[1079]);
  put("sugar", values[2000] ?? values[1063]); put("satFat", values[1258]);
  if (values[1093] !== undefined) nutrients.salt = values[1093] * 2.5 / 1000;
  const sentence = t => (t === t.toUpperCase() ? t[0] + t.slice(1).toLowerCase() : t);
  const title = t => (t === t.toUpperCase() ? t.toLowerCase().replace(/\b\w/g, c => c.toUpperCase()) : t);
  const brand = txt(f.brandName) || txt(f.brandOwner);
  const gtin = txt(f.gtinUpc);
  const food = { name: sentence(description), nutrients, basis: `100 ${unit}`, portions, source: "usda", id: `usda:${f.fdcId}` };
  if (brand) food.brand = title(brand);
  if (gtin && /^\d{8,14}$/.test(gtin)) food.barcode = gtin;
  return food;
}

function pickFood(food) {
  add.food = food;
  const portions = food.portions?.length ? food.portions : [{ label: "serving", bases: 1 }];
  food.portions = portions;
  const last = prefJson("food_last_amount_v1", {})[foodKey(food)];
  let pi = 0, count = null;
  if (last?.portion) {
    const i = portions.findIndex(p => p.label === last.portion.label);
    if (i >= 0) { pi = i; count = last.count; }
  }
  if (count === null) count = portions[pi].label === "g" || portions[pi].label === "ml" ? 100 : 1;
  $("pick-name").textContent = food.name;
  $("pick-brand").textContent = food.brand || "";
  $("pick-portion").replaceChildren(...portions.map((p, i) => h("option", { value: i, text: p.label, selected: i === pi })));
  $("pick-count").value = shortNum(count);
  $("pick-meal").replaceChildren(...MEALS.map(([k, l]) => h("option", { value: k, text: l, selected: k === add.meal })));
  $("pick-day").value = dayKey(state.day);
  $("pick-day").max = dayKey(plusDays(today(), 1));
  $("pick-source").textContent = { openFoodFacts: "From Open Food Facts. Figures come from the packet as people entered them.", usda: "From USDA FoodData Central.", mine: "Your own figures." }[food.source] || "";
  $("pick-note").textContent = "";
  $("pick-add").textContent = "Add";
  showPick(true);
  pickSum();
  $("pick-count").focus();
  $("pick-count").select();
}

function currentPick() {
  const f = add.food;
  const portion = f.portions[Number($("pick-portion").value) || 0];
  const count = Number($("pick-count").value);
  return { food: f, portion, count };
}

function pickSum() {
  const { food, portion, count } = currentPick();
  const ok = Number.isFinite(count) && count > 0;
  const n = ok ? entryNutrients({ food, portion, count }) : { kcal: 0 };
  const cell = (v, l, unit) => h("div", {}, h("b", { text: v === null || v === undefined ? "–" : unit === "kcal" ? kcalText(v) : `${gramText(v)} g` }), h("span", { text: l }));
  $("pick-sum").replaceChildren(cell(n.kcal, "kcal", "kcal"), cell(n.protein, "Protein"), cell(n.carbs, "Carbs"), cell(n.fat, "Fat"));
  $("pick-add").disabled = !ok || n.kcal > 20000;
}

async function pickAdd() {
  const { food, portion, count } = currentPick();
  const meal = $("pick-meal").value, day = $("pick-day").value;
  const note = $("pick-note");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > dayKey(plusDays(today(), 1))) { note.className = "form-note err"; note.textContent = "Choose a day up to tomorrow."; return; }
  const btn = $("pick-add");
  btn.disabled = true; btn.textContent = "Adding…";
  try {
    await addToInbox([{ kind: "food", day, payload: { food, meal, portion, count }, origin: "web" }]);
    state.day = fromKey(day);
    render();
    toast(`Added to ${MEAL_LABEL[meal]}. It reaches your phone next time you open DEFIO.`);
    add.meal = meal;
    showPick(false);
    $("search-q").focus();
  } catch (e) {
    note.className = "form-note err"; note.textContent = e.message;
  } finally {
    btn.disabled = false; btn.textContent = "Add";
  }
}

// ---- weights ----

function openWeight() {
  const form = $("weight-form");
  form.reset();
  const u = weightUnit();
  $("weight-unit-label").textContent = u === "lb" ? "Weight (lb)" : u === "st" ? "Stones" : "Weight (kg)";
  $("weight-lb-field").hidden = u !== "st";
  form.elements.day.value = dayKey(today());
  form.elements.day.max = dayKey(today());
  form.querySelector(".form-note").textContent = "";
  $("weight-dialog").showModal();
  form.elements.w.focus();
}

function wireWeight() {
  const form = $("weight-form");
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const note = form.querySelector(".form-note");
    const u = weightUnit();
    const w = Number(form.elements.w.value), lb = Number(form.elements.lb.value || 0);
    const kg = u === "lb" ? w * 0.45359237 : u === "st" ? (w * 14 + lb) * 0.45359237 : w;
    const day = form.elements.day.value;
    if (!Number.isFinite(kg) || kg < 30 || kg > 300) { note.className = "form-note err"; note.textContent = "That weight doesn't look right."; return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > dayKey(today())) { note.className = "form-note err"; note.textContent = "Choose today or an earlier day."; return; }
    const btn = form.querySelector("button");
    btn.disabled = true;
    try {
      await addToInbox([{ kind: "weight", day, payload: { kg: Math.round(kg * 100) / 100 }, origin: "web" }]);
      $("weight-dialog").close();
      render();
      toast("Weight saved. It reaches your phone next time you open DEFIO.");
    } catch (err) {
      note.className = "form-note err"; note.textContent = err.message;
    } finally { btn.disabled = false; }
  });
}

// ---- CSV import ----

const imp = { text: "", name: "", opts: {}, result: null, fresh: [] };

function openImport() {
  $("import-start").hidden = false;
  $("import-preview").hidden = true;
  $("csv-file").value = "";
  $("import-dialog").showModal();
}

function wireImport() {
  const drop = $("drop");
  $("csv-file").addEventListener("change", e => { if (e.target.files[0]) readCsvFile(e.target.files[0]); });
  drop.addEventListener("dragover", e => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", e => { e.preventDefault(); drop.classList.remove("over"); if (e.dataTransfer.files[0]) readCsvFile(e.dataTransfer.files[0]); });
  $("template").addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([window.DefioCSV.TEMPLATE], { type: "text/csv" }));
    const a = h("a", { href: url, download: "DEFIO food import template.csv" });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  });
  $("import-again").addEventListener("click", openImport);
  $("import-go").addEventListener("click", runImport);
}

async function readCsvFile(file) {
  if (file.size > 5 * 1024 * 1024) { toast("That file is too big (5 MB at most)."); return; }
  imp.text = await file.text();
  imp.name = file.name;
  imp.opts = {};
  parseImport();
}

function parseImport() {
  const r = window.DefioCSV.readFile(imp.text, imp.opts);
  if (r.error) { toast(r.error); return; }
  imp.result = r;
  // Leave out rows already in the diary (or waiting), so importing the same
  // file twice never logs it twice.
  const have = new Set();
  if (r.kind === "food") {
    for (const day of new Set(r.rows.map(x => x.day))) {
      for (const e of entriesOn(fromKey(day))) have.add(`${day}|${(e.food?.name || "").toLowerCase()}|${Math.round(entryNutrients(e).kcal)}`);
    }
    imp.fresh = r.rows.filter(x => !have.has(`${x.day}|${x.name.toLowerCase()}|${Math.round(x.kcal)}`));
  } else {
    const known = new Set(weighIns().map(w => `${w.day}|${Math.round(w.kg * 10)}`));
    imp.fresh = r.rows.filter(x => !known.has(`${x.day}|${Math.round(x.kg * 10)}`));
  }
  const futureCut = dayKey(plusDays(today(), 1));
  const future = imp.fresh.filter(x => x.day > futureCut).length;
  imp.fresh = imp.fresh.filter(x => x.day <= futureCut);
  const dupes = r.rows.length - imp.fresh.length - future;

  const tile = (v, l) => h("div", {}, h("b", { text: v }), h("span", { text: l }));
  $("import-summary").replaceChildren(
    tile(imp.fresh.length.toLocaleString("en-GB"), r.kind === "food" ? "foods to add" : "weights to add"),
    tile(String(new Set(imp.fresh.map(x => x.day)).size), "days"),
    tile(r.source || "CSV", imp.name.length > 28 ? imp.name.slice(0, 26) + "…" : imp.name),
  );

  const options = [];
  if (r.dateAmbiguous) {
    options.push(h("label", { class: "field" }, h("span", { text: "Dates like 03/04/2026 are" }),
      h("select", { onchange: e => { imp.opts.order = e.target.value; parseImport(); } },
        h("option", { value: "dmy", text: "Day / month (UK)", selected: r.order === "dmy" }),
        h("option", { value: "mdy", text: "Month / day (US)", selected: r.order === "mdy" }))));
  }
  if (r.kind === "weight") {
    options.push(h("label", { class: "field" }, h("span", { text: "Weights are in" }),
      h("select", { onchange: e => { imp.opts.weightUnit = e.target.value; parseImport(); } },
        ...[["kg", "Kilograms"], ["lb", "Pounds"], ["st", "Stones (decimal)"]].map(([v, l]) => h("option", { value: v, text: l, selected: r.weightUnit === v })))));
  }
  $("import-options").replaceChildren(...options);

  const table = $("import-table");
  if (r.kind === "food") {
    table.replaceChildren(
      h("thead", {}, h("tr", {}, ["Date", "Meal", "Food", "Amount", "kcal", "Protein", "Carbs", "Fat"].map((t, i) => h("th", { class: i >= 4 ? "num" : null, text: t })))),
      h("tbody", {}, imp.fresh.slice(0, 60).map(x => h("tr", {},
        h("td", { text: fmtDay(fromKey(x.day)) }), h("td", { text: MEAL_LABEL[x.meal] }), h("td", { text: x.name }),
        h("td", { text: x.amount ? `${shortNum(x.amount)} ${x.unit}`.trim() : "" }),
        h("td", { class: "num", text: kcalText(x.kcal) }),
        ...["protein", "carbs", "fat"].map(k => h("td", { class: "num", text: x[k] === null ? "–" : gramText(x[k]) }))))));
  } else {
    table.replaceChildren(
      h("thead", {}, h("tr", {}, h("th", { text: "Date" }), h("th", { class: "num", text: "Weight" }))),
      h("tbody", {}, imp.fresh.slice(0, 60).map(x => h("tr", {}, h("td", { text: fmtDay(fromKey(x.day)) }), h("td", { class: "num", text: weightText(x.kg) })))));
  }
  const notes = [];
  if (imp.fresh.length > 60) notes.push(`Showing the first 60 of ${imp.fresh.length.toLocaleString("en-GB")}.`);
  if (dupes > 0) notes.push(`${dupes} already in your diary, left out.`);
  if (future > 0) notes.push(`${future} dated in the future, left out.`);
  if (r.skipped.length) notes.push(`${r.skipped.length} row${r.skipped.length === 1 ? "" : "s"} couldn't be read (first: line ${r.skipped[0].line}, ${r.skipped[0].why}).`);
  if (r.tooMany) notes.push(`Only the first ${window.DefioCSV.LIMIT.toLocaleString("en-GB")} rows of ${r.tooMany.toLocaleString("en-GB")} are imported at a time.`);
  $("import-skipped").textContent = notes.join(" ");
  $("import-go").textContent = imp.fresh.length ? `Import ${imp.fresh.length.toLocaleString("en-GB")} ${r.kind === "food" ? (imp.fresh.length === 1 ? "food" : "foods") : imp.fresh.length === 1 ? "weight" : "weights"}` : "Nothing new to import";
  $("import-go").disabled = !imp.fresh.length;
  $("import-note").textContent = "";
  $("import-progress").hidden = true;
  $("import-start").hidden = true;
  $("import-preview").hidden = false;
}

async function runImport() {
  const r = imp.result, rows = imp.fresh;
  if (!rows.length) return;
  const go = $("import-go"), bar = $("import-progress"), note = $("import-note");
  go.disabled = true; $("import-again").disabled = true;
  bar.hidden = false; bar.firstElementChild.style.width = "0%";
  let done = 0;
  try {
    for (let i = 0; i < rows.length; i += 200) {
      const chunk = rows.slice(i, i + 200).map(x => (r.kind === "food"
        ? { kind: "food", day: x.day, payload: window.DefioCSV.entryFromRow(x), origin: "csv" }
        : { kind: "weight", day: x.day, payload: { kg: x.kg }, origin: "csv" }));
      await addToInbox(chunk);
      done += chunk.length;
      bar.firstElementChild.style.width = `${Math.round(done / rows.length * 100)}%`;
    }
    $("import-dialog").close();
    render();
    toast(`${done.toLocaleString("en-GB")} imported. They reach your phone next time you open DEFIO.`);
  } catch (e) {
    note.className = "form-note err";
    note.textContent = done ? `${done} imported, then: ${e.message}` : e.message;
    render();
  } finally {
    go.disabled = false; $("import-again").disabled = false;
  }
}

boot().catch(() => showSignIn("Something went wrong. Please refresh the page."));
