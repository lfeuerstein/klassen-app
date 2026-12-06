/* Klassen-App – Sitzplan und Schnellbewertung der Projektkompetenz.
   Alle Daten (Klassen, Fotos, Bewertungen) bleiben auf dem Gerät (IndexedDB). Es wird nichts gesendet.
   Aufbau nach dem vom Lehrer abgenommenen Mockup (21.11.2026). */
(() => {
  'use strict';
  const STAND = '2026-12-06.53';
  // Moodle-Fassung: liegt die App als Datei in einem Moodle-Kurs, ist die Adresse …/pluginfile.php/…
  const IN_MOODLE = /\/pluginfile\.php\//.test(location.pathname);
  const WERT = { '++': 1, '+': 2, 'o': 3, '-': 4, '--': 5 };
  const WFARBE = { '++': 'var(--w1)', '+': 'var(--w2)', 'o': 'var(--w3)', '-': 'var(--w4)', '--': 'var(--w5)' };
  const ZEIG = (w) => w.replace(/-/g, '−');
  const $ = (id) => document.getElementById(id);

  // ---------- Speicher auf dem Gerät ----------
  const speicher = (name, stores) => {
    let offen = null;
    const oeffne = () => offen || (offen = new Promise((ok, nein) => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => { for (const s of stores) r.result.createObjectStore(s); };
      r.onsuccess = () => { r.result.onclose = () => { offen = null; }; ok(r.result); };
      r.onerror = () => { offen = null; nein(r.error || new Error('Speicher nicht verfügbar')); };
    }));
    // Safari kappt die Verbindung manchmal, wenn die App im Hintergrund war → einmal neu öffnen und wiederholen
    const tx = async (store, art, f, nochmal = true) => {
      try {
        const db = await oeffne();
        return await new Promise((ok, nein) => {
          const t = db.transaction(store, art); const erg = f(t.objectStore(store));
          t.oncomplete = () => ok(typeof erg === 'function' ? erg() : erg && 'result' in erg ? erg.result : undefined);
          t.onerror = () => nein(t.error); t.onabort = () => nein(t.error || new Error('abgebrochen'));
        });
      } catch (e) {
        if (nochmal && e && /InvalidState|Unknown/.test(e.name)) { offen = null; return tx(store, art, f, false); }
        throw e;
      }
    };
    return {
      lies: (store, key) => tx(store, 'readonly', (s) => s.get(key)),
      schreib: (store, key, wert) => tx(store, 'readwrite', (s) => s.put(wert, key)),
      loesch: (store, key) => tx(store, 'readwrite', (s) => s.delete(key)),
      leeren: (store) => tx(store, 'readwrite', (s) => s.clear()),
      alle: (store) => tx(store, 'readonly', (s) => { const k = s.getAllKeys(), w = s.getAll(); return () => k.result.map((x, i) => [x, w.result[i]]); }),
      schluessel: (store) => tx(store, 'readonly', (s) => s.getAllKeys()),
      schreibAlle: (store, paare) => tx(store, 'readwrite', (s) => { for (const [k, w] of paare) s.put(w, k); }), // zusammen oder gar nicht
      loeschAlle: (store, keys) => tx(store, 'readwrite', (s) => { for (const k of keys) s.delete(k); }),
    };
  };
  const DB = speicher('klassen-app', ['kv', 'fotos']);
  const OFF = speicher('klassen-app-offline', ['kv', 'fotos', 'originale']); // nur bei eingeschaltetem Offline-Betrieb in Moodle

  const grundKriterien = () => [
    { id: 'k1', name: 'Selbstständigkeit', gewicht: 1 }, { id: 'k2', name: 'Teamarbeit', gewicht: 1 },
    { id: 'k3', name: 'Fachliche Umsetzung', gewicht: 2 }, { id: 'k4', name: 'Sorgfalt und Sicherheit', gewicht: 1 },
    { id: 'k5', name: 'Präsentation', gewicht: 1 }, { id: 'k6', name: 'Soziales Verhalten', gewicht: 1 },
    { id: 'k7', name: 'Mitarbeit', gewicht: 1 }]; // Mitarbeit: Wunsch 02.12.2026 ~22:40 (in den Daten des Lehrers ergänzt; hier nur für neue Geräte ohne Daten)
  const grund = () => ({ app: 'klassen-app', version: 2, klasse: null, kriterien: grundKriterien(), klassen: {}, letzteSicherung: null });
  // Daten aus älteren Ständen nachrüsten. Version 2 (Wunsch 27.11.2026): Kriterium „Soziales Verhalten“ einmalig dazu –
  // wer es danach im Menü löscht, bekommt es nicht wieder. Leere Kriterien zählen in der Note nicht mit (noteVon).
  function nachruesten() {
    if ((st.version || 1) < 2) {
      if (!st.kriterien.some((k) => /soziales\s+verhalten/i.test(k.name))) st.kriterien.push({ id: 'k6', name: 'Soziales Verhalten', gewicht: 1 });
      st.version = 2;
    }
    // Ein leeres Kriterium wurde hier gelöscht, aber ein anderes Gerät hatte (ohne Internet) schon damit bewertet: ausgeblendet zurückholen, keine Bewertung geht verloren
    for (const g of st.kriterienGeloescht || []) if (!st.kriterien.some((k) => k.id === g.id) && bewertungenZu(g.id)) st.kriterien.push({ id: g.id, name: g.name, gewicht: g.gewicht, aus: true });
  }
  function bewertungenZu(id) { let n = 0; for (const d of Object.values(st.klassen)) for (const l of Object.values(d.protokoll || {})) for (const e of l) if (e.k === id && e.w) n++; return n; }
  let st = grund();
  const fotos = new Map();

  let schreibt = false, nochmal = false;
  async function sichern() {
    if (IN_MOODLE) { moodleMerken(); return; }
    if (schreibt) { nochmal = true; return; }
    schreibt = true;
    try { do { nochmal = false; await DB.schreib('kv', 'zustand', st); } while (nochmal); }
    catch (e) { banner('Speichern hat nicht geklappt (' + (e && e.message || e) + '). Bitte gleich eine Sicherung speichern.'); }
    finally { schreibt = false; }
  }
  const banner = (text) => { const b = $('banner'); b.textContent = text; b.hidden = !text; };

  // ---------- Hilfen ----------
  // Netzanfrage mit Frist: Im wackligen WLAN bleiben Anfragen sonst lange hängen. f bekommt das Abbruchsignal für fetch.
  const mitFrist = async (ms, f) => { const ab = new AbortController(), t = setTimeout(() => ab.abort(), ms); try { return await f(ab.signal); } finally { clearTimeout(t); } };
  const neueId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const kd = () => (st.klasse && st.klassen[st.klasse]) || null;
  const schueler = () => (kd() ? kd().schueler : []);
  const finde = (id) => schueler().find((s) => s.id === id);
  const farbe = (t) => { let h = 0; for (const c of t) h = (h * 31 + c.charCodeAt(0)) % 360; return 'hsl(' + h + ' 55% 45%)'; };
  const kuerzel = (n) => n.trim().split(/\s+/).map((x) => x[0] || '').join('').slice(0, 2).toUpperCase();
  // kaufmännisch runden wie im Mockup: 2,15 → 2,2 (toFixed allein machte aus 2,15 wegen der Binärdarstellung 2,1; mit Tageswerten öfter, Prüfung 05.12.2026)
  const komma = (x) => (Math.round(x * 10 + 1e-9) / 10).toFixed(1).replace('.', ',');
  const tag = (d) => new Date(d).toDateString();
  const platzVon = (id) => { const d = kd(); return d ? Object.keys(d.plaetze).find((p) => d.plaetze[p] === id) : undefined; };

  // Anwesenheit (Wunsch 27.11.2026): je Klasse und Tag { schülerId: { s: 'da' | 'spaet' | 'weg', t: 'HH:MM' bei spaet } }.
  // Nur Notiz des Lehrers – offiziell bleibt WebUntis.
  const zwei = (n) => String(n).padStart(2, '0');
  const tagKey = (t = new Date()) => t.getFullYear() + '-' + zwei(t.getMonth() + 1) + '-' + zwei(t.getDate());
  const uhrzeit = (t = new Date()) => zwei(t.getHours()) + ':' + zwei(t.getMinutes());
  // Tag wählen in „Anwesenheit“ (seit Stand .37, Wunsch 29.11.2026 ~19:37: „Für die Anwesenheit sollte man auch die Tage wählen können. Im Prinzip für jede Klasse
  // dann die Tage, wo Unterricht war, dass ich die dann anwählen kann und schauen, wer war wann da.“ – „Wobei es eigentlich für mich reicht, die gehaltenen Stunden
  // zu sehen. die erfasse ich ja sowieso.“): anwWahl = gewählter vergangener Tag (null = heute), nur in dieser Sitzung und nur in „Anwesenheit“ – „Bewerten“ zeigt
  // immer heute. Vergangene Tage nur ansehen, bis der Haken „an diesem Tag ändern“ gesetzt ist (anwFrei = dieser Tag).
  let anwWahl = null, anwFrei = null;
  const anwTk = () => (modus === 'anwesenheit' && anwWahl) || tagKey();
  const anwVergangen = () => anwTk() !== tagKey();
  const anwGesperrt = () => anwVergangen() && anwFrei !== anwTk();
  const anwTag = (d, tk = anwTk()) => ((d && d.anwesenheit) || {})[tk] || {};
  const anwHeute = (id) => anwTag(kd())[id] || null;
  // Gehaltene Stunden = Tage mit Stunden aus WebUntis oder mit erfasster Anwesenheit (bis heute)
  const gehalteneTage = (d) => {
    const u = (d && d.unterricht) || {}, a = (d && d.anwesenheit) || {}, heute = tagKey();
    return [...new Set([...Object.keys(u).filter((t) => (u[t] || []).length), ...Object.keys(a).filter((t) => Object.keys(a[t] || {}).length)])].filter((t) => t <= heute).sort();
  };
  // Zeitweise abwesend (Wunsch 27.11.2026 ~14:47–14:49: „Wie lässt sich bei der Anwesenheit dann die Uhrzeit verstellen, wenn der Schüler zu einem anderen
  // Zeitpunkt gekommen ist oder auch berücksichtigen müssen wir, wenn er früher geht?“ – „Es muss also die Abwesenheit mit Start- und Endzeitpunkt eingetragen
  // werden können.“): s 'spaet' heißt seit Stand .26 „zeitweise abwesend“ und trägt Zeiträume ab = [{ von, bis }] ('HH:MM'; von leer = ab Unterrichtsbeginn
  // = kam später, bis leer = bis Unterrichtsende = ging früher). Alte Einträge { s: 'spaet', t } = kam um t. t bleibt für ältere App-Stände gesetzt.
  function anwSetzen(id, s, ab) {
    const d = kd(); if (!d) return;
    d.anwesenheit = d.anwesenheit || {}; const tk = anwTk(); const tg = (d.anwesenheit[tk] = d.anwesenheit[tk] || {});
    if (!s) { delete tg[id]; return; }
    if (s !== 'spaet') { tg[id] = { s, t: null, um: Date.now() }; return; }
    // an einem vergangenen Tag gibt es kein „jetzt“: Zeitraum offen lassen, die Uhrzeit trägt der Lehrer rechts ein
    const z = (ab && ab.length ? ab : [{ von: null, bis: anwVergangen() ? null : uhrzeit() }]).map((x) => ({ von: x.von || null, bis: x.bis || null }));
    z.sort((a, b) => String(a.von || '').localeCompare(String(b.von || '')));
    tg[id] = { s, ab: z, t: z[0].bis || z[0].von || null, um: Date.now() };
  }
  const anwZeiten = (e) => (e && e.s === 'spaet' ? (Array.isArray(e.ab) && e.ab.length ? e.ab : [{ von: null, bis: e.t || null }]) : []);
  const zeitraumText = (z) => (!z.von && z.bis ? 'kam um ' + z.bis + ' Uhr' : z.von && !z.bis ? 'ging um ' + z.von + ' Uhr' : z.von && z.bis ? 'weg von ' + z.von + ' bis ' + z.bis + ' Uhr' : 'zeitweise weg');
  const anwText = (e) => anwZeiten(e).map(zeitraumText).join(', ');
  const anwKurz = (e) => { const z = anwZeiten(e); if (z.length > 1) return '🕘 ' + z.length + '×'; const x = z[0] || {};
    return !x.von && x.bis ? '🕘 ' + x.bis : x.von && !x.bis ? '🚪 ' + x.von : x.von && x.bis ? x.von + '–' + x.bis : '🕘'; };
  // Fehlzeiten der Vergangenheit (seit Stand .29, Wunsch 27.11.2026 abends: „… trage die Fehlzeiten in die Klassen-App ein, so dass ich von jedem Schüler sehe, wie oft
  // er bereits gefehlt hat.“ – gezählt werden nur die eigenen Stunden; „Wir listen dann die Zeiten, wo er die ganze Stunde gefehlt hat, in einer Zeile auf und die
  // Zeiten, die er nur minutenweise gefehlt hat, durch zu spät kommen oder früher gehen, auf einer separaten Linie.“). Quelle: eigene Tageseinträge der App und aus
  // WebUntis übernommene (quelle 'webuntis', ganz = Zahl der ganz verpassten Stunden, teil = [{ art: 'spaet' | 'frueh' | 'zwischen', von, bis, min }]).
  const tagText = (tk) => { const [j, m, t] = tk.split('-').map(Number); return new Date(j, m - 1, t).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' }); };
  const minuteVon = (x) => { if (!x) return null; const [h, m] = String(x).split(':').map(Number); return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null; };
  const minuten = (von, bis) => { const a = minuteVon(von), b = minuteVon(bis); return a !== null && b !== null && b > a ? b - a : null; };
  // Gehaltene Stunden je Klasse und Tag: d.unterricht = { 'JJJJ-MM-TT': [{ von, bis }] } aus dem WebUntis-Stundenplan des Lehrers. Für Tage, die nur in der App
  // erfasst sind, gelten die Stunden vom gleichen Wochentag der letzten bekannten Woche, sonst eine Stunde zu 45 Minuten. Ein Block zählt nach Länge (90 Min. = 2 Std.).
  const dauer = (l) => minuten(l.von, l.bis) || 45;
  const einheiten = (l) => Math.max(1, Math.round(dauer(l) / 45));
  function stundenAm(d, tk) {
    const u = d.unterricht || {};
    if (u[tk] && u[tk].length) return u[tk];
    const wt = new Date(tk + 'T12:00').getDay(), gleich = Object.keys(u).filter((t) => u[t].length && new Date(t + 'T12:00').getDay() === wt).sort();
    return gleich.length ? u[gleich[gleich.length - 1]] : [{ von: null, bis: null }];
  }
  // Je Schüler: ganz verpasste Stunden (rot), minutenweise verpasste Zeit in den übrigen Stunden, dazu je Unterrichtsstunde ein Feld für den Balken.
  function fehlzeiten(id, d = kd()) {
    const ganz = [], teil = [], felder = []; let besuchtMin = 0, verpasstMin = 0;
    if (!d) return { ganz, teil, felder, tage: 0, besuchtMin, verpasstMin };
    const heute = tagKey(), anw = d.anwesenheit || {};
    const tage = new Set([...Object.keys(d.unterricht || {}), ...Object.keys(anw).filter((t) => Object.keys(anw[t]).length)]);
    for (const tk of [...tage].filter((t) => t <= heute).sort()) {
      const ls = stundenAm(d, tk), n = ls.reduce((a, l) => a + einheiten(l), 0), gesamt = ls.reduce((a, l) => a + dauer(l), 0);
      const e = (anw[tk] || {})[id], untis = !!(e && e.quelle === 'webuntis');
      let rot = 0, weg = 0;
      if (e && e.s === 'weg') rot = untis ? Math.min(n, e.ganz || n) : n;
      else if (e && e.s === 'spaet') {
        rot = untis ? Math.min(n, e.ganz || 0) : 0;
        if (untis) for (const t of e.teil || []) { teil.push({ tk, text: (t.min ? t.min + ' Min. ' : '') + (t.art === 'spaet' ? 'zu spät' : t.art === 'frueh' ? 'früher gegangen' : 'zwischendurch weg'), min: t.min || 0, untis }); weg += t.min || 0; }
        else for (const z of anwZeiten(e)) { // leeres „von“ = ab Beginn der ersten Stunde, leeres „bis“ = bis Ende der letzten
          const m = minuten(z.von || ls[0].von, z.bis || ls[ls.length - 1].bis); teil.push({ tk, text: (m ? m + ' Min. ' : '') + zeitraumText(z), min: m || 0 }); weg += m || 0;
        }
      }
      if (rot) ganz.push({ tk, std: rot, untis });
      for (let i = 0; i < n; i++) felder.push({ tk, rot: i < rot });
      const besucht = gesamt * (n - rot) / n; besuchtMin += besucht; verpasstMin += Math.min(weg, besucht);
    }
    return { ganz, teil, felder, tage: new Set([...ganz, ...teil].map((x) => x.tk)).size, besuchtMin, verpasstMin };
  }
  // Details in der Seitenspalte „Anwesenheit“: Balken 1 = alle gehaltenen Stunden als Kästchen, ganz verpasste rot (Wunsch 27.11.2026 abends: „… die Gesamtstundenanzahl,
  // die ich gehalten habe, als Einbahnbalken, aus lauter kleinen Vierecken sozusagen, und dann die gesamten Stunden, die er gefehlt hat, die sind dann einfach dann rot
  // dargestellt.“); Balken 2 = die übrige Zeit, Anteil minutenweise verpasst („… ein weiterer Balken nimmt dann die verbleibenden Stunden, die er anwesend war und zeigt
  // dann prozentual, wie viel Prozent er davon teilweise gefehlt hat.“). Darunter je eine Zeile mit den Tagen.
  const prozent = (x) => (x > 0 && x < 0.01 ? '< 1' : String(Math.round(x * 100))) + ' %';
  function fehlBox(id) {
    const f = fehlzeiten(id), box = document.createElement('div'); box.className = 'fehl-box';
    const h = document.createElement('b'); h.textContent = 'Fehlzeiten bisher (deine Stunden)'; box.append(h);
    const zeile = (titel, eintraege, leer) => {
      const z = document.createElement('div'); z.className = 'fehl-zeile';
      const t = document.createElement('span'); t.className = 'fehl-titel'; t.textContent = titel; z.append(t, ' ');
      z.append(eintraege.length ? eintraege.join(' · ') : leer); box.append(z);
    };
    const n = f.felder.length, rot = f.felder.filter((x) => x.rot).length, min = f.teil.reduce((a, x) => a + x.min, 0);
    if (!n) { const l = document.createElement('div'); l.className = 'leise'; l.textContent = 'Noch keine Stunden erfasst.'; box.append(l); return box; }
    const kopf1 = document.createElement('div'); kopf1.className = 'fehl-zahl';
    kopf1.textContent = 'Ganz gefehlt: ' + rot + ' von ' + n + ' Std. (' + prozent(rot / n) + ')';
    const b1 = document.createElement('div'); b1.className = 'fehl-felder';
    for (const x of f.felder) { const q = document.createElement('i'); if (x.rot) q.className = 'rot'; q.title = tagText(x.tk) + (x.rot ? ' – gefehlt' : ''); b1.append(q); }
    box.append(kopf1, b1);
    zeile('Tage:', f.ganz.map((x) => tagText(x.tk) + ' (' + x.std + ' Std.)'), 'keine');
    const anteil = f.besuchtMin ? f.verpasstMin / f.besuchtMin : 0;
    const kopf2 = document.createElement('div'); kopf2.className = 'fehl-zahl';
    kopf2.textContent = 'Von der übrigen Zeit minutenweise gefehlt: ' + prozent(anteil) + (min ? ' (' + min + ' Min.)' : '');
    const b2 = document.createElement('div'); b2.className = 'fehl-anteil'; const fl = document.createElement('span'); fl.style.width = Math.min(100, anteil * 100) + '%'; b2.append(fl);
    box.append(kopf2, b2);
    zeile('Zu spät / früher gegangen:', f.teil.map((x) => tagText(x.tk) + ' ' + x.text), 'keine');
    if ([...f.ganz, ...f.teil].some((x) => x.untis) || Object.keys(kd().unterricht || {}).length) { const q = document.createElement('div'); q.className = 'leise'; q.style.fontSize = '12px'; q.textContent = 'Stunden und ältere Fehlzeiten aus WebUntis übernommen (nur deine Stunden mit dieser Klasse).'; box.append(q); }
    return box;
  }
  // Übernahme aus WebUntis (window.__klassenApp.fehlzeitenUebernehmen): liste = [{ klasse, id, tag: 'JJJJ-MM-TT', s: 'weg' | 'spaet', ab, ganz, teil }],
  // bereich = { von, bis } (Tage): frühere WebUntis-Einträge in diesem Zeitraum werden zuerst entfernt (wiederholbar, auch wenn WebUntis inzwischen anders ist).
  // Eigene Einträge des Lehrers bleiben immer stehen (dann zählt der eigene Eintrag).
  function fehlzeitenUebernehmen(liste, bereich) {
    const z = { neu: 0, entfernt: 0, eigeneBehalten: 0, unbekannt: 0 };
    const klassen = new Set((liste || []).map((f) => f.klasse).concat((bereich && bereich.klassen) || [], Object.keys((bereich && bereich.unterricht) || {})));
    if (bereich && bereich.von && bereich.bis) for (const k of klassen) {
      const d = st.klassen[k]; if (!d || !d.anwesenheit) continue;
      for (const [tk, tg] of Object.entries(d.anwesenheit)) {
        if (tk < bereich.von || tk > bereich.bis) continue;
        for (const [sid, e] of Object.entries(tg)) if (e && e.quelle === 'webuntis') { delete tg[sid]; z.entfernt++; }
        if (!Object.keys(tg).length) delete d.anwesenheit[tk];
      }
    }
    // gehaltene Stunden (bereich.unterricht = { klasse: { tag: [{ von, bis }] } }) – im Zeitraum ersetzen
    if (bereich && bereich.unterricht) for (const [k, tage] of Object.entries(bereich.unterricht)) {
      const d = st.klassen[k]; if (!d) continue; d.unterricht = d.unterricht || {};
      if (bereich.von && bereich.bis) for (const tk of Object.keys(d.unterricht)) if (tk >= bereich.von && tk <= bereich.bis) delete d.unterricht[tk];
      for (const [tk, ls] of Object.entries(tage || {})) if (/^\d{4}-\d\d-\d\d$/.test(tk) && Array.isArray(ls) && ls.length) {
        d.unterricht[tk] = ls.map((l) => ({ von: l.von || null, bis: l.bis || null })).sort((a, b) => String(a.von).localeCompare(String(b.von)));
        z.tageMitUnterricht = (z.tageMitUnterricht || 0) + 1;
      }
    }
    for (const f of liste || []) {
      const d = st.klassen[f.klasse]; if (!d || !d.schueler.some((s) => s.id === f.id) || !/^\d{4}-\d\d-\d\d$/.test(f.tag || '')) { z.unbekannt++; continue; }
      d.anwesenheit = d.anwesenheit || {}; const tg = (d.anwesenheit[f.tag] = d.anwesenheit[f.tag] || {});
      if (tg[f.id] && tg[f.id].quelle !== 'webuntis') { z.eigeneBehalten++; continue; }
      const teil = (f.teil || []).map((t) => ({ art: t.art, von: t.von || null, bis: t.bis || null, min: t.min || null }));
      if (f.s === 'weg') tg[f.id] = { s: 'weg', t: null, um: Date.now(), quelle: 'webuntis', ganz: f.ganz || 1, teil: [] };
      else {
        const ab = (f.ab && f.ab.length ? f.ab : [{ von: null, bis: null }]).map((x) => ({ von: x.von || null, bis: x.bis || null }));
        tg[f.id] = { s: 'spaet', ab, t: ab[0].bis || ab[0].von || null, um: Date.now(), quelle: 'webuntis', ganz: f.ganz || 0, teil };
      }
      z.neu++;
    }
    zeichne(); if (IN_MOODLE) moodleMerken(true);
    return z;
  }
  // Einstellen in den Details von „Anwesenheit“ (seit Stand .39, Wunsch 02.12.2026 ~19:30: „Also anwesend, abwesend, offen und ab jetzt geht jetzt oder jetzt gekommen. Mit der
  // Möglichkeit natürlich auch die Zeit noch einzustellen, nachjustieren zu können.“): fünf feste Knöpfe, darunter die Uhrzeiten zum Nachstellen. „jetzt gekommen“ beendet
  // ein offenes „gegangen um …“ oder trägt „kam um …“ ein; „geht jetzt“ beginnt einen Zeitraum. An einem vergangenen Tag gibt es kein „jetzt“, dort steht „zeitweise abwesend“.
  let zeitStellt = false; // gerade wird eine Uhrzeit verstellt: Seitenspalte stehen lassen, sonst ginge auf dem iPad das Uhrzeit-Rad nach jedem Dreh zu
  function anwDetails(s) {
    const a = anwHeute(s.id), zu = anwGesperrt(), spaet = !!a && a.s === 'spaet';
    const zs = anwZeiten(a).map((z) => ({ von: z.von, bis: z.bis })), weg = zs.find((z) => z.von && !z.bis), leer = zs.find((z) => !z.von && !z.bis);
    const speichern = () => { if (zs.length) anwSetzen(s.id, 'spaet', zs); else anwSetzen(s.id, 'da'); };
    const wahl = document.createElement('div'); wahl.className = 'anw-wahl';
    const knopf = (text, art, an, aus, tun) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.className = 'anw-' + art + (an ? ' an' : ''); b.disabled = zu || aus;
      b.addEventListener('click', () => { tun(); zeichne(); }); wahl.append(b); return b; };
    for (const [w, t] of [['da', 'anwesend'], ['weg', 'abwesend'], [null, 'offen']]) { const an = w ? !!a && a.s === w : !a; knopf(t, w || 'offen', an, false, () => { if (!an) anwSetzen(s.id, w); }); }
    if (anwVergangen()) knopf('zeitweise abwesend', 'spaet', spaet, false, () => { if (!spaet) anwSetzen(s.id, 'spaet'); });
    else {
      knopf('jetzt gekommen', 'spaet', spaet && !weg && !leer, spaet && !weg && !leer, () => { const j = uhrzeit();
        if (weg && weg.von === j) zs.splice(zs.indexOf(weg), 1); // im selben Moment zurückgenommen
        else if (weg) weg.bis = j; else if (leer) leer.bis = j; else zs.push({ von: null, bis: j });
        speichern(); }).title = 'Kam zu spät oder ist wieder da – Uhrzeit von jetzt, lässt sich unten ändern';
      knopf('geht jetzt', 'spaet', !!weg, !!weg, () => { if (leer) leer.von = uhrzeit(); else zs.push({ von: uhrzeit(), bis: null }); speichern(); }).title = 'Geht früher oder ist kurz weg – Uhrzeit von jetzt, lässt sich unten ändern';
    }
    const teile = [wahl];
    if (zu) { const h = document.createElement('div'); h.className = 'leise anw-wahl-hinweis'; h.textContent = 'Vergangener Tag: zum Ändern „an diesem Tag ändern“ anhaken.'; teile.push(h); }
    if (!spaet) return teile;
    const liste = document.createElement('div'); liste.className = 'anw-zeiten';
    let blurTimer = null;
    zs.forEach((z, i) => {
      const r = document.createElement('div'); r.className = 'anw-zeitraum'; liste.append(r);
      const feld = (k, label) => { const f = document.createElement('input'); f.type = 'time'; f.value = z[k] || ''; f.setAttribute('aria-label', label); f.disabled = zu;
        f.addEventListener('change', () => { z[k] = f.value || null; speichern(); zeitStellt = true; try { zeichne(); } finally { zeitStellt = false; }
          const alt = seite.querySelector('.fehl-box'); if (alt) alt.replaceWith(fehlBox(s.id));
          clearTimeout(blurTimer); blurTimer = setTimeout(() => f.blur(), 20000); }); // solange ein Uhrzeitfeld den Fokus hat, wartet der Abgleich mit Moodle (beschaeftigt)
        f.addEventListener('blur', () => clearTimeout(blurTimer));
        return f; };
      const fuelle = (beide) => {
        const x = document.createElement('button'); x.type = 'button'; x.className = 'leise-knopf'; x.textContent = '✕'; x.title = 'Diese Uhrzeit löschen'; x.setAttribute('aria-label', x.title); x.hidden = zu;
        x.addEventListener('click', () => { zs.splice(i, 1); speichern(); zeichne(); });
        const wort = (t) => { const w = document.createElement('span'); w.className = 'anw-zr-text'; w.textContent = t; return w; };
        if (beide || !z.von === !z.bis) { r.replaceChildren(wort('weg von'), feld('von', 'weg von'), wort('bis'), feld('bis', 'weg bis'), x); return; }
        const m = document.createElement('button'); m.type = 'button'; m.className = 'leise-knopf'; m.textContent = 'von–bis'; m.title = 'Anfang und Ende einstellen'; m.hidden = zu;
        m.addEventListener('click', () => fuelle(true));
        r.replaceChildren(wort(z.bis ? 'gekommen um' : 'gegangen um'), z.bis ? feld('bis', 'gekommen um') : feld('von', 'gegangen um'), m, x);
      };
      fuelle(false);
    });
    teile.push(liste);
    return teile;
  }
  // Halbjahre (Noten in Moodle Nr. 37, 05.12.2026: im Notenkurs je Halbjahr eine Zeile „Arbeiten im Unterricht“): Schuljahr 1. August bis 31. Juli,
  // das 2. Halbjahr beginnt am 1. Februar. Bis Stand .46 nahm „ganzes Schuljahr“ alle Tipps aller Jahre.
  const sjVon = (t) => { const d = new Date(t); return d.getMonth() >= 7 ? d.getFullYear() : d.getFullYear() - 1; };
  const hjSchl = (t) => { const m = new Date(t).getMonth(); return sjVon(t) * 2 + (m >= 7 || m === 0 ? 0 : 1); }; // fortlaufende Nummer des Halbjahres
  const sjName = (j) => j + '/' + String(j + 1).slice(2);
  const hjName = (n) => ((n % 2) + 1) + '. Halbjahr ' + sjName(Math.floor(n / 2));
  const zeitraumName = (z) => z === 'hj' ? hjName(hjSchl(Date.now())) : z === 'hjv' ? hjName(hjSchl(Date.now()) - 1) : z === 'sj' ? 'Schuljahr ' + sjName(sjVon(Date.now())) : z === '30' ? 'letzte 30 Tage' : z === 'heute' ? 'heute' : 'alle Tage';
  // Name der App-Zeile im Notenkurs: „Arbeiten im Unterricht (1. Halbjahr 2026/27)“ (Zettel der Zentrale SHK-City vom 06.12.2026)
  const AIU = 'Arbeiten im Unterricht';
  const aiuName = (n) => AIU + ' (' + hjName(n) + ')';
  const eintraege = (id, zeitraum) => {
    const l = (kd() && kd().protokoll[id]) || [], jetzt = Date.now();
    if (zeitraum === 'heute') return l.filter((e) => tag(e.zeit) === tag(jetzt));
    if (zeitraum === '30') return l.filter((e) => jetzt - e.zeit < 30 * 864e5);
    if (zeitraum === 'hj') return l.filter((e) => hjSchl(e.zeit) === hjSchl(jetzt));
    if (zeitraum === 'hjv') return l.filter((e) => hjSchl(e.zeit) === hjSchl(jetzt) - 1);
    if (zeitraum === 'sj') return l.filter((e) => sjVon(e.zeit) === sjVon(jetzt));
    return l;
  };
  // Tageswerte (Wunsch 03.12.2026: „… nicht für jede einzelne Bewertung eine eigene Bewertungskategorie machen. So haben die Schüler ja am Ende dann 100 Noten“;
  // im Plan der Zentrale am 04.12. angenommen): je Kriterium wird erst jeder Tag zu einem Wert (Mittel der Tipps dieses Tages), dann zählen alle Tage gleich.
  const noteVon = (id, zeitraum) => {
    let summe = 0, gew = 0; const je = {}, l = eintraege(id, zeitraum);
    for (const k of st.kriterien) {
      const tage = {};
      for (const e of l) if (e.k === k.id && e.w) (tage[tag(e.zeit)] = tage[tag(e.zeit)] || []).push(WERT[e.w]);
      const tw = Object.values(tage).map((w) => w.reduce((a, b) => a + b, 0) / w.length);
      if (!tw.length) continue;
      const m = tw.reduce((a, b) => a + b, 0) / tw.length; je[k.id] = { m, n: Object.values(tage).reduce((a, w) => a + w.length, 0), tage: tw.length };
      summe += m * k.gewicht; gew += k.gewicht;
    }
    return { note: gew ? summe / gew : null, je };
  };
  // Linearer Schlüssel des Lehrers (09.11.2026): Note 1,0 = 100 Punkte … Note 6,0 = 0 Punkte. Seit Stand .48 aus der Note, wie sie im Feedback steht (auf Zehntel
  // gerundet wie komma(), KRITIK T-S2 vom 05.12.2026): vorher bekam „Note 2,3“ aus 2,349 nur 73 statt 74 Punkte, Moodle zeigte dann eine andere Note als das Feedback.
  const punkte = (note) => Math.round((6 - Math.round(note * 10 + 1e-9) / 10) / 5 * 100);
  const sauber = (t) => String(t).normalize('NFKC').replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').toLowerCase();

  // Freie Plätze der Reihe nach füllen; wer keinen Platz findet, bleibt in der Ablage. Gilt für den Raum, der gerade zu sehen ist,
  // und für jeden anderen Raum der Klasse (Räume siehe unten).
  function freiSetzen(d, ids) {
    const setze = (plan, liste) => {
      if (!plan.plaetze) plan.plaetze = {};
      const belegt = new Set(Object.keys(plan.plaetze)), frei = [];
      for (let r = 1; r <= plan.reihen; r++) for (let c = 1; c <= plan.spalten; c++) { const p = 'r' + r + 'p' + c; if (!belegt.has(p)) frei.push(p); }
      liste.forEach((id, i) => { if (frei[i]) plan.plaetze[frei[i]] = id; });
    };
    setze(d, ids);
    for (const [rid, r] of Object.entries(d.raeume || {})) {
      if (rid === d.raum || !r.reihen) continue;
      const sitzt = new Set(Object.values(r.plaetze || {})); setze(r, ids.filter((id) => !sitzt.has(id)));
    }
  }

  // ---------- Räume (Wunsch 27.11.2026: „Jeden Sitzplan … für jeden Raum individuell eintragen …, Raum hinzufügen, … erstmal der
  // vorhandene Sitzplan übernommen, … hinter dem Raum gespeichert“). Der Sitzplan des Raums, der gerade zu sehen ist, steht wie
  // bisher direkt in der Klasse (reihen, spalten, plaetze, gaenge); d.raeume[id] = { name, …Sitzplan } merkt sich die übrigen,
  // d.raum ist der aktive Raum. Ohne d.raeume hat die Klasse einen Sitzplan ohne Raumnamen (ältere Daten bleiben gültig).
  // Schüler, Bewertungen, Anwesenheit und Fotos gehören zur Klasse und gelten in jedem Raum.
  const RAUM_FELDER = ['reihen', 'spalten', 'plaetze', 'gaenge'];
  const kopie = (o) => JSON.parse(JSON.stringify(o === undefined ? null : o));
  const raumListe = (d) => Object.keys((d && d.raeume) || {});
  const raumName = (d) => (d && d.raeume && d.raeume[d.raum] ? d.raeume[d.raum].name : '');
  function raumMerken(d) { // Sitzplan des aktiven Raums in seinen Eintrag schreiben
    if (!d.raeume || !d.raeume[d.raum]) return;
    for (const f of RAUM_FELDER) d.raeume[d.raum][f] = kopie(d[f] || (f === 'plaetze' || f === 'gaenge' ? {} : d[f]));
  }
  function raumWechseln(d, rid) {
    if (!d.raeume || !d.raeume[rid] || rid === d.raum) return;
    raumMerken(d);
    const r = d.raeume[rid];
    for (const f of RAUM_FELDER) if (r[f] !== undefined && r[f] !== null) d[f] = kopie(r[f]);
    if (!d.plaetze) d.plaetze = {}; if (!d.gaenge) d.gaenge = {};
    d.raum = rid;
  }
  function raumHinzu(d, name, ersterName) { // neuer Raum = Kopie des Sitzplans, der gerade zu sehen ist; danach ist er aktiv
    if (!d.raeume) { const erst = neueId('r'); d.raeume = { [erst]: { name: ersterName || 'Raum 1' } }; d.raum = erst; }
    raumMerken(d);
    const rid = neueId('r'); d.raeume[rid] = { name };
    d.raum = rid; raumMerken(d);
    return rid;
  }
  function raumLoeschen(d, rid) {
    if (!d.raeume || !d.raeume[rid] || raumListe(d).length < 2) return;
    if (rid === d.raum) raumWechseln(d, raumListe(d).find((x) => x !== rid));
    delete d.raeume[rid];
  }
  function klasseAnlegen(name) {
    const id = neueId('k');
    st.klassen[id] = { name: name.trim() || 'Neue Klasse', reihen: 5, spalten: 6, schueler: [], plaetze: {}, protokoll: {}, anwesenheit: {}, gaenge: {} };
    st.klasse = id; return id;
  }
  const klassenSortiert = () => Object.keys(st.klassen).sort((a, b) => st.klassen[a].name.localeCompare(st.klassen[b].name, 'de'));

  // ---------- Zeichnen ----------
  let modus = 'bewerten', gewaehlt = null;
  const rueck = new Map(), RUECK_MAX = 30; // Rückgängig beim Umsetzen: „Klasse|Raum“ → letzte Umsetzungen (seit Stand .36, siehe umsetzen())
  const rueckSchluessel = () => (st.klasse || '') + '|' + ((kd() && kd().raum) || '');
  const plaetzeEl = $('plaetze'), ablageEl = $('ablage'), seite = $('seite');
  // Bearbeitungsstand: eingebettete Perlenkette (bleibt in der Seitenspalte stehen, damit sie nicht bei jedem Zeichnen neu lädt) und die Zahlen je Moodle-Konto
  const standBox = document.createElement('div'); standBox.className = 'stand-box'; standBox.hidden = true;
  // Leiste der Anwesenheit (Datum, Zahlen, Schalter, Knöpfe): seit Stand .30 oben in der angedockten Seitenspalte, damit über dem Sitzplan die Höhe für die Köpfe
  // frei wird (Wunsch 27.11.2026 ~23:50); ist die Seitenspalte nur eingeblendet (schmale Fenster), bleibt sie über dem Sitzplan.
  const anwLeiste = $('anwLeiste'), schmal = window.matchMedia('(max-width: 1000px)');
  if (schmal.addEventListener) schmal.addEventListener('change', () => zeichne());
  // Seit Stand .39 (Wunsch 02.12.2026 ~19:20: „Wenn man das Bild antippt, soll sich nicht der Haken für Anwesenheit erfassen, verändern. Sondern die Einstellungen
  // sollen nun seitlich bei den Details erfolgen.“) wählt das Antippen in „Anwesenheit“ immer nur aus. Der Schalter „Anwesenheit erfassen“ (Stand .30) und die
  // Reihenfolge ? → ✓ → ✕ → 🕘 beim Antippen sind damit entfallen; ein alter Wert st.anwErfassen in den Daten wird nicht mehr beachtet.
  let standDaten = null;

  // Lässt sich ein Foto nicht laden (kein Internet oder Moodle-Anmeldung abgelaufen), stehen dort die Anfangsbuchstaben – nie das blaue Fragezeichen von Safari
  // (seit Stand .34, Meldung 28.11.2026 ~21:10: „Jetzt werden plötzlich keine Bilder mehr angezeigt. Hängt das mit der Internetverbindung zusammen? …“).
  function bildFuellen(b, s) {
    const f = fotos.get(s.id) || s.profilbild;
    const buchstaben = () => { b.textContent = kuerzel(s.name); b.style.background = farbe(s.name); };
    if (!f || (!istBild(f) && MO.fotoOffen.has(s.id))) { buchstaben(); return; } // noch nicht im Arbeitsspeicher: fotosHolen setzt es gleich ein (sonst lüde jedes Foto doppelt)
    const i = new Image(); i.alt = ''; i.onerror = () => { if (i.parentNode === b) buchstaben(); };
    i.src = f; b.replaceChildren(i); b.style.background = 'var(--linie)';
  }
  function bildEl(s) {
    const b = document.createElement('div'); b.className = 'bild'; b.dataset.foto = s.id;
    bildFuellen(b, s);
    return b;
  }
  // Ein nachgeladenes Foto überall einsetzen, ohne alles neu zu zeichnen (Ziehen und Eingaben laufen weiter)
  function fotoAuffrischen(id) {
    const s = finde(id); if (!s) return;
    for (const b of document.querySelectorAll('.bild[data-foto]')) if (b.dataset.foto === id) bildFuellen(b, s);
  }
  // Name auf der Karte (Wunsch 27.11.2026): wahlweise nur der Vorname (st.nurVorname, Menü „Mehr …“). Doppelte Vornamen sind rot; bei ihnen
  // lässt sich der Nachname zuschalten (s.mitNachname, Seitenspalte) – seit Stand .20 für alle mit diesem Vornamen zugleich: Hat einer
  // den Haken, zeigen alle Gleichnamigen den Nachnamen (rot). Vor-/Nachname kommen aus Moodle, sonst gilt das erste Wort.
  const vornameVon = (s) => s.vorname || String(s.name).trim().split(/\s+/)[0] || s.name;
  const nachnameVon = (s) => s.nachname || String(s.name).trim().split(/\s+/).slice(1).join(' ');
  // Gleich gesprochene Namen gelten als doppelt (Wunsch 27.11.2026: „Namen, die gleich ausgesprochen werden, auch als doppelt, wie z.B. Eric und
  // Erik“). Einfache Klangform für deutsche Schreibweisen: Umlaute/Akzente, chr/kr, ck/k, ph/f, th/t, qu/kw, x/ks, c vor e/i/y = z, sonst k,
  // dt/t, tz/ts = z, v/w, y/j/i, stummes h nach Selbstlaut, Doppelbuchstaben, d am Ende = t, ie am Ende = i. Beispiele: Eric = Erik = Erick,
  // Jannik = Yannick, Maja = Maya, Philipp = Filip, Lukas = Lucas, Sarah = Sara, Stephan = Stefan, Mehmed = Mehmet, Marvin = Marwin.
  const klangSpeicher = new Map();
  function klang(n) {
    const roh = String(n || '');
    if (klangSpeicher.has(roh)) return klangSpeicher.get(roh);
    let t = roh.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
      .normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z]/g, '');
    t = t.replace(/^chr/, 'kr').replace(/ck/g, 'k').replace(/ch/g, 'C').replace(/ph/g, 'f').replace(/th/g, 't').replace(/qu/g, 'kw')
      .replace(/x/g, 'ks').replace(/c(?=[eiy])/g, 'z').replace(/c/g, 'k').replace(/dt/g, 't').replace(/t[zs]/g, 'z').replace(/v/g, 'w')
      .replace(/[yj]/g, 'i').replace(/([aeiou])h/g, '$1').replace(/(.)\1+/g, '$1').replace(/d$/, 't').replace(/ie$/, 'i');
    const k = t || roh.toLowerCase(); klangSpeicher.set(roh, k); return k;
  }
  const gleicherVorname = (a, b) => klang(vornameVon(a)) === klang(vornameVon(b));
  const mitNN = (s) => !!s.mitNachname || schueler().some((x) => x.mitNachname && gleicherVorname(x, s));
  const kartenName = (s) => (st.nurVorname ? (mitNN(s) ? (vornameVon(s) + ' ' + nachnameVon(s)).trim() : vornameVon(s)) : s.name);
  const gleicheVornamen = (s) => schueler().filter((x) => x.id !== s.id && gleicherVorname(x, s)).length;
  const nameDoppelt = (s) => !!st.nurVorname && schueler().some((x) => x.id !== s.id && klang(kartenName(x)) === klang(kartenName(s)));
  function karte(s) {
    const k = document.createElement('div'); k.className = 'karte' + (s.id === gewaehlt ? ' gewaehlt' : ''); k.dataset.id = s.id; k.title = s.name;
    const n = document.createElement('div'); n.className = 'name' + (nameDoppelt(s) ? ' doppelt' : '');
    const nt = document.createElement('span'); nt.className = 'name-text'; n.append(nt); // eine Zeile im Namensstreifen unter dem Foto (seit Stand .32)
    if (st.nurVorname && mitNN(s) && nachnameVon(s)) { // Nachname rot (Wunsch 27.11.2026)
      const nn = document.createElement('span'); nn.className = 'nn'; nn.textContent = nachnameVon(s); nt.append(vornameVon(s) + ' ', nn);
    } else nt.textContent = kartenName(s);
    const heute = eintraege(s.id, 'heute'), a = anwHeute(s.id);
    k.classList.add('anw-' + (a ? a.s : 'offen'));
    // Punkt = Anwesenheit (grau offen, grün da, orange später, rot fehlt); blauer Haken = heute bewertet (Wunsch 27.11.2026)
    const p = document.createElement('div');
    p.className = 'punkt' + ((a && a.s === 'weg') || (!a && heute.some((e) => e.abw)) ? ' abwesend' : a && a.s === 'spaet' ? ' spaet' : a && a.s === 'da' ? ' da' : '');
    if (heute.some((e) => !e.abw)) { const h = document.createElement('div'); h.className = 'haken'; h.textContent = '✓'; k.append(h); }
    const no = document.createElement('div'); const nv = noteVon(s.id, 'hj').note;
    no.className = 'note' + (nv === null ? '' : ' da'); no.textContent = nv === null ? '' : komma(nv);
    const an = document.createElement('div'); an.className = 'anw';
    an.textContent = !a ? '?' : a.s === 'da' ? '✓' : a.s === 'weg' ? '✕' : anwKurz(a);
    an.title = (a && a.s === 'spaet' ? anwText(a) + ' – ' : '') + 'tippen: in den Details einstellen';
    // Bearbeitungsstand (nur im Reiter „Bearbeitungsstand“ sichtbar): erledigte Perlen / alle Perlen der Teilstrecke, orange = hängt
    const sz = document.createElement('div'); sz.className = 'st-zahl';
    const sd = standDaten && s.mid ? standDaten.get(Number(s.mid)) : null;
    if (sd) { sz.textContent = sd.erledigt + '/' + standDaten.perlen; sz.classList.add('z-' + sd.zustand); sz.title = sd.erledigt + ' von ' + standDaten.perlen + ' Perlen erledigt'; }
    else sz.textContent = s.mid && !standDaten && (standLaedt || !standKlasse) ? '…' : '–'; // „…“ nur, solange noch gelesen wird (bis Stand .49 blieb es auch nach einem Fehler stehen)
    const hs = sd && heatSpanne(); // Heatmap am Foto (nur im Reiter „Bearbeitungsstand“ sichtbar, siehe heatSpanne)
    if (hs) { k.classList.add('heat'); k.style.setProperty('--heat', heatFarbe(sd.erledigt, hs)); }
    k.append(bildEl(s), n, p, no, an, sz);
    // Schalter „heute“ (Stand .50): wann zuletzt eine Aufgabe geschafft – nur im Reiter „Bearbeitungsstand“ und nur mit „Noten zeigen“ (am Beamer verborgen)
    if (sd && standHeuteAn()) { const ht = document.createElement('div'); ht.className = 'st-heute'; ht.dataset.uid = String(Number(s.mid)); heuteFuellen(ht, sd); k.append(ht); }
    // Zahl der Tage mit Fehlzeit oben links (nur in „Anwesenheit“, seit Stand .29); rot = ganze Stunden dabei, orange = nur minutenweise
    if (modus === 'anwesenheit') {
      const f = fehlzeiten(s.id);
      if (f.tage) { const fz = document.createElement('div'); fz.className = 'fz' + (f.ganz.length ? '' : ' nur-minuten'); fz.textContent = f.tage + '×';
        fz.title = 'An ' + f.tage + (f.tage === 1 ? ' Tag' : ' Tagen') + ' gefehlt (ganze Stunden: ' + f.ganz.length + '×, minutenweise: ' + f.teil.length + '×) – tippen: Details'; k.append(fz); }
    }
    return k;
  }

  function zeichneKlassenwahl() {
    const sel = $('klasse'); sel.innerHTML = '';
    const ids = klassenSortiert();
    if (!ids.length) { const o = document.createElement('option'); o.textContent = '–'; sel.append(o); sel.disabled = true; return; }
    sel.disabled = false;
    for (const id of ids) { const o = document.createElement('option'); o.value = id; o.textContent = st.klassen[id].name; sel.append(o); }
    sel.value = st.klasse;
    zeichneRaumwahl();
  }
  // Raumwahl hinter der Klassenwahl, sobald die Klasse mindestens zwei Räume hat (Wunsch 27.11.2026: „Wenn für eine Klasse mehrere Räume
  // bestehen, dann sollte hinter der Klasse, nach der Klassenwahl auch dann die Raumwahl möglich sein.“). Letzter Eintrag öffnet den Raum-Dialog.
  function zeichneRaumwahl() {
    const d = kd(), lab = $('raumWahlLabel'), sel = $('raumWahl'), ids = raumListe(d);
    lab.hidden = !d || ids.length < 2; document.body.classList.toggle('mit-raumwahl', !lab.hidden);
    if (lab.hidden) return;
    sel.innerHTML = '';
    for (const rid of ids) { const o = document.createElement('option'); o.value = rid; o.textContent = d.raeume[rid].name; sel.append(o); }
    const v = document.createElement('option'); v.value = '__raeume'; v.textContent = 'Räume …'; sel.append(v);
    sel.value = d.raum;
  }

  function zeichne() {
    nachruesten();
    zeichneKlassenwahl();
    const d = kd();
    rueckStand();
    $('start').hidden = !!d; $('sitzplan').hidden = !d;
    if (!d) { gewaehlt = null; document.body.classList.remove('seite-offen'); zeichneSeite(); zeichneFuss(); einpassen(); return; }
    $('reihen').value = d.reihen; $('spalten').value = d.spalten;
    for (const b of document.querySelectorAll('.stufe button[data-feld]')) { const f = $(b.dataset.feld), v = Number(f.value); b.disabled = Number(b.dataset.schritt) < 0 ? v <= Number(f.min) : v >= Number(f.max); }
    const rk = $('raumKnopf'), rn = raumName(d); // Raumknopf an der Tafel: „+ Raum“ oder der Name des Raums
    rk.textContent = rn ? rn + ' ▾' : '+ Raum'; rk.title = rn ? 'Raum „' + rn + '“ – tippen: Raum wechseln, hinzufügen, umbenennen' : 'Einen eigenen Sitzplan für einen weiteren Raum anlegen';
    // Jede Tischreihe hat ihre eigene Aufteilung: Zwischen zwei Tischen liegt ein breiter Durchgang nur dort, wo in DIESER Reihe ein
    // Gangstück eingetragen ist; sonst der normale schmale Abstand. Ein kleiner Versatz zwischen den Reihen ist gewollt (Wunsch
    // 27.11.2026). Gangstücke: 's<c>:<r>' = zwischen Platz c und c+1 in Reihe r; 'r<r>:<c>' = zwischen Reihe r und r+1 bei Platz c.
    // Sicht des Lehrers: Reihe 1 (vorn, an der Tafel) unten.
    const ga = gaengeVon(d);
    const spur = (gang) => (gang ? 'var(--gang-breit)' : modus === 'bearbeiten' ? 'var(--gang-tippen)' : 'var(--gang-schmal)');
    const vorlage = (r) => { const t = []; for (let c = 1; c <= d.spalten; c++) { t.push('var(--platz-b)'); if (c < d.spalten) t.push(spur(ga['s' + c + ':' + r])); } return t.join(' '); };
    plaetzeEl.style.gridTemplateColumns = ''; plaetzeEl.style.gridTemplateRows = '';
    plaetzeEl.innerHTML = '';
    for (const p of Object.keys(d.plaetze)) {
      const [r, c] = p.slice(1).split('p').map(Number);
      if (r > d.reihen || c > d.spalten || !finde(d.plaetze[p])) delete d.plaetze[p];
    }
    // Ganz leere hintere Reihen nur in „Sitzplan bearbeiten“ zeigen (seit Stand .28, Wunsch 27.11.2026 abends: „… dann gibt es noch einen großen grauen
    // Streifen über dem Kopf, der unnötig ist.“) – sonst lagen sie als graue Fläche über den Köpfen und nahmen den Fotos die Höhe. Vordere und mittlere
    // leere Reihen bleiben (Abstand zur Tafel, Lage im Raum).
    let hinten = d.reihen;
    if (modus !== 'bearbeiten') while (hinten > 1 && ![...Array(d.spalten)].some((_, i) => d.plaetze['r' + hinten + 'p' + (i + 1)])) hinten--;
    for (let r = hinten; r >= 1; r--) {
      const re = document.createElement('div'); re.className = 'reihe'; re.style.gridTemplateColumns = vorlage(r);
      for (let c = 1; c <= d.spalten; c++) {
        const id = 'r' + r + 'p' + c, el = document.createElement('div'); el.className = 'platz'; el.dataset.platz = id; el.style.gridColumn = String(2 * c - 1);
        const nr = document.createElement('span'); nr.className = 'nr'; nr.textContent = r + '.' + c; el.append(nr);
        const sid = d.plaetze[id]; if (sid && finde(sid)) el.append(karte(finde(sid)));
        re.append(el);
        if (c < d.spalten) { const k = 's' + c + ':' + r; re.append(gangEl(k, !!ga[k], String(2 * c), 'zwischen Platz ' + r + '.' + c + ' und ' + r + '.' + (c + 1))); }
      }
      plaetzeEl.append(re);
      if (r === 1) break;
      // Abstand zur Reihe davor (r-1, näher an der Tafel); breit, sobald dort irgendwo ein Gangstück liegt
      const v = r - 1, zg = document.createElement('div'); zg.className = 'reihen-gang'; zg.style.gridTemplateColumns = vorlage(v);
      // Reihenabstand: breit bei Durchgang, sonst kleiner fester Abstand (nebeneinander stehen die Tische dagegen ohne Abstand)
      const rg = Object.keys(ga).some((k) => k.startsWith('r' + v + ':'));
      zg.style.height = rg ? 'var(--gang-breit)' : modus === 'bearbeiten' ? 'var(--gang-tippen)' : 'var(--reihe-abstand)';
      for (let c = 1; c <= d.spalten; c++) {
        const k = 'r' + v + ':' + c; zg.append(gangEl(k, !!ga[k], String(2 * c - 1), 'zwischen Platz ' + v + '.' + c + ' und ' + r + '.' + c));
        if (c < d.spalten) {
          const n = ['s' + c + ':' + v, 's' + c + ':' + r, 'r' + v + ':' + c, 'r' + v + ':' + (c + 1)].filter((x) => ga[x]).length;
          const x = document.createElement('div'); x.className = 'gang kreuz' + (n >= 2 ? ' an' : ''); x.style.gridColumn = String(2 * c); zg.append(x);
        }
      }
      plaetzeEl.append(zg);
    }
    ablageEl.innerHTML = '';
    const frei = schueler().filter((s) => !platzVon(s.id)).sort((a, b) => a.name.localeCompare(b.name, 'de'));
    frei.forEach((s) => ablageEl.append(karte(s)));
    $('ablageTitel').textContent = 'Noch ohne Platz (' + frei.length + ') – hierher ziehen nimmt eine Karte vom Platz · zwischen zwei Tische tippen: Durchgang ein/aus';
    if (gewaehlt && !finde(gewaehlt)) gewaehlt = null;
    document.body.classList.toggle('seite-offen', !!gewaehlt);
    zeichneSeite(); zeichneFuss(); einpassen(); sichern();
    if (standFrei && modus !== 'stand') standSpaeter(d); // Vorladen (Stand .50/.51): den Stand der offenen Klasse im Hintergrund holen, sobald sie 8 s offen bleibt
  }

  // ---------- Sitzplan in die Höhe einpassen (iPad-Test 27.11.2026) ----------
  // Auf dem iPad quer (und am Notebook) ist der Raum niedriger als ein Sitzplan mit 120 Pixel hohen Plätzen: vorderste Reihe und Tafel
  // lagen unter dem Bildschirmrand. Passt er nicht, rückt alles enger zusammen und die Bilder werden kleiner, bis die Tafel zu sehen ist.
  // Gerechnet wird nur, wenn sich Größe, Klasse, Reihen, Plätze, Durchgänge oder Betriebsart geändert haben.
  let passSchluessel = '';
  // Grundformat für alle Anzeigen seit Stand .32 (Wunsch 28.11.2026 ~09:20, Skizze des Lehrers: Foto 175 × 211, Namensstreifen 28 darunter): Foto 5 : 6 (Breite : Höhe),
  // darunter der Namensstreifen mit 16 % der Breite – der Tisch ist 25 : 34; je nach Bildschirm größer oder kleiner. Davor: .31 4 : 5 mit dem Namen auf dem Foto, .30 quadratisch.
  // Seit Stand .33 (Wunsch 28.11.2026 ~13:10: „Es soll immer der volle Bereich dann dargestellt sein …“) wachsen die Tische bis an Breite UND Höhe des Raums;
  // TISCH_MAX ist nur noch eine Notbremse für sehr kleine Klassen (vorher 176 px – im Vollbild blieb unter der Tafel ein großer leerer Bereich).
  const FOTO_FORMAT = 5 / 6, STREIFEN = 0.16, TISCH_FORMAT = 1 / (1 / FOTO_FORMAT + STREIFEN), TISCH_MAX = 400; // Breite/Höhe; größte Tischhöhe in px (≈ 294 px breit)
  function einpassen() { tischGroesse(); namenEinpassen(); }
  // Zu lange Namen werden im Streifen kleiner (bis auf drei Viertel, nie unter 8 px), erst dann „…“. Läuft nach jedem Zeichnen und jeder Größenänderung: erst alle
  // zurücksetzen, dann alle messen, dann alle setzen (sonst rechnet der Browser bei jeder Karte das ganze Layout neu).
  function namenEinpassen() {
    const t = [...document.querySelectorAll('.karte .name-text')];
    for (const e of t) e.style.fontSize = '';
    const mass = t.map((e) => ({ e, voll: e.scrollWidth, platz: e.parentNode.clientWidth - 8, gr: parseFloat(getComputedStyle(e.parentNode).fontSize) }));
    for (const m of mass) if (m.voll > m.platz + 0.5 && m.platz > 0) m.e.style.fontSize = Math.max(Math.min(8, m.gr), m.gr * Math.max(0.75, m.platz / m.voll)).toFixed(1) + 'px';
  }
  function tischGroesse() {
    const raum = $('raum'), tafel = raum.querySelector('.tafel'), d = kd(), p = plaetzeEl.style;
    if (!d) { passSchluessel = ''; p.removeProperty('--platz-h'); p.removeProperty('--bild-max'); document.body.classList.remove('eng'); return; }
    const schluessel = [raum.clientWidth, raum.clientHeight, st.klasse, d.raum || '', d.reihen, plaetzeEl.querySelectorAll('.reihe').length, d.spalten, d.schueler.length, modus, JSON.stringify(d.gaenge || {})].join('|');
    if (schluessel === passSchluessel) return;
    passSchluessel = schluessel;
    p.removeProperty('--platz-h'); p.removeProperty('--bild-max'); document.body.classList.remove('eng');
    // Tische im festen Format (seit Stand .30/.31, Zuschnitt = Tisch auf iPad und PC): zuerst so groß, dass eine Reihe samt Durchgängen in die Breite passt (höchstens
    // TISCH_MAX), dann – wenn der Sitzplan nicht in die Höhe passt – enger und kleiner. Vorher höchstens 120 px hoch und bis 4 : 3 breit, je nach Bildschirm.
    const wurzel = getComputedStyle(document.documentElement), px = (n) => parseFloat(wurzel.getPropertyValue(n)) || 0, ga = gaengeVon(d);
    let gangMax = 0;
    for (let r = 1; r <= d.reihen; r++) {
      let g = 0; for (let c = 1; c < d.spalten; c++) g += ga['s' + c + ':' + r] ? px('--gang-breit') : modus === 'bearbeiten' ? px('--gang-tippen') : px('--gang-schmal');
      gangMax = Math.max(gangMax, g);
    }
    const rand = parseFloat(getComputedStyle(plaetzeEl).getPropertyValue('--platz-rand')) || 0; // Ränder von Platz und Karte (app.css): das Foto innen bleibt genau 5 : 6
    let h = Math.max(56, Math.min(TISCH_MAX, Math.floor(((plaetzeEl.clientWidth - gangMax) / Math.max(1, d.spalten) - rand) / TISCH_FORMAT + rand)));
    p.setProperty('--platz-h', h + 'px');
    const imRaum = (y) => y - raum.getBoundingClientRect().top + raum.scrollTop;
    const nutzbar = () => raum.clientHeight - parseFloat(getComputedStyle(raum).paddingBottom);
    const reihen = Math.max(1, plaetzeEl.querySelectorAll('.reihe').length);
    // Höhe je Reihe, die der Raum hergibt: vom oberen Rand des Sitzplans bis über die Tafel. Zum Messen steht der Sitzplan direkt unter der Leiste
    // (sonst schiebt margin-top: auto aus app.css ihn schon nach unten und die Rechnung ginge von dort aus).
    const proReihe = () => {
      const tafelH = tafel.getBoundingClientRect().height + parseFloat(getComputedStyle(tafel).marginTop);
      const gaenge = [...plaetzeEl.querySelectorAll('.reihen-gang')].reduce((s, e) => s + e.getBoundingClientRect().height, 0);
      return Math.floor((nutzbar() - imRaum(plaetzeEl.getBoundingClientRect().top) - tafelH - gaenge) / reihen);
    };
    plaetzeEl.style.marginTop = '0px';
    let hoehe = proReihe();
    if (hoehe < h) { document.body.classList.add('eng'); hoehe = proReihe(); } // passt nicht in die Höhe: erst enger zusammenrücken, dann kleiner
    h = Math.max(56, Math.min(h, hoehe)); p.setProperty('--platz-h', h + 'px');
    plaetzeEl.style.marginTop = '';
  }
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => einpassen()).observe($('raum'));
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => namenEinpassen()); // Schrift geladen: Namen neu messen

  // Durchgänge je Klasse: { 's<c>:<r>': true } = zwischen Platz c und c+1 in Reihe r; { 'r<r>:<c>': true } = zwischen Reihe r und r+1 bei Platz c.
  function gaengeVon(d) {
    if (!d.gaenge) d.gaenge = {};
    for (const c of d.gangSpalten || []) for (let r = 1; r <= d.reihen; r++) d.gaenge['s' + c + ':' + r] = true; // Form vom Vormittag übernehmen
    for (const r of d.gangReihen || []) for (let c = 1; c <= d.spalten; c++) d.gaenge['r' + r + ':' + c] = true;
    delete d.gangSpalten; delete d.gangReihen;
    for (const k of Object.keys(d.gaenge)) {
      const m = /^([sr])(\d+):(\d+)$/.exec(k), a = m ? Number(m[2]) : 0, b = m ? Number(m[3]) : 0;
      const gilt = m && (m[1] === 's' ? a < d.spalten && b <= d.reihen : a < d.reihen && b <= d.spalten);
      if (!gilt) delete d.gaenge[k];
    }
    return d.gaenge;
  }
  // Streifenstück zwischen zwei Tischen; in „Sitzplan bearbeiten“ schaltet Antippen genau dieses Stück als Durchgang ein oder aus.
  function gangEl(schluessel, an, spalte, wo) {
    const g = document.createElement('div'); g.className = 'gang gang-' + schluessel[0] + (an ? ' an' : '');
    g.style.gridColumn = spalte; g.dataset.gang = schluessel;
    g.title = (an ? 'Durchgang entfernen: ' : 'Durchgang: ') + wo;
    return g;
  }
  plaetzeEl.addEventListener('click', (e) => {
    const g = e.target.closest('.gang[data-gang]'); if (!g || modus !== 'bearbeiten') return;
    const ga = gaengeVon(kd()), k = g.dataset.gang; if (ga[k]) delete ga[k]; else ga[k] = true;
    zeichne();
  });

  function zeichneFuss() {
    const heute = schueler().filter((s) => eintraege(s.id, 'heute').some((e) => e.w)).length;
    $('heuteZahl').textContent = kd() ? 'Heute bewertet: ' + heute + ' von ' + schueler().length : '';
    const tg = anwTag(kd()), zahl = { da: 0, spaet: 0, weg: 0 };
    for (const s of schueler()) { const e = tg[s.id]; if (e) zahl[e.s]++; }
    const offen = schueler().length - zahl.da - zahl.spaet - zahl.weg;
    // Zwei Fassungen: lang, und kurz mit den Zeichen der Karten, wenn der Platz knapp ist (body.eng, iPad-Test 27.11.2026)
    $('anwText').textContent = '';
    if (kd()) {
      const lang = document.createElement('span'), kurz = document.createElement('span');
      lang.className = 'anw-lang'; lang.textContent = zahl.da + ' anwesend · ' + zahl.spaet + ' zeitweise weg · ' + zahl.weg + ' fehlen · ' + offen + ' offen';
      kurz.className = 'anw-kurz'; kurz.textContent = '✓ ' + zahl.da + ' · 🕘 ' + zahl.spaet + ' · ✕ ' + zahl.weg + ' · ? ' + offen;
      $('anwText').append(lang, kurz);
    }
    $('anwDatum').textContent = new Date(anwTk() + 'T12:00').toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
    // Tag wählen (seit Stand .37): ‹ › = voriger/nächster Unterrichtstag dieser Klasse, „Heute“ zurück; vergangener Tag = gelb, nur ansehen bis zum Haken
    const verg = anwVergangen();
    $('anwTagZurueck').disabled = !anwNachbar(-1); $('anwTagVor').disabled = !anwNachbar(1); $('anwTagHeute').hidden = !verg;
    $('anwTagAendernL').hidden = !verg; $('anwTagAendern').checked = verg && anwFrei === anwTk();
    document.body.classList.toggle('anw-vergangen', verg); document.body.classList.toggle('anw-gesperrt', anwGesperrt());
    const hatDaten = Object.values(st.klassen).some((k) => Object.values(k.protokoll).some((l) => l.length));
    const h = $('sicherungHinweis'); h.className = ''; h.textContent = '';
    if (hatDaten && !IN_MOODLE) { // in der Moodle-Fassung liegen die Daten schon in Moodle, eine Sicherungsdatei gibt es dort nicht
      const tage = st.letzteSicherung ? Math.floor((Date.now() - st.letzteSicherung) / 864e5) : null;
      if (tage === null || tage >= 7) { h.className = 'warn'; h.textContent = '⚠ Letzte Sicherung: ' + (tage === null ? 'noch nie' : 'vor ' + tage + ' Tagen') + ' (Mehr … › Sicherung speichern)'; }
      else h.textContent = 'Letzte Sicherung: ' + new Date(st.letzteSicherung).toLocaleDateString('de-DE');
    }
    $('stand').textContent = 'Stand ' + STAND + (offlineBereit ? ' · offline bereit ✓' : '');
  }

  let offlineBereit = false; // zuletzt gemessen in offlineZeigen – damit „offline bereit ✓“ beim Zeichnen nicht kurz verschwindet
  const notenZeigen = () => document.body.classList.contains('noten-zeigen');
  const offeneKriterien = new Set(); // aufgeklappte Eintragslisten „<Schüler>:<Kriterium>“ (nur in dieser Sitzung)
  // Seitenspalte in „Anwesenheit“ (seit Stand .29, Wunsch 27.11.2026 abends: „Im Prinzip sieht man bei der Anzeige Bewerten und Stand die Gesichter besser wie bei
  // Anwesenheit. Das liegt daran, dass natürlich ein Gesicht ein Hochkantformat hat … Ich glaube, wir können bei Anwesenheit eben auch die Details lassen und bei
  // Anwesenheit sieht man dann einfach jeweils die Fehlzeiten der Vergangenheit.“ – hebt „Seitenspalte nur in Bewerten“ von Stand .22 für „Anwesenheit“ auf).
  // Inhalt: Foto und Name, Anwesenheit heute mit Uhrzeiten, Fehlzeiten bisher in zwei Zeilen (ganze Stunden / minutenweise).
  function zeichneAnwSeite(s) {
    if (!s) { seite.insertAdjacentHTML('beforeend', '<div class="leer">' + (!kd() ? '' : anwGesperrt() ? 'Ein Gesicht antippen:<br>hier sehen, ob er an diesem Tag da war,<br>und seine Fehlzeiten.<br><br>Nachtragen oder korrigieren:<br>oben „an diesem Tag ändern“.'
      : 'Ein Gesicht antippen:<br>hier anwesend oder abwesend einstellen<br>und die Fehlzeiten sehen.') + '</div>'); return; }
    // Name oben, darunter links das Foto groß (seit Stand .39, Wunsch 02.12.2026: „… das Bild wird in den Details etwas größer dargestellt, damit man das Gesicht
    // gut sieht.“), rechts daneben die drei Knöpfe – immer an derselben Stelle, damit man beim Erfassen nicht suchen muss
    const kopf = document.createElement('div'); kopf.className = 'kopf';
    const h = document.createElement('h2'); h.textContent = s.name;
    const tagZ = document.createElement('span'); tagZ.className = 'leise anw-kopf-tag'; tagZ.textContent = anwVergangen() ? tagText(anwTk()) : 'heute';
    const zu = document.createElement('button'); zu.className = 'zu'; zu.textContent = '✕'; zu.title = 'Schließen';
    zu.addEventListener('click', () => { gewaehlt = null; zeichne(); });
    kopf.append(h, tagZ, zu);
    const b = bildEl(s);
    const gross = document.createElement('div'); gross.className = 'anw-gross'; gross.append(b, ...anwDetails(s));
    seite.append(kopf, gross, fehlBox(s.id));
  }
  function zeichneSeite() {
    if (zeitStellt) return;
    for (const c of [...seite.children]) if (c !== standBox && c !== anwLeiste) c.remove(); // die eingebettete Perlenkette bleibt stehen (sonst lädt sie jedes Mal neu)
    if (standBox.parentNode !== seite) seite.append(standBox);
    standBox.hidden = modus !== 'stand' || !kd();
    const s = gewaehlt && finde(gewaehlt);
    if (modus === 'anwesenheit' && !schmal.matches) { if (seite.firstChild !== anwLeiste) seite.prepend(anwLeiste); }
    else if (anwLeiste.parentNode !== plaetzeEl.parentNode) plaetzeEl.parentNode.insertBefore(anwLeiste, plaetzeEl);
    anwLeiste.classList.toggle('mit-auswahl', !!s);
    if (modus === 'stand') { zeichneStandSeite(s); return; }
    if (modus === 'anwesenheit') { zeichneAnwSeite(s); return; }
    if (!s) { // Stand .52: von hier aus auch der Wochenkalender der Klasse
      seite.insertAdjacentHTML('afterbegin', '<div class="leer">' + (kd() ? 'Ein Gesicht antippen,<br>um schnell zu bewerten.<br><button type="button" data-aktion="wochen" class="wk-oeffnen">📅 Bewertungen nach Wochen …</button>' : '') + '</div>'); return;
    }
    const nv = noteVon(s.id, 'hj');
    const kopf = document.createElement('div'); kopf.className = 'kopf';
    const b = bildEl(s);
    const h = document.createElement('h2'); h.textContent = s.name;
    const g = document.createElement('div'); g.className = 'gesamt';
    // Halbjahr in einer eigenen kleinen Zeile: in einer Zeile mit „Projektkompetenz“ brachen Beschriftung und Schülername um (Prüfung 05.12.2026)
    g.innerHTML = '<span class="leise">Projektkompetenz</span><span class="leise hj"></span><b></b>';
    g.querySelector('.hj').textContent = ((hjSchl(Date.now()) % 2) + 1) + '.\u00a0Halbjahr';
    g.querySelector('b').textContent = notenZeigen() ? (nv.note === null ? '–' : komma(nv.note)) : '•••';
    const zu = document.createElement('button'); zu.className = 'zu'; zu.textContent = '✕'; zu.title = 'Schließen';
    zu.addEventListener('click', () => { gewaehlt = null; zeichne(); });
    kopf.append(b, h, g, zu); seite.append(kopf);
    const az = ansichtKnoepfe(s); if (az) seite.append(az);
    // Aktueller Auftrag aus dem Bearbeitungsstand (Stand .50, Vorschlag 12): bleibt leer und unsichtbar, bis der Stand der Klasse gelesen ist
    const al = document.createElement('label'); al.className = 'schalter auftrag-zeile'; al.dataset.sid = s.id; auftragFuellen(al, s); seite.append(al);
    if (st.nurVorname && gleicheVornamen(s)) {
      const l = document.createElement('label'); l.className = 'schalter nachname-zeigen' + (nameDoppelt(s) ? ' doppelt' : '');
      const c = document.createElement('input'); c.type = 'checkbox'; c.checked = mitNN(s);
      // gilt für alle mit diesem Vornamen (Wunsch 27.11.2026: „erscheint nur bei einem der doppelten Namen“)
      const gleich = (x) => gleicherVorname(x, s);
      c.addEventListener('change', () => { for (const x of schueler()) if (gleich(x)) { if (c.checked) x.mitNachname = true; else delete x.mitNachname; } zeichne(); });
      // Schreibweisen nennen, wenn sie sich unterscheiden (Eric, Erik): „klingen gleich“
      const formen = [...new Set(schueler().filter(gleich).map((x) => vornameVon(x)))];
      l.append(c, (formen.length > 1 ? ' „' + formen.join('“ und „') + '“ klingen gleich (' : ' Den Vornamen „' + vornameVon(s) + '“ gibt es ') + (gleicheVornamen(s) + 1) + '×' + (formen.length > 1 ? ')' : '') + ' – bei allen den Nachnamen auf der Karte zeigen (rot)');
      seite.append(l);
    }

    for (const k of st.kriterien) {
      if (k.aus) continue; // ausgeblendet: nicht mehr zum Bewerten, vorhandene Bewertungen zählen weiter (Protokoll, Note)
      const z = document.createElement('div'); z.className = 'kriterium';
      const t = document.createElement('div'); const je = nv.je[k.id];
      t.innerHTML = '<div class="kn"></div>';
      t.querySelector('.kn').textContent = k.name + (k.gewicht !== 1 ? ' (×' + k.gewicht + ')' : '');
      // Einträge je Kriterium aufklappen: Zeit, Wert, Bemerkung, löschen (Wunsch 27.11.2026)
      const liste = (kd().protokoll[s.id] || []).filter((e) => e.k === k.id && e.w);
      const schl = s.id + ':' + k.id, offen = liste.length > 0 && offeneKriterien.has(schl);
      let ks;
      if (liste.length) {
        ks = document.createElement('button'); ks.type = 'button'; ks.className = 'ks ks-knopf';
        // Zahl und Ø aus demselben Halbjahr; ältere Einträge getrennt nennen – die aufgeklappte Liste zeigt weiter alle (dort wird auch gelöscht)
        const nHj = je ? je.n : 0, aelter = liste.filter((e) => hjSchl(e.zeit) < hjSchl(Date.now())).length;
        ks.textContent = (offen ? '▾ ' : '▸ ') + nHj + (nHj === 1 ? ' Eintrag' : ' Einträge') + (aelter ? ' (+' + aelter + ' ältere)' : '') + (je && notenZeigen() ? ' · Ø ' + komma(je.m) : '');
        ks.addEventListener('click', () => { if (offen) offeneKriterien.delete(schl); else offeneKriterien.add(schl); zeichneSeite(); });
      } else { ks = document.createElement('div'); ks.className = 'ks'; ks.textContent = 'noch nichts'; }
      t.append(ks);
      const w = document.createElement('div'); w.className = 'werte';
      for (const x of ['++', '+', 'o', '-', '--']) {
        const bt = document.createElement('button'); bt.className = 'wert'; bt.dataset.w = x; bt.textContent = ZEIG(x); bt.title = k.name + ': ' + ZEIG(x);
        // Steht etwas im Bemerkungsfeld, gehört es zu diesem Tipp (Wunsch 27.11.2026)
        bt.addEventListener('click', () => { const b = seite.querySelector('input.bemerkung'), v = b ? b.value.trim() : '', h = seite.querySelector('input.fuer-schueler');
          eintragen(v ? Object.assign({ k: k.id, w: x, text: v }, h && h.checked ? { sichtbar: true } : {}) : { k: k.id, w: x }); });
        w.append(bt);
      }
      z.append(t, w);
      if (offen) {
        const kl = document.createElement('div'); kl.className = 'k-liste';
        for (const e of liste.slice().reverse()) {
          const r = document.createElement('div'); r.className = 'k-eintrag';
          const zt = document.createElement('span'); zt.className = 'zeit';
          zt.textContent = new Date(e.zeit).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
          const m = document.createElement('span'); m.className = 'marke'; m.style.background = WFARBE[e.w]; m.textContent = ZEIG(e.w);
          const tx = document.createElement('span'); tx.className = 'k-text'; tx.textContent = e.text || '';
          if (e.auftrag) { const ba = document.createElement('span'); ba.className = 'bei-auftrag'; ba.textContent = (e.text ? ' · ' : '') + 'bei „' + e.auftrag + '“'; tx.append(ba); }
          if (e.text && e.sichtbar) { const a = document.createElement('span'); a.className = 'fs-marke'; a.textContent = '👁'; a.title = 'Diese Bemerkung sieht der Schüler in der Rückmeldung'; tx.append(' ', a); }
          const x = document.createElement('button'); x.type = 'button'; x.textContent = '✕'; x.title = 'Eintrag löschen';
          x.addEventListener('click', () => {
            if (!confirm('Eintrag löschen?\n' + ZEIG(e.w) + ' ' + k.name + ' vom ' + zt.textContent + (e.text ? '\n„' + e.text + '“' : ''))) return;
            const l = kd().protokoll[s.id] || [], i = l.indexOf(e); if (i >= 0) l.splice(i, 1); zeichne();
          });
          r.append(zt, m, tx, x); kl.append(r);
        }
        z.append(kl);
      }
      seite.append(z);
    }
    const ka = document.createElement('button'); ka.type = 'button'; ka.className = 'krit-aendern'; ka.textContent = '✎ Kriterien ändern …'; ka.addEventListener('click', kriterienOeffnen); seite.append(ka);
    const zb = document.createElement('div'); zb.className = 'zeile';
    zb.innerHTML = '<input type="text" class="bemerkung" placeholder="Bemerkung – kommt an den nächsten Tipp oder mit „Notieren“ allein" enterkeyhint="done"><button>Notieren</button>';
    const inp = zb.querySelector('input');
    // Bemerkungen kommen nur mit Häkchen in die Rückmeldung, die der Schüler in Moodle liest (Stand .48; Analyse 05.12.2026 Vorschlag 3, Lehrer 21:37: „Entschieden: nur mit
    // Häkchen“ – passt zu „Auffälliges nur dem Lehrer“). Ohne Häkchen bleibt die Bemerkung in der App. Das Häkchen gilt nur für die nächste Bemerkung (danach wieder leer).
    const fsL = document.createElement('label'); fsL.className = 'schalter fuer-schueler'; fsL.title = 'Angehakt: Die Bemerkung steht in der Rückmeldung, die der Schüler in Moodle liest. Sonst bleibt sie nur in der App.';
    fsL.innerHTML = '<input type="checkbox" class="fuer-schueler"> 👁 für den Schüler sichtbar';
    const notiere = () => { const v = inp.value.trim(); if (v) eintragen(Object.assign({ text: v }, fsL.querySelector('input').checked ? { sichtbar: true } : {})); };
    zb.querySelector('button').addEventListener('click', notiere);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') notiere(); });
    seite.append(zb, fsL);
    // Anwesenheit und Foto stehen nicht mehr in „Bewerten“ (Stand .42, Wunsch 02.12.2026 ~23:03: „… die Funktion Foto aufnehmen in den Sitzplan, in den Tab vom Sitzplan
    // verschieben … und heute anwesend, zeitweise abwesend und abwesend gibt es bei Bewerten, da sollte es nur im Tab. Anwesenheit erscheinen.“)
    const z2 = document.createElement('div'); z2.className = 'zeile';
    const rk = document.createElement('button'); rk.textContent = '↶ Letzten Eintrag zurück'; rk.disabled = !(kd().protokoll[s.id] || []).length;
    rk.addEventListener('click', () => { const l = kd().protokoll[s.id]; if (l && l.length) l.pop(); zeichne(); });
    const en = document.createElement('button'); en.className = 'gefahr entfernen'; en.textContent = 'Aus der Klasse entfernen …';
    en.title = s.name + ' samt Bewertungen, Anwesenheit und Foto aus der Klasse nehmen'; en.addEventListener('click', () => schuelerEntfernen(s));
    z2.append(rk, en); seite.append(z2);
    // Zeitleiste (Stand .52): je Woche des Halbjahres eine Säule; darunter das Protokoll dieses Halbjahres bzw. der angetippten Woche, nach Tagen gegliedert
    const zlD = zeitleisteDaten(s); seite.append(zeitleiste(s, zlD));
    const pr = document.createElement('div'); pr.className = 'protokoll';
    if (zlD.woche) pr.append(zeitleisteWocheKopf(zlD));
    const l = zlD.liste;
    if (!l.length) pr.insertAdjacentHTML('beforeend', '<span class="leise">' + (zlD.woche ? 'In dieser Woche keine Einträge.' : (kd().protokoll[s.id] || []).length ? 'In diesem Halbjahr noch keine Einträge.' : 'Protokoll: noch keine Einträge.') + '</span>');
    let vorTag = '';
    for (const e of l) {
      if (tag(e.zeit) !== vorTag) {
        vorTag = tag(e.zeit); const h = document.createElement('div'); h.className = 'p-tag';
        h.textContent = new Date(e.zeit).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }); pr.append(h);
      }
      const d = document.createElement('div');
      const zeit = document.createElement('span'); zeit.className = 'zeit';
      zeit.textContent = uhrzeit(new Date(e.zeit));
      const inh = document.createElement('span');
      if (e.w) { const m = document.createElement('span'); m.className = 'marke'; m.style.background = WFARBE[e.w]; m.textContent = ZEIG(e.w); inh.append(m, ' ' + ((st.kriterien.find((k) => k.id === e.k) || {}).name || '(Kriterium entfernt)') + (e.text ? ' – ' + e.text : '')); }
      else inh.textContent = (e.abw ? '⦸ ' : '✎ ') + e.text;
      if (e.auftrag) { const ba = document.createElement('span'); ba.className = 'bei-auftrag'; ba.textContent = ' · bei „' + e.auftrag + '“'; inh.append(ba); }
      d.append(zeit, inh);
      if (e.text) { // nachträglich umstellen, falls das Häkchen vergessen wurde (oder zu viel war)
        const t = document.createElement('button'); t.type = 'button'; t.className = 'fs-knopf' + (e.sichtbar ? ' an' : '');
        t.textContent = e.sichtbar ? '👁 sichtbar' : 'nur für dich';
        t.title = e.sichtbar ? 'Der Schüler sieht diese Bemerkung in der Rückmeldung. Antippen: nur für dich.' : 'Nur in der App. Antippen: für den Schüler sichtbar (kommt in die Rückmeldung in Moodle).';
        t.addEventListener('click', () => { if (e.sichtbar) delete e.sichtbar; else e.sichtbar = true; zeichne(); });
        d.append(t);
      }
      pr.append(d);
    }
    seite.append(pr);
  }

  // ---------- Zeitleiste je Schüler und Wochenkalender je Klasse (Stand .52, Wunsch 06.12.2026 ~12:55: „Bei den Bewertungen macht da zu jedem Schüler eine Timeline,
  // wo man immer sieht, wann er wie bewertet wurde. und auch, dass man eine Art Kalender hat, wo man eben die Einzelwochen anklicken kann, um zu sehen, was waren da
  // die Einträge in dieser Woche für diese Klasse.“) ----------
  // Nur Ansicht: liest kd().protokoll, ändert keine Daten. Eine Woche beginnt am Montag; die Nummer ist die Kalenderwoche wie im Schulkalender (ISO).
  // Halbjahre wie bei den Noten (hjSchl): 1. August bis 31. Januar und 1. Februar bis 31. Juli.
  const MONATE = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
  const MONATE_LANG = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  const plusTage = (t, n) => { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); }; // Kalendertage – auch über die Zeitumstellung hinweg richtig
  const montag = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); };
  const kwVon = (w) => { const d = new Date(plusTage(montag(w), 3)), j4 = new Date(d.getFullYear(), 0, 4); return 1 + Math.round((d - montag(j4)) / 864e5 / 7); };
  const hjGrenzen = (n) => { const j = Math.floor(n / 2); return n % 2 ? [new Date(j + 1, 1, 1).getTime(), new Date(j + 1, 7, 1).getTime()] : [new Date(j, 7, 1).getTime(), new Date(j + 1, 1, 1).getTime()]; };
  // Montage der Wochen eines Halbjahres; bisJetzt: im laufenden Halbjahr nur bis zur aktuellen Woche
  const hjWochen = (n, bisJetzt) => {
    const [a, e] = hjGrenzen(n), bis = bisJetzt ? Math.min(e, plusTage(montag(Date.now()), 7)) : e, l = [];
    for (let w = montag(a); w < bis; w = plusTage(w, 7)) l.push(w);
    return l;
  };
  // Monat einer Woche: der ihres Donnerstags (ISO), die erste Woche des Halbjahres zählt zu dessen erstem Monat
  const wochenMonat = (w, n) => new Date(Math.max(plusTage(w, 3), hjGrenzen(n)[0])).getMonth();
  const tagMonat = (t) => new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
  const wocheText = (w) => tagMonat(w) + '–' + tagMonat(plusTage(w, 6));
  const kritName = (id) => (st.kriterien.find((k) => k.id === id) || {}).name || '(Kriterium entfernt)';
  const eintragZahl = (n) => n + (n === 1 ? ' Eintrag' : ' Einträge');
  // frühestes Halbjahr mit Einträgen (für ‹), höchstens das laufende
  const erstesHj = (listen) => { let m = hjSchl(Date.now()); for (const l of listen) for (const e of l || []) m = Math.min(m, hjSchl(e.zeit)); return m; };

  // Zeitleiste des gewählten Schülers. Ansicht nur in dieser Sitzung; wechselt der Schüler, steht sie wieder auf dem laufenden Halbjahr ohne Woche.
  let zl = { sid: null, hj: null, woche: null };
  function zeitleisteDaten(s) {
    if (zl.sid !== s.id) zl = { sid: s.id, hj: null, woche: null };
    const alle = kd().protokoll[s.id] || [], n = zl.hj === null ? hjSchl(Date.now()) : zl.hj;
    const imHj = alle.filter((e) => hjSchl(e.zeit) === n);
    const wochen = hjWochen(n, true), je = new Map(wochen.map((w) => [w, []]));
    for (const e of imHj) { const w = montag(e.zeit); if (je.has(w)) je.get(w).push(e); }
    if (zl.woche && !je.has(zl.woche)) zl.woche = null;
    const liste = (zl.woche ? je.get(zl.woche) : imHj).slice().sort((a, b) => b.zeit - a.zeit); // neueste oben (auch wenn ein anderes Gerät später zusammengeführt hat)
    return { s, n, alle, imHj, wochen, je, woche: zl.woche, liste };
  }
  function zeitleiste(s, z) {
    const box = document.createElement('div'); box.className = 'zl';
    const kopf = document.createElement('div'); kopf.className = 'zl-kopf';
    const jetztHj = hjSchl(Date.now()), hjWahl = (d) => { zl.hj = z.n + d === jetztHj ? null : z.n + d; zl.woche = null; zeichneSeite(); };
    const zur = document.createElement('button'); zur.type = 'button'; zur.className = 'zl-pfeil'; zur.textContent = '‹'; zur.title = 'Voriges Halbjahr'; zur.setAttribute('aria-label', zur.title);
    zur.disabled = z.n <= erstesHj([z.alle]); zur.addEventListener('click', () => hjWahl(-1));
    const vor = document.createElement('button'); vor.type = 'button'; vor.className = 'zl-pfeil'; vor.textContent = '›'; vor.title = 'Nächstes Halbjahr'; vor.setAttribute('aria-label', vor.title);
    vor.disabled = z.n >= jetztHj; vor.addEventListener('click', () => hjWahl(1));
    const t = document.createElement('b'); t.className = 'zl-titel'; t.textContent = 'Zeitleiste · ' + hjName(z.n);
    const tage = new Set(z.imHj.map((e) => tag(e.zeit))).size;
    const zahl = document.createElement('span'); zahl.className = 'leise zl-zahl'; zahl.textContent = z.imHj.length ? eintragZahl(z.imHj.length) + ' an ' + tage + (tage === 1 ? ' Tag' : ' Tagen') : 'noch nichts';
    kopf.append(zur, t, vor, zahl); box.append(kopf);
    const gitter = document.createElement('div'); gitter.className = 'zl-gitter';
    const spalten = 'repeat(' + z.wochen.length + ', minmax(9px, 1fr))'; // 27 Wochen eines ganzen Halbjahres passen so in die Seitenspalte (mit 11 px: 349 statt 318 px)
    const wl = document.createElement('div'); wl.className = 'zl-wochen'; wl.style.gridTemplateColumns = spalten;
    const ml = document.createElement('div'); ml.className = 'zl-monate'; ml.style.gridTemplateColumns = spalten;
    const jetztW = montag(Date.now()); let vorM = -1;
    z.wochen.forEach((w, i) => {
      const es = z.je.get(w).slice().sort((a, b) => a.zeit - b.zeit), b = document.createElement('button'); b.type = 'button'; b.dataset.woche = String(w);
      b.className = 'zl-w' + (w === jetztW ? ' jetzt' : '') + (w === z.woche ? ' an' : '') + (es.length ? '' : ' leer');
      b.title = 'KW ' + kwVon(w) + ' (' + wocheText(w) + '): ' + (es.length ? eintragZahl(es.length) : 'keine Einträge'); b.setAttribute('aria-label', b.title);
      const sa = document.createElement('span'); sa.className = 'zl-saeule';
      for (const e of es) { const k = document.createElement('i'); if (e.w) k.style.background = WFARBE[e.w]; else k.className = 'zl-b'; sa.append(k); } // ohne Wertung (Bemerkung): nur Rahmen
      b.append(sa);
      b.addEventListener('click', () => { zl.woche = zl.woche === w ? null : w; zeichneSeite(); });
      wl.append(b);
      const m = wochenMonat(w, z.n);
      if (m !== vorM) { vorM = m; const mt = document.createElement('span'); mt.textContent = MONATE[m]; mt.style.gridRow = '1'; mt.style.gridColumn = (i + 1) + ' / span ' + Math.min(3, z.wochen.length - i);
        if (z.wochen.length - i < 3) mt.style.justifySelf = 'end'; // am rechten Rand nach links ausrichten, sonst ragt „Dez“ über die Spalte hinaus
        ml.append(mt); }
    });
    gitter.append(wl, ml); box.append(gitter);
    if (!z.woche) { // eine Zeile (auf dem iPad quer liegt die Zeitleiste ohnehin unter den Wertungsknöpfen)
      const h = document.createElement('div'); h.className = 'leise zl-hinweis'; h.textContent = 'Je Säule eine Woche · antippen = nur diese Woche';
      h.title = 'Jede Säule ist eine Woche, jedes Kästchen ein Eintrag in der Farbe der Wertung (Bemerkung ohne Wertung: nur Rahmen). Antippen zeigt unten nur diese Woche.'; box.append(h);
    }
    return box;
  }
  function zeitleisteWocheKopf(z) {
    const k = document.createElement('div'); k.className = 'p-woche';
    const t = document.createElement('b'); t.textContent = 'KW ' + kwVon(z.woche) + ' · ' + wocheText(z.woche) + ': ' + (z.liste.length ? eintragZahl(z.liste.length) : 'nichts');
    const x = document.createElement('button'); x.type = 'button'; x.textContent = '✕ ganzes Halbjahr'; x.addEventListener('click', () => { zl.woche = null; zeichneSeite(); });
    const kl = document.createElement('button'); kl.type = 'button'; kl.textContent = 'Ganze Klasse in dieser Woche …'; kl.addEventListener('click', () => wochenOeffnen(z.woche, z.n));
    k.append(t, x, kl); return k;
  }

  // Wochenkalender der Klasse: Monate eines Halbjahres mit ihren Wochen (Zahl der Einträge), darunter die Einträge der gewählten Woche – nach Tagen oder nach Schülern.
  // Werte und Bemerkungen aller Schüler nur mit „Noten zeigen“ (am Beamer verborgen, wie die Noten); der Haken im Fenster schaltet dieselbe Einstellung.
  let wk = { hj: null, woche: null, art: 'tage' };
  const klassenEintraege = (d, n) => { const l = []; for (const s of d.schueler) for (const e of (d.protokoll[s.id] || [])) if (n === undefined || hjSchl(e.zeit) === n) l.push({ s, e }); return l; };
  // Woche beim Öffnen bzw. Blättern: diese Woche, wenn sie Einträge hat; sonst die letzte Woche mit Einträgen im Halbjahr; sonst die letzte Woche bis heute
  const wkStandardWoche = (d, n) => {
    const ws = hjWochen(n, true), l = klassenEintraege(d, n), jetztW = montag(Date.now());
    if (l.some(({ e }) => montag(e.zeit) === jetztW)) return jetztW;
    return l.length ? montag(Math.max(...l.map(({ e }) => e.zeit))) : ws[ws.length - 1];
  };
  function wochenOeffnen(w, n) {
    const d = kd(); if (!d) return;
    if (w) { wk.woche = w; wk.hj = n === undefined ? hjSchl(plusTage(w, 3)) : n; }
    else { wk.hj = hjSchl(Date.now()); wk.woche = wkStandardWoche(d, wk.hj); }
    zeichneWochen(); if (!$('wochenDlg').open) $('wochenDlg').showModal();
    const a = $('wkKalender').querySelector('.an'); if (a) a.scrollIntoView({ block: 'nearest' });
  }
  function wkName(s) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'wk-name'; b.textContent = s.name; b.title = s.name + ' in „Bewerten“ öffnen';
    b.addEventListener('click', () => zuSchueler(s.id)); return b;
  }
  function zuSchueler(id) {
    $('wochenDlg').close();
    if (modus !== 'bewerten') document.querySelector('.modus button[data-m="bewerten"]').click();
    gewaehlt = id; zl = { sid: id, hj: wk.hj === hjSchl(Date.now()) ? null : wk.hj, woche: wk.woche }; zeichne();
  }
  function wkZeile(s, e, mitName, mitTag) {
    const r = document.createElement('div'); r.className = 'wk-eintrag';
    const z = document.createElement('span'); z.className = 'zeit';
    z.textContent = mitTag ? new Date(e.zeit).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' }) + ' ' + uhrzeit(new Date(e.zeit)) : uhrzeit(new Date(e.zeit));
    r.append(z); if (mitName) r.append(wkName(s));
    const inh = document.createElement('span'); inh.className = 'wk-inhalt';
    const offen = notenZeigen(), text = e.text ? (offen ? e.text : '…') : '';
    if (e.w) {
      const m = document.createElement('span'); m.className = 'marke';
      if (offen) { m.style.background = WFARBE[e.w]; m.textContent = ZEIG(e.w); } else { m.classList.add('verdeckt'); m.textContent = '•'; }
      inh.append(m, ' ' + kritName(e.k) + (text ? ' – ' + text : ''));
    } else inh.textContent = (e.abw ? '⦸ ' : '✎ ') + text;
    if (e.auftrag) { const ba = document.createElement('span'); ba.className = 'bei-auftrag'; ba.textContent = ' · bei „' + e.auftrag + '“'; inh.append(ba); }
    if (e.text && e.sichtbar) { const a = document.createElement('span'); a.className = 'fs-marke'; a.textContent = ' 👁'; a.title = 'Diese Bemerkung sieht der Schüler in der Rückmeldung'; inh.append(a); }
    r.append(inh); return r;
  }
  function zeichneWochen() {
    const d = kd(); if (!d) { $('wochenDlg').close(); return; }
    const n = wk.hj, jetztHj = hjSchl(Date.now()), jetztW = montag(Date.now());
    $('wkKlasse').textContent = d.name; $('wkHj').textContent = hjName(n);
    $('wkZurueck').disabled = n <= erstesHj(d.schueler.map((s) => d.protokoll[s.id])); $('wkVor').disabled = n >= jetztHj;
    $('wkWerte').checked = notenZeigen();
    document.querySelectorAll('#wochenDlg .wk-art button').forEach((b) => b.classList.toggle('an', b.dataset.art === wk.art));
    const l = klassenEintraege(d, n), zahl = new Map();
    for (const { e } of l) { const w = montag(e.zeit); zahl.set(w, (zahl.get(w) || 0) + 1); }
    const max = Math.max(1, ...zahl.values());
    // Kalender: je Monat eine Zeile mit ihren Wochen
    const kal = $('wkKalender'); kal.innerHTML = '';
    const monate = new Map();
    for (const w of hjWochen(n, false)) { const m = wochenMonat(w, n); if (!monate.has(m)) monate.set(m, []); monate.get(m).push(w); }
    for (const [m, ws] of monate) {
      const zeile = document.createElement('div'); zeile.className = 'wk-monat';
      const mn = document.createElement('span'); mn.className = 'wk-mname'; mn.textContent = MONATE_LANG[m]; zeile.append(mn);
      for (const w of ws) {
        const c = zahl.get(w) || 0, b = document.createElement('button'); b.type = 'button'; b.dataset.woche = String(w);
        b.className = 'wk-w s' + (c ? Math.min(3, Math.ceil(c / max * 3)) : 0) + (w === jetztW ? ' jetzt' : '') + (w === wk.woche ? ' an' : '');
        b.disabled = w > jetztW;
        b.innerHTML = '<span class="wk-kw"></span><span class="wk-d"></span><span class="wk-n"></span>';
        b.querySelector('.wk-kw').textContent = 'KW ' + kwVon(w); b.querySelector('.wk-d').textContent = tagMonat(w); b.querySelector('.wk-n').textContent = c ? String(c) : '';
        b.title = 'KW ' + kwVon(w) + ' (' + wocheText(w) + '): ' + (c ? eintragZahl(c) : 'keine Einträge');
        b.addEventListener('click', () => { wk.woche = w; zeichneWochen(); });
        zeile.append(b);
      }
      kal.append(zeile);
    }
    // Die gewählte Woche
    const box = $('wkWoche'); box.innerHTML = '';
    const w = wk.woche; if (!w) return;
    const es = l.filter(({ e }) => montag(e.zeit) === w).sort((a, b) => a.e.zeit - b.e.zeit);
    const h = document.createElement('h4'); h.className = 'wk-titel';
    h.textContent = 'KW ' + kwVon(w) + ' · ' + new Date(w).toLocaleDateString('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit' }) + ' bis ' +
      new Date(plusTage(w, 6)).toLocaleDateString('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
    box.append(h);
    const mitWert = new Set(es.filter(({ e }) => e.w).map(({ s }) => s.id));
    const p = document.createElement('p'); p.className = 'wk-summe';
    p.textContent = es.length ? eintragZahl(es.length) + ' · ' + mitWert.size + ' von ' + d.schueler.length + ' Schülern bewertet' : 'In dieser Woche keine Einträge.';
    box.append(p);
    if (!notenZeigen() && es.length) { const v = document.createElement('p'); v.className = 'leise wk-verdeckt'; v.textContent = 'Werte und Bemerkungen sind verborgen (wie die Noten am Beamer). Zum Ansehen oben „Werte zeigen“ anhaken.'; box.append(v); }
    const ohne = d.schueler.filter((s) => !mitWert.has(s.id)).sort((a, b) => untisName(a).localeCompare(untisName(b), 'de'));
    if (es.length && ohne.length) {
      const o = document.createElement('div'); o.className = 'wk-ohne';
      const ot = document.createElement('span'); ot.className = 'leise'; ot.textContent = 'Ohne Bewertung in dieser Woche (' + ohne.length + '):'; o.append(ot);
      for (const s of ohne) o.append(wkName(s));
      box.append(o);
    }
    if (wk.art === 'schueler') {
      const je = new Map(); for (const x of es) { if (!je.has(x.s)) je.set(x.s, []); je.get(x.s).push(x.e); }
      for (const s of [...je.keys()].sort((a, b) => untisName(a).localeCompare(untisName(b), 'de'))) {
        const g = document.createElement('div'); g.className = 'wk-gruppe';
        const gk = document.createElement('div'); gk.className = 'wk-gkopf'; gk.append(wkName(s)); const gz = document.createElement('span'); gz.className = 'leise'; gz.textContent = eintragZahl(je.get(s).length); gk.append(gz);
        g.append(gk); for (const e of je.get(s)) g.append(wkZeile(s, e, false, true)); box.append(g);
      }
    } else {
      let vorT = '', g = null;
      for (const { s, e } of es) {
        if (tag(e.zeit) !== vorT) {
          vorT = tag(e.zeit); g = document.createElement('div'); g.className = 'wk-gruppe';
          const gk = document.createElement('div'); gk.className = 'wk-gkopf';
          const gt = document.createElement('b'); gt.textContent = new Date(e.zeit).toLocaleDateString('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit' });
          const gz = document.createElement('span'); gz.className = 'leise'; gz.textContent = eintragZahl(es.filter((x) => tag(x.e.zeit) === vorT).length);
          gk.append(gt, gz); g.append(gk); box.append(g);
        }
        g.append(wkZeile(s, e, true, false));
      }
    }
  }
  $('wkZurueck').addEventListener('click', () => { wk.hj--; wk.woche = wkStandardWoche(kd(), wk.hj); zeichneWochen(); });
  $('wkVor').addEventListener('click', () => { wk.hj++; wk.woche = wkStandardWoche(kd(), wk.hj); zeichneWochen(); });
  $('wkHeute').addEventListener('click', () => { wk.hj = hjSchl(Date.now()); wk.woche = montag(Date.now()); zeichneWochen(); });
  document.querySelectorAll('#wochenDlg .wk-art button').forEach((b) => b.addEventListener('click', () => { wk.art = b.dataset.art; zeichneWochen(); }));
  $('wkWerte').addEventListener('change', (e) => { const nz = $('notenZeigen'); if (nz.checked !== e.target.checked) { nz.checked = e.target.checked; nz.dispatchEvent(new Event('change')); } zeichneWochen(); });

  // ---------- Bearbeitungsstand (Wunsch 27.11.2026: „… wenn ich den einzelnen Schüler anklicke, dann eben auch den Stand der jeweiligen Perlenkette sehe …
  // noch einen Tab Bearbeitungsstand“ und „… als Perlenkette anzeigen, dass ich sehe, wie viele Perlen insgesamt jetzt bearbeitet sind.“) ----------
  // Rechts steht die Einzelansicht aus „Wo steht wer?“ des Stadtplans von SHK City (Datei-Element 109712, ?einzel=<Klasse>) – dieselbe Rechnung wie dort, keine Kopie
  // der Ketten-Regeln. Gleiche Moodle-Adresse → die App ruft window.__einzel der eingebetteten Seite direkt auf. Zuordnung über das Moodle-Konto (s.mid).
  const STADTPLAN_CM = 109712;
  let standRahmen = null, standKlasse = null, standTimer = null, standUrl = null;
  async function standAdresse() {
    if (!IN_MOODLE) return new URLSearchParams(location.search).get('stadtplan'); // außerhalb Moodle nur zum Testen
    if (standUrl) return standUrl;
    const r = await fetch('/mod/resource/view.php?id=' + STADTPLAN_CM, { credentials: 'same-origin' });
    if (!/\/pluginfile\.php\//.test(r.url)) throw new Error('Stadtplan nicht gefunden');
    return (standUrl = r.url.split('?')[0]);
  }
  const standApi = () => { try { return standRahmen && standRahmen.contentWindow && standRahmen.contentWindow.__einzel; } catch (_) { return null; } };
  function standJetzt() { const api = standApi(), s = gewaehlt && finde(gewaehlt); if (api) api.zeige(s && s.mid ? s.mid : null); }

  // ---------- Stand .50 (Analyse der Zentrale vom 05.12.2026, Vorschläge 11 und 12; Ja des Lehrers 05.12. 21:37 zu allen Empfehlungen) ----------
  // Vorschlag 11 „Wer kommt gerade nicht weiter? – während der Stunde“: „Im Reiter „Stand“ ein Schalter „heute“: An jedem Foto steht, wann der Schüler heute zuletzt eine
  // Aufgabe geschafft hat („vor 5 Min.“, „seit 40 Min. nichts“) – aus den Zeiten, die Moodle ohnehin speichert. Beim Öffnen der App lädt sie den Stand der Klasse schon im
  // Hintergrund; ohne Netz zeigt sie den letzten Stand mit Uhrzeit. Am Beamer bleibt das verborgen, wie die Noten.“
  // Vorschlag 12 „Bewertung mit dem Auftrag verbinden“: „Beim Antippen eines Schülers zeigt die App seinen aktuellen Auftrag aus dem Reiter „Stand“ mit an und merkt ihn beim
  // Eintrag. In der Rückmeldung steht dann zum Beispiel „bei „Nur 230 Volt?““.“
  // Zeiten (seit) und Auftrag (auftrag) rechnet der Stadtplan – die App fragt nur window.__einzel.alle() (eine Rechnung, keine Kopie der Ketten-Regeln). Liefert der Stadtplan
  // die beiden Angaben noch nicht (Fassung vor dem Zettel klassen-app-50-stadtplan-wunsch-an-zentrale-06-12.md), bleiben Schalter und Auftragszeile unsichtbar.
  // Stand .51: Der echte Stadtplan braucht für eine Klasse lange (gemessen 06.12.2026, nur lesend: M2AH2, 15 Schüler, 131 Aufgaben → 38 s; am 27.11. waren es 17 s).
  // Deshalb liest die App höchstens alle 10 Minuten neu (in .50: 5) und holt den Stand nach dem Öffnen oder einem Klassenwechsel erst, wenn die Klasse 8 s offen bleibt –
  // wer nur durch die Klassen blättert, löst nichts aus. Klassen ohne Moodle-Konten werden gar nicht vorgeladen.
  const STAND_HEUTE_KEY = 'klassen-app-stand-heute', HEUTE_LANG_MIN = 30, STAND_NEU_MS = 10 * 60000, STAND_BENUTZT_MS = 15 * 60000;
  let standHeute = (() => { try { return localStorage.getItem(STAND_HEUTE_KEY) === '1'; } catch (e) { return false; } })(); // Ansicht dieses Geräts, kein Teil der Daten
  let standFrei = false, standLaedt = false, standFehlerText = '', standFehlerUm = 0, standVersuchUm = 0, beruehrtUm = Date.now(), standWartenMs = 8000, standPlan = null;
  const standName = (d) => (d.quelle && d.quelle.name) || d.name;
  const standHeuteAn = () => standHeute && !!standDaten && standDaten.mitZeit;
  const istHeute = (t) => !!t && tag(t) === tag(Date.now());
  const uhrText = (t) => (istHeute(t) ? new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr' : zeitText(t));
  // Antwort des Stadtplans (oder der gemerkte letzte Stand vom Gerät) → standDaten: je Moodle-Nutzernummer erledigt, zustand, seit, auftrag – keine Namen
  function standSetzen(a, kl, alt) {
    const m = new Map((a.schueler || []).map((x) => [Number(x.uid), x]));
    m.perlen = a.perlen; m.klasse = kl; m.alt = !!alt; m.um = Number(a.stand) || Number(a.um) || Date.now();
    m.mitZeit = (a.schueler || []).some((x) => 'seit' in x); m.mitAuftrag = (a.schueler || []).some((x) => 'auftrag' in x);
    standDaten = m;
  }
  // Letzter Stand auf dem Gerät – nur wo der Lehrer „auch ohne Internet nutzen“ eingeschaltet hat (Ausschalten leert ihn mit); er ist nur eine Hilfe: klappt das Merken
  // nicht, bleibt „offline bereit“ davon unberührt.
  const standMerken = async (kl, a, um) => {
    if (!offlineAn()) return;
    const kurz = (x) => Object.assign({ uid: x.uid, erledigt: x.erledigt, zustand: x.zustand }, 'seit' in x ? { seit: x.seit } : {}, 'auftrag' in x ? { auftrag: x.auftrag } : {});
    try { await OFF.schreib('kv', 'standKlasse:' + kl, { um, perlen: a.perlen, schueler: (a.schueler || []).map(kurz) }); } catch (e) { /* nur eine Hilfe */ }
  };
  const standGemerkt = async (kl) => { if (!offlineAn()) return null; try { return (await OFF.lies('kv', 'standKlasse:' + kl)) || null; } catch (e) { return null; } };
  // Nach neuen Zahlen: im Reiter „Bearbeitungsstand“ alles neu zeichnen (wie bisher), sonst nur die Auftragszeile nachtragen – in „Bewerten“ ginge sonst ein
  // angefangener Text im Bemerkungsfeld verloren.
  function standGeaendert() {
    if (modus === 'stand' && !zug && !zeitStellt) zeichne();
    else { const al = seite.querySelector('.auftrag-zeile'), s = gewaehlt && finde(gewaehlt); if (al && s && al.dataset.sid === s.id) auftragFuellen(al, s); standZeileFuellen(); }
  }
  function standFehler(kl, text) {
    if (standKlasse !== kl) return;
    clearInterval(standTimer); standLaedt = false; standFehlerText = text; standFehlerUm = Date.now(); standGeaendert();
  }
  // Warten, bis die Perlenkette gelesen ist; dann den Schüler zeigen und die Zahlen an die Karten. Auch nach „Neu lesen“ (bis dahin gibt alle() nichts zurück).
  function standWarten(kl) {
    clearInterval(standTimer); let n = 0; standLaedt = true;
    standTimer = setInterval(() => {
      if (standKlasse !== kl) { clearInterval(standTimer); return; }
      if (++n > 600) { standFehler(kl, 'Der Stadtplan antwortet nicht.'); return; }
      const api = standApi(); if (!api) return;
      standJetzt();
      const a = api.alle();
      if (!a) { // der Stadtplan meldet selbst, wenn Moodle nicht erreichbar ist – dann gilt weiter der letzte Stand
        let lage = null; try { lage = api.stand ? api.stand() : null; } catch (e) { lage = null; }
        if (lage && lage.art === 'fehler') standFehler(kl, lage.text || 'Der Stadtplan konnte den Stand nicht lesen.');
        return;
      }
      clearInterval(standTimer); standLaedt = false; standFehlerText = ''; standFehlerUm = 0;
      standSetzen(a, kl, false); standMerken(kl, a, standDaten.um); standGeaendert();
    }, 500);
  }
  function standRahmenFuer(d, sofort) {
    const kl = standName(d);
    if (standPlan) { clearTimeout(standPlan.timer); standPlan = null; } // ein geplantes Vorladen ist damit erledigt oder überholt
    // Ein gescheiterter Versuch (kein Netz, Anmeldung abgelaufen) wird wiederholt: im Reiter frühestens nach 30 s, mit „Neu lesen“ sofort – bis Stand .49 blieb es bis zum
    // Klassenwechsel bei „nicht erreichbar“.
    // Im Hintergrund (anderer Reiter) nur, wenn Moodle verbunden ist – sonst liefe bei abgelaufener Anmeldung alle 30 s eine vergebliche Anfrage.
    const darf = sofort || (Date.now() - standFehlerUm > 30000 && navigator.onLine !== false && (modus === 'stand' || !(IN_MOODLE && MO.fehler)));
    const nochmal = standKlasse === kl && !standRahmen && !standLaedt && !!standFehlerUm && darf;
    if (standKlasse === kl && !nochmal) return;
    if (standKlasse !== kl) standDaten = null;
    standKlasse = kl; standRahmen = null; clearInterval(standTimer); standLaedt = true; standFehlerText = ''; standFehlerUm = 0; standVersuchUm = Date.now();
    standBox.innerHTML = '<p class="leise">Perlenkette wird geladen …</p>';
    standGemerkt(kl).then((g) => { if (g && standKlasse === kl && !standDaten) { standSetzen(g, kl, true); standGeaendert(); } });
    standAdresse().then((url) => {
      if (standKlasse !== kl) return;
      if (!url) { standLaedt = false; standBox.innerHTML = '<p class="leise">Den Bearbeitungsstand gibt es nur in der Moodle-Fassung der App – er kommt aus dem Stadtplan von SHK City.</p>'; standZeileFuellen(); return; }
      const f = document.createElement('iframe'); f.className = 'stand-rahmen'; f.title = 'Perlenkette (Stadtplan SHK City)';
      f.src = url + (url.includes('?') ? '&' : '?') + 'einzel=' + encodeURIComponent(kl) + '&t=' + Math.floor(Date.now() / 36e5); // &t: höchstens eine Stunde alter Zwischenspeicher
      standBox.innerHTML = ''; standBox.append(f); standRahmen = f;
      standWarten(kl);
    }).catch((e) => {
      if (standKlasse !== kl) return;
      standBox.innerHTML = '<p class="leise">Der Stadtplan ist gerade nicht erreichbar (' + ((e && e.message) || e) + ').</p>';
      standFehler(kl, 'Der Stadtplan ist gerade nicht erreichbar.');
    });
  }
  // „Neu lesen“: der Stadtplan liest die Moodle-Berichte der Klasse noch einmal (window.__einzel.neu); steht kein Stadtplan da, ein neuer Versuch
  function standNeuLesen() {
    const d = kd(); if (!d || standLaedt) return;
    const api = standApi(); standVersuchUm = Date.now();
    if (api && typeof api.neu === 'function') {
      try { api.neu(); } catch (e) { standFehler(standKlasse, 'Der Stadtplan konnte den Stand nicht neu lesen.'); return; }
      standFehlerText = ''; standFehlerUm = 0; standWarten(standKlasse); standZeileFuellen();
    } else { standFehlerUm = standFehlerUm || 1; standRahmenFuer(d, true); standZeileFuellen(); }
  }
  // Vorladen: im Hintergrund (der Rahmen steht unsichtbar in der Seitenspalte), nach dem Öffnen der App und nach einem Klassenwechsel – aber erst, wenn die Klasse
  // standWartenMs lang offen geblieben ist, und nur für Klassen mit Moodle-Konten. Im Reiter „Bearbeitungsstand“ selbst wird sofort geladen (zeichneStandSeite).
  function standSpaeter(d) {
    const kl = standName(d);
    if (standKlasse === kl && !standFehlerUm) { if (standPlan) { clearTimeout(standPlan.timer); standPlan = null; } return; } // lädt schon oder ist da
    if (standPlan && standPlan.kl === kl) return; // die Frist läuft schon – weiteres Tippen in derselben Klasse verlängert sie nicht
    if (standPlan) clearTimeout(standPlan.timer);
    standPlan = null;
    if (!d.schueler.some((s) => s.mid)) return;
    standPlan = { kl, timer: setTimeout(() => { standPlan = null; const jetzt = kd(); if (jetzt && standName(jetzt) === kl && modus !== 'stand') standRahmenFuer(jetzt); }, standWartenMs) };
  }
  function standVorladen() { standFrei = true; const d = kd(); if (d) standSpaeter(d); }
  // „vor 5 Min.“ / „seit 40 Min. nichts“ – aus dem letzten Abschluss einer Pflicht-Aufgabe (seit). Wer wartet oder fertig ist, steckt nicht fest.
  function heuteLage(sd, jetzt = Date.now()) {
    if (sd.zustand === 'fertig' || sd.zustand === 'naechster') return { art: 'fertig', text: 'fertig' };
    if (sd.zustand === 'bewertung') return { art: 'wartet', text: 'wartet auf dich' };
    if (sd.zustand === 'unterricht' || sd.zustand === 'wartet') return { art: 'wartet', text: 'wartet' };
    if (sd.zustand === 'unbekannt') return { art: 'wartet', text: 'Stand unklar' };
    const seit = Number(sd.seit) || 0;
    // Erledigte Aufgaben, aber kein lesbarer Zeitpunkt (der Stadtplan liefert dann seit = null): nicht „heute noch nichts“ behaupten (Hinweis der Zentrale 06.12.)
    if (!seit && Number(sd.erledigt) > 0) return { art: 'unklar', text: 'Zeit nicht lesbar' };
    if (!seit || tag(seit) !== tag(jetzt)) return { art: 'nichts', text: 'heute noch nichts' };
    const min = Math.max(0, Math.floor((jetzt - seit) / 60000));
    if (min < 1) return { art: 'frisch', text: 'gerade eben' };
    if (min < HEUTE_LANG_MIN) return { art: 'frisch', text: 'vor ' + min + ' Min.' };
    return { art: 'lang', text: 'seit ' + (min < 120 ? min + ' Min.' : Math.floor(min / 60) + ' Std.') + ' nichts' };
  }
  // Ist der Stand selbst älter als eine Lesepause samt Lesedauer, sind die Zeiten nur noch ein Anhalt (blass)
  const standVeraltet = () => !!standDaten && (standDaten.alt || Date.now() - standDaten.um > STAND_NEU_MS + 3 * 60000);
  function heuteFuellen(el, sd) {
    const l = heuteLage(sd); el.textContent = l.text; el.className = 'st-heute h-' + l.art + (standVeraltet() ? ' alt' : '');
    el.title = (sd.seit ? 'Letzte geschaffte Aufgabe: ' + uhrText(Number(sd.seit)) : Number(sd.erledigt) > 0 ? 'Zeitpunkt der letzten geschafften Aufgabe nicht lesbar' : 'Noch keine Aufgabe geschafft') + ' · Stand ' + uhrText(standDaten.um);
  }
  function heuteAuffrischen() {
    if (!standHeuteAn()) return;
    for (const el of document.querySelectorAll('.karte .st-heute')) { const sd = standDaten.get(Number(el.dataset.uid)); if (sd) heuteFuellen(el, sd); }
  }
  const standZeileText = () => {
    if (!standDaten) return standLaedt ? 'Der Stand wird aus Moodle gelesen …' : standFehlerText || '';
    if (standLaedt) return 'Stand ' + uhrText(standDaten.um) + ' · wird neu gelesen …';
    if (standDaten.alt || standFehlerText) return '⚠ Letzter Stand von ' + uhrText(standDaten.um) + ' – ' + (standFehlerText || 'der Stadtplan ist gerade nicht erreichbar.');
    return 'Stand ' + uhrText(standDaten.um);
  };
  function standZeileFuellen() {
    const z = seite.querySelector('.stand-zeile'); if (!z) return;
    z.querySelector('.stand-um').textContent = standZeileText(); z.querySelector('.stand-neu').disabled = standLaedt || !kd();
    z.classList.toggle('warn', !standLaedt && !!standDaten && (standDaten.alt || !!standFehlerText));
  }
  // Alle 30 s: die Zeiten an den Fotos weiterzählen; neu lesen nur, solange „heute“ an ist, der Reiter offen ist und das Gerät benutzt wird – höchstens alle 10 Minuten.
  // Nicht von selbst auf einem unbenutzten Gerät, damit die Moodle-Anmeldung dort wie gewohnt abläuft (wie beim Abgleich, siehe moodleStart).
  function standTakt() {
    if (document.visibilityState !== 'visible' || modus !== 'stand' || !standHeuteAn()) return;
    heuteAuffrischen(); standZeileFuellen();
    const jetzt = Date.now();
    if (!standLaedt && navigator.onLine !== false && jetzt - beruehrtUm < STAND_BENUTZT_MS && jetzt - Math.max(standDaten.um, standVersuchUm) >= STAND_NEU_MS) standNeuLesen();
  }
  setInterval(standTakt, 30000);
  document.addEventListener('pointerdown', () => { beruehrtUm = Date.now(); }, { passive: true, capture: true });
  // Aktueller Auftrag eines Schülers – nur aus einem Stand von heute (ein älterer gemerkter Stand könnte überholt sein)
  const auftragAus = new Set(); // Schüler, bei denen das Mitmerken in dieser Sitzung abgewählt ist
  const auftragVon = (s) => {
    const sd = standDaten && standDaten.mitAuftrag && s && s.mid ? standDaten.get(Number(s.mid)) : null;
    return sd && sd.auftrag && istHeute(standDaten.um) ? String(sd.auftrag).replace(/\s+/g, ' ').trim().slice(0, 80) : '';
  };
  function auftragFuellen(al, s) {
    const a = auftragVon(s); al.hidden = !a; al.textContent = ''; if (!a) return;
    const c = document.createElement('input'); c.type = 'checkbox'; c.className = 'auftrag-merken'; c.checked = !auftragAus.has(s.id);
    c.addEventListener('change', () => { if (c.checked) auftragAus.delete(s.id); else auftragAus.add(s.id); });
    // „arbeitet an“ nur, wer gerade daran arbeitet oder hängt; wer wartet, im Unterricht sitzt, fertig ist oder auf die Bewertung wartet, hat den Auftrag nur „aktuell“ (Hinweis der Zentrale 06.12.)
    const sd = standDaten.get(Number(s.mid)), arbeitet = !sd || !sd.zustand || sd.zustand === 'arbeitet' || sd.zustand === 'haengt';
    const t = document.createElement('span'); t.textContent = (arbeitet ? 'arbeitet an „' : 'aktueller Auftrag: „') + a + '“ – beim Bewerten mitmerken';
    al.title = 'Aus dem Bearbeitungsstand (Stand ' + uhrText(standDaten.um) + '). Angehakt: Der Auftrag wird bei den nächsten Tipps und Bemerkungen mitgemerkt und steht in der Rückmeldung („bei „' + a + '““).';
    al.append(c, t);
  }
  // Heatmap am Foto (Wunsch 27.11.2026 ~14:40, im Hauptchat als N108: „… zeige die Bearbeitungsstände dann beim Bild im Sitzplan wie eine Heatmap an. … am weitesten
  // … grün, … am weitesten zurück … rot. … zwischendrin … Gelb.“; Aufteilung 19:48 „Aufteilen“ = die Heatmap baut die Klassen-App): im Reiter „Bearbeitungsstand“
  // färbt sich jedes Foto nach den erledigten Perlen IM VERGLEICH ZUR KLASSE (wer am weitesten ist grün, wer am weitesten zurück ist rot, dazwischen über Gelb).
  // Sind alle gleich weit: grün, wenn alle fertig sind, sonst gelb. Schüler ohne Moodle-Konto oder ohne Daten bleiben ungefärbt.
  function heatSpanne() {
    if (!standDaten) return null;
    const w = schueler().map((s) => s.mid && standDaten.get(Number(s.mid))).filter(Boolean).map((x) => Number(x.erledigt) || 0);
    return w.length ? { min: Math.min(...w), max: Math.max(...w) } : null;
  }
  function heatFarbe(erledigt, sp) {
    const t = sp.max > sp.min ? ((Number(erledigt) || 0) - sp.min) / (sp.max - sp.min) : (sp.max >= standDaten.perlen ? 1 : 0.5);
    return 'hsl(' + Math.round(t * 120) + ', 80%, 45%)';
  }
  function zeichneStandSeite(s) {
    const d = kd(); if (!d) return;
    if (s) {
      const kopf = document.createElement('div'); kopf.className = 'kopf';
      const h = document.createElement('h2'); h.textContent = s.name;
      const zu = document.createElement('button'); zu.className = 'zu'; zu.textContent = '✕'; zu.title = 'Schließen';
      zu.addEventListener('click', () => { gewaehlt = null; zeichne(); });
      kopf.append(bildEl(s), h, zu); seite.insertBefore(kopf, standBox);
      const az = ansichtKnoepfe(s); if (az) seite.insertBefore(az, standBox);
      if (!s.mid) { const p = document.createElement('p'); p.className = 'leise'; p.textContent = 'Ohne Moodle-Konto gibt es keinen Bearbeitungsstand (von Hand angelegt).'; seite.insertBefore(p, standBox); }
    }
    // Stand .50: Zeile „Stand 10:42 · Neu lesen“ und – sobald der Stadtplan die Zeiten liefert – der Schalter „heute“
    const zl = document.createElement('div'); zl.className = 'zeile stand-zeile';
    zl.innerHTML = '<span class="leise stand-um"></span><button type="button" class="stand-neu" title="Den Bearbeitungsstand der Klasse noch einmal aus Moodle lesen">↻ Neu lesen</button>';
    zl.querySelector('button').addEventListener('click', standNeuLesen);
    seite.insertBefore(zl, standBox);
    if (standDaten && standDaten.mitZeit) {
      const hl = document.createElement('label'); hl.className = 'schalter stand-heute';
      hl.title = 'An jedem Foto steht, wann der Schüler heute zuletzt eine Aufgabe geschafft hat. Die App liest den Stand dann alle 10 Minuten neu, solange du sie benutzt – sofort mit „Neu lesen“.';
      const c = document.createElement('input'); c.type = 'checkbox'; c.id = 'standHeute'; c.checked = standHeute;
      c.addEventListener('change', () => {
        standHeute = c.checked; try { localStorage.setItem(STAND_HEUTE_KEY, standHeute ? '1' : '0'); } catch (e) { /* gilt dann bis zum Schließen */ }
        if (standHeute && Date.now() - standDaten.um >= STAND_NEU_MS) standNeuLesen();
        zeichne();
      });
      hl.append(c, ' heute: wann zuletzt eine Aufgabe geschafft');
      seite.insertBefore(hl, standBox);
      if (standHeute && !notenZeigen()) {
        const p = document.createElement('p'); p.className = 'leise stand-heute-hinweis';
        p.textContent = 'Die Zeiten stehen an den Fotos, sobald oben „Noten zeigen“ an ist – am Beamer bleiben sie so verborgen.';
        seite.insertBefore(p, standBox);
      }
    }
    const lg = document.createElement('div'); lg.className = 'heat-legende';
    lg.innerHTML = '<span>Farbe am Foto im Vergleich zur Klasse:</span><span>zurück</span><i></i><span>vorn</span>';
    seite.insertBefore(lg, standBox);
    standRahmenFuer(d); standJetzt(); standZeileFuellen();
  }

  // ---------- Schüleransicht (Wunsch 27.11.2026 ~14:36: „… eine Funktion hinzu, dass ich in die Schüleransicht gehen kann. Es gibt ja bei den
  // Bewertungskriterien auch die Möglichkeit, dass man den entsprechenden Schüler einstellt, dass man als Lehrer die Schüleransicht sieht, sodass ich dort
  // mit einem Klick hinspringen kann, dass ich sehe, was sieht der Schüler.“) ----------
  // Moodle zeigt der Lehrkraft unter /grade/report/user/index.php?id=<Kurs>&userid=<Konto> die Bewertungsübersicht so, wie der Schüler sie sieht
  // (verborgene Zeilen fehlen, Summen wie beim Schüler). Kurs: d.ansichtKurs, sonst der Notenkurs der Klasse (d.notenkurs, seit Stand .49), sonst d.kurs; ist keiner
  // bekannt, fragt der Dialog einmal und merkt ihn je Klasse. Nur in der Moodle-Fassung und nur mit Moodle-Konto (s.mid). Öffnet einen neuen Tab, die App bleibt offen.
  const ansichtKurs = (d) => (d && Number(d.ansichtKurs || (d.notenkurs && d.notenkurs.id) || d.kurs)) || null;
  const schuelerAnsichtUrl = (kurs, mid) => '/grade/report/user/index.php?id=' + Number(kurs) + '&userid=' + Number(mid);
  function ansichtKnoepfe(s) {
    if (!IN_MOODLE || !s || !s.mid) return null;
    const z = document.createElement('div'), k = ansichtKurs(kd()); z.className = 'zeile ansicht-zeile';
    if (k) {
      const a = document.createElement('a'); a.className = 'knopf'; a.href = schuelerAnsichtUrl(k, s.mid); a.target = '_blank'; a.rel = 'noopener';
      a.textContent = 'Schüleransicht ↗'; a.title = 'Bewertungen im Kurs ' + k + ' so, wie der Schüler sie sieht (neuer Tab)'; z.append(a);
    } else {
      const b = document.createElement('button'); b.textContent = 'Schüleransicht ↗'; b.title = 'Kurs wählen, dann die Bewertungen so, wie der Schüler sie sieht';
      b.addEventListener('click', () => saOeffnen(s)); z.append(b);
    }
    const w = document.createElement('button'); w.className = 'leise-knopf'; w.textContent = k ? 'Kurs ' + k + ' …' : 'Kurs …'; w.title = 'Kurs für die Schüleransicht ändern';
    w.addEventListener('click', () => saOeffnen(s)); z.append(w);
    return z;
  }
  let saSchueler = null;
  async function saOeffnen(s) {
    saSchueler = s; $('saName').textContent = s.name; $('saInfo').textContent = 'Kurse werden geladen …'; $('saDlg').showModal();
    try { kursOptionen($('saKurs'), await moodleKurse(), ansichtKurs(kd())); $('saInfo').textContent = ''; } catch (e) { $('saInfo').textContent = moodleFehler(e); }
  }
  $('saKursNr').addEventListener('change', () => { kursNummer($('saKurs'), $('saKursNr')); });
  $('saOeffnen').addEventListener('click', () => {
    const k = Number($('saKurs').value), d = kd(); if (!k || !d || !saSchueler || !saSchueler.mid) return;
    d.ansichtKurs = k; window.open(schuelerAnsichtUrl(k, saSchueler.mid), '_blank', 'noopener');
    $('saDlg').close(); zeichne();
  });

  function eintragen(e) {
    // Stand .50 (Vorschlag 12): der aktuelle Auftrag aus dem Bearbeitungsstand wird mitgemerkt, solange das Häkchen an der Auftragszeile gesetzt ist
    const s = finde(gewaehlt), a = s && !auftragAus.has(s.id) ? auftragVon(s) : '';
    const p = kd().protokoll; (p[gewaehlt] = p[gewaehlt] || []).push(Object.assign({ zeit: Date.now() }, e, a ? { auftrag: a } : {}));
    zeichne();
    const k = document.querySelector('.karte[data-id="' + gewaehlt + '"]'); if (k) k.classList.add('blitz');
  }

  // ---------- Antippen und Ziehen ----------
  let zug = null, markiert = null;
  const zielUnter = (x, y) => { const e = document.elementFromPoint(x, y); return e ? e.closest('[data-platz], [data-ablage]') : null; };
  const markiere = (z) => { if (markiert) markiert.classList.remove('ziel'); markiert = z; if (z) z.classList.add('ziel'); };
  document.addEventListener('pointerdown', (e) => {
    const k = e.target.closest('.karte'); if (!k || e.button > 0 || k.closest('.seite')) return;
    zug = { k, id: k.dataset.id, x0: e.clientX, y0: e.clientY, bewegt: false };
  });
  document.addEventListener('pointermove', (e) => {
    if (!zug) return; // Ziehen geht in beiden Betriebsarten (Wunsch 27.11.): Bild auf Bild = Plätze tauschen
    if (!zug.bewegt && Math.hypot(e.clientX - zug.x0, e.clientY - zug.y0) < 8) return;
    if (!zug.bewegt) { zug.bewegt = true; zug.geist = zug.k.cloneNode(true); zug.geist.classList.add('geist'); document.body.append(zug.geist); zug.k.classList.add('wird-gezogen'); }
    zug.geist.style.left = e.clientX + 'px'; zug.geist.style.top = e.clientY + 'px'; markiere(zielUnter(e.clientX, e.clientY));
  });
  const ende = (e) => {
    if (!zug) return; const z = zug; zug = null;
    if (!z.bewegt) {
      if (e.type !== 'pointerup') return;
      if (modus === 'bewerten' || modus === 'stand' || modus === 'anwesenheit') { gewaehlt = z.id; zeichne(); } // „Anwesenheit“ seit Stand .39 auch: nur auswählen
      else if (modus === 'bearbeiten') { const s = finde(z.id); if (s) fotoOeffnen(s); } // Foto aufnehmen oder ändern (seit Stand .39, Wunsch 02.12.2026: „Bitte füge die Funktion im Bereich Sitzplan hinzu.“); Ziehen setzt weiter um; seit .42 nur noch hier
      return;
    }
    z.geist.remove(); z.k.classList.remove('wird-gezogen');
    const ziel = e.type === 'pointerup' ? zielUnter(e.clientX, e.clientY) : null; markiere(null);
    if (!ziel) return;
    const d = kd(), alt = platzVon(z.id), name = (id) => (d.schueler.find((s) => s.id === id) || {}).name || '?';
    const nr = (p) => p.slice(1).replace('p', '.'), ohne = ' wieder in „Noch ohne Platz“'; // 'r2p3' → '2.3'
    if (ziel.dataset.ablage) { if (alt) umsetzen(d, [alt], () => { delete d.plaetze[alt]; }, name(z.id) + ' wieder auf Platz ' + nr(alt)); }
    else {
      const neu = ziel.dataset.platz; if (neu === alt) return;
      const dort = d.plaetze[neu];
      umsetzen(d, alt ? [alt, neu] : [neu], () => { if (alt) delete d.plaetze[alt]; d.plaetze[neu] = z.id; if (dort && alt) d.plaetze[alt] = dort; },
        alt ? (dort ? name(z.id) + ' und ' + name(dort) + ' wieder auf ihren alten Plätzen' : name(z.id) + ' wieder auf Platz ' + nr(alt))
          : (dort ? name(dort) + ' wieder auf Platz ' + nr(neu) + ', ' + name(z.id) + ohne : name(z.id) + ohne));
      if (dort) zeigeMeldung((alt ? name(z.id) + ' und ' + name(dort) + ' haben die Plätze getauscht.' : name(z.id) + ' sitzt jetzt auf dem Platz von ' + name(dort) + '; ' + name(dort) + ' liegt in der Ablage.') + ' Falsch? Der Zurück-Pfeil oben rechts stellt es zurück.');
    }
    zeichne();
  };
  document.addEventListener('pointerup', ende); document.addEventListener('pointercancel', ende);

  // ---------- Rückgängig beim Umsetzen (Wunsch 29.11.2026 ~07:00: „Wenn ich auf dem iPad einen Schüler verschoben habe und es vielleicht falsch war,
  // dann soll es auch eine rückgängige Taste geben.“) – je Klasse und Raum die letzten RUECK_MAX Umsetzungen, nur im Arbeitsspeicher dieses Geräts (nach dem
  // Neuladen ist die Liste leer). Gemerkt werden nur die Plätze, die sich geändert haben (vorher/nachher). Zurückgestellt wird nur, wenn genau diese Plätze noch
  // so stehen und keiner der Schüler inzwischen woanders sitzt – hat z. B. der Abgleich mit dem anderen Gerät dort etwas geändert, bleibt der Sitzplan, wie er ist.
  function umsetzen(d, plaetze, aendern, text) {
    const vorher = {}, nachher = {}; for (const p of plaetze) vorher[p] = d.plaetze[p] || null;
    aendern();
    let anders = false; for (const p of plaetze) { nachher[p] = d.plaetze[p] || null; if (nachher[p] !== vorher[p]) anders = true; }
    if (!anders) return;
    const k = rueckSchluessel(), l = rueck.get(k) || []; l.push({ vorher, nachher, text }); if (l.length > RUECK_MAX) l.shift(); rueck.set(k, l);
  }
  function rueckgaengig() {
    const d = kd(), l = rueck.get(rueckSchluessel()); if (!d || !l || !l.length) return;
    const s = l.pop(), ps = Object.keys(s.vorher);
    const steht = ps.every((p) => (d.plaetze[p] || null) === s.nachher[p]);
    const woanders = ps.some((p) => s.vorher[p] && Object.keys(d.plaetze).some((q) => !ps.includes(q) && d.plaetze[q] === s.vorher[p]));
    if (!steht || woanders) {
      l.length = 0; zeichne();
      zeigeMeldung('Der Sitzplan hat sich inzwischen anders geändert (z. B. durch das andere Gerät) – das Umsetzen lässt sich nicht mehr rückgängig machen. Bitte von Hand zurückziehen.');
      return;
    }
    for (const p of ps) { if (s.vorher[p]) d.plaetze[p] = s.vorher[p]; else delete d.plaetze[p]; }
    zeichne(); zeigeMeldung('Rückgängig: ' + s.text + '.');
  }
  function rueckStand() {
    const l = rueck.get(rueckSchluessel()), b = $('rueckKnopf'), n = (l && l.length) || 0;
    b.disabled = !kd() || !n;
    b.title = b.disabled ? 'Rückgängig: noch nichts umgesetzt' : 'Rückgängig: ' + l[n - 1].text + (n > 1 ? ' (noch ' + (n - 1) + ' Schritte davor)' : '');
  }
  $('rueckKnopf').addEventListener('click', rueckgaengig);
  document.addEventListener('keydown', (e) => { // am Notebook auch Strg+Z bzw. ⌘Z – nicht in Eingabefeldern und offenen Fenstern
    if ((e.key || '').toLowerCase() !== 'z' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
    if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable], dialog')) return;
    if (document.querySelector('dialog[open]')) return;
    e.preventDefault(); rueckgaengig();
  });

  // ---------- Werkzeugleiste ----------
  $('klasse').addEventListener('change', (e) => {
    st.klasse = e.target.value; gewaehlt = null;
    if (anwWahl && !gehalteneTage(kd()).includes(anwWahl)) { anwWahl = null; anwFrei = null; } // an dem Tag hatte diese Klasse keinen Unterricht → heute
    zeichne();
  });
  document.querySelectorAll('.modus button').forEach((b) => b.addEventListener('click', () => {
    modus = b.dataset.m; document.querySelectorAll('.modus button').forEach((x) => x.classList.toggle('an', x === b));
    document.body.classList.toggle('bearbeiten', modus === 'bearbeiten');
    document.body.classList.toggle('anwesenheit', modus === 'anwesenheit');
    document.body.classList.toggle('stand', modus === 'stand');
    if (modus !== 'bewerten' && modus !== 'stand') gewaehlt = null; // zwischen Bewerten und Bearbeitungsstand bleibt der Schüler gewählt
    zeichne();
  }));
  $('anwAlleDa').addEventListener('click', () => {
    const d = kd(); if (!d || anwGesperrt()) return; let n = 0;
    for (const s of d.schueler) if (!anwHeute(s.id)) { anwSetzen(s.id, 'da'); n++; }
    zeichne(); zeigeMeldung(n + ' Schüler als anwesend eingetragen.');
  });

  // ---------- Tag wählen in „Anwesenheit“ (seit Stand .37, Wunsch 29.11.2026, siehe anwWahl): ‹ › je Klasse, Liste „Gehaltene Stunden“ über alle Klassen ----------
  function anwNachbar(r) { // voriger (r < 0) bzw. nächster Unterrichtstag dieser Klasse; heute zählt immer als letzter Tag
    const t = [...new Set([...gehalteneTage(kd()), tagKey()])].sort(), j = anwTk();
    return r < 0 ? t.filter((x) => x < j).pop() : t.find((x) => x > j);
  }
  function anwTagWaehlen(tk, id) {
    if (id && st.klassen[id] && id !== st.klasse) st.klasse = id;
    anwWahl = tk && tk < tagKey() ? tk : null; anwFrei = null; gewaehlt = null;
    if ($('tageDlg').open) $('tageDlg').close();
    zeichne();
  }
  function zeichneTage() {
    const l = $('tageListe'), nur = $('tageNurKlasse').checked, heute = tagKey(), jetzt = anwTk(), zeilen = [];
    l.innerHTML = ''; $('tageKlasse').textContent = kd() ? kd().name : '';
    for (const id of klassenSortiert()) {
      if (nur && id !== st.klasse) continue;
      const d = st.klassen[id];
      for (const tk of gehalteneTage(d)) zeilen.push({ id, d, tk, zeit: ((d.unterricht || {})[tk] || []).filter((x) => x.von).map((x) => x.von + (x.bis ? '–' + x.bis : '')) });
    }
    zeilen.sort((a, b) => b.tk.localeCompare(a.tk) || String(a.zeit[0] || '').localeCompare(String(b.zeit[0] || '')) || a.d.name.localeCompare(b.d.name, 'de'));
    let vorher = null;
    for (const z of zeilen) {
      if (z.tk !== vorher) {
        const h = document.createElement('div'); h.className = 'tage-tag'; vorher = z.tk;
        h.textContent = new Date(z.tk + 'T12:00').toLocaleDateString('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' }) + (z.tk === heute ? ' (heute)' : '');
        l.append(h);
      }
      const tg = (z.d.anwesenheit || {})[z.tk] || {}, n = { da: 0, spaet: 0, weg: 0 };
      for (const s of z.d.schueler) { const e = tg[s.id]; if (e && e.s in n) n[e.s]++; }
      const offen = z.d.schueler.length - n.da - n.spaet - n.weg;
      const b = document.createElement('button'); b.type = 'button'; b.className = 'tage-zeile' + (z.id === st.klasse && z.tk === jetzt ? ' an' : '');
      const zeit = document.createElement('span'); zeit.className = 'tz-zeit'; zeit.textContent = z.zeit.join(', ') || '–';
      const name = document.createElement('b'); name.className = 'tz-name'; name.textContent = z.d.name;
      const zahl = document.createElement('span'); zahl.className = 'tz-zahl';
      zahl.textContent = n.da + n.spaet + n.weg ? '✓ ' + n.da + ' · 🕘 ' + n.spaet + ' · ✕ ' + n.weg + (offen ? ' · ? ' + offen : '') : 'nichts erfasst';
      b.append(zeit, name, zahl); b.addEventListener('click', () => anwTagWaehlen(z.tk, z.id)); l.append(b);
    }
    if (!zeilen.length) l.innerHTML = '<p class="leise">Noch keine gehaltenen Stunden. Sobald du in einer Klasse die Anwesenheit erfasst (oder Stunden aus WebUntis übernommen sind), stehen die Tage hier.</p>';
  }
  $('anwTagZurueck').addEventListener('click', () => { const t = anwNachbar(-1); if (t) anwTagWaehlen(t); });
  $('anwTagVor').addEventListener('click', () => { const t = anwNachbar(1); if (t) anwTagWaehlen(t); });
  $('anwTagHeute').addEventListener('click', () => anwTagWaehlen(null));
  $('anwTagKnopf').addEventListener('click', () => { zeichneTage(); $('tageDlg').showModal(); const a = $('tageListe').querySelector('.an'); if (a) a.scrollIntoView({ block: 'center' }); });
  $('tageNurKlasse').addEventListener('change', zeichneTage);
  $('tageHeute').addEventListener('click', () => anwTagWaehlen(null));
  $('anwTagAendern').addEventListener('change', (e) => { anwFrei = e.target.checked ? anwTk() : null; zeichne(); });
  // Lag die App länger im Hintergrund (z. B. bis zur nächsten Stunde), steht sie wieder auf heute – sonst landete die neue Anwesenheit am alten Tag
  let verstecktSeit = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { verstecktSeit = Date.now(); return; }
    if (anwWahl && verstecktSeit && Date.now() - verstecktSeit > 30 * 60000) { anwWahl = null; anwFrei = null; zeichne(); }
  });

  // ---------- Liste für WebUntis (Wunsch 27.11.2026): Anwesenheit in der Reihenfolge von WebUntis, zum Übertragen von Hand ----------
  // Nachname wie in Moodle (auch mehrteilig: „von Berg“), sonst das letzte Wort. Der getrennte Nachname gilt nur, wenn er noch zum Namen passt
  // (ein späterer CSV-Import ändert nur den ganzen Namen). Bis Stand .43 galt immer das letzte Wort (Lehrer 03.12.2026: M3AH1 stand anders als in WebUntis).
  const untisNach = (s) => { const n = String(s.name).trim(), g = String(s.nachname || '').trim(); if (g && n.endsWith(g)) return g; const t = n.split(/\s+/); return t[t.length - 1] || n; };
  const untisVor = (s) => { const n = String(s.name).trim(); return n.slice(0, n.length - untisNach(s).length).trim(); };
  const untisName = (s) => untisNach(s) + (untisVor(s) ? ', ' + untisVor(s) : '');
  function untisFolge(d) {
    const nachN = d.schueler.slice().sort((a, b) => untisNach(a).localeCompare(untisNach(b), 'de') || untisVor(a).localeCompare(untisVor(b), 'de'));
    const folge = (d.untisReihenfolge || []).map((id) => d.schueler.find((s) => s.id === id)).filter(Boolean);
    if (!folge.length) return nachN;
    // Wer in der gespeicherten Reihenfolge fehlt (später dazugekommen), steht hinter seinem Vorgänger im Alphabet statt am Ende
    nachN.forEach((s, i) => { if (folge.includes(s)) return; folge.splice(i ? folge.indexOf(nachN[i - 1]) + 1 : 0, 0, s); });
    return folge;
  }
  function untisZeilen() {
    const d = kd(), tg = anwTag(d, $('untisTag').value), nur = $('untisNurAbw').checked;
    return untisFolge(d).map((s, i) => {
      const e = tg[s.id];
      return { nr: i + 1, name: untisName(s), art: e ? e.s : 'offen', zeichen: untisZeichenArt(e), status: !e ? 'nicht erfasst' : e.s === 'da' ? 'anwesend' : e.s === 'weg' ? 'fehlt' : anwText(e) };
    }).filter((z) => !nur || z.art !== 'da');
  }
  // Zeichen wie in der WebUntis-App (Wunsch 03.12.2026: „ergänze bitte dort noch die gleichen Symbole“ – nur die Anwesenheit, nicht der Klassenbucheintrag):
  // grüner Haken = anwesend, rote Uhr = abwesend, gelbe Uhr mit Pfeil zurück = später gekommen. Gespiegelt = früher gegangen, gelbe Uhr = zwischendurch weg
  // oder mehrere Zeiten, grau gestrichelt = nicht erfasst (diese drei zeigt das Bild des Lehrers nicht, eigene Ergänzung).
  function untisZeichenArt(e) {
    if (!e) return 'offen';
    if (e.s !== 'spaet') return e.s;
    const z = anwZeiten(e); if (z.length !== 1) return 'mehr';
    return z[0].von && !z[0].bis ? 'ging' : z[0].von && z[0].bis ? 'mehr' : 'kam';
  }
  const UNTIS_ZEICHEN = { // eigene Zeichnung, 24 × 24
    da: ['anwesend', '<circle cx="12" cy="12" r="10"/><path d="M7.5 12.4l3.1 3 5.9-6.3"/>'],
    weg: ['abwesend', '<circle cx="12" cy="12" r="10"/><path d="M12 7v5.2l2.8 3.6"/>'],
    kam: ['später gekommen', '<path d="M3.6 12.6a8.8 8.8 0 1 1 2.5 5.6"/><path d="M1 9.9l2.6 3 3-2.5"/><path d="M12.6 8v4.6h3.6"/>'],
    ging: ['früher gegangen', '<g transform="matrix(-1 0 0 1 24 0)"><path d="M3.6 12.6a8.8 8.8 0 1 1 2.5 5.6"/><path d="M1 9.9l2.6 3 3-2.5"/></g><path d="M11.4 8v4.6H15"/>'],
    mehr: ['zeitweise abwesend', '<circle cx="12" cy="12" r="10"/><path d="M12 7v5.2l2.8 3.6"/>'],
    offen: ['nicht erfasst', '<circle cx="12" cy="12" r="10" stroke-dasharray="3 3.3"/>'],
  };
  const untisZeichen = (art) => { const [text, form] = UNTIS_ZEICHEN[art] || UNTIS_ZEICHEN.offen; return '<svg class="uz uz-' + art + '" viewBox="0 0 24 24" role="img" aria-label="' + text + '"><title>' + text + '</title>' + form + '</svg>'; };
  function zeichneUntis() {
    const t = $('untisTabelle'), z = untisZeilen();
    t.innerHTML = '<tr><th>Nr.</th><th class="uz-spalte"></th><th>Name</th><th>Anwesenheit</th></tr>';
    for (const r of z) {
      const tr = document.createElement('tr'), zelle = (x) => { const td = document.createElement('td'); td.textContent = x; tr.append(td); return td; };
      tr.className = 'u-' + r.art; zelle(r.nr); const u = zelle(''); u.className = 'uz-spalte'; u.innerHTML = untisZeichen(r.zeichen); zelle(r.name); zelle(r.status); t.append(tr);
    }
    if (!z.length) t.insertAdjacentHTML('beforeend', '<tr><td colspan="4" class="leise">Alle anwesend – in WebUntis ist nichts zu ändern.</td></tr>');
  }
  function untisOeffnen() {
    const d = kd(); if (!d) return;
    const tage = Object.keys(d.anwesenheit || {}).filter((t) => Object.keys(d.anwesenheit[t]).length).sort().reverse();
    if (!tage.includes(tagKey())) tage.unshift(tagKey());
    const sel = $('untisTag'); sel.innerHTML = '';
    for (const t of tage) sel.append(new Option(new Date(t + 'T12:00').toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }) + (t === tagKey() ? ' (heute)' : ''), t));
    if (tage.includes(anwTk())) sel.value = anwTk(); // der in „Anwesenheit“ gewählte Tag (seit Stand .37)
    $('untisNamen').value = '';
    $('untisInfo').textContent = (d.untisReihenfolge || []).length ? 'Reihenfolge aus WebUntis ist gespeichert.' : 'Sortiert nach Nachnamen.';
    zeichneUntis(); $('untisDlg').showModal();
  }
  $('untisKnopf').addEventListener('click', untisOeffnen);
  $('untisTag').addEventListener('change', zeichneUntis); $('untisNurAbw').addEventListener('change', zeichneUntis);
  $('untisKopieren').addEventListener('click', async () => {
    const text = untisZeilen().map((r) => r.nr + '. ' + r.name + ' – ' + r.status).join('\n') || 'Alle anwesend.';
    try { await navigator.clipboard.writeText(text); zeigeMeldung('Liste kopiert.'); } catch (e) { alert(text); }
  });
  $('untisUebernehmen').addEventListener('click', () => {
    const d = kd(), zeilen = $('untisNamen').value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    const folge = [], rest = d.schueler.slice(); let unbekannt = 0;
    for (const z of zeilen) { const id = schuelerZuDatei(z, rest); if (id) { folge.push(id); rest.splice(rest.findIndex((s) => s.id === id), 1); } else unbekannt++; }
    if (!folge.length) { alert('Keinen Namen erkannt. Bitte je Zeile einen Namen einfügen, z. B. „Becker, Anna“.'); return; }
    d.untisReihenfolge = folge; zeichne(); zeichneUntis();
    $('untisInfo').textContent = folge.length + ' Namen erkannt' + (unbekannt ? ', ' + unbekannt + (unbekannt === 1 ? ' Zeile' : ' Zeilen') + ' ohne Treffer' : '') + (rest.length ? '; ' + rest.length + (rest.length === 1 ? ' Schüler fehlt' : ' Schüler fehlen') + ' in der Liste und ' + (rest.length === 1 ? 'steht' : 'stehen') + ' nach dem Alphabet dazwischen' : '') + '.';
  });
  $('untisZurueck').addEventListener('click', () => { const d = kd(); d.untisReihenfolge = []; zeichne(); zeichneUntis(); $('untisInfo').textContent = 'Sortiert nach Nachnamen.'; });
  const groesse = () => {
    const d = kd(); if (!d) return;
    const r = Math.min(8, Math.max(1, Number($('reihen').value) || 5)), c = Math.min(10, Math.max(2, Number($('spalten').value) || 6));
    // Wer auf einem wegfallenden Tisch sitzt, käme in „Noch ohne Platz“ – vorher fragen (mit − ist man schnell einen Tipp zu weit)
    const weg = Object.keys(d.plaetze).filter((p) => { const m = /^r(\d+)p(\d+)$/.exec(p); return m && (Number(m[1]) > r || Number(m[2]) > c) && finde(d.plaetze[p]); }).length;
    if (weg && !confirm(weg + (weg === 1 ? ' Schüler sitzt' : ' Schüler sitzen') + ' auf Tischen, die dann wegfallen, und ' + (weg === 1 ? 'kommt' : 'kommen') + ' in „Noch ohne Platz“. Trotzdem ändern?')) {
      $('reihen').value = d.reihen; $('spalten').value = d.spalten; return;
    }
    d.reihen = r; d.spalten = c; zeichne();
  };
  $('reihen').addEventListener('change', groesse); $('spalten').addEventListener('change', groesse);
  document.querySelectorAll('.stufe button[data-feld]').forEach((b) => b.addEventListener('click', () => {
    const f = $(b.dataset.feld), n = Math.min(Number(f.max), Math.max(Number(f.min), (Number(f.value) || 0) + Number(b.dataset.schritt)));
    if (String(n) !== f.value) { f.value = n; groesse(); }
  }));
  $('notenZeigen').addEventListener('change', (e) => { document.body.classList.toggle('noten-zeigen', e.target.checked); zeichneSeite(); });

  // Dialoge: Schließen-Knöpfe und Aktionen
  document.addEventListener('click', (e) => {
    const zu = e.target.closest('[data-zu]'); if (zu) { zu.closest('dialog').close(); return; }
    const a = e.target.closest('[data-aktion]'); if (!a) return;
    const offen = a.closest('dialog'); if (offen) offen.close();
    ({ import: importOeffnen, fotos: fotosOeffnen, klassen: klassenOeffnen, kriterien: kriterienOeffnen, sichern: sicherungSpeichern,
       laden: () => $('sicherungDatei').click(), beispiel: beispielAnlegen, moodleKlasse: mkOeffnen, shkKlasse: shkOeffnen, kopfAlle: kopfAlleEinpassen, zurueckholen: zurueckOeffnen,
       wochen: () => wochenOeffnen() })[a.dataset.aktion]();
  });
  $('menueKnopf').addEventListener('click', () => { $('nurVorname').checked = !!st.nurVorname; $('menueDlg').showModal(); });
  $('nurVorname').addEventListener('change', (e) => { if (e.target.checked) st.nurVorname = true; else delete st.nurVorname; zeichne(); });

  // ---------- Vollbild (Wunsch 27.11.2026) ----------
  // iPad-Safari kann Vollbild für die ganze Seite; der Knopf erscheint nur, wo der Browser es anbietet. Zweites Tippen beendet es.
  const vbAn = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  if (!(document.fullscreenEnabled || document.webkitFullscreenEnabled)) $('vollbildKnopf').hidden = true;
  $('vollbildKnopf').addEventListener('click', () => {
    const d = document, e = d.documentElement;
    if (vbAn()) { const x = d.exitFullscreen || d.webkitExitFullscreen; if (x) x.call(d); return; }
    const f = e.requestFullscreen || e.webkitRequestFullscreen; if (!f) return;
    const r = f.call(e); if (r && r.catch) r.catch(() => zeigeMeldung('Vollbild ist hier nicht möglich.'));
  });
  const vbStand = () => { const an = vbAn(); $('vollbildKnopf').classList.toggle('an', an); $('vollbildKnopf').title = an ? 'Vollbild beenden' : 'Vollbild'; };
  document.addEventListener('fullscreenchange', vbStand); document.addEventListener('webkitfullscreenchange', vbStand);

  // ---------- Klassen und Schüler ----------
  function klassenOeffnen() { zeichneKlassenDlg(); $('klassenDlg').showModal(); }
  function zeichneKlassenDlg() {
    const d = kd();
    $('klasseBereich').hidden = !d;
    if (!d) return;
    $('klasseTitel').textContent = d.name; $('klasseName').value = d.name;
    const t = $('schuelerListe'); t.innerHTML = '<tr><th>Name</th><th>E-Mail-Adresse (für den Export)</th><th></th></tr>';
    for (const s of d.schueler.slice().sort((a, b) => a.name.localeCompare(b.name, 'de'))) {
      const tr = document.createElement('tr');
      const n = document.createElement('td'); n.textContent = s.name;
      const m = document.createElement('td');
      const mi = document.createElement('input'); mi.type = 'email'; mi.value = s.mail || ''; mi.placeholder = 'fehlt';
      mi.addEventListener('change', () => { s.mail = mi.value.trim(); sichern(); }); m.append(mi);
      const x = document.createElement('td'); const xb = document.createElement('button'); xb.className = 'gefahr'; xb.textContent = 'entfernen';
      xb.addEventListener('click', () => { if (schuelerEntfernen(s)) zeichneKlassenDlg(); });
      x.append(xb); tr.append(n, m, x); t.append(tr);
    }
  }
  $('klasseAnlegen').addEventListener('click', () => {
    const n = $('neueKlasse').value.trim(); if (!n) { $('neueKlasse').focus(); return; }
    klasseAnlegen(n); $('neueKlasse').value = ''; gewaehlt = null; zeichneKlassenDlg(); zeichne();
  });
  $('klasseUmbenennen').addEventListener('click', () => { const d = kd(); const n = $('klasseName').value.trim(); if (d && n) { d.name = n; zeichneKlassenDlg(); zeichne(); } });
  $('klasseLoeschen').addEventListener('click', () => {
    const d = kd(); if (!d) return;
    if (!confirm('Klasse „' + d.name + '“ mit ' + d.schueler.length + ' Schülern, allen Bewertungen und Fotos löschen? Das lässt sich nicht rückgängig machen.')) return;
    for (const s of d.schueler) { if (fotos.has(s.id)) { moodleFoto(s.id, null); originalMerken(s.id, null); } fotos.delete(s.id); DB.loesch('fotos', s.id).catch(() => {}); }
    delete st.klassen[st.klasse]; st.klasse = klassenSortiert()[0] || null; gewaehlt = null; zeichneKlassenDlg(); zeichne();
  });
  // Einen Schüler mit Bewertungen, Anwesenheit und Foto aus der Klasse nehmen (Klassenliste und Seitenspalte); true = entfernt
  function schuelerEntfernen(s) {
    const d = kd(); if (!d || !confirm(s.name + ' mit allen Bewertungen, der Anwesenheit und dem Foto aus der Klasse „' + d.name + '“ entfernen?\nDas lässt sich nicht rückgängig machen.')) return false;
    d.schueler = d.schueler.filter((y) => y.id !== s.id); const p = platzVon(s.id); if (p) delete d.plaetze[p];
    for (const r of Object.values(d.raeume || {})) for (const [pl, id] of Object.entries(r.plaetze || {})) if (id === s.id) delete r.plaetze[pl]; // auch in den anderen Räumen
    delete d.protokoll[s.id]; for (const tag of Object.values(d.anwesenheit || {})) if (tag) delete tag[s.id];
    if (fotos.has(s.id)) { moodleFoto(s.id, null); originalMerken(s.id, null); } fotos.delete(s.id); DB.loesch('fotos', s.id).catch(() => {});
    if (gewaehlt === s.id) gewaehlt = null; zeichne(); zeigeMeldung(s.name + ' ist aus der Klasse „' + d.name + '“ entfernt.');
    return true;
  }
  // Einzelnen Schüler direkt aus „Sitzplan bearbeiten“ aufnehmen (Wunsch 27.11.2026: „zusätzlich einzelne Schüler anlegen oder auch löschen“)
  $('schuelerPlus').addEventListener('click', () => {
    const d = kd(); if (!d) return;
    $('sdKlasse').textContent = d.name; for (const f of ['sdVorname', 'sdNachname', 'sdMail']) $(f).value = '';
    $('schuelerDlg').showModal(); $('sdVorname').focus();
  });
  const sdAnlegen = () => {
    const d = kd(), v = $('sdVorname').value.trim(), n = $('sdNachname').value.trim(); if (!d) return;
    if (!v && !n) { $('sdVorname').focus(); return; }
    const s = { id: neueId('s'), name: (v + ' ' + n).trim(), mail: $('sdMail').value.trim() };
    if (v && n) { s.vorname = v; s.nachname = n; } // getrennt wie aus Moodle: auch Doppelvornamen stimmen bei „nur Vorname“
    d.schueler.push(s); freiSetzen(d, [s.id]); $('schuelerDlg').close(); zeichne();
    zeigeMeldung(s.name + (platzVon(s.id) ? ' sitzt jetzt auf dem ersten freien Tisch – zum Umsetzen hinziehen.' : ' liegt in „Noch ohne Platz“ – auf einen Tisch ziehen.'));
  };
  $('sdAnlegen').addEventListener('click', sdAnlegen);
  $('sdVorname').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('sdNachname').focus(); } });
  $('sdNachname').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('sdMail').focus(); } });
  $('sdMail').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); sdAnlegen(); } });
  // ---------- Räume: Dialog (Knopf an der Tafel und „+ Raum …“ in „Sitzplan bearbeiten“) ----------
  function raumOeffnen(zumHinzufuegen) {
    const d = kd(); if (!d) return;
    zeichneRaumDlg(); $('rdNeu').value = ''; $('rdErster').value = '';
    $('raumDlg').showModal(); if (zumHinzufuegen || !d.raeume) (d.raeume ? $('rdNeu') : $('rdErster')).focus();
  }
  function zeichneRaumDlg() {
    const d = kd(); if (!d) return;
    $('rdKlasse').textContent = d.name;
    const l = $('rdListe'); l.innerHTML = '';
    if (!d.raeume) l.innerHTML = '<div class="leise">Diese Klasse hat bisher einen Sitzplan ohne Raumnamen. Gib ihm unten einen Namen und lege den zweiten Raum an.</div>';
    for (const rid of raumListe(d)) {
      const r = d.raeume[rid], z = document.createElement('div'); z.className = 'zeile raum-zeile';
      const w = document.createElement('button'); w.className = 'raum-name' + (rid === d.raum ? ' an' : ''); w.textContent = r.name + (rid === d.raum ? ' (zu sehen)' : '');
      w.title = rid === d.raum ? 'Dieser Sitzplan ist gerade zu sehen' : 'Zu diesem Raum wechseln';
      w.addEventListener('click', () => { raumWechseln(d, rid); gewaehlt = null; $('raumDlg').close(); zeichne(); zeigeMeldung('Raum „' + r.name + '“'); });
      const u = document.createElement('button'); u.textContent = 'umbenennen';
      u.addEventListener('click', () => { const n = prompt('Neuer Name für den Raum „' + r.name + '“:', r.name); if (n && n.trim()) { r.name = n.trim(); zeichneRaumDlg(); zeichne(); } });
      z.append(w, u);
      if (raumListe(d).length > 1) {
        const x = document.createElement('button'); x.className = 'gefahr'; x.textContent = 'löschen';
        x.addEventListener('click', () => {
          if (!confirm('Raum „' + r.name + '“ mit seinem Sitzplan löschen? Schüler, Bewertungen und Anwesenheit bleiben erhalten.')) return;
          raumLoeschen(d, rid); zeichneRaumDlg(); zeichne();
        });
        z.append(x);
      }
      l.append(z);
    }
    $('rdErsterZeile').hidden = !!d.raeume;
    // Vorschläge: Raumnamen aus allen Klassen, damit derselbe Raum überall gleich heißt
    const namen = new Set(); for (const k of Object.values(st.klassen)) for (const r of Object.values(k.raeume || {})) namen.add(r.name);
    $('raumNamen').innerHTML = ''; for (const n of [...namen].sort((a, b) => a.localeCompare(b, 'de'))) { const o = document.createElement('option'); o.value = n; $('raumNamen').append(o); }
  }
  const rdHinzu = () => {
    const d = kd(); if (!d) return;
    const vorher = raumName(d) || $('rdErster').value.trim() || 'Raum 1';
    const name = $('rdNeu').value.trim() || 'Raum ' + (raumListe(d).length + (d.raeume ? 1 : 2));
    const schonDa = d.raeume ? raumListe(d).map((rid) => d.raeume[rid].name) : [vorher];
    if (schonDa.some((n) => n.toLowerCase() === name.toLowerCase())) { zeigeMeldung('Den Raum „' + name + '“ gibt es in dieser Klasse schon.'); $('rdNeu').focus(); return; }
    raumHinzu(d, name, vorher); gewaehlt = null; $('raumDlg').close();
    // gleich umstellen können (Wunsch: „… wenn man den dann verschiebt und umstellt …“)
    const b = document.querySelector('.modus button[data-m="bearbeiten"]'); if (modus !== 'bearbeiten' && b) b.click(); else zeichne();
    zeigeMeldung('Raum „' + name + '“ angelegt mit dem Sitzplan von „' + vorher + '“. Jetzt umstellen – das bleibt nur in „' + name + '“.');
  };
  $('raumKnopf').addEventListener('click', () => raumOeffnen(false));
  $('raumWahl').addEventListener('change', (e) => {
    const d = kd(); if (!d) return;
    if (e.target.value === '__raeume') { e.target.value = d.raum; raumOeffnen(false); return; }
    raumWechseln(d, e.target.value); gewaehlt = null; zeichne();
  });
  $('raumPlus').addEventListener('click', () => raumOeffnen(true));
  $('rdHinzu').addEventListener('click', rdHinzu);
  $('rdNeu').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); rdHinzu(); } });
  $('rdErster').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('rdNeu').focus(); } });

  $('schuelerAnlegen').addEventListener('click', () => {
    const d = kd(); const n = $('neuName').value.trim(); if (!d || !n) { $('neuName').focus(); return; }
    const s = { id: neueId('s'), name: n, mail: $('neuMail').value.trim() };
    d.schueler.push(s); freiSetzen(d, [s.id]); $('neuName').value = ''; $('neuMail').value = ''; zeichneKlassenDlg(); zeichne();
  });

  // ---------- Teilnehmer aus Moodle (CSV) ----------
  function csvLesen(text) {
    text = text.replace(/^﻿/, '');
    const erste = text.split(/\r?\n/)[0] || '';
    const trenn = [';', ',', '\t'].map((t) => [t, erste.split(t).length]).sort((a, b) => b[1] - a[1])[0][0];
    const zeilen = []; let feld = '', zeile = [], inQ = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inQ) { if (c === '"') { if (text[i + 1] === '"') { feld += '"'; i++; } else inQ = false; } else feld += c; }
      else if (c === '"') inQ = true;
      else if (c === trenn) { zeile.push(feld); feld = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; zeile.push(feld); zeilen.push(zeile); zeile = []; feld = ''; }
      else feld += c;
    }
    if (feld !== '' || zeile.length) { zeile.push(feld); zeilen.push(zeile); }
    return zeilen.filter((z) => z.some((f) => f.trim() !== ''));
  }
  function teilnehmerAusCsv(zeilen) {
    for (let kz = 0; kz < Math.min(5, zeilen.length); kz++) {
      const kopf = zeilen[kz].map((x) => x.trim().toLowerCase());
      const such = (re) => kopf.findIndex((x) => re.test(x));
      const vor = such(/^(vorname|first ?name)$/), nach = such(/^(nachname|last ?name|surname)$/);
      const voll = such(/^(?!.*(benutzer|user ?name|anmelde)).*name/);
      const mail = such(/mail/), rolle = such(/^(rolle|rollen|roles?)$/);
      if (vor < 0 && voll < 0) continue;
      const liste = [];
      for (const z of zeilen.slice(kz + 1)) {
        const name = (vor >= 0 && nach >= 0 ? (z[vor] || '').trim() + ' ' + (z[nach] || '').trim() : (z[voll >= 0 ? voll : vor] || '')).trim().replace(/\s+/g, ' ');
        if (!name) continue;
        const r = rolle >= 0 ? (z[rolle] || '') : '';
        liste.push({ name, mail: mail >= 0 ? (z[mail] || '').trim() : '', rolle: r, an: !/lehr|trainer|teacher|manager|leit/i.test(r) });
      }
      return { liste, mitMail: mail >= 0 };
    }
    return null;
  }
  let importListe = [];
  function importOeffnen() {
    importListe = []; $('importVorschau').innerHTML = ''; $('importUebernehmen').disabled = true;
    const z = $('importZiel'); z.innerHTML = '';
    for (const id of klassenSortiert()) { const o = document.createElement('option'); o.value = id; o.textContent = 'in Klasse ' + st.klassen[id].name; z.append(o); }
    const o = document.createElement('option'); o.value = '+neu'; o.textContent = 'als neue Klasse'; z.append(o);
    z.value = kd() ? st.klasse : '+neu'; $('importNeuName').hidden = z.value !== '+neu';
    $('importDlg').showModal();
  }
  $('importZiel').addEventListener('change', (e) => { $('importNeuName').hidden = e.target.value !== '+neu'; });
  $('csvWaehlen').addEventListener('click', () => $('csvDatei').click());
  $('csvDatei').addEventListener('change', async () => {
    const f = $('csvDatei').files[0]; $('csvDatei').value = ''; if (!f) return;
    const v = $('importVorschau');
    let erg = null;
    try { erg = teilnehmerAusCsv(csvLesen(await f.text())); } catch (e) { erg = null; }
    if (!erg || !erg.liste.length) { v.innerHTML = '<div class="meldung warn">In dieser Datei habe ich keine Spalte mit Namen gefunden. Bitte die CSV-Datei aus Moodle nehmen.</div>'; $('importUebernehmen').disabled = true; return; }
    importListe = erg.liste;
    v.innerHTML = '';
    if (!erg.mitMail) v.insertAdjacentHTML('beforeend', '<div class="meldung warn">Die Datei hat keine E-Mail-Spalte. Ohne E-Mail-Adresse lässt sich später nichts nach Moodle exportieren (von Hand ergänzbar).</div>');
    const t = document.createElement('table');
    t.innerHTML = '<tr><th>übernehmen</th><th>Name</th><th>E-Mail-Adresse</th><th>Rolle</th></tr>';
    for (const p of importListe) {
      const tr = document.createElement('tr');
      const c = document.createElement('td'); const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = p.an; cb.style.width = '22px'; cb.style.height = '22px';
      cb.addEventListener('change', () => { p.an = cb.checked; }); c.append(cb);
      tr.append(c); [p.name, p.mail || '–', p.rolle || ''].forEach((x) => { const td = document.createElement('td'); td.textContent = x; tr.append(td); });
      t.append(tr);
    }
    v.append(t); $('importUebernehmen').disabled = false;
  });
  $('importUebernehmen').addEventListener('click', () => {
    const wahl = importListe.filter((p) => p.an); if (!wahl.length) return;
    const ziel = $('importZiel').value;
    if (ziel === '+neu') { const n = $('importNeuName').value.trim(); if (!n) { $('importNeuName').focus(); return; } klasseAnlegen(n); }
    else st.klasse = ziel;
    const d = kd(); let neu = 0, da = 0; const neueIds = [];
    for (const p of wahl) {
      const m = p.mail.toLowerCase();
      const alt = d.schueler.find((s) => (m && (s.mail || '').toLowerCase() === m) || s.name.toLowerCase() === p.name.toLowerCase());
      if (alt) { alt.name = p.name; if (p.mail) alt.mail = p.mail; da++; }
      else { const s = { id: neueId('s'), name: p.name, mail: p.mail }; d.schueler.push(s); neueIds.push(s.id); neu++; }
    }
    freiSetzen(d, neueIds);
    $('importDlg').close(); gewaehlt = null; zeichne();
    banner(''); zeigeMeldung('Übernommen: ' + neu + ' neu' + (da ? ', ' + da + ' schon vorhanden (aktualisiert)' : '') + '.');
  });
  let meldungTimer = null;
  function zeigeMeldung(text) { const b = $('banner'); b.textContent = text; b.hidden = false; clearTimeout(meldungTimer); meldungTimer = setTimeout(() => { if (b.textContent === text) b.hidden = true; }, 5000); }

  // ---------- Kriterien ----------
  function kriterienOeffnen() { zeichneKriterien(); $('kriterienDlg').showModal(); }
  // Löschen nur ohne Bewertungen, sonst höchstens ausblenden (Wunsch 03.12.2026: „… wenn schon Kriterien befüllt sind, dann soll man sie nicht löschen können, sondern nur
  // maximal eben ausblenden.“). Gezählt wird über alle Klassen. Ausgeblendet = nicht mehr zum Bewerten; vorhandene Bewertungen zählen weiter in die Note (aus: true).
  function zeichneKriterien() {
    const l = $('kriterienListe'); l.innerHTML = '';
    for (const k of st.kriterien.filter((x) => !x.aus)) {
      const z = document.createElement('div'); z.className = 'zeile'; z.style.marginBottom = '6px';
      const n = document.createElement('input'); n.type = 'text'; n.value = k.name; n.addEventListener('input', () => { k.name = n.value; sichern(); });
      const g = document.createElement('input'); g.type = 'number'; g.min = 0; g.max = 5; g.value = k.gewicht; g.title = 'Gewicht'; g.inputMode = 'numeric';
      g.addEventListener('input', () => { k.gewicht = Math.max(0, Number(g.value) || 0); sichern(); });
      const anzahl = bewertungenZu(k.id), x = document.createElement('button');
      if (anzahl) {
        x.textContent = 'ausblenden'; x.title = anzahl + (anzahl === 1 ? ' Bewertung' : ' Bewertungen') + ' – deshalb nicht löschbar';
        x.addEventListener('click', () => { k.aus = true; zeichneKriterien(); sichern(); });
      } else {
        x.textContent = 'löschen'; x.className = 'gefahr';
        x.addEventListener('click', () => {
          if (bewertungenZu(k.id)) { zeichneKriterien(); return; } // inzwischen von einem anderen Gerät bewertet
          if (!confirm('Kriterium „' + k.name + '“ löschen? Es gibt noch keine Bewertung dazu.')) return;
          st.kriterien.splice(st.kriterien.indexOf(k), 1); st.kriterienGeloescht = (st.kriterienGeloescht || []).filter((y) => y.id !== k.id).concat({ id: k.id, name: k.name, gewicht: k.gewicht });
          zeichneKriterien(); sichern();
        });
      }
      z.append(n, g, x); l.append(z);
    }
    const aus = st.kriterien.filter((x) => x.aus);
    if (aus.length) { const t = document.createElement('p'); t.className = 'leise'; t.style.margin = '10px 0 6px'; t.textContent = 'Ausgeblendet (vorhandene Bewertungen zählen weiter):'; l.append(t); }
    for (const k of aus) {
      const z = document.createElement('div'); z.className = 'zeile krit-aus'; z.style.marginBottom = '6px';
      const n = document.createElement('span'), b = bewertungenZu(k.id); n.textContent = k.name + ' (' + b + (b === 1 ? ' Bewertung' : ' Bewertungen') + ')';
      const w = document.createElement('button'); w.textContent = 'wieder einblenden'; w.addEventListener('click', () => { delete k.aus; zeichneKriterien(); sichern(); });
      z.append(n, w); l.append(z);
    }
  }
  $('kritNeu').addEventListener('click', () => {
    const neu = { id: neueId('k'), name: 'Neues Kriterium', gewicht: 1 }; st.kriterien.push(neu); zeichneKriterien(); sichern();
    const f = [...$('kriterienListe').querySelectorAll('input[type="text"]')].pop(); if (f) { f.focus(); f.select(); } // gleich den Namen eintippen
  });
  $('kriterienDlg').addEventListener('close', () => zeichne());

  // ---------- Datei abgeben (iPad: Teilen-Menü → „In Dateien sichern“) ----------
  async function dateiAbgeben(name, inhalt, typ) {
    const datei = new File([inhalt], name, { type: typ });
    if (navigator.canShare && navigator.share) {
      let darf = false; try { darf = navigator.canShare({ files: [datei] }); } catch (e) { darf = false; }
      if (darf) {
        try { await navigator.share({ files: [datei], title: name }); return 'geteilt'; }
        catch (e) { if (e && e.name === 'AbortError') return 'abgebrochen'; }
      }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(datei); a.download = name;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    return 'geladen';
  }

  // ---------- Export nach Moodle ----------
  const sichtbar = (e) => !!(e.text && e.sichtbar); // Bemerkung mit Häkchen „für den Schüler sichtbar“ (Stand .48) – nur sie kommt in die Rückmeldung
  // Tipps eines Kriteriums, nach Auftrag gebündelt (Stand .50, Vorschlag 12): „++ + bei „Nur 230 Volt?“, o bei „Hält die Leiter?““. Tipps ohne gemerkten Auftrag stehen
  // wie bisher ohne Zusatz – eine Rückmeldung ganz ohne Aufträge sieht genau so aus wie bis Stand .49.
  const werteMitAuftrag = (l) => {
    const gruppen = new Map();
    for (const e of l) { const a = e.auftrag || ''; if (!gruppen.has(a)) gruppen.set(a, []); gruppen.get(a).push(ZEIG(e.w)); }
    return [...gruppen].map(([a, w]) => w.join(' ') + (a ? ' bei „' + a + '“' : '')).join(', ');
  };
  const exportZeilen = () => {
    const zr = $('zeitraum').value, datum = new Date().toLocaleDateString('de-DE');
    return schueler().map((s) => {
      const nv = noteVon(s.id, zr); if (nv.note === null && !eintraege(s.id, zr).some(sichtbar)) return null;
      // Kopf wie die Zeile im Notenkurs (Noten in Moodle Nr. 35, Stand .49): „Arbeiten im Unterricht, 1. Halbjahr 2026/27, Stand …“ – bis .48 „Projektkompetenz, …“
      const teile = [AIU + ', ' + zeitraumName(zr) + ', Stand ' + datum + (nv.note === null ? '' : ': Note ' + komma(nv.note))];
      for (const k of st.kriterien) {
        const w = eintraege(s.id, zr).filter((e) => e.k === k.id && e.w);
        if (w.length) teile.push(k.name + ': ' + werteMitAuftrag(w) + ' (Ø ' + komma(nv.je[k.id].m) + (nv.je[k.id].tage > 1 ? ' aus ' + nv.je[k.id].tage + ' Tagen' : '') + ')');
      }
      const bem = eintraege(s.id, zr).filter(sichtbar).map((e) => new Date(e.zeit).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) + (e.auftrag ? ' (bei „' + e.auftrag + '“)' : '') + ' ' + e.text);
      if (bem.length) teile.push('Bemerkungen: ' + bem.join('; '));
      return { s, note: nv.note, punkte: nv.note === null ? '' : punkte(nv.note), feedback: teile.join('\n') };
    }).filter(Boolean).sort((a, b) => a.s.name.localeCompare(b.s.name, 'de'));
  };
  function zeichneExport() {
    const t = $('exportTabelle'), z = exportZeilen();
    const ohne = z.filter((r) => !r.s.mail).length, zr = $('zeitraum').value;
    const nurApp = schueler().reduce((n, s) => n + eintraege(s.id, zr).filter((e) => e.text && !e.sichtbar).length, 0);
    $('exportWarnung').innerHTML = (ohne ? '<div class="meldung warn">Bei ' + ohne + ' Schülern fehlt die E-Mail-Adresse. Sie fehlen in der Datei für Moodle (ergänzen unter Mehr … › Klassen und Schüler).</div>' : '')
      + (nurApp ? '<div class="meldung">' + nurApp + (nurApp === 1 ? ' Bemerkung bleibt' : ' Bemerkungen bleiben') + ' nur in der App (ohne Häkchen „für den Schüler sichtbar“). Die Spalte „Rückmeldung“ zeigt genau den Text, den der Schüler liest.</div>' : '');
    t.innerHTML = '<tr><th>Name</th><th>E-Mail-Adresse</th><th>Note</th><th>Punkte in Moodle*</th><th>Rückmeldung – genau so liest es der Schüler</th></tr>';
    if (!z.length) t.insertAdjacentHTML('beforeend', '<tr><td colspan="5" class="leise">Im gewählten Zeitraum gibt es noch keine Bewertungen.</td></tr>');
    for (const r of z) {
      const tr = document.createElement('tr');
      [r.s.name, r.s.mail || 'fehlt', r.note === null ? '–' : komma(r.note), r.punkte, r.feedback].forEach((x, i) => { const td = document.createElement('td'); td.textContent = x; if (i === 4) td.style.whiteSpace = 'pre-line'; tr.append(td); });
      t.append(tr);
    }
    t.insertAdjacentHTML('beforeend', '<tr><td colspan="5" class="leise">* Linearer Schlüssel: Note 1,0 = 100 Punkte, 3,5 = 50 Punkte, 6,0 = 0 Punkte.</td></tr>');
    $('csvKnopf').disabled = !z.some((r) => r.s.mail);
  }
  $('exportKnopf').addEventListener('click', () => {
    if (!kd()) { (IN_MOODLE ? mkOeffnen : importOeffnen)(); return; }
    for (const o of $('zeitraum').options) if (['hj', 'hjv', 'sj'].includes(o.value)) o.textContent = zeitraumName(o.value);
    zeichneExport(); $('exportDlg').showModal(); if (IN_MOODLE) mdVorbereiten();
  });
  $('zeitraum').addEventListener('change', () => { zeichneExport(); if (IN_MOODLE) mdVorbereiten(); }); // die Zeile im Notenkurs hängt am Halbjahr (Nr. 37)
  $('csvKnopf').addEventListener('click', () => {
    const esc = (x) => '"' + String(x).replace(/"/g, '""') + '"';
    const sp = $('spalteName').value.trim() || 'Projektkompetenz';
    const zeilen = [['E-Mail-Adresse', sp, 'Feedback'].map(esc).join(';')]
      .concat(exportZeilen().filter((r) => r.s.mail).map((r) => [r.s.mail, r.punkte, r.feedback].map(esc).join(';')));
    const datum = new Date().toISOString().slice(0, 10);
    dateiAbgeben('moodle-' + sauber(kd().name) + '-' + sauber(sp) + '-' + datum + '.csv', '﻿' + zeilen.join('\r\n'), 'text/csv');
  });

  // ---------- Große Bilder gleich beim Einlesen verkleinern ----------
  // Zwischenablage, Kamera (12 Megapixel) oder große Dateien: längste Seite höchstens 1600 Pixel, sonst wird das iPad langsam.
  // Gespeichert wird ohnehin nur ein Ausschnitt mit 320 × 320 Pixeln.
  const MAX_KANTE = 1600, MAX_BYTES = 2 * 1024 * 1024;
  function bildVerkleinern(datei) {
    return new Promise((res) => {
      const url = URL.createObjectURL(datei), img = new Image();
      img.onload = () => {
        const w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, MAX_KANTE / Math.max(w, h));
        if (k === 1 && datei.size <= MAX_BYTES) { URL.revokeObjectURL(url); res(datei); return; }
        const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
        const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob((b) => res(b ? new File([b], String(datei.name || 'Bild').replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }) : datei), 'image/jpeg', 0.9);
      };
      img.onerror = () => { URL.revokeObjectURL(url); res(datei); };
      img.src = url;
    });
  }

  // ---------- Foto aufnehmen, zuschneiden, speichern ----------
  const C = 600;
  const foto = { s: null, img: null, url: null, zoom: 1, ox: 0, oy: 0, origNeu: false };
  // Originale (höchstens 800 px) und die Zuschnitt-Einstellung s.zuschnitt = { zoom, ox, oy } merken, damit ein gespeichertes Foto später
  // neu verschoben und gezoomt werden kann (Wunsch 27.11.2026). Ablage: Gerät „fotos“ › Schlüssel „o:<id>“ (in Moodle nur bis zum Senden),
  // Moodle „Meine Dateien“ › klassen-app/fotos/original/<id>.jpg. Fotos von vorher haben kein Original: dann dient der Ausschnitt als Original.
  function originalVon(img) {
    const k = Math.min(1, 800 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  }
  // null heißt: Es gibt SICHER kein Original (Moodle antwortet 404). Ist Moodle nicht erreichbar oder die Anmeldung abgelaufen, gibt es einen Fehler – seit die
  // Fotos im Arbeitsspeicher liegen (Stand .34), würde „Foto nachbessern“ sonst das echte Original in Moodle durch den kleinen Ausschnitt ersetzen.
  async function originalLaden(id) {
    try { const d = await DB.lies('fotos', 'o:' + id); if (d) return d; } catch (e) { /* weiter in Moodle */ }
    if (IN_MOODLE) {
      const u = MO.adresse(ORIG_ORDNER, id + '.jpg') + '?v=' + MO.rev;
      if (MO.origAuftraege.has(id) && !MO.origAuftraege.get(id)) return null; // gerade entfernt, noch nicht gesendet
      if (offlineAn() && (MO.origVer.get(id) || '').split(':')[0] === String((st.fotoV || {})['o:' + id] || 0)) { // liegt auf dem Gerät, in der aktuellen Fassung
        try { const d = await OFF.lies('originale', id); if (d) return d; } catch (e) { /* weiter in Moodle */ }
      }
      let r = null; try { r = await mitFrist(15000, (signal) => fetch(u, { credentials: 'same-origin', signal })); } catch (e) { /* nicht erreichbar */ }
      if (r && r.status === 404) return null;
      if (r && r.ok && !/^text\//i.test(r.headers.get('content-type') || '')) return u; // Text = Anmeldeseite statt Bild
      throw new Error('original');
    }
    return null;
  }
  function originalMerken(id, daten) { // daten = data-URL, null = löschen
    if (daten) DB.schreib('fotos', 'o:' + id, daten).catch(() => {}); else DB.loesch('fotos', 'o:' + id).catch(() => {});
    if (IN_MOODLE) { bildGeaendert('o:' + id); MO.origOffen.delete(id); MO.origAuftraege.set(id, daten); moodleMerken(true); }
  }
  function fotoOeffnen(s) {
    foto.s = s; foto.img = null; foto.origNeu = false; foto.angefasst = false; $('fotoKopfInfo').textContent = '';
    $('fotoName').textContent = s.name; $('zuschnitt').hidden = true; $('fotoHinweis').hidden = true;
    $('fotoSpeichern').disabled = true; $('fotoLoeschen').hidden = !fotos.has(s.id); $('fotoDlg').showModal();
    if (fotos.has(s.id)) fotoBearbeiten(s);
  }
  // Vorhandenes Foto zum Verschieben/Zoomen öffnen: Original mit gemerkter Einstellung, sonst den gespeicherten Ausschnitt.
  async function fotoBearbeiten(s) {
    let orig; try { orig = await originalLaden(s.id); } catch (e) { if (foto.s === s && !foto.img) $('fotoHinweis').hidden = false; return; }
    const quelle = orig || fotos.get(s.id); if (!quelle || foto.s !== s) return;
    const z = (orig && s.zuschnitt) || { zoom: 1, ox: 0, oy: 0 };
    const img = new Image();
    img.onload = () => {
      if (foto.s !== s || foto.img) return; // inzwischen ein neues Bild gewählt
      foto.img = img; foto.origNeu = !orig; foto.zoom = z.zoom; foto.ox = z.ox; foto.oy = z.oy;
      fotoBegrenzen(); $('zuschnitt').hidden = false; $('fotoSpeichern').disabled = false; fotoZeichnen();
      if (!(orig && s.zuschnitt && s.zuschnitt.hand)) kopfAuto(false); // ohne eigene (von Hand gesetzte) Einstellung: Kopf automatisch einpassen
    };
    img.src = quelle;
  }
  $('fotoKameraKnopf').addEventListener('click', () => $('fotoKamera').click());
  $('fotoDateiKnopf').addEventListener('click', () => $('fotoDatei').click());
  for (const inp of [$('fotoKamera'), $('fotoDatei')]) inp.addEventListener('change', () => { const f = inp.files && inp.files[0]; inp.value = ''; if (f) fotoLaden(f); });
  async function fotoLaden(datei) {
    datei = await bildVerkleinern(datei);
    if (foto.url) URL.revokeObjectURL(foto.url);
    foto.url = URL.createObjectURL(datei);
    const img = new Image();
    img.onload = () => { foto.img = img; foto.origNeu = true; foto.angefasst = false; foto.zoom = 1; foto.ox = 0; foto.oy = 0; $('zuschnitt').hidden = false; $('fotoSpeichern').disabled = false; fotoZeichnen(); kopfAuto(false); };
    img.onerror = () => alert('Dieses Bild lässt sich nicht öffnen.');
    img.src = foto.url;
  }
  // Zuschnitt = genau das Foto auf dem Tisch, auf dem iPad wie am PC (Wunsch 27.11.2026 ~23:57: „… Aber dass der Rahmen auch der ist, der dann später auch angezeigt
  // wird auf dem Tablet oder auf dem PC.“). Seit Stand .32 das Grundformat (Wunsch 28.11.2026 ~09:20: „… in dieses Format wird dann das Bild, das hochgeladen wird oder
  // eingefügt wird, eben hinzugefügt und da soll es eben skalierbar sein und verschiebbar, so dass man es dann in diesen Rahmen einfügen kann.“): Rahmen = Foto 5 : 6,
  // der Namensstreifen steht darunter (nicht mehr auf dem Foto); gespeichert wird 400 × 480. Ältere Fotos (400 × 500, 400 × 400, 400 × 300) passt „cover“ ein.
  const CH = C / FOTO_FORMAT, STREIFEN_H = Math.round(C * STREIFEN), AUS_B = 400, AUS_H = Math.round(AUS_B / FOTO_FORMAT);
  const zuschnittMass = (img, zoom) => { const sc = Math.max(C / img.naturalWidth, CH / img.naturalHeight) * zoom; return { w: img.naturalWidth * sc, h: img.naturalHeight * sc }; };
  const fotoMass = () => zuschnittMass(foto.img, foto.zoom);
  // Verschieben auch über den Rahmen hinaus (Wunsch 27.11.2026 ~14:32: „… soll man es auch über den Rahmen hinaus verschieben können, so falls das
  // Bild groß ist, dass man es eben auch entsprechend positionieren kann.“): Das Bild darf bis auf einen Rest von 20 % des Feldes hinausgeschoben
  // werden. Größe 0,3- bis 8-fach. Frei gewordene Fläche: seit Stand .30 das Foto stark unscharf und aufgehellt statt Weiß (Wunsch 27.11.2026 ~23:58:
  // „… dass einfach immer der ganze Kopf zu sehen ist, aber dass der das Feld entsprechend ausfüllt.“ – bei engen Hochformat-Fotos passt der ganze Kopf nur,
  // wenn das Foto schmaler ist als der Tisch).
  const fotoBegrenzen = () => { foto.zoom = Math.max(0.3, Math.min(8, foto.zoom)); const m = fotoMass(), mx = (m.w + C) / 2 - C * 0.2, my = (m.h + CH) / 2 - CH * 0.2; foto.ox = Math.max(-mx, Math.min(mx, foto.ox)); foto.oy = Math.max(-my, Math.min(my, foto.oy)); };
  const unscharfe = new WeakMap(); // je Bild ein winziges Abbild (wird groß gezogen = unscharf; ctx.filter kennt Safari nicht)
  function unscharfMalen(ctx, g, gh, img, x, y, w, h) {
    let k = unscharfe.get(img);
    if (!k) {
      const klein = document.createElement('canvas'); klein.width = 10; klein.height = Math.max(1, Math.round(10 * img.naturalHeight / img.naturalWidth)); klein.getContext('2d').drawImage(img, 0, 0, klein.width, klein.height);
      k = document.createElement('canvas'); k.width = 80; k.height = Math.max(1, Math.round(80 * klein.height / klein.width)); const kx = k.getContext('2d'); kx.imageSmoothingEnabled = true; kx.drawImage(klein, 0, 0, k.width, k.height);
      unscharfe.set(img, k);
    }
    const sc = Math.max(g / w, gh / h, 1), bw = w * sc * 1.15, bh = h * sc * 1.15; // deckend, an der Lage des Fotos ausgerichtet
    const bx = Math.min(0, Math.max(g - bw, x + w / 2 - bw / 2)), by = Math.min(0, Math.max(gh - bh, y + h / 2 - bh / 2));
    ctx.imageSmoothingEnabled = true; ctx.drawImage(k, bx, by, bw, bh);
    ctx.fillStyle = 'rgba(255,255,255,.28)'; ctx.fillRect(0, 0, g, gh);
  }
  const zuschnittMalen = (ctx, g, img, z) => {
    const m = zuschnittMass(img, z.zoom), f = g / C, gh = CH * f, x = (C / 2 - m.w / 2 + z.ox) * f, y = (CH / 2 - m.h / 2 + z.oy) * f, w = m.w * f, h = m.h * f;
    if (x > 0.5 || y > 0.5 || x + w < g - 0.5 || y + h < gh - 0.5) unscharfMalen(ctx, g, gh, img, x, y, w, h); else { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, g, gh); }
    ctx.drawImage(img, x, y, w, h);
  };
  const fotoMalen = (ctx, g) => zuschnittMalen(ctx, g, foto.img, foto);
  // Anzeige (Wunsch 27.11.2026 ~23:56: „Wenn ich bei Bewerten das Foto ausrichte, da sieht man gar nicht die Grenzen außenrum, mein verschiebtes Foto auf weißem
  // Grund und man sieht nicht, was ist jetzt der angezeigte Bereich.“): um das Feld ein dunkler Rand, in dem das Foto abgedunkelt weitergeht; das Feld selbst ist
  // der Tisch (weiß umrandet). Seit Stand .32 ist das Feld das Foto 5 : 6; der Namensstreifen steht wie auf dem Tisch DARUNTER (verdeckt das dunkle Umfeld).
  const RAND = Math.round(C * 0.15), cv = $('fotoCanvas');
  cv.width = C + 2 * RAND; cv.height = CH + STREIFEN_H + 2 * RAND;
  function fotoZeichnen() {
    const ctx = cv.getContext('2d'), W = cv.width, H = cv.height, m = fotoMass();
    ctx.fillStyle = '#2b2f36'; ctx.fillRect(0, 0, W, H);
    ctx.save(); ctx.translate(RAND, RAND);
    ctx.drawImage(foto.img, C / 2 - m.w / 2 + foto.ox, CH / 2 - m.h / 2 + foto.oy, m.w, m.h); // außerhalb des Felds: das Foto, gleich abgedunkelt
    ctx.fillStyle = 'rgba(28,31,36,.68)'; ctx.beginPath(); ctx.rect(-RAND, -RAND, W, H); ctx.rect(0, 0, C, CH); ctx.fill('evenodd');
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, C, CH); ctx.clip(); fotoMalen(ctx, C); ctx.restore(); // im Feld genau das, was gespeichert wird
    ctx.fillStyle = '#fff'; ctx.fillRect(0, CH, C, STREIFEN_H); // Namensstreifen unter dem Foto
    ctx.fillStyle = '#1d2330'; ctx.font = '600 ' + Math.round(STREIFEN_H * 0.62) + 'px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(foto.s ? kartenName(foto.s) : 'Name', C / 2, CH + STREIFEN_H / 2, C * 0.94);
    ctx.lineWidth = 4; ctx.strokeStyle = '#fff'; ctx.strokeRect(-2, -2, C + 4, CH + 4);
    ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(0,0,0,.18)'; ctx.beginPath(); ctx.moveTo(0, CH + 0.5); ctx.lineTo(C, CH + 0.5); ctx.stroke(); // Kante Foto | Streifen
    ctx.restore();
  }
  // Verschieben mit einem Finger, Größe mit zwei Fingern (Wunsch 27.11.2026 ~23:57: „… die Größe ändern von den Bildern bitte nicht unten über diesen
  // Schieberegler, sondern einfach, dass man mit zwei Finger größer oder kleiner ziehen kann und verschieben.“); am PC Mausrad bzw. Zwei-Finger-Geste am Touchpad.
  const finger = new Map(); let geste = null;
  const imFeld = (e) => { const r = cv.getBoundingClientRect(), f = cv.width / r.width; return { x: (e.clientX - r.left) * f - RAND, y: (e.clientY - r.top) * f - RAND }; };
  const zoomUm = (p, faktor) => { // der Punkt p (Feldkoordinaten) bleibt beim Vergrößern an seiner Stelle
    const alt = foto.zoom; foto.zoom = Math.max(0.3, Math.min(8, alt * faktor)); const k = foto.zoom / alt;
    foto.ox = p.x - C / 2 - (p.x - C / 2 - foto.ox) * k; foto.oy = p.y - CH / 2 - (p.y - CH / 2 - foto.oy) * k;
  };
  const gesteNeu = () => { const p = [...finger.values()];
    geste = p.length >= 2 ? { mitte: { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 }, abstand: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) } : p.length === 1 ? { punkt: p[0] } : null; };
  cv.addEventListener('pointerdown', (e) => { if (!foto.img) return; try { cv.setPointerCapture(e.pointerId); } catch (x) { /* egal */ } finger.set(e.pointerId, imFeld(e)); gesteNeu(); });
  cv.addEventListener('pointermove', (e) => {
    if (!finger.has(e.pointerId) || !geste || !foto.img) return; finger.set(e.pointerId, imFeld(e));
    const p = [...finger.values()];
    if (p.length >= 2 && geste.mitte) {
      const mitte = { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 }, abstand = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
      foto.ox += mitte.x - geste.mitte.x; foto.oy += mitte.y - geste.mitte.y;
      if (geste.abstand > 10 && abstand > 10) zoomUm(mitte, abstand / geste.abstand);
      geste = { mitte, abstand };
    } else if (p.length === 1 && geste.punkt) { foto.ox += p[0].x - geste.punkt.x; foto.oy += p[0].y - geste.punkt.y; geste = { punkt: p[0] }; }
    else return;
    foto.angefasst = true; fotoBegrenzen(); fotoZeichnen();
  });
  const fingerWeg = (e) => { finger.delete(e.pointerId); gesteNeu(); };
  cv.addEventListener('pointerup', fingerWeg); cv.addEventListener('pointercancel', fingerWeg);
  cv.addEventListener('wheel', (e) => { if (!foto.img) return; e.preventDefault(); zoomUm(imFeld(e), Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015))); foto.angefasst = true; fotoBegrenzen(); fotoZeichnen(); }, { passive: false });
  cv.addEventListener('gesturestart', (e) => e.preventDefault()); // Safari: kein Zoomen der ganzen Seite

  // Kopf automatisch einpassen (Wunsch 27.11.2026 ~23:58: „Mach eine Autojustierung, dass einfach immer der ganze Kopf zu sehen ist, aber dass der das Feld
  // entsprechend ausfüllt.“): Gesichtserkennung pico (pico.js + facefinder.bin, MIT, Nenad Markus) läuft nur auf dem Gerät – kein Bild verlässt es. Aus dem
  // Gesicht wird der Kopf samt Haaren geschätzt; er füllt die Fläche über dem Namensstreifen. Danach rückt das Foto an den Rand, damit möglichst kein Weiß bleibt,
  // ohne den Kopf anzuschneiden. Läuft bei neuen Fotos und beim Öffnen ohne eigene Einstellung; Knopf „Kopf automatisch einpassen“ jederzeit.
  let kopfFinder = null;
  function kopfFinderLaden() {
    if (!kopfFinder) {
      kopfFinder = (async () => {
        const v = IN_MOODLE ? '?v=' + STAND : '';
        if (!window.pico) await new Promise((ok, nein) => { const s = document.createElement('script'); s.src = 'pico.js' + v; s.onload = ok; s.onerror = () => nein(new Error('pico.js fehlt')); document.head.append(s); });
        const r = await fetch('facefinder.bin' + v, { credentials: 'same-origin' }); if (!r.ok) throw new Error('facefinder.bin: ' + r.status);
        return window.pico.unpack_cascade(new Int8Array(await r.arrayBuffer()));
      })();
      kopfFinder.catch(() => { kopfFinder = null; }); // beim nächsten Mal neu versuchen
    }
    return kopfFinder;
  }
  async function kopfFinden(img) {
    const finde = await kopfFinderLaden(), f = Math.min(1, 480 / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * f)), h = Math.max(1, Math.round(img.naturalHeight * f));
    const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.drawImage(img, 0, 0, w, h);
    const rgba = x.getImageData(0, 0, w, h).data, grau = new Uint8Array(w * h);
    for (let i = 0; i < grau.length; i++) grau[i] = (2 * rgba[4 * i] + 7 * rgba[4 * i + 1] + rgba[4 * i + 2]) / 10;
    const dets = window.pico.cluster_detections(window.pico.run_cascade({ pixels: grau, nrows: h, ncols: w, ldim: w }, finde,
      { shiftfactor: 0.1, minsize: Math.max(20, Math.round(Math.min(w, h) * 0.1)), maxsize: Math.max(w, h), scalefactor: 1.1 }), 0.2).filter((d) => d[3] > 5);
    if (!dets.length) return null;
    const d = dets.sort((a, b) => b[2] * Math.min(b[3], 40) - a[2] * Math.min(a[3], 40))[0]; // das größte sichere Gesicht (im Porträt das einzige)
    return { x: d[1] / f, y: d[0] / f, s: d[2] / f };
  }
  // Kopf samt Haaren im Verhältnis zur Gesichtsgröße s von pico, ab der Gesichtsmitte. Abgeglichen am 28.11.2026 (nur Zahlen, im Browser des Lehrers): 82 von 83
  // Fotos und 55 von 56 Originalen erkannt; mit 0,62 / 0,48 liegt der Kopf im Original im Mittel bei 8 % bis 79 % der Bildhöhe, nur einmal minimal darüber.
  const KOPF = { oben: 0.62, unten: 0.48, breit: 1.1 };
  // Seit Stand .32 liegt kein Namensstreifen mehr auf dem Foto: Der Kopf füllt das ganze Feld 5 : 6 (meist in der Breite), senkrecht etwas über der Mitte
  // (40 % der freien Höhe darüber, 60 % darunter – dort Hals und Schultern).
  function kopfZuschnitt(img, k) {
    const W = img.naturalWidth, H = img.naturalHeight, basis = Math.max(C / W, CH / H), frei = CH, rand = CH * 0.03;
    const hoch = (KOPF.oben + KOPF.unten) * k.s, breit = KOPF.breit * k.s;
    const zoom = Math.max(0.3, Math.min(8, Math.min((frei - 2 * rand) / hoch, (C - 2 * rand) / breit) / basis)), sc = basis * zoom, mw = W * sc, mh = H * sc;
    const kopfOben = rand + Math.max(0, frei - 2 * rand - hoch * sc) * 0.4;
    let ox = mw / 2 - k.x * sc, oy = kopfOben - CH / 2 + mh / 2 - (k.y - KOPF.oben * k.s) * sc; // Kopf waagrecht mittig, senkrecht etwas über der Mitte
    const lage = () => { const l = C / 2 - mw / 2 + ox, t = CH / 2 - mh / 2 + oy;
      return { l, t, r: l + mw, b: t + mh, kl: l + (k.x - breit / 2) * sc, kr: l + (k.x + breit / 2) * sc, ko: t + (k.y - KOPF.oben * k.s) * sc, ku: t + (k.y + KOPF.unten * k.s) * sc }; };
    // nur in der Richtung, in der das Foto den Tisch ganz füllen kann – sonst bliebe die Lücke auf der anderen Seite und der Kopf säße schief
    let a = lage();
    if (mh >= CH) { if (a.t > 0) oy -= Math.min(a.t, Math.max(0, a.ko - rand / 2)); else if (a.b < CH) oy += Math.min(CH - a.b, Math.max(0, frei - rand / 2 - a.ku)); }
    a = lage();
    if (mw >= C) { if (a.l > 0) ox -= Math.min(a.l, Math.max(0, a.kl - rand / 2)); else if (a.r < C) ox += Math.min(C - a.r, Math.max(0, C - rand / 2 - a.kr)); }
    return { zoom: Math.round(zoom * 1000) / 1000, ox: Math.round(ox * 10) / 10, oy: Math.round(oy * 10) / 10 };
  }
  async function kopfAuto(knopf) {
    const img = foto.img, s = foto.s, info = $('fotoKopfInfo'), kn = $('fotoKopf'); if (!img) return;
    kn.disabled = true; info.textContent = 'Kopf wird gesucht …';
    let kopf = null, fehler = null; try { kopf = await kopfFinden(img); } catch (e) { fehler = e; }
    kn.disabled = false; if (foto.img !== img || foto.s !== s) return; // inzwischen ein anderes Bild
    if (!kopf) { info.textContent = fehler ? 'Automatisch geht gerade nicht (' + (fehler.message || fehler) + ').' : 'Kein Gesicht gefunden – bitte von Hand einpassen.'; return; }
    if (foto.angefasst && !knopf) { info.textContent = ''; return; } // inzwischen selbst verschoben: das gilt
    Object.assign(foto, kopfZuschnitt(img, kopf)); foto.angefasst = false; fotoBegrenzen(); fotoZeichnen();
    info.textContent = 'Kopf automatisch eingepasst.';
  }
  $('fotoKopf').addEventListener('click', () => kopfAuto(true));
  // Alle Fotos der Klasse auf einmal (Menü „Mehr …“): Quelle ist das Original, sonst das bisherige Foto (wird dann zum Original, damit später nachgebessert
  // werden kann). Von Hand eingepasste (zuschnitt.hand) bleiben, wie sie sind; ohne gefundenes Gesicht bleibt das Foto unverändert.
  const bildLaden = (quelle) => new Promise((ok, nein) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => nein(new Error('Bild lässt sich nicht laden')); i.src = quelle; });
  async function kopfAlleEinpassen() {
    const d = kd(); if (!d) return;
    const mitFoto = d.schueler.filter((s) => fotos.has(s.id)), liste = mitFoto.filter((s) => !(s.zuschnitt && s.zuschnitt.hand)), hand = mitFoto.length - liste.length;
    if (!liste.length) { zeigeMeldung(hand ? 'Alle Fotos dieser Klasse sind von Hand eingepasst – nichts zu tun.' : 'In dieser Klasse gibt es noch keine Fotos.'); return; }
    if (!confirm(liste.length + ' Fotos der Klasse „' + d.name + '“ automatisch einpassen: der ganze Kopf, das Feld ausgefüllt.' + (hand ? '\n' + hand + ' von Hand eingepasste bleiben, wie sie sind.' : '') + '\n\nWeiter?')) return;
    let n = 0, ohne = 0, i = 0, abgebrochen = false;
    MO.sperre++;
    try { for (const s of liste) {
      zeigeMeldung('Fotos werden eingepasst … ' + (++i) + ' von ' + liste.length);
      let orig; try { orig = await originalLaden(s.id); } catch (e) { abgebrochen = true; break; } // ohne das Original nichts anfassen
      let img = null; try { img = await bildLaden(orig || fotos.get(s.id)); } catch (e) { ohne++; continue; }
      let k = null; try { k = await kopfFinden(img); } catch (e) { /* ohne Erkennung */ }
      if (!k) { ohne++; continue; }
      const z = kopfZuschnitt(img, k), out = document.createElement('canvas'); out.width = AUS_B; out.height = AUS_H; zuschnittMalen(out.getContext('2d'), AUS_B, img, z);
      const daten = out.toDataURL('image/jpeg', 0.85);
      try { await DB.schreib('fotos', s.id, daten); } catch (e) { ohne++; continue; }
      if (!orig) originalMerken(s.id, originalVon(img));
      s.zuschnitt = z; fotos.set(s.id, daten); moodleFoto(s.id, daten); n++;
    } } finally { MO.sperre--; }
    zeichne();
    zeigeMeldung(n + (n === 1 ? ' Foto' : ' Fotos') + ' automatisch eingepasst' + (ohne ? '; bei ' + ohne + ' kein Gesicht gefunden – bitte von Hand (im Reiter „Sitzplan“ das Bild antippen)' : '') + '.'
      + (abgebrochen ? ' Abgebrochen: Die Originalfotos in Moodle sind gerade nicht erreichbar (kein Internet oder Anmeldung abgelaufen). Die übrigen Fotos sind unverändert.' : ''));
  }
  $('fotoSpeichern').addEventListener('click', async () => {
    if (!foto.img || !foto.s) return;
    const out = document.createElement('canvas'); out.width = AUS_B; out.height = AUS_H; fotoMalen(out.getContext('2d'), AUS_B); // 5 : 6 wie das Foto auf dem Tisch (seit Stand .32)
    const daten = out.toDataURL('image/jpeg', 0.85);
    try { await DB.schreib('fotos', foto.s.id, daten); } catch (e) { alert('Das Foto ließ sich nicht speichern: ' + (e && e.message || e)); return; }
    if (foto.origNeu) originalMerken(foto.s.id, originalVon(foto.img));
    foto.s.zuschnitt = { zoom: Math.round(foto.zoom * 1000) / 1000, ox: Math.round(foto.ox * 10) / 10, oy: Math.round(foto.oy * 10) / 10 };
    if (foto.angefasst) foto.s.zuschnitt.hand = true; // von Hand eingepasst: beim nächsten Öffnen nicht automatisch überschreiben
    fotos.set(foto.s.id, daten); moodleFoto(foto.s.id, daten); $('fotoDlg').close(); zeichne();
  });
  $('fotoLoeschen').addEventListener('click', async () => {
    if (!foto.s || !confirm('Foto von ' + foto.s.name + ' entfernen?')) return;
    await DB.loesch('fotos', foto.s.id).catch(() => {}); fotos.delete(foto.s.id); moodleFoto(foto.s.id, null);
    originalMerken(foto.s.id, null); delete foto.s.zuschnitt; $('fotoDlg').close(); zeichne();
  });
  $('fotoDlg').addEventListener('close', () => { if (foto.url) { URL.revokeObjectURL(foto.url); foto.url = null; } foto.img = null; finger.clear(); geste = null; cv.getContext('2d').clearRect(0, 0, cv.width, cv.height); });

  // ---------- Bilder aus der Zwischenablage ----------
  // Knopf: liest die Zwischenablage (Safari auf dem iPad fragt mit „Einsetzen“ nach). Strg+V: über das paste-Ereignis unten.
  async function bilderAusZwischenablage() {
    if (!navigator.clipboard || !navigator.clipboard.read) return [];
    const bilder = [];
    for (const t of await navigator.clipboard.read()) {
      const typ = t.types.find((x) => x.startsWith('image/'));
      if (typ) bilder.push(await t.getType(typ));
    }
    return bilder;
  }
  async function zwischenablageNach(ziel) {
    let bilder = [];
    try { bilder = await bilderAusZwischenablage(); } catch (e) { bilder = []; }
    if (!bilder.length) {
      alert('Kein Bild in der Zwischenablage gefunden.\n\nAm Notebook: Bild kopieren und hier Strg+V drücken.\nAm iPad: Foto in „Fotos“ öffnen, Teilen › „Kopieren“, dann hier „Aus Zwischenablage einfügen“ und „Einsetzen“ tippen.');
      return;
    }
    ziel(bilder);
  }
  const alsDatei = (b, i) => (b instanceof File ? b : new File([b], 'Zwischenablage ' + i + '.' + (String(b.type).split('/')[1] || 'png'), { type: b.type }));
  $('fotoEinfuegenKnopf').addEventListener('click', () => zwischenablageNach((b) => fotoLaden(b[0])));
  document.addEventListener('paste', (e) => {
    const cd = e.clipboardData; if (!cd) return;
    const dateien = [...(cd.items || [])].filter((i) => i.kind === 'file' && i.type.startsWith('image/')).map((i) => i.getAsFile()).filter(Boolean);
    if (!dateien.length) return;
    if ($('fotoDlg').open) { e.preventDefault(); fotoLaden(dateien[0]); } else if ($('fotosDlg').open) { e.preventDefault(); fotosHinzu(dateien.map((d, i) => alsDatei(d, fotosNeu.length + i + 1))); }
  });

  // ---------- Viele Fotos auf einmal hochladen und zuordnen ----------
  const falte = (t) => String(t).toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').normalize('NFD').replace(/[̀-ͯ]/g, '');
  const woerter = (t) => falte(t).split(/[^a-z0-9]+/).filter((w) => w.length > 1);
  // Ordnet eine Datei einem Schüler zu, wenn alle Namensteile (oder die Teile vor dem @ der E-Mail-Adresse) im Dateinamen stehen – nur bei genau einem Treffer.
  function schuelerZuDatei(dateiname, schueler) {
    const w = new Set(woerter(String(dateiname).replace(/\.[a-z0-9]+$/i, '')));
    const passt = (teile) => teile.length > 0 && teile.every((x) => w.has(x));
    const treffer = schueler.filter((s) => passt(woerter(s.name)) || (s.mail && woerter(s.mail.split('@')[0]).length > 1 && passt(woerter(s.mail.split('@')[0]))));
    return treffer.length === 1 ? treffer[0].id : '';
  }
  let fotosNeu = []; // { url, name, img, sid, fehler }
  function fotosLeeren() { for (const f of fotosNeu) URL.revokeObjectURL(f.url); fotosNeu = []; }
  function fotosOeffnen() {
    if (!kd()) { alert('Bitte zuerst eine Klasse anlegen oder aus Moodle übernehmen.'); return; }
    fotosLeeren(); zeichneFotosListe(); $('fotosDlg').showModal();
  }
  async function fotosHinzu(dateien) {
    const d = kd(); if (!d) return;
    for (const roh of dateien) {
      if (!roh || !String(roh.type).startsWith('image/')) continue;
      const f = await bildVerkleinern(roh);
      if (!$('fotosDlg').open) return;
      const e = { url: URL.createObjectURL(f), name: roh.name || 'Bild', img: null, sid: schuelerZuDatei(roh.name || '', d.schueler), fehler: false };
      const img = new Image();
      img.onload = () => { e.img = img; zeichneFotosListe(); };
      img.onerror = () => { e.fehler = true; zeichneFotosListe(); };
      img.src = e.url; fotosNeu.push(e);
    }
    zeichneFotosListe();
  }
  function zeichneFotosListe() {
    const d = kd(), liste = $('fotosListe'); liste.innerHTML = '';
    if (!d) return;
    if (!fotosNeu.length) liste.innerHTML = '<p class="leise" style="margin:0">Noch keine Fotos gewählt.</p>';
    const vergeben = new Map(); for (const f of fotosNeu) if (f.sid) vergeben.set(f.sid, (vergeben.get(f.sid) || 0) + 1);
    const sortiert = d.schueler.slice().sort((a, b) => a.name.localeCompare(b.name, 'de'));
    fotosNeu.forEach((f, i) => {
      const z = document.createElement('div'); z.className = 'foto-zeile' + (f.sid && vergeben.get(f.sid) > 1 ? ' doppelt' : '');
      const b = document.createElement('img'); b.src = f.url; b.alt = ''; z.appendChild(b);
      const n = document.createElement('div'); n.className = 'foto-datei'; n.textContent = f.fehler ? f.name + ' – lässt sich nicht öffnen' : f.name; z.appendChild(n);
      const sel = document.createElement('select'); sel.disabled = f.fehler; sel.setAttribute('aria-label', 'Schüler für ' + f.name);
      sel.appendChild(new Option('– nicht zuordnen –', ''));
      for (const s of sortiert) sel.appendChild(new Option(s.name + (fotos.has(s.id) ? ' (hat schon ein Foto)' : ''), s.id));
      sel.value = f.sid; sel.addEventListener('change', () => { f.sid = sel.value; zeichneFotosListe(); }); z.appendChild(sel);
      const x = document.createElement('button'); x.textContent = '✕'; x.title = 'Aus der Liste nehmen';
      x.addEventListener('click', () => { URL.revokeObjectURL(f.url); fotosNeu.splice(i, 1); zeichneFotosListe(); }); z.appendChild(x);
      liste.appendChild(z);
    });
    const bereit = fotosNeu.filter((f) => f.sid && f.img).length, doppelt = [...vergeben.values()].some((v) => v > 1);
    $('fotosInfo').textContent = fotosNeu.length ? bereit + ' von ' + fotosNeu.length + ' zugeordnet' + (doppelt ? ' · ein Name ist doppelt gewählt' : '') : '';
    $('fotosUebernehmen').disabled = !bereit || doppelt;
  }
  $('fotosWaehlen').addEventListener('click', () => $('fotosDateien').click());
  $('fotosDateien').addEventListener('change', () => { const f = [...$('fotosDateien').files]; $('fotosDateien').value = ''; fotosHinzu(f); });
  $('fotosEinfuegen').addEventListener('click', () => zwischenablageNach((b) => fotosHinzu(b.map((x, i) => alsDatei(x, fotosNeu.length + i + 1)))));
  $('fotosUebernehmen').addEventListener('click', async () => {
    const bereit = fotosNeu.filter((f) => f.sid && f.img);
    const ersetzt = bereit.filter((f) => fotos.has(f.sid)).length;
    if (ersetzt && !confirm((ersetzt === 1 ? 'Ein Schüler hat' : ersetzt + ' Schüler haben') + ' schon ein Foto. Ersetzen?')) return;
    let n = 0;
    const d = kd();
    for (const f of bereit) {
      // Kopf automatisch einpassen (seit Stand .30); ohne gefundenes Gesicht: mittig, bei überstehendem Hochformat eher den oberen Teil
      const s = d && d.schueler.find((x) => x.id === f.sid);
      let z = null; try { const k = await kopfFinden(f.img); if (k) z = kopfZuschnitt(f.img, k); } catch (e) { /* ohne Erkennung */ }
      if (!z) z = { zoom: 1, ox: 0, oy: Math.round(Math.max(0, (zuschnittMass(f.img, 1).h - CH) / 2) * 0.6 * 10) / 10 };
      const out = document.createElement('canvas'); out.width = AUS_B; out.height = AUS_H; zuschnittMalen(out.getContext('2d'), AUS_B, f.img, z);
      const daten = out.toDataURL('image/jpeg', 0.85);
      try { await DB.schreib('fotos', f.sid, daten); } catch (e) { alert('Ein Foto ließ sich nicht speichern: ' + (e && e.message || e)); break; }
      fotos.set(f.sid, daten); moodleFoto(f.sid, daten); n++;
      originalMerken(f.sid, originalVon(f.img)); // Original + Einstellung → später nachbessern
      if (s) s.zuschnitt = z;
    }
    $('fotosDlg').close(); zeichne();
    zeigeMeldung(n + (n === 1 ? ' Foto' : ' Fotos') + ' übernommen. Den Ausschnitt kannst du über das Foto des Schülers nachbessern.');
  });
  $('fotosDlg').addEventListener('close', fotosLeeren);

  // ---------- Sicherung ----------
  async function sicherungSpeichern() {
    const jetzt = Date.now();
    const alleFotos = Object.fromEntries(fotos); // samt Originalen „o:<id>“, damit nach dem Laden noch nachgebessert werden kann
    try { for (const [k, v] of await DB.alle('fotos')) if (k.startsWith('o:')) alleFotos[k] = v; } catch (e) { /* ohne Originale */ }
    const daten = JSON.stringify({ app: 'klassen-app', art: 'sicherung', stand: STAND, erstellt: new Date(jetzt).toISOString(), zustand: Object.assign({}, st, { letzteSicherung: jetzt }), fotos: alleFotos });
    const name = 'klassen-app-sicherung-' + new Date(jetzt).toISOString().slice(0, 16).replace(/[T:]/g, '-') + '.json';
    const erg = await dateiAbgeben(name, daten, 'application/json');
    if (erg !== 'abgebrochen') { st.letzteSicherung = jetzt; zeichne(); zeigeMeldung('Sicherung erstellt: ' + name + ' – bitte in „Dateien“ ablegen und ab und zu auf den PC kopieren.'); }
  }
  $('sicherungDatei').addEventListener('change', async () => {
    const f = $('sicherungDatei').files[0]; $('sicherungDatei').value = ''; if (!f) return;
    let s = null; try { s = JSON.parse(await f.text()); } catch (e) { s = null; }
    if (!s || s.app !== 'klassen-app' || !s.zustand || !s.zustand.klassen) { alert('Das ist keine Sicherung der Klassen-App.'); return; }
    const anz = Object.keys(s.zustand.klassen).length;
    if (!confirm('Sicherung vom ' + new Date(s.erstellt).toLocaleString('de-DE') + ' mit ' + anz + ' Klasse(n) laden? Alles, was jetzt in der App steht, wird dabei ersetzt.')) return;
    st = Object.assign(grund(), s.zustand);
    try {
      await DB.leeren('fotos'); fotos.clear();
      for (const [k, v] of Object.entries(s.fotos || {})) { await DB.schreib('fotos', k, v); if (!k.startsWith('o:')) fotos.set(k, v); }
    } catch (e) { alert('Beim Laden der Fotos gab es einen Fehler: ' + (e && e.message || e)); }
    if (!st.klassen[st.klasse]) st.klasse = klassenSortiert()[0] || null;
    gewaehlt = null; zeichne(); zeigeMeldung('Sicherung geladen.');
  });

  // ---------- Beispielklasse (erfundene Namen) ----------
  function beispielAnlegen() {
    const namen = ['Anna Becker', 'Ben Krüger', 'Can Yilmaz', 'David Lang', 'Elif Demir', 'Finn Weber', 'Greta Vogel', 'Hamza Ali', 'Ida Sommer', 'Jonas Fuchs',
      'Kai Brandt', 'Lea Hoffmann', 'Malik Haddad', 'Nina Roth', 'Omar Saleh', 'Paul Winter', 'Quentin Moser', 'Rosa Klein', 'Sami Nowak', 'Tim Berger'];
    klasseAnlegen('Beispielklasse (erfundene Namen)');
    const d = kd();
    d.schueler = namen.map((n) => ({ id: neueId('s'), name: n, mail: n.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ /g, '.') + '@beispiel.invalid' }));
    freiSetzen(d, d.schueler.map((s) => s.id)); gewaehlt = null; zeichne();
  }

  // ---------- Moodle-Fassung (Stufe 2, Wunsch 27.11.2026) ----------
  // Liegt die App als Datei in einem Moodle-Kurs, arbeitet sie mit der Anmeldung des Lehrers (kein Schlüssel nötig):
  // Daten und Fotos in „Meine Dateien“ › klassen-app/ (nur für ihn sichtbar), Klassen aus Moodle-Kursen, Noten direkt in einen
  // Bewertungsaspekt. Auf dem Gerät bleibt nur, was noch nicht gesendet ist. Die Wege sind am 27.11.2026 erprobt (03-Moodle.md).
  const MO = { sk: '', ctx: '', repo: '4', rev: 0, zuletzt: null, bereit: false, laeuft: false, nochmal: false, timer: null, fotoAuftraege: new Map(), origAuftraege: new Map(), kurse: null,
    fotoOffen: new Map(), origOffen: new Map(), fotoVer: new Map(), origVer: new Map(), fotoHolt: false, fotoNochmal: false, fotoTimer: null, // …Offen: noch zu holen, …Ver: vorhandene Version
    konto: '', basis: null, sperre: 0, geprueft: 0, kopieUm: 0, fehler: '', swFehler: '', startHinweis: '', verbunden: '', gepuffert: false, listeFehlt: true, vollstaendig: false, geraetFehlt: new Map(),
    offenSeit: 0, neueFassung: '', fassungUm: 0, fensterUm: 0, geoeffnetUm: 0, // seit Stand .48: roter Streifen, neue Fassung, Fenster beim Öffnen
    uid: 0 }; // seit Stand .49: eigene Moodle-Nutzernummer – die Zeile des Lehrers nie als Schüler übernehmen oder benoten (KRITIK R-M1)
  const ORDNER = '/klassen-app/', FOTO_ORDNER = '/klassen-app/fotos/', ORIG_ORDNER = '/klassen-app/fotos/original/';
  MO.ajax = async (methodname, args, nochmal = true) => {
    try { return await MO.ajax1(methodname, args); } catch (e) {
      // Nach einem neuen Bewertungsaspekt rechnet Moodle die Noten erst neu, wenn die Bewertungsübersicht geöffnet wird.
      if (nochmal && /gradesneedregrading/.test(e.message) && args && args.courseid) {
        await fetch('/grade/report/grader/index.php?id=' + args.courseid, { credentials: 'same-origin' }).then((r) => r.text()).catch(() => {});
        return MO.ajax(methodname, args, false);
      }
      throw e;
    }
  };
  MO.ajax1 = async (methodname, args) => {
    if (!MO.sk) await MO.formular();
    const r = await fetch('/lib/ajax/service.php?sesskey=' + encodeURIComponent(MO.sk) + '&info=' + methodname, {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify([{ index: 0, methodname, args }]) });
    const j = await r.json().catch(() => null), e = Array.isArray(j) ? j[0] : j;
    if (!e) throw new Error('Moodle antwortet nicht (' + r.status + ')');
    if (e.error) { const x = e.exception || e; if (/sesskey|login/i.test(x.errorcode || '')) MO.sk = ''; throw new Error((x.message || x.error || 'Fehler') + (x.errorcode ? ' (' + x.errorcode + ')' : '')); }
    return e.data;
  };
  // „Meine Dateien“ öffnen: liefert Sitzungsschlüssel, Benutzerkontext und einen frischen Entwurfsbereich mit allen vorhandenen Dateien
  MO.formular = async () => {
    const html = await mitFrist(30000, async (signal) => (await fetch('/user/files.php', { credentials: 'same-origin', cache: 'no-store', signal })).text());
    const sk = (html.match(/"sesskey":"([^"]+)"/) || [])[1];
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const feld = doc.querySelector('input[name="files_filemanager"]');
    if (!sk || !feld) throw new Error('anmelden');
    const js = [...doc.querySelectorAll('script')].map((s) => s.textContent).join('\n');
    const ctx = (js.match(/"context":\{"id":(\d+)/) || [])[1];
    if (!ctx) throw new Error('„Meine Dateien“ nicht gefunden');
    if (MO.konto && MO.konto !== ctx) throw new Error('konto'); // 🔴 anderes Moodle-Konto: nichts laden, nichts senden (seit Stand .35)
    MO.sk = sk; MO.ctx = MO.konto = ctx;
    MO.uid = Number((html.match(/"userId":(\d+)/) || [])[1]) || MO.uid; // aus M.cfg der Seite (gemessen 06.12.2026: gleich M.cfg.userId)
    MO.repo = (js.match(/"type":"upload"[^}]*?"id":"?(\d+)/) || [])[1] || MO.repo;
    return { doc, itemid: feld.value };
  };
  MO.adresse = (pfad, name) => '/pluginfile.php/' + MO.ctx + '/user/private' + pfad + encodeURIComponent(name);
  MO.entwurf = async (aktion, daten) => {
    const r = await fetch('/repository/draftfiles_ajax.php?action=' + aktion, { method: 'POST', credentials: 'same-origin', body: new URLSearchParams(Object.assign({ sesskey: MO.sk }, daten)) });
    return r.json().catch(() => null);
  };
  // Dateien in „Meine Dateien“ schreiben oder löschen: [{ pfad, name, blob }] – blob null = löschen. Gespeichert wird wie im Moodle-Fenster.
  MO.schreibe = async (auftraege) => {
    const f = await MO.formular();
    for (const a of auftraege) {
      await MO.entwurf('delete', { itemid: f.itemid, filepath: a.pfad, filename: a.name });
      if (!a.blob) continue;
      const fd = new FormData();
      fd.append('repo_upload_file', a.blob, a.name);
      for (const [k, v] of Object.entries({ sesskey: MO.sk, repo_id: MO.repo, itemid: f.itemid, ctx_id: MO.ctx, savepath: a.pfad, title: a.name, author: '', env: 'filemanager' })) fd.append(k, v);
      const j = await (await fetch('/repository/repository_ajax.php?action=upload', { method: 'POST', credentials: 'same-origin', body: fd })).json().catch(() => null);
      if (!j || j.error || j.event === 'fileexists') throw new Error('Hochladen von ' + a.name + ' ging nicht' + (j && j.error ? ': ' + j.error : ''));
    }
    const form = f.doc.querySelector('form.mform') || f.doc.querySelector('form');
    const fd = new URLSearchParams();
    for (const e of form.elements) { if (!e.name || e.type === 'submit' || e.type === 'button') continue; fd.append(e.name, e.name === 'sesskey' ? MO.sk : e.value); }
    if (!fd.has('sesskey')) fd.append('sesskey', MO.sk);
    fd.set('files_filemanager', f.itemid);
    const erg = await MO.ajax('core_form_dynamic_form', { form: 'core_user\\form\\private_files', formdata: fd.toString() });
    if (!erg || !erg.submitted) throw new Error('Moodle hat „Meine Dateien“ nicht gespeichert');
  };
  // Dateien eines Ordners in „Meine Dateien“: [{ name, groesse }]. 🔴 Eine unbrauchbare Antwort ist ein Fehler, keine leere Liste (sonst gälten alle Fotos als gelöscht).
  MO.liste = async (pfad) => {
    const f = await MO.formular(); const j = await MO.entwurf('list', { itemid: f.itemid, filepath: pfad });
    if (!j || !Array.isArray(j.list)) throw new Error('Dateiliste nicht lesbar');
    return j.list.filter((x) => x.type !== 'folder').map((x) => ({ name: x.filename, groesse: x.size || 0 }));
  };
  // Anmelden über die eigene Adresse: Mit „?anmelden“ geht sie immer ins Netz (sw-moodle.js), Moodle verlangt die Anmeldung und sollte danach hierher zurückführen.
  const anmeldeAdresse = () => location.pathname + '?anmelden=' + Date.now();
  const speicherStand = (t, anmelden) => {
    const e = $('speicherOrt'); if (!e) return; verbindungZeigen();
    if (e.dataset.t === t + (anmelden ? '|a' : '')) return; // unverändert: nicht anfassen
    e.dataset.t = t + (anmelden ? '|a' : ''); e.textContent = t; e.title = t;
    if (anmelden) { const a = document.createElement('a'); a.href = anmeldeAdresse(); a.textContent = 'Jetzt anmelden'; e.append(' ', a); }
  };
  // Anzeige „Mit Moodle verbunden“ / „Momentan nicht mit Moodle verbunden“ / „Mit Moodle verbinden“ (Stand .39, Wunsch 02.12.2026 ~19:30: „… alle 30 Sekunden versucht sich
  // das Gerät mit Moodle zu verbinden und dann zuckelt immer das Bild. … es soll eine Anzeige geben, momentan nicht verbunden mit Moodle oder auch mit Moodle verbinden,
  // dann kann man sich auch in Moodle dann einloggen. Wenn man nicht mit Moodle verbunden ist, dann werden die Daten eben alle offline zwischengespeichert. Sobald wieder
  // eine Moodle-Verbindung da ist, wird wieder mit Moodle synchronisiert.“). Die Anzeige bleibt während der Versuche im Hintergrund stehen und ist immer gleich groß.
  let knopfText = '', knopfTimer = null;
  function verbindungZeigen() {
    const k = $('moodleKnopf'); if (!k || !IN_MOODLE) return;
    const art = MO.fehler === 'anmelden' ? 'anmelden' : MO.fehler ? 'aus' : MO.verbunden ? 'an' : 'start';
    const text = knopfText || (art === 'anmelden' ? 'Mit Moodle verbinden (anmelden)' : MO.fehler === 'konto' ? 'Anderes Moodle-Konto angemeldet' : art === 'aus' ? 'Momentan nicht mit Moodle verbunden'
      : art === 'start' ? 'Moodle: verbinde …' : 'Mit Moodle verbunden · ' + (MO.bereit && moodleOffen() ? 'speichert …' : MO.verbunden));
    const titel = art === 'anmelden' ? 'Antippen: bei Moodle anmelden. Bis dahin bleiben alle Eingaben auf diesem Gerät.'
      : art === 'aus' ? 'Antippen: gleich noch einmal verbinden. Alle Eingaben bleiben auf diesem Gerät und werden gesendet, sobald Moodle wieder erreichbar ist.' : 'Antippen: jetzt mit Moodle abgleichen';
    if (k.dataset.art !== art) k.dataset.art = art;
    if (k.title !== titel) k.title = titel;
    if ($('moodleKnopfText').textContent !== text) $('moodleKnopfText').textContent = text;
    streifenZeigen();
  }
  const knopfSagen = (t, ms) => { knopfText = t; clearTimeout(knopfTimer); if (ms) knopfTimer = setTimeout(() => { knopfText = ''; verbindungZeigen(); }, ms); verbindungZeigen(); };
  async function verbinden() {
    const k = $('moodleKnopf'); if (k.disabled) return; k.disabled = true; knopfSagen('Moodle: verbinde …');
    try {
      const lage = await moodleLage();
      if (lage === 'anmelden') { await puffern(); location.href = anmeldeAdresse(); return; } // erst alles auf dem Gerät sichern, dann zur Anmeldung
      for (let i = 0; i < 100 && MO.laeuft; i++) await new Promise((r) => setTimeout(r, 250));
      await moodleSpeichern();
      knopfSagen(!MO.fehler ? '' : MO.fehler === 'offline' ? 'Kein Internet – bitte WLAN prüfen' : '', MO.fehler === 'offline' ? 6000 : 0);
    } finally { k.disabled = false; if (knopfText === 'Moodle: verbinde …') knopfText = ''; verbindungZeigen(); }
  }
  $('moodleKnopf').addEventListener('click', verbinden);
  // Warum antwortet Moodle nicht? 'offline' = nicht erreichbar, 'anmelden' = erreichbar, aber die Anmeldung ist abgelaufen (Moodle leitet dann zu SCHULE@BW um;
  // im Browser sieht das sonst genauso aus wie kein Internet), 'da' = beides in Ordnung, 'stoerung' = Moodle meldet einen Fehler.
  async function moodleLage() {
    try {
      const r = await mitFrist(10000, (signal) => fetch('/user/files.php', { credentials: 'same-origin', cache: 'no-store', redirect: 'manual', signal }));
      return r.type === 'opaqueredirect' ? 'anmelden' : r.ok ? 'da' : 'stoerung';
    } catch (e) { return 'offline'; }
  }
  const lageText = { offline: 'keine Verbindung zu Moodle', anmelden: 'Moodle-Anmeldung abgelaufen', konto: 'in Moodle ist ein anderes Konto angemeldet' };
  async function moodleDatenLesen() {
    // 🔴 Ohne Ordnernummer (Start ohne Verbindung) wäre die Adresse falsch, und „nicht gefunden“ sähe aus wie „noch nichts gespeichert“ → erst nachholen
    if (!MO.ctx) await MO.formular();
    const r = await mitFrist(20000, async (signal) => {
      const a = await fetch(MO.adresse(ORDNER, 'daten.json') + '?t=' + Date.now(), { credentials: 'same-origin', cache: 'no-store', signal });
      return { status: a.status, ok: a.ok, j: a.ok ? await a.json().catch(() => null) : null };
    });
    if (r.status === 404) { await MO.formular(); return null; } // 404 kommt auch, wenn inzwischen ein anderes Konto angemeldet ist → formular() prüft das
    if (!r.ok || !r.j || r.j.app !== 'klassen-app') throw new Error('daten.json ließ sich nicht lesen (' + r.status + ')');
    return r.j;
  }

  // ---------- Bilder: im Arbeitsspeicher, auf Wunsch auch auf dem Gerät ----------
  // Seit Stand .34 holt die App alle Fotos beim Start einmal (vorher standen dort nur Moodle-Adressen, ohne Verbindung waren die Fotos weg). Seit Stand .35 liegen
  // Fotos und Originale bei eingeschaltetem Offline-Betrieb auch auf dem Gerät. Version eines Bildes = Zähler aus den Daten (st.fotoV, Originale unter „o:<id>“)
  // + Dateigröße in Moodle; nur geänderte Bilder werden neu geholt.
  const istBild = (x) => typeof x === 'string' && x.startsWith('data:');
  const bildVersion = (schluessel, groesse) => ((st.fotoV || {})[schluessel] || 0) + ':' + (groesse || 0);
  const bildGeaendert = (schluessel) => { (st.fotoV = st.fotoV || {})[schluessel] = Date.now(); };
  const alsDatenUrl = (blob) => new Promise((ok, nein) => { const l = new FileReader(); l.onload = () => ok(l.result); l.onerror = () => nein(l.error); l.readAsDataURL(blob); });
  async function bildHolen(url) { // data-URL oder null (gibt es in Moodle nicht)
    const erg = await mitFrist(20000, async (signal) => { const r = await fetch(url, { credentials: 'same-origin', cache: 'no-store', signal }); return { status: r.status, blob: r.ok ? await r.blob() : null }; });
    if (erg.status === 404) return null;
    const kopf = erg.blob ? new Uint8Array(await erg.blob.slice(0, 2).arrayBuffer()) : [];
    if (kopf[0] !== 0xff || kopf[1] !== 0xd8) throw new Error('kein Foto'); // z. B. die Anmeldeseite
    return alsDatenUrl(new Blob([erg.blob], { type: 'image/jpeg' }));
  }
  // Warteschlange abarbeiten, vier gleichzeitig; nach vier Fehlern in Folge ist Schluss. offen: id → { url, v }
  async function schlangeHolen(offen, fertig) {
    const warte = [...offen]; let hintereinander = 0;
    const arbeiter = async () => {
      while (warte.length && hintereinander < 4) {
        const [id, e] = warte.shift(); if (offen.get(id) !== e) continue;
        try {
          const daten = await bildHolen(e.url); hintereinander = 0;
          if (offen.get(id) !== e) continue; // inzwischen neu geladen, neu aufgenommen oder entfernt
          offen.delete(id); if (daten) await fertig(id, e, daten);
        } catch (x) { hintereinander++; }
      }
    };
    await Promise.all([1, 2, 3, 4].map(arbeiter));
  }
  async function moodleFotosLaden() {
    const dateien = await MO.liste(FOTO_ORDNER), da = new Set(); MO.fotoOffen.clear();
    for (const x of dateien) {
      const id = x.name.replace(/\.jpg$/i, ''); da.add(id); if (MO.fotoAuftraege.has(id)) continue;
      const v = bildVersion(id, x.groesse); if (MO.fotoVer.get(id) === v && istBild(fotos.get(id))) continue;
      const e = { url: MO.adresse(FOTO_ORDNER, x.name) + '?v=' + encodeURIComponent(v), v };
      if (!istBild(fotos.get(id))) fotos.set(id, e.url); // ein älteres Foto bleibt sichtbar, bis das neue da ist
      MO.fotoOffen.set(id, e);
    }
    for (const id of [...fotos.keys()]) {
      if (da.has(id) || MO.fotoAuftraege.has(id)) continue; // auf einem anderen Gerät entfernt
      fotos.delete(id); MO.fotoVer.delete(id); geraet(id, (o) => o.loesch('fotos', id)); fotoAuffrischen(id);
    }
    if (offlineAn()) {
      const originale = await MO.liste(ORIG_ORDNER), daO = new Set(); MO.origOffen.clear();
      for (const x of originale) {
        const id = x.name.replace(/\.jpg$/i, ''); daO.add(id); if (MO.origAuftraege.has(id)) continue;
        const v = bildVersion('o:' + id, x.groesse);
        if (MO.origVer.get(id) !== v) MO.origOffen.set(id, { url: MO.adresse(ORIG_ORDNER, x.name) + '?v=' + encodeURIComponent(v), v });
      }
      for (const id of [...MO.origVer.keys()]) if (!daO.has(id) && !MO.origAuftraege.has(id)) await originalAufGeraet(id, null);
    }
    MO.listeFehlt = false; if (MO.fotoOffen.size || MO.origOffen.size) await vollstaendigMerken(false);
    fotosHolen(); // im Hintergrund – der Sitzplan ist sofort da
  }
  async function fotosHolen() {
    if (MO.fotoHolt) { MO.fotoNochmal = true; return; }
    MO.fotoHolt = true; clearTimeout(MO.fotoTimer); MO.fotoTimer = null;
    try {
      do {
        MO.fotoNochmal = false;
        await schlangeHolen(MO.fotoOffen, async (id, e, daten) => {
          fotos.set(id, daten); MO.fotoVer.set(id, e.v); fotoAuffrischen(id); await geraet(id, (o) => o.schreib('fotos', id, { v: e.v, daten }));
        });
        if (offlineAn() && !MO.fotoOffen.size) await schlangeHolen(MO.origOffen, (id, e, daten) => originalAufGeraet(id, daten, e.v));
      } while (MO.fotoNochmal);
      const fehlen = MO.fotoOffen.size, lage = fehlen ? await moodleLage() : '';
      $('fotoStand').textContent = fehlen ? '⚠ ' + fehlen + (fehlen === 1 ? ' Foto ist' : ' Fotos sind') + ' noch nicht geladen' + (lageText[lage] ? ' (' + lageText[lage] + ')' : '') : '';
      if (!MO.listeFehlt && !fehlen && !MO.origOffen.size) await vollstaendigMerken(true);
      if (!fehlen) kopfFinderLaden().catch(() => {}); // Gesichtserkennung gleich mitnehmen, dann geht auch ein neues Foto ohne Verbindung
    } finally { MO.fotoHolt = false; }
    offlineZeigen();
    if (MO.fotoNochmal) { fotosHolen(); return; }
    if (MO.fotoOffen.size || MO.origOffen.size) MO.fotoTimer = setTimeout(fotosHolen, 30000);
  }

  // ---------- Offline-Betrieb (seit Stand .35) ----------
  // Wunsch 28.11.2026 ~23:50: „Es dürfen ruhig Daten auf dem iPad gespeichert werden. Es ist ein Schul-iPad und da sind das Abspeichern der Daten auch erlaubt. Aber die
  // sollen dann immer mit Moodle synchronisiert werden, logischerweise. Es geht nur darum, dass man das iPad eben auch offline betreiben kann.“
  // 🔴 Nur auf Geräten, auf denen der Lehrer den Schalter einschaltet (Menü „Mehr …“) – nie von selbst auf einem PC. Ausschalten löscht die Kopie auf dem Gerät.
  // Eigene Datenbank (OFF), damit ältere App-Stände aus dem Browser-Zwischenspeicher die gespeicherten Fotos nicht für ungesendete halten.
  const OFFLINE_KEY = 'klassen-app-offline';
  const offlineAn = () => { try { return IN_MOODLE && localStorage.getItem(OFFLINE_KEY) === '1'; } catch (e) { return false; } };
  // 🔴 Moodle leert bei einer neuen Moodle-Fassung den ganzen localStorage (lib/amd/src/storagewrapper.js: storage.clear()) – auch unseren Merker. Auf dem Schul-iPad war der
  // Schalter am 02.12.2026 nach einer Moodle-Anmeldung „aus“, obwohl die Kopie vollständig da war; ein Start ohne Internet hätte keine Klassen gezeigt. Die Kopie in der
  // eigenen Datenbank überlebt das, und „Ausschalten“ leert sie → liegt dort ein Stand, war der Schalter an (Stand .40).
  async function offlineHerstellen() {
    if (!IN_MOODLE || offlineAn()) return;
    try {
      if (!indexedDB.databases || !(await indexedDB.databases()).some((d) => d.name === 'klassen-app-offline')) return; // nie eine leere Datenbank anlegen
      if (await OFF.lies('kv', 'stand')) localStorage.setItem(OFFLINE_KEY, '1');
    } catch (e) { /* dann bleibt der Schalter aus */ }
  }
  // Auf dem Gerät speichern; was nicht geklappt hat, steht in MO.geraetFehlt (dann zeigt die App nie „bereit“)
  const geraet = async (was, f) => { if (!offlineAn()) return; try { await f(OFF); MO.geraetFehlt.delete(was); } catch (e) { MO.geraetFehlt.set(was, (e && e.message) || 'Speicher voll?'); } };
  const originalAufGeraet = (id, daten, v) => geraet('o:' + id, async (o) => {
    if (daten) { await o.schreib('originale', id, daten); MO.origVer.set(id, v); } else { MO.origVer.delete(id); await o.loesch('originale', id); }
    await o.schreib('kv', 'origVer', Object.fromEntries(MO.origVer));
  });
  const kopieMerken = () => (MO.basis ? geraet('stand', async (o) => { const um = Date.now(); await o.schreib('kv', 'stand', { rev: MO.rev, konto: MO.konto, json: MO.basis, um }); MO.kopieUm = um; }) : null);
  // Alle Bilder zum Stand auf dem Gerät da? Bleibt über einen Neustart gemerkt: Wird die App geschlossen, bevor ein neues Foto geladen ist, meldet sie nicht „bereit“.
  const vollstaendigMerken = async (ja) => { MO.vollstaendig = ja && !MO.geraetFehlt.size; await geraet('vollstaendig', (o) => o.schreib('kv', 'vollstaendig', MO.vollstaendig)); };
  const zeitText = (t) => new Date(t).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

  // Programm auf dem Gerät: sw-moodle.js (im Moodle-Paket „sw.js“) speichert nur die Programmdateien dieser Fassung und gilt nur für den Ordner der App.
  const SW_ORDNER = (location.pathname.match(/^.*\/content\/\d+\//) || [''])[0], SW_APP = SW_ORDNER.replace(/\d+\/$/, '');
  async function programmSpeichern() {
    if (!('serviceWorker' in navigator) || !SW_ORDNER) throw new Error('dieser Browser kann das Programm nicht speichern');
    const reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
    const sw = reg.active || reg.waiting || reg.installing;
    if (sw && sw.state !== 'activated') {
      await mitFrist(60000, (signal) => new Promise((ok, nein) => {
        const pruefe = () => { if (sw.state === 'activated') ok(); else if (sw.state === 'redundant') nein(new Error('das Programm ließ sich nicht vollständig laden')); };
        sw.addEventListener('statechange', pruefe); signal.addEventListener('abort', () => nein(new Error('Zeit abgelaufen'))); pruefe();
      }));
    }
    MO.swFehler = '';
  }
  async function offlineEin() {
    localStorage.setItem(OFFLINE_KEY, '1'); MO.geraetFehlt.clear(); await vollstaendigMerken(false);
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    await kopieMerken();
    if (standDaten && !standDaten.alt) standMerken(standDaten.klasse, { perlen: standDaten.perlen, schueler: [...standDaten.values()] }, standDaten.um); // den schon gelesenen Bearbeitungsstand gleich mit (Stand .50)
    for (const [id, daten] of fotos) if (istBild(daten) && MO.fotoVer.has(id)) await geraet(id, (o) => o.schreib('fotos', id, { v: MO.fotoVer.get(id), daten }));
    MO.listeFehlt = true; offlineZeigen(); moodleSpeichern(); // lädt auch die Originalfotos, unabhängig vom Programm
    try { await programmSpeichern(); } catch (e) { MO.swFehler = (e && e.message) || 'Fehler'; }
  }
  async function offlineAus() {
    localStorage.removeItem(OFFLINE_KEY); MO.origVer.clear(); MO.origOffen.clear(); MO.geraetFehlt.clear(); MO.kopieUm = 0; MO.vollstaendig = false;
    for (const s of ['kv', 'fotos', 'originale']) await OFF.leeren(s);
    if ('serviceWorker' in navigator && SW_APP) for (const r of await navigator.serviceWorker.getRegistrations()) if (new URL(r.scope).pathname.startsWith(SW_APP)) await r.unregister();
    if ('caches' in window && SW_APP) for (const n of await caches.keys()) if (n.startsWith('klassen-app-moodle|' + SW_APP)) await caches.delete(n);
    await offlineZeigen();
  }
  // Was liegt wirklich auf dem Gerät? Gezählt wird im Gerätespeicher, nicht im Arbeitsspeicher.
  async function offlineZeigen() {
    if (!IN_MOODLE) return;
    const an = offlineAn(), e = $('offlineInfo'); let bereit = false;
    if (!$('offlineAn').disabled) $('offlineAn').checked = an;
    e.hidden = !an;
    if (an) {
      let stand = null, f = 0, o = 0, programm = false, fehler = [...MO.geraetFehlt.values()][0] || '';
      try { stand = await OFF.lies('kv', 'stand'); f = (await OFF.schluessel('fotos')).length; o = (await OFF.schluessel('originale')).length; } catch (x) { fehler = (x && x.message) || 'Speicher nicht lesbar'; }
      try { const r = 'serviceWorker' in navigator && SW_ORDNER ? await navigator.serviceWorker.getRegistration(SW_ORDNER) : null; programm = !!(r && r.active); } catch (x) { /* kein Service Worker */ }
      const wartet = MO.fotoOffen.size + MO.origOffen.size;
      bereit = programm && !!stand && !wartet && !fehler && MO.vollstaendig;
      e.textContent = (bereit ? '✓ Bereit für den Betrieb ohne Internet. ' : '⏳ Noch nicht vollständig. ')
        + 'Auf diesem Gerät: Programm ' + (programm ? '✓' : MO.swFehler ? '⚠ ' + MO.swFehler : 'fehlt noch') + ', Daten ' + (stand ? 'vom ' + zeitText(stand.um) : 'fehlen noch') + ', '
        + f + ' Fotos, ' + o + ' Originalfotos' + (wartet ? ' (' + wartet + ' Bilder fehlen noch)' : '') + '.' + (fehler ? ' ⚠ Speichern auf dem Gerät klappt nicht: ' + fehler : '');
    }
    offlineBereit = bereit; $('stand').textContent = 'Stand ' + STAND + (bereit ? ' · offline bereit ✓' : '');
  }
  $('offlineAn').addEventListener('change', async (ev) => {
    const schalter = ev.target, an = schalter.checked;
    if (an && !confirm('Klassen, Namen, Fotos, Bewertungen und Anwesenheit auf diesem Gerät speichern?\n\nNur auf dem Schul-iPad mit Codesperre einschalten, nicht auf einem fremden oder gemeinsam genutzten Gerät.')) { schalter.checked = false; return; }
    if (!an && !confirm('Die Kopie auf diesem Gerät löschen? In Moodle bleibt alles erhalten.' + (moodleOffen() ? '\n\nNoch nicht gesendete Eingaben bleiben gemerkt, bis sie in Moodle sind.' : ''))) { schalter.checked = true; return; }
    schalter.disabled = true;
    try { await (an ? offlineEin() : offlineAus()); } catch (x) { alert('Das hat nicht ganz geklappt: ' + ((x && x.message) || x)); }
    schalter.disabled = false; offlineZeigen();
  });

  // ---------- Abgleich mit Moodle ----------
  // MO.rev / MO.basis: der letzte gemeinsame Stand mit Moodle (Zeitstempel und Inhalt). Hat inzwischen ein anderes Gerät gespeichert, führt abgleich.js beide Stände
  // zusammen (seit Stand .35, vorher überschrieb einer den anderen). Ungesendetes liegt immer mit seinem gemeinsamen Stand auf dem Gerät. Geht nur die Antwort von Moodle
  // verloren, ist der „andere“ Stand der eigene – das Zusammenführen ändert dann nichts.
  const moodleOffen = () => JSON.stringify(st) !== MO.zuletzt || MO.fotoAuftraege.size > 0 || MO.origAuftraege.size > 0;
  // Nicht mitten in einer Eingabe einen anderen Stand einsetzen (offene Fenster, Ziehen, Textfelder, „Alle Fotos einpassen“)
  const beschaeftigt = () => !!zug || MO.sperre > 0 || !!document.querySelector('dialog[open]')
    || !!(document.activeElement && document.activeElement.matches('textarea, input:not([type]), input[type=text], input[type=time], input[type=number], input[type=date]'));
  const sobaldFrei = () => { if (beschaeftigt()) MO.timer = setTimeout(sobaldFrei, 2000); else moodleSpeichern(); }; // wartet ohne Anfragen an Moodle
  // 🔴 Eine zurückgenommene Eingabe darf nicht im Gerätespeicher liegen bleiben (Stand .43): Auf dem Schul-iPad stand am 02.12.2026 ein sofort zurückgestelltes „anwesend“ noch als
  // ungesendet dort und wäre beim nächsten Start wieder aufgetaucht. MO.gepuffert = auf dem Gerät liegt etwas Ungesendetes → sobald nichts mehr offen ist, wird es gelöscht.
  function puffern() {
    MO.gepuffert = moodleOffen();
    if (!MO.gepuffert) MO.offenSeit = 0; else if (!MO.offenSeit) MO.offenSeit = Date.now(); // seit wann etwas nicht in Moodle ist (roter Streifen, Stand .48)
    const p = moodleOffen() ? DB.schreibAlle('kv', [['ausstehend', st], ['ausstehendInfo', { rev: MO.rev, basis: MO.basis, konto: MO.konto, seit: MO.offenSeit }]])
      : DB.loeschAlle('kv', ['ausstehend', 'ausstehendInfo']);
    return p.catch((e) => banner('Auf diesem Gerät lässt sich nichts zwischenspeichern (' + ((e && e.message) || e) + '). Bitte die App offen lassen, bis unten „gespeichert“ steht.'));
  }
  function standUebernehmen(zustand, rev) {
    const offen = st.klasse;
    st = Object.assign(grund(), zustand);
    if (offen && st.klassen[offen]) st.klasse = offen; // dieses Gerät bleibt bei der Klasse, die hier gerade offen ist
    if (!st.klassen[st.klasse]) st.klasse = klassenSortiert()[0] || null;
    nachruesten(); MO.rev = rev; MO.basis = MO.zuletzt = JSON.stringify(st);
  }
  function moodleMerken(sofort) {
    if (!IN_MOODLE || !MO.bereit) return;
    if (!sofort && !moodleOffen()) { if (MO.gepuffert) puffern(); return; }
    puffern();
    clearTimeout(MO.timer); MO.timer = setTimeout(moodleSpeichern, 2500);
    if (MO.fehler) speicherStand('⚠ Nur auf diesem Gerät gemerkt, noch nicht in Moodle (' + (lageText[MO.fehler] || 'keine Verbindung zu Moodle') + ') – wird gesendet, sobald Moodle wieder verbunden ist.', MO.fehler === 'anmelden');
    else speicherStand('Daten in Moodle · wird gleich gespeichert …');
  }
  function moodleFoto(id, daten) { // daten = Bild als data-URL, null = Foto löschen
    if (!IN_MOODLE) return;
    bildGeaendert(id); MO.fotoOffen.delete(id); MO.fotoAuftraege.set(id, daten); moodleMerken(true);
  }
  // Abgleichen: erst nachsehen, ob Moodle einen neueren Stand hat (laden oder zusammenführen), dann Ungesendetes senden
  async function moodleSpeichern() {
    if (MO.laeuft) { MO.nochmal = true; return; }
    MO.laeuft = true; clearTimeout(MO.timer); MO.timer = null; MO.geprueft = Date.now();
    if (moodleOffen() && !MO.fehler) speicherStand('Daten in Moodle · speichert …'); // ohne Verbindung bleibt die Anzeige während des Versuchs stehen (Stand .39)
    let gesendet = false, geladen = false;
    try {
      do {
        MO.nochmal = false;
        const fern = await moodleDatenLesen();
        if (fern && fern.rev !== MO.rev) {
          if (MO.bereit && beschaeftigt()) { speicherStand('Neuer Stand in Moodle · wird gleich abgeglichen …'); MO.timer = setTimeout(sobaldFrei, 2000); return; }
          const dort = Object.assign(grund(), fern.zustand), hierLeer = !Object.keys(st.klassen).length;
          let hinweis = '';
          if (!moodleOffen() || (hierLeer && !MO.basis)) { // nichts Eigenes (oder Start ohne Verbindung und ohne Klassen): den Stand aus Moodle nehmen
            standUebernehmen(dort, fern.rev);
          } else if (MO.basis) {
            const erg = KlassenAbgleich.zusammenfuehren(JSON.parse(MO.basis), st, dort);
            st = Object.assign(grund(), erg.zustand); MO.rev = fern.rev; MO.basis = MO.zuletzt = JSON.stringify(dort);
            if (!KlassenAbgleich.gleich(st.klassen, dort.klassen)) hinweis = 'Eingaben von diesem und einem anderen Gerät sind zusammengeführt.' + (erg.doppelt ? ' An ' + erg.doppelt
              + (erg.doppelt === 1 ? ' Stelle' : ' Stellen') + ' hatten beide etwas geändert: Bei der Anwesenheit gilt die spätere Eingabe, sonst die von diesem Gerät.' : '');
          } else if (confirm('Auf einem anderen Gerät wurde am ' + zeitText(fern.rev) + ' gespeichert. Der gemeinsame Ausgangsstand fehlt, deshalb lässt sich beides nicht zusammenführen.\n\nOK: den Stand von diesem Gerät speichern (der andere wird überschrieben).\nAbbrechen: den anderen Stand laden (die Änderungen hier gehen verloren).')) {
            MO.rev = fern.rev;
          } else {
            MO.fotoAuftraege.clear(); MO.origAuftraege.clear(); fotos.clear(); MO.fotoVer.clear(); await DB.leeren('fotos').catch(() => {});
            standUebernehmen(dort, fern.rev);
          }
          if (gewaehlt && !finde(gewaehlt)) gewaehlt = null;
          await vollstaendigMerken(false); await puffern(); geladen = true; MO.listeFehlt = true; // vielleicht mit neuen Fotos → Liste neu prüfen
          if (MO.bereit) { zeichne(); if (hinweis) zeigeMeldung(hinweis); }
        }
        if (!moodleOffen()) { await kopieMerken(); if (MO.gepuffert) await puffern(); break; } // nichts zu senden
        const rev = Math.max(Date.now(), (fern ? fern.rev : 0) + 1), jetzt = JSON.stringify(st), version = JSON.parse(jetzt).fotoV || {};
        const auftraege = [{ pfad: ORDNER, name: 'daten.json', blob: new Blob(['{"app":"klassen-app","stand":' + JSON.stringify(STAND) + ',"rev":' + rev + ',"zustand":' + jetzt + '}'], { type: 'application/json' }) }];
        // Tägliche Sicherungskopie (Stand .48): Stammt der Stand in Moodle von einem früheren Tag, ist dies das erste Speichern heute → dieser Stand kommt vorher unverändert
        // nach „sicherung/“ (im selben Speichervorgang wie daten.json: beides oder nichts).
        const sicherung = fern && fern.rev && tagKey(new Date(fern.rev)) !== tagKey() ? await sicherungsAuftraege(fern) : [];
        const alsBlob = async (url) => (url ? (await fetch(url)).blob() : null);
        const fotosJetzt = new Map(MO.fotoAuftraege), origJetzt = new Map(MO.origAuftraege), groesse = new Map();
        for (const [id, url] of fotosJetzt) { const blob = await alsBlob(url); groesse.set(id, blob ? blob.size : 0); auftraege.push({ pfad: FOTO_ORDNER, name: id + '.jpg', blob }); }
        for (const [id, url] of origJetzt) { const blob = await alsBlob(url); groesse.set('o:' + id, blob ? blob.size : 0); auftraege.push({ pfad: ORIG_ORDNER, name: id + '.jpg', blob }); }
        try { await MO.schreibe(auftraege.concat(sicherung)); }
        catch (x) { // die Kopie darf das Speichern nie verhindern (z. B. wenn „Meine Dateien“ voll ist) → dann ohne Kopie
          if (!sicherung.length || /^(anmelden|konto)$/.test(x && x.message)) throw x;
          await MO.schreibe(auftraege);
        }
        MO.rev = rev; MO.basis = MO.zuletzt = jetzt; gesendet = true;
        const ver = (schluessel) => (version[schluessel] || 0) + ':' + groesse.get(schluessel);
        for (const [id, url] of fotosJetzt) { // das Bild bleibt im Arbeitsspeicher und – bei Offline-Betrieb – auf dem Gerät
          if (MO.fotoAuftraege.get(id) !== url) continue; // inzwischen schon wieder geändert
          if (url) { MO.fotoVer.set(id, ver(id)); await geraet(id, (o) => o.schreib('fotos', id, { v: ver(id), daten: url })); } else { MO.fotoVer.delete(id); await geraet(id, (o) => o.loesch('fotos', id)); }
          if (MO.fotoAuftraege.get(id) === url) { MO.fotoAuftraege.delete(id); DB.loesch('fotos', id).catch(() => {}); }
        }
        for (const [id, url] of origJetzt) {
          if (MO.origAuftraege.get(id) !== url) continue;
          await originalAufGeraet(id, url, ver('o:' + id));
          if (MO.origAuftraege.get(id) === url) { MO.origAuftraege.delete(id); DB.loesch('fotos', 'o:' + id).catch(() => {}); }
        }
        await kopieMerken(); await puffern(); // erst die Kopie, dann aufräumen: So fehlt nach einem Abbruch dazwischen nichts
        if (moodleOffen()) MO.nochmal = true;
      } while (MO.nochmal);
      MO.fehler = ''; MO.verbunden = uhrzeit();
      if (MO.startHinweis && $('banner').textContent === MO.startHinweis) banner(''); // „nicht erreichbar“ / „nicht angemeldet“ vom Start ist erledigt
      speicherStand(!MO.rev ? 'Daten in Moodle · noch nichts gespeichert' : 'Daten in Moodle · ' + (gesendet ? 'gespeichert ' : geladen ? 'geladen ' : 'abgeglichen ') + uhrzeit());
      if (MO.listeFehlt) {
        try { await moodleFotosLaden(); } catch (e) { $('fotoStand').textContent = '⚠ Fotoliste noch nicht geladen'; MO.timer = setTimeout(moodleSpeichern, 30000); }
      }
      if (moodleOffen() && !MO.timer) MO.timer = setTimeout(moodleSpeichern, 2500); // währenddessen kam noch etwas dazu
      fassungPruefen(); // höchstens einmal je Stunde
    } catch (e) {
      MO.fehler = e && (e.message === 'anmelden' || e.message === 'konto') ? e.message : await moodleLage();
      if (MO.fehler === 'da') MO.fehler = 'stoerung';
      const grund_ = lageText[MO.fehler] || (e && e.message) || 'Fehler', anm = MO.fehler === 'anmelden';
      if (moodleOffen()) speicherStand('⚠ Nur auf diesem Gerät gemerkt, noch nicht in Moodle (' + grund_ + ') – wird gesendet, sobald Moodle wieder verbunden ist.', anm);
      else if (MO.kopieUm) speicherStand((MO.fehler === 'offline' ? '' : '⚠ ') + 'Stand vom ' + zeitText(MO.kopieUm) + ' auf diesem Gerät (' + grund_ + ').', anm);
      else speicherStand('⚠ Nicht mit Moodle abgeglichen (' + grund_ + ').', anm);
      if (moodleOffen() || !MO.rev || MO.fehler === 'offline' || MO.fehler === 'stoerung') { clearTimeout(MO.timer); MO.timer = setTimeout(moodleSpeichern, 30000); }
      offenFensterPruefen();
    } finally { MO.laeuft = false; offlineZeigen(); }
  }
  // ---------- Roter Streifen oben, neue Fassung, Fenster beim Öffnen (Stand .48) ----------
  // Analyse 05.12.2026, Vorschlag 1 (Ja des Lehrers 21:37): „Ein roter Streifen oben über die ganze Breite: „Noch nicht in Moodle: 12 Eingaben seit Mittwoch 14:20 – hier
  // antippen zum Anmelden“. Ist seit mehr als einer Stunde etwas ungesendet, erscheint beim Öffnen der App ein Fenster. In denselben Streifen kommt auch „Neue Fassung –
  // jetzt laden“, damit das iPad nicht mehr hinter Moodle zurückbleibt.“ Die App hält die Anmeldung weiter nicht künstlich wach (gewollt: ein liegen gelassenes iPad meldet sich ab).
  // Gezählt wird gegen den letzten gemeinsamen Stand mit Moodle (MO.basis): Bewertungen und Bemerkungen je Eintrag, Anwesenheit je Schüler und Tag, alles andere einer Klasse
  // (Schüler, Sitzplan, Räume …) als eine Eingabe, Kriterien und Einstellungen als eine. „seit“ = MO.offenSeit, sonst der früheste Zeitpunkt der offenen Einträge.
  let zahlMerk = { basis: undefined, json: '', erg: { n: 0, seit: 0 } };
  function offeneZahl() {
    const json = JSON.stringify(st);
    if (zahlMerk.basis === MO.basis && zahlMerk.json === json) return zahlMerk.erg;
    let b = {}; try { b = MO.basis ? JSON.parse(MO.basis) : {}; } catch (e) { b = {}; }
    const gl = KlassenAbgleich.gleich, ohne = (o, weg) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => !weg.includes(k)));
    const nachZeit = (l) => new Map((l || []).map((e) => [e.zeit + '|' + (e.k === undefined ? '' : e.k), e]));
    let n = 0, seit = 0; const frueh = (t) => { if (typeof t === 'number' && t > 0 && (!seit || t < seit)) seit = t; };
    const hk = st.klassen || {}, bk = b.klassen || {};
    for (const id of new Set([...Object.keys(hk), ...Object.keys(bk)])) {
      const h = hk[id] || {}, d = bk[id] || {}, hp = h.protokoll || {}, dp = d.protokoll || {}, ha = h.anwesenheit || {}, da = d.anwesenheit || {};
      for (const sid of new Set([...Object.keys(hp), ...Object.keys(dp)])) {
        const hm = nachZeit(hp[sid]), dm = nachZeit(dp[sid]);
        for (const k of new Set([...hm.keys(), ...dm.keys()])) if (!gl(hm.get(k), dm.get(k))) { n++; if (hm.get(k)) frueh(hm.get(k).zeit); }
      }
      for (const tk of new Set([...Object.keys(ha), ...Object.keys(da)])) {
        const ht = ha[tk] || {}, dt = da[tk] || {};
        for (const sid of new Set([...Object.keys(ht), ...Object.keys(dt)])) if (!gl(ht[sid], dt[sid])) { n++; if (ht[sid]) frueh(ht[sid].um); }
      }
      if (!gl(ohne(h, ['protokoll', 'anwesenheit']), ohne(d, ['protokoll', 'anwesenheit']))) n++;
    }
    if (!gl(ohne(st, ['klassen', 'klasse', 'letzteSicherung']), ohne(b, ['klassen', 'klasse', 'letzteSicherung']))) n++;
    zahlMerk = { basis: MO.basis, json, erg: { n, seit } };
    return zahlMerk.erg;
  }
  const WOCHENTAG = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
  const seitText = (t) => { const d = new Date(t), tk = tagKey(d);
    return (tk === tagKey() ? '' : tk === tagKey(new Date(Date.now() - 864e5)) ? 'gestern ' : Date.now() - t < 6 * 864e5 ? WOCHENTAG[d.getDay()] + ' '
      : d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) + ' ') + uhrzeit(d); };
  const offenGrund = () => (MO.fehler === 'anmelden' ? 'die Moodle-Anmeldung ist abgelaufen' : MO.fehler === 'konto' ? 'in Moodle ist ein anderes Konto angemeldet'
    : MO.fehler === 'offline' ? 'keine Verbindung zum Internet' : 'Moodle antwortet gerade nicht');
  // Was liegt nur auf diesem Gerät? null = nichts zu melden (alles gesendet, oder es wird gerade normal gespeichert – dann gibt es keinen Fehler)
  function offenLage() {
    if (!IN_MOODLE || !MO.bereit || !MO.fehler) return null;
    const z = moodleOffen() ? offeneZahl() : { n: 0, seit: 0 }, f = MO.fotoAuftraege.size;
    if (!z.n && !f) return null;
    return { was: [z.n ? z.n + (z.n === 1 ? ' Eingabe' : ' Eingaben') : '', f ? f + (f === 1 ? ' Foto' : ' Fotos') : ''].filter(Boolean).join(' und '), eins: z.n + f === 1, seit: MO.offenSeit || z.seit };
  }
  // 🔴 Alle neuen Seitenteile nur mit Prüfung ansprechen: Käme aus dem Zwischenspeicher noch eine alte index.html zum neuen Programm, liefe die App sonst gar nicht an.
  const beiDa = (id, art, f) => { const e = $(id); if (e) e.addEventListener(art, f); };
  function streifenZeigen() {
    if (!IN_MOODLE || !$('streifen') || !$('streifenOffen') || !$('streifenFassung')) return;
    const o = $('streifenOffen'), f = $('streifenFassung'), l = offenLage();
    const t = !l ? '' : '⚠ Noch nicht in Moodle: ' + l.was + (l.seit ? ' seit ' + seitText(l.seit) : '') + ' – ' + (MO.fehler === 'anmelden' ? 'hier antippen zum Anmelden'
      : MO.fehler === 'konto' ? 'in Moodle ist ein anderes Konto angemeldet' : MO.fehler === 'offline' ? 'kein Internet (antippen: noch einmal versuchen)' : 'Moodle antwortet nicht (antippen: noch einmal versuchen)');
    if (o.textContent !== t) o.textContent = t;
    o.hidden = !t;
    if (!f.disabled) { const ft = MO.neueFassung ? 'Neue Fassung – jetzt laden' : ''; if (f.textContent !== ft) f.textContent = ft; f.hidden = !ft; }
    $('streifen').hidden = o.hidden && f.hidden;
  }
  beiDa('streifenOffen', 'click', () => verbinden());
  // Ist seit mehr als einer Stunde etwas nicht in Moodle, kommt beim Öffnen der App (Start oder zurück in den Vordergrund) ein Fenster – höchstens einmal je Stunde
  function offenFensterPruefen() {
    const l = offenLage();
    if (!l || !l.seit || !$('offenDlg') || Date.now() - l.seit < 3600e3 || Date.now() - MO.geoeffnetUm > 60000 || Date.now() - MO.fensterUm < 3600e3 || document.querySelector('dialog[open]')) return;
    MO.fensterUm = Date.now();
    $('offenDlgText').textContent = 'Seit ' + seitText(l.seit) + (l.eins ? ' ist ' : ' sind ') + l.was + ' nur auf diesem Gerät gespeichert, noch nicht in Moodle. Grund: ' + offenGrund() + '. '
      + (MO.fehler === 'anmelden' ? 'Bitte jetzt anmelden – danach sendet die App alles von selbst.' : MO.fehler === 'konto' ? 'Bitte in Moodle mit deinem eigenen Konto anmelden.'
        : 'Die App sendet alles, sobald Moodle wieder erreichbar ist.');
    $('offenDlgLos').textContent = MO.fehler === 'anmelden' ? 'Jetzt anmelden' : 'Noch einmal versuchen';
    $('offenDlg').showModal();
  }
  beiDa('offenDlgLos', 'click', () => { $('offenDlg').close(); verbinden(); });
  // Neue Fassung in Moodle? Das „sw.js“ im Ordner der App trägt den Stand und geht am Programmspeicher auf dem Gerät vorbei (sw-moodle.js: nicht in DATEIEN) → es kommt
  // immer die Datei, die gerade in Moodle liegt. Höchstens einmal je Stunde; klappt es nicht, nach 5 Minuten noch einmal.
  async function fassungPruefen() {
    if (!IN_MOODLE || !SW_ORDNER || MO.neueFassung || Date.now() - MO.fassungUm < 3600e3) return;
    MO.fassungUm = Date.now();
    try {
      const t = await mitFrist(15000, async (signal) => { const r = await fetch(SW_ORDNER + 'sw.js?pruefen=' + Date.now(), { credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal }); return r.ok ? r.text() : ''; });
      const neu = (t.match(/const STAND = '([^']+)'/) || [])[1];
      if (neu && neu !== STAND) { MO.neueFassung = neu; streifenZeigen(); }
    } catch (e) { MO.fassungUm = Date.now() - 3300e3; }
  }
  beiDa('streifenFassung', 'click', async () => {
    const f = $('streifenFassung'); if (f.disabled) return; f.disabled = true; f.textContent = 'Neue Fassung wird geladen …';
    try {
      await puffern(); // Ungesendetes bleibt auf dem Gerät und geht nach dem Neuladen weiter nach Moodle
      if (offlineAn() && 'serviceWorker' in navigator && SW_ORDNER) { // erst das Programm auf dem Gerät erneuern, sonst käme beim Neuladen wieder das alte
        const r = await navigator.serviceWorker.getRegistration(SW_ORDNER);
        if (r) {
          await r.update().catch(() => {});
          const neu = r.installing || r.waiting;
          if (neu) await mitFrist(60000, (signal) => new Promise((ok) => { const p = () => { if (neu.state === 'activated' || neu.state === 'redundant') ok(); }; neu.addEventListener('statechange', p); signal.addEventListener('abort', ok); p(); }));
        }
      }
    } catch (e) { /* trotzdem neu laden */ }
    location.reload();
  });

  // ---------- Tägliche Sicherungskopie und „Stand von gestern zurückholen“ (Stand .48) ----------
  // Analyse 05.12.2026, Vorschlag 2 (Ja des Lehrers 21:37): „Beim ersten Speichern eines Tages legt die App eine Kopie im Ordner „sicherung“ daneben und behält die letzten
  // 14 Tage. Dazu ein Menüpunkt „Stand von gestern zurückholen“. Die Kopien sind klein (nur Text, die Fotos bleiben, wo sie sind).“
  // Name = Tag des gesicherten Stands: daten-JJJJ-MM-TT.json = so stand es am Ende dieses Tages in Moodle. Es bleiben die 14 jüngsten Kopien (nach den Ferien sind also nicht
  // alle auf einmal weg). Vor dem Zurückholen kommt der jetzige Stand als eigene Kopie dazu (…-HHMM-vor-zurueckholen.json) – so lässt sich auch das zurücknehmen.
  const SICH_ORDNER = '/klassen-app/sicherung/', SICH_ANZAHL = 14, SICH_NAME = /^daten-(\d{4})-(\d{2})-(\d{2})(-(\d{2})(\d{2})-vor-zurueckholen)?\.json$/;
  async function sicherungsAuftraege(fern) {
    const name = 'daten-' + tagKey(new Date(fern.rev)) + '.json';
    const a = [{ pfad: SICH_ORDNER, name, blob: new Blob([JSON.stringify(fern)], { type: 'application/json' }) }];
    try { // die ältesten Kopien löschen; klappt das Nachsehen nicht, wird beim nächsten Mal aufgeräumt
      const alt = (await MO.liste(SICH_ORDNER)).map((x) => x.name).filter((n) => SICH_NAME.test(n) && n !== name).sort().reverse().slice(SICH_ANZAHL - 1);
      for (const n of alt) a.push({ pfad: SICH_ORDNER, name: n, blob: null });
    } catch (e) { /* ohne Aufräumen */ }
    return a;
  }
  const sichText = (n) => {
    const m = SICH_NAME.exec(n); if (!m) return n;
    const tk = m[1] + '-' + m[2] + '-' + m[3], wann = new Date(tk + 'T12:00').toLocaleDateString('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })
      + (tk === tagKey() ? ' (heute)' : tk === tagKey(new Date(Date.now() - 864e5)) ? ' (gestern)' : '');
    return m[4] ? wann + ', ' + m[5] + ':' + m[6] + ' Uhr – der Stand vor einem Zurückholen' : wann + ' – so stand es am Ende des Tages in Moodle';
  };
  async function zurueckOeffnen() {
    const l = $('zurueckListe'); l.innerHTML = ''; $('zurueckInfo').textContent = 'Sicherungen werden geladen …'; $('zurueckDlg').showModal();
    try {
      const namen = (await MO.liste(SICH_ORDNER)).map((x) => x.name).filter((n) => SICH_NAME.test(n)).sort().reverse();
      for (const n of namen) { const b = document.createElement('button'); b.type = 'button'; b.textContent = sichText(n); b.dataset.name = n; b.addEventListener('click', () => zurueckholen(n)); l.append(b); }
      $('zurueckInfo').textContent = namen.length ? 'Einen Stand antippen – vor dem Zurückholen kommt noch eine Rückfrage.' : 'Noch keine Sicherung da. Die erste entsteht, wenn die App an einem neuen Tag zum ersten Mal speichert.';
    } catch (e) { $('zurueckInfo').textContent = moodleFehler(e); }
  }
  async function zurueckholen(name) {
    const info = $('zurueckInfo'); info.textContent = 'Wird geladen …'; MO.sperre++;
    try {
      const r = await mitFrist(20000, async (signal) => { const a = await fetch(MO.adresse(SICH_ORDNER, name) + '?t=' + Date.now(), { credentials: 'same-origin', cache: 'no-store', signal }); return { status: a.status, j: a.ok ? await a.json().catch(() => null) : null }; });
      const j = r.j;
      if (!j || j.app !== 'klassen-app' || !j.zustand || !j.zustand.klassen) throw new Error('Diese Sicherung ließ sich nicht lesen (' + r.status + ')');
      const klassen = Object.values(j.zustand.klassen), tipps = klassen.reduce((n, k) => n + Object.values(k.protokoll || {}).reduce((m, l) => m + (l || []).length, 0), 0);
      if (!confirm('Den Stand vom ' + zeitText(j.rev) + ' zurückholen?\n' + klassen.length + (klassen.length === 1 ? ' Klasse, ' : ' Klassen, ') + tipps + (tipps === 1 ? ' Eintrag' : ' Einträge') + ' beim Bewerten.'
        + '\n\nAlles, was seitdem eingegeben wurde, steht danach nicht mehr in der App. Der jetzige Stand kommt vorher als eigene Sicherung dazu – so lässt sich auch das wieder zurücknehmen.')) { info.textContent = ''; return; }
      for (let i = 0; i < 100 && MO.laeuft; i++) await new Promise((ok) => setTimeout(ok, 250)); // einen laufenden Abgleich zuerst fertig werden lassen
      const jetzt = new Date();
      await MO.schreibe([{ pfad: SICH_ORDNER, name: 'daten-' + tagKey(jetzt) + '-' + zwei(jetzt.getHours()) + zwei(jetzt.getMinutes()) + '-vor-zurueckholen.json',
        blob: new Blob([JSON.stringify({ app: 'klassen-app', stand: STAND, rev: jetzt.getTime(), zustand: st })], { type: 'application/json' }) }]);
      const offen = st.klasse;
      st = Object.assign(grund(), j.zustand); if (offen && st.klassen[offen]) st.klasse = offen; if (!st.klassen[st.klasse]) st.klasse = klassenSortiert()[0] || null;
      nachruesten(); gewaehlt = null; $('zurueckDlg').close();
      zeichne(); // speichert den zurückgeholten Stand wie jede Änderung in Moodle; andere Geräte übernehmen ihn beim nächsten Abgleich
      zeigeMeldung('Stand vom ' + zeitText(j.rev) + ' zurückgeholt. Er wird jetzt in Moodle gespeichert.');
    } catch (e) { info.textContent = moodleFehler(e); } finally { MO.sperre--; }
  }

  function moodleAnmeldeHinweis() {
    const b = $('banner'); b.hidden = false;
    b.textContent = Object.keys(st.klassen).length ? 'Die Moodle-Anmeldung ist abgelaufen. Du kannst weiterarbeiten; gesendet wird nach der Anmeldung. ' : 'Nicht bei Moodle angemeldet. ';
    const a = document.createElement('a'); a.href = anmeldeAdresse(); a.textContent = 'Jetzt anmelden'; b.append(a, ' – danach sollte die App wieder erscheinen, sonst bitte neu öffnen.');
  }
  async function moodleStart() {
    document.body.classList.add('moodle'); MO.geoeffnetUm = Date.now(); speicherStand('Daten in Moodle · verbinde …');
    MO.zuletzt = JSON.stringify(st); let sofort = false;
    await offlineHerstellen();
    if (offlineAn()) { // Kopie auf dem Gerät: sofort da, auch ohne Internet
      try {
        const k = await OFF.lies('kv', 'stand');
        if (k) { st = Object.assign(grund(), JSON.parse(k.json)); nachruesten(); MO.rev = k.rev; MO.konto = k.konto; MO.basis = MO.zuletzt = JSON.stringify(st); MO.kopieUm = k.um; sofort = true; }
        for (const [id, x] of await OFF.alle('fotos')) { fotos.set(id, x.daten); MO.fotoVer.set(id, x.v); }
        MO.origVer = new Map(Object.entries((await OFF.lies('kv', 'origVer')) || {})); MO.vollstaendig = !!(await OFF.lies('kv', 'vollstaendig'));
      } catch (e) { MO.geraetFehlt.set('start', (e && e.message) || 'Speicher nicht lesbar'); }
    }
    try { // noch nicht Gesendetes geht vor – mit dem gemeinsamen Stand, auf dem es aufbaut
      const lokal = await DB.lies('kv', 'ausstehend'), info = await DB.lies('kv', 'ausstehendInfo');
      if (lokal && lokal.klassen) {
        st = Object.assign(grund(), lokal); sofort = true; MO.gepuffert = true;
        MO.rev = info ? info.rev : 0; MO.basis = info ? info.basis : null; MO.zuletzt = MO.basis; if (info && info.konto) MO.konto = info.konto;
        MO.offenSeit = (info && info.seit) || 0; // ältere Stände merkten sich das nicht → dann rechnet offeneZahl() es aus den Einträgen
      }
      for (const [k, v] of await DB.alle('fotos')) { if (k.startsWith('o:')) MO.origAuftraege.set(k.slice(2), v); else { fotos.set(k, v); MO.fotoAuftraege.set(k, v); } }
    } catch (e) { /* kein Zwischenspeicher */ }
    if (!st.klassen[st.klasse]) st.klasse = klassenSortiert()[0] || null;
    MO.listeFehlt = true;
    if (sofort) { MO.bereit = true; zeichne(); }
    if (offlineAn()) programmSpeichern().catch((e) => { MO.swFehler = (e && e.message) || 'Fehler'; }).then(offlineZeigen);
    await moodleSpeichern();
    if (!MO.bereit) { MO.bereit = true; zeichne(); }
    if (MO.fehler === 'anmelden') { if (!Object.keys(st.klassen).length) moodleAnmeldeHinweis(); } // mit Klassen genügt der Knopf „Mit Moodle verbinden“ in der Fußzeile (Stand .39)
    else if (MO.fehler === 'konto') banner('In Moodle ist ein anderes Konto angemeldet als das, zu dem die Daten auf diesem Gerät gehören. Es wird nichts abgeglichen. Bitte mit dem richtigen Konto anmelden.');
    else if (MO.fehler && !Object.keys(st.klassen).length) banner('Moodle ist gerade nicht erreichbar. Deine Klassen liegen in Moodle – sie erscheinen, sobald Moodle wieder erreichbar ist.');
    if (MO.fehler) MO.startHinweis = $('banner').hidden ? '' : $('banner').textContent;
    // Verbindung wieder da oder App wieder vorne: gleich abgleichen. Sonst nur beim Benutzen und höchstens alle 5 Minuten – nicht von selbst, damit die
    // Moodle-Anmeldung auf einem unbenutzten Gerät wie gewohnt abläuft.
    const wiederDa = () => { if (MO.timer || Date.now() - MO.geprueft > 10000) moodleSpeichern(); if (MO.fotoOffen.size || MO.origOffen.size) fotosHolen(); };
    window.addEventListener('online', wiederDa);
    window.addEventListener('offline', () => { if (MO.laeuft || MO.fehler) return; MO.fehler = 'offline'; speicherStand('Stand auf diesem Gerät (' + lageText.offline + ').'); if (!MO.timer) MO.timer = setTimeout(moodleSpeichern, 30000); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { MO.geoeffnetUm = Date.now(); wiederDa(); } else if (moodleOffen()) moodleSpeichern(); });
    document.addEventListener('pointerup', () => { if (!MO.timer && Date.now() - MO.geprueft > 300000) moodleSpeichern(); }, { passive: true });
    // Hat ein neueres Programm die Seite übernommen, läuft hier noch das alte → „Neue Fassung – jetzt laden“ im Streifen (bis Stand .47 ein Link unten rechts)
    if ('serviceWorker' in navigator && navigator.serviceWorker.controller) navigator.serviceWorker.addEventListener('controllerchange', () => { MO.neueFassung = MO.neueFassung || 'neu'; streifenZeigen(); });
    // Stand .50 (Vorschlag 11): den Bearbeitungsstand der offenen Klasse schon jetzt im Hintergrund holen – nach dem eigenen Abgleich, damit er ihm nicht in die Quere kommt
    setTimeout(standVorladen, 1500);
    window.addEventListener('online', () => { const d = kd(); if (standFrei && d) standRahmenFuer(d, true); });
  }

  // Klasse aus einem Moodle-Kurs übernehmen (nur bewertbare Teilnehmer, wahlweise eine Gruppe)
  async function moodleKurse() {
    if (!MO.kurse) {
      const d = await MO.ajax('core_course_get_enrolled_courses_by_timeline_classification', { classification: 'all', limit: 0, offset: 0, sort: 'fullname' });
      MO.kurse = (d.courses || []).map((c) => ({ id: c.id, name: c.fullname, bereich: c.coursecategory || '', idnummer: c.idnumber || '', kurz: c.shortname || '' }))
        .sort((a, b) => (a.bereich + ' ' + a.name).localeCompare(b.bereich + ' ' + b.name, 'de'));
    }
    return MO.kurse;
  }
  const kursOptionen = (sel, kurse, wahl) => {
    sel.innerHTML = ''; for (const k of kurse) sel.append(new Option((k.bereich ? k.bereich + ' › ' : '') + k.name, k.id));
    if (wahl && !kurse.some((k) => k.id === wahl)) sel.prepend(new Option('Kurs ' + wahl, wahl));
    if (wahl) sel.value = String(wahl);
  };
  // Kurse, in die der Lehrer nicht selbst eingeschrieben ist (Rechte über den Kursbereich), stehen nicht in der Liste → Nummer eintippen
  const kursNummer = (sel, eingabe) => {
    const n = Number(eingabe.value); eingabe.value = ''; if (!n) return false;
    if (![...sel.options].some((o) => o.value === String(n))) sel.prepend(new Option('Kurs ' + n, n));
    sel.value = String(n); return true;
  };
  const moodleFehler = (e) => (e && e.message === 'anmelden' ? 'Nicht bei Moodle angemeldet – bitte anmelden und die Seite neu laden.' : 'Fehler: ' + (e && e.message));
  let mkListe = [];
  async function mkOeffnen() {
    $('mkVorschau').textContent = 'Kurse werden geladen …'; $('mkUebernehmen').disabled = true; $('mkDlg').showModal();
    try { kursOptionen($('mkKurs'), await moodleKurse(), kd() && kd().kurs); await mkKursGewaehlt(); } catch (e) { $('mkVorschau').textContent = moodleFehler(e); }
  }
  async function mkKursGewaehlt() {
    const g = $('mkGruppe'); g.innerHTML = ''; g.append(new Option('alle Schüler des Kurses', '0'));
    try { for (const x of (await MO.ajax('core_group_get_course_groups', { courseid: Number($('mkKurs').value) })) || []) g.append(new Option(x.name, x.id)); } catch (e) { /* ohne Gruppen */ }
    $('mkAlle').hidden = g.options.length < 2;
    if (kd() && kd().gruppe && [...g.options].some((o) => o.value === String(kd().gruppe))) g.value = String(kd().gruppe);
    await mkLaden();
  }
  async function mkLaden() {
    $('mkVorschau').textContent = 'Schüler werden geladen …'; $('mkUebernehmen').disabled = true;
    const kurs = Number($('mkKurs').value), gruppe = Number($('mkGruppe').value), args = { courseid: kurs };
    if (gruppe) args.groupid = gruppe;
    mkListe = mkNutzer(await MO.ajax('core_grades_get_enrolled_users_for_selector', args));
    const z = $('mkZiel'); z.innerHTML = ''; z.append(new Option('als neue Klasse', ''));
    for (const id of klassenSortiert()) z.append(new Option('Klasse „' + st.klassen[id].name + '“ ergänzen', id));
    z.value = klassenSortiert().find((id) => st.klassen[id].kurs === kurs && (st.klassen[id].gruppe || 0) === gruppe) || '';
    $('mkNeuName').value = gruppe ? $('mkGruppe').selectedOptions[0].textContent : $('mkKurs').selectedOptions[0].textContent.replace(/^.* › /, '');
    $('mkNeuName').hidden = !!z.value;
    const mitBild = mkListe.filter((u) => u.bild).length;
    $('mkVorschau').textContent = mkListe.length + ' Schüler ' + (gruppe ? 'in dieser Gruppe' : 'in diesem Kurs') + ' (nur bewertbare, ohne Lehrkräfte)' + (mitBild ? ', ' + mitBild + ' mit Profilbild' : '') + '.';
    $('mkUebernehmen').disabled = !mkListe.length;
  }
  $('mkKurs').addEventListener('change', () => mkKursGewaehlt().catch((e) => { $('mkVorschau').textContent = moodleFehler(e); }));
  $('mkKursNr').addEventListener('change', () => { if (kursNummer($('mkKurs'), $('mkKursNr'))) mkKursGewaehlt().catch((e) => { $('mkVorschau').textContent = moodleFehler(e); }); });
  $('mkGruppe').addEventListener('change', () => mkLaden().catch((e) => { $('mkVorschau').textContent = moodleFehler(e); }));
  $('mkZiel').addEventListener('change', () => { $('mkNeuName').hidden = !!$('mkZiel').value; });
  // Bewertbare Teilnehmer ohne den Lehrer selbst: Er ist in Notenkursen zusätzlich Teilnehmer/in (Kernregel) – seine Zeile nie übernehmen (KRITIK R-M1, Stand .49)
  const mkNutzer = (d) => (d.users || []).filter((u) => !MO.uid || Number(u.id) !== MO.uid).map((u) => ({ mid: u.id, name: ((u.firstname || '') + ' ' + (u.lastname || '')).trim() || u.fullname, mail: u.email || '',
    vorname: (u.firstname || '').trim(), nachname: (u.lastname || '').trim(), bild: /\/user\/icon\//.test(u.profileimageurl || '') ? u.profileimageurl : '' }));
  // „1BFSHK1 (2026/27) Globale Gruppe“ → „1BFSHK1“
  const kurzName = (n) => n.replace(/\s*Globale Gruppe\s*$/i, '').replace(/\s*\(\d{4}\/\d{2}\)\s*$/, '').trim() || n;
  // Schüler aus Moodle in Klasse d übernehmen: Vorhandene (gleiche Moodle-Nummer oder E-Mail) werden aktualisiert, Bewertungen bleiben.
  function schuelerUebernehmen(d, liste) {
    const neu = []; let schonDa = 0;
    for (const u of liste) {
      let s = d.schueler.find((x) => x.mid === u.mid || (u.mail && x.mail && x.mail.toLowerCase() === u.mail.toLowerCase()));
      if (s) { s.mid = u.mid; s.name = u.name; if (u.mail) s.mail = u.mail; s.profilbild = u.bild; schonDa++; }
      else { s = { id: 'm' + u.mid, name: u.name, mail: u.mail, mid: u.mid, profilbild: u.bild }; d.schueler.push(s); neu.push(s.id); }
      if (u.vorname) { s.vorname = u.vorname; s.nachname = u.nachname; }
    }
    freiSetzen(d, neu);
    return { neu: neu.length, schonDa };
  }
  $('mkUebernehmen').addEventListener('click', () => {
    const kurs = Number($('mkKurs').value), gruppe = Number($('mkGruppe').value);
    if ($('mkZiel').value) st.klasse = $('mkZiel').value; else klasseAnlegen($('mkNeuName').value || 'Neue Klasse');
    const d = kd(); d.kurs = kurs; d.gruppe = gruppe;
    const z = schuelerUebernehmen(d, mkListe);
    gewaehlt = null; $('mkDlg').close(); zeichne();
    zeigeMeldung(z.neu + ' Schüler neu, ' + z.schonDa + ' schon vorhanden. Die Klasse „' + d.name + '“ ist mit dem Moodle-Kurs verbunden.');
  });
  // Jede Gruppe des Kurses als eigene Klasse (Wunsch 27.11.2026: Klassen automatisch aus den globalen Gruppen). Moodle gibt die Mitglieder
  // einer globalen Gruppe nur über einen Kurs heraus, in den sie eingeschrieben ist – dort steht sie als Gruppe „<Name> (2026/27) Globale Gruppe“.
  // Klassenname ohne Schuljahr und Zusatz; gibt es die Klasse (gleicher Kurs + Gruppe oder gleicher Name) schon, wird sie ergänzt.
  $('mkAlle').addEventListener('click', async () => {
    const kurs = Number($('mkKurs').value), gruppen = [...$('mkGruppe').options].filter((o) => o.value !== '0');
    if (!gruppen.length) return;
    $('mkAlle').disabled = true; $('mkUebernehmen').disabled = true;
    const bericht = []; let erste = null;
    try {
      for (const o of gruppen) {
        $('mkVorschau').textContent = 'Lade ' + o.textContent + ' …';
        const liste = mkNutzer(await MO.ajax('core_grades_get_enrolled_users_for_selector', { courseid: kurs, groupid: Number(o.value) }));
        if (!liste.length) { bericht.push(kurzName(o.textContent) + ': keine Schüler'); continue; }
        const name = kurzName(o.textContent);
        const da = klassenSortiert().find((id) => (st.klassen[id].kurs === kurs && st.klassen[id].gruppe === Number(o.value)) || st.klassen[id].name.trim().toLowerCase() === name.toLowerCase());
        if (da) st.klasse = da; else klasseAnlegen(name);
        const d = kd(); d.kurs = kurs; d.gruppe = Number(o.value);
        const z = schuelerUebernehmen(d, liste); erste = erste || st.klasse;
        bericht.push(name + ': ' + (da ? 'ergänzt' : 'neu') + ', ' + liste.length + ' Schüler');
      }
      if (erste) st.klasse = erste;
      gewaehlt = null; $('mkDlg').close(); zeichne();
      zeigeMeldung(bericht.join(' · '));
    } catch (e) { $('mkVorschau').textContent = moodleFehler(e); }
    $('mkAlle').disabled = false; $('mkUebernehmen').disabled = !mkListe.length;
  });

  // ---------- Klasse aus SHK City (Wunsch 27.11.2026: „für die Anlage der Klasse einfach die Gruppen nehmen aus SHK City“) ----------
  // Kurs 3193 „SHK City“ enthält alle Klassen als globale Gruppen („1BFSHK1 (2026/27) Globale Gruppe“). Die Herkunft steht in d.quelle;
  // d.kurs bleibt der Kurs, in den die Noten gehen („Nach Moodle …“) – sonst schlüge die App SHK City als Notenkurs vor.
  const SHK_KURS = 3193;
  let shkGruppen = [];
  const shkKlasseVon = (g) => klassenSortiert().find((id) => { const k = st.klassen[id];
    return (k.quelle && k.quelle.kurs === SHK_KURS && k.quelle.gruppe === g.id) || (k.kurs === SHK_KURS && k.gruppe === g.id) || k.name.trim().toLowerCase() === g.name.toLowerCase(); });
  async function shkOeffnen() {
    $('shkListe').innerHTML = ''; $('shkInfo').textContent = 'Klassen werden aus SHK City geladen …'; $('shkAlle').disabled = true; $('shkDlg').showModal();
    try {
      const neu = [];
      for (const x of (await MO.ajax('core_group_get_course_groups', { courseid: SHK_KURS })) || []) {
        const liste = mkNutzer(await MO.ajax('core_grades_get_enrolled_users_for_selector', { courseid: SHK_KURS, groupid: x.id }));
        if (liste.length) neu.push({ id: x.id, name: kurzName(x.name), liste });
      }
      shkGruppen = neu.sort((a, b) => a.name.localeCompare(b.name, 'de'));
      shkZeichnen();
    } catch (e) { $('shkInfo').textContent = moodleFehler(e); }
  }
  function shkZeichnen() {
    const l = $('shkListe'); l.innerHTML = '';
    for (const g of shkGruppen) {
      const da = shkKlasseVon(g), b = document.createElement('button'), n = document.createElement('b'), z = document.createElement('span');
      n.textContent = g.name; z.className = 'leise'; z.textContent = g.liste.length + ' Schüler · ' + (da ? 'schon da – ergänzen' : 'neu anlegen');
      b.append(n, z); b.addEventListener('click', () => shkAnlegen([g])); l.append(b);
    }
    $('shkInfo').textContent = shkGruppen.length ? '' : 'Im Kurs „SHK City“ gibt es keine Gruppe mit Schülern.';
    $('shkAlle').disabled = !shkGruppen.length;
  }
  function shkAnlegen(gruppen) {
    const bericht = []; let erste = null;
    for (const g of gruppen) {
      const da = shkKlasseVon(g);
      if (da) st.klasse = da; else klasseAnlegen(g.name);
      const d = kd(); d.quelle = { kurs: SHK_KURS, gruppe: g.id, name: g.name }; // Name der Gruppe: für den Bearbeitungsstand (Klasse im Stadtplan)
      const z = schuelerUebernehmen(d, g.liste); erste = erste || st.klasse;
      bericht.push(g.name + ': ' + (da ? 'ergänzt, ' + z.neu + ' neu' : 'neu, ' + g.liste.length + ' Schüler'));
    }
    if (erste) st.klasse = erste;
    gewaehlt = null; $('shkDlg').close(); zeichne(); zeigeMeldung(bericht.join(' · '));
  }
  $('shkAlle').addEventListener('click', () => shkAnlegen(shkGruppen));

  // ---------- Noten direkt in den Notenkurs (Noten in Moodle Nr. 35 und 37, Stand .49) ----------
  // Das Ziel ist fest: der Notenkurs der Klasse – ein Moodle-Kurs der Zentrale SHK-City mit der ID-Nummer „shk-noten-<klasse>-<Schuljahr der Anlage>“ (sie bleibt beim
  // jährlichen Umbenennen gleich, KRITIK R-H4) – und darin genau die Zeile „Arbeiten im Unterricht (<Halbjahr>)“. Keine freie Wahl mehr: In eine Skalen-Zeile speichert
  // Moodle die Punkte still als Stufen-Nummer (Note 4,0 → 40 Punkte → „2.1“, KRITIK T-S1). Die Nummer der Zeile wird mit dem Zettel der Zentrale gegengeprüft
  // („notenkurs-m2ah2-an-klassen-app-05-12.md“ vom 06.12.2026: Berufsschule 17795, AddOn-Probe 5857); ein neues Halbjahr kommt mit neuem Zettel und neuer Fassung.
  // Die Klasse merkt sich ihren Notenkurs in d.notenkurs (d.kurs bleibt für „Klasse aus Moodle-Kurs“). Jede Note gilt für genau ein Halbjahr (Nr. 37). Nach dem
  // Eintragen liest die App jede Note und Rückmeldung aus dem Bericht „Benutzer“ zurück – er zeigt die Werte auch ohne „Bearbeiten einschalten“ (gemessen 06.12.2026;
  // die Einzelansicht zeigt dann keine Felder). Eingetragen wird wie bisher über die Einzelansicht (wie in Moodle von Hand), nur für Teilnehmer des Notenkurses.
  const NOTENZEILEN = { 'shk-noten-m2ah2-2026|Arbeiten im Unterricht (1. Halbjahr 2026/27)': [17795, 5857] };
  const klein = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9äöüß]/g, '');
  let mdZiel = null, mdLauf = 0;
  function notenkursVon(d, kurse) {
    const nk = kurse.filter((k) => /^shk-noten-/i.test(k.idnummer));
    if (d.notenkurs) return nk.find((k) => k.idnummer.toLowerCase() === String(d.notenkurs.idnummer || '').toLowerCase()) || nk.find((k) => k.id === Number(d.notenkurs.id)) || null;
    const kern = klein(kurzName((d.quelle && d.quelle.name) || d.name || '')); if (!kern) return null;
    const passt = nk.filter((k) => new RegExp('^shk-noten-' + kern + '-\\d{4}$').test(k.idnummer.toLowerCase())), kurzGleich = (k) => klein(k.kurz) === 'shkcitynoten' + kern;
    const t = passt.length > 1 ? passt.filter(kurzGleich) : passt.length ? passt : nk.filter(kurzGleich);
    return t.length === 1 ? t[0] : null; // mehrere Treffer: lieber nichts raten
  }
  const anzeigen = (sel, text) => { sel.innerHTML = ''; sel.append(new Option(text, '')); sel.disabled = true; };
  async function mdVorbereiten() {
    const lauf = ++mdLauf, info = $('mdInfo'), knopf = $('mdEintragen'), d = kd(), zr = $('zeitraum').value;
    mdZiel = null; knopf.disabled = true; anzeigen($('mdKurs'), '…'); anzeigen($('mdAspekt'), '…'); info.textContent = 'Notenkurs wird gesucht …';
    if (!d) return;
    try {
      let k = notenkursVon(d, await moodleKurse());
      if (!k) { MO.kurse = null; k = notenkursVon(d, await moodleKurse()); } // Kursliste frisch holen: der Notenkurs kann neu sein
      if (lauf !== mdLauf) return;
      anzeigen($('mdKurs'), k ? k.kurz || k.name : '– kein Notenkurs –');
      if (!k) {
        anzeigen($('mdAspekt'), '–');
        info.textContent = d.notenkurs
          ? 'Der Notenkurs dieser Klasse (ID-Nummer „' + d.notenkurs.idnummer + '“) ist in deiner Moodle-Kursliste nicht zu finden. Bitte der Zentrale SHK-City sagen. Bis dahin geht nur „Datei für Moodle speichern“.'
          : 'Für die Klasse „' + d.name + '“ gibt es noch keinen Notenkurs in Moodle. Notenkurse legt die Zentrale SHK-City an. Bis dahin geht nur „Datei für Moodle speichern“.';
        return;
      }
      if (zr !== 'hj' && zr !== 'hjv') {
        anzeigen($('mdAspekt'), '–');
        info.textContent = 'Jede Note gehört zu genau einem Halbjahr. Zum Eintragen oben bei „Zeitraum“ „' + zeitraumName('hj') + '“ oder „' + zeitraumName('hjv') + '“ wählen.';
        return;
      }
      const n = hjSchl(Date.now()) - (zr === 'hjv' ? 1 : 0), name = aiuName(n);
      anzeigen($('mdAspekt'), name);
      const g = await MO.ajax('core_grades_get_gradeitems', { courseid: k.id });
      if (lauf !== mdLauf) return;
      const treffer = (g.gradeItems || []).filter((x) => x.itemname === name);
      if (treffer.length !== 1) {
        info.textContent = treffer.length ? 'Die Zeile „' + name + '“ gibt es im Notenkurs ' + treffer.length + '-mal. Zur Sicherheit trägt die App nichts ein – bitte der Zentrale SHK-City sagen.'
          : 'Im Notenkurs gibt es noch keine Zeile „' + name + '“. Die Zentrale SHK-City legt sie an.';
        return;
      }
      const item = Number(treffer[0].id), erlaubt = NOTENZEILEN[k.idnummer.toLowerCase() + '|' + name] || [];
      if (!erlaubt.includes(item)) {
        info.textContent = 'Die Zeile „' + name + '“ ist in dieser Fassung der App noch nicht freigegeben: Ihre Nummer (' + item + ') steht auf keinem Zettel der Zentrale SHK-City. Zur Sicherheit trägt die App nichts ein; es braucht eine neue Fassung.';
        return;
      }
      mdZiel = { klasse: st.klasse, zr, n, kurs: k.id, idnummer: k.idnummer, kurz: k.kurz || k.name, item, name };
      const z = d.notenkurs && d.notenkurs.zuletzt;
      info.textContent = 'Die Noten gehen in den Notenkurs „' + mdZiel.kurz + '“, Zeile „' + name + '“. In andere Zeilen trägt die App nichts ein.'
        + (z && z.um ? ' Zuletzt eingetragen: ' + new Date(z.um).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' Uhr, '
          + z.anzahl + (z.anzahl === 1 ? ' Note' : ' Noten') + ' in „' + z.zeile + '“.' : '');
      knopf.disabled = false;
    } catch (e) { if (lauf === mdLauf) info.textContent = moodleFehler(e); }
  }
  // Zurücklesen: Bericht „Benutzer“ für alle (userid=0), wer dort fehlt, einzeln. Zellen über headers="… row_<Zeile>_<Nutzer> …"; Note z. B. „74,00 % (2,3)“.
  async function mdZuruecklesen(kurs, item, liste) {
    const gelesen = new Map();
    const lies = async (uid) => {
      const html = await mitFrist(60000, async (signal) => (await fetch('/grade/report/user/index.php?id=' + kurs + '&userid=' + uid, { credentials: 'same-origin', cache: 'no-store', signal })).text());
      const doc = new DOMParser().parseFromString(html, 'text/html');
      for (const r of liste) {
        const mid = Number(r.s.mid); if (gelesen.has(mid)) continue;
        const g = doc.querySelector('td.column-grade[headers~="row_' + item + '_' + mid + '"]'); if (!g) continue;
        const f = doc.querySelector('td.column-feedback[headers~="row_' + item + '_' + mid + '"]');
        gelesen.set(mid, { note: g.textContent.replace(/\s+/g, ' ').trim(), feedback: f ? f.textContent : '' });
      }
    };
    let lesefehler = '';
    const versuche = (uid) => lies(uid).catch((e) => { lesefehler = (e && e.message) || 'keine Antwort'; });
    await versuche(0);
    for (const r of liste) if (!gelesen.has(Number(r.s.mid))) await versuche(Number(r.s.mid));
    const ohne = (t) => String(t || '').replace(/\s+/g, ''), nurText = (t) => String(t || '').replace(/[^\p{L}\p{N}]+/gu, '');
    return liste.map((r) => {
      const x = gelesen.get(Number(r.s.mid)); if (!x) return { r, ok: false, grund: lesefehler ? 'nicht zurückgelesen: ' + lesefehler : 'in Moodle nicht zu finden' };
      const p = x.note.match(/(-?\d+(?:[.,]\d+)?)\s*%/) || x.note.match(/(-?\d+(?:[.,]\d+)?)/), wert = p ? Number(p[1].replace(',', '.')) : null;
      const stufe = (x.note.match(/\((\d,\d)\)/) || [])[1] || '';
      // Rückmeldung: gleich ohne Leerraum (Moodle macht aus Zeilenumbrüchen <br>) – oder gleich in Buchstaben und Ziffern (Moodle-Filter zeigen z. B. „:)“ als Bild)
      const fbOk = ohne(x.feedback) === ohne(r.feedback) || nurText(x.feedback) === nurText(r.feedback);
      const grund = wert === null ? 'in Moodle steht keine Note' : Math.abs(wert - r.punkte) > 0.005 ? 'Moodle zeigt ' + String(wert).replace('.', ',') + ' statt ' + r.punkte + ' Punkte' : !fbOk ? 'Rückmeldung fehlt oder ist anders' : '';
      return { r, ok: !grund, grund, stufe, stufeAnders: !!stufe && stufe !== komma(r.note) };
    });
  }
  $('mdEintragen').addEventListener('click', async () => {
    const d = kd(), z = mdZiel, info = $('mdInfo'), knopf = $('mdEintragen'), zr = $('zeitraum');
    if (!d || !z || z.klasse !== st.klasse || z.zr !== zr.value) { mdVorbereiten(); return; }
    knopf.disabled = true; zr.disabled = true; info.textContent = 'Teilnehmer des Notenkurses werden geladen …'; // Halbjahr bleibt, bis alles zurückgelesen ist
    try {
      const im = new Set(((await MO.ajax('core_grades_get_enrolled_users_for_selector', { courseid: z.kurs })).users || []).map((u) => Number(u.id)));
      if (mdZiel !== z) return; // inzwischen anderes Halbjahr oder andere Klasse gewählt
      const zeilen = exportZeilen().filter((r) => r.note !== null);
      const eigen = (r) => !!(r.s.mid && MO.uid && Number(r.s.mid) === MO.uid); // nie die Zeile des Lehrers (KRITIK R-M1)
      const mit = zeilen.filter((r) => r.s.mid && !eigen(r) && im.has(Number(r.s.mid)));
      const ohneKonto = zeilen.filter((r) => !r.s.mid).length, nichtIm = zeilen.filter((r) => r.s.mid && !eigen(r) && !im.has(Number(r.s.mid))), lehrer = zeilen.some(eigen);
      const uebersprungen = [ohneKonto ? ohneKonto + ' ohne Moodle-Konto' : '', nichtIm.length ? nichtIm.length + ' nicht im Notenkurs eingeschrieben (' + nichtIm.map((r) => r.s.name).join(', ') + ')' : '',
        lehrer ? 'deine eigene Zeile' : ''].filter(Boolean).join(', ');
      if (!mit.length) { info.textContent = 'Keine Note kann in den Notenkurs gehen' + (uebersprungen ? ' – übersprungen: ' + uebersprungen : '') + '.'; knopf.disabled = false; return; }
      // Vor dem Senden genau den Text zeigen, den der Schüler liest (Stand .48, Vorschlag 3) – hier an einem Beispiel, alle stehen in der Tabelle darunter
      const bsp = mit[0], bspText = bsp.feedback.length > 700 ? bsp.feedback.slice(0, 700) + ' …' : bsp.feedback;
      if (!confirm(mit.length + (mit.length === 1 ? ' Note' : ' Noten') + ' mit Rückmeldung eintragen?\nNotenkurs „' + z.kurz + '“, Zeile „' + z.name + '“.\nVorhandene Werte dieser Schüler in dieser Zeile werden ersetzt.'
        + (uebersprungen ? '\nÜbersprungen: ' + uebersprungen + '.' : '')
        + '\n\nSo liest es zum Beispiel ' + bsp.s.name + ' (' + bsp.punkte + ' Punkte):\n' + bspText + '\n\nDie Texte aller Schüler stehen in der Spalte „Rückmeldung“.')) { knopf.disabled = false; info.textContent = 'Nichts eingetragen.'; return; }
      info.textContent = 'Wird eingetragen …';
      if (!MO.sk) await MO.formular();
      const fd = new URLSearchParams({ sesskey: MO.sk, itemid: String(z.item) });
      for (const r of mit) { fd.append('finalgrade_' + z.item + '_' + r.s.mid, String(r.punkte)); fd.append('feedback_' + z.item + '_' + r.s.mid, r.feedback); }
      const res = await fetch('/grade/report/singleview/index.php?id=' + z.kurs + '&item=grade&itemid=' + z.item, { method: 'POST', credentials: 'same-origin', body: fd });
      if (/\/login\//.test(res.url)) throw new Error('anmelden');
      const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      const meldung = [...doc.querySelectorAll('.alert')].map((e) => e.textContent.replace(/Systemnachricht schließen|×/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean).join(' · ');
      info.textContent = 'Eingetragen – die App liest jetzt jede Note aus Moodle zurück …';
      const pruef = await mdZuruecklesen(z.kurs, z.item, mit);
      const gut = pruef.filter((x) => x.ok), schlecht = pruef.filter((x) => !x.ok), stufen = gut.filter((x) => x.stufeAnders);
      d.notenkurs = Object.assign({}, d.notenkurs, { id: z.kurs, idnummer: z.idnummer }); // fest für diese Klasse
      if (gut.length) d.notenkurs.zuletzt = { um: Date.now(), zeile: z.name, anzahl: gut.length };
      sichern();
      info.textContent = (schlecht.length
        ? '⚠ Bei ' + schlecht.length + ' von ' + pruef.length + ' Schülern stimmt etwas nicht: ' + schlecht.map((x) => x.r.s.name + ' (' + x.grund + ')').join('; ') + '. Bitte noch einmal „In Moodle eintragen“ tippen oder in Moodle unter „Bewertungen“ nachsehen.'
        : '✓ ' + gut.length + (gut.length === 1 ? ' Note' : ' Noten') + ' in „' + z.name + '“ eingetragen und aus Moodle zurückgelesen: Punkte und Rückmeldung stimmen.')
        + (stufen.length ? ' Hinweis: Moodle zeigt bei ' + stufen.map((x) => x.r.s.name + ' die Note ' + x.stufe + ' statt ' + komma(x.r.note)).join(', ') + '.' : '')
        + (uebersprungen ? ' Übersprungen: ' + uebersprungen + '.' : '') + (meldung ? ' (Moodle: ' + meldung + ')' : '');
    } catch (e) { info.textContent = moodleFehler(e); } finally { zr.disabled = false; knopf.disabled = !mdZiel; }
  });

  // ---------- Start ----------
  async function start() {
    $('stand').textContent = 'Stand ' + STAND;
    if (IN_MOODLE) { await moodleStart(); return; }
    try {
      const z = await DB.lies('kv', 'zustand');
      if (z && z.klassen) st = Object.assign(grund(), z);
      for (const [k, v] of await DB.alle('fotos')) if (!k.startsWith('o:')) fotos.set(k, v); // Originale „o:<id>“ lädt erst das Foto-Fenster
    } catch (e) {
      banner('Auf diesem Gerät kann die App nichts speichern (privates Surfen?). Bewertungen gehen beim Schließen verloren.');
    }
    if (!st.klassen[st.klasse]) st.klasse = klassenSortiert()[0] || null;
    zeichne();
    if (new URLSearchParams(location.search).get('stadtplan')) setTimeout(standVorladen, 300); // außerhalb Moodle nur zum Testen (siehe standAdresse)
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  window.__klassenApp = { stand: STAND, zustand: () => st, fotoAnzahl: () => fotos.size, bildVerkleinern, moodle: IN_MOODLE, speichereJetzt: () => moodleSpeichern(),
    abgleich: () => ({ rev: MO.rev, basis: !!MO.basis, offen: moodleOffen(), fehler: MO.fehler, offline: offlineAn(), vollstaendig: MO.vollstaendig, fotoFehlt: MO.fotoOffen.size, origFehlt: MO.origOffen.size, laeuft: MO.laeuft,
      eingaben: IN_MOODLE ? offeneZahl().n : 0, offenSeit: MO.offenSeit, neueFassung: MO.neueFassung }), fehlzeitenUebernehmen, fehlzeiten: (klasse, id) => fehlzeiten(id, st.klassen[klasse]),
    fassungPruefen: () => { MO.fassungUm = 0; return fassungPruefen(); }, // für Prüfskripte: sonst höchstens einmal je Stunde
    notenZiel: () => mdZiel, eigeneNummer: () => MO.uid, // für Prüfskripte (Stand .49)
    // für Prüfskripte (Stand .50): Lage des Bearbeitungsstands (nur Zahlen), der 30-s-Takt von Hand, „benutzt vor … ms“ und das Alter des Stands verstellen
    standLage: () => ({ klasse: standKlasse, da: !!standDaten, alt: !!(standDaten && standDaten.alt), um: standDaten ? standDaten.um : 0, anzahl: standDaten ? standDaten.size : 0, mitZeit: !!(standDaten && standDaten.mitZeit),
      mitAuftrag: !!(standDaten && standDaten.mitAuftrag), laedt: standLaedt, fehler: standFehlerText, heute: standHeute, rahmen: !!standRahmen, frei: standFrei }),
    standTakt, standNeuLesen, standStellen: (o) => { if (o && 'wartenMs' in o) standWartenMs = o.wartenMs; if (o && 'beruehrtVor' in o) beruehrtUm = Date.now() - o.beruehrtVor; if (o && 'standVor' in o && standDaten) { standDaten.um = Date.now() - o.standVor; standVersuchUm = 0; } },
    zuschnitt: () => ({ zoom: foto.zoom, ox: foto.ox, oy: foto.oy, angefasst: !!foto.angefasst, format: CH / C, aus: AUS_B + '×' + AUS_H, bild: !!foto.img }) };
  start();
})();
