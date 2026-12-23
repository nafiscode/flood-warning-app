import { useLocale, useTranslations } from "next-intl";
import { publicGaugeReason } from "@/lib/automatic-gauge-evidence";
import type { PublicAlert } from "@/lib/public-status";

export function PublicGaugeReason({ alert }: { alert: PublicAlert }) {
  const t = useTranslations("autoGaugeEvidence");
  const locale = useLocale();
  return <>{publicGaugeReason(alert, locale, t)}</>;
}
