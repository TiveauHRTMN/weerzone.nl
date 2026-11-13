// Rowano Tactics — seizoen: minuten, keepers, uitslagen, selectie, back-up en PDF.
import { POS_LABEL } from "./model.js";
import { seasonTotals, teamRecord, matchMinutes, score } from "./minutes.js";
import { shareBackup } from "./store.js";
import { screens, actions, commit, getState, render, esc, nameOf, fmtDate, setView, setSheet, getSheet, setFormMatch, toast } from "./ui.js";
import { uid, wastasRota } from "./model.js";

const menuBtn = `<button id="menu-btn" class="iconbtn no-print" data-action="menu" aria-label="Menu">⋯</button>`;
const back = `<button class="linkbtn no-print" data-action="back">‹ Terug</button>`;
const byDate = (a, b) => (a.date + a.time).localeCompare(b.date + b.time);
const stat = (key, value, label, cls = "") => `<div class="stat ${cls}" data-stat="${key}"><b>${value}</b><span>${label}</span></div>`;

screens.season = () => {
  const state = getState();
  const tot = seasonTotals(state);
  const rec = teamRecord(state);
  const diff = rec.goalsFor - rec.goalsAgainst;
  const rows = state.players
    .filter((p) => p.active || tot[p.id].matches)
    .map((p) => {
      const t = tot[p.id];
      const kcls = p.keeper === "moet" ? (t.keeper > 0 ? "ok" : "todo") : "";
      return `<tr data-player="${p.id}" data-action="player">
        <td>${esc(p.name)}</td><td data-col="field">${t.field}</td>
        <td data-col="keeper" class="${kcls}">${t.keeper}${kcls === "todo" ? " !" : kcls === "ok" ? " ✓" : ""}</td>
        <td data-col="bench">${t.bench}</td><td data-col="goals">${t.goals}</td></tr>`;
    })
    .join("");
  const matches = [...state.matches].sort(byDate).map((m) => {
    const sc = score(m);
    const right = m.status === "klaar" ? `<b>${sc.us}–${sc.them}</b>` : m.status === "live" ? "<b>bezig</b>" : `<span class="muted">${esc(m.time)} ${m.home ? "thuis" : "uit"}</span>`;
    return `<button class="matchrow" data-match="${m.id}" data-action="open-match"><span>${fmtDate(m.date)} · ${esc(m.opponent)}</span>${right}</button>`;
  }).join("");
  // topscorers: gelijk aantal = gedeelde plek (1, 1, 3)
  const scorers = state.players.filter((p) => tot[p.id].goals > 0)
    .sort((a, b) => tot[b.id].goals - tot[a.id].goals || a.name.localeCompare(b.name, "nl"));
  const top = scorers.map((p) => {
    const rank = scorers.findIndex((q) => tot[q.id].goals === tot[p.id].goals) + 1;
    return `<tr data-scorer-row="${p.id}"${rank === 1 ? ' class="top"' : ""}><td class="rank">${rank}</td><td>${esc(p.name)}</td><td>${tot[p.id].goals}</td></tr>`;
  }).join("");
  const showBackupBtn = getSheet()?.type !== "backup";
  return `<section id="screen-season" class="screen">
    <div class="bar"><div><div class="eyebrow">${esc(state.seasonName || "Seizoen")}</div><h1>Seizoen</h1></div>${menuBtn}</div>
    <div class="card" id="season-head">
      <div class="eyebrow">${rec.played} gespeeld</div>
      <div class="stats">${stat("won", rec.won, "Winst", "win")}${stat("drawn", rec.drawn, "Gelijk")}${stat("lost", rec.lost, "Verlies", "loss")}${stat("points", rec.points, "Punten", "pts")}</div>
      <div class="stats three">${stat("for", rec.goalsFor, "Voor")}${stat("against", rec.goalsAgainst, "Tegen")}${stat("diff", diff > 0 ? "+" + diff : diff, "Saldo", diff > 0 ? "win" : diff < 0 ? "loss" : "")}</div>
    </div>
    <div class="card"><table class="season" id="season-table">
      <thead><tr><th>Speler</th><th>Veld</th><th>🧤</th><th>Bank</th><th>⚽</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="summary" style="margin-top:8px">Minuten over het seizoen. Rood = moet nog keepen. Tik een naam voor posities.</p></div>
    <div class="card" id="match-list"><div class="eyebrow">Wedstrijden</div>${matches || '<p class="muted small">Nog geen wedstrijden.</p>'}
      <button id="btn-add-match" class="ghost no-print" data-action="add-match" style="margin-top:8px;width:100%">+ Wedstrijd</button></div>
    <div class="card" id="topscorers"><div class="eyebrow">Topscorers</div>
      ${top ? `<table class="season scorers"><tbody>${top}</tbody></table>` : '<p class="muted small">Nog geen doelpunten.</p>'}</div>
    <div class="row no-print">${showBackupBtn ? `<button id="btn-backup" class="ghost" data-action="backup">↓ Back-up</button>` : ""}<button id="btn-pdf" class="ghost" data-action="pdf">PDF</button></div>
    ${back}
  </section>`;
};

screens.wastas = () => {
  const today = new Date().toISOString().slice(0, 10);
  const rota = wastasRota(getState());
  const next = rota.find((r) => r.match.date >= today && r.match.status !== "klaar");
  const rows = rota.map((r) => `<tr data-wastas="${r.match.id}"${r === next ? ' style="font-weight:800"' : ""}>
      <td>${fmtDate(r.match.date)} ${esc(r.match.opponent)}</td><td>${esc(nameOf(r.player))}</td></tr>`).join("");
  return `<section id="screen-wastas" class="screen">
    <div class="bar"><div><div class="eyebrow">Na de wedstrijd mee naar huis</div><h1>Wastas</h1></div>${menuBtn}</div>
    <div class="card"><table class="season"><thead><tr><th>Wedstrijd</th><th>Wastas</th></tr></thead>
      <tbody>${rows || '<tr><td class="muted">Nog geen wedstrijden</td></tr>'}</tbody></table></div>
    ${back}
  </section>`;
};

function playerDetail(id) {
  const state = getState();
  const t = seasonTotals(state)[id];
  if (!t) return screens.season();
  const pos = Object.entries(t.pos).sort((a, b) => b[1] - a[1]).map(([p, min]) => `<tr><td>${esc(POS_LABEL[p] || p)}</td><td>${min}</td></tr>`).join("");
  const per = [...state.matches].sort(byDate).filter((m) => m.status !== "gepland" && m.present.includes(id)).map((m) => {
    const r = matchMinutes(m)[id];
    return `<tr><td>${fmtDate(m.date)} ${esc(m.opponent)}</td><td>${r.field}</td><td>${r.keeper}</td><td>${r.bench}</td><td>${r.goals}</td></tr>`;
  }).join("");
  return `<section id="player-detail" class="screen">
    <div class="bar"><div><div class="eyebrow">Speler</div><h1>${esc(nameOf(id))}</h1></div></div>
    <div class="card">${t.field} min veld · ${t.keeper} min keeper · ${t.bench} min bank · ${t.goals} doelpunten</div>
    <div class="card"><div class="eyebrow">Per positie</div><table class="season"><tbody>${pos || '<tr><td class="muted">Nog niet gespeeld</td></tr>'}</tbody></table></div>
    <div class="card"><div class="eyebrow">Per wedstrijd</div><table class="season"><thead><tr><th>Wedstrijd</th><th>Veld</th><th>🧤</th><th>Bank</th><th>⚽</th></tr></thead><tbody>${per}</tbody></table></div>
    <button class="linkbtn" data-action="to-season">‹ Seizoen</button>
  </section>`;
}

function matchDetail(id) {
  const state = getState();
  const m = state.matches.find((x) => x.id === id);
  if (!m) return screens.season();
  const sc = score(m);
  const mins = matchMinutes(m);
  const rows = m.present.map((pid) => {
    const r = mins[pid];
    return `<tr><td>${esc(nameOf(pid))}</td><td>${r.field}</td><td>${r.keeper}</td><td>${r.bench}</td><td>${r.goals}</td></tr>`;
  }).join("");
  return `<section id="match-detail" class="screen">
    <div class="bar"><div><div class="eyebrow">${fmtDate(m.date)} · ${m.home ? "thuis" : "uit"}</div><h1>${esc(m.opponent)} · ${sc.us}–${sc.them}</h1></div></div>
    <div class="card"><table class="season"><thead><tr><th>Speler</th><th>Veld</th><th>🧤</th><th>Bank</th><th>⚽</th></tr></thead><tbody>${rows}</tbody></table></div>
    <button class="linkbtn" data-action="to-season">‹ Seizoen</button>
  </section>`;
}

screens.detail = (view) => {
  const [kind, id] = view.split(":");
  return kind === "player" ? playerDetail(id) : matchDetail(id);
};

screens.squad = () => {
  const state = getState();
  const seg = (id, key, v, label, cur) =>
    `<button data-squad-${key}="${id}" data-v="${v}" data-action="squad-set" data-key="${key}" aria-pressed="${cur === v}">${label}</button>`;
  const rows = state.players.map((p) => `<div class="squadrow">
      <input data-squad-name="${p.id}" value="${esc(p.name)}" aria-label="Naam">
      <button class="pill" data-squad-active="${p.id}" data-action="squad-active" aria-pressed="${p.active}">${p.active ? "doet mee" : "niet actief"}</button>
      <div class="seg3" style="grid-column:1/-1">🧤 ${seg(p.id, "keeper", "wil", "wil graag", p.keeper)}${seg(p.id, "keeper", "moet", "min. 1×", p.keeper)}${seg(p.id, "keeper", "nee", "niet verplicht", p.keeper)}</div>
      <div class="seg3" style="grid-column:1/-1">↔ ${seg(p.id, "pref", "achter", "achter", p.pref)}${seg(p.id, "pref", "midden", "midden", p.pref)}${seg(p.id, "pref", "voor", "voor", p.pref)}</div>
      <button class="linkbtn" data-squad-remove="${p.id}" data-action="squad-remove" style="grid-column:1/-1;justify-self:start;color:var(--out)">Verwijderen</button>
    </div>`).join("");
  return `<section id="screen-squad" class="screen">
    <div class="bar"><div><div class="eyebrow">Selectie</div><h1>${state.players.length} spelers</h1></div></div>
    <p class="muted small">↔ = favoriete plek. De planner zet een kind daar zo'n 10 minuten per wedstrijd en laat het daarna rouleren. Tik nog eens om de voorkeur weg te halen.</p>
    <div class="card" style="display:flex;flex-direction:column;gap:8px">${rows}</div>
    <div class="row"><input id="squad-new" placeholder="Nieuwe speler"><button id="squad-add" class="primary" data-action="squad-add" style="flex:0 0 auto">+ Toevoegen</button></div>
    ${back}
  </section>`;
};

screens.sheets.backup = () => `<div id="backup-prompt" style="display:flex;flex-direction:column;gap:10px">
  <h2>Wedstrijd opgeslagen — bewaar een back-up</h2>
  <p class="muted small">Stuur het bestand naar jezelf (WhatsApp, mail of Drive). Raakt je telefoon iets kwijt, dan zet je het zo terug.</p>
  <button id="btn-backup" class="primary" data-action="backup">Back-up delen</button>
  <button id="backup-later" class="ghost" data-action="close-sheet">Later</button></div>`;

// ---------- acties ----------
actions.player = (el) => { setView("player:" + el.dataset.player); render(); };
actions["to-season"] = () => { setView("season"); render(); };
actions["open-match"] = (el) => {
  const m = getState().matches.find((x) => x.id === el.dataset.match);
  if (m.status === "gepland") {
    setFormMatch({ id: m.id, date: m.date, time: m.time, home: m.home, opponent: m.opponent, fromSeason: true });
    setView("match-form");
  } else setView("match:" + m.id);
  render();
};
actions.backup = async () => {
  const how = await shareBackup(getState());
  setSheet(null);
  render();
  toast(how === "shared" ? "Back-up gedeeld" : "Back-up gedownload");
};
actions.pdf = () => window.print();
actions["squad-set"] = (el) => {
  const id = el.getAttribute(`data-squad-${el.dataset.key}`);
  commit((s) => {
    const p = s.players.find((x) => x.id === id);
    const key = el.dataset.key;
    // voorkeur nog eens aantikken = weghalen; keeper blijft altijd een keuze
    p[key] = key === "pref" && p.pref === el.dataset.v ? null : el.dataset.v;
  });
};
actions["squad-active"] = (el) => {
  commit((s) => { const p = s.players.find((x) => x.id === el.dataset.squadActive); p.active = !p.active; });
};
// Speler weg uit de selectie (bv. naar een andere club). Gespeelde wedstrijden houden hun minuten en
// doelpunten; uit geplande wedstrijden verdwijnt hij.
screens.sheets["squad-remove"] = (sh) => `<h2>${esc(nameOf(sh.id))} verwijderen?</h2>
  <p class="muted small">Weg uit de selectie en uit geplande wedstrijden. Gespeelde wedstrijden en de uitslagen blijven kloppen.</p>
  <button id="squad-remove-ok" class="ghost" data-action="squad-remove-ok" style="color:var(--out)">Ja, verwijderen</button><button data-action="close-sheet" class="ghost">Annuleren</button>`;
actions["squad-remove"] = (el) => { setSheet({ type: "squad-remove", id: el.dataset.squadRemove }); render(); };
actions["squad-remove-ok"] = () => {
  const { id } = getSheet();
  setSheet(null);
  commit((s) => {
    s.players = s.players.filter((p) => p.id !== id);
    for (const m of s.matches) if (m.status === "gepland") m.present = m.present.filter((x) => x !== id);
  });
};
actions["squad-add"] = () => {
  const name = document.getElementById("squad-new").value.trim();
  if (!name) return toast("Typ een naam");
  commit((s) => { s.players.push({ id: uid(), name, keeper: "nee", pref: null, active: true }); });
};

document.getElementById("app").addEventListener("change", (e) => {
  const id = e.target.dataset?.squadName;
  const name = e.target.value?.trim();
  if (id && name) commit((s) => { s.players.find((p) => p.id === id).name = name; });
});

render();
