// Rowano Tactics — model: vaste wedstrijdmaten, systemen en datavormen.

/**
 * @typedef {{ id: string, name: string, keeper: 'wil'|'moet'|'nee', pref: 'achter'|'midden'|'voor'|null, active: boolean }} Player
 * @typedef {{ at: 1|2|3|4, out: string, in: string }} Change  // minuut binnen het stuk; `in` neemt rol/positie van `out` over
 * @typedef {{ keeper: string|null, pos: Record<string, string|null>, bench: string[], changes?: Change[] }} Seg
 * @typedef {{ seg: number, us: boolean, scorer: string|null }} Goal
 * @typedef {{ id: string, date: string, time: string, home: boolean, opponent: string, present: string[],
 *   system: string, blockSystems: (string|null)[], rhythm: 5|10|null, swaps: {seg:number,a:string,b:string}[],
 *   status: 'gepland'|'live'|'klaar', played: Seg[], plan: Seg[], goals: Goal[], history: object[] }} Match
 * @typedef {{ v: 2, seasonName: string, keeperDeadline: string, players: Player[], matches: Match[] }} State
 */

export const SEG_MIN = 5;
export const SEGS = 8;
export const BLOCKS = 4;
export const SEGS_PER_BLOCK = 2;

// Volgorde per systeem: achter → midden → voor (gebruikt bij omzetten tussen systemen).
export const SYSTEMS = {
  "2-1-2": ["LA", "RA", "M", "LV", "RV"],
  "2-2-1": ["LA", "RA", "LM", "RM", "S"],
  "3-1-1": ["LA", "CA", "RA", "M", "S"],
  "1-3-1": ["CA", "LM", "M", "RM", "S"],
};

/** Hoeveel spelers per linie elk systeem vraagt. */
export const SYSTEM_SHAPE = {
  "2-1-2": { achter: 2, midden: 1, voor: 2 },
  "2-2-1": { achter: 2, midden: 2, voor: 1 },
  "3-1-1": { achter: 3, midden: 1, voor: 1 },
  "1-3-1": { achter: 1, midden: 3, voor: 1 },
};

export const SYSTEM_HINT = {
  "2-1-2": "evenwichtig, twee spitsen",
  "2-2-1": "sterk middenveld",
  "3-1-1": "verdedigend, drie achter",
  "1-3-1": "veel middenveld, één laatste man",
};

export const POS_LABEL = {
  K: "keeper", LA: "linksachter", RA: "rechtsachter", CA: "centraal achter", M: "midden",
  LM: "linksmidden", RM: "rechtsmidden", LV: "linksvoor", RV: "rechtsvoor", S: "spits",
};

export const POS_GROUP = {
  K: "K", LA: "achter", RA: "achter", CA: "achter", M: "midden", LM: "midden", RM: "midden",
  LV: "voor", RV: "voor", S: "voor",
};

export const isSystem = (s) => Object.prototype.hasOwnProperty.call(SYSTEMS, s);

export function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

/** Ritme: vast gekozen, of automatisch (≤ 9 aanwezig → 10 min, ≥ 10 → 5 min). */
export function effectiveRhythm(match, presentCount) {
  if (match.rhythm === 5 || match.rhythm === 10) return match.rhythm;
  return presentCount >= 10 ? 5 : 10;
}

/** Stuk-indexen waarop een wisselmoment begint. */
export function momentSegs(rhythm) {
  const step = rhythm === 10 ? SEGS_PER_BLOCK : 1;
  const out = [];
  for (let s = 0; s < SEGS; s += step) out.push(s);
  return out;
}

export const blockOfSeg = (seg) => Math.floor(seg / SEGS_PER_BLOCK);
export const isBlockStart = (seg) => seg % SEGS_PER_BLOCK === 0;

/** Systeem van een blok: eigen keuze per blok, anders het wedstrijdsysteem. */
export function systemOfBlock(match, block) {
  const b = (match.blockSystems || [])[block];
  return isSystem(b) ? b : isSystem(match.system) ? match.system : "2-1-2";
}
export const systemAt = (match, seg) => systemOfBlock(match, blockOfSeg(seg));

/** Welk systeem hoort bij deze opstelling (op basis van de posities). */
export function systemOfSeg(seg, fallback = "2-1-2") {
  const keys = Object.keys(seg?.pos || {}).sort().join(",");
  for (const [k, list] of Object.entries(SYSTEMS)) if ([...list].sort().join(",") === keys) return k;
  return fallback;
}

/**
 * Zet een opstelling om naar een ander systeem: zelfde positie blijft, anders zelfde linie,
 * anders de dichtstbijzijnde linie (achter ↔ midden ↔ voor).
 */
export function remapPositions(pos, toSystem) {
  const order = { achter: 0, midden: 1, voor: 2 };
  const to = SYSTEMS[toSystem];
  const out = Object.fromEntries(to.map((p) => [p, null]));
  const left = Object.entries(pos).filter(([, id]) => id);
  for (const p of to) {
    const i = left.findIndex(([q]) => q === p);
    if (i >= 0) { out[p] = left[i][1]; left.splice(i, 1); }
  }
  for (const p of to) {
    if (out[p] || !left.length) continue;
    let best = 0;
    left.forEach(([q], i) => {
      const d = Math.abs(order[POS_GROUP[q]] - order[POS_GROUP[p]]);
      const bd = Math.abs(order[POS_GROUP[left[best][0]]] - order[POS_GROUP[p]]);
      if (d < bd) best = i;
    });
    out[p] = left[best][1];
    left.splice(best, 1);
  }
  return out;
}

/** Wastas: vanaf deze datum gaat de tas per wedstrijd rond, alfabetisch over de actieve spelers. */
export const WASTAS_START = "2026-10-31";

/** Wie neemt de wastas mee na welke wedstrijd: [{ match, player }] op datumvolgorde. */
export function wastasRota(state, start = WASTAS_START) {
  const players = state.players.filter((p) => p.active).sort((a, b) => a.name.localeCompare(b.name, "nl"));
  if (!players.length) return [];
  return state.matches
    .filter((m) => m.date >= start)
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
    .map((match, i) => ({ match, player: players[i % players.length].id }));
}

export function emptyState() {
  return { v: 2, seasonName: "", keeperDeadline: "", players: [], matches: [] };
}
