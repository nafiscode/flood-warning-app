/** Pure review candidate. Always shadow; never calls or modifies a publication path. */
export type Reading = { at: number; levelM: number };
export type Policy = {
  reviewed: boolean;
  calibrationRef: string;
  riseMPerHour: number;
  maxAgeMs: number;
  minSpanMs: number;
  maxSpanMs: number;
};
export type Connection = {
  upstream: string;
  downstream: string;
  riverId: string;
  direction: "downstream";
  reviewed: boolean;
  evidenceRef: string;
};
export type Coverage = {
  sourceGauge: string;
  riverId: string;
  reviewed: boolean;
  geometryRef: string;
  codes: string[];
  unresolved: string[];
};
export type Input = {
  now: number;
  gauge: string;
  riverId: string;
  automatic: boolean;
  flood: boolean;
  inForce: boolean;
  drill: boolean;
  criticalAssessment: "critical" | "noncritical" | "unknown";
  authorityWarning: boolean;
  manual: boolean;
  imminentHazard: boolean;
  upstreamReadings: Reading[];
  policy?: Policy;
  links: Connection[];
  downstreamReadings: Record<string, Reading[]>;
  coverage?: Coverage;
  baselineCodes: string[];
};
export type Status =
  "existing-path-unchanged" | "urgent-review" | "admin-review" | "shadow-public-eligible";
const finite = (v: number) => Number.isFinite(v);
const nonblank = (v: string) => typeof v === "string" && v.trim().length > 0;
function validPolicy(p: Policy | undefined): p is Policy {
  return (
    !!p &&
    p.reviewed === true &&
    nonblank(p.calibrationRef) &&
    [p.riseMPerHour, p.maxAgeMs, p.minSpanMs, p.maxSpanMs].every((v) => finite(v) && v > 0) &&
    p.maxSpanMs >= p.minSpanMs
  );
}
function trend(rows: Reading[], p: Policy, now: number) {
  const data = rows
    .filter((r) => finite(r.at) && finite(r.levelM) && r.at <= now)
    .sort((a, b) => b.at - a.at);
  const last = data[0];
  const latestAt = last?.at ?? null;
  if (data.some((r, i) => i > 0 && r.at === data[i - 1]!.at && r.levelM !== data[i - 1]!.levelM))
    return { latestAt, riseMPerHour: null, state: "conflicting" };
  if (!last || now - last.at > p.maxAgeMs)
    return { latestAt, riseMPerHour: null, state: "missing-or-stale" };
  const prior = data.find((r) => last.at - r.at >= p.minSpanMs && last.at - r.at <= p.maxSpanMs);
  if (!prior) return { latestAt, riseMPerHour: null, state: "insufficient-history" };
  const rate = ((last.levelM - prior.levelM) * 3600000) / (last.at - prior.at);
  return finite(rate)
    ? {
        latestAt,
        riseMPerHour: rate,
        state: rate >= p.riseMPerHour ? "corroborating" : "not-corroborating",
      }
    : { latestAt, riseMPerHour: null, state: "invalid-rate" };
}
export function evaluateDownstreamShadow(i: Input) {
  const evidence: {
    gauge: string;
    latestAt: number | null;
    riseMPerHour: number | null;
    state: string;
  }[] = [];
  const finish = (status: Status, reason: string, reviewedCoverage: string[] = []) => ({
    status,
    reason,
    reviewedCoverage,
    retainedBaseline: [...new Set(i.baselineCodes)],
    downstreamEvidence: evidence,
    residentDispatch: false as const,
    adminDispatch: false as const,
  });
  if (i.manual || i.authorityWarning || i.imminentHazard || i.criticalAssessment === "critical")
    return finish("existing-path-unchanged", "critical/manual/authority bypass");
  if (!i.automatic || !i.flood || !i.inForce || i.drill)
    return finish("existing-path-unchanged", "outside routine scope");
  if (i.criticalAssessment !== "noncritical")
    return finish("urgent-review", "critical status unknown");
  if (!validPolicy(i.policy)) return finish("urgent-review", "calibrated rate unavailable");
  const p = i.policy,
    up = trend(i.upstreamReadings, p, i.now);
  if (up.state !== "corroborating" && up.state !== "not-corroborating")
    return finish("urgent-review", "upstream evidence incomplete");
  if (up.state !== "corroborating")
    return finish("admin-review", "upstream rise not corroborated; delayed effects possible");
  const ids = [
    ...new Set(
      i.links
        .filter(
          (l) =>
            l.upstream === i.gauge &&
            l.riverId === i.riverId &&
            l.direction === "downstream" &&
            l.reviewed === true &&
            nonblank(l.evidenceRef) &&
            l.downstream !== i.gauge &&
            nonblank(l.downstream),
        )
        .map((l) => l.downstream),
    ),
  ];
  if (!ids.length) return finish("urgent-review", "verified downstream mapping unavailable");
  evidence.push(
    ...ids.map((gauge) => ({ gauge, ...trend(i.downstreamReadings[gauge] ?? [], p, i.now) })),
  );
  if (evidence.some((e) => e.state !== "corroborating" && e.state !== "not-corroborating"))
    return finish("urgent-review", "downstream data incomplete; lag possible");
  if (!evidence.some((e) => e.state === "corroborating"))
    return finish("admin-review", "downstream rise not corroborated yet; delayed effects possible");
  const c = i.coverage;
  if (
    !c ||
    !c.reviewed ||
    c.sourceGauge !== i.gauge ||
    c.riverId !== i.riverId ||
    !nonblank(c.geometryRef) ||
    c.unresolved.length ||
    !c.codes.length ||
    c.codes.some((code) => !/^\d{6}$/.test(code) || !i.baselineCodes.includes(code))
  )
    return finish("urgent-review", "connected downstream geometry unreviewed");
  return finish("shadow-public-eligible", "downstream trend and reviewed geometry", [
    ...new Set(c.codes),
  ]);
}
