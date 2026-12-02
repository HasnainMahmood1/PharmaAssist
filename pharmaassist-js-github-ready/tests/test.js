// Run with: node tests/test.js   (no dependencies)
const assert = require("assert"), E = require("../js/engine.js");
const ctx = p => E.prepare(p);
(async () => {
  const t = [];
  const it = (n, f) => t.push([n, f]);
  it("red flags beat everything", () => { assert(E.analyze({ text: "chest pain and shortness of breath", profile: { age: 40 } }).status === "emergency"); });
  it("negation: 'no chest pain' is not an emergency", () => { assert.deepStrictEqual(E.checkText("I have a cold and no chest pain"), []); });
  it("suicidal ideation gets a crisis message", () => { const r = E.analyze({ text: "i want to die", profile: { age: 30 } }); assert(r.status === "emergency" && r.message); });
  it("missing age fails closed", () => { assert(E.analyze({ text: "runny nose and sneezing", profile: {} }).status === "need_profile"); });
  it("under 2 is routed to a clinician", () => { assert(E.analyze({ text: "runny nose", profile: { age: 1 } }).status === "clinician"); });
  it("aspirin allergy blocks ibuprofen (NSAID cross-reaction)", () => { assert(E.check(["ibuprofen"], ctx({ age: 30, allergies: ["aspirin"] })).status === "blocked"); });
  it("NSAID + warfarin is blocked", () => { assert(E.check(["ibuprofen"], ctx({ age: 30, current_medicines: ["warfarin"] })).status === "blocked"); });
  it("pregnancy blocks ibuprofen", () => { assert(E.check(["ibuprofen"], ctx({ age: 30, pregnant: true })).status === "blocked"); });
  it("unknown medicine / condition / allergy => pharmacist review", () => {
    assert(E.check(["paracetamol"], ctx({ age: 30, current_medicines: ["xyzdrug"] })).status === "review");
    assert(E.check(["paracetamol"], ctx({ age: 30, conditions: ["gout"] })).status === "review");
    assert(E.check(["paracetamol"], ctx({ age: 30, allergies: ["latex"] })).status === "review");
  });
  it("Rx medicines are never 'ok'", () => { assert(E.check(["naproxen"], ctx({ age: 30 }), true).status === "review"); });
  it("typo + generic names resolve", () => { assert(E.resolve("paracetmol")[0].brand.toLowerCase().includes("paracetamol")); assert(E.resolve("acetaminophen")[0]); });
  it("typeahead finds Panadol", () => { assert(E.search("pan")[0].brand.startsWith("Pan")); });
  it("interactions are detected", () => { assert(E.interactions(["ibuprofen", "warfarin"]).interactions[0].severity === "major"); });
  it("free text maps to symptoms with negation", () => { const x = E.extract("no fever but sore throat and headach for three days"); assert(x.present.includes("sore_throat") && x.absent.includes("fever") && x.duration_days === 3); });
  it("flu-like story => influenza", () => { const r = E.analyze({ text: "fever, body aches, cough and tiredness for 2 days", profile: { age: 30 } }); assert(r.status === "ok" && r.top5[0].condition === "influenza"); });
  it("one vague symptom => asks for more instead of guessing", () => { assert(E.analyze({ text: "cough", profile: { age: 30 } }).status === "insufficient_information"); });
  it("explanation validator rejects invented doses", () => { const r = E.analyze({ text: "fever, body aches, cough and tiredness", profile: { age: 30 } }); assert(!E.validate("Take 9000 mg now", r)[0]); });
  it("substitutes: out-of-stock Adol lists safe same-ingredient options first", async () => { const r = await E.findSubs("Adol", ctx({ age: 30 })); assert(r.tier1.length && r.tier1[0].safety.status === "ok"); });
  let bad = 0;
  for (const [n, f] of t) { try { await f(); console.log("ok   " + n); } catch (e) { bad++; console.log("FAIL " + n + "\n     " + e.message); } }
  console.log(bad ? `\n${bad} failed` : `\nall ${t.length} passed`); process.exit(bad ? 1 : 0);
})();
