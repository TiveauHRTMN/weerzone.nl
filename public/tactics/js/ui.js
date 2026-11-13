// Rowano Tactics — UI: één scherm tegelijk, alles met één duim.
import { SYSTEMS, SYSTEM_HINT, POS_LABEL, BLOCKS, uid, effectiveRhythm, momentSegs, systemOfBlock, systemOfSeg, blockOfSeg } from "./model.js";
import { planMatch, planSummary, adviseSystem } from "./planner.js";
import { load, save, validateImport } from "./store.js";

const app = document.getElementById("app");
const toastEl = document.getElementById("toast");
const importEl = document.getElementById("import-file");

let state = load();
let view = null; // null = automatisch; anders 'season' | 'squad' | 'player:<id>' | 'match-form'
let sheet = null; // overlay: { type, ... }
let selected = null; // { seg, id } bij ruilen in het schema
let showPlan = false;
let formMatch = null; // wedstrijd die bewerkt wordt (kopie) of nieuw

// ---------- helpers ----------
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const DAYS = ["zo", "ma", "di", "wo", "do", "vr", "za"];
const MONTHS = ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
export function fmtDate(d) {
  if (!d) return "";
  const x = new Date(d + "T12:00:00");
  return `${DAYS[x.getDay()]} ${x.getDate()} ${MONTHS[x.getMonth()]}`;
}
export const nameOf = (id) => state.players.find((p) => p.id === id)?.name ?? "Oud-speler";
const byDate = (a, b) => (a.date + a.time).localeCompare(b.date + b.time);

export function toast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (toastEl.hidden = true), 2200);
}

export const getState = () => state;

/** De wedstrijd die nu aan de beurt is: een lopende, anders de eerstvolgende niet-afgeronde. */
export function nextMatch(s = state) {
  const live = s.matches.find((m) => m.status === "live");
  if (live) return live;
  return [...s.matches].filter((m) => m.status !== "klaar").sort(byDate)[0] || null;
}

/** Muteer de state, bewaar en teken opnieuw. Met undo: snapshot van de wedstrijd in match.history. */
export function commit(fn, { undoMatch = null } = {}) {
  if (undoMatch) {
    const { history, ...snap } = undoMatch;
    undoMatch.history = [...(history || []), JSON.parse(JSON.stringify(snap))].slice(-30);
  }
  fn(state);
  if (!save(state)) toast("Opslaan mislukt — maak een back-up");
  render();
}

function presentOf(match) {
  if (!match.present.length && match.status === "gepland") {
    // iedereen uit de selectie staat standaard aangevinkt; wie er niet is kruis je weg
    match.present = state.players.map((p) => p.id);
  }
  return match.present;
}

/** Kort label van de formatie(s) van een wedstrijd: "2-1-2" of "2-1-2 / 3-1-1 / …" als het per blok wisselt. */
export function systemsLabel(match) {
  const list = Array.from({ length: BLOCKS }, (_, b) => systemOfBlock(match, b));
  return new Set(list).size === 1 ? list[0] : list.join(" · ");
}

// ---------- veld ----------
// y: 15 = voorin, 91 = keeper
const COORDS = {
  "2-1-2": { LV: [28, 17], RV: [72, 17], M: [50, 44], LA: [28, 70], RA: [72, 70] },
  "2-2-1": { S: [50, 15], LM: [26, 42], RM: [74, 42], LA: [28, 70], RA: [72, 70] },
  "3-1-1": { S: [50, 15], M: [50, 42], LA: [17, 68], CA: [50, 72], RA: [83, 68] },
  "1-3-1": { S: [50, 15], LM: [17, 44], M: [50, 44], RM: [83, 44], CA: [50, 71] },
};
const WIDE = new Set(["3-1-1", "1-3-1"]); // drie naast elkaar: smallere naamplaatjes
// tap: { action, seg } maakt de spelers aantikbaar om te schuiven (twee tikken = ruilen)
export function pitchHtml(seg, system, { sub = () => "", going = [], tap = null, id = "" } = {}) {
  if (!seg) return "";
  const sys = systemOfSeg(seg, system);
  const tok = (pos, pid, cls, x, y) => {
    const attrs = `data-field="${pos}" ${pid ? `data-id="${pid}"` : ""} ${tap && pid ? `data-action="${tap.action}" data-seg="${tap.seg}"` : ""}`;
    const tag = tap && pid ? "button" : "div";
    const label = pid ? esc(nameOf(pid)) : "—";
    const isSel = tap && pid && selected && String(selected.seg) === String(tap.seg) && selected.id === pid ? " sel" : "";
    return `<${tag} class="tok ${cls}${going.includes(pid) ? " going" : ""}${pid ? "" : " empty"}${isSel}" ${attrs} style="left:${x}%;top:${y}%">${pos === "K" ? "🧤 " : ""}${label}${pid ? `<small>${esc(sub(pid, pos))}</small>` : ""}</${tag}>`;
  };
  const c = COORDS[sys] || COORDS["2-1-2"];
  return `<div class="pitch${WIDE.has(sys) ? " wide" : ""}" ${id ? `id="${id}"` : ""}>${SYSTEMS[sys]
    .map((pos) => tok(pos, seg.pos[pos], "", ...c[pos]))
    .join("")}${tok("K", seg.keeper, "k", 50, 91)}</div>`;
}

// ---------- schermen ----------
function screenSetup() {
  return `<section id="screen-setup" class="screen">
    <div class="bar"><div><div class="eyebrow">Rowano Tactics</div><h1>Wie zitten er in je team?</h1></div></div>
    <div class="card" style="display:flex;flex-direction:column;gap:8px">
      <p class="small">Heb je een code? Dan staan je spelers en wedstrijden er meteen in.</p>
      <input id="setup-code" placeholder="Code" autocapitalize="none" autocomplete="off" spellcheck="false">
      <button id="setup-code-go" class="primary big" data-action="code-load" data-input="setup-code">Laden</button>
    </div>
    <p class="muted small">Of typ de namen, één per regel. Keepers en voorkeuren stel je later in.</p>
    <textarea id="setup-names" placeholder="Naam&#10;Naam&#10;…"></textarea>
    <button id="setup-save" class="ghost big" data-action="setup-save">Opslaan</button>
    <button id="setup-import" class="linkbtn" data-action="import">Of laad een bestand ›</button>
  </section>`;
}

function prepScreen(match) {
  if (!match) {
    return `<section id="screen-prep" class="screen">
      <div class="bar"><div><div class="eyebrow">Geen wedstrijd gepland</div><h1>Zet je volgende wedstrijd erin</h1></div>${menuBtn()}</div>
      <button id="btn-add-match" class="primary big" data-action="add-match">+ Wedstrijd</button>
    </section>`;
  }
  const present = presentOf(match);
  const n = present.length;
  const rhythm = effectiveRhythm(match, n);
  const plan = planMatch(state, match);
  const sum = planSummary(plan, match, state);
  const moetNog = (id) => state.players.find((p) => p.id === id)?.keeper === "moet" && !keptBefore(id, match);
  const keepers = sum.keepers.map((id) => esc(nameOf(id)) + (moetNog(id) ? " (moet nog)" : "")).join(", ");
  const chips = state.players
    .map((p) => `<button class="chip" data-present="${p.id}" data-action="toggle-present" aria-pressed="${present.includes(p.id)}">${esc(p.name)}</button>`)
    .join("");
  const planRows = momentSegs(rhythm)
    .map((s) => {
      const seg = plan[s];
      const sys = systemOfSeg(seg, match.system);
      const btn = (id, role) =>
        `<button class="pn${selected && selected.seg === s && selected.id === id ? " sel" : ""}" data-plan-name data-action="plan-swap" data-seg="${s}" data-id="${id}" data-role="${role}">${role === "K" ? "🧤 " : ""}${esc(nameOf(id))}</button>`;
      const names = [btn(seg.keeper, "K"), ...SYSTEMS[sys].filter((p) => seg.pos[p]).map((p) => btn(seg.pos[p], p)), ...seg.bench.map((id) => btn(id, "B"))].join("");
      return `<div class="plan-row"><b>${s * 5}′<small>${sys}</small></b><div class="plan-names">${names}</div></div>`;
    })
    .join("");
  const adv = adviseSystem(state, match);
  const usesAdvice = systemsLabel(match) === adv.system;
  const sysLabel = systemsLabel(match);
  return `<section id="screen-prep" class="screen">
    <div class="bar"><div><div class="eyebrow">${fmtDate(match.date)} · ${esc(match.time)} · ${match.home ? "thuis" : "uit"}</div><h1>${esc(match.opponent)}</h1></div>${menuBtn()}</div>
    <div id="prep-count" class="count"><b>${n} kinderen</b>
      <div class="opts"><button id="prep-rhythm" class="pill" data-action="rhythm">wissel elke ${rhythm} min</button><button id="prep-system" class="pill" data-action="system-prep">${sysLabel} ⇄</button></div>
    </div>
    <div class="chips">${chips}</div>
    <p id="prep-summary" class="summary">${n} spelers · elke ${rhythm} min · ${sysLabel} · iedereen ${sum.minPlay}–${sum.maxPlay} min · langste bank ${sum.maxBenchStreak} min${sum.prefTotal ? ` · ${sum.prefHit}/${sum.prefTotal} op favoriete plek` : ""}<br>🧤 ${keepers}</p>
    ${n < 6 ? `<p class="summary" style="color:var(--out)">Let op: minder dan 6 spelers.</p>` : ""}
    ${usesAdvice ? "" : `<div class="tips"><div class="tip"><span>💡 Advies: <b>${adv.system}</b> — ${esc(adv.reason)}</span><button data-action="form-all" data-system="${adv.system}">Gebruik</button></div></div>`}
    <button id="prep-toggle-plan" class="linkbtn" data-action="toggle-plan">${showPlan ? "Verberg wisselschema ‹" : "Bekijk wisselschema ›"}</button>
    ${showPlan ? `<div id="prep-plan" class="plan">${planRows}<p class="summary">Tik twee namen in dezelfde rij om ze te ruilen.</p></div>` : ""}
    <div><div class="eyebrow" style="margin-bottom:6px">Aftrap · ${systemOfSeg(plan[0], match.system)}</div>${pitchHtml(plan[0], match.system, { id: "prep-pitch", tap: { action: "plan-swap", seg: 0 } })}
    <div class="benchline" style="margin-top:6px"><span class="eyebrow">Bank</span>${plan[0].bench.map((id) => `<button class="bchip${selected && selected.seg === 0 && selected.id === id ? " sel" : ""}" data-id="${id}" data-action="plan-swap" data-seg="0">${esc(nameOf(id))}</button>`).join("") || "—"}</div>
    <p class="summary">Tik twee spelers om ze te laten ruilen.</p></div>
    <button id="btn-ready" class="primary big" data-action="ready">Staan klaar ✓</button>
  </section>`;
}

function keptBefore(id, match) {
  return state.matches.some((m) => m.id !== match.id && m.status !== "gepland" && m.played.some((s) => s.keeper === id));
}

const menuBtn = () => `<button id="menu-btn" class="iconbtn no-print" data-action="menu" aria-label="Menu">⋯</button>`;

function menuSheet() {
  const item = (k, label) => `<button data-menu="${k}" data-action="menu-item">${label}</button>`;
  const live = nextMatch()?.status === "live";
  return `<div class="list" id="menu">
    ${item("seizoen", "📊 Seizoen")}${item("wedstrijden", "📅 Wedstrijden")}${item("selectie", "👥 Selectie")}${item("wastas", "🧺 Wastas")}
    ${live ? item("afronden", "🏁 Wedstrijd afronden") + item("opnieuw", "↺ Wedstrijd opnieuw beginnen") : ""}
    ${item("laden", "↑ Gegevens laden")}${item("wissen", "🗑 Alles wissen")}
    <button data-action="close-sheet">Sluiten</button></div>`;
}

/** Formatie kiezen: hele wedstrijd of per blok van 10 minuten. */
function formationSheet() {
  const match = nextMatch();
  if (!match) return "";
  const adv = adviseSystem(state, match);
  const allSame = new Set(Array.from({ length: BLOCKS }, (_, b) => systemOfBlock(match, b))).size === 1;
  const btns = (cur, action, extra = "") =>
    Object.keys(SYSTEMS).map((k) => `<button data-action="${action}" data-system="${k}" ${extra} aria-pressed="${k === cur}"${k === adv.system ? ' class="adv"' : ""}>${k}</button>`).join("");
  const blocks = Array.from({ length: BLOCKS }, (_, b) =>
    `<div class="blockrow"><b>${b * 10}–${b * 10 + 10}′</b><div class="sysgrid">${btns(systemOfBlock(match, b), "form-block", `data-block="${b}"`)}</div></div>`).join("");
  return `<h2>Formatie</h2>
    <p class="muted small">💡 Advies: <b>${adv.system}</b> — ${esc(adv.reason)}</p>
    <div class="eyebrow">Hele wedstrijd</div>
    <div class="sysgrid">${btns(allSame ? systemOfBlock(match, 0) : null, "form-all")}</div>
    <p class="muted small">${Object.keys(SYSTEMS).map((k) => `<b>${k}</b> ${SYSTEM_HINT[k]}`).join(" · ")}</p>
    <div class="eyebrow">Per blok</div>
    ${blocks}
    <button class="primary" data-action="close-sheet">Klaar</button>`;
}

function matchForm() {
  const m = formMatch;
  return `<section id="screen-match-form" class="screen">
    <div class="bar"><div><div class="eyebrow">${m.id ? "Wedstrijd bewerken" : "Nieuwe wedstrijd"}</div><h1>${esc(m.opponent || "Tegenstander")}</h1></div></div>
    <label class="small muted">Tegenstander<input id="mf-opponent" value="${esc(m.opponent)}" placeholder="Bijv. Club JO8-1"></label>
    <div class="row"><label class="small muted">Datum<input id="mf-date" type="date" value="${esc(m.date)}"></label>
    <label class="small muted">Aftrap<input id="mf-time" type="time" value="${esc(m.time)}"></label></div>
    <div class="grid2" id="mf-home"><button data-action="mf-home" data-home="1" aria-pressed="${m.home}">Thuis</button><button data-action="mf-home" data-home="0" aria-pressed="${!m.home}">Uit</button></div>
    <button id="mf-save" class="primary big" data-action="mf-save">Opslaan</button>
    ${m.id ? `<button id="mf-delete" class="ghost" data-action="mf-delete">Verwijderen</button>` : ""}
    <button class="linkbtn" data-action="back">‹ Terug</button>
  </section>`;
}

// Live- en seizoensschermen worden in latere stappen ingevuld; tot die tijd een eenvoudige weergave.
export const screens = {
  live: (match) => `<section id="screen-live" class="screen"><h1>${esc(match.opponent)}</h1></section>`,
  season: () => `<section id="screen-season" class="screen"><h1>Seizoen</h1><button class="linkbtn" data-action="back">‹ Terug</button></section>`,
  detail: () => "",
  squad: () => `<section id="screen-squad" class="screen"><h1>Selectie</h1><button class="linkbtn" data-action="back">‹ Terug</button></section>`,
  sheets: {},
};

export function render() {
  let html;
  const match = nextMatch();
  if (view === "match-form" && formMatch) html = matchForm();
  else if (view === "season") html = screens.season();
  else if (view === "squad") html = screens.squad();
  else if (view === "wastas") html = screens.wastas();
  else if (view && view.includes(":")) html = screens.detail(view);
  else if (!state.players.length) html = screenSetup();
  else if (match?.status === "live") html = screens.live(match);
  else html = prepScreen(match);

  if (sheet) {
    const body = sheet.type === "menu" ? menuSheet() : sheet.type === "formation" ? formationSheet() : screens.sheets[sheet.type]?.(sheet) || "";
    html += `<div class="sheet-bg" data-action="close-sheet"><div class="sheet" data-stop>${body}</div></div>`;
  }
  app.innerHTML = html;
  const screenId = app.querySelector(".screen")?.id;
  if (screenId !== render.last) window.scrollTo(0, 0); // nieuw scherm opent bovenaan
  render.last = screenId;
}

// ---------- acties ----------
export const actions = {
  "setup-save": () => {
    const names = [...new Set(document.getElementById("setup-names").value.split("\n").map((s) => s.trim()).filter(Boolean))];
    if (!names.length) return toast("Typ minstens één naam");
    commit((s) => {
      s.players = names.map((name) => ({ id: uid(), name, keeper: "wil", pref: null, active: true }));
    });
  },
  import: () => importEl.click(),
  "code-load": async (el) => {
    const code = document.getElementById(el.dataset.input)?.value.trim();
    if (!code) return toast("Typ de code");
    el.disabled = true;
    try {
      const res = await fetch("/api/tactics-seed", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return toast(data.error || "Laden lukt nu niet");
      applyImport(data.state);
    } catch {
      toast("Geen internet: probeer het zo nog eens");
    } finally {
      el.disabled = false;
    }
  },
  menu: () => { sheet = { type: "menu" }; render(); },
  "close-sheet": () => { sheet = null; render(); },
  "menu-item": (el) => {
    const k = el.dataset.menu;
    sheet = null;
    if (k === "seizoen" || k === "wedstrijden") view = "season";
    else if (k === "selectie") view = "squad";
    else if (k === "wastas") view = "wastas";
    else if (k === "laden") sheet = { type: "load" };
    else if (k === "wissen") return actions["wipe"]();
    else if (k === "afronden") return actions["end-match"]?.();
    else if (k === "opnieuw") sheet = { type: "restart" };
    render();
  },
  wipe: () => {
    sheet = { type: "wipe" };
    render();
  },
  back: () => { view = null; formMatch = null; render(); },
  "add-match": () => {
    formMatch = { id: "", date: "", time: "", home: true, opponent: "", fromSeason: view === "season" };
    view = "match-form";
    render();
  },
  "mf-home": (el) => {
    readForm();
    formMatch.home = el.dataset.home === "1";
    render();
  },
  "mf-save": () => {
    readForm();
    if (!formMatch.opponent || !formMatch.date) return toast("Vul tegenstander en datum in");
    commit((s) => {
      const existing = s.matches.find((m) => m.id === formMatch.id);
      if (existing) Object.assign(existing, { opponent: formMatch.opponent, date: formMatch.date, time: formMatch.time, home: formMatch.home });
      else s.matches.push({ id: uid(), date: formMatch.date, time: formMatch.time, home: formMatch.home, opponent: formMatch.opponent,
        present: [], system: "2-1-2", blockSystems: Array(BLOCKS).fill(null), rhythm: null, swaps: [], status: "gepland", played: [], plan: [], goals: [], history: [] });
      s.matches.sort(byDate);
    });
    const back = view === "match-form" && formMatch.fromSeason ? "season" : null;
    formMatch = null;
    view = back;
    render();
  },
  "mf-delete": () => {
    const id = formMatch.id;
    commit((s) => { s.matches = s.matches.filter((m) => m.id !== id); });
    formMatch = null;
    view = "season";
    render();
  },
  "toggle-present": (el) => {
    const match = nextMatch();
    const id = el.dataset.present;
    commit(() => {
      const present = presentOf(match);
      match.present = present.includes(id) ? present.filter((x) => x !== id) : [...present, id];
      match.rhythm = null; // aanwezigheid bepaalt het ritme opnieuw
    });
  },
  rhythm: () => {
    const match = nextMatch();
    commit(() => { match.rhythm = effectiveRhythm(match, presentOf(match).length) === 10 ? 5 : 10; });
  },
  "system-prep": () => { sheet = { type: "formation" }; render(); },
  "form-all": (el) => {
    const match = nextMatch();
    const sys = el.dataset.system;
    commit(() => {
      match.system = sys;
      match.blockSystems = Array(BLOCKS).fill(null);
    });
    toast(`Formatie ${sys}`);
  },
  "form-block": (el) => {
    const match = nextMatch();
    const b = Number(el.dataset.block);
    const sys = el.dataset.system;
    commit(() => {
      const list = Array.from({ length: BLOCKS }, (_, i) => systemOfBlock(match, i));
      list[b] = sys;
      if (new Set(list).size === 1) { match.system = sys; match.blockSystems = Array(BLOCKS).fill(null); }
      else match.blockSystems = list;
    });
  },
  "toggle-plan": () => { showPlan = !showPlan; selected = null; render(); },
  "plan-swap": (el) => {
    const seg = Number(el.dataset.seg);
    const id = el.dataset.id;
    if (selected && selected.seg === seg && selected.id !== id) {
      const match = nextMatch();
      const a = selected.id;
      selected = null;
      commit(() => { match.swaps = [...(match.swaps || []), { seg, a, b: id }]; });
    } else {
      selected = selected && selected.id === id && selected.seg === seg ? null : { seg, id };
      render();
    }
  },
  ready: () => {
    const match = nextMatch();
    const plan = planMatch(state, match);
    commit(() => {
      match.present = presentOf(match);
      match.rhythm = effectiveRhythm(match, match.present.length); // ritme ligt vast zodra de wedstrijd begint
      match.plan = plan;
      match.played = [];
      match.goals = [];
      match.history = [];
      match.status = "live";
    });
  },
};

function readForm() {
  const v = (id) => document.getElementById(id)?.value ?? "";
  formMatch.opponent = v("mf-opponent").trim();
  formMatch.date = v("mf-date");
  formMatch.time = v("mf-time");
}

app.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  if (el.classList.contains("sheet-bg") && e.target.closest("[data-stop]")) return;
  const fn = actions[el.dataset.action];
  if (fn) fn(el, e);
});

// Zet geïmporteerde gegevens neer; de vorige stand blijft als reserve bewaard.
function applyImport(obj) {
  const v = validateImport(obj);
  if (!v.ok) return toast(v.error);
  try { localStorage.setItem("rowano-tactics-v2-vorige", JSON.stringify(state)); } catch { /* geen ruimte: niet erg */ }
  state = v.state;
  save(state);
  view = null;
  sheet = null;
  render();
  toast("Gegevens geladen");
}

importEl.addEventListener("change", async () => {
  const file = importEl.files?.[0];
  importEl.value = "";
  if (!file) return;
  let obj;
  try {
    obj = JSON.parse(await file.text());
  } catch {
    return toast("Dit bestand kan ik niet lezen");
  }
  applyImport(obj);
});

screens.sheets.load = () => `<div id="load-sheet" style="display:flex;flex-direction:column;gap:10px">
  <h2>Gegevens laden</h2>
  <p class="muted small">Vervangt wat nu op deze telefoon staat.</p>
  <input id="load-code" placeholder="Code" autocapitalize="none" autocomplete="off" spellcheck="false">
  <button id="load-code-go" class="primary" data-action="code-load" data-input="load-code">Laden met code</button>
  <button id="load-file" class="ghost" data-action="import">Uit een bestand (back-up)</button>
  <button class="ghost" data-action="close-sheet">Annuleren</button></div>`;

screens.sheets.wipe = () => `<h2>Alles wissen?</h2><p class="muted small">Selectie, wedstrijden en minuten verdwijnen van deze telefoon. Maak eerst een back-up.</p>
  <button class="ghost" data-action="wipe-ok" style="color:var(--out)">Ja, alles wissen</button><button data-action="close-sheet" class="ghost">Annuleren</button>`;
actions["wipe-ok"] = () => {
  sheet = null;
  view = null;
  commit((s) => { s.players = []; s.matches = []; s.seasonName = ""; s.keeperDeadline = ""; });
};

export function setView(v) { view = v; }
export function getView() { return view; }
export function setSheet(s) { sheet = s; }
export function getSheet() { return sheet; }
export function setSelected(s) { selected = s; }
export function getSelected() { return selected; }
export function setFormMatch(m) { formMatch = m; }
export const posLabel = (p) => POS_LABEL[p] || p;
export { blockOfSeg };

render();

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/tactics/sw.js", { scope: "/tactics/" }).catch(() => {});
}
