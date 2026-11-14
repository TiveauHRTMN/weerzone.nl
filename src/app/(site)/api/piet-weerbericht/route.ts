import { NextRequest, NextResponse } from "next/server";
import { fetchWeatherData, snapToGrid, PROGRAMMATIC_GRID_STEP } from "@/lib/weather";
import { fetchPietDayStory } from "@/lib/piet-forecast";

export const runtime = "nodejs";

// CDN-cache (gratis) i.p.v. elke keer de functie + Data Cache in. Het verhaal
// zelf staat al 30 min in unstable_cache; de CDN mag het net zo lang serveren.
const CDN_CACHE = "public, s-maxage=1800, stale-while-revalidate=3600";

export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const lat = parseFloat(searchParams.get("lat") ?? "");
  const lon = parseFloat(searchParams.get("lon") ?? "");
  const city = searchParams.get("city") ?? "Nederland";
  const dayOffset = searchParams.get("dayOffset") === "1" ? 1 : 0;

  if (isNaN(lat) || isNaN(lon)) {
    return NextResponse.json({ error: "lat/lon required" }, { status: 400 });
  }

  // Zelfde raster als de plaatspagina's (buildAgentContext met
  // PROGRAMMATIC_GRID_STEP): dan hergebruiken we de Open-Meteo-entries die de
  // pagina al in de Data Cache zette, i.p.v. per exacte coördinaat nieuwe
  // writes te doen (main + convective + UV per plaats).
  const grid = snapToGrid(lat, lon, PROGRAMMATIC_GRID_STEP);

  const weather = await fetchWeatherData(grid.lat, grid.lon).catch(() => null);
  if (!weather) return NextResponse.json(null, { headers: { "Cache-Control": "no-store" } });

  const forecast = await fetchPietDayStory(grid.lat, grid.lon, city, weather, dayOffset).catch(() => null);
  return NextResponse.json(forecast, {
    headers: { "Cache-Control": forecast ? CDN_CACHE : "no-store" },
  });
}
