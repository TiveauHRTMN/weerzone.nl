// Rowano Tactics — opslag op het toestel, import en back-up.
import { emptyState, isSystem, BLOCKS } from "./model.js";

const KEY = "rowano-tactics-v2";

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return emptyState();
    const v = validateImport(JSON.parse(raw));
    return v.ok ? v.state : emptyState();
  } catch {
    return emptyState();
  }
}

export function save(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

const KEEPER = ["wil", "moet", "nee"];
const PREF = ["achter", "midden", "voor"];

/** Controleert een (geïmporteerd of opgeslagen) object en vult ontbrekende velden aan. */
export function validateImport(obj) {
  const fail = (error) => ({ ok: false, error });
  if (!obj || typeof obj !== "object") return fail("Dit is geen Rowano Tactics-bestand.");
  if (obj.v !== 2) return fail("Onbekende versie van het bestand.");
  if (!Array.isArray(obj.players) || !Array.isArray(obj.matches)) return fail("Spelers of wedstrijden ontbreken.");
  if (obj.players.some((p) => !p || typeof p.id !== "string" || typeof p.name !== "string")) {
    return fail("Een speler mist een naam.");
  }
  const players = obj.players.map((p) => ({
    id: p.id,
    name: p.name.trim(),
    keeper: KEEPER.includes(p.keeper) ? p.keeper : "nee",
    pref: PREF.includes(p.pref) ? p.pref : null,
    active: p.active !== false,
  }));
  const matches = obj.matches
    .filter((x) => x && typeof x.id === "string")
    .map((x) => ({
      id: x.id,
      date: String(x.date || ""),
      time: String(x.time || ""),
      home: x.home !== false,
      opponent: String(x.opponent || ""),
      present: Array.isArray(x.present) ? x.present : [],
      system: isSystem(x.system) ? x.system : "2-1-2",
      blockSystems: Array.from({ length: BLOCKS }, (_, i) => (Array.isArray(x.blockSystems) && isSystem(x.blockSystems[i]) ? x.blockSystems[i] : null)),
      rhythm: x.rhythm === 5 || x.rhythm === 10 ? x.rhythm : null,
      swaps: Array.isArray(x.swaps) ? x.swaps : [],
      status: ["gepland", "live", "klaar"].includes(x.status) ? x.status : "gepland",
      played: Array.isArray(x.played) ? x.played : [],
      plan: Array.isArray(x.plan) ? x.plan : [],
      goals: Array.isArray(x.goals) ? x.goals : [],
      history: Array.isArray(x.history) ? x.history : [],
      gone: Array.isArray(x.gone) ? x.gone : [],
    }));
  return {
    ok: true,
    state: {
      v: 2,
      seasonName: String(obj.seasonName || ""),
      keeperDeadline: String(obj.keeperDeadline || ""),
      players,
      matches,
    },
  };
}

export function exportJSON(state) {
  return JSON.stringify(state, null, 2);
}

/** Deelt de back-up via het deelmenu van de telefoon; anders downloaden. */
export async function shareBackup(state) {
  const name = `rowano-tactics-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const blob = new Blob([exportJSON(state)], { type: "application/json" });
  const file = new File([blob], name, { type: "application/json" });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: "Rowano Tactics back-up" });
      return "shared";
    } catch {
      /* geannuleerd of mislukt: val terug op downloaden */
    }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return "downloaded";
}
