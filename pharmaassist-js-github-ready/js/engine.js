/* PharmaAssist engine, pure JavaScript (port of the original Python package). Runs in the browser or in Node; no server, no build step.
   Rules own every safety decision; unknown input fails closed (pharmacist review). Sample data only: see README. */
(function (root) {
"use strict";
const KB = root.PHARMA_KB || (typeof require === "function" ? require("./kb-data.js") : null);
const RULE_VERSION = "rules-2026.12.1", MODEL_VERSION = "nb-2026.12.1-synthetic";
const DISCLAIMER = "Decision-support only. Not a diagnosis. Consult a healthcare professional.";

/* ---------- helpers ---------- */
const display = i => i.replace(/_/g, " ");
const sset = a => new Set(a || []);
const inter = (a, b) => [...a].filter(x => b.has(x));
const uniq = a => [...new Set(a)];
const r2 = x => Math.round(x * 100) / 100, r3 = x => Math.round(x * 1000) / 1000;
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;

/* difflib.SequenceMatcher.ratio() and get_close_matches(), so typo tolerance behaves like the original */
function ratio(a, b) {
  if (!a.length && !b.length) return 1;
  const blocks = [], q = [[0, a.length, 0, b.length]]; let M = 0;
  while (q.length) {
    const [alo, ahi, blo, bhi] = q.pop(); let bi = 0, bj = 0, bk = 0, prev = new Map();
    for (let i = alo; i < ahi; i++) {
      const cur = new Map();
      for (let j = blo; j < bhi; j++) if (a[i] === b[j]) { const k = (prev.get(j - 1) || 0) + 1; cur.set(j, k); if (k > bk) { bi = i - k + 1; bj = j - k + 1; bk = k; } }
      prev = cur;
    }
    if (bk) { M += bk; if (alo < bi && blo < bj) q.push([alo, bi, blo, bj]); if (bi + bk < ahi && bj + bk < bhi) q.push([bi + bk, ahi, bj + bk, bhi]); }
  }
  return 2 * M / (a.length + b.length);
}
function closeMatches(word, list, n = 3, cutoff = 0.6) {
  const out = [];
  for (const x of list) { const s = ratio(x, word); if (s >= cutoff) out.push([s, x]); }
  out.sort((p, q) => q[0] - p[0] || cmp(q[1], p[1]));
  return out.slice(0, n).map(p => p[1]);
}

/* ---------- knowledge base ---------- */
const SYMPTOMS = KB.SYMPTOMS, CONDITIONS = KB.CONDITIONS, PRODUCTS = KB.PRODUCTS, ALIASES = KB.ALIASES, OTHER_DRUGS = KB.OTHER_DRUGS;
const INGREDIENTS = {}; for (const [k, v] of Object.entries(KB.INGREDIENTS)) INGREDIENTS[k] = { ...v, hard: sset(v.hard), caution: sset(v.caution) };
const COMORBIDITIES = sset(KB.COMORBIDITIES), COMORB_ALIASES = KB.COMORB_ALIASES;
const INTER = new Map(KB.INTERACTIONS.map(([a, b, sev, txt]) => [[a, b].sort().join("|"), [sev, txt]]));
const interOf = (a, b) => INTER.get([a, b].sort().join("|"));
const pIngs = p => Object.keys(p.ings);
const sameIngs = (p, q) => JSON.stringify(Object.entries(p.ings).sort()) === JSON.stringify(Object.entries(q.ings).sort());
const kview = p => ({ id: p.id, brand: p.brand, strength: p.strength, form: p.form, price: p.price, stock: p.stock, rx: p.rx, ingredients: pIngs(p).map(display) });
const productsFor = ing => PRODUCTS.filter(p => { const k = pIngs(p); return k.length === 1 && k[0] === ing; });
const isRx = ing => { const ps = productsFor(ing); return ps.length > 0 && ps.every(p => p.rx); };
const drugNames = () => [...new Set([...Object.keys(INGREDIENTS).map(display), ...PRODUCTS.map(p => p.brand.toLowerCase())])].sort((a, b) => b.length - a.length);

/* ---------- NLP (typos, phrases, negation) ---------- */
const NEG = sset(["no", "not", "without", "denies", "never", "dont", "don't", "haven't", "havent", "hasn't", "didn't", "nor", "negative"]);
const WN = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, few: 3 };
const OTHER_WORDS = sset("rash rashes dizzy dizziness itching itchy swelling swollen numbness numb tingling cramps chills sweating wheezing palpitations earache toothache backache blurred blurry insomnia anxiety bruising bleeding lump hives blister blisters burning jaundice yellowing thirsty thirst urination hoarse hoarseness sneezes vertigo faint fainting tremor tremors palpitation discharge redness inflamed stiffness stiff cramp ulcer sores acne dandruff".split(" "));
const STOP = sset("for and the with have had has been since days day week weeks hours hour about from very bad some little".split(" "));
const SINGLE = uniq(Object.values(SYMPTOMS).flat().flatMap(p => p.split(" ")).filter(w => w.length >= 5 && /^[a-z]+$/.test(w))).sort();
function repair(text) {
  const vocab = new Set(SINGLE);
  return (text.match(/\w+'?\w*|\W+/g) || []).map(tok => {
    if (/^[a-z]+$/i.test(tok) && tok.length >= 5 && !vocab.has(tok) && !OTHER_WORDS.has(tok)) { const m = closeMatches(tok, SINGLE.filter(w => w[0] === tok[0]), 1, 0.85); return m[0] || tok; }
    return tok;
  }).join("");
}
function negated(text, start) {
  const before = text.slice(0, start).split(/[.;,!?]| but | however | although /).pop();
  return before.split(/\s+/).filter(Boolean).slice(-5).some(w => NEG.has(w));
}
function diagnosed(text) {
  const m = /(?:diagnosed (?:with|as having)|diagnosis (?:of|is)|told (?:me )?i (?:have|had)|doctor said i (?:have|had)|i (?:have|suffer from) been diagnosed with)\s+(?:an? |the )?([a-z][a-z' -]{2,50}?)(?=[.,;!?\n]| and | but | for | since | after |$)/.exec((text || "").toLowerCase());
  return m ? m[1].trim() : null;
}
const PHRASES = Object.entries(SYMPTOMS).flatMap(([s, ps]) => ps.map(p => [p, s])).sort((a, b) => b[0].length - a[0].length);
function extract(text) {
  const t = repair((text || "").toLowerCase()), found = {}, used = [];
  for (const [p, s] of PHRASES) for (const m of t.matchAll(new RegExp("\\b" + esc(p) + "\\b", "g"))) {
    if (used.some(([a, b]) => a <= m.index && m.index < b)) continue;
    used.push([m.index, m.index + m[0].length]); found[s] = !negated(t, m.index) || found[s] || false;
  }
  let dur = null; const dm = /\b(\d+|a|one|two|three|four|five|six|seven|few)\s+(hours?|days?|weeks?)\b/.exec(t);
  if (dm) dur = r2((/^\d+$/.test(dm[1]) ? parseInt(dm[1], 10) : WN[dm[1]]) * { h: 1 / 24, d: 1, w: 7 }[dm[2][0]]);
  const covered = used.map(([a, b]) => t.slice(a, b)).join(" "), cw = covered.split(/\s+/).filter(Boolean), other = new Set();
  for (const m of t.matchAll(/\b([a-z]+)\s+(?:pain|ache|aches|soreness)\b|\b(?:pain|soreness|ache|sore)\s+(?:in|on)\s+(?:my\s+|the\s+)?([a-z]+)/g)) {
    const w = m[1] || m[2]; if (w && !STOP.has(w) && !NEG.has(w) && !cw.some(c => c.includes(w))) other.add(w + " pain");
  }
  for (const w of t.match(/[a-z']+/g) || []) if (OTHER_WORDS.has(w) && !cw.includes(w) && !negated(t, t.indexOf(w))) other.add(w);
  const keys = Object.keys(found).sort();
  return { present: keys.filter(s => found[s]), absent: keys.filter(s => !found[s]), duration_days: dur, other_symptoms: [...other].sort().slice(0, 12), diagnosed: diagnosed(t) };
}

/* ---------- red-flag triage ---------- */
const B = "(short(ness)? of breath|breathless|difficulty breathing|can'?t breathe|cannot breathe|struggling to breathe)";
const RULES = {
  chest_pain_with_breathlessness: [["chest (pain|tightness|pressure)", B], true],
  severe_breathing_difficulty: [["(severe|extreme) (shortness of breath|difficulty breathing|breathlessness)|can'?t breathe|cannot breathe|struggling to breathe"], true],
  stroke_signs: [["(face|facial)( is| feels)? (droop|drooping|numb)|slurred speech|speech (is |was )?slurred|slurring|(arm|leg|one side)[^.]{0,20}(weak|numb)|sudden (weakness|numbness|confusion|loss of vision)"], true],
  anaphylaxis: [["(swelling|swollen) (of )?(the |my )?(lips?|tongue|throat|face)|throat (is )?closing", "breath|wheez|throat|dizzy|faint"], true],
  severe_bleeding: [["(severe|heavy|uncontrolled) bleeding|bleeding (heavily|won'?t stop)|won'?t stop bleeding"], true],
  gi_bleeding: [["vomit(ing)? blood|blood in (my )?(vomit|stool)|black tarry stools?|tarry stools?"], true],
  suicidal_ideation: [["suicid|kill myself|end my life|want to die|better off dead|self[- ]harm"], false],
  seizure_or_collapse: [["seizure|convuls|unconscious|passed out|fainted"], true],
  meningitis_signs: [["stiff neck|worst headache of my life|thunderclap", "fever|temperature|rash|headache|light"], true],
  spinal_emergency: [["(loss of|lost|can'?t control|cannot control|no control (of|over)) (my |the )?(bladder|bowel)|numb(ness)? (in|around) (my )?(groin|saddle|genitals)"], true],
  overdose: [["overdose|took too many|swallowed too many"], false],
};
function checkText(text) {
  const t = (text || "").toLowerCase(), hits = [];
  for (const [name, [pats, neg]] of Object.entries(RULES))
    if (pats.every(p => [...t.matchAll(new RegExp(p, "g"))].some(m => !(neg && negated(t, m.index))))) hits.push(name);
  return hits;
}
function checkStructured(present, age) {
  const hits = [], s = new Set(present);
  if (s.has("chest_pain") || s.has("shortness_of_breath")) hits.push("cardiorespiratory_symptom");
  if (age != null && age <= 0.25 && s.has("fever")) hits.push("infant_fever");
  return hits;
}

/* ---------- deterministic safety filter ---------- */
const LOOK = new Map();
for (const i of Object.keys(INGREDIENTS)) LOOK.set(display(i), [i]);
for (const o of OTHER_DRUGS) LOOK.set(o, [o]);
for (const p of PRODUCTS) LOOK.set(p.brand.toLowerCase(), pIngs(p));
const KNOWN_ALLERGENS = new Set([...Object.keys(INGREDIENTS), ...Object.keys(INGREDIENTS).map(display), ...Object.values(INGREDIENTS).map(v => v.cls), "nsaids", "nsaid"]);
const clean = q => (q || "").toLowerCase().replace(/\b\d[\d.,/]*\s*(mg|g|ml|mcg)?\b/g, "").trim();
function normalizeMeds(names) {
  const ings = new Set(), unknown = [];
  for (const n of names || []) {
    const q = clean(n), k = LOOK.has(q) ? q : closeMatches(q, [...LOOK.keys()], 1, 0.8)[0];
    if (k) LOOK.get(k).forEach(i => ings.add(i)); else unknown.push(n);
  }
  return [ings, unknown];
}
function prepare(p) {
  p = p || {}; const [cur, unk] = normalizeMeds(p.current_medicines), comorb = new Set(), cunk = [];
  for (const c of p.conditions || []) {
    let k = c.trim().toLowerCase().replace(/[\s-]+/g, "_"); k = COMORB_ALIASES[k] || k;
    COMORBIDITIES.has(k) ? comorb.add(k) : cunk.push(c);
  }
  return { age: p.age == null || p.age === "" ? null : Number(p.age), sex: p.sex, pregnant: !!p.pregnant, breastfeeding: !!p.breastfeeding,
    allergies: (p.allergies || []).map(a => a.trim().toLowerCase()).filter(Boolean), comorb, comorb_unknown: cunk, cur, cur_unknown: unk };
}
function check(ings, ctx, rx = false) {
  let status = "ok"; const reasons = [], rank = { ok: 0, review: 1, blocked: 2 };
  const up = (s, r) => { if (rank[s] > rank[status]) status = s; reasons.push(r); };
  const age = ctx.age;
  if (age == null) up("review", "Age missing");
  if (ctx.cur_unknown.length) up("review", `Unrecognised current medicine(s) ${ctx.cur_unknown.join(", ")}: interactions cannot be checked`);
  if (ctx.comorb_unknown.length) up("review", `Unrecognised condition(s) ${ctx.comorb_unknown.join(", ")}: contraindications cannot be checked`);
  for (const i of ings) {
    const info = INGREDIENTS[i], nm = display(i);
    if (!info || !info.reviewed) {
      up("review", `No reviewed safety data for ${nm}`);
      for (const a of ctx.allergies) if (a && (a === i || a === nm || nm.split(" ").includes(a))) up("blocked", `Allergy to ${a}`);
      continue;
    }
    for (const a of ctx.allergies) {                                                   // (1) allergy
      if ([i, nm, info.cls].includes(a) || (info.nsaid && ["nsaids", "nsaid", "aspirin", "ibuprofen", "naproxen"].includes(a))) up("blocked", `Allergy to ${a}`);
      else if (!KNOWN_ALLERGENS.has(a)) up("review", `Unrecognised allergy '${a}': confirm no cross-reaction`);
    }
    if (age != null) {                                                                 // (2) age
      const lim = Math.max(2, info.min_age);
      if (age < lim) up("blocked", `${nm}: under ${lim} needs clinician/pharmacist weight-based dosing`);
      if (age >= 65 && info.nsaid) up("review", `${nm}: age 65+ needs pharmacist review`);
    }
    for (const [flag, key, label] of [[ctx.pregnant, "preg", "pregnancy"], [ctx.breastfeeding, "bf", "breastfeeding"]]) {   // (3)
      if (flag && info[key] === "avoid") up("blocked", `${nm} should be avoided in ${label}`);
      else if (flag && info[key] === "review") up("review", `${nm} in ${label}: pharmacist review`);
    }
    const hard = inter(ctx.comorb, info.hard).sort(), caut = inter(ctx.comorb, info.caution).sort();                    // (4)
    if (hard.length) up("blocked", `${nm} contraindicated with ${hard.join(", ")}`);
    if (caut.length) up("review", `${nm}: caution with ${caut.join(", ")}`);
    for (const c of ctx.cur) {                                                         // (5)(6)
      if (c === i) up("review", `Patient already takes ${nm}: total daily dose must stay under ${info.max_mg || "the label maximum"}` + (info.max_mg ? " mg" : ""));
      const sev = interOf(i, c);
      if (sev) up(sev[0] === "major" ? "blocked" : "review", `${nm} + ${c}: ${sev[1]}`);
    }
  }
  if (rx) up("review", "Prescription-only: requires pharmacist or doctor review");     // (7)
  return { status, reasons: uniq(reasons), notes: [] };
}
function interactions(names) {
  const [ings, unk] = normalizeMeds(names), L = [...ings].sort(), pairs = [];
  L.forEach((a, n) => L.slice(n + 1).forEach(b => { const s = interOf(a, b); if (s) pairs.push({ a, b, severity: s[0], detail: s[1] }); }));
  return { ingredients: L, unrecognised: unk, interactions: pairs };
}

/* ---------- medicine library (the built-in products; optional data/medicines.json adds names only) ---------- */
const ROWS = [];
const rowKey = r => [r.name_lc, r.generic_lc, r.strength, r.form].join("\u0001"), ROWKEYS = new Set();
function addRow(r) { const k = rowKey(r); if (ROWKEYS.has(k)) return false; ROWKEYS.add(k); r.id = ROWS.length + 1; ROWS.push(r); return true; }
for (const p of PRODUCTS) {
  const g = pIngs(p).map(display).join(" + ");
  addRow({ name: p.brand, name_lc: p.brand.toLowerCase(), generic: g, generic_lc: g.toLowerCase(), kind: "product", strength: p.strength, form: p.form, rx: !!p.rx,
    atc: INGREDIENTS[pIngs(p)[0]].atc, source: "kb", reviewed: 1 });
}
const cclean = q => (q || "").toLowerCase().replace(/[^\w\s/+().-]/g, " ").replace(/\s+/g, " ").trim();
function addMany(rows, source) {
  let n = 0;
  for (const r of rows) {
    if (!r || !r.name || !cclean(r.name)) continue;
    const gen = (r.generic || "").trim() || null;
    if (addRow({ name: r.name.trim(), name_lc: cclean(r.name), generic: gen, generic_lc: gen ? cclean(gen) : null, kind: r.kind || "brand", strength: r.strength || "", form: r.form || "",
      rx: r.rx == null ? null : !!r.rx, atc: r.atc || null, source, reviewed: 0 })) n++;
  }
  return n;
}
function rowOut(r) {
  const kp = PRODUCTS.find(p => p.brand.toLowerCase() === r.name_lc);
  return { brand: r.name, name: r.name, generic: r.generic, kind: r.kind, strength: r.strength || "", form: r.form || "", rx: r.rx, source: r.source, reviewed: !!r.reviewed,
    stock: kp ? kp.stock : null, price: kp ? kp.price : null, ingredients: r.generic ? [r.generic] : (r.kind === "ingredient" ? [r.name.toLowerCase()] : []) };
}
const byRank = (a, b) => b.reviewed - a.reviewed || a.name_lc.length - b.name_lc.length;
function search(q, limit = 8) {
  q = cclean(q); if (!q) return [];
  if (Object.prototype.hasOwnProperty.call(ALIASES, q)) return search(display(ALIASES[q]), limit);
  const seen = new Set(), out = [];
  const take = rows => { for (const r of rows) if (!seen.has(r.id) && out.length < limit) { seen.add(r.id); out.push(rowOut(r)); } };
  take(ROWS.filter(r => r.name_lc.startsWith(q)).sort(byRank).slice(0, limit));
  take(ROWS.filter(r => r.generic_lc && r.generic_lc.startsWith(q)).sort(byRank).slice(0, limit));
  if (out.length < limit) take(ROWS.filter(r => r.name_lc.endsWith(q) || (r.generic_lc && r.generic_lc.includes(" " + q))).sort(byRank).slice(0, limit));
  if (out.length < limit && q.length >= 3) {
    const names = uniq(ROWS.flatMap(r => r.generic_lc ? [r.name_lc, r.generic_lc] : [r.name_lc]));
    for (const nm of closeMatches(q, names, limit, 0.7)) take(ROWS.filter(r => r.name_lc === nm || r.generic_lc === nm).sort((a, b) => b.reviewed - a.reviewed).slice(0, 3));
  }
  return out;
}
const lookup = name => { const q = cclean(name), r = ROWS.filter(x => x.name_lc === q).sort((a, b) => b.reviewed - a.reviewed)[0]; return r ? rowOut(r) : null; };
function sameGeneric(generic, exclude = "", limit = 40) {
  const g = cclean(generic), ex = cclean(exclude); if (!g) return [];
  return ROWS.filter(r => (r.generic_lc === g || r.name_lc === g) && r.name_lc !== ex).sort((a, b) => b.reviewed - a.reviewed || cmp(a.name_lc, b.name_lc)).slice(0, limit).map(rowOut);
}
const count = () => ROWS.length;
const stats = () => { const by = {}; ROWS.forEach(r => by[r.source] = (by[r.source] || 0) + 1); return { total: ROWS.length, by_source: by, reviewed: ROWS.filter(r => r.reviewed).length }; };

/* ---------- substitutes ---------- */
const RANK = { ok: 0, review: 1, blocked: 2 };
function subIndex() {
  const idx = new Map(PRODUCTS.map(p => [p.brand.toLowerCase(), p]));
  const generic = ing => { const ps = productsFor(ing); return ps.find(p => p.brand.toLowerCase().includes("generic")) || ps[0] || null; };
  const set = (k, v) => { if (v && !idx.has(k)) idx.set(k, v); };
  for (const ing of Object.keys(INGREDIENTS)) set(display(ing), generic(ing));
  for (const [alias, ing] of Object.entries(ALIASES)) set(alias, generic(ing));
  return idx;
}
const SUBIDX = subIndex();
function candidates(query, n = 5) {
  const q = clean(query); if (!q) return [];
  const keys = [...SUBIDX.keys()], pre = keys.filter(k => k.startsWith(q)).sort((a, b) => a.length - b.length), near = closeMatches(q, keys, n, 0.55), out = [];
  for (const k of [...pre, ...near]) if (!out.includes(SUBIDX.get(k).brand)) out.push(SUBIDX.get(k).brand);
  return out.slice(0, n);
}
function resolve(query) {
  const q = clean(query); if (!q) return [null, 0];
  if (SUBIDX.has(q)) return [SUBIDX.get(q), 1.0];
  const pre = [...SUBIDX.keys()].filter(k => k.startsWith(q)).sort((a, b) => a.length - b.length);
  if (q.length >= 3 && pre.length) return [SUBIDX.get(pre[0]), 0.9];
  const k = closeMatches(q, [...SUBIDX.keys()], 1, 0.6)[0];
  return k ? [SUBIDX.get(k), r2(ratio(q, k))] : [null, 0];
}
const atc4 = p => new Set(pIngs(p).map(i => INGREDIENTS[i].atc.slice(0, 5)));
function diff(p, q) {
  const d = [], pi = pIngs(p), qi = pIngs(q), add = qi.filter(i => !pi.includes(i)), rem = pi.filter(i => !qi.includes(i)), nm = s => s.slice().sort().map(display).join(", ");
  if (add.length && rem.length) d.push(`Contains ${nm(add)} instead of ${nm(rem)}`);
  else if (add.length) d.push(`Also contains ${nm(add)}`);
  else if (rem.length) d.push(`Does not contain ${nm(rem)}`);
  else if (!sameIngs(p, q)) d.push(`Strength is ${q.strength} (yours is ${p.strength})`);
  if (q.form !== p.form) d.push(`${q.form.charAt(0).toUpperCase() + q.form.slice(1)} instead of ${p.form}`);
  return d;
}
const subItem = (p, q, ctx, tier, action) => ({ ...kview(q), tier, action, diff: diff(p, q), price_diff: r2(q.price - p.price), safety: check(pIngs(q), ctx, q.rx) });
function findProduct(p, ctx) {
  const others = PRODUCTS.filter(q => q.id !== p.id), t1 = others.filter(q => sameIngs(q, p) && q.form === p.form);
  const t2 = others.filter(q => !t1.includes(q) && inter(atc4(q), atc4(p)).length);
  const build = (qs, tier, action) => qs.map(q => subItem(p, q, ctx, tier, action)).sort((a, b) => RANK[a.safety.status] - RANK[b.safety.status] || (a.stock <= 0) - (b.stock <= 0) || a.price - b.price);
  return { source: kview(p), tier1: build(t1, 1, "True generic: pharmacist confirms"),
    tier2: build(t2, 2, "Same therapeutic class (strength/ingredient may differ): consult pharmacist or doctor"), tier3: [] };
}
const libView = r => { const gen = r.generic || (r.kind === "ingredient" ? r.brand.toLowerCase() : null);
  return { id: `lib-${r.brand}-${r.strength}-${r.form}`.toLowerCase().replace(/\W+/g, "-").replace(/^-+|-+$/g, ""), brand: r.brand, strength: r.strength, form: r.form, price: null, stock: null, rx: r.rx == null ? true : r.rx, ingredients: gen ? [gen] : [] }; };
async function findLibrary(r, ctx) {
  const src = libView(r), gen = src.ingredients[0] || null, items = [];
  for (const q of gen ? sameGeneric(gen, r.brand) : []) {
    const v = libView(q), sf = check(v.ingredients.length ? v.ingredients : [q.brand.toLowerCase()], ctx, v.rx);
    items.push({ ...v, tier: 1, action: "Same generic name from the library; stock and price unknown. Pharmacist confirms strength, form and suitability",
      diff: [q.strength && q.strength !== r.strength ? `Strength is ${q.strength} (yours is ${r.strength})` : null, q.form && q.form !== r.form ? `${q.form.charAt(0).toUpperCase() + q.form.slice(1)} instead of ${r.form}` : null].filter(Boolean), price_diff: 0, safety: sf });
  }
  items.sort((a, b) => RANK[a.safety.status] - RANK[b.safety.status] || cmp(a.brand, b.brand));
  const label = await openfdaLabel(gen || r.brand);
  return { source: src, tier1: items, tier2: [], tier3: [], library_only: true, label, note: "This medicine is in the library but has no reviewed safety data, so every option is marked for pharmacist review." };
}
async function findSubs(query, ctx) {
  const [p, score] = resolve(query);
  if (!p) {
    const rows = search(query, 5);
    if (rows.length) return { query, match_score: r2(ratio(clean(query), rows[0].brand.toLowerCase())), did_you_mean: rows.slice(1, 4).map(x => x.brand), ...(await findLibrary(rows[0], ctx)) };
    return { query, match_score: score, error: "No matching medicine found", did_you_mean: candidates(query) };
  }
  return { query, match_score: score, did_you_mean: candidates(query).filter(c => c !== p.brand).slice(0, 3), ...findProduct(p, ctx) };
}

/* ---------- symptom model: Bernoulli naive Bayes built straight from the KB weights (no training step, instant start) ---------- */
const SYMS = Object.keys(SYMPTOMS), CONDS = Object.keys(CONDITIONS), TAU = 0.40, ETA = 0.75, MARGIN = 0.15, MIN_SYMPTOMS = 2, UNDERREPORT = 0.65;
const LOGP = CONDS.map(c => SYMS.map(s => { const q = Math.min(Math.max((CONDITIONS[c].symptoms[s] ?? 0.02) * UNDERREPORT, 1e-3), 0.995); return [Math.log(q), Math.log(1 - q)]; }));
function predict(present) {
  const lp = LOGP.map(row => row.reduce((a, [y, n], k) => a + (present.has(SYMS[k]) ? y : n), 0)), m = Math.max(...lp), e = lp.map(x => Math.exp(x - m)), z = e.reduce((a, b) => a + b, 0);
  return e.map(x => Math.min(Math.max(x / z, 1e-4), 1));
}
function gate(p, nPresent = 99) {
  const z = p.reduce((a, b) => a + b, 0), q = p.map(x => x / z), s = q.slice().sort((a, b) => b - a), H = -q.reduce((a, x) => a + x * Math.log(x + 1e-12), 0) / Math.log(q.length);
  const ok = s[0] >= TAU && H <= ETA && s[0] - s[1] >= MARGIN && nPresent >= MIN_SYMPTOMS;
  return [ok, { p1: r3(s[0]), entropy: r3(H), margin: r3(s[0] - s[1]), min_symptoms: MIN_SYMPTOMS, tau: TAU, eta: ETA, min_margin: MARGIN }];
}
function followUps(p, asked, n = 3) {
  const o = p.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]), a = CONDITIONS[CONDS[o[0][1]]].symptoms, b = CONDITIONS[CONDS[o[1][1]]].symptoms;
  return SYMS.filter(s => !asked.has(s)).map(s => [Math.abs((a[s] ?? .02) - (b[s] ?? .02)), s]).sort((x, y) => y[0] - x[0] || cmp(y[1], x[1])).slice(0, n).filter(x => x[0] > 0.05).map(x => x[1]);
}

/* ---------- explanation (template; any draft is validated against the structured result) ---------- */
const DOSE_RE = /\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml)\b/gi;
function template(r) {
  const s = r.status;
  if (s === "emergency") return "Your symptoms may be an emergency. Seek urgent medical care now or call your local emergency number.";
  if (s === "clinician") return "Automated advice is not offered for children under 2. Please see a clinician.";
  if (s === "need_profile") return "Please provide the patient's age so safety checks can run.";
  if (s === "need_more_info" || s === "insufficient_information") return "There is not enough information to narrow this down confidently. Please answer the follow-up questions or see a pharmacist or doctor.";
  const top = r.top5[0], L = [`Most likely: ${top.name} (${Math.round(top.probability * 100)}% estimated confidence). Severity: ${top.severity}. This is not a diagnosis.`];
  for (const m of r.recommendations || []) {
    if (m.status === "ok") L.push(`${m.name}: ${m.dose}. ${m.dur}`);
    else if (m.status === "review") L.push(`${m.name}: needs pharmacist or doctor review (${m.reasons.join("; ")}).`);
    else L.push(`${m.name}: not suggested (${m.reasons.join("; ")}).`);
  }
  return [...L, ...top.advice].join(" ");
}
function validate(text, r) {
  const js = JSON.stringify(r).toLowerCase(), flat = js.replace(/\s+/g, ""), low = text.toLowerCase();
  const bad = (text.match(DOSE_RE) || []).filter(d => !flat.includes(d.toLowerCase().replace(/\s+/g, "")));
  for (const n of drugNames()) if (new RegExp("\\b" + esc(n) + "\\b").test(low) && !js.includes(n)) bad.push(n);
  return [!bad.length, bad];
}
function explain(r, draft) {
  if (draft) { const [ok, bad] = validate(draft, r); return ok ? { text: draft, source: "draft", rejected_terms: [] } : { text: template(r), source: "template_fallback", rejected_terms: bad }; }
  return { text: template(r), source: "template", rejected_terms: [] };
}

/* ---------- internet lookups (browser fetch; official free sources; never throws) ---------- */
const CACHE = new Map();
async function fetchText(url) {
  if (CACHE.has(url)) return CACHE.get(url);
  try {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);
    const r = await fetch(url, { signal: ctl.signal }); clearTimeout(t);
    if (!r.ok) return null; const b = await r.text(); CACHE.set(url, b); return b;
  } catch { return null; }
}
async function fetchJson(url) { const b = await fetchText(url); try { return b ? JSON.parse(b) : null; } catch { return null; } }
const term = t => (t || "").replace(/[^\w\s-]/g, " ").replace(/\s+/g, " ").trim();
const strip = h => (h || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const online = async () => (await fetchJson("https://api.fda.gov/drug/label.json?limit=1")) !== null;
async function medlineplus(t0, n = 1) {
  const t = term(t0); if (!t) return [];
  const b = await fetchText(`https://wsearch.nlm.nih.gov/ws/query?db=healthTopics&retmax=${n}&term=${encodeURIComponent(t)}`); if (!b) return [];
  try {
    const doc = new DOMParser().parseFromString(b, "text/xml"), out = [];
    for (const d of doc.getElementsByTagName("document")) {
      const c = {}; for (const x of d.getElementsByTagName("content")) c[x.getAttribute("name")] = x.textContent;
      const txt = strip(c.FullSummary || c.snippet || "");
      if (txt) out.push({ source: "MedlinePlus (US National Library of Medicine)", title: strip(c.title || t), text: txt.slice(0, 900), url: d.getAttribute("url") });
    }
    return out;
  } catch { return []; }
}
async function wikipedia(t0) {
  const t = term(t0); if (!t) return [];
  const s = await fetchJson("https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&origin=*&srlimit=1&srsearch=" + encodeURIComponent(t + " medical condition"));
  const title = s && s.query && s.query.search && s.query.search[0] && s.query.search[0].title; if (!title) return [];
  const d = await fetchJson("https://en.wikipedia.org/api/rest_v1/page/summary/" + encodeURIComponent(title.replace(/ /g, "_")));
  if (!d || !d.extract) return [];
  return [{ source: "Wikipedia", title: d.title || title, text: d.extract.slice(0, 900), url: d.content_urls && d.content_urls.desktop && d.content_urls.desktop.page }];
}
const labelUrl = (field, t, limit) => `https://api.fda.gov/drug/label.json?search=${field}:%22${encodeURIComponent(term(t)).replace(/%20/g, "+")}%22&limit=${limit}`;
async function openfdaLabel(name) {
  for (const field of ["openfda.generic_name", "openfda.brand_name"]) {
    const d = await fetchJson(labelUrl(field, name, 1));
    if (d && d.results && d.results.length) {
      const r = d.results[0], f = k => strip((r[k] || []).join(" ")).slice(0, 700), of = r.openfda || {};
      return { source: "openFDA drug label", title: (of.brand_name || of.generic_name || [name])[0], indications: f("indications_and_usage"), warnings: f("warnings") || f("warnings_and_cautions"),
        contraindications: f("contraindications"), rx: (of.product_type || []).join(" ").toUpperCase().includes("PRESCRIPTION"), url: labelUrl(field, name, 1) };
    }
  }
  return null;
}
async function openfdaByIndication(cond, limit = 60, top = 12) {
  const d = await fetchJson(labelUrl("indications_and_usage", cond, limit)); if (!d || !d.results) return [];
  const agg = {};
  for (const r of d.results) {
    const of = r.openfda || {}, gens = of.generic_name || []; if (!gens.length) continue;
    const g = gens[0].toLowerCase(), a = agg[g] || (agg[g] = { generic: g, brands: new Set(), n: 0, rx: true });
    a.n++; (of.brand_name || []).slice(0, 3).forEach(b => a.brands.add(b.toLowerCase().replace(/\b\w/g, c => c.toUpperCase())));
    if ((of.product_type || []).join(" ").toUpperCase().includes("OTC")) a.rx = false;
  }
  return Object.values(agg).sort((a, b) => b.n - a.n).slice(0, top).map(a => ({ generic: a.generic, brands: [...a.brands].sort().slice(0, 3), rx: a.rx, labels: a.n }));
}

/* ---------- recommendations, diagnosis text, research, chat ---------- */
function recs(condId, ctx) {
  return CONDITIONS[condId].meds.map(ing => {
    const info = INGREDIENTS[ing], rx = isRx(ing), v = check([ing], ctx, rx);
    const it = { ingredient: ing, name: display(ing), rx, status: v.status, reasons: v.reasons };
    if (v.status === "ok") {
      const ps = productsFor(ing), stock = ps.filter(p => p.stock > 0);
      Object.assign(it, { dose: info.dose, dur: info.dur, max_daily_mg: info.max_mg, side_effects: info.se, products: stock.slice(0, 3).map(kview) });
      if (ps.length && !stock.length) Object.assign(it, { stock_out: true, substitutes: findProduct(ps[0], ctx) });
    }
    return it;
  });
}
function diagnosis(top5, present, absent, ok) {
  const t = top5[0], sy = CONDITIONS[t.condition].symptoms, p = t.probability, conf = ok && p >= .7 ? "high" : p >= .4 ? "moderate" : "low", ks = Object.keys(sy);
  return { condition: t.condition, name: t.name, probability: p, confidence: conf, tentative: !ok, severity: t.severity,
    matched: ks.filter(s => present.has(s)).sort(), against: ks.filter(s => absent.has(s) && sy[s] >= .5).sort(),
    to_confirm: ks.filter(s => sy[s] >= .5 && !present.has(s) && !absent.has(s)).sort((a, b) => sy[b] - sy[a]).slice(0, 3), other_possibilities: top5.slice(1, 3).map(c => c.name) };
}
function triageOnly(b) {
  const ext = extract(b.text), present = new Set([...(b.symptoms || []), ...ext.present]);
  const hits = [...checkText(b.text), ...checkStructured(present, (b.profile || {}).age)];
  return { emergency: hits.length > 0, red_flags: hits, extracted: ext };
}
function analyze(b, stage = "recommend") {
  const ctx = prepare(b.profile), ext = extract(b.text), present = new Set([...(b.symptoms || []), ...ext.present]), absent = new Set(ext.absent.filter(s => !present.has(s)));
  const res = { disclaimer: DISCLAIMER, model_version: MODEL_VERSION, rule_version: RULE_VERSION, extracted: { ...ext, present: [...present].sort() } };
  const hits = [...checkText(b.text), ...checkStructured(present, ctx.age)];
  if (hits.length) {
    Object.assign(res, { status: "emergency", red_flags: hits });
    if (hits.includes("suicidal_ideation")) res.message = "If you may harm yourself, contact emergency services or a crisis line now, or tell someone near you.";
  } else if (ctx.age == null) res.status = "need_profile";
  else if (ctx.age < 2) res.status = "clinician";
  else if (!present.size) res.status = "need_more_info";
  else {
    const p = predict(present), order = p.map((v, i) => [v, i]).sort((a, c) => c[0] - a[0]).slice(0, 5).map(x => x[1]);
    res.top5 = order.map(i => ({ condition: CONDS[i], name: CONDITIONS[CONDS[i]].name, probability: r3(p[i]), severity: CONDITIONS[CONDS[i]].severity, advice: CONDITIONS[CONDS[i]].advice }));
    const [ok, g] = gate(p, present.size); res.confidence_gate = { ...g, passed: ok };
    res.diagnosis = diagnosis(res.top5, present, absent, ok);
    if (!ok) {
      Object.assign(res, { status: "insufficient_information", follow_up_symptoms: followUps(p, new Set([...present, ...absent])) });
      if (stage === "recommend") {                  // provisional: still name medicines, but nothing is 'ok' until more is known
        const rs = recs(res.top5[0].condition, ctx);
        for (const m of rs) if (m.status === "ok") Object.assign(m, { status: "review", reasons: ["Provisional: based on limited symptoms. Confirm the condition with a pharmacist before taking it."] });
        res.recommendations = rs; res.provisional = true;
      }
    } else { res.status = "ok"; if (stage === "recommend") res.recommendations = recs(res.top5[0].condition, ctx); }
  }
  res.explanation = explain(res, b.llm_draft);
  return res;
}
function matchCondition(name) {
  const n = (name || "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").trim(); if (!n) return null;
  const names = Object.entries(CONDITIONS).map(([id, c]) => [id, c.name.toLowerCase().replace(/[^a-z0-9 ]/g, " ").trim()]);
  for (const [id, nm] of names) if (n === nm || n === id.replace(/_/g, " ") || (n.length >= 4 && (nm.includes(n) || n.includes(nm)))) return id;
  const m = closeMatches(n, names.map(x => x[1]), 1, 0.8)[0]; return m ? names.find(x => x[1] === m)[0] : null;
}
const REVIEW_NOTE = "Listed on its official FDA label for this use. Dose, interactions and suitability for this patient must be confirmed by a pharmacist or doctor.";
function diseaseItem(c, ctx) {
  const g = ALIASES[c.generic] || c.generic; let rx = c.rx;
  if (INGREDIENTS[g]) {                               // reviewed ingredient: the full safety filter applies as usual
    rx = isRx(g); const v = check([g], ctx, rx), info = INGREDIENTS[g], it = { ingredient: g, name: display(g), rx, status: v.status, reasons: v.reasons, reviewed: true };
    if (v.status === "ok") Object.assign(it, { dose: info.dose, dur: info.dur, side_effects: info.se }); return it;
  }
  let v = check([c.generic], ctx, rx);                // unreviewed: fail closed (review) unless blocked by an allergy name hit
  if (ctx.age != null && ctx.age < 12) v = { status: "blocked", reasons: [...v.reasons, "Under 12: needs clinician or pharmacist weight-based dosing"] };
  const reasons = [...v.reasons, ...(v.status !== "blocked" ? [REVIEW_NOTE] : [])];
  return { ingredient: c.generic, name: c.generic, rx, status: v.status === "blocked" ? "blocked" : "review", reasons: uniq(reasons), reviewed: false, brands: c.brands || [], in_library: !!lookup(c.generic) };
}
async function webCondition(name, ctx) {
  const [ml0, drugs] = await Promise.all([medlineplus(name), openfdaByIndication(name)]);
  const ml = ml0.length ? ml0 : await wikipedia(name);
  return { condition: name, summary: ml.length ? ml[0] : null, sources: ml, medicines: drugs.map(d => diseaseItem(d, ctx)), online: !!(ml.length || drugs.length) };
}
async function condition(b) {
  const name = (b.name || "").trim(), ctx = prepare(b.profile), cid = matchCondition(name);
  const out = { query: name, disclaimer: DISCLAIMER, local: null, web: name ? await webCondition(name, ctx) : null };
  if (cid) { const c = CONDITIONS[cid]; out.local = { condition: cid, name: c.name, severity: c.severity, advice: c.advice, recommendations: recs(cid, ctx) }; }
  return out;
}
const FREQ = /\b(?:\d+|one|two|three|four|once|twice)\s*(?:times?|x)?\s*(?:a|per|each)?\s*(?:day|daily)\b|\bevery\s+\d+\s*(?:-|to)?\s*\d*\s*hours?\b|\b\d+\s*(?:-|to)\s*\d+\s*(?:mg|mcg|g|ml)\b/gi;
const mask = t => (t || "").replace(DOSE_RE, "[dose per label]").replace(FREQ, "[dose per label]");
function short(t, n = 420) { if (t.length <= n) return t; const cut = t.slice(0, n), i = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? ")); return i > 120 ? cut.slice(0, i + 1) : cut.trimEnd() + "..."; }
async function gather(res, ctx, text, diag) {
  const out = { query: null, online: false, via: null, summary: null, sources: [] }, ext = res.extracted;
  const terms = [...(diag ? [diag] : []), ...(ext.other_symptoms || []), ...(diag ? [] : ext.present.map(display).slice(0, 3))].slice(0, 3);
  out.query = diag ? `What is ${diag}? How is it usually treated?` : `Possible causes and self-care for: ${terms.join(", ") || text.slice(0, 200)}`;
  for (const t of terms) {
    let hits = await medlineplus(t); if (!hits.length) hits = await wikipedia(t);
    if (hits.length) { const h = hits[0]; return { ...out, online: true, via: h.source.includes("Medline") ? "medlineplus" : "wikipedia", summary: mask(short(h.text)), sources: [{ title: h.title, url: h.url, source: h.source }] }; }
  }
  return out;
}
function compose(res) {
  const s = res.status, top = res.top5 || [], rs = res.research, parts = [];
  if (s === "emergency" || s === "clinician") return res.explanation.text + (res.message ? " " + res.message : "");
  const d = res.diagnosis;
  if (s === "ok") parts.push(res.explanation.text);
  else if (d) {
    const L = ids => ids.map(display).join(", ");
    let t = `What this most likely is: ${d.name} (${d.confidence} confidence, about ${Math.round(d.probability * 100)}%). `;
    if (d.matched.length) t += `It fits because you reported ${L(d.matched)}. `;
    if (d.to_confirm.length) t += `Whether you also have ${L(d.to_confirm)} would help confirm or rule it out. `;
    if (d.other_possibilities.length) t += "Other possibilities: " + d.other_possibilities.join(", ") + ". ";
    parts.push(t.trim() + " This is a best guess, not a diagnosis.");
    const meds = (res.recommendations || []).filter(m => m.status !== "blocked").map(m => m.name);
    if (meds.length) parts.push("Medicines usually used for this, to confirm with a pharmacist first: " + meds.join(", ") + ".");
  } else {
    if (s === "need_profile") parts.push("I need the patient's age first so the safety checks are reliable.");
    if (top.length && s === "insufficient_information") parts.push("Closest matches so far: " + top.slice(0, 3).map(c => `${c.name} (${Math.round(c.probability * 100)}%)`).join("; ") + ". These are not diagnoses and they will sharpen as you tell me more.");
  }
  if (rs && rs.summary) parts.push("What the research says: " + rs.summary);
  else if (s !== "need_profile") parts.push("Live online lookup was not reachable just now, so this uses the built-in guidance only. Try again in a moment for sources.");
  if (res.next_question) parts.push("Next step: " + res.next_question);
  return parts.join("\n\n");
}
function nextQuestion(res) {
  const s = res.status;
  if (s === "need_profile") return "How old is the patient? The safety checks depend on it.";
  if (s === "need_more_info") return "What symptoms are you having, and for how long? Describe it in your own words.";
  if (s === "insufficient_information") {
    const f = (res.follow_up_symptoms || []).map(display), asks = f.length ? (f.length > 1 ? f.slice(0, -1).join(", ") + " or " + f[f.length - 1] : f[0]) : null;
    return (asks ? `Do you also have ${asks}? ` : "Where exactly is it, and what makes it better or worse? ") + "And roughly how long has this been going on? Answer in your own words.";
  }
  return null;
}
async function chat(b) {
  const text = (b.text || "").trim(), res = analyze({ ...b, text }, "recommend"); res.llm = { available: false, used: false };
  if (res.status !== "emergency" && res.status !== "clinician") {
    const ctx = prepare(b.profile), diag = res.extracted.diagnosed;
    res.next_question = diag ? null : nextQuestion(res);       // a stated diagnosis is enough to look up medicines
    if (res.status !== "need_profile") res.research = await gather(res, ctx, text, diag);
    if (diag) res.condition_lookup = await condition({ name: diag, profile: b.profile });
  }
  res.answer = compose(res); return res;
}
function feedback(b) { try { const k = "pharmaassist.feedback", a = JSON.parse(localStorage.getItem(k) || "[]"); a.push({ ts: Date.now(), ...b }); localStorage.setItem(k, JSON.stringify(a.slice(-200))); } catch {} return { stored: true }; }

/* ---------- router: same routes the original API exposed ---------- */
function meta() {
  return { disclaimer: DISCLAIMER, medicines: PRODUCTS.slice().sort((a, b) => cmp(a.brand.toLowerCase(), b.brand.toLowerCase())).map(kview), medicine_count: count(),
    symptoms: SYMS.map(id => ({ id, label: display(id) })), conditions: [...COMORBIDITIES].map(display).sort(), other_drugs: OTHER_DRUGS.slice().sort(),
    allergens: [...KNOWN_ALLERGENS].filter(a => !a.includes("_")).sort() };
}
async function call(path, body) {
  const [pth, qs] = path.replace(/^\//, "").split("?"), q = Object.fromEntries(new URLSearchParams(qs || "")), b = body || {};
  const is = s => pth.endsWith(s);
  if (is("health")) return { ok: true, model: MODEL_VERSION, rules: RULE_VERSION };
  if (is("v1/meta")) return meta();
  if (is("v1/medicines/search")) return { results: search(q.q || "", Math.max(1, Math.min(parseInt(q.limit || "8", 10), 25))), total: count() };
  if (is("v1/medicines/stats")) return stats();
  if (is("v1/status")) return { library: count(), llm: false, online: await online() };
  if (is("v1/chat")) return chat(b);
  if (is("v1/condition")) return condition(b);
  if (is("v1/triage")) return triageOnly(b);
  if (is("v1/predict")) return analyze(b, "predict");
  if (is("v1/recommend")) return analyze(b, "recommend");
  if (is("v1/substitutes")) return findSubs(b.medicine || "", prepare(b.profile));
  if (is("v1/interactions")) return interactions(b.medicines || []);
  if (is("v1/feedback")) return feedback(b);
  return { error: "not found: " + path };
}
const api = { call, addMany, extract, checkText, prepare, check, resolve, search, analyze, findSubs, interactions, predict, gate, validate, RULE_VERSION, MODEL_VERSION };
if (typeof module !== "undefined" && module.exports) module.exports = api; else root.PharmaEngine = api;
})(typeof window !== "undefined" ? window : globalThis);
