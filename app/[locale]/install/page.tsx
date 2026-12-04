import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { InstallPicker } from "@/components/install/InstallPicker";
import { installMessages } from "@/lib/messages";
import { alternates } from "@/lib/seo";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/install">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "install" });
  return { title: t("page.title"), alternates: alternates(locale, "/install") };
}

/**
 * "Put Jaga on your device" (5 Dec 2026): the animated guide on a page of its own, open to
 * everyone with no account, so an announcement or a LINE message can link straight to it. It is
 * the same guide as the home screen's card, never a second set of instructions. Nothing here
 * stands between a person and SOS or the hotlines (safety rules 1 and 4), and it says so.
 */
export default async function InstallPage({ params }: PageProps<"/[locale]/install">) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("install");
  return (
    <div className="flex flex-col gap-5" data-install-page="true">
      <h1 className="text-h3 font-bold text-jaga-ink">{t("page.title")}</h1>
      <p>{t("page.intro")}</p>
      <NextIntlClientProvider messages={installMessages(await getMessages())}>
        <InstallPicker installedText={t("page.installed")} />
      </NextIntlClientProvider>
      <p className="text-small text-jaga-text-2">{t("page.note")}</p>
    </div>
  );
}
