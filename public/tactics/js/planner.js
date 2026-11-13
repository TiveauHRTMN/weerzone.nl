// Rowano Tactics — planner: verdeelt keeper, veld en bank eerlijk over de 8 stukken van 5 minuten.
import { SEGS, SEG_MIN, SYSTEMS, SYSTEM_SHAPE, SYSTEM_HINT, POS_GROUP, effectiveRhythm, isBlockStart, blockOfSeg, systemAt, systemOfSeg } from "./model.js";
import { seasonTotals, matchMinutes, teamRecord } from "./minutes.js";

const MAX_BENCH = 10; // nooit langer dan 10 minuten aaneen op de bank
const MAX_MID_SWAPS = 3;
// Voorkeurspositie: zo zwaar dat een kind ±10 min per wedstrijd op zijn favoriete linie staat,
// daarna wint het rouleren (5 min in een linie kost 15).
const PREF_BONUS = 20;
const SEASON_SPREAD = 15; // seizoensverdeling over linies (0..1) × dit gewicht

const clone = (x) => JSON.parse(JSON.stringify(x));

/** Opstelling aan het eind van een stuk (na eventuele wissels binnen het stuk), zonder changes. */
export function endLineup(seg) {
  const out = { keeper: seg.keeper, pos: { ...seg.pos }, bench: [...seg.bench] };
  for (const ch of [...(seg.changes || [])].sort((a, b) => a.at - b.at)) {
    const swapIn = (id, from, to) => {
      if (out.keeper === from) out.keeper = to;
      for (const k of Object.keys(out.pos)) if (out.pos[k] === from) out.pos[k] = to;
      out.bench = out.bench.map((b) => (b === from ? to : b));
    };
    if (ch.leave) {
      // speler stopt: invaller (of niemand) op zijn plek
      if (ch.in) out.bench = out.bench.filter((b) => b !== ch.in);
      if (out.keeper === ch.out) out.keeper = ch.in || null;
      for (const k of Object.keys(out.pos)) if (out.pos[k] === ch.out) out.pos[k] = ch.in || null;
      out.bench = out.bench.filter((b) => b !== ch.out);
      continue;
    }
    // ruil de rollen van out en in
    const tmp = "__tmp__";
    swapIn(null, ch.out, tmp);
    swapIn(null, ch.in, ch.out);
    swapIn(null, tmp, ch.in);
  }
  return out;
}

/** Twee spelers ruilen van rol/positie binnen één stuk. */
function swapInSeg(seg, a, b) {
  const sub = (id) => (id === a ? b : id === b ? a : id);
  seg.keeper = sub(seg.keeper);
  for (const k of Object.keys(seg.pos)) seg.pos[k] = sub(seg.pos[k]);
  seg.bench = seg.bench.map(sub);
}

/** Hoeveel "moet min. 1×"-spelers deze wedstrijd hun keepersbeurt moeten krijgen (max 2). */
export function mustKeepQuota(state, match) {
  const season = seasonTotals(state, { excludeMatchId: match.id });
  const moet = state.players.filter(
    (p) => p.keeper === "moet" && match.present.includes(p.id) && (season[p.id]?.keeper || 0) === 0,
  ).length;
  if (!moet) return 0;
  const remaining = state.matches.filter(
    (x) => x.status !== "klaar" && x.date >= match.date && (!state.keeperDeadline || x.date <= state.keeperDeadline),
  ).length;
  return Math.min(2, Math.ceil(moet / Math.max(1, remaining)));
}

export function planMatch(state, match, { fromSeg = 0, current = null } = {}) {
  const byId = Object.fromEntries(state.players.map((p) => [p.id, p]));
  const gone = match.gone || [];
  const present = match.present.filter((id) => byId[id] && !gone.includes(id));
  const rhythm = effectiveRhythm(match, present.length);
  const fieldsAt = (s) => SYSTEMS[systemAt(match, s)];
  const season = seasonTotals(state, { excludeMatchId: match.id });
  const quota = mustKeepQuota(state, match);

  // seizoensgemiddelde speeltijd per wedstrijd en banktijd: tiebreaks voor eerlijkheid over het seizoen
  const seasonPlay = (id) => {
    const t = season[id];
    return t && t.matches ? (t.field + t.keeper) / t.matches : 0;
  };
  const seasonBench = (id) => {
    const t = season[id];
    return t && t.matches ? t.bench / t.matches : 0;
  };
  const seasonShare = (id, g) => {
    const pg = season[id]?.posGroup;
    const tot = pg ? pg.achter + pg.midden + pg.voor : 0;
    return tot ? pg[g] / tot : 1 / 3;
  };

  const segs = [];
  for (let s = 0; s < fromSeg; s++) {
    const src = s === fromSeg - 1 && current ? current : match.played[s] || match.plan[s];
    segs.push(clone(src));
  }

  // lopende tellingen deze wedstrijd
  const tally = Object.fromEntries(present.map((id) => [id, { play: 0, keeper: 0, streak: 0, group: { K: 0, achter: 0, midden: 0, voor: 0 }, lastPos: null }]));
  const account = (seg) => {
    const mins = matchMinutes({ present, played: [seg], goals: [] });
    for (const id of present) {
      const r = mins[id];
      const t = tally[id];
      t.play += r.field + r.keeper;
      t.keeper += r.keeper;
      for (const [pos, min] of Object.entries(r.pos)) t.group[POS_GROUP[pos]] += min;
      const end = endLineup(seg);
      t.streak = end.bench.includes(id) ? t.streak + (r.bench || SEG_MIN) : 0;
      if (!end.bench.includes(id)) t.lastPos = end.keeper === id ? "K" : Object.keys(end.pos).find((k) => end.pos[k] === id);
    }
  };
  segs.forEach(account);

  const keptThisMatch = () => new Set(segs.map((s) => s.keeper).filter(Boolean));
  const moetKeptThisMatch = () =>
    [...keptThisMatch()].filter((id) => byId[id]?.keeper === "moet" && (season[id]?.keeper || 0) === 0).length;

  const pickKeeper = (onField = []) => {
    const kept = keptThisMatch();
    const free = present.filter((id) => !kept.has(id));
    const keeperMin = (id) => (season[id]?.keeper || 0) + tally[id].keeper;
    // bij gelijke keepertijd: wie deze wedstrijd het minst speelde, dan liever iemand die al in het veld staat
    const order = (ids) => ids.sort((a, b) => keeperMin(a) - keeperMin(b) || tally[a].play - tally[b].play || Number(onField.includes(b)) - Number(onField.includes(a)) || seasonPlay(b) - seasonPlay(a) || a.localeCompare(b));
    if (moetKeptThisMatch() < quota) {
      const must = order(free.filter((id) => byId[id].keeper === "moet" && (season[id]?.keeper || 0) === 0));
      if (must.length) return must[0];
    }
    for (const tier of ["wil", "moet", "nee"]) {
      const c = order(free.filter((id) => byId[id].keeper === tier));
      if (c.length) return c[0];
    }
    return order([...present])[0] || null;
  };

  // lager = eerder aan de beurt om te spelen
  const priority = (id) => tally[id].play + 0.25 * seasonPlay(id) - 0.01 * seasonBench(id);
  const forced = (id, step) => tally[id].streak + step > MAX_BENCH;

  const assignPositions = (players, fields) => {
    const pos = Object.fromEntries(fields.map((f) => [f, null]));
    const left = [...players];
    const open = [...fields];
    while (left.length && open.length) {
      let best = null;
      for (const id of left) {
        for (const f of open) {
          const g = POS_GROUP[f];
          let cost = tally[id].group[g] * 3 + seasonShare(id, g) * SEASON_SPREAD;
          if (tally[id].lastPos === f) cost += 4;
          if (byId[id].pref === g) cost -= PREF_BONUS;
          if (!best || cost < best.cost || (cost === best.cost && id < best.id)) best = { id, f, cost };
        }
      }
      pos[best.f] = best.id;
      left.splice(left.indexOf(best.id), 1);
      open.splice(open.indexOf(best.f), 1);
    }
    return pos;
  };

  /** Wissels met behoud van positie: verplichte invallers eerst, daarna max `limit` als het eerlijker wordt. */
  const midSwaps = (seg, limit) => {
    const bench = [...seg.bench].sort((a, b) => Number(forced(b, SEG_MIN)) - Number(forced(a, SEG_MIN)) || priority(a) - priority(b) || a.localeCompare(b));
    const outs = Object.keys(seg.pos).filter((k) => seg.pos[k]).sort((a, b) => priority(seg.pos[b]) - priority(seg.pos[a]) || seg.pos[a].localeCompare(seg.pos[b]));
    let swaps = 0;
    for (const inId of bench) {
      const f = outs[0];
      if (!f) break;
      const outId = seg.pos[f];
      const must = forced(inId, SEG_MIN);
      if (!must && (swaps >= limit || priority(outId) - priority(inId) < SEG_MIN)) continue;
      if (!must && forced(outId, SEG_MIN)) continue;
      seg.pos[f] = inId;
      seg.bench = seg.bench.filter((b) => b !== inId).concat(outId);
      outs.shift();
      swaps++;
    }
  };

  for (let s = fromSeg; s < SEGS; s++) {
    const prev = s > 0 ? endLineup(segs[s - 1]) : null;
    const fields = fieldsAt(s);
    let seg;
    if (!isBlockStart(s) && prev && rhythm === 10) {
      seg = clone(prev);
    } else if (!isBlockStart(s) && prev) {
      // halverwege het blok: keeper blijft, invaller neemt positie over
      seg = clone(prev);
      midSwaps(seg, MAX_MID_SWAPS);
    } else if (prev && rhythm === 5) {
      // pauze bij ritme 5: keeperwissel + een paar wissels, daarna posities rouleren (geen hele nieuwe ploeg)
      seg = clone(prev);
      const keeper = pickKeeper(Object.values(seg.pos).filter(Boolean));
      let entering = 0;
      if (keeper && keeper !== seg.keeper) {
        const kPos = Object.keys(seg.pos).find((k) => seg.pos[k] === keeper);
        if (kPos) seg.pos[kPos] = seg.keeper;
        else {
          seg.bench = seg.bench.filter((b) => b !== keeper).concat(seg.keeper ? [seg.keeper] : []);
          entering = 1;
        }
        seg.keeper = keeper;
      }
      midSwaps(seg, MAX_MID_SWAPS - entering);
      seg.pos = assignPositions(Object.values(seg.pos).filter(Boolean), fields);
    } else {
      // blokstart (of eerste stuk): nieuwe keeper, veld op prioriteit, posities rouleren
      const keeper = pickKeeper();
      const step = rhythm === 10 ? 2 * SEG_MIN : SEG_MIN;
      const pool = present.filter((id) => id !== keeper);
      pool.sort((a, b) => Number(forced(b, step)) - Number(forced(a, step)) || priority(a) - priority(b) || a.localeCompare(b));
      const field = pool.slice(0, Math.min(fields.length, pool.length));
      seg = { keeper, pos: assignPositions(field, fields), bench: pool.slice(field.length) };
    }
    for (const sw of match.swaps || []) {
      if (sw.seg === s && present.includes(sw.a) && present.includes(sw.b)) swapInSeg(seg, sw.a, sw.b);
    }
    segs.push(seg);
    account(seg);
  }
  return segs;
}

/** Samenvatting van een plan: speeltijd-range, langste bankreeks, keepers en voorkeursplekken. */
export function planSummary(plan, match, state = null) {
  const mins = matchMinutes({ ...match, played: plan, goals: [] });
  const play = match.present.map((id) => mins[id].field + mins[id].keeper);
  let maxBenchStreak = 0;
  for (const id of match.present) {
    let run = 0;
    for (const seg of plan) {
      run = seg.bench.includes(id) ? run + SEG_MIN : 0;
      maxBenchStreak = Math.max(maxBenchStreak, run);
    }
  }
  // hoeveel kinderen met een voorkeur staan minstens één keer op hun favoriete linie
  let prefHit = 0;
  let prefTotal = 0;
  if (state) {
    for (const p of state.players) {
      if (!p.pref || !match.present.includes(p.id)) continue;
      prefTotal++;
      if (Object.entries(mins[p.id].pos).some(([pos, min]) => min > 0 && POS_GROUP[pos] === p.pref)) prefHit++;
    }
  }
  return {
    minPlay: Math.min(...play),
    maxPlay: Math.max(...play),
    maxBenchStreak,
    keepers: [...new Set(plan.filter((_, s) => isBlockStart(s)).map((s) => s.keeper))],
    prefHit,
    prefTotal,
  };
}

/**
 * Formatie-advies voor een wedstrijd: past de vorm van het systeem bij de voorkeuren van wie er is,
 * en schuift iets op naar verdedigend als we dit seizoen veel tegendoelpunten krijgen (en andersom).
 */
export function adviseSystem(state, match) {
  const present = new Set(match.present);
  const counts = { achter: 0, midden: 0, voor: 0 };
  for (const p of state.players) if (present.has(p.id) && p.pref) counts[p.pref]++;
  const withPref = counts.achter + counts.midden + counts.voor;
  const rec = teamRecord(state);
  const perMatch = (n) => (rec.played ? n / rec.played : 0);
  const leaky = rec.played >= 2 && perMatch(rec.goalsAgainst) - perMatch(rec.goalsFor) >= 1.5;
  const sharp = rec.played >= 2 && perMatch(rec.goalsFor) - perMatch(rec.goalsAgainst) >= 1.5;

  const scored = Object.keys(SYSTEMS).map((sys) => {
    const shape = SYSTEM_SHAPE[sys];
    let cost = 0;
    if (withPref >= 3) {
      for (const g of ["achter", "midden", "voor"]) cost += Math.abs(shape[g] / 5 - counts[g] / withPref);
    } else {
      cost += sys === "2-1-2" ? 0 : 0.2; // weinig voorkeuren bekend: evenwichtig is veilig
    }
    if (leaky) cost -= (shape.achter - 2) * 0.15;
    if (sharp) cost += (shape.achter - 2) * 0.1;
    return { sys, cost };
  }).sort((a, b) => a.cost - b.cost);

  const best = scored[0].sys;
  const why = [];
  if (withPref >= 3) {
    const parts = ["achter", "midden", "voor"].filter((g) => counts[g]).map((g) => `${counts[g]}× ${g}`);
    why.push(`voorkeuren: ${parts.join(", ")}`);
  } else why.push("nog weinig voorkeuren ingesteld");
  if (leaky) why.push("we krijgen veel tegengoals");
  if (sharp) why.push("we scoren lekker");
  return { system: best, reason: `${SYSTEM_HINT[best]} — ${why.join(" · ")}` };
}

/**
 * Slimme tips tijdens de wedstrijd. Kijkt naar wat al gespeeld is plus het plan voor de rest.
 * Elke tip: { text, kind: 'warn'|'info'|'good', action?, data? }.
 */
export function liveTips(state, match, { cur, now, next }) {
  const tips = [];
  const byId = Object.fromEntries(state.players.map((p) => [p.id, p]));
  const name = (id) => byId[id]?.name ?? "Oud-speler";
  const gone = match.gone || [];
  const present = match.present.filter((id) => !gone.includes(id));
  const playing = (seg) => (seg ? [seg.keeper, ...Object.values(seg.pos)].filter(Boolean) : []);
  if (cur >= SEGS) return tips;

  // 1. lang op de bank en komt er bij de volgende wissel niet in
  for (const id of now.bench) {
    if (gone.includes(id)) continue;
    let run = 0;
    for (let s = match.played.length - 1; s >= 0 && match.played[s].bench.includes(id); s--) run += SEG_MIN;
    if (run >= 10 && next && !playing(next).includes(id)) {
      tips.push({ kind: "warn", text: `${name(id)} zit al ${run} min op de bank en komt er bij de volgende wissel niet in.` });
    }
  }

  // 2. verwachte speeltijd loopt uit elkaar (na handmatige wissels of een blessure)
  const full = [...match.played, ...match.plan.slice(match.played.length)];
  const mins = matchMinutes({ ...match, present, played: full, goals: [] });
  const play = present.map((id) => ({ id, m: mins[id].field + mins[id].keeper }));
  if (play.length > 1) {
    play.sort((a, b) => a.m - b.m);
    const lo = play[0];
    const hi = play[play.length - 1];
    if (hi.m - lo.m > 15) tips.push({ kind: "warn", text: `Speeltijd loopt uit elkaar: ${name(lo.id)} ${lo.m} min, ${name(hi.id)} ${hi.m} min.` });
  }

  // 3. "moet min. 1×" keepen maar staat niet meer op doel in het plan
  const season = seasonTotals(state, { excludeMatchId: match.id });
  const keepersLeft = new Set(full.map((s) => s.keeper));
  for (const id of present) {
    if (byId[id]?.keeper === "moet" && !(season[id]?.keeper > 0) && !keepersLeft.has(id) && mustKeepQuota(state, match) > 0) {
      tips.push({ kind: "info", text: `${name(id)} moet nog keepen, maar staat deze wedstrijd niet meer op doel.` });
    }
  }

  // 4. stand: formatie-advies voor de rest van de wedstrijd
  const adv = scoreAdvice(match, cur, systemOfSeg(now, match.system));
  if (adv) tips.push(adv);
  return tips;
}

/**
 * Formatie-advies op basis van de stand en het verloop: gelijk, achter, voor, en tegengoals kort na elkaar.
 * Geeft alleen een tip als het advies afwijkt van de huidige formatie (of een algemene tip bij ruime voorsprong).
 */
export function scoreAdvice(match, cur, sysNow) {
  const goals = match.goals || [];
  let us = 0;
  let them = 0;
  for (const g of goals) g.us ? us++ : them++;
  const diff = us - them;
  const st = `${us}–${them}`;
  // tegengoals in ongeveer de laatste 10 minuten: "het lekt nu"
  const recentAgainst = goals.filter((g) => !g.us && g.seg >= cur - 2).length;
  const recentFor = goals.filter((g) => g.us && g.seg >= cur - 2).length;
  const late = cur >= 6; // laatste blok
  const shape = SYSTEM_SHAPE[sysNow];

  let sys = null;
  let text = "";
  let kind = "info";
  if (recentAgainst >= 2 && shape.achter < 3) {
    sys = "3-1-1";
    text = `${recentAgainst} tegengoals kort na elkaar: eerst achterin dicht met 3-1-1.`;
    kind = "warn";
  } else if (diff <= -2) {
    if (shape.voor < 2) { sys = "2-1-2"; text = `${st} achter: 2-1-2 zet twee spitsen voorin, meer kans op een goal.`; }
    else if (recentAgainst >= 1) { sys = "2-2-1"; text = `${st} achter en het blijft lekken: 2-2-1 geeft meer grip op het middenveld.`; }
  } else if (diff === -1) {
    if (late && shape.voor < 2) { sys = "2-1-2"; text = `${st} en het laatste blok: alles naar voren met 2-1-2.`; }
    else if (shape.achter >= 3 || (sysNow === "1-3-1" && recentAgainst)) { sys = "2-2-1"; text = `${st} achter: 2-2-1 is aanvallender dan nu, zonder de achterkant open te zetten.`; }
    else if (sysNow === "2-2-1" && recentFor === 0 && cur >= 2) { sys = "2-1-2"; text = `${st} achter en voorin komt weinig: probeer 2-1-2 met een extra spits.`; }
  } else if (diff === 0) {
    if (them >= 2 && shape.achter < 2) { sys = "2-2-1"; text = `Gelijk (${st}) maar we krijgen er veel tegen: 2-2-1 is steviger.`; }
    else if (shape.achter >= 3) { sys = "2-2-1"; text = `Gelijk (${st}): 3-1-1 is erg verdedigend, met 2-2-1 kun je winnen zonder open te staan.`; }
    else if (late && shape.voor < 2 && recentAgainst === 0) { sys = "2-1-2"; text = `Gelijk in het laatste blok: met 2-1-2 ga je voor de winst.`; }
    else if (us === 0 && cur >= 4 && shape.voor < 2) { sys = "2-1-2"; text = `Nog 0–0 na de rust: 2-1-2 brengt meer aanvallers.`; }
  } else if (diff === 1) {
    if (late && shape.achter < 3) { sys = "3-1-1"; text = `Nipt voor (${st}) in het laatste blok: 3-1-1 houdt het dicht.`; kind = "good"; }
    else if (recentAgainst >= 1 && shape.achter < 2) { sys = "2-2-1"; text = `Nipt voor (${st}) en de tegenstander komt terug: 2-2-1 geeft meer rust.`; }
  } else if (diff >= 3) {
    return { kind: "good", text: `Ruim voor (${st}): mooi moment om kinderen eens op een andere plek te laten spelen.` };
  }
  if (!sys || sys === sysNow) return null;
  return { kind, text, action: "set-system", data: sys };
}

export { blockOfSeg, swapInSeg };
