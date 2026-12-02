# PharmaAssist (prototype)

Pharmacy decision support that runs **entirely in the browser**: plain HTML, CSS and JavaScript, no server, no build step. It works on GitHub Pages as is.

* **Find a replacement** - type an out-of-stock medicine (brand, generic or misspelled). You get same-ingredient options first, then same-class options, each checked against the patient (age, pregnancy, allergies, conditions, current medicines).
* **Check symptoms** - describe symptoms in your own words. Red-flag triage runs first, then symptom extraction, a probability model with a confidence gate, a deterministic safety filter, and a plain-language answer.

## Publish on GitHub Pages
1. Put all files of this folder at the **top level** of a repository (`index.html` must be in the root).
2. Settings -> Pages -> Deploy from a branch -> `main` / `(root)` -> Save.
3. Open `https://<user>.github.io/<repo>/`.

Run locally: `python -m http.server` (or `npx serve`) in this folder, then open http://localhost:8000. Tests: `node tests/test.js`.

## Layout
    index.html, styles.css, app.js     user interface
    js/engine.js                       the whole engine (triage, NLP, safety rules, substitutes, model, research)
    js/kb-data.js                      sample knowledge base (medicines, doses, interactions, conditions)
    data/medicines.json                optional: extra medicine NAMES, see below
    tests/test.js                      node tests/test.js

## Optional: bigger medicine library
Add `data/medicines.json` as a list like `[{"name":"Augmentin","generic":"amoxicillin + clavulanic acid","strength":"625 mg","form":"tablet","rx":true}]`. Names are searchable, but the safety filter treats them as unreviewed, so they always say "ask the pharmacist" and never show a dose.

## Notes on this version
* Ported from the original Python/scikit-learn version. The classifier is now a naive Bayes model computed directly from the knowledge-base weights (no training step), and it agreed with the old model on the top condition and confidence-gate result in every case I compared.
* Live research uses MedlinePlus, Wikipedia and openFDA straight from the browser (needs internet; shows "offline" and falls back to built-in guidance if unreachable). Dose numbers in web text are masked.
* Removed with the server: the Claude/LLM add-on (it needs a secret API key, which cannot live in a static site), the SQLite audit log, and the Streamlit/FastAPI front ends.

## READ BEFORE ANY REAL USE
* `js/kb-data.js` is **sample data**: doses, contraindications, interactions, prices and stock are standard OTC values from memory, not verified against any national formulary. A licensed clinician must validate every entry.
* The model uses synthetic weights, so its probabilities are not clinical evidence. It needs real data and external validation.
* Paediatrics: no weight-based dosing, so under-12s are blocked and under-2s are routed to a clinician. Unknown allergies, conditions or medicines fail closed (pharmacist review). Rx medicines never show doses.
* Software that recommends treatment can be a regulated medical device. Legal and regulatory review is required beyond research use.
