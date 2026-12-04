"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { CheckIcon } from "@/components/icons";
import { InstallCardView } from "@/components/InstallCard";
import { installGuide, type InstallDevice, type InstallGuide } from "@/lib/install";
import { useOnPhone } from "@/lib/phone-store";
import { notice } from "@/lib/ui";
import { askToInstall, useInstallOffer, useStandalone } from "@/lib/use-install";

const GUIDES: InstallGuide[] = [
  "iosSafari",
  "iosOther",
  "android",
  "desktop",
  "macSafari",
  "inApp",
];
const COMPUTER: InstallGuide[] = ["desktop", "macSafari"];

/**
 * The install page's body (the announcement of 5 Dec 2026 points here): the moving guide, already
 * open, for the device the reader is on, with a row of buttons to look at any other device's.
 * The reader's own device is chosen after the first paint, since the server cannot know it.
 * Where the browser has its own install dialog the card's button opens it.
 */
export function InstallPicker({ installedText }: { installedText: string }) {
  const t = useTranslations("install");
  const ready = useOnPhone();
  const installed = useStandalone();
  const canAsk = useInstallOffer();
  const [chosen, setChosen] = useState<InstallGuide | null>(null);
  if (!ready) return null;
  if (installed) {
    return (
      <p className={`${notice} flex items-center gap-2`} data-install-page-installed="true">
        <CheckIcon size={20} />
        {installedText}
      </p>
    );
  }
  const own = installGuide(navigator.userAgent, navigator.maxTouchPoints ?? 0);
  const active = chosen ?? own;
  const device: InstallDevice = COMPUTER.includes(active) ? "computer" : "phone";
  return (
    <div className="flex flex-col gap-4" data-install-picker={active}>
      <div role="group" aria-label={t("page.pick")} className="flex flex-wrap gap-2">
        {GUIDES.map((guide) => (
          <button
            key={guide}
            type="button"
            onClick={() => setChosen(guide)}
            aria-pressed={active === guide}
            data-pick={guide}
            className={`min-h-tap rounded-xl border px-3 text-start ${
              active === guide
                ? "border-2 border-jaga-teal-ink bg-jaga-ground font-bold"
                : "border-jaga-line bg-jaga-surface"
            }`}
          >
            {t(`pick.${guide}`)}
          </button>
        ))}
      </div>
      <InstallCardView
        key={active}
        device={device}
        guide={active}
        canAsk={canAsk && active === own}
        onInstall={askToInstall}
        startOpen
      />
    </div>
  );
}
