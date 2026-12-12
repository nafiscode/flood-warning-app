"use client";

import { useFormatter, useLocale, useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import {
  AddSquareIcon,
  EditIcon,
  ForwardIcon,
  PhoneIcon,
  PinIcon,
  WaveIcon,
} from "@/components/icons";
import { useInstallWanted } from "@/components/InstallCard";
import { MapFeatureTiles } from "@/components/map/MapFeatures";
import { SignInHint } from "@/components/account/SignInOffer";
import { SafePlaces } from "@/components/places/SafePlaces";
import { ReportsNear } from "@/components/reports/ReportsNear";
import { SOSButton } from "@/components/sos/SOSButton";
import { getPathname, Link } from "@/i18n/navigation";
import { areaName, tambonName, type Area } from "@/lib/area";
import { reportsNearMe, type TambonReports } from "@/lib/flood-reports";
import type { MyPlaces } from "@/lib/me";
import type { NearbyPlaces } from "@/lib/places";
import {
  alertsElsewhereCount,
  areaStatus,
  damReleaseAt,
  severity,
  type PublicStatus,
} from "@/lib/public-status";
import { BANGKOK_DATE_TIME } from "@/lib/time";
import { homeStage, setupSteps } from "@/lib/home-stage";
import { useConsoleView } from "@/lib/console-view";
import { buttonPrimary, buttonSecondary, card, hint, notice } from "@/lib/ui";
import { type LoadState, useSignedIn } from "@/lib/use-public";
import { DamFigureCard } from "@/components/dam/DamFigureCard";
import { DamNotice } from "@/components/map/Dam";
import { attention, damForFigure, onPath, type Dam } from "@/lib/dam";
import { AlertHero, type HeroStatus } from "./AlertHero";
import { AreaChooser } from "./AreaChooser";
import { Checklist } from "./Checklist";
import { TeamEntryCard } from "@/components/authority/TeamEntry";
import { TmdWarnings } from "@/components/weather/TmdWarnings";
import { HomeFirst } from "./HomeFirst";
import { MorningBrief } from "./MorningBrief";
import { OtherHelp } from "./OtherHelp";
import { SetupSteps } from "./SetupSteps";
import { SuppliesLink } from "./SuppliesLink";
import { WatchedPlaces, WorseBanner, type WatchedStatus } from "./WatchedPlaces";

/**
 * Green "Normal" is shown only from a status checked this recently. An older copy (phone
 * offline for hours) could hide a new alert, so it falls back to "couldn't load".
 */
export const NORMAL_NEEDS_CHECK_WITHIN_MS = 30 * 60_000;

export type HomeViewProps = {
  /** False while this is still the server's HTML: nothing about the person is known yet. */
  ready: boolean;
  status: PublicStatus | null;
  /** When the status was last received, and whether the latest try failed. */
  checkedAt: number | null;
  failed: boolean;
  /** The area chosen on this phone; a home saved in the account comes first. */
  area: Area | null;
  me: MyPlaces | null;
  places: NearbyPlaces | null;
  placesState: LoadState;
  /** The list shown is the one kept on the phone, because this visit could not refresh it (A9). */
  placesFromPhone?: boolean;
  placesSavedAt?: number | null;
  now: number;
  onChooseArea: (area: Area) => void;
  onRetry: () => void;
  projectLine: string | null;
  /** The dams, for the quiet dam notice. Null while loading or if it can't be had. */
  dams?: Dam[] | null;
  userAgent?: string;
  /** Tambons with a standing flood report from residents. Null while loading or unavailable. */
  reports?: TambonReports[] | null;
  /** The person's own standing reports, with the button that ends one. */
  myReports?: ReactNode;
  /** "Turn on notifications": drawn while there is something for the person to do about it. */
  push?: ReactNode;
  /**
   * The "put Jaga on your home screen" card. First in the places column, and not at Warning or
   * Evacuate.
   */
  install?: ReactNode;
  /**
   * The banner asking that Jaga be installed (the owner, 28 Nov 2026). It replaced the one line
   * that used to point down at the card: the line only ever showed on phones, and pointing at a
   * card is a step more than asking. It sits under the hero, on every device, and like the card
   * it is dropped at Warning and Evacuate. See components/InstallBanner.tsx.
   */
  installBanner?: ReactNode;
  /** "Share Jaga". Drawn last, after the dam's card, and not at Warning or Evacuate either. */
  share?: ReactNode;
  /**
   * "What people are posting" (A20, the owner 12 Dec 2026): public social media posts about
   * flooding, each one approved by an admin. Background, not news, so it sits with the dam's
   * card near the foot of the page; it draws nothing at all when there is nothing approved, and
   * it is kept off the screen entirely at Warning and Evacuate, where the screen belongs to what
   * to do.
   */
  social?: ReactNode;
  /**
   * The long-term flood risk of the person's own tambon (the owner, 15 Oct): under the hero on an
   * ordinary day, after the checklist when somewhere of theirs is at Warning or Evacuate.
   */
  tambonRisk?: (code: string, name: string) => ReactNode;
  /**
   * "What the monitoring shows now" (the owner, 17 Oct): the live measurements under the hero on
   * an ordinary day, and **after the action checklist** at Warning or Evacuate, so that nothing
   * ever sits between a person and what to do. It is not a level and carries no alert colour:
   * the hero above it stays the one place that says what level is in force.
   */
  monitoringNow?: (args: {
    myCodes: string[];
    /** Every reservoir, and the codes of those on the person's own river. */
    dams: Dam[];
    damsOnPath: string[];
    myPoint: { lat: number; lon: number } | null;
    dam: Dam | null;
    onMyRiver: boolean;
    damTambon: string | null;
  }) => ReactNode;
  /**
   * The way in for a rescue unit and the resident's own way in, side by side under the hero (the
   * owner, 18 Oct: ten people had signed in and no unit had registered, because the home screen
   * never said a unit could). Never at Warning or Evacuate.
   */
  joinJaga?: ReactNode;
  /** The unit's half of joinJaga, drawn under "Follow my requests" on the laptop console only. */
  unitCard?: ReactNode;
  /** "New to Jaga?" into What Jaga can do: the first visits only, never at Warning or Evacuate. */
  welcome?: ReactNode;
};

/** What a tambon shows, never green from a copy that is too old to trust. */
export function heroStatusFor(
  status: PublicStatus | null,
  tambon: string,
  fresh: boolean,
): HeroStatus {
  if (!status) return { kind: "unknown" };
  const s = areaStatus(status, tambon);
  return s.kind === "normal" && !fresh ? { kind: "unknown" } : s;
}

/**
 * The home screen (spec 4.1), drawn from what it is given: no map, no fetching. The container
 * (HomeScreen) feeds it live data; the review page feeds it made-up examples.
 * Order: a watched place that is worse than home, the hero, the checklist, SOS and Report,
 * watched places, safe places. At Evacuate the SOS button moves directly under the hero
 * (decision 2026-09-29).
 */
export function HomeView(props: HomeViewProps) {
  const { ready, status, checkedAt, failed, me, places, placesState, now } = props;
  const t = useTranslations("home");
  const tFlow = useTranslations("homeFlow");
  const locale = useLocale();
  const format = useFormatter();
  const [choosing, setChoosing] = useState(false);

  const home = me?.signedIn && me.home ? me.home : props.area;
  const fresh = checkedAt !== null && now - checkedAt < NORMAL_NEEDS_CHECK_WITHIN_MS;
  const loading = !ready || (!status && !failed);
  const hero: HeroStatus | null = home && !loading ? heroStatusFor(status, home.code, fresh) : null;

  const watched: WatchedStatus[] = (me?.signedIn ? me.places : []).map((place) => ({
    place,
    status: place.area
      ? heroStatusFor(status, place.area.code, fresh)
      : ({ kind: "outside" } as const),
  }));
  const rank = (s: WatchedStatus["status"]) => (s.kind === "alert" ? severity(s) : 0);
  const homeRank = hero ? rank(hero) : 0;
  const worse = watched
    .filter((w) => rank(w.status) > homeRank)
    .sort((a, b) => rank(b.status) - rank(a.status));

  /*
   * The dam's quiet notice goes only to someone whose own area or watched place is on the river
   * below the dam (spec section 15). The names come from their own places, so the notice says
   * "Bana" rather than a tambon code; a place with no area is skipped, as it is everywhere else.
   */
  const myAreas = [home, ...watched.map((w) => w.place.area)].filter((a): a is Area => !!a);
  const myCodes = myAreas.map((a) => a.code);
  /*
   * The quiet notice goes to someone on the river below the dam, and **only while the dam has
   * something to say**: `attention` is "none" on an ordinary day, and the notice draws nothing.
   */
  const damsOnMyPath = (props.dams ?? [])
    .map((dam) => ({ dam, hit: onPath(dam, myCodes) }))
    .filter(
      (x): x is { dam: Dam; hit: NonNullable<ReturnType<typeof onPath>> } =>
        x.hit !== null && attention(x.dam.signal) !== "none",
    );
  /*
   * The dam's figure goes wider than that notice (the owner, 12 Oct): it reaches the provinces
   * each dam's own water can reach - see `showsDamFigure`. It is drawn for everyone the notice is
   * not drawn for, **including someone on the river on a quiet day**: without that they would see
   * less of their own dam than a neighbour a province away (seen in a browser, 13 Oct).
   *
   * **One dam, not six** (the owner, 14 Oct, when five more reservoirs arrived): the river they
   * are on, else the largest that can reach them. The rest are a tap away on the map.
   */
  const pickedDam = damForFigure(
    (props.dams ?? []).filter((dam) => !damsOnMyPath.some((x) => x.dam.code === dam.code)),
    myCodes,
  );
  const damsNearMe = pickedDam ? [{ dam: pickedDam, hit: onPath(pickedDam, myCodes) }] : [];
  const areaNameOf = (code: string) => {
    const found = myAreas.find((a) => a.code === code);
    return found ? areaName(locale, found) : code;
  };

  const evacuate = hero?.kind === "alert" && hero.alert.level === "evacuate";
  // An invitation to install has no place on the screen while somebody's tambon is in danger.
  const tense = [hero, ...watched.map((w) => w.status)].some(
    (s) => s?.kind === "alert" && (s.alert.level === "warning" || s.alert.level === "evacuate"),
  );
  /*
   * How many areas other than the reader's own have an alert in force right now (the owner,
   * 24 Nov 2026). The home screen is scoped to the reader's own tambon, so on a quiet day it looks
   * the same whether or not Jaga is doing anything anywhere. This is the one line that says it is:
   * it names no level and wears no alert colour - the hero above it stays the only thing that says
   * what the reader's own area is at - and it points to the map, where the areas can be seen
   * (safety rules 3 and 10). It is dropped while a place of theirs is at Warning or Evacuate: then
   * the screen belongs to their own alert, not to news about elsewhere.
   */
  const alertsElsewhere = loading ? 0 : alertsElsewhereCount(status, myCodes);
  const sos = <SOSButton href={getPathname({ href: "/sos", locale })} />;
  /*
   * A laptop gets one thing at a time (the owner, 23 Oct 2026; lib/home-stage.ts): the one-question
   * first screen until there is an area, then the status with one setup card. A phone and a tablet
   * held upright are never asked (`useConsoleView` is false there, and on the server), so they keep
   * the layouts approved on 20 and 21 Oct exactly as they were.
   */
  const wide = useConsoleView();
  const signedIn = useSignedIn();
  const installPending = useInstallWanted("home");
  const stage = wide ? homeStage({ hasHome: !!home, signedIn, installPending, tense }) : null;
  // Folded away for a visitor who has not signed in: the report needs an account, food and water
  // moves under "Other ways to ask for help", and the setup card does the inviting.
  const visitorFocus = stage === "area" && !signedIn;
  const notInServiceNote =
    !loading && status && !status.inService && hero?.kind !== "notInService" ? (
      // Said on every home screen before launch, also beside a real alert or the chooser.
      <p className={notice} data-not-in-service="true">
        <span className="block font-bold">{t("notInService.title")}</span>
        {t("notInService.body")}
      </p>
    ) : null;
  if (stage === "first") {
    return (
      <HomeFirst
        loading={loading}
        sos={sos}
        onChooseArea={(area) => {
          setChoosing(false);
          props.onChooseArea(area);
        }}
        projectLine={props.projectLine}
        myReports={props.myReports}
        notInService={notInServiceNote}
      />
    );
  }
  /*
   * The dam's drawing and figures. On a laptop it is the last thing in the rail, under the places
   * they watch (the owner, 19 Nov 2026: the rail ran out around 800 px while the wide column ran
   * on to 2,800, and this is what fills it). It was under the flood-risk summary in the wide
   * column from 16 Oct until then. On a phone it stays at the foot of the page, which is where
   * the owner put it on 15 Oct because it is background, not news.
   *
   * The two places are in different columns of the grid, and a grid cannot move an item from one
   * column's run of blocks into another's, so it is written in both and each width shows one.
   * `display: none` keeps the other out of the page for a screen reader as well as for the eye,
   * so nobody meets it twice. The copy at the foot of the page is written with no wrapper around
   * it, so that the page a phone builds is the same one it built before, element for element -
   * the laptop's copy is the one in a wrapper, and app/globals.css hides the other.
   */
  const damCards = damsNearMe.map(({ dam, hit }) => (
    <DamFigureCard
      key={dam.code}
      dam={dam}
      tambonCode={hit?.code ?? null}
      tambonName={hit ? areaNameOf(hit.code) : null}
    />
  ));
  const riskCard =
    !loading && !choosing && home && props.tambonRisk
      ? props.tambonRisk(home.code, tambonName(locale, home))
      : null;
  /*
   * The dam the section speaks about is the one this screen has already picked: the river they
   * are on when there is a notice for it, else the figure's dam. Picked here, never in the lib.
   */
  const monitoringDam = damsOnMyPath[0] ?? damsNearMe[0] ?? null;
  const monitoring =
    !loading && !choosing && home && props.monitoringNow
      ? props.monitoringNow({
          myCodes,
          dams: props.dams ?? [],
          damsOnPath: (props.dams ?? []).filter((d) => onPath(d, myCodes)).map((d) => d.code),
          myPoint: home ? { lat: home.lat, lon: home.lon } : null,
          dam: monitoringDam?.dam ?? null,
          onMyRiver: damsOnMyPath.length > 0,
          damTambon: monitoringDam?.hit ? areaNameOf(monitoringDam.hit.code) : null,
        })
      : null;
  const checklist =
    hero?.kind === "alert" ? (
      <Checklist level={hero.alert.level} listId={hero.alert.id} />
    ) : hero?.kind === "normal" ? (
      <Checklist level="normal" listId="normal" />
    ) : null;

  const areaLine = home && (
    <div className="flex flex-wrap items-start justify-between gap-x-3">
      <p>
        <span className={`block ${hint}`}>
          {home.from === "account" ? t("area.fromAccount") : t("area.label")}
        </span>
        <span className="font-bold" data-area={home.code}>
          {areaName(locale, home)}
        </span>
      </p>
      {home.from === "account" ? (
        <Link
          href="/account/setup"
          prefetch={false}
          className="inline-flex min-h-tap items-center gap-1.5 underline"
        >
          <EditIcon size={20} />
          {t("area.change")}
        </Link>
      ) : (
        <button
          type="button"
          onClick={() => setChoosing(true)}
          className="inline-flex min-h-tap items-center gap-1.5 underline"
        >
          <EditIcon size={20} />
          {t("area.change")}
        </button>
      )}
    </div>
  );

  return (
    /*
     * One column on a phone, two in a narrow window (the owner asked for the window to be used,
     * 8 Oct), and on a laptop the bands of 18 Nov - the alert and the things to do across the
     * top, then what is happening beside the person's own places, then the map, then the foot.
     * The three columns below are what is written, and the `data-home-band` wrappers inside them
     * are what the laptop lays out; app/globals.css holds both arrangements.
     *
     * The order on a phone is exactly as before, because the left column is written first and
     * the columns stack: what is happening on the left, what to do on the right. At Evacuate the
     * SOS button stays directly under the hero (decision 2026-09-29), in the left column. While
     * a place of theirs is at Warning or Evacuate the laptop drops to that same single column,
     * capped and centred, so nothing sits beside the alert (`data-home-tense`).
     */
    <div
      data-console-page="home"
      data-home-tense={tense ? "true" : undefined}
      className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start lg:gap-x-8 lg:gap-y-5"
    >
      <h1 className="sr-only">{t("title")}</h1>

      <div data-home-col="now" className="flex flex-col gap-5 lg:col-start-1 lg:row-span-2">
        {/*
         * The top band of the page on a laptop (the owner, 18 Nov 2026): the level of their own
         * tambon, full width, with the things to do beside it rather than under it. Below the
         * console the wrapper is `display: contents` and the page is the single run of blocks it
         * has always been - see app/globals.css, `[data-home-band]`.
         */}
        <div data-home-band="hero">
          {worse.map((item) => (
            <WorseBanner key={item.place.id} item={item} now={now} />
          ))}

          {/*
           * The quiet dam notice, for someone whose own area or watched place is on the river
           * below the dam (spec section 15). It is not an alert and carries no alert colour: the
           * hero below it is still what says what level their tambon is at.
           */}
          {damsOnMyPath.map(({ dam, hit }) => (
            <DamNotice
              key={dam.code}
              dam={dam}
              via={hit.via}
              tambonCode={hit.code}
              tambonName={areaNameOf(hit.code)}
              now={now}
              gatesOpenAt={damReleaseAt(props.status, dam.code, hit.code)}
            />
          ))}

          {loading ? (
            <section data-hero="loading" className={card}>
              <p>{t("loading")}</p>
            </section>
          ) : !home || choosing ? (
            <section data-hero="choose" className={card}>
              <h2 className="text-h3 font-bold text-jaga-ink">{t("area.chooseTitle")}</h2>
              <p>{t("area.chooseBody")}</p>
              <AreaChooser
                onChoose={(area) => {
                  setChoosing(false);
                  props.onChooseArea(area);
                }}
                onCancel={home ? () => setChoosing(false) : undefined}
              />
            </section>
          ) : (
            hero && (
              <AlertHero
                status={hero}
                area={areaLine}
                areaName={home ? tambonName(locale, home) : undefined}
                now={now}
                onRetry={props.onRetry}
                falling={status?.falling}
              />
            )
          )}

          {/*
           * The risk map, offered inside the status as a way on (the owner, 23 Oct): on a laptop,
           * once there is an area and nothing is at Warning or Evacuate. It names the place, so it
           * reads as the reward for choosing one rather than another card to weigh up.
           */}
          {wide && stage !== "tense" && !loading && !choosing && home && (
            <Link
              href="/map"
              prefetch={false}
              data-map-cta="true"
              className={`${buttonPrimary} gap-2`}
            >
              {tFlow("mapCta", { place: tambonName(locale, home) })}
              <ForwardIcon size={20} className="rtl:-scale-x-100" />
            </Link>
          )}

          {/*
           * A quiet line under the hero (the owner, 24 Nov): "an alert is in force in N areas
           * now - see the map", for a reader whose own tambon is quiet. It is the one place the
           * home screen shows that Jaga is doing something somewhere, so the app never looks idle
           * while a gauge is in alarm two provinces away. It never names a level or an alert
           * colour, and it goes once a place of theirs is at Warning or Evacuate (safety rules 3,
           * 10). On the map it lands on the live view, all four provinces.
           */}
          {!loading && !choosing && !tense && alertsElsewhere > 0 && (
            <Link
              href="/map"
              prefetch={false}
              data-alerts-elsewhere={alertsElsewhere}
              className="flex min-h-tap items-center justify-between gap-3 rounded-xl border-2 border-jaga-line bg-jaga-surface px-4 py-2.5"
            >
              <span className="font-medium text-jaga-text">
                {t("alertsElsewhere.line", { count: alertsElsewhere })}
              </span>
              <span className="inline-flex shrink-0 items-center gap-1.5 font-bold text-jaga-teal-ink underline">
                {t("alertsElsewhere.cta")}
                <ForwardIcon size={18} className="rtl:-scale-x-100" />
              </span>
            </Link>
          )}

          {/*
           * Under the hero and nowhere else (the owner, 18 Oct): what the tambon's level is stays
           * the first thing on the screen, and how to join Jaga is the second. It is in the static
           * HTML on purpose - the people it is for arrive from a link, often on a slow phone - and
           * it goes once a place of theirs is at Warning or Evacuate. On a laptop the setup card
           * (components/home/SetupSteps.tsx) does this inviting, one step at a time (23 Oct).
           */}
          {!tense && !wide && props.joinJaga}
          {/* An approved team's way back to its board stays, even while a warning is in force:
            it is when the board is needed most (24 Oct). Nothing is drawn for anyone else. */}
          {tense && !wide && <TeamEntryCard />}

          {/*
           * Asking that Jaga be installed, high on the page and on every device - a phone reaches
           * the card itself only 56% down (measured, 19 Oct) and a laptop was never pointed at it
           * at all. It sits under the hero and not above it: the level of their own tambon is the
           * first thing on this screen and nothing is put in front of it (safety rule 3). Not
           * drawn at Warning or Evacuate.
           */}
          {!loading && !choosing && !tense && props.installBanner}
        </div>

        {/* The band under it: what is happening, in the wide column. */}
        <div data-home-band="main">
          {/*
           * Today's weather, on an ordinary day only (the owner, 8 Nov 2026): a reason to open Jaga
           * when nothing is wrong, so the app is familiar on the day something is. It is weather and
           * says so - no level, no alert colour - and at Warning or Evacuate it is not drawn at all,
           * because then the screen belongs to the alert (safety rules 3, 8 and 10).
           */}
          {!loading && !choosing && !tense && <MorningBrief />}

          {/*
           * The Thai Meteorological Department's own warning for the South, when one is running
           * (the owner, 18 Nov 2026). It is the national forecaster speaking, quoted with its name,
           * its time and a link to its PDF - never a Jaga level and never an alert colour. Drawn in
           * the same places as the weather card and under the same condition: at Warning or Evacuate
           * the screen belongs to Jaga's own alert, and a second warning voice beside it would only
           * raise the question of which one to follow (safety rules 3 and 10).
           */}
          {/*
           * Folded here (the owner, 19 Nov 2026): TMD writes a paragraph, and open on the home
           * screen it pushed the alert, SOS and the hotlines down the page. Title, period and
           * TMD's first two lines, with the rest a tap away; the weather screen, where a reader
           * has gone looking for exactly this, still opens it.
           */}
          {!loading && !choosing && !tense && <TmdWarnings compact />}

          {/*
           * What residents nearby have reported (the owner, 13 Oct). Under the hero, which stays
           * the one place that says what level the tambon is at: this is neighbours speaking, not
           * Jaga, and it says so.
           */}
          {!loading && !choosing && props.reports && (
            <ReportsNear near={reportsNearMe(props.reports, myCodes)} />
          )}

          {notInServiceNote}

          {checkedAt !== null && !loading && (
            <p
              className={failed ? notice : hint}
              role={failed ? "status" : undefined}
              data-checked={failed ? "old" : "ok"}
            >
              {t(failed ? "status.offline" : "status.checked", {
                time: format.dateTime(new Date(checkedAt), BANGKOK_DATE_TIME),
              })}
            </p>
          )}

          {/*
           * The long-term risk and the live measurements are marked as the tail of this column
           * (the owner, 21 Oct): on a phone and a tablet the things to do - SOS, a flood report,
           * asking for food and water, and following what you have sent - are brought up above
           * them, so the screen reads what is happening, then what you can do, then the
           * background. Nothing moves on a laptop, where the two are side by side already.
           *
           * The wrapper is `display: contents`, so it is nothing at all in the page: what it does
           * is give app/globals.css something to name (the phone block, `data-home-tail`).
           */}
          <div className="contents" data-home-tail="true">
            {!tense && riskCard}

            {/* An ordinary day: the measurements sit under the hero and its reports. */}
            {!tense && monitoring}
          </div>

          {evacuate && sos}
          {!choosing && checklist}

          <div className="contents" data-home-tail="true">
            {tense && riskCard}

            {/*
             * At Warning or Evacuate the same section waits until after the checklist (and after
             * the SOS button, which moves up at Evacuate): what to do comes before what the
             * rivers read.
             */}
            {tense && monitoring}
          </div>
        </div>
      </div>

      <div data-home-col="act" className="flex flex-col gap-5 lg:col-start-2 lg:row-start-1">
        <div data-home-band="act">
          {!evacuate && sos}

          {/* One setup card on a laptop, asking for one thing at a time (the owner, 23 Oct). */}
          {stage === "area" && !loading && !choosing && home && (
            <SetupSteps
              steps={setupSteps({ hasHome: true, signedIn, installPending })}
              place={tambonName(locale, home)}
              install={props.install}
            />
          )}
          {visitorFocus && !loading && <OtherHelp projectLine={props.projectLine} />}

          {/* For someone who has just found Jaga: what it can do, one tap away (owner, 16 Oct). */}
          {!loading && !tense && !wide && props.welcome}

          {/* On a laptop, "Report flood" appears once someone has signed in (the owner, 23 Oct). */}
          {!visitorFocus && (
            <>
              <Link
                href="/report"
                prefetch={false}
                className={`${buttonSecondary} min-h-16 gap-3 text-h3 font-bold`}
              >
                <WaveIcon size={30} />
                {t("report")}
              </Link>
              {/* Reporting needs an account; a visitor is told so before tapping (the owner, 15 Oct). */}
              {ready && !me?.signedIn && <SignInHint what="report" />}

              {/* For someone safe but cut off (spec 4.10). Quieter than SOS and never in its way. */}
              <SuppliesLink />
            </>
          )}

          {props.myReports}

          {/* Laptop only: the unit's way in, under "Follow my requests" (the owner, 20 Oct). */}
          {!tense && props.unitCard}
          {tense && (
            <div className="hidden console:block">
              <TeamEntryCard />
            </div>
          )}

          {props.projectLine && !visitorFocus && (
            <a href={`tel:${props.projectLine}`} className={`${buttonSecondary} gap-2`}>
              <PhoneIcon size={22} />
              {t("projectLine")} {props.projectLine}
            </a>
          )}
        </div>

        {/*
         * The person's own places. They belong to the rail rather than to the wide column (the
         * owner, 18 Nov 2026): on a laptop the rail is the one stack of things that are theirs -
         * SOS, a report, food and water, what they have sent, and then the places they watch.
         * They are still read with the rest of the places group everywhere else, which is what
         * the `order` rules in app/globals.css are for.
         *
         * "Put Jaga on your home screen" used to be the last thing on the page, and nobody found
         * it (the owner, 19 Oct). It is the first thing of that group: on a laptop the top of
         * the places in the rail, and on a phone straight after SOS and reporting,
         * above the map and the safe places. It is still kept away while a place of theirs is at
         * Warning or Evacuate, and it still goes for three weeks on "Not now".
         */}
        <div data-home-band="side">
          {!loading && !choosing && !tense && !wide && props.install}

          <WatchedPlaces items={watched} now={now} falling={status?.falling} />
          {me?.signedIn && (
            <Link
              href="/account/places"
              prefetch={false}
              data-manage-places="true"
              className="inline-flex min-h-tap items-center gap-1.5 underline"
            >
              {watched.length > 0 ? <PinIcon size={20} /> : <AddSquareIcon size={20} />}
              {t(watched.length > 0 ? "watched.manage" : "watched.addFirst")}
            </Link>
          )}

          {/*
           * Laptop and tablet only, both of these: the way into the map and then the reservoir's
           * drawing, directly under the places they watch (the owner, 19 Nov - "bring these
           * boxes, to fill the right side ... under manage your watch places"). Each is written
           * twice, here and in the run of blocks a phone reads below; app/globals.css hides
           * whichever copy the width does not want, so nobody meets either twice.
           */}
          <div className="hidden console:contents">
            <MapFeatureTiles />
          </div>
          <div className="hidden console:contents">{damCards}</div>
        </div>
      </div>

      {/*
       * The third column on a laptop: the person's own places, the way into the map, and
       * everything that is background rather than something to do now. On a phone and on a
       * tablet it is the same single run of blocks it has always been - the wrapper only
       * becomes a column where there is room for three.
       */}
      <div data-home-col="places" className="flex flex-col gap-5 lg:col-start-2 lg:row-start-2">
        {/* The map comes straight after the person's own places, and the safe places after it,
            folded under their own button (owner, 12 Oct). Since 15 Oct the way in is the map's five
            features as tiles, each opening the map on itself (the owner: the science should be seen). */}
        {/* This copy is the one a phone and a tablet held upright read; a laptop shows the one in
            the rail instead (19 Nov). It ran the full width of the page between 18 and 19 Nov. */}
        <div data-home-band="tiles">
          <MapFeatureTiles />
        </div>

        <div data-home-band="side2">
          {home && !loading && (
            <SafePlaces
              places={places}
              state={placesState}
              userAgent={props.userAgent}
              fromPhone={props.placesFromPhone}
              savedAt={props.placesSavedAt}
            />
          )}

          {/* Notifications are offered at any level: a warning is when they matter most. */}
          {!loading && !choosing && props.push}
        </div>

        {/*
         * The same dam, for everyone the notice does not reach: the drawing and what it means,
         * with nothing saying water is coming to them, because it is not. Background, not news,
         * so it sits at the bottom, just before "Share Jaga" (owner, 15 Oct; it was above the map
         * button). The notice at the top of the left column still speaks when the dam has
         * something to say to someone on its river.
         */}
        <div data-home-band="foot">
          {!loading && !choosing && !tense && props.social}

          {damCards}

          {!loading && !choosing && !tense && props.share}
        </div>
      </div>
    </div>
  );
}
