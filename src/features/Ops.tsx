// Security counters, calls & push status, server logs.
import { Anchor, Button, Group, SegmentedControl, SimpleGrid, Switch, Table, Text, TextInput } from "@mantine/core";
import { type CSSProperties, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../components/Icon";
import { ApiErrorAlert, Card, Empty, Kpi, Loading, PageHeader, StatusChip, type Tone } from "../components/ui";
import { withQuery } from "../lib/api";
import { DASH, fmtDateTime, fmtFixed, fmtNum, fmtRelative, fmtTime } from "../lib/format";
import { useAdminQuery } from "../lib/hooks";
import type { CallFeedback, CallsStats, LogLevel, Logs as LogsT, SecurityStats, Stats } from "../lib/types";
import { Chart } from "../components/charts";

export function Security() {
  const { t } = useTranslation();
  const q = useAdminQuery<SecurityStats>("/v1/admin/security", 30_000);
  const s = q.data;
  const buckets = useMemo(() => Object.entries(s?.rate_limited ?? {}).sort((a, b) => b[1] - a[1]), [s]);
  const totalLimited = buckets.reduce((a, [, n]) => a + n, 0);
  const max = Math.max(1, ...buckets.map(([, n]) => n));
  return (
    <div className="page">
      <PageHeader
        title={t("nav.security")}
        subtitle={s?.since ? t("sec.since", { date: fmtDateTime(s.since), rel: fmtRelative(s.since) }) : t("sec.subtitle")}
        updatedAt={q.updatedAt}
        loading={q.loading}
        onRefresh={q.reload}
      />
      {q.error && <ApiErrorAlert error={q.error} onRetry={q.reload} />}
      {!s && !q.error && <Loading />}
      {s && (
        <>
          <SimpleGrid cols={{ base: 2, md: 3, xl: 5 }} spacing="md">
            <Kpi icon="lock" label={t("sec.failedLogins")} value={fmtNum(s.failed_auth_logins)} />
            <Kpi icon="key" label={t("sec.failedTotp")} value={fmtNum(s.failed_totp)} />
            <Kpi icon="shield" label={t("sec.failedAdmin")} value={fmtNum(s.failed_admin_auth)} tone={s.failed_admin_auth ? "warn" : "neutral"} hint={t("sec.failedAdminHint")} />
            <Kpi icon="cpu" label={t("sec.powRejected")} value={fmtNum(s.pow_rejected)} />
            <Kpi icon="clock" label={t("sec.rateLimited")} value={fmtNum(totalLimited)} />
          </SimpleGrid>
          <Card title={t("sec.buckets")} icon="clock">
            {buckets.length === 0 ? (
              <Empty text={t("sec.noBuckets")} icon="check" />
            ) : (
              <Table verticalSpacing="xs">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t("sec.bucket")}</Table.Th>
                    <Table.Th w="50%" />
                    <Table.Th ta="end">{t("sec.count")}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {buckets.map(([k, n]) => (
                    <Table.Tr key={k}>
                      <Table.Td className="mono">{k}</Table.Td>
                      <Table.Td>
                        <div className="bar">
                          <i style={{ width: `${(n / max) * 100}%` }} />
                        </div>
                      </Table.Td>
                      <Table.Td ta="end" fw={600}>
                        {fmtNum(n)}
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

const onTone = (v: boolean | null | undefined): Tone => (v === null || v === undefined ? "off" : v ? "ok" : "off");

export function Calls() {
  const { t } = useTranslation();
  const q = useAdminQuery<CallsStats>("/v1/admin/calls", 30_000);
  const stats = useAdminQuery<Stats>("/v1/admin/stats?days=30", 120_000);
  const feedback = useAdminQuery<CallFeedback>("/v1/admin/calls/feedback?days=30", 120_000);
  const reload = () => {
    q.reload();
    feedback.reload();
  };
  const c = q.data;
  const started = (stats.data?.days ?? []).map((d) => ({ date: d.date, value: d.calls_started ?? 0 }));
  const startedToday = started.length ? started[started.length - 1].value : null;
  // Newest first; only the days a server that counts call sessions has written.
  const who = (stats.data?.days ?? []).filter((d) => d.call_sessions != null).slice(-14).reverse();
  const accountsToday = who.length ? (who[0].call_accounts ?? 0) : null;
  // Of all pushes tried: the server counts as sent only those that went through.
  const pushFailed = c?.push_failures_24h ?? 0;
  const pushTried = (c?.pushes_sent_24h ?? 0) + pushFailed;
  const failRate = c && pushTried ? (pushFailed / pushTried) * 100 : null;
  return (
    <div className="page">
      <PageHeader title={t("nav.calls")} subtitle={t("calls.subtitle")} updatedAt={q.updatedAt} loading={q.loading} onRefresh={reload} />
      {q.error && <ApiErrorAlert error={q.error} onRetry={q.reload} />}
      {!c && !q.error && <Loading />}
      {c && (
        <>
          <Card title={t("calls.status")} icon="phone">
            <div className="chips">
              <StatusChip label={t("dash.turn")} tone={c.turn_enabled && !c.turn_urls_count ? "warn" : onTone(c.turn_enabled)} value={t("calls.urls", { n: fmtNum(c.turn_urls_count) })} />
              <StatusChip label={t("dash.push")} tone={onTone(c.push_enabled)} />
              <StatusChip label={t("dash.voip")} tone={onTone(c.voip_push_enabled)} />
            </div>
          </Card>
          <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }} spacing="md">
            <Kpi icon="phone" label={t("calls.started")} value={fmtNum(startedToday)} hint={t("calls.today")} />
            {accountsToday !== null && <Kpi icon="users" label={t("calls.accounts")} value={fmtNum(accountsToday)} hint={t("calls.today")} />}
            <Kpi icon="key" label={t("calls.turnCreds")} value={fmtNum(c.turn_credentials_issued_24h)} hint={t("calls.last24h")} />
            <Kpi icon="bell" label={t("calls.pushes")} value={fmtNum(c.pushes_sent_24h)} hint={t("calls.last24h")} />
            <Kpi
              icon="alert"
              label={t("calls.pushFailures")}
              value={fmtNum(c.push_failures_24h)}
              tone={failRate === null ? "neutral" : failRate > 5 ? "bad" : failRate > 1 ? "warn" : "ok"}
              hint={failRate === null ? t("calls.last24h") : t("calls.failRate", { pct: fmtNum(failRate, 1) })}
            />
          </SimpleGrid>
          {started.length > 0 && (
            <Card title={t("calls.startedChart")} icon="activity">
              <div className="chart-box">
                <div className="chart-head">
                  <span>{t("calls.startedNote")}</span>
                  <b>{fmtNum(started.reduce((a, d) => a + d.value, 0))}</b>
                </div>
                <Chart data={started} color="#e0567a" kind="bar" label={t("calls.started")} />
              </div>
            </Card>
          )}
          {who.length > 0 && (
            <Card title={t("calls.who")} icon="users">
              <Table className="stack" verticalSpacing="xs">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t("calls.day")}</Table.Th>
                    <Table.Th ta="end">{t("calls.started")}</Table.Th>
                    <Table.Th ta="end">{t("calls.sessions")}</Table.Th>
                    <Table.Th ta="end">{t("calls.accounts")}</Table.Th>
                    <Table.Th ta="end">{t("calls.top")}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {who.map((d) => {
                    const sessions = d.call_sessions ?? 0;
                    const top = d.call_sessions_top ?? 0;
                    return (
                      <Table.Tr key={d.date}>
                        <Table.Td>{d.date}</Table.Td>
                        <Table.Td ta="end">{fmtNum(d.calls_started ?? 0)}</Table.Td>
                        <Table.Td ta="end">{fmtNum(sessions)}</Table.Td>
                        <Table.Td ta="end" fw={600}>
                          {fmtNum(d.call_accounts ?? 0)}
                        </Table.Td>
                        <Table.Td ta="end">{sessions ? t("calls.topShare", { n: fmtNum(top), pct: fmtNum((top / sessions) * 100, 0) }) : DASH}</Table.Td>
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
              </Table>
              <Text size="xs" c="dimmed" mt="sm">
                {t("calls.whoNote")}
              </Text>
            </Card>
          )}
          {!c.turn_enabled && (
            <Card>
              <div className="hint-row">
                <Icon name="info" size={18} />
                <span>{t("calls.turnOff")}</span>
              </div>
            </Card>
          )}
          {/* A server that does not know the endpoint yet answers 404: no card. */}
          {feedback.error && feedback.error.status !== 404 && <ApiErrorAlert error={feedback.error} onRetry={feedback.reload} />}
          {feedback.data && (
            <Card title={t("calls.fb.title")} icon="smile">
              <CallQuality f={feedback.data} />
            </Card>
          )}
        </>
      )}
    </div>
  );
}

const STAR = "★";

/** Colour of a rating: low ones stand out. */
const starTone = (stars: number) => (stars <= 2 ? "var(--danger)" : stars === 3 ? "var(--muted)" : "var(--accent)");

/** What people answered when asked to rate a call: totals only, nothing about any one call. */
function CallQuality({ f }: { f: CallFeedback }) {
  const { t } = useTranslation();
  if (!f.total) return <Empty text={t("calls.fb.empty")} icon="smile" />;
  const rating = (v: number | null) => (v === null ? DASH : `${fmtFixed(v, 1)} ${STAR}`);
  const maxStars = Math.max(1, ...f.stars);
  const issues = f.issues.filter((i) => i.count > 0).sort((a, b) => b.count - a.count);
  const maxIssue = Math.max(1, ...issues.map((i) => i.count));
  return (
    <>
      <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="md" mb="md">
        <Kpi label={t("calls.fb.average")} value={rating(f.average)} hint={t("calls.fb.lastDays", { n: f.days })} />
        <Kpi label={t("calls.fb.ratings")} value={fmtNum(f.total)} hint={t("calls.fb.lastDays", { n: f.days })} />
        <Kpi icon="phone" label={t("calls.fb.audio")} value={rating(f.audio.average)} hint={t("calls.fb.ratingsN", { n: fmtNum(f.audio.total) })} />
        <Kpi icon="video" label={t("calls.fb.video")} value={rating(f.video.average)} hint={t("calls.fb.ratingsN", { n: fmtNum(f.video.total) })} />
      </SimpleGrid>
      <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="lg">
        <div className="chart-box">
          <div className="chart-head">
            <span>{t("calls.fb.distribution")}</span>
          </div>
          <Table verticalSpacing={6} withRowBorders={false}>
            <Table.Tbody>
              {[5, 4, 3, 2, 1].map((n) => {
                const count = f.stars[n - 1] ?? 0;
                return (
                  <Table.Tr key={n}>
                    <Table.Td w={56} style={{ whiteSpace: "nowrap" }} aria-label={t("calls.fb.starsN", { n })}>
                      {n} {STAR}
                    </Table.Td>
                    <Table.Td>
                      <div className="bar" style={{ "--tone": starTone(n) } as CSSProperties}>
                        <i style={{ width: `${(count / maxStars) * 100}%` }} />
                      </div>
                    </Table.Td>
                    <Table.Td ta="end" w={64} fw={600}>
                      {fmtNum(count)}
                    </Table.Td>
                    <Table.Td ta="end" w={64} c="dimmed">
                      {`${fmtNum((count / f.total) * 100, 0)}%`}
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </div>
        <div className="chart-box">
          <div className="chart-head">
            <span>{t("calls.fb.issues")}</span>
          </div>
          {issues.length === 0 ? (
            <Empty text={t("calls.fb.issuesEmpty")} icon="okcircle" />
          ) : (
            <Table verticalSpacing={6} withRowBorders={false}>
              <Table.Tbody>
                {issues.map((i) => (
                  <Table.Tr key={i.issue}>
                    <Table.Td w="42%">{t(`calls.fb.issue.${i.issue}`, { defaultValue: i.issue })}</Table.Td>
                    <Table.Td>
                      <div className="bar" style={{ "--tone": "var(--danger)" } as CSSProperties}>
                        <i style={{ width: `${(i.count / maxIssue) * 100}%` }} />
                      </div>
                    </Table.Td>
                    <Table.Td ta="end" w={64} fw={600}>
                      {fmtNum(i.count)}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </div>
        {f.systems.length > 0 && (
          <div className="chart-box">
            <div className="chart-head">
              <span>{t("calls.fb.bySystem")}</span>
            </div>
            <Table verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t("calls.fb.system")}</Table.Th>
                  <Table.Th ta="end">{t("calls.fb.ratings")}</Table.Th>
                  <Table.Th ta="end">{t("calls.fb.average")}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {f.systems.map((s) => (
                  <Table.Tr key={s.system}>
                    <Table.Td>{t(`acc.system.${s.system}`, { defaultValue: s.system })}</Table.Td>
                    <Table.Td ta="end">{fmtNum(s.total)}</Table.Td>
                    <Table.Td ta="end" fw={600}>
                      {rating(s.average)}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </div>
        )}
        {f.versions.length > 0 && (
          <div className="chart-box">
            <div className="chart-head">
              <span>{t("calls.fb.byVersion")}</span>
            </div>
            <Table verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t("calls.fb.system")}</Table.Th>
                  <Table.Th>{t("calls.fb.version")}</Table.Th>
                  <Table.Th ta="end">{t("calls.fb.ratings")}</Table.Th>
                  <Table.Th ta="end">{t("calls.fb.average")}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {f.versions.map((v) => (
                  <Table.Tr key={`${v.system} ${v.version}`}>
                    <Table.Td>{t(`acc.system.${v.system}`, { defaultValue: v.system })}</Table.Td>
                    <Table.Td className="mono">{v.version}</Table.Td>
                    <Table.Td ta="end">{fmtNum(v.total)}</Table.Td>
                    <Table.Td ta="end" fw={600}>
                      {rating(v.average)}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </div>
        )}
      </SimpleGrid>
      <div className="chart-box" style={{ marginTop: "var(--mantine-spacing-lg)" }}>
        <div className="chart-head">
          <span>{t("calls.fb.perDay")}</span>
          <b>{fmtNum(f.series.reduce((a, d) => a + d.total, 0))}</b>
        </div>
        <Chart data={f.series.map((d) => ({ date: d.date, value: d.total }))} kind="bar" label={t("calls.fb.perDay")} />
      </div>
      <Text size="xs" c="dimmed" mt="sm">
        {t("calls.fb.note")}
      </Text>
    </>
  );
}

const LOGS_CLEARED_KEY = "dialog-admin-logs-cleared";

export function Logs() {
  const { t } = useTranslation();
  const [level, setLevel] = useState<LogLevel>("warn");
  const [auto, setAuto] = useState(true);
  const [filter, setFilter] = useState("");
  // "Clear" hides what is on the screen now, on this computer only: the server keeps its
  // entries (other admins still see them), and whatever it logs from here on shows up.
  const [clearedAt, setClearedAt] = useState<number>(() => Number(localStorage.getItem(LOGS_CLEARED_KEY)) || 0);
  const q = useAdminQuery<LogsT>(withQuery("/v1/admin/logs", { level, limit: 500 }), auto ? 10_000 : null);
  const items = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const list = (q.data?.items ?? []).filter((l) => !clearedAt || Date.parse(l.ts) > clearedAt);
    return f ? list.filter((l) => `${l.target} ${l.message}`.toLowerCase().includes(f)) : list;
  }, [q.data, filter, clearedAt]);
  const clear = (at: number) => {
    if (at) localStorage.setItem(LOGS_CLEARED_KEY, String(at));
    else localStorage.removeItem(LOGS_CLEARED_KEY);
    setClearedAt(at);
  };

  return (
    <div className="page page-fill">
      <PageHeader title={t("nav.logs")} subtitle={t("logs.subtitle")} updatedAt={q.updatedAt} loading={q.loading} onRefresh={q.reload} />
      <Group gap="md" wrap="wrap">
        <SegmentedControl
          value={level}
          onChange={(v) => setLevel(v as LogLevel)}
          data={[
            { value: "warn", label: t("logs.warnUp") },
            { value: "error", label: t("logs.errorOnly") },
          ]}
        />
        <TextInput
          placeholder={t("logs.filter")}
          leftSection={<Icon name="search" size={16} />}
          value={filter}
          onChange={(e) => setFilter(e.currentTarget.value)}
          style={{ flex: 1, minWidth: 200 }}
        />
        <Switch label={t("logs.auto")} checked={auto} onChange={(e) => setAuto(e.currentTarget.checked)} />
        <Button
          variant="default"
          data-logs-clear
          disabled={items.length === 0}
          onClick={() => {
            // Up to the newest entry shown, or now: whichever is later (the clocks may differ).
            const newest = Math.max(0, ...(q.data?.items ?? []).map((l) => Date.parse(l.ts) || 0));
            clear(Math.max(Date.now(), newest));
          }}
        >
          {t("logs.clear")}
        </Button>
      </Group>
      {clearedAt > 0 && (
        <Text size="sm" c="dimmed" data-logs-cleared>
          {t("logs.clearedSince", { time: fmtDateTime(new Date(clearedAt).toISOString()) })}{" "}
          <Anchor component="button" type="button" size="sm" onClick={() => clear(0)}>
            {t("logs.showAll")}
          </Anchor>
        </Text>
      )}
      {q.error && <ApiErrorAlert error={q.error} onRetry={q.reload} />}
      {!q.data && !q.error && <Loading />}
      {q.data && items.length === 0 && <Empty text={filter ? t("logs.noMatch") : clearedAt ? t("logs.noneSince") : t("logs.none")} icon="list" />}
      {q.data && items.length > 0 && (
        <div className="logs card">
          {items.map((l, i) => (
            <div key={`${l.ts}-${i}`} className={`log-line lvl-${l.level.toLowerCase()}`}>
              <span className="log-ts" title={fmtDateTime(l.ts)}>
                {fmtTime(l.ts)}
              </span>
              <span className="log-lvl">{l.level.toUpperCase()}</span>
              <span className="log-target">{l.target}</span>
              <span className="log-msg">{l.message}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
