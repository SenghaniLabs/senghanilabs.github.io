// Reads food diary and weight CSV files for Defio on the web.
// Pure functions only (no page, no network), so they can be tested alone.
"use strict";

(function (root) {
  // ---- splitting the file into rows ----

  /** Splits CSV text into rows of cells. Handles quotes, "" inside quotes,
   *  CRLF, and comma, semicolon or tab separators (whichever the first line
   *  uses most). */
  function splitCsv(text) {
    text = String(text).replace(/^﻿/, "");
    const firstLine = text.split(/\r?\n/, 1)[0] || "";
    const counts = { ",": 0, ";": 0, "\t": 0 };
    let quoted = false;
    for (const ch of firstLine) {
      if (ch === '"') quoted = !quoted;
      else if (!quoted && ch in counts) counts[ch]++;
    }
    const sep = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
    const rows = [];
    let row = [], cell = "", inQ = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQ) {
        if (ch === '"') {
          if (text[i + 1] === '"') { cell += '"'; i++; } else inQ = false;
        } else cell += ch;
      } else if (ch === '"') inQ = true;
      else if (ch === sep) { row.push(cell); cell = ""; }
      else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        row.push(cell); cell = "";
        if (row.some(c => c.trim() !== "")) rows.push(row);
        row = [];
      } else cell += ch;
    }
    row.push(cell);
    if (row.some(c => c.trim() !== "")) rows.push(row);
    return rows.map(r => r.map(c => c.trim()));
  }

  // ---- understanding the headings ----

  const FIELDS = {
    date: ["date", "day", "logged", "logged on", "date logged", "timestamp", "time", "datetime", "entry date"],
    meal: ["meal", "meal name", "meal type", "mealtype", "group", "category"],
    food: ["food", "food name", "name", "description", "item", "product", "food item", "foods"],
    brand: ["brand", "brand name", "brands"],
    amount: ["amount", "quantity", "qty", "servings", "serving", "number of servings", "serving size", "portion"],
    unit: ["unit", "units", "serving unit", "measure"],
    kcal: ["calories", "kcal", "energy", "energy kcal", "cals", "calorie", "calories kcal"],
    kj: ["energy kj", "kj", "kilojoules"],
    protein: ["protein", "proteins"],
    carbs: ["carbs", "carbohydrates", "carbohydrate", "carb", "total carbohydrate", "net carbs"],
    fat: ["fat", "total fat", "fats"],
    fibre: ["fibre", "fiber", "dietary fiber", "dietary fibre"],
    sugar: ["sugar", "sugars", "total sugars"],
    satFat: ["saturated fat", "sat fat", "saturates", "saturated"],
    salt: ["salt"],
    sodium: ["sodium"],
    weight: ["weight", "body weight", "bodyweight", "weight kg", "weight lb", "weight lbs", "mass"],
  };

  /** "Fat (g)" -> {name: "fat", unit: "g"} */
  function cleanHeading(h) {
    const raw = String(h || "").toLowerCase();
    const unitMatch = raw.match(/\(([^)]*)\)|\[([^\]]*)\]/);
    const unit = unitMatch ? (unitMatch[1] || unitMatch[2] || "").trim() : "";
    const name = raw.replace(/\([^)]*\)|\[[^\]]*\]/g, " ").replace(/[_\-:]+/g, " ").replace(/\s+/g, " ").trim();
    return { name, unit };
  }

  /** Which column holds which field. Exact names first, then a heading
   *  that starts with a known name ("Protein total"). */
  function mapColumns(headings) {
    const cols = {};
    const cleaned = headings.map(cleanHeading);
    const take = (field, i) => { if (cols[field] === undefined && !Object.values(cols).includes(i)) cols[field] = i; };
    for (const [field, names] of Object.entries(FIELDS)) {
      cleaned.forEach((c, i) => { if (names.includes(c.name)) take(field, i); });
    }
    for (const [field, names] of Object.entries(FIELDS)) {
      if (cols[field] !== undefined) continue;
      cleaned.forEach((c, i) => {
        if (names.some(n => n.length > 3 && c.name.startsWith(n + " "))) take(field, i);
      });
    }
    // "Energy (kJ)" is kilojoules, not calories.
    if (cols.kcal !== undefined && /kj/.test(cleaned[cols.kcal].unit) && cols.kj === undefined) {
      cols.kj = cols.kcal; delete cols.kcal;
    }
    const units = {};
    for (const [field, i] of Object.entries(cols)) units[field] = cleaned[i].unit;
    return { cols, units, cleaned };
  }

  // ---- numbers and dates ----

  /** "1,234.5" or "1234,5" (European) or "150 g" -> number, else null. */
  function readNumber(v) {
    if (v === undefined || v === null) return null;
    let s = String(v).trim().replace(/[^\d.,\-]/g, "");
    if (!s || s === "-" ) return null;
    if (s.includes(",") && s.includes(".")) s = s.replace(/,/g, "");
    else if (s.includes(",")) s = /,\d{3}$/.test(s) && !/^0,/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

  /** Reads one date. order: "dmy" or "mdy" for 10/12/2026. Returns
   *  "YYYY-MM-DD" or null. */
  function readDate(v, order) {
    const s = String(v || "").trim();
    let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (m) return ymd(+m[1], +m[2], +m[3]);
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
    if (m) {
      let y = +m[3]; if (y < 100) y += 2000;
      const a = +m[1], b = +m[2];
      return order === "mdy" ? ymd(y, a, b) : ymd(y, b, a);
    }
    m = s.match(/^(\d{1,2})\s+([a-z]{3,9})\.?,?\s+(\d{4})/i);
    if (m && monthOf(m[2])) return ymd(+m[3], monthOf(m[2]), +m[1]);
    m = s.match(/^([a-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})/i);
    if (m && monthOf(m[1])) return ymd(+m[3], monthOf(m[1]), +m[2]);
    return null;
  }

  /** "Dec", "December", "Sept" -> 12, 12, 9. */
  function monthOf(w) {
    const s = String(w).toLowerCase();
    return MONTHS[s.slice(0, 4)] || MONTHS[s.slice(0, 3)] || 0;
  }

  function ymd(y, mo, d) {
    if (!(y >= 2000 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return null;
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCMonth() !== mo - 1) return null;
    return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }

  /** Whether the file's dates are day/month ("dmy"), month/day ("mdy"),
   *  or can't be told apart (ambiguous: true, then the UK order is used
   *  and the person can switch). */
  function dateOrder(values) {
    let dmy = false, mdy = false, any = false;
    for (const v of values) {
      const m = String(v || "").trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
      if (!m) continue;
      any = true;
      if (+m[1] > 12) dmy = true;
      if (+m[2] > 12) mdy = true;
    }
    if (dmy && !mdy) return { order: "dmy", ambiguous: false };
    if (mdy && !dmy) return { order: "mdy", ambiguous: false };
    return { order: "dmy", ambiguous: any && !dmy && !mdy };
  }

  /** "Breakfast", "lunch", "Snack 2", "Other" -> the app's meal names. */
  function readMeal(v, time) {
    const s = String(v || "").toLowerCase();
    if (/break|morning|bfast/.test(s)) return "breakfast";
    if (/lunch|midday|noon/.test(s)) return "lunch";
    if (/dinner|supper|tea|evening/.test(s)) return "dinner";
    if (/snack/.test(s)) return "snacks";
    if (/misc|other|extra|drink/.test(s)) return "extras";
    if (time) {
      const h = +time.slice(0, 2);
      return h < 11 ? "breakfast" : h < 15 ? "lunch" : h < 21 ? "dinner" : "snacks";
    }
    return "snacks";
  }

  function timeIn(v) {
    const m = String(v || "").match(/[T\s](\d{2}):(\d{2})/);
    return m ? `${m[1]}:${m[2]}` : null;
  }

  // ---- the whole file ----

  const LIMIT = 3000;

  /** Reads a CSV file. Returns {kind: "food"|"weight", source, rows,
   *  skipped, dateAmbiguous, order, weightUnit, columns} or {error}. */
  function readFile(text, opts) {
    opts = opts || {};
    const table = splitCsv(text);
    if (table.length < 2) return { error: "This file has no rows to import." };
    // Some exports put a title line or two above the headings.
    let headAt = 0;
    for (let i = 0; i < Math.min(table.length - 1, 5); i++) {
      const { cols } = mapColumns(table[i]);
      if (cols.date !== undefined && (cols.kcal !== undefined || cols.kj !== undefined || cols.weight !== undefined)) { headAt = i; break; }
    }
    const headings = table[headAt];
    const body = table.slice(headAt + 1);
    const { cols, units, cleaned } = mapColumns(headings);
    if (cols.date === undefined) {
      return { error: "We couldn't find a Date column. Check the first row has headings, such as Date, Food and Calories." };
    }
    const hasEnergy = cols.kcal !== undefined || cols.kj !== undefined;
    const kind = hasEnergy ? "food" : cols.weight !== undefined ? "weight" : null;
    if (!kind) {
      return { error: "We couldn't find a Calories column (for food) or a Weight column (for weights)." };
    }
    const names = cleaned.map(c => c.name);
    const source = names.includes("polyunsaturated fat") || names.includes("monounsaturated fat") ? "MyFitnessPal"
      : names.some(n => n.startsWith("food name")) && names.includes("day") ? "Cronometer" : "";
    const found = dateOrder(body.map(r => r[cols.date]));
    const order = opts.order || found.order;

    const rows = [], skipped = [];
    if (kind === "weight") {
      const hint = (units.weight || "") + " " + (names[cols.weight] || "");
      let unit = opts.weightUnit || (/lb|pound/.test(hint) ? "lb" : /st|stone/.test(hint) ? "st" : /kg|kilo/.test(hint) ? "kg" : "");
      const values = [];
      body.forEach((r, i) => {
        const day = readDate(r[cols.date], order);
        const w = readNumber(r[cols.weight]);
        if (!day || w === null || w <= 0) { skipped.push({ line: headAt + i + 2, why: !day ? "no date we can read" : "no weight" }); return; }
        values.push({ day, value: w, line: headAt + i + 2 });
      });
      if (!unit) {
        const avg = values.reduce((s, v) => s + v.value, 0) / Math.max(1, values.length);
        unit = avg > 160 ? "lb" : "kg";
      }
      for (const v of values) {
        const kg = unit === "lb" ? v.value * 0.45359237 : unit === "st" ? v.value * 6.35029318 : v.value;
        if (kg < 30 || kg > 300) { skipped.push({ line: v.line, why: "weight out of range" }); continue; }
        rows.push({ day: v.day, kg: Math.round(kg * 100) / 100 });
      }
      return finish({ kind, source, rows, skipped, dateAmbiguous: found.ambiguous, order, weightUnit: unit });
    }

    body.forEach((r, i) => {
      const line = headAt + i + 2;
      const day = readDate(r[cols.date], order);
      if (!day) { skipped.push({ line, why: "no date we can read" }); return; }
      let kcal = cols.kcal !== undefined ? readNumber(r[cols.kcal]) : null;
      if (kcal === null && cols.kj !== undefined) {
        const kj = readNumber(r[cols.kj]);
        kcal = kj === null ? null : kj / 4.184;
      }
      if (kcal === null) { skipped.push({ line, why: "no calories" }); return; }
      if (kcal < 0 || kcal > 10000) { skipped.push({ line, why: "calories out of range" }); return; }
      const num = f => (cols[f] === undefined ? null : readNumber(r[cols[f]]));
      const grams = (f, v) => (v !== null && /^mg$/.test(units[f] || "") ? v / 1000 : v);
      let salt = grams("salt", num("salt"));
      if (salt === null && cols.sodium !== undefined) {
        const sod = num("sodium");
        if (sod !== null) salt = (/^g$/.test(units.sodium || "") ? sod : sod / 1000) * 2.5;
      }
      const meal = readMeal(cols.meal !== undefined ? r[cols.meal] : "", timeIn(r[cols.date]));
      let name = cols.food !== undefined ? r[cols.food] : "";
      const mealLabel = { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snacks: "Snacks", extras: "Miscellaneous" }[meal];
      if (!name) name = source ? `${mealLabel} (${source})` : `${mealLabel} (imported)`;
      // "Banana, raw, 1 medium" style names are kept as they are.
      let amount = num("amount");
      let unit = cols.unit !== undefined ? String(r[cols.unit] || "").trim() : "";
      if (cols.amount !== undefined && !unit) {
        const m = String(r[cols.amount] || "").match(/[\d.,]+\s*([a-zA-Zµ]+)/);
        if (m) unit = m[1];
      }
      if (!unit && cols.amount !== undefined && units.amount) unit = units.amount;
      const clamp = (v, max) => (v === null || v < 0 || v > max ? null : Math.round(v * 100) / 100);
      rows.push({
        day, meal, line,
        name: name.slice(0, 120),
        brand: cols.brand !== undefined ? (r[cols.brand] || "").slice(0, 80) : "",
        amount: amount !== null && amount > 0 ? amount : null,
        unit: unit.slice(0, 30),
        kcal: Math.round(kcal * 10) / 10,
        protein: clamp(num("protein"), 1000),
        carbs: clamp(num("carbs"), 2000),
        fat: clamp(num("fat"), 1000),
        fibre: clamp(num("fibre"), 500),
        sugar: clamp(num("sugar"), 2000),
        satFat: clamp(grams("satFat", num("satFat")), 1000),
        salt: clamp(salt, 200),
      });
    });
    return finish({ kind, source, rows, skipped, dateAmbiguous: found.ambiguous, order });
  }

  function finish(r) {
    if (r.rows.length > LIMIT) {
      r.tooMany = r.rows.length;
      r.rows = r.rows.slice(0, LIMIT);
    }
    r.days = new Set(r.rows.map(x => x.day)).size;
    return r;
  }

  /** A food diary entry in the app's own format (DiaryEntry.toJson). Weighed
   *  rows (g or ml) are kept per 100 so the app can change the amount. */
  function entryFromRow(r) {
    const n = { kcal: r.kcal };
    for (const k of ["protein", "carbs", "fat", "fibre", "sugar", "satFat", "salt"]) {
      if (r[k] !== null && r[k] !== undefined) n[k] = r[k];
    }
    const u = String(r.unit || "").toLowerCase();
    const weighed = r.amount && (u === "g" || u === "gram" || u === "grams" || u === "ml");
    let food, portion, count;
    if (weighed) {
      const unit = u === "ml" ? "ml" : "g";
      const per100 = {};
      for (const [k, v] of Object.entries(n)) per100[k] = Math.round((v * 100 / r.amount) * 1000) / 1000;
      portion = { label: unit, bases: 0.01 };
      food = { name: r.name, nutrients: per100, basis: `100 ${unit}`, portions: [portion, { label: `100 ${unit}`, bases: 1 }], source: "mine" };
      count = r.amount;
    } else {
      const label = r.amount && r.unit ? `${trimNum(r.amount)} ${r.unit}` : r.amount ? `${trimNum(r.amount)} serving${r.amount === 1 ? "" : "s"}` : "serving";
      portion = { label, bases: 1 };
      food = { name: r.name, nutrients: n, basis: "serving", portions: [portion], source: "mine" };
      count = 1;
    }
    if (r.brand) food.brand = r.brand;
    return { food, meal: r.meal, portion, count };
  }

  function trimNum(v) { return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100); }

  const TEMPLATE = "Date,Meal,Food,Brand,Amount,Unit,Calories,Protein (g),Carbs (g),Fat (g),Fibre (g),Sugar (g),Saturated fat (g),Salt (g)\n" +
    "2026-12-10,Breakfast,Porridge oats with milk,,250,g,240,11,35,6,4,9,2,0.2\n" +
    "2026-12-10,Lunch,Chickpea salad,,1,bowl,420,18,45,16,11,6,2.5,1.1\n" +
    "2026-12-10,Snacks,Banana,,120,g,107,1.3,27,0.4,3,14,0.1,0\n";

  root.DefioCSV = { splitCsv, mapColumns, readNumber, readDate, dateOrder, readMeal, readFile, entryFromRow, TEMPLATE, LIMIT };
})(typeof window !== "undefined" ? window : globalThis);
