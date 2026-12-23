import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Filter,
  Lightbulb,
  RefreshCw,
  ShieldAlert,
  Terminal,
  X,
} from 'lucide-react';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000';

interface EngineeringInsight {
  id: string;
  rule_id: string;
  title: string;
  severity: 'critical' | 'warning' | 'info';
  status: 'ongoing' | 'resolved';
  acknowledged: boolean;
  dismissed: boolean;
  affected_component: string;
  observed_summary: string;
  supporting_metrics: Record<string, unknown>;
  possible_explanations: string[];
  recommended_investigation_steps: string[];
  first_seen_ts: number;
  last_updated_ts: number;
}

interface SystemEventItem {
  event_id: string;
  ts: string;
  component: string;
  robot_id: string;
  severity: string;
  category: string;
  event_type: string;
  message: string;
}

const SEV_STYLE: Record<string, string> = {
  critical: 'border-rose-500/40 bg-rose-500/12 text-rose-700 dark:text-rose-300',
  warning: 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300',
  info: 'border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-300',
};

export const InsightsEventsPanel: React.FC = () => {
  const [insights, setInsights] = useState<EngineeringInsight[]>([]);
  const [events, setEvents] = useState<SystemEventItem[]>([]);
  const [eventsSource, setEventsSource] = useState<string>('clickhouse');
  const [totalEvents, setTotalEvents] = useState<number>(0);

  // Event filters
  const [timeRange, setTimeRange] = useState<number>(3600);
  const [robotFilter, setRobotFilter] = useState<string>('');
  const [componentFilter, setComponentFilter] = useState<string>('');
  const [severityFilter, setSeverityFilter] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');

  const fetchData = useCallback(async () => {
    const params = new URLSearchParams({
      time_range: String(timeRange),
      limit: '100',
    });
    if (robotFilter.trim()) params.set('robot_id', robotFilter.trim());
    if (componentFilter) params.set('component', componentFilter);
    if (severityFilter) params.set('severity', severityFilter);
    if (categoryFilter) params.set('category', categoryFilter);

    try {
      const [iRes, eRes] = await Promise.all([
        fetch(`${API_BASE}/api/analytics/insights`, { signal: AbortSignal.timeout(3000) }),
        fetch(`${API_BASE}/api/analytics/events?${params.toString()}`, {
          signal: AbortSignal.timeout(3000),
        }),
      ]);
      if (iRes.ok) {
        const iJson = await iRes.json();
        setInsights(iJson.insights ?? []);
      }
      if (eRes.ok) {
        const eJson = await eRes.json();
        setEvents(eJson.events ?? []);
        setEventsSource(eJson.source ?? 'clickhouse');
        setTotalEvents(eJson.total ?? 0);
      }
    } catch {
      // keep previous state
    }
  }, [timeRange, robotFilter, componentFilter, severityFilter, categoryFilter]);

  useEffect(() => {
    void fetchData();
    const id = window.setInterval(() => void fetchData(), 3500);
    return () => window.clearInterval(id);
  }, [fetchData]);

  const handleAck = async (id: string) => {
    await fetch(`${API_BASE}/api/analytics/insights/${encodeURIComponent(id)}/acknowledge`, {
      method: 'POST',
    });
    void fetchData();
  };

  const handleDismiss = async (id: string) => {
    await fetch(`${API_BASE}/api/analytics/insights/${encodeURIComponent(id)}/dismiss`, {
      method: 'POST',
    });
    void fetchData();
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--kg-text)]">
            <Lightbulb className="h-4 w-4 text-[var(--kg-sky)]" />
            Explainable Engineering Insights &amp; Unified Event Timeline
          </h2>
          <p className="mt-0.5 text-xs text-[var(--kg-sub)]">
            Deterministic rule-based diagnostics with supporting evidence, explicit hypotheses, and ClickHouse event correlation.
          </p>
        </div>
        <button
          onClick={() => void fetchData()}
          className="kg-btn flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--kg-sky-rim)] bg-[var(--kg-sky-soft)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--kg-sky)]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </button>
      </div>

      {/* Top Section: Active & Resolved Engineering Insights */}
      <section className="space-y-3">
        <div className="flex items-center justify-between text-xs font-semibold text-[var(--kg-text)]">
          <span className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-[var(--kg-warn)]" />
            Rule-Based Insights ({insights.length})
          </span>
          <span className="font-mono text-[10px] font-normal text-[var(--kg-muted)]">
            Explanations are framed as engineering hypotheses, never confirmed root causes
          </span>
        </div>

        {insights.length === 0 ? (
          <div className="kg-card flex items-center gap-3 rounded-2xl p-5 text-xs">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-[var(--kg-ok)]" />
            <div>
              <div className="font-semibold text-[var(--kg-text)]">
                No active communication anomalies detected
              </div>
              <div className="mt-0.5 text-[var(--kg-sub)]">
                All 5 deterministic rules (isolated robot degradation, shared network bottleneck, pipeline lag, reconnection flapping, ingestion stall) are currently clear.
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
            {insights.map((ins) => (
              <article key={ins.id} className="kg-card flex flex-col gap-3 rounded-2xl p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-full border px-2 py-[1px] font-mono text-[9.5px] font-semibold uppercase ${
                          SEV_STYLE[ins.severity] ?? SEV_STYLE.info
                        }`}
                      >
                        {ins.severity}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-[1px] font-mono text-[9.5px] font-semibold uppercase ${
                          ins.status === 'ongoing'
                            ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                            : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        {ins.status}
                      </span>
                      <span className="font-mono text-[10px] text-[var(--kg-sky)]">
                        {ins.affected_component}
                      </span>
                    </div>
                    <h3 className="text-xs font-semibold text-[var(--kg-text)]">{ins.title}</h3>
                  </div>

                  <div className="flex items-center gap-1">
                    {!ins.acknowledged && (
                      <button
                        onClick={() => void handleAck(ins.id)}
                        title="Acknowledge insight"
                        className="kg-btn flex cursor-pointer items-center gap-1 rounded-md border border-[var(--kg-border)] bg-[var(--kg-glass-solid)] px-2 py-1 text-[10px] font-medium text-[var(--kg-sub)] hover:text-[var(--kg-text)]"
                      >
                        <Check className="h-3 w-3" /> Ack
                      </button>
                    )}
                    <button
                      onClick={() => void handleDismiss(ins.id)}
                      title="Dismiss insight"
                      className="kg-btn cursor-pointer rounded-md p-1 text-[var(--kg-muted)] hover:text-[var(--kg-text)]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <p className="text-xs leading-relaxed text-[var(--kg-sub)]">
                  {ins.observed_summary}
                </p>

                {/* Supporting Evidence */}
                <div className="kg-well rounded-xl p-2.5 font-mono text-[10px] tabular-nums">
                  <div className="mb-1 text-[9px] font-semibold uppercase text-[var(--kg-muted)]">
                    Supporting Measured Evidence
                  </div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                    {Object.entries(ins.supporting_metrics).map(([k, v]) => (
                      <div key={k} className="flex justify-between gap-2">
                        <span className="truncate text-[var(--kg-muted)]">{k}</span>
                        <span className="truncate font-semibold text-[var(--kg-text)]">
                          {v == null ? 'Unavailable' : typeof v === 'object' ? JSON.stringify(v) : String(v)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2.5 text-[11px] sm:grid-cols-2">
                  <div className="kg-well rounded-xl p-2.5">
                    <div className="mb-1 font-mono text-[9.5px] font-semibold uppercase text-[var(--kg-warn)]">
                      Possible Explanations
                    </div>
                    <ul className="list-disc space-y-1 pl-4 text-[var(--kg-sub)]">
                      {ins.possible_explanations.map((exp, idx) => (
                        <li key={idx}>{exp}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="kg-well rounded-xl p-2.5">
                    <div className="mb-1 font-mono text-[9.5px] font-semibold uppercase text-[var(--kg-sky)]">
                      Investigation Steps
                    </div>
                    <ol className="list-decimal space-y-1 pl-4 text-[var(--kg-sub)]">
                      {ins.recommended_investigation_steps.map((step, idx) => (
                        <li key={idx}>{step}</li>
                      ))}
                    </ol>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Bottom Section: Unified Filterable Event Timeline */}
      <section className="kg-card space-y-3 rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--kg-text)]">
            <Terminal className="h-3.5 w-3.5 text-[var(--kg-sky)]" />
            <span>Unified System Event Timeline</span>
            <span className="rounded bg-[var(--kg-glass-solid)] px-1.5 py-0.5 font-mono text-[9.5px] text-[var(--kg-muted)]">
              {totalEvents} total · {eventsSource}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10.5px]">
            <Filter className="h-3.5 w-3.5 text-[var(--kg-muted)]" />
            <select
              value={timeRange}
              onChange={(e) => setTimeRange(Number(e.target.value))}
              className="rounded-lg border border-[var(--kg-border)] bg-[var(--kg-glass-solid)] px-2 py-1 text-[var(--kg-text)]"
            >
              <option value={900}>Last 15m</option>
              <option value={3600}>Last 1h</option>
              <option value={21600}>Last 6h</option>
              <option value={86400}>Last 24h</option>
            </select>
            <input
              type="text"
              value={robotFilter}
              onChange={(e) => setRobotFilter(e.target.value)}
              placeholder="robot_id..."
              className="w-28 rounded-lg border border-[var(--kg-border)] bg-[var(--kg-glass-solid)] px-2 py-1 text-[var(--kg-text)] placeholder-[var(--kg-muted)]"
            />
            <select
              value={componentFilter}
              onChange={(e) => setComponentFilter(e.target.value)}
              className="rounded-lg border border-[var(--kg-border)] bg-[var(--kg-glass-solid)] px-2 py-1 text-[var(--kg-text)]"
            >
              <option value="">All components</option>
              <option value="hardware_gateway">hardware_gateway</option>
              <option value="swarm_brain">swarm_brain</option>
              <option value="clickhouse">clickhouse</option>
            </select>
            <select
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value)}
              className="rounded-lg border border-[var(--kg-border)] bg-[var(--kg-glass-solid)] px-2 py-1 text-[var(--kg-text)]"
            >
              <option value="">All severities</option>
              <option value="critical">critical</option>
              <option value="warning">warning</option>
              <option value="info">info</option>
            </select>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="rounded-lg border border-[var(--kg-border)] bg-[var(--kg-glass-solid)] px-2 py-1 text-[var(--kg-text)]"
            >
              <option value="">All categories</option>
              <option value="robot">robot</option>
              <option value="link">link</option>
              <option value="service">service</option>
              <option value="recording">recording</option>
            </select>
          </div>
        </div>

        <div className="kg-well max-h-[340px] overflow-y-auto rounded-xl">
          {events.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-[var(--kg-muted)]">
              <AlertTriangle className="h-4 w-4 opacity-60" />
              No events match the selected filters.
            </div>
          ) : (
            <table className="w-full text-left font-mono text-[10.5px] tabular-nums">
              <thead className="sticky top-0 bg-[var(--kg-glass-solid)]">
                <tr className="border-b border-[var(--kg-border)] text-[9.5px] uppercase text-[var(--kg-muted)]">
                  <th className="px-3 py-2">Time (UTC)</th>
                  <th className="px-2 py-2">Severity</th>
                  <th className="px-2 py-2">Component</th>
                  <th className="px-2 py-2">Robot</th>
                  <th className="px-2 py-2">Event</th>
                  <th className="px-3 py-2">Message</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--kg-border)]">
                {events.map((ev) => (
                  <tr key={ev.event_id}>
                    <td className="whitespace-nowrap px-3 py-1.5 text-[var(--kg-muted)]">
                      {ev.ts.slice(11, 19)}
                    </td>
                    <td className="px-2 py-1.5">
                      <span
                        className={`rounded-full border px-1.5 py-[1px] text-[9px] font-semibold uppercase ${
                          SEV_STYLE[ev.severity] ?? SEV_STYLE.info
                        }`}
                      >
                        {ev.severity}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-[var(--kg-sub)]">
                      {ev.component}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 font-semibold text-[var(--kg-sky)]">
                      {ev.robot_id || '—'}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-[var(--kg-text)]">
                      {ev.event_type}
                    </td>
                    <td className="px-3 py-1.5 font-sans text-[11px] text-[var(--kg-sub)]">
                      {ev.message}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
};
