import { useTranslations } from "next-intl";
import type { AlertLevel } from "@/lib/brand/tokens";
import { LEVEL_ICON } from "./AlertBadge";
import { StaleMarker } from "./StaleMarker";

/*
 * The head of the alert card on the home screen (the owner, 5 Dec 2026: the card saying an alert
 * is in force was "too plain, people can neglect"). A badge floating on a white card is read as
 * one more card; a solid band of the level's own colour across the head of it is read as an
 * alert. Nothing about what it says has changed: the level is still icon, word and colour
 * together and never colour alone, and the grey "not updated since" marker still sits beside the
 * level it can never downgrade (safety rule 3).
 *
 * The dot breathes on the two levels that ask the reader to act now, and holds still on the
 * others. It carries no meaning of its own - the words beside it say the alert is in force - and
 * it stops for a reader who has asked for less motion. It is one small element rather than a
 * glow around the whole card, because this card is drawn on a cheap Android phone and an
 * animation over that much of the screen costs a repaint of it every frame.
 */
const BAND: Record<AlertLevel, string> = {
  normal: "bg-alert-normal text-alert-normal-fg",
  watch: "bg-alert-watch text-alert-watch-fg",
  warning: "bg-alert-warning text-alert-warning-fg",
  evacuate: "bg-alert-evacuate text-alert-evacuate-fg",
  return: "bg-alert-return text-alert-return-fg",
};

type Props = {
  level: AlertLevel;
  /** When the alert said it would be updated next. */
  nextUpdateAt: Date;
  /** Injected for tests and previews; defaults to now. */
  now?: Date;
};

export function AlertBand({ level, nextUpdateAt, now = new Date() }: Props) {
  const t = useTranslations("alert");
  const Icon = LEVEL_ICON[level];
  const stale = now.getTime() > nextUpdateAt.getTime();
  return (
    <div data-alert-band={level} className={`flex flex-col gap-2 px-5 py-4 ${BAND[level]}`}>
      <p className="flex items-center gap-2 text-small font-bold">
        <span
          aria-hidden="true"
          data-alert-live={level === "warning" || level === "evacuate" ? "beat" : "still"}
          className="inline-block size-3 rounded-full bg-current"
        />
        <span className="opacity-90">{t("inForce")}</span>
      </p>
      {/*
        The level is this card's heading. Every other card on the home screen has one, and
        without it the most important card on the screen is the one a reader moving by heading
        cannot find.
      */}
      <h2 data-level={level} className="flex items-center gap-3 text-hero font-bold">
        <Icon size={44} />
        <span>{t(`level.${level}`)}</span>
      </h2>
      {stale && <StaleMarker since={nextUpdateAt} />}
    </div>
  );
}
