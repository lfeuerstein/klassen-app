/* Klassen-App: zwei Stände derselben Daten zusammenführen (seit Stand .35, Wunsch 28.11.2026: „… die sollen dann immer mit Moodle synchronisiert werden …“).
   zusammenfuehren(basis, hier, dort) vergleicht beide Seiten mit dem letzten gemeinsamen Stand (basis):
   - Nur auf einer Seite geändert, neu oder gelöscht → diese Änderung gilt.
   - Auf einer Seite gelöscht, auf der anderen geändert → bleibt erhalten (lieber eins zu viel als ein verlorener Eintrag).
   - Auf beiden Seiten geändert: Anwesenheit → spätere Uhrzeit (um); sonst gilt dieses Gerät („hier“). Gezählt in „doppelt“.
   - Der Sitzplan einer Klasse (mit allen Räumen) gilt immer als Ganzes, sonst säße jemand doppelt oder gar nicht.
   Reine Rechnung ohne Browser; geprüft mit Node. */
(function (ziel) {
  'use strict';
  const SITZPLAN = ['reihen', 'spalten', 'plaetze', 'gaenge', 'raum', 'raeume'];
  const istObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  const hat = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const sortiert = (x) => (Array.isArray(x) ? x.map(sortiert) : istObj(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sortiert(x[k])])) : x);
  const text = (x) => (x === undefined ? '' : JSON.stringify(sortiert(x)));
  const gleich = (a, b) => a === b || text(a) === text(b);
  const kopie = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

  // Unteilbare Werte: ein Anwesenheits-Eintrag (klassen/<k>/anwesenheit/<tag>/<schüler>) und die Zuschnitt-Einstellung eines Fotos
  const unteilbar = (p) => (p[0] === 'klassen' && p[2] === 'anwesenheit' && p.length === 5) || p[p.length - 1] === 'zuschnitt';

  function wert(b, h, d, pfad, z) {
    if (gleich(h, d)) return h;
    if (gleich(h, b)) return d; // nur dort geändert (oder dort gelöscht)
    if (gleich(d, b)) return h; // nur hier geändert (oder hier gelöscht)
    if (h === undefined) return d; // hier gelöscht, dort geändert → behalten
    if (d === undefined) return h;
    if (unteilbar(pfad)) { z.doppelt++; return ((d && d.um) || 0) > ((h && h.um) || 0) ? d : h; }
    if (istObj(h) && istObj(d)) {
      const bo = istObj(b) ? b : {};
      return pfad.length === 2 && pfad[0] === 'klassen' ? klasse(bo, h, d, pfad, z) : objekt(bo, h, d, pfad, z);
    }
    if (Array.isArray(h) && Array.isArray(d)) { const l = liste(Array.isArray(b) ? b : [], h, d, pfad, z); if (l) return l; }
    z.doppelt++; return h;
  }

  function objekt(b, h, d, pfad, z, ohne) {
    const erg = {};
    for (const k of new Set([...Object.keys(h), ...Object.keys(d), ...Object.keys(b)])) {
      if (ohne && ohne.includes(k)) continue;
      const v = wert(hat(b, k) ? b[k] : undefined, hat(h, k) ? h[k] : undefined, hat(d, k) ? d[k] : undefined, [...pfad, k], z);
      if (v !== undefined) erg[k] = v;
    }
    return erg;
  }

  // Listen mit Kennung (Schüler, Kriterien) oder Zeitstempel (Bewertungen) Eintrag für Eintrag; null = nicht möglich (dann gilt die ganze Liste)
  function schluessel(l) {
    const erg = new Map(), gezaehlt = new Map();
    for (const e of l) {
      if (!istObj(e)) return null;
      const s = e.id !== undefined ? 'i' + e.id : e.zeit !== undefined ? 'z' + e.zeit + '|' + (e.k === undefined ? '' : e.k) : null;
      if (s === null) return null;
      const n = (gezaehlt.get(s) || 0) + 1; gezaehlt.set(s, n); erg.set(n > 1 ? s + '#' + n : s, e);
    }
    return erg;
  }
  function liste(b, h, d, pfad, z) {
    const bm = schluessel(b), hm = schluessel(h), dm = schluessel(d);
    if (!bm || !hm || !dm) return null;
    const erg = [];
    for (const k of new Set([...hm.keys(), ...dm.keys()])) {
      const v = wert(bm.get(k), hm.get(k), dm.get(k), [...pfad, k], z);
      if (v !== undefined) erg.push(v);
    }
    return erg.length && erg.every((e) => typeof e.zeit === 'number') ? erg.map((e, i) => [e, i]).sort((x, y) => x[0].zeit - y[0].zeit || x[1] - y[1]).map((x) => x[0]) : erg;
  }

  function klasse(b, h, d, pfad, z) {
    const erg = objekt(b, h, d, pfad, z, SITZPLAN);
    const plan = (k) => Object.fromEntries(SITZPLAN.filter((f) => hat(k, f)).map((f) => [f, k[f]]));
    const pb = plan(b), ph = plan(h), pd = plan(d);
    let p = ph;
    if (!gleich(ph, pd)) { if (gleich(ph, pb)) p = pd; else if (!gleich(pd, pb)) z.doppelt++; }
    Object.assign(erg, kopie(p));
    // Auf einer Seite entfernt, auf der anderen bekam der Schüler noch einen Eintrag: Er bleibt, mit allem, was diese Seite über ihn weiß
    erg.schueler = erg.schueler || [];
    const da = new Set(erg.schueler.map((s) => s.id)), mitDaten = new Set();
    for (const [id, l] of Object.entries(erg.protokoll || {})) if (l && l.length) mitDaten.add(id);
    for (const tg of Object.values(erg.anwesenheit || {})) for (const id of Object.keys(tg || {})) mitDaten.add(id);
    for (const id of mitDaten) {
      if (da.has(id)) continue;
      const seite = [h, d].find((k) => (k.schueler || []).some((s) => s.id === id)); if (!seite) continue;
      erg.schueler.push(kopie(seite.schueler.find((s) => s.id === id))); da.add(id);
      if (seite.protokoll && seite.protokoll[id]) (erg.protokoll = erg.protokoll || {})[id] = kopie(seite.protokoll[id]);
      for (const [tag, tg] of Object.entries(seite.anwesenheit || {})) if (tg && tg[id]) { erg.anwesenheit = erg.anwesenheit || {}; (erg.anwesenheit[tag] = erg.anwesenheit[tag] || {})[id] = kopie(tg[id]); }
    }
    // Im Sitzplan nur Schüler dieser Klasse, jeder höchstens einmal; wer keinen Platz hat, steht unter „Noch ohne Platz“
    for (const x of [erg, ...Object.values(erg.raeume || {})]) {
      const gesetzt = new Set();
      for (const [platz, id] of Object.entries((x && x.plaetze) || {})) { if (!da.has(id) || gesetzt.has(id)) delete x.plaetze[platz]; else gesetzt.add(id); }
    }
    return erg;
  }

  function zusammenfuehren(basis, hier, dort) {
    const z = { doppelt: 0 }, b = kopie(basis), h = kopie(hier), d = kopie(dort);
    const zustand = kopie(objekt(b, h, d, [], z, ['klasse', 'letzteSicherung', 'version']));
    const klassen = zustand.klassen || {};
    zustand.klasse = [h.klasse, d.klasse, Object.keys(klassen)[0]].find((k) => k && klassen[k]) || null; // jedes Gerät bleibt bei der Klasse, die dort gerade offen ist
    zustand.letzteSicherung = h.letzteSicherung || d.letzteSicherung || null;
    zustand.version = Math.max(h.version || 1, d.version || 1);
    return { zustand, doppelt: z.doppelt };
  }

  const erg = { zusammenfuehren, gleich };
  if (typeof module !== 'undefined' && module.exports) module.exports = erg; else ziel.KlassenAbgleich = erg;
})(typeof self !== 'undefined' ? self : this);
