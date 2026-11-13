// Rowano Tactics — minuten: veld, keeper en bank per wedstrijd en per seizoen.
import { SEG_MIN, POS_GROUP } from "./model.js";

const blank = () => ({ field: 0, keeper: 0, bench: 0, pos: {}, goals: 0 });

/** Rol per speler in één stuk: 'K', een positie (LA…), of 'B' (bank). */
function rolesOf(seg) {
  const roles = {};
  if (seg.keeper) roles[seg.keeper] = "K";
  for (const [pos, id] of Object.entries(seg.pos || {})) if (id) roles[id] = pos;
  for (const id of seg.bench || []) roles[id] = "B";
  return roles;
}

function addRole(rec, role, minutes) {
  if (role === "B") rec.bench += minutes;
  else if (role === "K") {
    rec.keeper += minutes;
    rec.pos.K = (rec.pos.K || 0) + minutes;
  } else {
    rec.field += minutes;
    rec.pos[role] = (rec.pos[role] || 0) + minutes;
  }
}

/** Minuten van één wedstrijd, alleen over bevestigde stukken (match.played). */
export function matchMinutes(match) {
  const out = {};
  for (const id of match.present) out[id] = blank();
  for (const seg of match.played) {
    const roles = rolesOf(seg);
    const changes = [...(seg.changes || [])].sort((a, b) => a.at - b.at);
    let from = 0;
    for (const ch of [...changes, { at: SEG_MIN }]) {
      const len = ch.at - from;
      if (len > 0) for (const [id, role] of Object.entries(roles)) if (out[id]) addRole(out[id], role, len);
      if (ch.out && ch.leave) {
        // speler stopt: een eventuele invaller neemt zijn rol over, hij telt daarna nergens meer mee
        if (ch.in) roles[ch.in] = roles[ch.out];
        delete roles[ch.out];
      } else if (ch.out) {
        // wissel: wie erin komt neemt de rol van wie eruit gaat over, en omgekeerd
        const r = roles[ch.out];
        roles[ch.out] = roles[ch.in] || "B";
        roles[ch.in] = r;
      }
      from = ch.at;
    }
  }
  for (const g of match.goals || []) if (g.us && g.scorer && out[g.scorer]) out[g.scorer].goals++;
  return out;
}

/** Seizoenstotaal per speler over alle niet-geplande wedstrijden. */
export function seasonTotals(state, { excludeMatchId } = {}) {
  const tot = {};
  for (const p of state.players) {
    tot[p.id] = { ...blank(), posGroup: { achter: 0, midden: 0, voor: 0, K: 0 }, matches: 0 };
  }
  for (const match of state.matches) {
    if (match.status === "gepland" || match.id === excludeMatchId) continue;
    for (const [id, r] of Object.entries(matchMinutes(match))) {
      const t = tot[id];
      if (!t) continue;
      t.field += r.field;
      t.keeper += r.keeper;
      t.bench += r.bench;
      t.goals += r.goals;
      t.matches++;
      for (const [pos, min] of Object.entries(r.pos)) {
        t.pos[pos] = (t.pos[pos] || 0) + min;
        t.posGroup[POS_GROUP[pos]] += min;
      }
    }
  }
  return tot;
}

export function score(match) {
  let us = 0;
  let them = 0;
  for (const g of match.goals || []) g.us ? us++ : them++;
  return { us, them };
}

/** Eigen stand: 3 punten winst, 1 gelijk, alleen afgeronde wedstrijden. */
export function teamRecord(state) {
  const r = { played: 0, won: 0, drawn: 0, lost: 0, points: 0, goalsFor: 0, goalsAgainst: 0 };
  for (const match of state.matches) {
    if (match.status !== "klaar") continue;
    const { us, them } = score(match);
    r.played++;
    r.goalsFor += us;
    r.goalsAgainst += them;
    if (us > them) { r.won++; r.points += 3; }
    else if (us === them) { r.drawn++; r.points += 1; }
    else r.lost++;
  }
  return r;
}
