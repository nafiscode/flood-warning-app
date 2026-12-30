import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { MalaysiaReference } from "@/components/admin/MalaysiaReference";
import { Link } from "@/i18n/navigation";
import { isAdminHere } from "@/lib/admin-guard";
import { malaysiaRegion, readMalaysiaReference, REGIONS } from "@/lib/malaysia-reference";
import { buttonSecondary } from "@/lib/ui";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/admin/signals/malaysia">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "malaysiaReference" });
  return { title: t("title") };
}

export default async function MalaysiaPage({
  params,
  searchParams,
}: PageProps<"/[locale]/admin/signals/malaysia">) {
  const { locale } = await params;
  setRequestLocale(locale);
  if (!(await isAdminHere())) return null;
  const t = await getTranslations("malaysiaReference");
  const region = malaysiaRegion((await searchParams).region);
  const data = await readMalaysiaReference(locale, region);
  return (
    <div className="flex flex-col gap-4">
      <Link href="/admin/signals" className={buttonSecondary}>
        {t("back")}
      </Link>
      <nav aria-label={t("region")} className="flex flex-wrap gap-2">
        {REGIONS.map((option) => (
          <Link
            key={option}
            href={"/admin/signals/malaysia?region=" + option}
            prefetch={false}
            aria-current={option === region ? "page" : undefined}
            className={buttonSecondary}
          >
            {t(option)}
            {option === region ? " ✓" : ""}
          </Link>
        ))}
      </nav>
      <MalaysiaReference {...data} locale={locale} region={region} />
    </div>
  );
}
