import { Button, Modal, Radio, SegmentedControl, SimpleGrid, Stack, Table, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { type CSSProperties, useState } from "react";
import { useTranslation } from "react-i18next";
import { Chart } from "../components/charts";
import { ApiErrorAlert, Card, Empty, Gauge, Kpi, Loading, PageHeader, StatusChip, type Tone } from "../components/ui";
import { DeletionReasons } from "./DeletionReasons";
import { ageMs, countryName, DASH, fmtBytes, fmtDateTime, fmtDay, fmtDuration, fmtNum, fmtRelative } from "../lib/format";
import { adminCall } from "../lib/api";
import { notifyError } from "../lib/errors";
import { useAdminQuery } from "../lib/hooks";
import { useSession } from "../lib/session";
import type { Countries, Groups, Overview, Platforms, PlatformStat, Retention, Stats, StatsDay } from "../lib/types";

const REFRESH_MS = 30_000;

function pct(part: number | null, total: number | null): number | null {
  if (part === null || total === null || total <= 0) return null;
  return (part / total) * 100;
}

function boolTone(v: boolean | null | undefined): Tone {
  return v === null || v === undefined ? "off" : v ? "ok" : "off";
}

export function Dashboard() {
  const { t } = useTranslation();
  const setPage = useSession((s) => s.setPage);
  const ov = useAdminQuery<Overview>("/v1/admin/overview", REFRESH_MS);
  const [days, setDays] = useState("30");
  const stats = useAdminQuery<Stats>(`/v1/admin/stats?days=${days}`, REFRESH_MS * 4);
  const countries = useAdminQuery<Countries>(`/v1/admin/countries?days=${days}`, REFRESH_MS * 4);
  const platforms = useAdminQuery<Platforms>(`/v1/admin/platforms?days=${days}`, REFRESH_MS * 4);
  const groups = useAdminQuery<Groups>(`/v1/admin/groups?days=${days}`, REFRESH_MS * 4);
  const retention = useAdminQuery<Retention>("/v1/admin/retention?weeks=12", REFRESH_MS * 20);
  const [reloads, setReloads] = useState(0);
  const o = ov.data;

  const reload = () => {
    setReloads((n) => n + 1);
    retention.reload();
    ov.reload();
    stats.reload();
    countries.reload();
    platforms.reload();
    groups.reload();
  };

  return (
    <div className="page">
      <PageHeader
        title={t("nav.dashboard")}
        subtitle={o?.server.name ? `${o.server.name} · ${t("dash.autoRefresh")}` : t("dash.autoRefresh")}
        updatedAt={ov.updatedAt}
        loading={ov.loading || stats.loading}
        onRefresh={reload}
      />
      {ov.error && <ApiErrorAlert error={ov.error} onRetry={reload} />}
      {!o && !ov.error && <Loading />}
      {o && <OverviewView o={o} onReports={() => setPage("moderation")} onPurged={reload} />}
      {o && (
        <Card
          title={t("dash.activity")}
          icon="activity"
          extra={
            <SegmentedControl
              size="xs"
              value={days}
              onChange={setDays}
              data={[
                { value: "7", label: t("dash.days", { n: 7 }) },
                { value: "30", label: t("dash.days", { n: 30 }) },
                { value: "90", label: t("dash.days", { n: 90 }) },
              ]}
            />
          }
        >
          {stats.error && <ApiErrorAlert error={stats.error} onRetry={stats.reload} />}
          {stats.data && <StatsCharts days={stats.data.days} />}
          {!stats.data && !stats.error && <Loading />}
          {/* A server that does not know the endpoint yet answers 404: nothing to show. */}
          {platforms.error && platforms.error.status !== 404 && <ApiErrorAlert error={platforms.error} onRetry={platforms.reload} />}
          {platforms.data && <PlatformsTable p={platforms.data} />}
        </Card>
      )}
      {o && <DeletionReasons refreshMs={REFRESH_MS * 4} version={reloads} />}
      {/* A server that does not know the endpoint yet answers 404: no card. */}
      {o && groups.error && groups.error.status !== 404 && <ApiErrorAlert error={groups.error} onRetry={groups.reload} />}
      {o && groups.data && (
        <Card title={t("dash.groups")} icon="users">
          <GroupsView g={groups.data} />
        </Card>
      )}
      {/* A server that does not know the endpoint yet answers 404: no card. */}
      {o && retention.error && retention.error.status !== 404 && <ApiErrorAlert error={retention.error} onRetry={retention.reload} />}
      {o && retention.data && (
        <Card title={t("dash.ret.title")} icon="user">
          <RetentionView r={retention.data} />
        </Card>
      )}
      {o && (
        <Card title={t("dash.countries", { n: days })} icon="users">
          {/* A server that does not know the endpoint yet answers 404: nothing to show. */}
          {countries.error && countries.error.status !== 404 && <ApiErrorAlert error={countries.error} onRetry={countries.reload} />}
          {countries.data && <CountriesTable c={countries.data} />}
          {!countries.data && !countries.error && <Loading />}
        </Card>
      )}
    </div>
  );
}

function CountriesTable({ c }: { c: Countries }) {
  const { t } = useTranslation();
  if (c.items.length === 0) return <Empty text={c.enabled ? t("dash.countriesEmpty") : t("dash.countriesOff")} icon="info" />;
  const max = Math.max(1, ...c.items.map((i) => i.active_days));
  const total = c.items.reduce((a, i) => a + i.active_days, 0);
  return (
    <>
      <Table className="stack" verticalSpacing="xs">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{t("dash.country")}</Table.Th>
            <Table.Th w="34%" />
            <Table.Th ta="end">{t("dash.share")}</Table.Th>
            <Table.Th ta="end">{t("dash.activeToday")}</Table.Th>
            <Table.Th ta="end">{t("dash.activeAvg")}</Table.Th>
            <Table.Th ta="end">{t("dash.newAccounts")}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {c.items.map((i) => (
            <Table.Tr key={i.country}>
              <Table.Td>{countryName(i.country, t("dash.countryUnknown"))}</Table.Td>
              <Table.Td>
                <div className="bar">
                  <i style={{ width: `${(i.active_days / max) * 100}%` }} />
                </div>
              </Table.Td>
              <Table.Td ta="end">{total ? `${fmtNum((i.active_days / total) * 100, 1)}%` : DASH}</Table.Td>
              <Table.Td ta="end" fw={600}>
                {fmtNum(i.active_today)}
              </Table.Td>
              <Table.Td ta="end">{fmtNum(i.active_days / c.days, 1)}</Table.Td>
              <Table.Td ta="end">{fmtNum(i.registrations)}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      <Text size="xs" c="dimmed" mt="sm">
        {t("dash.countriesNote")} {c.attribution}
      </Text>
      <CountrySystems c={c} />
    </>
  );
}

/** How many new accounts came back 7 and 30 days after they registered, by week of registration. */
function RetentionView({ r }: { r: Retention }) {
  const { t } = useTranslation();
  const share = (kept: number, eligible: number) => `${fmtNum((kept / eligible) * 100, 1)}%`;
  const kpi = (label: string, kept: number, eligible: number) => (
    <Kpi
      label={label}
      value={eligible > 0 ? share(kept, eligible) : DASH}
      hint={eligible > 0 ? t("dash.ret.of", { x: fmtNum(kept), y: fmtNum(eligible) }) : t("dash.ret.tooEarly")}
    />
  );
  // Too early to judge: a dash, never 0%. A week not all old enough yet: lighter, marked as partial.
  const cell = (kept: number, eligible: number, registered: number) => {
    if (eligible <= 0)
      return (
        <Table.Td ta="end" c="dimmed">
          {DASH}{" "}
          <Text span size="xs">
            {t("dash.ret.tooEarly")}
          </Text>
        </Table.Td>
      );
    const partial = eligible < registered;
    return (
      <Table.Td ta="end" title={partial ? t("dash.ret.partialHint", { x: fmtNum(eligible), y: fmtNum(registered) }) : undefined}>
        <Text span inherit fw={600} c={partial ? "dimmed" : undefined}>
          {share(kept, eligible)}
        </Text>{" "}
        <Text span size="xs" c="dimmed">
          {fmtNum(kept)}/{fmtNum(eligible)}
          {partial ? ` · ${t("dash.ret.partial")}` : ""}
        </Text>
      </Table.Td>
    );
  };
  return (
    <>
      <Text size="sm" c="dimmed" mb="md">
        {t("dash.ret.note")}
      </Text>
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md" mb="md">
        {kpi(t("dash.ret.after7"), r.total.retained_7, r.total.eligible_7)}
        {kpi(t("dash.ret.after30"), r.total.retained_30, r.total.eligible_30)}
      </SimpleGrid>
      {r.weeks.length > 0 && (
        <Table verticalSpacing="xs">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t("dash.ret.week")}</Table.Th>
              <Table.Th ta="end">{t("dash.ret.newAccounts")}</Table.Th>
              <Table.Th ta="end">{t("dash.ret.col7")}</Table.Th>
              <Table.Th ta="end">{t("dash.ret.col30")}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {r.weeks.map((w) => (
              <Table.Tr key={w.from}>
                <Table.Td style={{ whiteSpace: "nowrap" }}>
                  {fmtDay(w.from)} – {fmtDay(w.to)}
                </Table.Td>
                <Table.Td ta="end">{fmtNum(w.registered)}</Table.Td>
                {cell(w.retained_7, w.eligible_7, w.registered)}
                {cell(w.retained_30, w.eligible_30, w.registered)}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </>
  );
}

/** How many groups exist, how many are new and how large they are: counts only. */
function GroupsView({ g }: { g: Groups }) {
  const { t } = useTranslation();
  const sizeLabel = (s: { min: number; max: number | null }) =>
    s.max === null ? t("dash.groupSizeMin", { n: s.min }) : s.max <= 1 ? t("dash.groupSizeOne") : s.min === s.max ? String(s.min) : `${s.min}–${s.max}`;
  const sizes = g.kinds[0]?.sizes ?? [];
  // A kind without any group (a server that only ever had the other one) gets no row.
  const kinds = g.kinds.filter((k) => k.total > 0);
  return (
    <>
      <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="md" mb="md">
        <Kpi label={t("dash.groupsTotal")} value={fmtNum(g.total)} />
        <Kpi label={t("dash.groupsToday")} value={fmtNum(g.new_today)} tone={g.new_today ? "ok" : "neutral"} />
        <Kpi label={t("dash.groups7d")} value={fmtNum(g.new_7d)} />
        <Kpi label={t("dash.groups30d")} value={fmtNum(g.new_30d)} />
      </SimpleGrid>
      <div className="chart-box">
        <div className="chart-head">
          <span>{t("dash.groupsNew", { n: g.days })}</span>
          <b>{fmtNum(g.series.reduce((a, d) => a + d.v1 + d.v2, 0))}</b>
        </div>
        <Chart data={g.series.map((d) => ({ date: d.date, value: d.v1 + d.v2 }))} color="#8b5cf6" kind="bar" label={t("dash.groupsNew", { n: g.days })} />
      </div>
      {kinds.length > 0 && (
        <Table verticalSpacing="xs" mt="md">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t("dash.groupKind")}</Table.Th>
              <Table.Th ta="end">{t("dash.groupsTotal")}</Table.Th>
              {sizes.map((s) => (
                <Table.Th key={s.min} ta="end">
                  {sizeLabel(s)}
                </Table.Th>
              ))}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {kinds.map((k) => (
              <Table.Tr key={k.kind}>
                <Table.Td>{t(`dash.groupKindName.${k.kind}`)}</Table.Td>
                <Table.Td ta="end" fw={600}>
                  {fmtNum(k.total)}
                </Table.Td>
                {k.sizes.map((s) => (
                  <Table.Td key={s.min} ta="end">
                    {fmtNum(s.groups)}
                  </Table.Td>
                ))}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <Text size="xs" c="dimmed" mt="sm">
        {t("dash.groupsNote")}
      </Text>
    </>
  );
}

const SYSTEMS: PlatformStat["platform"][] = ["android", "ios", "windows", "macos", "linux", "desktop", "other"];

/** Which systems are used in which country: the split of each country's active accounts. */
function CountrySystems({ c }: { c: Countries }) {
  const { t } = useTranslation();
  const rows = c.items
    .map((i) => ({ country: i.country, systems: i.systems ?? {}, total: SYSTEMS.reduce((a, s) => a + (i.systems?.[s] ?? 0), 0) }))
    .filter((r) => r.total > 0);
  // Nothing counted yet (or a server older than this split): no table.
  if (rows.length === 0) return null;
  const cols = SYSTEMS.filter((s) => rows.some((r) => (r.systems[s] ?? 0) > 0));
  return (
    <div className="chart-box" style={{ marginTop: 16 }}>
      <div className="chart-head">
        <span>{t("dash.countrySystems")}</span>
      </div>
      <Table className="stack" verticalSpacing="xs">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{t("dash.country")}</Table.Th>
            {cols.map((s) => (
              <Table.Th key={s} ta="end">
                {t(`acc.system.${s}`)}
              </Table.Th>
            ))}
            <Table.Th ta="end">{t("dash.countrySystemsTotal")}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((r) => (
            <Table.Tr key={r.country}>
              <Table.Td>{countryName(r.country, t("dash.countryUnknown"))}</Table.Td>
              {cols.map((s) => {
                const n = r.systems[s] ?? 0;
                return (
                  <Table.Td key={s} ta="end" c={n ? undefined : "dimmed"} title={fmtNum(n)}>
                    {n ? `${fmtNum((n / r.total) * 100, 0)}%` : DASH}
                  </Table.Td>
                );
              })}
              <Table.Td ta="end" fw={600}>
                {fmtNum(r.total)}
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      <Text size="xs" c="dimmed" mt="sm" mb="xs">
        {t("dash.countrySystemsNote")}
      </Text>
    </div>
  );
}

const PLATFORM_COLORS: Record<PlatformStat["platform"], string> = {
  android: "#0ea5a4",
  ios: "#3b82f6",
  windows: "#8b5cf6",
  macos: "#e0567a",
  linux: "#d98b1b",
  desktop: "var(--muted)",
  other: "var(--muted)",
};

/** Where the accounts are: active accounts, new and linked devices per platform, with shares. */
function PlatformsTable({ p }: { p: Platforms }) {
  const { t } = useTranslation();
  // Web and command-line devices are rare: their row is there only when they exist.
  const rows = p.items
    .filter((i) => i.platform !== "other" || i.devices > 0)
    .sort((a, b) => Number(a.platform === "desktop" || a.platform === "other") - Number(b.platform === "desktop" || b.platform === "other") || b.active_accounts - a.active_accounts || b.devices - a.devices);
  const sum = (k: "devices" | "new_devices" | "active_accounts") => rows.reduce((a, i) => a + i[k], 0);
  const [active, fresh, linked] = [sum("active_accounts"), sum("new_devices"), sum("devices")];
  const max = Math.max(1, ...rows.map((i) => i.active_accounts));
  const share = (part: number, total: number) => (total ? `${fmtNum((part / total) * 100, 1)}%` : DASH);
  return (
    <div className="chart-box platforms">
      <div className="chart-head">
        <span>{t("dash.platforms")}</span>
        <b>{t("dash.platformsActive", { n: fmtNum(p.active_accounts) })}</b>
      </div>
      {linked === 0 ? (
        <Empty text={t("dash.platformsEmpty")} icon="info" />
      ) : (
        <Table className="stack" verticalSpacing="xs">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t("dash.platform")}</Table.Th>
              <Table.Th w="30%" />
              <Table.Th ta="end">{t("dash.platformActive")}</Table.Th>
              <Table.Th ta="end">{t("dash.share")}</Table.Th>
              <Table.Th ta="end">{t("dash.platformNew")}</Table.Th>
              <Table.Th ta="end">{t("dash.share")}</Table.Th>
              <Table.Th ta="end">{t("dash.platformDevices")}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((i) => (
              <Table.Tr key={i.platform}>
                <Table.Td>{t(`dash.platformName.${i.platform}`)}</Table.Td>
                <Table.Td>
                  <div className="bar" style={{ "--tone": PLATFORM_COLORS[i.platform] } as CSSProperties}>
                    <i style={{ width: `${(i.active_accounts / max) * 100}%` }} />
                  </div>
                </Table.Td>
                <Table.Td ta="end" fw={600}>
                  {fmtNum(i.active_accounts)}
                </Table.Td>
                <Table.Td ta="end">{share(i.active_accounts, active)}</Table.Td>
                <Table.Td ta="end" fw={600}>
                  {fmtNum(i.new_devices)}
                </Table.Td>
                <Table.Td ta="end">{share(i.new_devices, fresh)}</Table.Td>
                <Table.Td ta="end">{fmtNum(i.devices)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
          <Table.Tfoot>
            <Table.Tr>
              <Table.Th>{t("dash.platformTotal")}</Table.Th>
              <Table.Th />
              <Table.Th ta="end">{fmtNum(active)}</Table.Th>
              <Table.Th />
              <Table.Th ta="end">{fmtNum(fresh)}</Table.Th>
              <Table.Th />
              <Table.Th ta="end">{fmtNum(linked)}</Table.Th>
            </Table.Tr>
          </Table.Tfoot>
        </Table>
      )}
      <Text size="xs" c="dimmed" mt="sm" mb="xs">
        {t("dash.platformsNote")}
      </Text>
    </div>
  );
}

function StatsCharts({ days }: { days: StatsDay[] }) {
  const { t } = useTranslation();
  type Key = keyof Omit<StatsDay, "date">;
  const sum = (k: Key) => days.reduce((a, d) => a + (d[k] ?? 0), 0);
  const peak = (k: Key) => days.reduce((a, d) => Math.max(a, d[k] ?? 0), 0);
  const MB = 1024 * 1024;
  // head: the figure next to the title (the period's total unless said otherwise);
  // scale: what one unit of the chart is worth (megabytes for the volume of attachments).
  const items: { key: Key; color: string; kind: "bar" | "line"; head?: string; scale?: number }[] = [
    { key: "active_accounts", color: "#0ea5a4", kind: "bar" },
    { key: "calls_started", color: "#e0567a", kind: "bar" },
    { key: "registrations", color: "var(--accent)", kind: "bar" },
    {
      key: "accounts_deleted",
      color: "#dc2626",
      kind: "bar",
      head: sum("accounts_deleted_inactive") ? t("dash.deletedHead", { n: fmtNum(sum("accounts_deleted")), auto: fmtNum(sum("accounts_deleted_inactive")) }) : undefined,
    },
    { key: "accounts_deleted_self", color: "#f97316", kind: "bar" },
    { key: "envelopes_sent", color: "#3b82f6", kind: "line" },
    { key: "new_devices", color: "#8b5cf6", kind: "bar" },
    { key: "attachments_uploaded", color: "#d98b1b", kind: "line" },
    { key: "group_sends", color: "#6366f1", kind: "bar" },
    {
      key: "group_envelopes",
      color: "#2563eb",
      kind: "line",
      head: sum("envelopes_sent")
        ? t("dash.groupShare", { n: fmtNum(sum("group_envelopes")), pct: fmtNum((sum("group_envelopes") / sum("envelopes_sent")) * 100, 1) })
        : undefined,
    },
    { key: "attachment_bytes", color: "#b45309", kind: "bar", head: fmtBytes(sum("attachment_bytes")), scale: MB },
    { key: "connections_peak", color: "#059669", kind: "line", head: fmtNum(peak("connections_peak")) },
    { key: "bot_messages", color: "#0891b2", kind: "bar" },
    {
      key: "bot_user_messages",
      color: "#7c3aed",
      kind: "bar",
      head: t("dash.botUserHead", { n: fmtNum(sum("bot_user_messages")), presses: fmtNum(sum("bot_callbacks")), starts: fmtNum(sum("bot_starts")) }),
    },
    { key: "bots_sending", color: "#0d9488", kind: "bar", head: t("dash.botPeak", { n: fmtNum(peak("bots_sending")) }) },
    { key: "bot_users", color: "#db2777", kind: "bar", head: t("dash.botPeak", { n: fmtNum(peak("bot_users")) }) },
  ];
  const series = (k: Key, scale = 1) =>
    days.map((d) => {
      const v = d[k];
      return { date: d.date, value: v == null ? null : scale === 1 ? v : Math.round((v / scale) * 10) / 10 };
    });
  return (
    <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="lg">
      {items.map((it) => (
        <div key={it.key} className="chart-box">
          <div className="chart-head">
            <span>{t(`dash.series.${it.key}`)}</span>
            <b>{it.head ?? fmtNum(sum(it.key))}</b>
          </div>
          <Chart data={series(it.key, it.scale)} color={it.color} kind={it.kind} label={t(`dash.series.${it.key}`)} />
        </div>
      ))}
    </SimpleGrid>
  );
}

function OverviewView({ o, onReports, onPurged }: { o: Overview; onReports: () => void; onPurged: () => void }) {
  const [purging, setPurging] = useState(false);
  const { t } = useTranslation();
  const sys = o.system;
  // Processor time really in use. The load average (shown as a detail) also counts what waits
  // for a disk, on the whole machine, so it is not a percentage of anything.
  const cpuPct = sys.cpu_percent ?? null;
  const procPct = sys.process_cpu_percent ?? null;
  const memUsed = sys.mem_total_bytes !== null && sys.mem_available_bytes !== null ? sys.mem_total_bytes - sys.mem_available_bytes : null;
  const memPct = pct(memUsed, sys.mem_total_bytes);
  const diskUsed = sys.disk_total_bytes !== null && sys.disk_available_bytes !== null ? sys.disk_total_bytes - sys.disk_available_bytes : null;
  const diskPct = pct(diskUsed, sys.disk_total_bytes);
  const diskFreePct = pct(sys.disk_available_bytes, sys.disk_total_bytes);

  const cpuTone: Tone = cpuPct === null ? "off" : cpuPct >= 90 ? "bad" : cpuPct >= 70 ? "warn" : "ok";
  const procTone: Tone = procPct === null ? "off" : procPct >= 90 ? "bad" : procPct >= 70 ? "warn" : "ok";
  const memTone: Tone = memPct === null ? "off" : memPct >= 90 ? "bad" : memPct >= 75 ? "warn" : "ok";
  const diskTone: Tone = diskFreePct === null ? "off" : diskFreePct < 15 ? "bad" : diskFreePct < 25 ? "warn" : "ok";

  const backupAge = ageMs(o.backup?.last_at);
  const backupTone: Tone = backupAge === null || backupAge > 36 * 3600_000 ? "bad" : "ok";
  const openReports = o.moderation.open_reports;
  const queuedAge = ageMs(o.messages.oldest_queued_at);

  return (
    <>
      <PurgeQueue opened={purging} queued={o.messages.queued_envelopes ?? 0} onClose={() => setPurging(false)} onDone={onPurged} />
      <SimpleGrid cols={{ base: 2, sm: 3, lg: 4, xl: 6 }} spacing="md">
        <Kpi icon="users" label={t("dash.accounts")} value={fmtNum(o.accounts.total)} hint={t("dash.newHint", { d: fmtNum(o.accounts.new_24h), w: fmtNum(o.accounts.new_7d) })} />
        {o.accounts.aliases != null && (
          <Kpi icon="user" label={t("dash.aliases")} value={fmtNum(o.accounts.aliases)} hint={t("dash.aliasesHint", { n: fmtNum(o.accounts.with_aliases) })} />
        )}
        {o.accounts.with_phone != null && (
          <Kpi icon="phone" label={t("dash.withPhone")} value={fmtNum(o.accounts.with_phone)} hint={t("dash.withPhoneHint", { n: fmtNum(o.accounts.with_phone_discoverable) })} />
        )}
        <Kpi icon="ban" label={t("dash.banned")} value={fmtNum(o.accounts.banned ?? o.moderation.banned_accounts)} />
        <Kpi icon="devices" label={t("dash.devicesActive")} value={fmtNum(o.devices.active_24h)} hint={t("dash.devicesHint", { w: fmtNum(o.devices.active_7d), total: fmtNum(o.devices.total) })} />
        {/* Absent on a server that does not count it yet. */}
        {o.devices.active_1h != null && <Kpi icon="devices" label={t("dash.devicesActive1h")} value={fmtNum(o.devices.active_1h)} />}
        <Kpi icon="activity" label={t("dash.online")} value={fmtNum(o.devices.online_now)} tone={o.devices.online_now ? "ok" : "neutral"} />
        <Kpi
          icon="chat"
          label={t("dash.queued")}
          value={fmtNum(o.messages.queued_envelopes)}
          hint={`${fmtBytes(o.messages.queued_bytes)}${o.messages.oldest_queued_at ? ` · ${t("dash.oldest", { age: fmtRelative(o.messages.oldest_queued_at) })}` : ""}`}
          tone={queuedAge !== null && queuedAge > 30 * 86400_000 ? "warn" : "neutral"}
          onClick={() => setPurging(true)}
        />
        <Kpi
          icon="flag"
          label={t("dash.openReports")}
          value={fmtNum(openReports)}
          tone={openReports ? "warn" : "neutral"}
          hint={t("dash.goModeration")}
          onClick={onReports}
        />
        <Kpi icon="image" label={t("dash.attachments")} value={fmtBytes(o.storage.attachments_bytes)} hint={t("dash.files", { n: fmtNum(o.storage.attachments_count) })} />
        <Kpi icon="lock" label={t("dash.vault")} value={fmtBytes(o.storage.vault_bytes)} />
        <Kpi icon="database" label={t("dash.db")} value={fmtBytes(o.database.size_bytes)} />
        <Kpi icon="key" label={t("dash.kt")} value={fmtNum(o.key_transparency.log_size)} hint={o.key_transparency.last_sequenced_at ? fmtRelative(o.key_transparency.last_sequenced_at) : DASH} />
        <Kpi icon="server" label={t("dash.uptime")} value={fmtDuration(o.server.uptime_s)} hint={o.server.started_at ? fmtDateTime(o.server.started_at) : undefined} />
        <Kpi icon="info" label={t("dash.version")} value={o.server.version ?? DASH} hint={o.server.commit ? <span className="mono">{o.server.commit.slice(0, 12)}</span> : undefined} />
      </SimpleGrid>

      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        <Card title={t("dash.system")} icon="cpu">
          <div className="gauges">
            <Gauge
              label={t("dash.cpu")}
              pct={cpuPct}
              tone={cpuTone}
              detail={
                sys.load_avg
                  ? t("dash.loadDetail", { l: sys.load_avg.map((v) => fmtNum(v, 2)).join(" / "), cpus: fmtNum(sys.cpus) })
                  : DASH
              }
            />
            <Gauge label={t("dash.cpuProcess")} pct={procPct} tone={procTone} detail={t("dash.cpuProcessDetail")} />
            <Gauge label={t("dash.ram")} pct={memPct} tone={memTone} detail={t("dash.usedOf", { used: fmtBytes(memUsed), total: fmtBytes(sys.mem_total_bytes) })} />
            <Gauge
              label={t("dash.disk")}
              pct={diskPct}
              tone={diskTone}
              detail={t("dash.diskDetail", { free: fmtBytes(sys.disk_available_bytes), pct: diskFreePct === null ? DASH : Math.round(diskFreePct), total: fmtBytes(sys.disk_total_bytes) })}
            />
          </div>
        </Card>
        <Card title={t("dash.services")} icon="shield">
          <div className="chips">
            <StatusChip label={t("dash.push")} tone={boolTone(o.features.push_enabled)} />
            <StatusChip label={t("dash.voip")} tone={boolTone(o.features.voip_push_enabled)} />
            <StatusChip label={t("dash.turn")} tone={boolTone(o.features.turn_enabled)} />
            <StatusChip label={t("dash.registration")} tone={o.features.registration_enabled === false ? "warn" : boolTone(o.features.registration_enabled)} value={o.features.registration_enabled === false ? t("common.closed") : undefined} />
            <StatusChip label={t("dash.groupsV2")} tone={boolTone(o.features.groups_v2)} />
            <StatusChip
              label={t("dash.pow")}
              tone={o.features.pow_adaptive && o.features.pow_adaptive.extra_bits > 0 ? "warn" : "neutral"}
              value={
                o.features.pow_bits === null
                  ? DASH
                  : o.features.pow_adaptive && o.features.pow_adaptive.extra_bits > 0
                    ? t("dash.powRaised", {
                        bits: o.features.pow_bits,
                        extra: o.features.pow_adaptive.extra_bits,
                        count: o.features.pow_adaptive.registrations_last_hour,
                      })
                    : `${o.features.pow_bits} bit`
              }
            />
            <StatusChip label={t("dash.maxDevices")} tone="neutral" value={fmtNum(o.features.max_devices)} />
            <StatusChip label={t("dash.ktLog")} tone={o.key_transparency.log_size ? "ok" : "off"} value={fmtNum(o.key_transparency.log_size)} />
            <StatusChip
              label={t("dash.backup")}
              tone={backupTone}
              value={o.backup?.last_at ? `${fmtRelative(o.backup.last_at)} · ${fmtBytes(o.backup.size_bytes)}` : t("dash.noBackup")}
            />
          </div>
        </Card>
      </SimpleGrid>
    </>
  );
}

/** Deletes undelivered messages: only those waiting for devices offline for a week (they may
 *  never come back), or the whole queue. They are end-to-end encrypted, so they can only be
 *  dropped: their recipients will never get them. */
function PurgeQueue({ opened, queued, onClose, onDone }: { opened: boolean; queued: number; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [scope, setScope] = useState<"inactive" | "all">("inactive");
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const r = await adminCall<{ deleted: number }>("POST", "/v1/admin/queue/purge", { scope, inactive_days: 7 });
      notifications.show({ color: "brand", message: t("dash.purged", { n: fmtNum(r.deleted) }) });
      onClose();
      onDone();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal opened={opened} onClose={onClose} title={t("dash.purgeTitle")} centered>
      <Stack gap="md">
        <Text size="sm">{t("dash.purgeBody", { n: fmtNum(queued) })}</Text>
        <Radio.Group value={scope} onChange={(v) => setScope(v as "inactive" | "all")}>
          <Stack gap="sm">
            <Radio value="inactive" label={t("dash.purgeInactive")} description={t("dash.purgeInactiveHint")} />
            <Radio value="all" label={t("dash.purgeAll")} description={t("dash.purgeAllHint")} color="red" />
          </Stack>
        </Radio.Group>
        <Button color="red" loading={busy} onClick={() => void run()}>
          {t("dash.purgeConfirm")}
        </Button>
      </Stack>
    </Modal>
  );
}
