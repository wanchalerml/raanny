// Charts drawn as plain SVG on the server: no chart library, no script, no inline style (the CSP is nonce-only for
// styles, FR-R50), only SVG attributes. Colours come from the Aurora theme in globals.css.

/** A 30-day area sparkline (one value per day, oldest first). */
export function Sparkline({ values, label, height = 72 }: { values: number[]; label: string; height?: number }) {
  const w = 300;
  const h = height;
  const max = Math.max(1, ...values);
  const step = values.length > 1 ? w / (values.length - 1) : w;
  const y = (v: number) => h - 6 - (v / max) * (h - 14);
  const pts = values.map((v, i) => `${(i * step).toFixed(1)},${y(v).toFixed(1)}`);
  const line = pts.length ? `M${pts.join(" L")}` : "";
  const area = pts.length ? `${line} L${w},${h} L0,${h} Z` : "";
  const last = values.length ? values[values.length - 1] : 0;
  const id = `spark-${label.replace(/[^a-z0-9]/gi, "").slice(0, 12) || "x"}`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="h-[72px] w-full" role="img" aria-label={label}>
      <defs>
        <linearGradient id={`${id}-f`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="#ff3d8b" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#ff6a1f" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${id}-s`} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0%" stopColor="#ff6a1f" />
          <stop offset="60%" stopColor="#ff3d8b" />
          <stop offset="100%" stopColor="#8b5cf6" />
        </linearGradient>
      </defs>
      {[0.33, 0.66].map((f) => <line key={f} x1="0" x2={w} y1={h * f} y2={h * f} className="chart-grid" strokeWidth="1" />)}
      {area && <path d={area} fill={`url(#${id}-f)`} />}
      {line && <path d={line} fill="none" stroke={`url(#${id}-s)`} strokeWidth="2.25" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
      {pts.length > 0 && <circle cx={w} cy={y(last)} r="3.5" fill="#fff" stroke="#ff3d8b" strokeWidth="2" vectorEffect="non-scaling-stroke" />}
    </svg>
  );
}

/** Horizontal funnel: each step as a bar relative to the first, with the step-to-step conversion. */
export function Funnel({ steps }: { steps: { label: string; value: number; hint?: string }[] }) {
  const top = Math.max(1, steps[0]?.value ?? 0);
  return (
    <ol className="flex flex-col gap-3">
      {steps.map((s, i) => {
        const pct = Math.max(0, Math.min(100, (s.value / top) * 100));
        const prev = i > 0 ? steps[i - 1].value : null;
        const conv = prev ? `${((s.value / prev) * 100).toFixed(prev && s.value / prev < 0.1 ? 1 : 0)}%` : null;
        return (
          <li key={s.label}>
            <div className="flex items-baseline justify-between text-sm">
              <span className="text-slate-700">{s.label}</span>
              <span className="tabular-nums">
                <b className="text-slate-900">{s.value.toLocaleString("th-TH")}</b>
                {conv && <span className="ml-2 text-xs text-slate-500">{conv} จากขั้นก่อน</span>}
              </span>
            </div>
            <svg viewBox="0 0 100 8" preserveAspectRatio="none" className="mt-1.5 h-2 w-full" aria-hidden>
              <defs>
                <linearGradient id={`fun-${i}`} x1="0" x2="1">
                  <stop offset="0%" stopColor="#ff6a1f" />
                  <stop offset="100%" stopColor={i % 2 ? "#8b5cf6" : "#ff3d8b"} />
                </linearGradient>
              </defs>
              <rect x="0" y="0" width="100" height="8" rx="4" className="funnel-track" />
              <rect x="0" y="0" width={pct.toFixed(2)} height="8" rx="4" fill={`url(#fun-${i})`} />
            </svg>
            {s.hint && <p className="mt-1 text-xs text-slate-500">{s.hint}</p>}
          </li>
        );
      })}
    </ol>
  );
}

/** Thin progress ring (0–1), e.g. how close the waiting pool is to the 1,000 baht close. */
export function Ring({ value, size = 64, label }: { value: number; size?: number; label: string }) {
  const r = 26;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, value));
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} role="img" aria-label={label}>
      <defs>
        <linearGradient id="ring-g" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0%" stopColor="#ff6a1f" />
          <stop offset="100%" stopColor="#8b5cf6" />
        </linearGradient>
      </defs>
      <circle cx="32" cy="32" r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="6" />
      <circle cx="32" cy="32" r={r} fill="none" stroke="url(#ring-g)" strokeWidth="6" strokeLinecap="round"
        strokeDasharray={`${(v * c).toFixed(2)} ${c.toFixed(2)}`} transform="rotate(-90 32 32)" />
      <text x="32" y="36" textAnchor="middle" fontSize="13" fontWeight="700" fill="#f5f5fb">{Math.round(v * 100)}%</text>
    </svg>
  );
}

/** One value per day from `from` to `to` (inclusive), 0 where there is no row. */
export function dailySeries(rows: { day: string; value: number }[], from: string, to: string): number[] {
  const byDay = new Map<string, number>();
  for (const r of rows) byDay.set(r.day, (byDay.get(r.day) ?? 0) + r.value);
  const out: number[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`), end = Date.parse(`${to}T00:00:00Z`); t <= end; t += 86_400_000) {
    out.push(byDay.get(new Date(t).toISOString().slice(0, 10)) ?? 0);
  }
  return out;
}
