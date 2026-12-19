import { SerwistProvider } from "@serwist/turbopack/react";
import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans_Thai } from "next/font/google";
import { notFound } from "next/navigation";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { AboutLink } from "@/components/AboutLink";
import { TeamsLink } from "@/components/TeamsLink";
import { AccountLink } from "@/components/AccountLink";
import { AdminLink } from "@/components/AdminLink";
import { Logo } from "@/components/brand/Logo";
import { HotlineBar } from "@/components/HotlineBar";
import { PhoneMenu } from "@/components/PhoneMenu";
import { PhoneTabs } from "@/components/PhoneTabs";
import { DaylightTheme } from "@/components/DaylightTheme";
import { FeaturesLink } from "@/components/FeaturesLink";
import { GuideTour } from "@/components/GuideTour";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { OfflineWarmup } from "@/components/OfflineWarmup";
import { FooterPin } from "@/components/FooterPin";
import { QueueRunner } from "@/components/QueueRunner";
import { SignInFinisher } from "@/components/SignInFinisher";
import { NoticeBell } from "@/components/notices/NoticeBell";
import { ThaiClock } from "@/components/ThaiClock";
import { ThemeSwitch } from "@/components/ThemeSwitch";
import { UsageBeacon } from "@/components/UsageBeacon";
import { WeatherChip } from "@/components/weather/WeatherChip";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { DAYLIGHT_SCRIPT } from "@/lib/theme-script";
import { layoutMessages } from "@/lib/messages";
import "../globals.css";
import "./phone.css";
import { OG_LOCALE, SHARE_IMAGE, sharePath, siteUrl } from "@/lib/site";

// Self-hosted at build time by next/font: no request to Google from users' phones.
const plex = IBM_Plex_Sans_Thai({
  weight: ["400", "500", "700"],
  subsets: ["thai", "latin"],
  variable: "--font-plex-thai",
  display: "swap",
});

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: LayoutProps<"/[locale]">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "app" });
  return {
    /*
     * The home page's own title is `seoTitle`, not `pwaName`: the two have different jobs and
     * pulled against each other (10 Nov 2026). `pwaName` is what sits under the icon once Jaga is
     * installed, so it stays short; a title is what a person reads in a list of search results,
     * and until now it said neither what kind of thing Jaga is (แอป) nor where it covers, so a
     * search for a flood app for these provinces had nothing to match. `%s · Jaga` still carries
     * the brand onto every other page.
     */
    title: { default: t("seoTitle"), template: "%s · Jaga" },
    description: t("description"),
    applicationName: "Jaga",
    /*
     * What a chat app shows when someone pastes a link to Jaga (the owner, 13 Oct): the name,
     * a line about what it is, and the picture scripts/og.mjs draws. One picture for every page
     * and language, so a link to any screen looks like Jaga and never shows somebody's data.
     */
    metadataBase: new URL(siteUrl()),
    openGraph: {
      type: "website",
      siteName: "Jaga",
      title: t("pwaName"),
      description: t("description"),
      url: sharePath(locale),
      locale: OG_LOCALE[locale] ?? "th_TH",
      images: [{ ...SHARE_IMAGE, alt: `Jaga (${t("nameThai")}) – ${t("tagline")}` }],
    },
    twitter: {
      card: "summary_large_image",
      title: t("pwaName"),
      description: t("description"),
      images: [SHARE_IMAGE.url],
    },
    icons: {
      icon: [
        { url: "/brand/favicon.svg", type: "image/svg+xml" },
        { url: "/icons/favicon-32.png", sizes: "32x32", type: "image/png" },
      ],
      apple: "/icons/apple-touch-icon.png",
    },
    appleWebApp: { capable: true, title: "Jaga", statusBarStyle: "default" },
  };
}

export const viewport: Viewport = {
  // The phone's own bars follow the app: brand slate by day, the night slate after sunset.
  // The browser picks by the colour scheme the page declares (app/globals.css).
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#1D3B53" },
    { media: "(prefers-color-scheme: dark)", color: "#0F1C26" },
  ],
  width: "device-width",
  initialScale: 1,
  // Opened from the home-screen icon, iOS and iPadOS keep a strip under the page for the home
  // indicator and paint it plain, so the hotline bar floated above the foot of the screen (the
  // owner's iPad, 22 Oct). "cover" gives the page the whole screen; the header, the bar and the
  // body pad themselves by the safe-area insets instead (app/globals.css).
  viewportFit: "cover",
};

export default async function LocaleLayout({ children, params }: LayoutProps<"/[locale]">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations("app");
  const tNav = await getTranslations("nav");
  // Only client components need messages in the browser; send just their namespaces (slow 3G).
  const allMessages = await getMessages();
  const clientMessages = layoutMessages(allMessages);
  /*
   * Whether "Who built Jaga" has anything behind it. Its words are not in this repository and
   * arrive with the build (scripts/fetch-content.mjs), so the quiet line at the foot of every
   * page is drawn only where the page it points at exists.
   */
  const hasAbout = Boolean((allMessages as { about?: unknown }).about);

  return (
    // scroll-pt-28: an anchor such as #main scrolls to just below the frozen header.
    <html lang={locale} dir="ltr" className={`${plex.variable} scroll-pt-28`}>
      <body className="flex min-h-dvh flex-col">
        {/* Before anything is painted: the colours of the app follow the sun, not a switch. */}
        <script dangerouslySetInnerHTML={{ __html: DAYLIGHT_SCRIPT }} />
        {/*
          reloadOnOnline is off: Serwist reloads the page by default when the connection returns,
          which on the SOS screens would throw away what someone is in the middle of (a typed
          phone number, the details of an open case) at the worst moment. The offline queue
          notices the connection itself (lib/queue.ts, components/QueueRunner.tsx).
        */}
        <SerwistProvider
          swUrl="/serwist/sw.js"
          disable={process.env.NODE_ENV === "development"}
          reloadOnOnline={false}
        >
          <NextIntlClientProvider messages={clientMessages}>
            <a
              href="#main"
              className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50 focus:rounded focus:bg-jaga-surface focus:px-4 focus:py-2"
            >
              {t("skipToContent")}
            </a>
            {/*
              The header stays put while the page scrolls (the owner's request, 8 Oct): the logo,
              Home, Map, Account and the languages are reachable from anywhere on a long page,
              as the hotline bar already is at the bottom. It sits above the page but below the
              skip link.
            */}
            <header className="sticky top-0 z-20 bg-jaga-slate pt-[env(safe-area-inset-top)]">
              {/* The laptop console runs edge to edge, and the header goes with it
                  (app/globals.css, the console block). */}
              <div
                data-header-bar="true"
                className="mx-auto flex w-full max-w-screen-sm flex-wrap items-center justify-between gap-x-2 px-2 lg:max-w-6xl lg:px-4"
              >
                <div className="flex items-center gap-2">
                  <Link href="/" prefetch={false} className="inline-flex min-h-tap items-center">
                    <Logo size={40} tone="reverse" animated />
                  </Link>
                  {/*
                    The weather, beside the logo where there is room (the owner's request,
                    9 Oct). A phone has its own copy at the far end of this row, below.
                  */}
                  <WeatherChip where="header" className="hidden lg:inline-flex" />
                  {/* Thailand's time, beside the weather where there is room (the owner, 13 Oct). */}
                  <ThaiClock label={tNav("clock")} className="hidden lg:inline" />
                </div>

                {/*
                  On a phone the top row is the logo with the weather and the bell at its far
                  end, the links take the second row and the languages the third (the owner,
                  13 Oct: the weather belongs at the top right, level with the logo; they chose
                  the extra row over shortening the language names, and it costs 48 px of page).
                  From a tablet's width up there is room for one row again: the links sit before
                  the weather and the bell, and on a laptop the weather is beside the logo.
                  The order in the page is the order on a phone, so the keyboard walks the bar
                  the way it is drawn there.
                */}
                <div className="flex items-center gap-1 sm:order-3">
                  {/* A tablet has room for the time up here; a phone has it by the languages. */}
                  <ThaiClock
                    size="small"
                    label={tNav("clock")}
                    className="hidden sm:inline lg:hidden"
                  />
                  <WeatherChip where="row" className="inline-flex lg:hidden" />
                  {/*
                    The bell: what they missed while the app was closed (the owner's request,
                    10 Oct). Last on the row, so it sits at the far end of the bar where every
                    other app puts it (the owner's note, 12 Oct) - and at the *inline* end, so it
                    follows the writing direction if Jawi is ever chosen.
                  */}
                  {/*
                    Day or night by hand (the owner's request, 18 Oct), beside the bell. The sun
                    still decides what every visit starts as; this is only for changing it.
                  */}
                  <ThemeSwitch className="max-sm:hidden" />
                  <NoticeBell />
                  {/* A phone's menu: the languages, the colours and the pages to read. */}
                  <PhoneMenu hasAbout={hasAbout} />
                </div>

                <div className="flex w-full items-center max-sm:hidden sm:order-2 sm:ms-auto sm:w-auto">
                  {/* Home as a word, not only the logo: people don't tap a logo to go back. */}
                  <Link
                    href="/"
                    prefetch={false}
                    className="inline-flex min-h-tap items-center rounded px-2 text-small font-medium text-white underline"
                  >
                    {tNav("home")}
                  </Link>
                  <Link
                    href="/map"
                    prefetch={false}
                    className="inline-flex min-h-tap items-center rounded px-2 text-small font-medium text-white underline"
                  >
                    {/* The full name does not fit beside Home and Sign in on a phone in Thai (16 Oct). */}
                    <span className="sm:hidden">{tNav("mapShort")}</span>
                    <span className="max-sm:hidden">{tNav("map")}</span>
                  </Link>
                  {/*
                    "About" after the map and before Account (the owner, 21 Oct): it opens "Who built Jaga", which
                    is also the way to the other two pages a reader may want - the nav at its head
                    leads to the science and the system, and the block at its foot to all three.
                  */}
                  <AboutLink has={hasAbout} />
                  {/* A rescue team's way in, on a laptop (the owner, 23 Oct). */}
                  <TeamsLink />
                  {/* "Sign in" for a visitor, "Account" once signed in (the owner, 15 Oct). */}
                  <AccountLink />
                  {/* Only an admin ever sees this one, and only in their own browser. */}
                  <AdminLink />
                </div>
                {/* Languages on their own row: three names don't fit beside the logo at 360 px. */}
                <div className="flex w-full items-center justify-between gap-x-1 max-sm:hidden sm:order-4">
                  <LanguageSwitcher />
                  {/*
                    The time, on a phone: in the room left beside the three language names.
                    Up beside the weather it fitted only while the weather was a short reading;
                    for someone who has not chosen a place yet the pill says "weather" in words,
                    and the two together pushed the top row onto a fourth line.
                  */}
                  <ThaiClock size="small" label={tNav("clock")} className="-me-1 sm:hidden" />
                </div>
              </div>
            </header>
            {/*
              Phone width up to the large breakpoint, then the window: on a laptop the app fills
              the browser instead of sitting in a narrow strip (the owner's request, 8 Oct). The
              pages themselves decide what to do with the room; text columns stay readable.
            */}
            <main
              id="main"
              className="mx-auto w-full max-w-screen-sm flex-1 px-4 py-6 lg:max-w-6xl lg:px-6"
            >
              {children}
              {/* What Jaga can do (A17), at the end of every page but the ones for asking help. */}
              <FeaturesLink hasAbout={hasAbout} />
              {/* "Show me around": the guide tour of this page, never in the way (24 Oct). */}
              <GuideTour />
            </main>
            {/* Its own colour runs down under the home indicator, so the bar meets the screen's edge. */}
            <footer className="fixed inset-x-0 bottom-0 z-10 bg-jaga-surface pb-[env(safe-area-inset-bottom)]">
              <HotlineBar />
              {/* A phone's tab bar, under the thumb and under the hotlines (HIG). */}
              <PhoneTabs />
            </footer>
            <FooterPin />
            <QueueRunner />
            {/* Keeps home, SOS and the map ready for a visit with no signal (A9). */}
            <OfflineWarmup />
            <SignInFinisher />
            {/* Counts that Jaga is in use, for the admins (14 Oct). Never waits, never on the way. */}
            <UsageBeacon />
            <DaylightTheme />
          </NextIntlClientProvider>
        </SerwistProvider>
      </body>
    </html>
  );
}
