"use client";

import { MapIcon } from "@/components/icons";
import { CallNow } from "@/components/CallNow";
import { useTranslations } from "next-intl";
import { buttonSecondary, notice } from "@/lib/ui";

/**
 * What the SOS, food-and-water and flood-report screens show instead of their send button when the
 * place is clearly outside the four provinces (owner, 29 Nov 2026; lib/service-area.ts). It says
 * that Jaga does not cover the place, gives 1784 and 1669 as large buttons (safety rules 4 and 10),
 * and keeps one way back in for the person whose fix is wrong: choose a place in the four
 * provinces yourself. Nothing here is a verdict about the person's safety, only about who can be
 * reached through Jaga.
 */
export function OutsideArea({
  onChoose,
  kind,
}: {
  /** Opens the screen's own chooser (the map to pin, or the list of areas). */
  onChoose?: () => void;
  kind: "sos" | "supplies" | "report";
}) {
  const t = useTranslations("sos");
  return (
    <div className="flex flex-col gap-3" data-outside-area={kind} role="status">
      <div className={`${notice} border-2 border-jaga-edge`}>
        <h2 className="text-h3 font-bold text-jaga-ink">{t(`outside.${kind}.title`)}</h2>
        <p className="mt-2">{t("outside.body")}</p>
      </div>
      <CallNow />
      {onChoose && (
        <button
          type="button"
          onClick={onChoose}
          className={buttonSecondary}
          data-outside-choose="true"
        >
          <MapIcon size={22} />
          {t("outside.choose")}
        </button>
      )}
    </div>
  );
}
