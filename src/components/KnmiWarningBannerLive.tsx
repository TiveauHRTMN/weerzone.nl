"use client";

import { useEffect, useState } from "react";

import KnmiWarningBanner from "@/components/KnmiWarningBanner";
import { warningsForProvince, type KNMIWarning } from "@/lib/knmi-warnings";

/**
 * De KNMI-waarschuwing op een ISR-pagina, live in de browser opgehaald.
 *
 * De plaatspagina's worden 12 uur bewaard. Een waarschuwing in de HTML zou dan
 * tot 12 uur oud kunnen zijn, en de KNMI-fetch van 5 minuten maakte juist dat
 * alle ~13.000 pagina's elke 5 minuten opnieuw gemaakt werden. Daarom komt de
 * waarschuwing hier uit `/api/knmi-warnings`, dat zelf 5 minuten op de CDN staat.
 */
export default function KnmiWarningBannerLive({ province }: { province: string }) {
  const [warnings, setWarnings] = useState<KNMIWarning[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/knmi-warnings", { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : { warnings: [] }))
      .then((data: { warnings?: KNMIWarning[] }) => setWarnings(warningsForProvince(data.warnings ?? [], province)))
      .catch(() => {});
    return () => controller.abort();
  }, [province]);

  return <KnmiWarningBanner warnings={warnings} />;
}
