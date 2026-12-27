// The few charts App insights draws, in plain HTML and CSS (no chart library,
// nothing the page's content policy would refuse): bars by day, alone or
// stacked, a small strip of days for a table row, and a list of shares. Each
// says its numbers on hover, and carries a table a screen reader can read.
import { useState, type ReactNode } from "react";
import { cls } from "../../util";
import { dayText } from "./format";

/** The app's own mark: eight dots in a ring and two eyes. */
export function X0Mark({ size = 28 }: { size?: number }) {
  const dots: [number, number, number][] = [[17, 4, 2], [26, 7, 2], [30, 16, 2], [27, 25, 2], [17, 30, 2], [7, 25, 2], [4, 16, 2], [8, 7, 2], [13, 15, 2.6], [21, 15, 2.6]];
  return <svg width={size} height={size} viewBox="0 0 34 34" fill="currentColor" aria-hidden>{dots.map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} />)}</svg>;
}

/**
 * A status said by a shape, as the app says it, never by a colour: needs a look is a filled dot, fine is a hollow ring,
 * on its way out is a dashed ring, gone or failed is a small X.
 */
export type MarkKind = "needs" | "done" | "waiting" | "failed";
export function Mark({ kind, size = 8 }: { kind: MarkKind; size?: number }) {
  return (
    <svg className="ins-mark" width={size} height={size} viewBox="0 0 8 8" fill="none" stroke="currentColor" aria-hidden>
      {kind === "needs" ? <circle cx="4" cy="4" r="4" fill="currentColor" stroke="none" />
        : kind === "done" ? <circle cx="4" cy="4" r="3.25" strokeWidth="1.5" />
        : kind === "waiting" ? <circle cx="4" cy="4" r="3.25" strokeWidth="1.5" strokeDasharray="1.7 1.7" />
        : <path d="M1 1l6 6M7 1L1 7" strokeWidth="1.6" strokeLinecap="round" />}
    </svg>
  );
}

/** The colour a part of the app wears: its bot's own. Anything that is no bot's stays ink. */
export function partColor(key: string): string | undefined {
  const k = key.replace(/^f:/, "");
  const bot = ({ xode: "code", talk: "talk", ask: "talk", keybot: "keybot", plan: "plan", code: "code", travel: "travel", oracle: "oracle", cinema: "cinema", watch: "cinema",
    mail: "mail", meet: "meet", lingo: "lingo", bots: "bots" } as Record<string, string>)[k];
  return bot ? `var(--bot-${bot})` : undefined;
}

/** Which colour a series wears: ink, one bot's colour and a grey for telling parts apart, and two for answered and not. */
export type Tone = 1 | 2 | 3 | "ok" | "bad" | "quiet";
export type Series = { label: string; tone: Tone };

/** The next round number up: 1, 2 or 5 times a power of ten. */
export function niceMax(v: number): number {
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

export function Legend({ series }: { series: Series[] }) {
  return (
    <div className="ins-legend">
      {series.map((s) => <span key={s.label}><i className={`ins-swatch ins-tone-${s.tone}`} />{s.label}</span>)}
    </div>
  );
}

/**
 * A bar a day, oldest first. With more than one series the bars stack and a legend says which is which; hovering a day
 * (or moving to it with the arrow keys) shows that day's numbers.
 */
export function DayBars({ days, series, format, height = 150, label }: {
  days: { day: string; values: number[] }[]; series: Series[]; format: (v: number) => string; height?: number; label: string;
}) {
  const [at, setAt] = useState<number | null>(null);
  const totals = days.map((d) => d.values.reduce((a, b) => a + b, 0));
  const top = niceMax(Math.max(0, ...totals));
  const empty = totals.every((t) => t === 0);
  const shown = at !== null ? days[at] : null;
  const ticks = days.length <= 1 ? [0] : [0, Math.floor((days.length - 1) / 2), days.length - 1];
  return (
    <figure className="ins-chart" aria-label={label}>
      {series.length > 1 && <Legend series={series} />}
      <div className="ins-plot" style={{ height }} onMouseLeave={() => setAt(null)}>
        <div className="ins-grid" aria-hidden>
          <span><em>{format(top)}</em></span>
          <span><em>{format(top / 2)}</em></span>
          <span />
        </div>
        <div className="ins-cols" role="group" aria-label={label}>
          {days.map((d, i) => (
            <button key={d.day} type="button" className={cls("ins-col", at === i && "is-on")} aria-label={`${dayText(d.day)}: ${series.map((s, k) => `${s.label} ${format(d.values[k] ?? 0)}`).join(", ")}`}
              onMouseEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)}
              onKeyDown={(e) => {
                const to = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : -1;
                if (to >= 0 && to < days.length) { e.preventDefault(); (e.currentTarget.parentElement?.children[to] as HTMLElement | undefined)?.focus(); }
              }}>
              <span className="ins-stack">
                {d.values.map((v, k) => v > 0 && (
                  <i key={k} className={`ins-seg ins-tone-${series[k]!.tone}`} style={{ height: `${(100 * v) / top}%` }} />
                ))}
              </span>
            </button>
          ))}
        </div>
        {empty && <div className="ins-plot-none">Nothing in these days.</div>}
        {shown && at !== null && (
          <div className={cls("ins-tip", at > days.length / 2 && "is-left")} style={{ left: `${((at + 0.5) / days.length) * 100}%` }} role="status">
            <b>{dayText(shown.day)}</b>
            {series.map((s, k) => (
              <span key={s.label}>{series.length > 1 && <i className={`ins-swatch ins-tone-${s.tone}`} />}{series.length > 1 ? s.label : ""}<em>{format(shown.values[k] ?? 0)}</em></span>
            ))}
            {series.length > 1 && <span className="ins-tip-total">Together<em>{format(totals[at] ?? 0)}</em></span>}
          </div>
        )}
      </div>
      <div className="ins-axis" aria-hidden>
        {ticks.map((i, k) => <span key={i} style={{ left: `${((i + 0.5) / days.length) * 100}%` }} className={k === 0 ? "is-first" : k === ticks.length - 1 ? "is-last" : ""}>{dayText(days[i]!.day)}</span>)}
      </div>
      <div className="ins-sr"><table>
        <caption>{label}</caption>
        <thead><tr><th>Day</th>{series.map((s) => <th key={s.label}>{s.label}</th>)}</tr></thead>
        <tbody>{days.map((d) => <tr key={d.day}><td>{d.day}</td>{series.map((s, k) => <td key={s.label}>{format(d.values[k] ?? 0)}</td>)}</tr>)}</tbody>
      </table></div>
    </figure>
  );
}

/** A strip of days for a table row: what was answered, and on top of it what was not. */
export function Strip({ days, label }: { days: { day: string; ok: number; failed: number }[]; label: string }) {
  const top = Math.max(1, ...days.map((d) => d.ok + d.failed));
  return (
    <span className="ins-strip" role="img" aria-label={label}>
      {days.map((d) => (
        <span key={d.day} title={`${dayText(d.day)}: ${d.ok} answered${d.failed ? `, ${d.failed} not` : ""}`}>
          {d.failed > 0 && <i className="ins-tone-bad" style={{ height: `${Math.max(12, (100 * d.failed) / top)}%` }} />}
          {d.ok > 0 && <i className="ins-tone-quiet" style={{ height: `${Math.max(8, (100 * d.ok) / top)}%` }} />}
        </span>
      ))}
    </span>
  );
}

/** A list of shares, biggest first: a name, a bar as long as its share of the biggest, and its number. */
export function Shares({ rows, format, empty = "Nothing yet.", tone = 1 }: {
  rows: { key: string; label: ReactNode; value: number; note?: ReactNode; href?: string; onClick?: (e: React.MouseEvent) => void; color?: string }[];
  format: (v: number) => string; empty?: string; tone?: Tone;
}) {
  const top = Math.max(0, ...rows.map((r) => r.value));
  if (!rows.length) return <p className="ins-none">{empty}</p>;
  return (
    <ul className="ins-shares">
      {rows.map((r) => {
        const inner = (
          <>
            <span className="ins-share-name">{r.label}{r.note && <small>{r.note}</small>}</span>
            <span className="ins-share-bar"><i className={`ins-tone-${tone}`} style={{ width: `${top > 0 ? Math.max(r.value > 0 ? 2 : 0, (100 * r.value) / top) : 0}%`, ...(r.color ? { background: r.color } : {}) }} /></span>
            <span className="ins-share-value">{format(r.value)}</span>
          </>
        );
        return <li key={r.key}>{r.href ? <a href={r.href} onClick={r.onClick}>{inner}</a> : <div>{inner}</div>}</li>;
      })}
    </ul>
  );
}

/** One headline number with what it is and a line under it. */
export function Stat({ value, label, note, tone }: { value: ReactNode; label: ReactNode; note?: ReactNode; tone?: "bad" | "warn" }) {
  return (
    <div className={cls("ins-stat", tone && `is-${tone}`)}>
      <span className="ins-stat-label">{label}</span>
      <b>{value}</b>
      {note && <span className="ins-stat-note">{note}</span>}
    </div>
  );
}
