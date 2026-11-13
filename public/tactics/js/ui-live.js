// Rowano Tactics — live: de wedstrijd als rijtje kaarten. Minuten tellen per moment, niet per tik.
import { SEGS, SEG_MIN, SEGS_PER_BLOCK, BLOCKS, SYSTEMS, SYSTEM_HINT, momentSegs, effectiveRhythm, blockOfSeg, isBlockStart, systemOfBlock, systemOfSeg, remapPositions } from "./model.js";
import { planMatch, endLineup, swapInSeg, liveTips } from "./planner.js";
import { matchMinutes, score } from "./minutes.js";
import { screens, actions, commit, nextMatch, getState, render, esc, nameOf, pitchHtml, posLabel, setSheet, getSheet, setView, toast, setSelected, getSelected } from "./ui.js";

const clone = (x) => JSON.parse(JSON.stringify(x));
const playing = (seg) => [seg.keeper, ...Object.values(seg.pos)].filter(Boolean);

function rhythmOf(match) {
  return match.rhythm || effectiveRhythm(match, match.present.length);
}

/** Waar staan we: cur = eerste niet-bevestigde stuk, target = het volgende moment (of SEGS = einde). */
function where(match) {
  const cur = match.played.length;
  const target = momentSegs(rhythmOf(match)).find((s) => s > cur) ?? SEGS;
  const now = endLineup(match.plan[Math.max(cur, target - 1)] || match.plan[cur]);
  const next = target < SEGS ? match.plan[target] : null;
  return { cur, target, now, next };
}

function replanFrom(match, seg) {
  if (seg + 1 < SEGS) match.plan = planMatch(getState(), match, { fromSeg: seg + 1, current: match.plan[seg] });
}

function benchStreak(match, id) {
  let run = 0;
  for (let s = match.played.length - 1; s >= 0 && match.played[s].bench.includes(id); s--) run += SEG_MIN;
  return run;
}

const prevBtn = (w) => (w.cur > 0 ? `<button id="btn-prev" class="pill" data-action="prev-moment">‹ Vorige</button>` : "");
const isSel = (id) => getSelected()?.seg === "live" && getSelected()?.id === id;

// ---------- kaart ----------
function cardHtml(match, w) {
  const { target, now, next } = w;
  if (!next) {
    const sc = score(match);
    return `<div class="bigcard" id="card"><div class="whenrow"><div class="when" id="card-when">Einde</div>${prevBtn(w)}</div>
      <div class="mv">Eindstand ${sc.us} – ${sc.them}</div>
      <button id="end-ok" class="done" data-action="end-ok">Wedstrijd klaar ✓</button></div>`;
  }
  const outs = playing(now).filter((id) => !playing(next).includes(id));
  const ins = playing(next).filter((id) => !playing(now).includes(id));
  const nm = (id, attr) => `<button data-${attr}="${id}" data-action="card-pick" data-kind="${attr}">${esc(nameOf(id))}</button>`;
  const doneLabel = outs.length || next.keeper !== now.keeper ? "Gedaan ✓" : "Verder ✓";

  if (isBlockStart(target)) {
    const k = next.keeper === now.keeper ? `🧤 ${nm(next.keeper, "card-keeper")} blijft op doel` : `🧤 ${nm(next.keeper, "card-keeper")} op doel`;
    const sysNext = systemOfSeg(next, match.system);
    const sysChange = sysNext !== systemOfSeg(now, match.system) ? `<div class="mv" style="font-size:15px">Nieuwe formatie: ${sysNext}</div>` : "";
    return `<div class="bigcard" id="card">
      <div class="whenrow"><div class="when" id="card-when">Blok ${blockOfSeg(target) + 1}</div>${prevBtn(w)}</div>
      <div class="mv">${k}</div>
      ${sysChange}
      ${outs.length ? `<div class="mv"><span class="out">↓</span>${outs.map((id) => `<span class="out">${nm(id, "card-out")}</span>`).join("")}</div>` : ""}
      ${ins.length ? `<div class="mv"><span class="in">↑</span>${ins.map((id) => `<span class="in">${nm(id, "card-in")}</span>`).join("")}</div>` : ""}
      ${pitchHtml(next, match.system, { sub: (_, pos) => posLabel(pos) })}
      <button id="btn-done" class="done" data-action="done">${doneLabel}</button></div>`;
  }
  // halverwege het blok: invaller neemt de positie over
  const pairs = ins.map((inId) => {
    const pos = Object.keys(next.pos).find((p) => next.pos[p] === inId);
    return { inId, outId: now.pos[pos], pos };
  });
  return `<div class="bigcard" id="card">
    <div class="whenrow"><div class="when" id="card-when">${target * SEG_MIN}′</div>${prevBtn(w)}</div>
    ${pairs.length ? pairs.map((p) => `<div class="mv"><span class="out">↓ ${nm(p.outId, "card-out")}</span><span class="in">↑ ${nm(p.inId, "card-in")}</span><span class="pos">→ ${posLabel(p.pos)}</span></div>`).join("") : `<div class="mv">Geen wissel om ${target * SEG_MIN}′</div>`}
    <button id="btn-done" class="done" data-action="done">${doneLabel}</button></div>`;
}

function tipsHtml(match, w) {
  const tips = liveTips(getState(), match, w);
  if (!tips.length) return "";
  return `<div class="tips" id="live-tips">${tips.map((t) => `<div class="tip ${t.kind}"><span>💡 ${esc(t.text)}</span>${t.action ? `<button data-action="${t.action}" data-system="${esc(t.data)}">${esc(t.data)}</button>` : ""}</div>`).join("")}</div>`;
}

screens.live = (match) => {
  const w = where(match);
  const mins = matchMinutes(match);
  const sc = score(match);
  const moments = [...momentSegs(rhythmOf(match)), SEGS];
  const progress = moments.slice(1).map((s) => `<i class="${s <= w.cur ? "d" : s === w.target ? "n" : ""}"></i>`).join("");
  const going = w.next ? playing(w.now).filter((id) => !playing(w.next).includes(id)) : [];
  const block = Math.min(blockOfSeg(w.cur) + 1, 4);
  const benchNow = w.now.bench.filter((id) => !(match.gone || []).includes(id));
  return `<section id="screen-live" class="screen">
    <div class="livebar"><div><div class="eyebrow">${w.cur >= SEGS ? "Afgefloten" : `Blok ${block} · ${esc(match.opponent)}`}</div><div class="progress" id="live-progress">${progress}</div></div>
      <div class="row" style="flex:0 0 auto"><div class="score" id="score">${sc.us} – ${sc.them}</div><button id="menu-btn" class="iconbtn" data-action="menu" aria-label="Menu">⋯</button></div></div>
    ${cardHtml(match, w)}
    ${tipsHtml(match, w)}
    <div class="goalbtns"><button id="btn-goal-us" data-action="goal-us">⚽ Wij</button><button id="btn-goal-them" data-action="goal-them">Tegen</button><button id="btn-undo" data-action="undo" aria-label="Ongedaan maken">↶</button></div>
    <div class="pitchbar"><span class="muted small">${w.cur < SEGS ? "Tik twee spelers om te schuiven" : ""}</span><button id="btn-system" class="pill" data-action="system-live">${systemOfSeg(w.now, match.system)} ⇄</button></div>
    ${pitchHtml(w.now, match.system, { id: "live-pitch", going, tap: w.cur < SEGS ? { action: "live-tok", seg: "live" } : null, sub: (id) => `${(mins[id]?.field || 0) + (mins[id]?.keeper || 0)}′` })}
    <div class="benchline" id="live-bench"><span class="eyebrow">Bank</span>${benchNow.map((id) => {
      const st = benchStreak(match, id);
      const tag = w.cur < SEGS ? "button" : "span";
      return `<${tag} class="bchip${st >= 10 ? " long" : ""}${isSel(id) ? " sel" : ""}" data-id="${id}"${w.cur < SEGS ? ' data-action="live-tok"' : ""}>${esc(nameOf(id))}${st ? ` · ${st}′` : ""}</${tag}>`;
    }).join("") || '<span class="muted small">niemand</span>'}</div>
    <button id="btn-other" class="linkbtn" data-action="other">Iets anders gebeurd? (blessure, andere wissel) ›</button>
  </section>`;
};

// ---------- sheets ----------
screens.sheets.pick = (sh) =>
  `<h2>Wie in plaats van ${esc(nameOf(sh.id))}?</h2><div class="grid2">${sh.options.map((id) => `<button data-pick="${id}" data-action="pick">${esc(nameOf(id))}</button>`).join("")}</div>
   <button class="ghost" data-action="close-sheet">Annuleren</button>`;

screens.sheets.scorer = (sh) =>
  `<h2 id="scorer-sheet">Wie scoorde?</h2><div class="grid2">${sh.options.map((id) => `<button data-scorer="${id}" data-action="scorer">${esc(nameOf(id))}</button>`).join("")}</div>
   <button id="scorer-skip" class="ghost" data-action="scorer" data-scorer-skip>Overslaan</button>`;

screens.sheets.system = (sh) =>
  `<h2>Formatie vanaf nu</h2><p class="muted small">Geldt voor de rest van de wedstrijd; het wisselschema past zich aan.</p>
   <div class="grid2">${Object.keys(SYSTEMS).map((k) => `<button data-system="${k}" data-action="set-system" aria-pressed="${k === sh.current}">${k}<small>${SYSTEM_HINT[k]}</small></button>`).join("")}</div>
   <button class="ghost" data-action="close-sheet">Annuleren</button>`;

screens.sheets["end-confirm"] = () =>
  `<h2 id="end-confirm">Wedstrijd afronden</h2><p class="muted small">Ging de rest volgens plan?</p>
   <button id="end-ok" class="primary" data-action="end-ok">Ja, rest volgens plan</button>
   <button id="end-stop" class="ghost" data-action="end-stop">Nee, gestopt — tel alleen tot nu</button>
   <button class="ghost" data-action="close-sheet">Annuleren</button>`;

screens.sheets.other = (sh) => {
  const match = nextMatch();
  const w = where(match);
  const blockStart = blockOfSeg(w.cur) * SEGS_PER_BLOCK;
  const from = (w.cur - blockStart) * SEG_MIN + 1;
  const to = Math.min(9, (Math.min(w.target, blockStart + SEGS_PER_BLOCK) - blockStart) * SEG_MIN - 1);
  const mins = [];
  for (let m = from; m <= to; m++) mins.push(m);
  const pressed = (v, x) => `aria-pressed="${v === x}"`;
  const benchNow = w.now.bench.filter((id) => !(match.gone || []).includes(id));
  return `<h2>Iets anders gebeurd</h2>
    <div class="grid2"><button data-other="wissel" data-action="other-set" data-k="kind" data-v="wissel" ${pressed(sh.kind, "wissel")}>Andere wissel</button>
      <button data-other="stopt" data-action="other-set" data-k="kind" data-v="stopt" ${pressed(sh.kind, "stopt")}>Speler stopt</button></div>
    ${sh.kind ? `<div class="eyebrow">${sh.kind === "stopt" ? "Wie stopt?" : "Wie gaat eruit?"}</div>
      <div class="grid2">${(sh.kind === "stopt" ? [...playing(w.now), ...benchNow] : playing(w.now)).map((id) => `<button data-other-out="${id}" data-action="other-set" data-k="out" data-v="${id}" ${pressed(sh.out, id)}>${esc(nameOf(id))}</button>`).join("")}</div>` : ""}
    ${sh.out && playing(w.now).includes(sh.out) ? `<div class="eyebrow">Wie komt erin?</div><div class="grid2">${benchNow.map((id) => `<button data-other-in="${id}" data-action="other-set" data-k="in" data-v="${id}" ${pressed(sh.in, id)}>${esc(nameOf(id))}</button>`).join("")}
      ${sh.kind === "stopt" ? `<button data-other-in="" data-action="other-set" data-k="in" data-v="" ${pressed(sh.in, "")}>Niemand</button>` : ""}</div>` : ""}
    ${sh.out ? `<div class="eyebrow">Op welke minuut van blok ${blockOfSeg(w.cur) + 1}?</div><div class="minutes">${mins.map((m) => `<button data-minute="${m}" data-action="other-set" data-k="minute" data-v="${m}" ${pressed(String(sh.minute), String(m))}>${m}′</button>`).join("")}</div>` : ""}
    <button id="other-save" class="primary" data-action="other-save">Opslaan</button>
    <button class="ghost" data-action="close-sheet">Annuleren</button>`;
};

// ---------- acties ----------
let lastDone = 0;
actions.done = () => {
  if (Date.now() - lastDone < 600) return;
  lastDone = Date.now();
  const match = nextMatch();
  const { cur, target } = where(match);
  commit(() => {
    match.played = [...match.played, ...clone(match.plan.slice(cur, target))];
  }, { undoMatch: match });
};

actions["card-pick"] = (el) => {
  const match = nextMatch();
  const { next } = where(match);
  const kind = el.dataset.kind;
  const id = el.dataset[kind === "card-in" ? "cardIn" : kind === "card-out" ? "cardOut" : "cardKeeper"];
  const gone = match.gone || [];
  const live = match.present.filter((x) => !gone.includes(x) && x !== id);
  let options;
  if (kind === "card-in") options = live.filter((x) => !playing(next).includes(x));
  else if (kind === "card-out") options = live.filter((x) => playing(next).includes(x) && x !== next.keeper);
  else options = live;
  setSheet({ type: "pick", id, options });
  render();
};

actions.pick = (el) => {
  const match = nextMatch();
  const sh = getSheet();
  const { target } = where(match);
  setSheet(null);
  commit(() => {
    swapInSeg(match.plan[target], sh.id, el.dataset.pick);
    replanFrom(match, target);
  }, { undoMatch: match });
};

actions["goal-us"] = () => {
  // iedereen die er is mag scoren, ook wie op de bank zit of net is gewisseld
  setSheet({ type: "scorer", options: [...new Set(nextMatch().present)] });
  render();
};
actions.scorer = (el) => {
  const match = nextMatch();
  setSheet(null);
  const scorer = el.hasAttribute("data-scorer-skip") ? null : el.dataset.scorer;
  commit(() => { match.goals = [...match.goals, { seg: Math.min(match.played.length, SEGS - 1), us: true, scorer }]; }, { undoMatch: match });
};
actions["goal-them"] = () => {
  const match = nextMatch();
  commit(() => { match.goals = [...match.goals, { seg: Math.min(match.played.length, SEGS - 1), us: false, scorer: null }]; }, { undoMatch: match });
};

actions.undo = () => {
  const match = nextMatch();
  const history = match.history || [];
  if (!history.length) return toast("Niets om ongedaan te maken");
  const snap = history[history.length - 1];
  commit(() => {
    for (const k of Object.keys(match)) if (k !== "history" && !(k in snap)) delete match[k];
    Object.assign(match, clone(snap), { history: history.slice(0, -1) });
  });
};

// terug naar het vorige moment: de laatst bevestigde stukken gaan terug naar het plan
actions["prev-moment"] = () => {
  const match = nextMatch();
  const { cur } = where(match);
  const prev = [...momentSegs(rhythmOf(match))].reverse().find((s) => s < cur) ?? 0;
  setSelected(null);
  commit(() => { match.played = match.played.slice(0, prev); }, { undoMatch: match });
};

// schuiven: twee spelers ruilen in het stuk dat nu loopt (veld-veld, veld-bank, keeper-veld)
actions["live-tok"] = (el) => {
  const id = el.dataset.id;
  const sel = getSelected();
  if (!sel || sel.seg !== "live" || sel.id === id) {
    setSelected(sel?.seg === "live" && sel.id === id ? null : { seg: "live", id });
    return render();
  }
  setSelected(null);
  const match = nextMatch();
  const { cur, target } = where(match);
  commit(() => {
    for (let s = cur; s < target; s++) {
      swapInSeg(match.plan[s], sel.id, id);
      for (const ch of match.plan[s].changes || []) {
        for (const k of ["out", "in"]) ch[k] = ch[k] === sel.id ? id : ch[k] === id ? sel.id : ch[k];
      }
    }
    replanFrom(match, target - 1);
  }, { undoMatch: match });
};

screens.sheets.restart = () =>
  `<h2>Wedstrijd opnieuw beginnen?</h2><p class="muted small">Minuten, wissels en uitslag van deze wedstrijd gaan weg. Handig na een testrondje.</p>
   <button id="restart-ok" class="ghost" data-action="restart-ok" style="color:var(--out)">Ja, opnieuw beginnen</button>
   <button class="ghost" data-action="close-sheet">Annuleren</button>`;
actions["restart-ok"] = () => {
  const match = nextMatch();
  setSheet(null);
  setSelected(null);
  commit(() => {
    Object.assign(match, { status: "gepland", played: [], plan: [], goals: [], gone: [], history: [], rhythm: null });
  });
};

actions["system-live"] = () => {
  const match = nextMatch();
  setSheet({ type: "system", current: systemOfSeg(where(match).now, match.system) });
  render();
};
// Formatie wisselen tijdens de wedstrijd: geldt vanaf het huidige blok. Wie er nu staat schuift naar de
// dichtstbijzijnde plek in de nieuwe formatie; de rest van het schema wordt opnieuw berekend.
actions["set-system"] = (el) => {
  const match = nextMatch();
  const sys = el.dataset.system;
  setSheet(null);
  const { cur } = where(match);
  if (cur >= SEGS) return render();
  const block = blockOfSeg(cur);
  if (sys === systemOfSeg(match.plan[cur], match.system) && systemOfBlock(match, BLOCKS - 1) === sys) return render();
  commit(() => {
    const list = Array.from({ length: BLOCKS }, (_, b) => systemOfBlock(match, b));
    for (let b = block; b < BLOCKS; b++) list[b] = sys;
    match.blockSystems = list;
    const seg = match.plan[cur];
    seg.pos = remapPositions(seg.pos, sys);
    // een eventuele wissel binnen dit stuk houdt zijn spelers; posities volgen vanzelf via endLineup
    replanFrom(match, cur);
  }, { undoMatch: match });
  toast(`Formatie ${sys} vanaf nu`);
};

actions.other = () => { setSheet({ type: "other", kind: null, out: null, in: null, minute: null }); render(); };
actions["other-set"] = (el) => {
  const sh = getSheet();
  const k = el.dataset.k;
  sh[k] = k === "minute" ? Number(el.dataset.v) : el.dataset.v;
  if (k === "kind") Object.assign(sh, { out: null, in: null });
  render();
};
actions["other-save"] = () => {
  const sh = getSheet();
  const match = nextMatch();
  const w = where(match);
  const onField = sh.out && playing(w.now).includes(sh.out);
  if (!sh.kind || !sh.out || !sh.minute || (sh.kind === "wissel" && !sh.in) || (onField && sh.in == null)) {
    return toast("Kies wie, (wie erin) en de minuut");
  }
  const blockStart = blockOfSeg(w.cur) * SEGS_PER_BLOCK;
  const seg = blockStart + Math.floor(sh.minute / SEG_MIN);
  const at = sh.minute % SEG_MIN;
  const inId = onField ? sh.in || null : null;
  setSheet(null);
  commit(() => {
    const target = match.plan[seg];
    if (sh.kind === "wissel") {
      if (at === 0) swapInSeg(target, sh.out, inId);
      else target.changes = [...(target.changes || []), { at, out: sh.out, in: inId }];
    } else {
      if (at === 0) {
        Object.assign(target, endLineup({ ...target, changes: [{ at: 1, out: sh.out, in: inId, leave: true }] }));
      } else target.changes = [...(target.changes || []), { at, out: sh.out, in: inId, leave: true }];
      match.gone = [...(match.gone || []), sh.out];
    }
    replanFrom(match, seg);
  }, { undoMatch: match });
};

function finish(match, { rest }) {
  setSheet(null);
  commit(() => {
    if (rest) match.played = [...match.played, ...clone(match.plan.slice(match.played.length, SEGS))];
    match.status = "klaar";
    match.history = [];
  });
  setView("season");
  setSheet(screens.sheets.backup ? { type: "backup" } : null);
  render();
}
actions["end-ok"] = () => finish(nextMatch(), { rest: true });
actions["end-stop"] = () => finish(nextMatch(), { rest: false });
actions["end-match"] = () => { setSheet({ type: "end-confirm" }); render(); };

render();
