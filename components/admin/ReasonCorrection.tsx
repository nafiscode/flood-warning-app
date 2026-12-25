"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import {
  checkCorrection,
  CORRECTION_FIELDS,
  CORRECTION_LIMITS,
  REASON_LOCALES,
  type Correction,
  type CorrectionField,
} from "@/lib/alert-reason";
import {
  buttonSecondary,
  checkBox,
  checkRow,
  errorNotice,
  hint,
  input,
  label,
  notice,
} from "@/lib/ui";

const REASON_FIELD = { th: "reasonTh", ms: "reasonMs", en: "reasonEn" } as const;

/**
 * Change the reason of a flood Watch in force, and nothing else. Two steps: fill in, then read
 * the before and after and tick to confirm. Any later edit takes the preview away again. No
 * notification is sent by this form's action.
 */
export function ReasonCorrection({
  alertId,
  current,
  generated,
  publicNow,
  action,
}: {
  alertId: string;
  /** The stored reasons, exactly as read: sent back so a stale screen cannot overwrite. */
  current: { th: string; ms: string; en: string };
  /** Residents read a generated gauge sentence, so the stored words are not the public ones. */
  generated: boolean;
  /** That sentence as worded in the screen's language, when the public answer was read. */
  publicNow?: ReactNode;
  action: (form: FormData) => void | Promise<void>;
}) {
  const t = useTranslations("alertConsole.reasonFix");
  const [values, setValues] = useState<Correction>({
    reasonTh: current.th,
    reasonMs: current.ms,
    reasonEn: current.en,
    sourceName: "",
    sourceUrl: "",
    justification: "",
  });
  const [preview, setPreview] = useState<Correction | null>(null);
  const [invalid, setInvalid] = useState<CorrectionField[]>([]);
  const [unchanged, setUnchanged] = useState(false);

  const change = (field: CorrectionField, value: string) => {
    setValues((v) => ({ ...v, [field]: value }));
    setPreview(null);
    setInvalid([]);
    setUnchanged(false);
  };

  const review = () => {
    const checked = checkCorrection(values);
    const same =
      checked.ok && REASON_LOCALES.every((l) => checked.value[REASON_FIELD[l]] === current[l]);
    setInvalid(checked.ok ? [] : checked.fields);
    setUnchanged(same);
    setPreview(checked.ok && !same ? checked.value : null);
  };

  return (
    <form action={action} className="flex flex-col gap-3 pt-2" data-reason-fix={alertId}>
      <p className={notice}>{t("scope")}</p>
      {generated && <p className={notice}>{t("automatic")}</p>}
      <input type="hidden" name="alert" value={alertId} />
      <input type="hidden" name="expectedTh" value={current.th} />
      <input type="hidden" name="expectedMs" value={current.ms} />
      <input type="hidden" name="expectedEn" value={current.en} />
      <p className={hint}>{t("wording")}</p>
      {CORRECTION_FIELDS.map((field) => {
        const id = `${field}-${alertId}`;
        const props = {
          id,
          name: field,
          value: values[field],
          required: true,
          maxLength: CORRECTION_LIMITS[field][1],
          className: input,
          "aria-invalid": invalid.includes(field),
        };
        return (
          <div key={field} className="flex flex-col gap-1">
            <label htmlFor={id} className={label}>
              {t(`field.${field}`)}
            </label>
            {field === "sourceName" || field === "sourceUrl" ? (
              <input
                {...props}
                type={field === "sourceUrl" ? "url" : "text"}
                onChange={(e) => change(field, e.target.value)}
              />
            ) : (
              <textarea
                {...props}
                rows={3}
                lang={
                  { reasonTh: "th", reasonMs: "ms", reasonEn: "en", justification: undefined }[
                    field
                  ]
                }
                onChange={(e) => change(field, e.target.value)}
              />
            )}
            {invalid.includes(field) && (
              <p role="alert" className={errorNotice}>
                {t("invalid", {
                  min: CORRECTION_LIMITS[field][0],
                  max: CORRECTION_LIMITS[field][1],
                })}
              </p>
            )}
          </div>
        );
      })}
      <p className={hint}>{t("private")}</p>
      {unchanged && (
        <p role="alert" className={errorNotice}>
          {t("unchanged")}
        </p>
      )}
      <button type="button" className={buttonSecondary} onClick={review} data-reason-preview="true">
        {t("preview")}
      </button>
      {preview && (
        <section className="flex flex-col gap-3" data-reason-review="true">
          <p className={notice} data-public-effect="true">
            {t("publicEffect")}
          </p>
          {generated && publicNow && (
            <div className={notice} data-public-now="true">
              <p className={hint}>{t("publicNow")}</p>
              <p>{publicNow}</p>
            </div>
          )}
          {REASON_LOCALES.map((l) => (
            <div key={l} className={notice} data-reason-compare={l}>
              <h4 className="font-bold">{t(`field.${REASON_FIELD[l]}`)}</h4>
              <p className={hint}>{t(generated ? "beforeHidden" : "before")}</p>
              <p lang={l} data-before="true">
                {current[l] || t("none")}
              </p>
              <p className={hint}>{t("after")}</p>
              <p lang={l} data-after="true" className="font-medium">
                {preview[REASON_FIELD[l]]}
              </p>
            </div>
          ))}
          <p className="break-all">
            {preview.sourceName} · {preview.sourceUrl}
          </p>
          <p>{preview.justification}</p>
          <label className={checkRow}>
            <input type="checkbox" name="confirm" value="yes" required className={checkBox} />
            <span>{t("confirm")}</span>
          </label>
          <button type="submit" className={buttonSecondary} data-reason-save="true">
            {t("save")}
          </button>
        </section>
      )}
    </form>
  );
}
