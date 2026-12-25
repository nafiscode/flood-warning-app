/**
 * Correcting the reason of a flood Watch in force: the shapes and checks shared by the form and
 * the server action. The database function `admin_correct_alert_reason` checks everything again;
 * this file only lets the admin see a mistake before sending it.
 */
import { alertState, type AdminAlert } from "@/lib/alert-console";
import { isAutomaticGaugeAlert } from "@/lib/automatic-gauge-evidence";
import type { PublicAlert } from "@/lib/public-status";

export const REASON_LOCALES = ["th", "ms", "en"] as const;

/** Field name -> shortest and longest, in characters. The same numbers as the database. */
export const CORRECTION_LIMITS = {
  reasonTh: [10, 1000],
  reasonMs: [10, 1000],
  reasonEn: [10, 1000],
  sourceName: [3, 200],
  sourceUrl: [9, 500],
  justification: [10, 500],
} as const;

export type CorrectionField = keyof typeof CORRECTION_LIMITS;
export type Correction = Record<CorrectionField, string>;

export const CORRECTION_FIELDS = Object.keys(CORRECTION_LIMITS) as CorrectionField[];

export function canCorrectReason(
  a: Pick<AdminAlert, "hazard" | "level" | "drill" | "supersededBy" | "cancelledAt">,
): boolean {
  return a.hazard === "flood" && a.level === "watch" && !a.drill && alertState(a) === "inForce";
}

/**
 * Whether residents now read a generated gauge sentence instead of the stored reason. A reservoir's
 * automatic alert has no gauge and shows its stored reason. When the public answer could not be
 * read, any uncorrected automatic alert is treated as generated, so the screen warns rather than
 * presents the stored words as public.
 */
export function residentsSeeGeneratedReason(
  a: Pick<AdminAlert, "kind" | "messages">,
  shown?: PublicAlert,
): boolean {
  if (a.messages.reason_corrected_at) return false;
  return shown ? isAutomaticGaugeAlert(shown) : a.kind === "auto_alarm";
}

/** Plain text on one line: line breaks and runs of spaces become one space. */
const plain = (value: unknown) =>
  (typeof value === "string" ? value : "").replace(/\s+/g, " ").trim();

function httpsUrl(value: string): boolean {
  if (!/^https:\/\/[^/?#@\s]+([/?#]\S*)?$/i.test(value)) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function checkCorrection(
  input: Partial<Record<CorrectionField, unknown>>,
): { ok: true; value: Correction } | { ok: false; fields: CorrectionField[] } {
  const value = Object.fromEntries(
    CORRECTION_FIELDS.map((f) => [f, plain(input[f])]),
  ) as Correction;
  const fields = CORRECTION_FIELDS.filter((f) => {
    const [min, max] = CORRECTION_LIMITS[f];
    const length = [...value[f]].length;
    if (length < min || length > max) return true;
    // Control characters that are not white space.
    if (/[\u0000-\u001f\u007f-\u009f]/.test(value[f])) return true;
    return f === "sourceUrl" && !httpsUrl(value[f]);
  });
  return fields.length ? { ok: false, fields } : { ok: true, value };
}
