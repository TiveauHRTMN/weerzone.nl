import { notFound, permanentRedirect } from "next/navigation";
import type { Metadata } from "next";
import { Manrope } from "next/font/google";
import { findPlace, isNLProvince, nearbyPlaces, NL_PLACES, placeRouteSlug, PROVINCE_LABELS, type Province } from "@/lib/places-data";
import { schemaCityWeatherPage, schemaBreadcrumb, schemaLd, schemaCityDataset } from "@/lib/schema";
import DayBriefing from "@/components/DayBriefing";
import NearbyLinks from "@/components/NearbyLinks";
import ProvinceTopCities from "@/components/ProvinceTopCities";
import LocalComparison from "@/components/LocalComparison";
import { getLocationSEOContent } from "@/app/actions";
import { buildAgentContext } from "@/lib/agents/context";
import { ALL_AGENT_PREFERENCES } from "@/lib/agents/preferences";
import { fetchAirQuality, snapToGrid, PROGRAMMATIC_GRID_STEP } from "@/lib/weather";
import { fetchKNMIWarnings, warningsForProvince } from "@/lib/knmi-warnings";
import KnmiWarningBanner from "@/components/KnmiWarningBanner";
import AgentsHubCard from "@/components/AgentsHubCard";
import { getLocationWeatherProfile } from "@/lib/location-profile";
import { venueMetaTitle } from "@/lib/venue-content";
import "../../../vandaag/vandaag-skin.css";

const manrope = Manrope({ subsets: ["latin"], weight: ["400", "500", "600", "700", "800"], display: "swap" });

interface PageProps {
  params: Promise<{ province: string; place: string }>;
}

// Leeg [] i.p.v. de grote steden (2026-07-04): de weer-fetch is tijdens
// `next build` uitgeschakeld (weather.ts, NEXT_PHASE-check), dus de prerender
// bakte bij elke deploy juist op de belangrijkste pagina's de lege "even niet
// beschikbaar"-kaart in de ISR-cache (SEO-audit 2026-07-03: Venlo, Camping De
// Lakens). Leeg = niets prerenderen; alle ~10K pagina's genereren on-demand
// mét echte data en blijven ISR-gecachet (generateStaticParams helemaal
// weglaten maakt de route volledig dynamisch — live geverifieerd). Onbekende
// plaatsen vangt findPlace() + notFound() af.
export function generateStaticParams() {
  return [];
}

import { getHermesSEO } from "@/lib/seo";
import { hreflangSelf } from "@/lib/hreflang";
import { buildCityGeoBlock } from "@/lib/geo-blocks";
import CityGeoBlock from "@/components/CityGeoBlock";

// TIJDELIJK 24u i.p.v. 12u om ISR-writes te drukken (2026-11-14). Terug naar
// 43200 of pagina/weerblok splitsen zodra de kosten onder controle zijn.
export const revalidate = 86400;
export const dynamicParams = true;

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { province, place: slug } = await params;
  if (!isNLProvince(province)) return {};
  const place = findPlace(province, slug);
  if (!place) return {};

  const provLabel = PROVINCE_LABELS[province as Province] || province;
  const hermesSEO = await getHermesSEO(place.name, province);
  const locationProfile = getLocationWeatherProfile(place);

  const title = place.venueType
    ? venueMetaTitle(place.name, place.venueType)
    : `Weer ${place.name} | 10x nauwkeuriger op straatniveau`;
  const description = hermesSEO?.meta_description || `${locationProfile.summary} Bekijk het weer in ${place.name} (${provLabel}) per uur: temperatuur, regen, wind en lokale context.`;

  const nlPath = `/weer/${province}/${slug}`;
  const languages: Record<string, string> = { ...hreflangSelf("nl", nlPath) };

  // Cross-locale equivalenten: plaatsen die ook in een andere taal-host bestaan
  // (Duitse/Franse/Spaanse/Luxemburgse plaatsen leven onder hun eigen provincie
  // in NL én onder hun locale-route). Voeg hreflang toe zodat Google ze koppelt.
  return {
    title,
    description,
    robots: { index: true, follow: true },
    openGraph: {
      title: `Weer ${place.name} — WEERZONE`,
      description,
      type: "website",
      locale: "nl_NL",
      url: `https://weerzone.nl/weer/${province}/${slug}`,
      siteName: "WEERZONE",
    },
    twitter: {
      card: "summary_large_image",
      title: `Weer ${place.name} — 48 uur | WEERZONE`,
      description: `Het weer in ${place.name}. Per uur bijgewerkt.`,
    },
    alternates: {
      canonical: `https://weerzone.nl/weer/${province}/${slug}`,
      languages,
    },
  };
}

export default async function PlaceWeatherPage({ params }: PageProps) {
  const { province, place: slug } = await params;
  if (!isNLProvince(province)) notFound();
  let place = findPlace(province, slug);

  // Provincie-opschoning 2026-07-09: 1.666 plaatsen zijn naar hun echte
  // provincie verhuisd. Oude URL's (en externe links/Google-index) komen hier
  // binnen onder de foute provincie — stuur ze met een 308 naar de canonical
  // zolang de slug maar in precies één andere provincie bestaat.
  if (!place) {
    const elsewhere = new Set(
      NL_PLACES.filter((p) => placeRouteSlug(p) === slug).map((p) => p.province),
    );
    if (elsewhere.size === 1) {
      permanentRedirect(`/weer/${[...elsewhere][0]}/${slug}`);
    }
  }

  // Bot-detectie via headers() is weggehaald — was dynamisch-renderen forceren
  // zonder echt effect. fetchWeatherData hieronder geeft forceHighRes=false,
  // waardoor de isBot-vlag intern alsnog nergens gelezen werd. Nu kan deze
  // pagina via revalidate=300 cachebaar zijn.

  // Als niet in statische lijst, check DB (OpenClaw's vondsten)
  if (!place) {
    const { getSupabase } = await import("@/lib/supabase");
    const supabase = getSupabase();
    if (supabase) {
      const { data } = await supabase
        .from("discovered_places")
        .select("*")
        .eq("province", province)
        .ilike("name", slug.replace(/-/g, " ")) // Simpele fallback match
        .maybeSingle();
      
      if (data) {
        place = {
          name: data.name,
          province: data.province,
          lat: data.lat,
          lon: data.lon,
          character: "inland"
        };
      }
    }
  }

  if (!place) notFound();

  const provLabel = PROVINCE_LABELS[province as Province] || province;
  const nearby = nearbyPlaces(place, 24).filter((nearbyPlace) => isNLProvince(nearbyPlace.province)).slice(0, 12);
  const locationProfile = getLocationWeatherProfile(place);

  // Bouw dezelfde premium agent-context als /vandaag, maar voor déze plaats.
  // buildAgentContext doet alleen cache/storage-reads met deadlines (geen LLM),
  // dus het is veilig voor de ~10k programmatische ISR-pagina's.
  // Programmatisch profiel: basismodel op een ~5 km raster i.p.v. de zes-modellen-
  // pluim op het exacte punt. De pluim kostte ~9 Open-Meteo-calls per render; over
  // 13.775 pagina's ging dat 25x over het gratis dagquotum heen. Gevolg: 429's, een
  // falende ISR-revalidatie en pagina's die dagenlang een oude verwachting bleven
  // tonen (audit 2026-09-10). De deadline mag ruim: dit draait in de achtergrond-
  // regeneratie, en een gemiste deadline betekent hier een throw + nóg een dag oud.
  const grid = snapToGrid(place.lat, place.lon, PROGRAMMATIC_GRID_STEP);
  const [ctx, airQuality, allWarnings, hermesSEO, seoContent] = await Promise.all([
    buildAgentContext(
      { name: place.name, lat: place.lat, lon: place.lon },
      new Date(),
      { highRes: false, gridStep: PROGRAMMATIC_GRID_STEP, weatherDeadlineMs: 8000 },
    ).catch(() => null),
    fetchAirQuality(grid.lat, grid.lon).catch(() => null),
    fetchKNMIWarnings().catch(() => []),
    getHermesSEO(place.name, province).catch(() => null),
    getLocationSEOContent(place.name, provLabel, place.character, place.venueType).catch(() => ""),
  ]);
  if (!ctx) {
    // Throw i.p.v. de "even niet beschikbaar"-kaart renderen: bij ISR-
    // revalidatie blijft de laatste goede versie staan (Next retry't daarna);
    // de oude kaart werd als HTTP 200 tot 12 uur gecachet en geïndexeerd
    // (SEO-audit 2026-07-03, die dag echt op Venlo gebeurd). Zonder eerdere
    // goede versie vangt weer/error.tsx dit op met een 5xx.
    throw new Error(`Weerdata voor ${place.name} tijdelijk niet beschikbaar`);
  }
  const initialWeather = ctx.weather;
  const provinceWarnings = warningsForProvince(allWarnings, province);

  // Freshness signal for Google: rounded to the current hour
  const now = new Date();
  now.setMinutes(0, 0, 0);
  const dateModified = now.toISOString();

  const weatherPageLd = schemaCityWeatherPage({
    placeName: place.name,
    lat: place.lat,
    lon: place.lon,
    province,
    slug,
    venueType: place.venueType,
  });
  
  // Override the default dateModified from schema helper with our stable hourly one
  weatherPageLd.dateModified = dateModified;

  const datasetLd = schemaCityDataset({ placeName: place.name, url: `https://weerzone.nl/weer/${province}/${slug}` });
  datasetLd.temporalCoverage = `${dateModified.split('T')[0]}/${new Date(now.getTime() + 48 * 3600 * 1000).toISOString().split('T')[0]}`;

  const breadcrumbLd = schemaBreadcrumb([
    { name: "WEERZONE", item: "https://weerzone.nl" },
    { name: "Weer", item: "https://weerzone.nl/weer" },
    { name: provLabel, item: `https://weerzone.nl/weer/${province}` },
    { name: place.name, item: `https://weerzone.nl/weer/${province}/${slug}` },
  ]);

  const geoBlock = buildCityGeoBlock({
    place,
    regionLabel: provLabel,
    profile: locationProfile,
    weather: initialWeather,
    locale: "nl",
    dateModified: now,
  });

  return (
    <>
      <script {...schemaLd([
            weatherPageLd,
            breadcrumbLd,
            datasetLd,
            ...(hermesSEO?.json_ld ? [hermesSEO.json_ld] : []),
          ])}
      />
      <main className={`va-skin ${manrope.className}`}>
        <KnmiWarningBanner warnings={provinceWarnings} />

        <DayBriefing
            ctx={ctx}
            preferences={ALL_AGENT_PREFERENCES}
            dayOffset={0}
            airQuality={airQuality}
            hideDayToggle
            appendedContent={
              <>
                {/* Lokaal karakter — premium kaart, cohesief met de briefing */}
                <section className="space-y-3">
                  <div className="va-section-head px-1">
                    <div>
                      <span className="va-onsky va-micro">In het kort</span>
                      <h2>Wat maakt het weer in {place.name} anders?</h2>
                    </div>
                  </div>
                  <article className="va-card p-5 sm:p-6">
                    <p className="text-[15px] leading-relaxed text-slate-700" data-speakable>
                      {hermesSEO?.geo_optimized_summary || locationProfile.summary || seoContent}
                    </p>
                    {locationProfile.factors.length > 0 && (
                      <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        {locationProfile.factors.map((factor) => (
                          <div key={factor} className="rounded-2xl border border-slate-100 bg-slate-50/70 p-3.5">
                            <p className="va-micro mb-1 text-slate-400">Lokale factor</p>
                            <p className="text-[13px] font-semibold leading-snug text-slate-700">{factor}</p>
                          </div>
                        ))}
                      </div>
                    )}
                    {initialWeather && (
                      <div className="mt-5">
                        <LocalComparison cityName={place.name} province={province} localTemp={initialWeather.current.temperature} />
                      </div>
                    )}
                  </article>
                </section>

                <CityGeoBlock block={geoBlock} inLanguage="nl-NL" />

                {/* Jouw agents: Piet, Reed en Koos voor déze plaats */}
                <AgentsHubCard placeName={place.name} province={province} placeSlug={slug} />

                <ProvinceTopCities province={province} currentCity={place.name} />
                <NearbyLinks currentCity={place.name} places={nearby} />
              </>
            }
          />
      </main>
    </>
  );
}
