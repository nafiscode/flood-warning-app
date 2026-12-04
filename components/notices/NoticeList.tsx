"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useSyncExternalStore } from "react";
import { AlertBadge } from "@/components/alerts/AlertBadge";
import { DrillMark } from "@/components/alerts/DrillMark";
import { ClockIcon, InstallIcon, LifebuoyIcon, MegaphoneIcon } from "@/components/icons";
import { BankSceneButton } from "@/components/map/BankScene";
import { ShareJagaButton } from "@/components/ShareJagaButton";
import { Link } from "@/i18n/navigation";
import { alertWords } from "@/lib/alert-words";
import { splitOwnLinks } from "@/lib/announce-link";
import { localName } from "@/lib/places";
import { ADMIN_QUEUE_HREF, type NoticeItem } from "@/lib/notices";

/**
 * One item of the bell's list. An alert keeps its level badge â€” icon, word and colour together,
 * never colour alone â€” and an announcement never borrows an alert's look, so nothing in this
 * list can be mistaken for a warning (safety rules 3 and 10).
 */
function Item({ item, unread, locale }: { item: NoticeItem; unread: boolean; locale: string }) {
  const t = useTranslations("notices");
  const tLevel = useTranslations("alert.level");
  const format = useFormatter();
  const when = format.dateTime(new Date(item.at), {
    timeZone: "Asia/Bangkok",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  const where =
    item.kind === "alert" && item.elsewhere
      ? t("elsewhere", { count: item.elsewhere })
      : item.places.length > 0
        ? item.places.map((place) => place.label).join(", ")
        : t("yourArea");
  const text = (messages: Record<string, string>) => messages[locale] ?? messages.th;
  // An announcement may point at one of Jaga's own pages (the install guide): those addresses,
  // and only those, are drawn as links. The origin is empty on the server and for the first paint, so the
  // server's words and the browser's first words are the same.
  const origin = useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => "",
  );

  return (
    <li
      data-notice={item.kind}
      data-unread={unread ? "true" : "false"}
      className={`flex flex-col gap-2 border-t border-jaga-line px-4 py-3 first:border-t-0 ${
        unread ? "bg-jaga-ground" : ""
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        {item.kind === "alert" || item.kind === "alertEnded" ? (
          <AlertBadge level={item.level} />
        ) : item.kind === "announcement" ? (
          <span className="inline-flex items-center gap-2 font-bold text-jaga-ink">
            <MegaphoneIcon size={24} />
            {t("announcement")}
          </span>
        ) : item.kind === "teamInstall" ? (
          <span className="inline-flex items-center gap-2 font-bold text-jaga-ink">
            <InstallIcon size={24} />
            {t("teamInstall.title")}
          </span>
        ) : (
          <span className="inline-flex items-center gap-2 font-bold text-jaga-ink">
            <LifebuoyIcon size={24} />
            {item.kind === "bankReached"
              ? t("bankReached.title")
              : item.kind === "adminQueue"
                ? t(`queue.${item.queue}.title`)
                : item.kind === "autoAlarm"
                  ? t("auto.title")
                  : item.kind === "fieldWaiting"
                    ? t("fieldWaiting.title")
                    : item.kind === "report"
                      ? t("report.title")
                      : item.kind === "field"
                        ? t("field.title")
                        : item.kind === "unit"
                          ? t("unit.title")
                          : item.kind === "sos" && item.supplies
                            ? t("supply.title")
                            : t("sos.title")}
          </span>
        )}
        {unread && (
          <span className="rounded-full border border-jaga-edge px-2 text-small font-medium text-jaga-ink">
            {t("new")}
          </span>
        )}
      </div>

      {(item.kind === "alert" || item.kind === "alertEnded") && (
        <p className="font-medium">{where}</p>
      )}
      {/* The line above says which of the person's places; the words say "your area", not the
          alert's whole list of tambons. A drill says what it is before it says anything else. */}
      {item.kind === "alert" && item.drill && <DrillMark />}
      {item.kind === "alert" && <p>{alertWords(item.messages, locale, t("yourArea"))}</p>}
      {item.kind === "alertEnded" && <p>{t("ended")}</p>}
      {item.kind === "announcement" && (
        <>
          <p>
            {splitOwnLinks(text(item.messages) ?? "", origin).map((part, i) =>
              part.path ? (
                <a key={i} href={part.path} className="break-all font-bold underline">
                  {part.text}
                </a>
              ) : (
                <span key={i}>{part.text}</span>
              ),
            )}
          </p>
          <p className="text-small text-jaga-text-2">{t("announcementNote")}</p>
          {/* An announcement may ask the reader to pass the app on (A10): the button opens the
              phone's own share sheet and nothing about it reads as an alert (safety rule 10). */}
          {item.cta === "share_app" && <ShareJagaButton />}
        </>
      )}
      {item.kind === "unit" && (
        <>
          <p>{t(`unit.${item.event}`, { name: item.unitName })}</p>
          {/* A registration turned down: the admin's reason as they wrote it, then what to do. */}
          {item.event === "rejected" && item.reason && (
            <p className="text-small text-jaga-text-2">
              {t("unit.reason", { reason: item.reason })}
            </p>
          )}
          {item.event === "rejected" && (
            <p className="text-small text-jaga-text-2">{t("unit.rejectedNote")}</p>
          )}
        </>
      )}
      {item.kind === "field" && <p>{t(`field.${item.event}`)}</p>}
      {item.kind === "teamInstall" && <p>{t(`teamInstall.body.${item.device}`)}</p>}
      {item.kind === "report" && (
        <p>
          {t(`report.${item.event}`, {
            tambon: item.tambon
              ? locale === "th"
                ? item.tambon.th
                : item.tambon.en
              : t("yourArea"),
          })}
        </p>
      )}
      {item.kind === "fieldWaiting" && <p>{t("fieldWaiting.body", { count: item.count })}</p>}
      {/* A queue only an admin can clear (A10). One line, a count, and the way to it. */}
      {item.kind === "adminQueue" && <p>{t(`queue.${item.queue}.body`, { count: item.count })}</p>}
      {item.kind === "autoAlarm" && (
        <>
          <AlertBadge level={item.level} />
          <p>
            {/*
             * A waiting draft is said in the terms of what raised it: a gauge in metres, a
             * reservoir as a share of its capacity, and the all-clear as the water being down.
             * Once it has been decided, one line covers all three.
             */}
            {t(
              /*
               * Published in the tick that found it, with nobody waited for (the owner, 9 Nov
               * 2026): said in the terms of what crossed, and in the past tense, because there
               * is nothing left to stop. `auto_published` keeps its old words for a draft that
               * was held back and then went out at the end of its wait.
               */
              item.status === "auto_published" && item.atOnce
                ? item.subject === "clear"
                  ? "auto.sentAtOnceClear"
                  : item.subject === "reservoir"
                    ? "auto.sentAtOnceReservoir"
                    : "auto.sentAtOnce"
                : item.status !== "pending"
                  ? `auto.${item.status}`
                  : item.subject === "clear"
                    ? "auto.pendingClear"
                    : item.subject === "reservoir"
                      ? "auto.pendingReservoir"
                      : "auto.pending",
              {
                level: tLevel(item.level),
                zone: item.names ? localName(item.names, locale) : item.zone,
                gauge: item.gauge ?? "â€“",
                percent: item.percent ?? "â€“",
                value: item.value ?? "â€“",
                time: format.dateTime(new Date(item.deadline), {
                  timeZone: "Asia/Bangkok",
                  hour: "2-digit",
                  minute: "2-digit",
                }),
              },
            )}
          </p>
          {/* A draft waits only when its reading could not be believed: say so, or the wait
              looks like the old behaviour (9 Nov 2026). */}
          {item.status === "pending" && item.heldReason && (
            <p className="text-small text-jaga-text-2">{t("auto.heldWhy")}</p>
          )}
          {item.drill && <p className="text-small text-jaga-text-2">{t("auto.drill")}</p>}
        </>
      )}
      {item.kind === "sos" && (
        <>
          <p>{t(`${item.supplies ? "supply" : "sos"}.${item.event}`)}</p>
          {item.unitName && (
            <p className="text-small text-jaga-text-2">{t("sos.by", { unit: item.unitName })}</p>
          )}
        </>
      )}
      {/* A river near the person at or over its bank (24 Nov 2026): the measurement, the line that
          it is not an official alert, and the button that plays the scene from the real channel. */}
      {item.kind === "bankReached" && (
        <>
          <p className="font-medium">
            {t("bankReached.body", { name: localName(item.name, locale) })}
          </p>
          <p className="text-small text-jaga-text-2">{t("bankReached.note")}</p>
          <BankSceneButton gaugeId={item.gaugeId} />
        </>
      )}

      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-small text-jaga-text-2">
        <span className="inline-flex items-center gap-1">
          <ClockIcon size={16} />
          {when}
        </span>
        {item.kind === "sos" && (
          <Link href={`/sos/${item.caseId}`} prefetch={false} className="underline">
            {t("sos.see")}
          </Link>
        )}
        {item.kind === "unit" && (
          <Link href="/requests" prefetch={false} className="underline">
            {t("unit.see")}
          </Link>
        )}
        {item.kind === "fieldWaiting" && (
          <Link href="/admin/field-rescues" prefetch={false} className="underline">
            {t("fieldWaiting.see")}
          </Link>
        )}
        {item.kind === "adminQueue" && (
          <Link href={ADMIN_QUEUE_HREF[item.queue]} prefetch={false} className="underline">
            {t("queue.act")}
          </Link>
        )}
        {item.kind === "autoAlarm" && (
          <Link
            href={item.status === "pending" ? "/admin/signals" : "/admin/alerts#auto-alarms"}
            prefetch={false}
            className="underline"
          >
            {t(item.status === "pending" ? "auto.act" : "auto.see")}
          </Link>
        )}
        {item.kind === "teamInstall" && (
          <Link href="/authority/install" prefetch={false} className="underline" data-team-install>
            {t("teamInstall.see")}
          </Link>
        )}
        {item.kind === "field" && (
          <Link href="/authority/field-rescue" prefetch={false} className="underline">
            {t("field.see")}
          </Link>
        )}
        {item.kind === "report" && (
          <Link href="/requests" prefetch={false} className="underline">
            {t("report.see")}
          </Link>
        )}
        {/* An alert leads to the home screen, which shows it in full: level, area, issuer, time,
            reason and next update (safety rule 3). An announcement is complete as it stands. */}
        {(item.kind === "alert" || item.kind === "alertEnded") && (
          <Link href="/" prefetch={false} className="underline">
            {t("see")}
          </Link>
        )}
      </p>
    </li>
  );
}

/** The list itself, used by the panel in the header and by the tests. */
export function NoticeList({
  items,
  read,
  locale,
  emptyHint,
}: {
  items: NoticeItem[];
  read: readonly string[];
  locale: string;
  /** Shown under "nothing here": a visitor with no area chosen is told what to do. */
  emptyHint: string;
}) {
  const t = useTranslations("notices");
  const seen = new Set(read);
  if (items.length === 0) {
    return (
      <div className="px-4 py-5">
        <p className="font-medium">{t("none")}</p>
        <p className="text-small text-jaga-text-2">{emptyHint}</p>
      </div>
    );
  }
  return (
    <ul className="flex flex-col">
      {items.map((item) => (
        <Item key={item.id} item={item} unread={!seen.has(item.id)} locale={locale} />
      ))}
    </ul>
  );
}
