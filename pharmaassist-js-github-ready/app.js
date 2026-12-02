(() => {
"use strict";
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

/* tiny DOM builder: text is always set as text, never as HTML */
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "svg") e.innerHTML = v;            // static icon strings only
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat(2)) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
}
const svg = (inner, cls) => `<svg class="${cls || ""}" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
const ICON = {
  ok: svg('<path d="m4.5 10.5 3.6 3.6 7.4-8"/>'),
  review: svg('<path d="M10 5.5v5.5M10 14.6v.1"/>'),
  blocked: svg('<path d="m5.5 5.5 9 9M14.5 5.5l-9 9"/>'),
  chev: svg('<path d="m5 8 5 5 5-5"/>', "chev"),
};
const STATUS = { ok: "No flags", review: "Ask the pharmacist", blocked: "Do not give" };
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const money = n => n == null ? "n/a" : Number(n).toFixed(2);
const isOut = it => it.stock != null && it.stock <= 0;

/* ---------- state ---------- */
const profile = { age: "", pregnant: false, breastfeeding: false, allergies: [], conditions: [], current_medicines: [] };
let meta = { medicines: [], symptoms: [], conditions: [], other_drugs: [], allergens: [] };

const apiProfile = () => ({
  age: profile.age === "" || isNaN(parseFloat(profile.age)) ? null : parseFloat(profile.age),
  pregnant: profile.pregnant, breastfeeding: profile.breastfeeding,
  allergies: profile.allergies, conditions: profile.conditions, current_medicines: profile.current_medicines,
});
/* The whole engine is plain JavaScript (js/engine.js), so everything runs in the browser and works on GitHub Pages. */
async function api(path, body) { return PharmaEngine.call(path, body); }
const netError = () => h("div", { class: "notice bad", role: "alert" }, h("strong", {}, "Something went wrong."), "Reload the page and try again.");
function busy(btn, on) { btn.setAttribute("aria-busy", on ? "true" : "false"); btn.disabled = on; }
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 2200);
}
function show(el) { el.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" }); }

/* ---------- tabs ---------- */
const tabs = $$(".tabs [role=tab]"), ink = $(".tab-ink");
function moveInk() { const b = $(".tabs [aria-selected=true]"); ink.style.width = b.offsetWidth + "px"; ink.style.transform = `translateX(${b.offsetLeft}px)`; }
function selectTab(tab, focus) {
  tabs.forEach(t => {
    const on = t === tab; t.setAttribute("aria-selected", on); t.tabIndex = on ? 0 : -1;
    $("#" + t.getAttribute("aria-controls")).hidden = !on;
  });
  moveInk(); if (focus) tab.focus();
}
tabs.forEach((t, i) => {
  t.addEventListener("click", () => selectTab(t));
  t.addEventListener("keydown", e => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return;
    e.preventDefault(); selectTab(tabs[(i + d + tabs.length) % tabs.length], true);
  });
});
addEventListener("resize", moveInk);

/* ---------- patient panel ---------- */
function summary() {
  const bits = [];
  bits.push(profile.age !== "" ? `${profile.age} years` : "Age needed");
  const n = profile.allergies.length + profile.conditions.length + profile.current_medicines.length + profile.pregnant + profile.breastfeeding;
  if (n) bits.push(`${n} detail${n > 1 ? "s" : ""}`);
  $("#patientSummary").textContent = bits.join(", ");
}
$("#patientToggle").addEventListener("click", e => {
  const open = $("#patient").classList.toggle("open"); e.currentTarget.setAttribute("aria-expanded", open);
});
function openPatient() { $("#patient").classList.add("open"); $("#patientToggle").setAttribute("aria-expanded", "true"); }
$("#age").addEventListener("input", e => { profile.age = e.target.value; $("#ageField").classList.remove("need"); summary(); });
for (const k of ["pregnant", "breastfeeding"]) $("#" + k).addEventListener("change", e => { profile[k] = e.target.checked; summary(); });

const QUICK_ALLERGIES = ["penicillin", "aspirin", "NSAIDs"];
const tagFields = {};
function initTags(root) {
  const key = root.dataset.tags, box = $(".tags", root), input = $("input", box), quick = $(".quick", root) || h("div");
  const has = v => profile[key].some(x => x.toLowerCase() === v.toLowerCase());
  const render = () => {
    $$(".tag", box).forEach(n => n.remove());
    profile[key].forEach(v => input.before(h("span", { class: "tag" }, v,
      h("button", { type: "button", "aria-label": "Remove " + v, onclick: () => { profile[key] = profile[key].filter(x => x !== v); render(); input.focus(); } }, "×"))));
    $$("button", quick).forEach(b => b.setAttribute("aria-pressed", has(b.dataset.v)));
    summary();
  };
  const add = v => { v = v.trim().replace(/,$/, ""); if (v && !has(v)) profile[key].push(v); input.value = ""; render(); };
  input.addEventListener("keydown", e => {
    if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(input.value); }
    else if (e.key === "Backspace" && !input.value && profile[key].length) { profile[key].pop(); render(); }
  });
  input.addEventListener("change", () => add(input.value));
  box.addEventListener("click", e => { if (e.target === box) input.focus(); });
  const quickList = key === "allergies" ? QUICK_ALLERGIES : key === "conditions" ? meta.conditions : [];
  quick.replaceChildren(...quickList.map(v => h("button", { type: "button", "data-v": v, "aria-pressed": "false",
    onclick: () => { profile[key] = has(v) ? profile[key].filter(x => x.toLowerCase() !== v.toLowerCase()) : [...profile[key], v]; render(); } }, cap(v))));
  tagFields[key] = render; render();
}
$("#clearProfile").addEventListener("click", () => {
  Object.assign(profile, { age: "", pregnant: false, breastfeeding: false, allergies: [], conditions: [], current_medicines: [] });
  $("#age").value = ""; $("#pregnant").checked = $("#breastfeeding").checked = false;
  Object.values(tagFields).forEach(r => r()); summary();
});

/* ---------- medicine combobox ---------- */
const medQ = $("#medQ"), medList = $("#medList"); let active = -1, shown = [];
function closeList() { medList.hidden = true; medQ.setAttribute("aria-expanded", "false"); medQ.removeAttribute("aria-activedescendant"); active = -1; }
let searchSeq = 0, searchTimer;
function drawList() { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 120); }
async function runSearch() {
  const q = medQ.value.trim(); if (!q) return closeList();
  const seq = ++searchSeq; let r;
  try { r = await api("v1/medicines/search?q=" + encodeURIComponent(q) + "&limit=8"); } catch { return closeList(); }
  if (seq !== searchSeq) return;
  shown = r.results || []; if (!shown.length) return closeList();
  medList.replaceChildren(...shown.map((m, i) => h("li", { id: "opt" + i, role: "option", "aria-selected": "false",
    onmousedown: e => { e.preventDefault(); choose(m.brand); } },
    h("span", {}, m.brand), h("span", { class: "meta" }, [`${m.strength} ${m.form}`.trim(), isOut(m) ? "out of stock" : "", m.reviewed ? "" : "library only"].filter(Boolean).join(", ")))));
  medList.hidden = false; medQ.setAttribute("aria-expanded", "true"); active = -1;
}
function setActive(i) {
  active = (i + shown.length) % shown.length;
  $$("li", medList).forEach((li, j) => li.setAttribute("aria-selected", j === active));
  medQ.setAttribute("aria-activedescendant", "opt" + active);
  $("#opt" + active).scrollIntoView({ block: "nearest" });
}
function choose(name) { medQ.value = name; closeList(); findReplacements(name); }
medQ.addEventListener("input", drawList);
medQ.addEventListener("blur", closeList);
medQ.addEventListener("keydown", e => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (medList.hidden) drawList(); if (shown.length) setActive(active + (e.key === "ArrowDown" ? 1 : -1)); }
  else if (e.key === "Enter" && active >= 0) { e.preventDefault(); choose(shown[active].brand); }
  else if (e.key === "Escape") closeList();
});

/* ---------- replacements ---------- */
const subOut = $("#subOut");
$("#subForm").addEventListener("submit", e => { e.preventDefault(); closeList(); findReplacements(medQ.value); });
async function findReplacements(q) {
  q = q.trim(); if (!q) { medQ.focus(); return; }
  const btn = $("#subGo"); busy(btn, true);
  try { renderSubs(await api("v1/substitutes", { medicine: q, profile: apiProfile() }), q); }
  catch { subOut.replaceChildren(netError()); }
  finally { busy(btn, false); }
}
function statusPill(s) { const e = h("span", { class: "status " + s }); e.innerHTML = ICON[s]; e.append(STATUS[s]); return e; }
function priceDiff(d) { return d === 0 ? "same price" : d > 0 ? `${money(d)} more` : `${money(-d)} less`; }

function rowEl(it, src) {
  const id = "row-" + it.id, panel = "panel-" + it.id, st = it.safety.status, out = isOut(it);
  const more = h("div", { class: "more", id: panel }, h("div", {}, h("div", { class: "more-in" },
    st === "ok" ? h("p", {}, "No safety flags found for this patient.") : h("div", {}, h("h4", {}, "Why"), h("ul", {}, it.safety.reasons.map(r => h("li", {}, r)))),
    h("div", {}, h("h4", {}, `Compared with ${src.brand}`), it.diff.length ? h("ul", {}, it.diff.map(d => h("li", {}, d))) : h("p", {}, "Same active ingredient, strength and form.")),
    h("div", {}, h("h4", {}, "Next step"), h("p", {}, it.action)))));
  const head = h("button", { class: "row-head", type: "button", "aria-expanded": "false", "aria-controls": panel,
    onclick: e => { const b = e.currentTarget, o = b.getAttribute("aria-expanded") !== "true"; b.setAttribute("aria-expanded", o); more.classList.toggle("open", o); } },
    h("div", { class: "col-name" }, h("div", { class: "rname" }, it.brand, it.rx ? h("span", { class: "rx" }, "Rx") : null, isOut(it) ? h("span", { class: "oos" }, "Out of stock") : null),
      h("div", { class: "rsub" }, `${it.strength} ${it.form}, ${it.ingredients.join(" + ")}`)),
    h("div", { class: "col-price price" }, money(it.price), h("small", {}, it.price == null ? "price unknown" : priceDiff(it.price_diff))),
    h("div", { class: "col-status" }, statusPill(st)));
  head.insertAdjacentHTML("beforeend", ICON.chev);
  return h("li", { class: "row" + (st === "blocked" || out ? " dim" : ""), id }, head, more);
}

function renderSubs(r, q) {
  const out = [];
  if (r.error) {
    out.push(h("div", { class: "notice" }, h("strong", {}, `We could not find “${q}”.`), "Check the spelling, or pick a name from the list as you type."));
    if (r.did_you_mean && r.did_you_mean.length) out.push(h("div", { class: "examples" }, h("span", {}, "Did you mean"),
      r.did_you_mean.map(n => h("button", { type: "button", onclick: () => { medQ.value = n; findReplacements(n); } }, n))));
    subOut.replaceChildren(...out); return;
  }
  const src = r.source, all = [...r.tier1, ...r.tier2];
  if (r.library_only) out.push(h("div", { class: "notice" }, h("strong", {}, "From the medicine library."), r.note));
  if (profile.age === "") out.push(h("div", { class: "notice" }, h("strong", {}, "Age is missing."), "Every option below is marked “Ask the pharmacist” until you add the patient’s age."));
  out.push(h("div", { class: "source" }, h("h2", {}, `Replacing ${src.brand}`), h("span", { class: "muted" }, `${src.strength} ${src.form}, ${src.ingredients.join(" + ")}`)));
  if (r.match_score < 1) out.push(h("p", { class: "muted" }, `You typed “${q}”. We matched it to ${src.brand}.`));
  if (src.stock != null && src.stock > 0) out.push(h("p", { class: "muted" }, `${src.brand} is in stock, so a replacement may not be needed.`));

  const cells = [h("div", { class: "cell" }, h("div", { class: "slot empty" }), h("span", { class: "lbl" }, src.brand))];
  all.slice(0, 11).forEach((it, i) => cells.push(h("button", { class: "cell", type: "button", style: `--i:${i}`,
    "aria-label": `${it.brand}: ${STATUS[it.safety.status]}${isOut(it) ? ", out of stock" : ""}. Jump to details`, onclick: () => jump(it.id) },
    h("div", { class: "slot" }, h("div", { class: `pill ${it.safety.status}${isOut(it) ? " out" : ""}` })), h("span", { class: "lbl", title: it.brand }, it.brand))));
  out.push(h("div", {}, h("div", { class: "blister", role: "group", "aria-label": "Overview of replacements" }, cells),
    h("div", { class: "legend" }, h("span", { style: "--c:#2ca36e" }, h("i"), "No flags"), h("span", { style: "--c:#e3a21a" }, h("i"), "Ask the pharmacist"),
      h("span", { style: "--c:#d4473e" }, h("i"), "Do not give"), h("span", {}, "Faded: out of stock. Tap a capsule for details."))));

  let showOut = false;
  const tiers = h("div", { class: "results", style: "margin-top:0" });
  const hiddenCount = () => all.filter(isOut).length;
  const checkbox = h("input", { type: "checkbox", id: "showOut", onchange: e => { showOut = e.target.checked; draw(false); } });
  const label = h("label", { class: "check", for: "showOut" }, checkbox, h("span", { id: "showOutText" }));
  const copy = h("button", { class: "btn ghost small", type: "button", onclick: () => copyList(src, all) }, "Copy list for the customer");
  out.push(h("div", { class: "toolbar" }, label, copy));
  out.push(tiers);

  function section(title, blurb, items) {
    const vis = items.filter(i => showOut || !isOut(i));
    return h("section", { class: "tier" }, h("header", {}, h("h2", {}, title), h("p", {}, blurb)),
      vis.length ? h("ol", { class: "rows" }, vis.map(i => rowEl(i, src)))
        : h("p", { class: "collapsed-note" }, items.length ? "Nothing in stock here. Tick “Show out-of-stock items” to see all options." : "No options in this group."));
  }
  function draw(animate) {
    $("#showOutText", label).textContent = hiddenCount() ? `Show out-of-stock items (${hiddenCount()} hidden)` : "Show out-of-stock items";
    const kids = [section("Same medicine, different brand", "Same active ingredient, strength and form. The pharmacist confirms before handing it over.", r.tier1),
      section("Same kind of medicine", "Works in a similar way, but the strength, form or ingredient can differ. Read the notes on each row.", r.tier2)];
    if (r.tier3 && r.tier3.length) kids.push(h("details", { class: "raw" }, h("summary", {}, "Chemically similar (research only)"),
      h("pre", {}, r.tier3.map(t => `${t.ingredient}  similarity ${t.tanimoto}`).join("\n"))));
    tiers.replaceChildren(...kids);
    if (animate) tiers.classList.add("reveal"); else tiers.classList.remove("reveal");
  }
  draw(true); subOut.replaceChildren(...out); subOut._jump = id => { if (!$("#row-" + id)) { checkbox.checked = showOut = true; draw(false); } };
  show(subOut);
}
function jump(id) {
  if (subOut._jump) subOut._jump(id);
  const row = $("#row-" + id); if (!row) return;
  row.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" });
  const b = $(".row-head", row); if (b.getAttribute("aria-expanded") !== "true") b.click();
  row.classList.add("flash"); setTimeout(() => row.classList.remove("flash"), 60); b.focus({ preventScroll: true });
}
function copyList(src, all) {
  const ok = all.filter(i => !isOut(i) && i.safety.status !== "blocked");
  const text = `Replacements for ${src.brand} ${src.strength} ${src.form}\n` + (ok.length ? ok.map(i =>
    `- ${i.brand} ${i.strength} ${i.form}, ${i.price == null ? "price unknown" : money(i.price)}${i.safety.status === "review" ? " (ask the pharmacist first)" : ""}`).join("\n") : "- None in stock") + "\nPharmacist to confirm before handing over.";
  const done = () => toast("Copied to the clipboard");
  if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, () => toast("Could not copy"));
  else { const t = h("textarea", {}, text); document.body.append(t); t.select(); document.execCommand("copy"); t.remove(); done(); }
}

/* ---------- symptoms: free-text conversation (no tick boxes) ---------- */
const label = id => (meta.symptoms.find(s => s.id === id) || { label: id.replace(/_/g, " ") }).label;
const said = [];                       // everything the person has told us; every reply is appended and the whole story is re-analysed
const symOut = $("#symOut"), symText = $("#symText");
function drawThread() {
  const ol = $("#thread"); ol.hidden = !said.length;
  ol.replaceChildren(...said.map(t => h("li", {}, h("span", { class: "who" }, "You"), t)));
  $("#symLabel").textContent = said.length ? "Your reply" : "Describe what is happening";
  symText.placeholder = said.length ? "Answer in your own words, for example: no vomiting, and it started after lunch" : "For example: my head has been pounding since yesterday, I feel sick and bright light bothers me";
  $("#symGoText").textContent = said.length ? "Send reply" : "Check symptoms";
}
let seenTimer;
symText.addEventListener("input", () => { clearTimeout(seenTimer); seenTimer = setTimeout(understand, 450); });
symText.addEventListener("keydown", e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $("#symForm").requestSubmit(); } });
async function understand() {
  const t = [...said, symText.value.trim()].join("\n").trim(), box = $("#understood");
  if (t.length < 3) return box.replaceChildren();
  try {
    const x = (await api("v1/triage", { text: t })).extracted, tags = [...x.present.map(id => cap(label(id))), ...(x.other_symptoms || []).map(cap)];
    box.replaceChildren(...(tags.length ? [h("span", { class: "muted" }, "We picked up:"), ...tags.map(n => h("span", { class: "seen" }, n))] : []));
  } catch {}
}
$("#symExamples").append(...["Headache and fever for two days", "My eyes itch, I keep sneezing and my nose is running", "Burning in my chest after meals and I feel bloated", "I was diagnosed with strep throat"].map(t =>
  h("button", { type: "button", onclick: () => { symText.value = t; symText.focus(); understand(); } }, t)));
$("#subExamples").append(...["Adol", "Zyrtec", "Brufen", "Losec"].map(n => h("button", { type: "button", onclick: () => { medQ.value = n; findReplacements(n); } }, n)));
$("#symForm").addEventListener("submit", e => { e.preventDefault(); checkSymptoms(); });
async function withSteps(promise) {
  const ol = h("ol", { class: "steps", "aria-label": "Checking" }, ["Checking for warning signs", "Understanding what you wrote", "Looking it up online", "Checking medicines against the patient"].map(s => h("li", {}, s)));
  symOut.replaceChildren(ol); show(symOut);
  const wait = reduced ? Promise.resolve() : (async () => { const lis = $$("li", ol); for (let i = 0; i < lis.length - 1; i++) { lis[i].classList.add("on"); await new Promise(r => setTimeout(r, 450)); lis[i].classList.replace("on", "done"); } lis[lis.length - 1].classList.add("on"); })();
  const out = (await Promise.all([promise, wait]))[0]; return out;
}
async function checkSymptoms() {
  const typed = symText.value.trim();
  if (profile.age === "") {
    openPatient(); $("#ageField").classList.add("need"); $("#age").focus();
    symOut.replaceChildren(h("div", { class: "notice", role: "alert" }, h("strong", {}, "Add the patient’s age first."), "Safety checks depend on it. You will find the field in the Patient panel.")); return;
  }
  if (!typed) { symOut.replaceChildren(h("div", { class: "notice", role: "alert" }, h("strong", {}, "Write a few words first."), "Say what you feel in your own words. A short sentence is enough.")); symText.focus(); return; }
  said.push(typed); symText.value = ""; $("#understood").replaceChildren(); drawThread();
  const btn = $("#symGo"); busy(btn, true);
  try { renderSym(await withSteps(api("v1/chat", { text: said.join("\n"), profile: apiProfile() }))); }
  catch { said.pop(); drawThread(); symText.value = typed; symOut.replaceChildren(netError()); }
  finally { busy(btn, false); }
}
const FLAGS = {
  chest_pain_with_breathlessness: "Chest pain together with trouble breathing", severe_breathing_difficulty: "Severe trouble breathing",
  stroke_signs: "Possible stroke signs, such as a drooping face, slurred speech or weakness on one side",
  anaphylaxis: "Swelling of the lips, tongue or throat, which can be a severe allergic reaction", severe_bleeding: "Severe bleeding",
  gi_bleeding: "Blood in vomit or stool", suicidal_ideation: "Thoughts of self-harm", seizure_or_collapse: "A seizure or collapse",
  meningitis_signs: "Stiff neck or a sudden severe headache with fever", overdose: "A possible overdose",
  cardiorespiratory_symptom: "Chest pain or shortness of breath", infant_fever: "Fever in a very young baby",
  llm_flagged_emergency: "Something in the description may point to a medical emergency",
};
const prod = p => h("li", {}, h("strong", {}, p.brand), ` ${p.strength}, ${money(p.price)}`);
function recEl(m) {
  const body = [];
  if (m.status === "ok") {
    body.push(h("dl", { class: "facts" }, h("dt", {}, "Dose"), h("dd", {}, m.dose), h("dt", {}, "For how long"), h("dd", {}, m.dur), h("dt", {}, "Side effects"), h("dd", {}, m.side_effects)));
    if (m.products && m.products.length) body.push(h("ul", { class: "instock" }, m.products.map(prod)));
    else if (m.stock_out) {
      const alt = (m.substitutes ? m.substitutes.tier1 : []).filter(i => i.stock > 0 && i.safety.status === "ok");
      body.push(h("p", { class: "muted" }, "Not available right now. ", alt.length ? "Same medicine from another brand:" : "No safe replacement available."), alt.length ? h("ul", { class: "instock" }, alt.map(prod)) : null);
    }
  } else body.push(h("ul", { class: "advice" }, m.reasons.map(r => h("li", {}, r))));
  return h("li", { class: "rec" }, h("div", { class: "rec-top" }, h("h3", {}, cap(m.name)), statusPill(m.status)), body);
}
const strength = p => p >= .6 ? "Strong match" : p >= .3 ? "Possible match" : "Less likely";
const safeUrl = u => /^https?:\/\//i.test(u || "") ? u : null;
function researchEl(rs) {
  if (!rs) return null;
  const links = (rs.sources || []).map(s => h("li", {}, safeUrl(s.url) ? h("a", { href: safeUrl(s.url), target: "_blank", rel: "noopener noreferrer" }, s.title || s.url) : (s.title || ""), s.source ? ` (${s.source})` : ""));
  return h("section", { class: "tier research" }, h("header", {}, h("h2", {}, "What we found online"),
      h("p", {}, rs.online ? "From live sources, summarised. Confirm with a pharmacist or doctor." : "The live lookup could not be reached just now, so only the built-in guidance is shown.")),
    rs.summary ? h("p", { class: "summary" }, rs.summary) : null, links.length ? h("ul", { class: "sources" }, links) : null);
}
const webMedEl = m => h("li", { class: "rec" }, h("div", { class: "rec-top" }, h("h3", {}, cap(m.name)), statusPill(m.status)),
  m.brands && m.brands.length ? h("p", { class: "muted" }, "Brands: " + m.brands.join(", ")) : null, h("ul", { class: "advice" }, m.reasons.map(r => h("li", {}, r))));
function conditionEl(cl) {
  if (!cl) return null;
  const kids = [], local = cl.local ? cl.local.recommendations : [], have = new Set(local.map(m => m.ingredient));
  if (cl.local) kids.push(h("h3", {}, `${cl.local.name}: reviewed options`), h("ul", { class: "cards" }, local.map(recEl)));
  const web = ((cl.web && cl.web.medicines) || []).filter(m => !have.has(m.ingredient));
  if (web.length) kids.push(h("h3", {}, "Also listed on official FDA labels for this condition"), h("ul", { class: "cards" }, web.map(m => m.reviewed ? recEl(m) : webMedEl(m))));
  if (!kids.length) return null;
  return h("section", { class: "tier" }, h("header", {}, h("h2", {}, `Medicines for ${cl.query}`), h("p", {}, "Each one was checked against the patient. “Ask the pharmacist” means a professional must confirm the dose first.")), kids);
}
function diagEl(d) {
  if (!d) return null; const L = ids => ids.map(i => label(i).toLowerCase()).join(", ");
  return h("div", { class: "outcome " + (/doctor/.test(d.severity) ? "soon" : "calm") }, h("span", { class: "muted" }, d.tentative ? "Most likely (tentative)" : "Most likely"), h("h2", {}, d.name),
    h("p", {}, `${cap(d.confidence)} confidence, about ${Math.round(d.probability * 100)}%. A best guess, not a diagnosis.`),
    d.matched.length ? h("p", {}, "Why: you reported " + L(d.matched) + (d.against.length ? ", and you do not have " + L(d.against) + "." : ".")) : null,
    d.to_confirm.length ? h("p", { class: "muted" }, "Would help confirm: " + L(d.to_confirm) + ".") : null,
    d.other_possibilities.length ? h("p", { class: "muted" }, "Other possibilities: " + d.other_possibilities.join(", ") + ".") : null);
}
function renderSym(r) {
  const out = [], s = r.status;
  if (s === "emergency") {
    const flags = r.red_flags.length > 1 ? r.red_flags.filter(f => f !== "cardiorespiratory_symptom") : r.red_flags;
    const box = h("div", { class: "emergency", role: "alert", tabindex: "-1" }, h("h2", {}, "This could be an emergency"),
      h("p", {}, "Call your local emergency number or go to the nearest emergency department now. Do not wait for a medicine to work."),
      h("div", {}, h("strong", {}, "What we noticed"), h("ul", {}, flags.map(f => h("li", {}, FLAGS[f] || f.replace(/_/g, " "))))), r.message ? h("p", {}, r.message) : null);
    symOut.replaceChildren(box); show(box); box.focus({ preventScroll: true }); return;
  }
  const paras = (r.answer || "").split(/\n\n+/).filter(Boolean).filter(p => !(r.research && r.research.summary && p.startsWith("What the research says:")));   // the research panel shows it
  if (s === "clinician") out.push(h("div", { class: "notice bad" }, h("strong", {}, "Please see a clinician."), r.explanation.text));
  else if (s !== "ok") out.push(diagEl(r.diagnosis), r.provisional && r.recommendations && r.recommendations.length ? h("section", { class: "tier" }, h("header", {}, h("h2", {}, "Medicines usually used for this"), h("p", {}, "Provisional: confirm with a pharmacist first, because the symptoms so far are limited.")), h("ul", { class: "cards" }, r.recommendations.map(recEl))) : null, h("section", { class: "answer" }, paras.map(p => h("p", { class: p.startsWith("Next step:") ? "next" : "" }, p.startsWith("Next step:") ? [h("strong", {}, "Next step: "), p.slice(10)] : p))));
  if (s === "ok") {
    const top = r.top5[0], soon = /doctor/.test(top.severity);
    out.push(h("div", { class: "outcome " + (soon ? "soon" : "calm") }, h("span", { class: "muted" }, "Best match"), h("h2", {}, top.name),
      h("p", {}, soon ? "This needs a doctor’s attention soon. Medicines are not a substitute." : "This can usually be managed with rest and the options below."),
      h("p", { class: "muted" }, "A best guess from what you wrote, not a diagnosis.")));
    if (r.extracted.duration_days >= 5) out.push(h("div", { class: "notice" }, h("strong", {}, "Symptoms lasting this long should be checked."), "Please see a doctor or pharmacist even if the options below look suitable."));
    out.push(h("section", { class: "tier" }, h("header", {}, h("h2", {}, "What you can do")), h("ul", { class: "advice" }, top.advice.map(a => h("li", {}, a)))));
    out.push(h("div", { class: "bars" }, h("h3", {}, "How well it fits"), r.top5.slice(0, 3).map((c, i) =>
      h("div", { class: "bar-row" + (i ? "" : " top") }, h("span", {}, c.name), h("span", { class: "match" }, strength(c.probability)),
        h("div", { class: "track", "aria-hidden": "true", style: `--w:${Math.max(3, Math.round(c.probability * 100))}%` }, h("b"))))));
    out.push(r.recommendations && r.recommendations.length
      ? h("section", { class: "tier" }, h("header", {}, h("h2", {}, "Medicines to consider"), h("p", {}, "Each one was checked against the patient details.")), h("ul", { class: "cards" }, r.recommendations.map(recEl)))
      : h("div", { class: "notice" }, h("strong", {}, "No over-the-counter medicine fits this one."), "Please see a doctor or pharmacist. The online notes below explain why."));
  }
  if (r.extracted && r.extracted.other_symptoms && r.extracted.other_symptoms.length) out.push(h("p", { class: "muted" }, "Also noticed, not part of the built-in model so they were looked up online: " + r.extracted.other_symptoms.join(", ") + "."));
  out.push(researchEl(r.research)); out.push(conditionEl(r.condition_lookup));
  out.push(h("div", { class: "toolbar" }, h("button", { class: "btn ghost small", type: "button", onclick: () => { said.length = 0; drawThread(); symText.value = ""; $("#understood").replaceChildren(); symOut.replaceChildren(); symText.focus(); window.scrollTo({ top: 0 }); } }, "Start over")));
  out.push(h("details", { class: "raw" }, h("summary", {}, "Details for the pharmacist"), h("pre", {}, r.explanation.text + "\n\n" + JSON.stringify(r, null, 2))));
  symOut.replaceChildren(...out.filter(Boolean)); show(symOut);
  if (s !== "ok" && r.next_question) symText.focus({ preventScroll: true });
}

/* ---------- boot ---------- */
async function boot() {
  try { const r = await fetch("data/medicines.json", { cache: "no-cache" }); if (r.ok) PharmaEngine.addMany(await r.json(), "library"); } catch {}   // optional extra medicine names
  try { meta = await api("v1/meta"); if (meta.disclaimer) $("#disclaimer").textContent = meta.disclaimer; }
  catch { subOut.replaceChildren(netError()); }
  $("#dl-allergens").replaceChildren(...meta.allergens.map(v => h("option", { value: v })));
  $("#dl-conditions").replaceChildren(...meta.conditions.map(v => h("option", { value: v })));
  $("#dl-meds").replaceChildren(...[...new Set([...meta.medicines.map(m => m.brand), ...meta.other_drugs])].map(v => h("option", { value: v })));
  $$("[data-tags]").forEach(initTags); drawThread(); summary(); moveInk();
  let dlT; $("[data-tags=current_medicines] input").addEventListener("input", e => { clearTimeout(dlT); const q = e.target.value.trim(); if (q.length < 2) return;
    dlT = setTimeout(async () => { try { const r = await api("v1/medicines/search?q=" + encodeURIComponent(q) + "&limit=10"); $("#dl-meds").replaceChildren(...r.results.map(m => h("option", { value: m.brand }))); } catch {} }, 150); });
  api("v1/status").then(s => { $("#status").textContent = `Library: ${Number(s.library).toLocaleString()} medicines. Live research: ${s.llm ? "AI with web search" : s.online ? "official health sites" : "offline"}.`; }).catch(() => {});
  if (document.fonts) document.fonts.ready.then(moveInk);
}
boot();
})();
