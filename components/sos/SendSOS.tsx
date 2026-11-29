"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CallNow } from "@/components/CallNow";
import { OutsideArea } from "@/components/sos/OutsideArea";
import { isOutsideServiceArea } from "@/lib/service-area";
import { AreaChooser } from "@/components/home/AreaChooser";
import {
  HouseIcon,
  LifebuoyIcon,
  ListIcon,
  LocateIcon,
  MapIcon,
  MessageIcon,
  RetryIcon,
} from "@/components/icons";
import { PinOnMap } from "@/components/sos/PinOnMap";
import { Link, useRouter } from "@/i18n/navigation";
import { normalizePhone } from "@/lib/phone";
import { useOnPhone, useStored } from "@/lib/phone-store";
import { enqueue } from "@/lib/queue";
import {
  deviceId,
  openCase,
  OPEN_STATUSES,
  rememberCase,
  type RememberedCase,
  type SendSos,
  type SentSos,
} from "@/lib/sos";
import { useBattery, useLocation, useQueue } from "@/lib/use-sending";
import {
  buttonSecondary,
  card,
  checkBox,
  checkRow,
  formColumn,
  hint,
  input,
  label,
  notice,
} from "@/lib/ui";

type Place = { id: string; label: string; lat: number; lon: number };

type Props = {
  /** The project's SMS line, when there is one: the offline fallback (safety rule 1). */
  projectLine: string | null;
  /** A watched place, when the SOS is for someone else (spec 4.9). */
  place: Place | null;
};

type Phase = "ready" | "sending" | "queued" | "failed";

/**
 * The one confirmation screen between the home screen's SOS button and a sent request (spec 4.6).
 * Nothing here may delay the request - no sign-in, no captcha. Two things are asked for before it
 * goes (the owner, 27 Nov 2026, after nine requests in five days arrived with no number): where
 * the person is (which the screen starts looking for the moment it opens) and a number rescuers
 * can call. The number has one way out, a tick that says "I can't give one": the request is never
 * refused for want of it (safety rule 1).
 *
 * When the request cannot go out, it is queued on the phone and retried, and this screen shows
 * the SMS fallback and the hotlines instead of an error (safety rules 1, 4 and 7).
 */
export function SendSOS({ projectLine, place }: Props) {
  const t = useTranslations("sos");
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("ready");
  const [phone, setPhone] = useState("");
  const [sitePhone, setSitePhone] = useState("");
  // "I can't give a number": the one way past the phone field, so no request is ever refused.
  const [noPhone, setNoPhone] = useState(false);
  // Set by a tap on Send that was held back for the number, so the reason shows only then.
  const [tried, setTried] = useState(false);
  const phoneField = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState("");
  const [locationText, setLocationText] = useState("");
  const [pin, setPin] = useState<{ lat: number; lon: number } | null>(null);
  const [showMap, setShowMap] = useState(false);
  const [showArea, setShowArea] = useState(false);
  // The cases already known when a request went into the queue: a new one appearing means the
  // queue got it through (whichever runner sent it - this screen's or the app shell's).
  const [before, setBefore] = useState<string[] | null>(null);
  // A request of this person's that is still open: offered as a link instead of a second case.
  const cases = useStored<RememberedCase[]>("sos.cases");
  // True once this screen is alive in the browser: until then a tap cannot be answered, and the
  // tests wait for it. The button stays enabled throughout, because an SOS button must never
  // look broken; the wait is a fraction of a second on the small SOS page.
  const live = useOnPhone();
  const gps = useLocation({ start: !place });
  const battery = useBattery();
  // While a request waits in the queue this screen keeps trying and watches for the answer.
  const queue = useQueue({ poll: phase === "queued" });
  const sent = useRef(false);
  const phoneOk = noPhone || normalizePhone(phone) !== null;

  const mine = useMemo(
    () => (cases ?? []).find((c) => OPEN_STATUSES.includes(c.status)) ?? null,
    [cases],
  );

  // The place's own point for an SOS on someone's behalf; otherwise GPS, a pin, or a chosen area.
  // A place the person picked wins over the phone's fix: it is how someone whose fix is wrong
  // (or outside the area) says where they really are.
  const point = useMemo(
    () => (place ? { lat: place.lat, lon: place.lon } : (pin ?? gps.point)),
    [place, gps.point, pin],
  );
  // Clearly outside the four provinces (owner, 29 Nov 2026): the send button gives way to 1784 and
  // 1669. Only a known place can be outside; no fix at all leaves the button where it was.
  const outside = isOutsideServiceArea(point, place || pin ? null : gps.accuracy);

  // The queue got it through: the case is now on the phone, so follow it.
  useEffect(() => {
    if (phase !== "queued" || !before) return;
    const fresh = (cases ?? []).find((c) => !before.includes(c.id));
    if (fresh) router.replace(`/sos/${fresh.id}`);
  }, [cases, before, phase, router]);

  const send = useCallback(async () => {
    if (sent.current) return;
    if (!point) {
      setShowMap(true);
      return;
    }
    if (outside) return;
    // A number rescuers can call, or the tick saying there is none. Typed but not a number at all
    // counts as missing: the person is told, and the tick is right there under it.
    if (!phoneOk) {
      setTried(true);
      phoneField.current?.focus();
      return;
    }
    sent.current = true;
    setPhase("sending");
    const body: SendSos = {
      lat: point.lat,
      lon: point.lon,
      accuracy: place ? null : gps.accuracy,
      locationText: locationText.trim() || null,
      deviceId: deviceId(),
      // This phone's own open case, if any: a repeat then updates it (submit_sos).
      caseToken: openCase()?.token ?? null,
      phone: noPhone ? null : normalizePhone(phone),
      onBehalf: !!place,
      onBehalfNote: place ? note.trim() || place.label : null,
      onSitePhone: place ? normalizePhone(sitePhone) : null,
      battery,
      sentAt: new Date().toISOString(),
    };
    try {
      const response = await fetch("/api/sos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        cache: "no-store",
      });
      if (!response.ok) throw new Error(`http ${response.status}`);
      const answer = (await response.json()) as SentSos;
      rememberCase({
        id: answer.id,
        token: answer.token,
        status: answer.status,
        createdAt: answer.createdAt,
      });
      router.replace(`/sos/${answer.id}${answer.merged ? "?merged=1" : ""}`);
      return;
    } catch {
      // Offline, or the server could not be reached: keep it and keep trying.
      const key = await enqueue("sos", "/api/sos", body as unknown as Record<string, unknown>);
      sent.current = false;
      if (key) {
        setBefore((cases ?? []).map((c) => c.id));
        setPhase("queued");
      } else {
        setPhase("failed");
      }
    }
  }, [
    point,
    place,
    gps.accuracy,
    locationText,
    phone,
    phoneOk,
    noPhone,
    sitePhone,
    note,
    battery,
    cases,
    router,
    outside,
  ]);

  const smsHref =
    projectLine && point
      ? `sms:${projectLine}?&body=${encodeURIComponent(
          `SOS Jaga ${point.lat.toFixed(5)},${point.lon.toFixed(5)} ${locationText.trim()}`.trim(),
        )}`
      : null;

  if (phase === "queued" || phase === "failed") {
    const failed = phase === "failed";
    return (
      <section className={`flex flex-col gap-4 ${formColumn}`} data-sos-state={phase}>
        <Link
          href="/"
          className="inline-flex min-h-tap items-center gap-2 self-start font-medium underline"
          data-back-home="true"
        >
          <HouseIcon size={22} />
          {t("back")}
        </Link>
        <div className={notice}>
          <h1 className="text-h3 font-bold text-jaga-ink">
            {failed ? t("sent.failedTitle") : t("sent.queuedTitle")}
          </h1>
          <p className="mt-2">{failed ? t("sent.failedBody") : t("sent.queuedBody")}</p>
        </div>
        <CallNow />
        {smsHref && (
          <div className="flex flex-col gap-1">
            <a href={smsHref} className={buttonSecondary} data-sos-sms="true">
              <MessageIcon size={22} />
              {t("sent.smsInstead")}
            </a>
            <p className={hint}>{t("sent.smsHint")}</p>
          </div>
        )}
        <button type="button" onClick={() => void queue.run()} className={buttonSecondary}>
          <RetryIcon size={22} />
          {t("sent.retry")}
        </button>
      </section>
    );
  }

  return (
    <section
      className={`flex flex-col gap-4 ${formColumn}`}
      data-sos-state="ready"
      data-sos-live={live}
    >
      <Link
        href="/"
        className="inline-flex min-h-tap items-center gap-2 self-start font-medium underline"
        data-back-home="true"
      >
        <HouseIcon size={22} />
        {t("back")}
      </Link>
      <h1 className="text-h3 font-bold text-jaga-ink">
        {place ? t("forPlace.title", { place: place.label }) : t("title")}
      </h1>
      <p>{t("intro")}</p>

      {mine && (
        <div className={notice}>
          <p>{t("status.openCase")}</p>
          <Link href={`/sos/${mine.id}`} className="min-h-tap font-medium underline">
            {t("status.openCaseLink")}
          </Link>
        </div>
      )}

      {/* The send button comes first: on a small screen it must be reachable without scrolling. */}
      {outside ? (
        <OutsideArea kind="sos" onChoose={place ? undefined : () => setShowMap(true)} />
      ) : (
        <button
          type="button"
          onClick={() => void send()}
          disabled={phase === "sending"}
          data-sos-send="true"
          className="flex min-h-20 w-full items-center justify-center gap-3 rounded-2xl bg-sos px-6 py-3 text-sos-fg shadow-md active:translate-y-px disabled:opacity-70"
        >
          <LifebuoyIcon size={36} />
          <span className="text-h2 font-bold">
            {phase === "sending" ? t("sending") : t("send")}
          </span>
        </button>
      )}

      <p role="status" className={hint} data-sos-location={gps.state}>
        {place
          ? t("forPlace.locationHint")
          : gps.state === "locating"
            ? t("location.locating")
            : point
              ? t("location.found", { meters: Math.round(gps.accuracy ?? 0) })
              : t("location.failed")}
      </p>

      {!place && (!point || outside) && (
        <div className="flex flex-col gap-3" data-sos-nolocation="true">
          {!point && <p className={notice}>{t("location.needed")}</p>}
          <button
            type="button"
            onClick={gps.locate}
            disabled={gps.state === "locating"}
            className={buttonSecondary}
          >
            <LocateIcon size={22} />
            {/* Idle, it is a button to try GPS again; it says "finding" only while it is (A9). */}
            {gps.state === "locating" ? t("location.locating") : t("location.tryAgain")}
          </button>
          <button type="button" onClick={() => setShowMap(!showMap)} className={buttonSecondary}>
            <MapIcon size={22} />
            {showMap ? t("location.hideMap") : t("location.useMap")}
          </button>
          {showMap && (
            <PinOnMap
              text={{ hint: t("location.mapHint"), failed: t("location.mapFailed") }}
              onPick={(picked) => setPin(picked)}
              picked={pin}
            />
          )}
          <button type="button" onClick={() => setShowArea(!showArea)} className={buttonSecondary}>
            <ListIcon size={22} />
            {t("location.area")}
          </button>
          {showArea && (
            <AreaChooser
              onChoose={(area) => {
                setPin({ lat: area.lat, lon: area.lon });
                setShowArea(false);
              }}
              onCancel={() => setShowArea(false)}
              // The box for exact coordinates is over the pin map above, where it keeps them exact.
              withFinder={false}
            />
          )}
        </div>
      )}

      <div className={card}>
        <label className="flex flex-col gap-2">
          <span className={label}>{place ? t("forPlace.yourPhone") : t("phoneLabel")}</span>
          <input
            ref={phoneField}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            name="phone"
            value={phone}
            disabled={noPhone}
            aria-invalid={tried && !phoneOk}
            aria-describedby="sos-phone-need"
            onChange={(event) => setPhone(event.target.value)}
            className={input}
          />
          <span className="font-medium text-jaga-ink">{t("phoneHint")}</span>
        </label>
        <label className={checkRow}>
          <input
            type="checkbox"
            className={checkBox}
            checked={noPhone}
            onChange={(event) => setNoPhone(event.target.checked)}
            data-sos-nophone="true"
          />
          <span className="font-medium">{t("noPhone")}</span>
        </label>
        {tried && !phoneOk && (
          <p id="sos-phone-need" role="alert" className={notice} data-sos-phone-need="true">
            {phone.trim() === "" ? t("phoneNeeded") : t("phoneInvalid")}
          </p>
        )}
        {place && (
          <>
            <label className="flex flex-col gap-2">
              <span className={label}>{t("forPlace.sitePhone")}</span>
              <input
                type="tel"
                inputMode="tel"
                value={sitePhone}
                onChange={(event) => setSitePhone(event.target.value)}
                className={input}
              />
            </label>
            <label className="flex flex-col gap-2">
              <span className={label}>{t("forPlace.note")}</span>
              <input
                type="text"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                maxLength={200}
                className={input}
              />
            </label>
          </>
        )}
        <label className="flex flex-col gap-2">
          <span className={label}>{t("location.textLabel")}</span>
          <input
            type="text"
            value={locationText}
            onChange={(event) => setLocationText(event.target.value)}
            maxLength={300}
            className={input}
          />
          <span className={hint}>{t("location.textHint")}</span>
        </label>
      </div>

      <CallNow />
    </section>
  );
}
