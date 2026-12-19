// What the stored attachments take up: a summary, the accounts by space and the list of files.
// Read only. The server knows who uploaded a file, its kind (message / avatar), size and
// times; it has no name, type, recipient or content (files are encrypted on the device).
import { Anchor, Badge, Group, Pagination, SegmentedControl, SimpleGrid, Table, Text, UnstyledButton } from "@mantine/core";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Chart } from "../components/charts";
import { ApiErrorAlert, Card, Empty, Kpi, Loading, PageHeader } from "../components/ui";
import { withQuery } from "../lib/api";
import { DASH, fmtBytes, fmtDateTime, fmtNum } from "../lib/format";
import { useAdminQuery } from "../lib/hooks";
import { useSession } from "../lib/session";
import type { AttachmentAccounts, AttachmentFiles, AttachmentSummary, DirectTransfers } from "../lib/types";

const MB = 1 << 20;
const ACCOUNTS_PAGE = 10;
const FILES_PAGE = 50;
const PERIODS = [14, 30, 90];
const KINDS = ["all", "message", "avatar"] as const;
const STATES = ["all", "uploaded", "unfinished"] as const;
type Sort = "date" | "size";

const at = (ms: number | null | undefined) => (ms ? fmtDateTime(new Date(ms).toISOString()) : DASH);

/** Who a file belongs to, as the account list names an account. */
function who(a: { number: string | null; username: string | null }): string {
  return a.number ?? (a.username ? `@${a.username}` : DASH);
}

export function Attachments() {
  const { t } = useTranslation();
  const openAccount = useSession((s) => s.openAccount);
  const [days, setDays] = useState(30);
  const summary = useAdminQuery<AttachmentSummary>(withQuery("/v1/admin/attachments/summary", { days }));

  const [accPage, setAccPage] = useState(1);
  const accounts = useAdminQuery<AttachmentAccounts>(
    withQuery("/v1/admin/attachments/accounts", { limit: ACCOUNTS_PAGE, offset: (accPage - 1) * ACCOUNTS_PAGE }),
  );

  // The file list: one page at a time, sorted and filtered by the server.
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<Sort>("date");
  const [desc, setDesc] = useState(true);
  const [kind, setKind] = useState<(typeof KINDS)[number]>("all");
  const [state, setState] = useState<(typeof STATES)[number]>("all");
  const [account, setAccount] = useState<{ id: string; label: string } | null>(null);
  const files = useAdminQuery<AttachmentFiles>(
    withQuery("/v1/admin/attachments", {
      limit: FILES_PAGE,
      offset: (page - 1) * FILES_PAGE,
      sort,
      order: desc ? "desc" : "asc",
      kind: kind === "all" ? null : kind,
      state: state === "all" ? null : state,
      account: account?.id,
    }),
  );

  // Files sent straight from one device to another never reach the server: only what the
  // apps report about them is known (totals per day).
  const direct = useAdminQuery<DirectTransfers>(withQuery("/v1/admin/transfers", { days }), 120_000);

  const reload = () => {
    summary.reload();
    accounts.reload();
    files.reload();
    direct.reload();
  };
  const sortBy = (s: Sort) => {
    if (s === sort) setDesc(!desc);
    else {
      setSort(s);
      setDesc(true);
    }
    setPage(1);
  };
  const sortHead = (s: Sort, label: string, right = false) => (
    <Table.Th ta={right ? "end" : undefined} aria-sort={sort === s ? (desc ? "descending" : "ascending") : undefined}>
      <UnstyledButton onClick={() => sortBy(s)} fw={600} fz="inherit" c="inherit" title={t("att.sortHint")}>
        {label} {sort === s ? (desc ? "↓" : "↑") : "↕"}
      </UnstyledButton>
    </Table.Th>
  );

  const s = summary.data;
  const accPages = accounts.data ? Math.ceil(accounts.data.total / ACCOUNTS_PAGE) : 0;
  const filePages = files.data ? Math.ceil(files.data.total / FILES_PAGE) : 0;
  const sizeLabel = (r: { from: number; to: number | null }) =>
    r.to === null ? t("att.sizeOver", { n: r.from / MB }) : r.from === 0 ? t("att.sizeUnder", { n: r.to / MB }) : t("att.sizeRange", { a: r.from / MB, b: r.to / MB });

  return (
    <div className="page">
      <PageHeader
        title={t("nav.attachments")}
        subtitle={t("att.subtitle")}
        updatedAt={summary.updatedAt}
        loading={summary.loading || accounts.loading || files.loading}
        onRefresh={reload}
      />
      {summary.error && <ApiErrorAlert error={summary.error} onRetry={summary.reload} />}
      {!s && !summary.error && <Loading />}
      {s && (
        <>
          <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="md" mb="md">
            <Kpi icon="database" label={t("att.space")} value={fmtBytes(s.stored.bytes)} hint={t("att.files", { count: s.stored.files })} />
            <Kpi icon="users" label={t("att.accounts")} value={fmtNum(s.accounts)} hint={t("att.accountsHint")} />
            <Kpi icon="image" label={t("att.avatars")} value={fmtBytes(s.kinds.avatar.bytes)} hint={t("att.files", { count: s.kinds.avatar.files })} />
            <Kpi
              icon="clock"
              label={t("att.unfinished")}
              value={fmtNum(s.unfinished.files)}
              hint={t("att.unfinishedHint", { size: fmtBytes(s.unfinished.bytes), hours: s.unfinished_hours })}
              tone={s.unfinished.files ? "warn" : "neutral"}
            />
          </SimpleGrid>
          <Card
            title={t("att.byDay")}
            icon="activity"
            extra={
              <SegmentedControl size="xs" value={String(days)} onChange={(v) => setDays(Number(v))} data={PERIODS.map((d) => ({ value: String(d), label: t("att.days", { n: d }) }))} />
            }
          >
            <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
              <div className="chart-box">
                <div className="chart-head">
                  <span>{t("att.dayBytes")}</span>
                  <b>{fmtBytes(s.days.reduce((a, d) => a + d.bytes, 0))}</b>
                </div>
                <Chart data={s.days.map((d) => ({ date: d.date, value: Math.round((d.bytes / MB) * 10) / 10 }))} kind="bar" label={t("att.dayBytes")} />
              </div>
              <div className="chart-box">
                <div className="chart-head">
                  <span>{t("att.dayFiles")}</span>
                  <b>{fmtNum(s.days.reduce((a, d) => a + d.files, 0))}</b>
                </div>
                <Chart data={s.days.map((d) => ({ date: d.date, value: d.files }))} color="#8b5cf6" kind="bar" label={t("att.dayFiles")} />
              </div>
            </SimpleGrid>
            <Text size="xs" c="dimmed" mt="sm">
              {t("att.byDayNote", { days: s.ttl_days })}
            </Text>
          </Card>
          <Card title={t("att.bySize")} icon="file">
            <Table verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t("att.size")}</Table.Th>
                  <Table.Th ta="end">{t("att.fileCount")}</Table.Th>
                  <Table.Th ta="end">{t("att.space")}</Table.Th>
                  <Table.Th ta="end">{t("att.share")}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {s.sizes.map((r) => (
                  <Table.Tr key={r.from}>
                    <Table.Td>{sizeLabel(r)}</Table.Td>
                    <Table.Td ta="end">{fmtNum(r.files)}</Table.Td>
                    <Table.Td ta="end" fw={600}>
                      {fmtBytes(r.bytes)}
                    </Table.Td>
                    <Table.Td ta="end" c={r.bytes ? undefined : "dimmed"}>
                      {s.stored.bytes ? `${fmtNum((r.bytes / s.stored.bytes) * 100, 0)}%` : DASH}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Card>
        </>
      )}

      <Card title={t("att.byAccount")} icon="users">
        {accounts.error && <ApiErrorAlert error={accounts.error} onRetry={accounts.reload} />}
        {!accounts.data && !accounts.error && <Loading />}
        {accounts.data && accounts.data.items.length === 0 && <Empty text={t("att.none")} icon="file" />}
        {accounts.data && accounts.data.items.length > 0 && (
          <Table.ScrollContainer minWidth={760}>
            <Table className="stack" verticalSpacing="xs" highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t("att.account")}</Table.Th>
                  <Table.Th>{t("acc.username")}</Table.Th>
                  <Table.Th ta="end">{t("att.fileCount")}</Table.Th>
                  <Table.Th ta="end">{t("att.space")}</Table.Th>
                  <Table.Th ta="end">{t("att.largest")}</Table.Th>
                  <Table.Th>{t("att.first")}</Table.Th>
                  <Table.Th>{t("att.last")}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {accounts.data.items.map((a) => (
                  <Table.Tr key={a.account_id}>
                    <Table.Td>
                      <Anchor component="button" fw={600} onClick={() => openAccount(a.account_id)}>
                        {who(a)}
                      </Anchor>
                    </Table.Td>
                    <Table.Td>{a.username ? `@${a.username}` : DASH}</Table.Td>
                    <Table.Td ta="end">{fmtNum(a.files)}</Table.Td>
                    <Table.Td ta="end" fw={600}>
                      {fmtBytes(a.bytes)}
                    </Table.Td>
                    <Table.Td ta="end">{fmtBytes(a.largest)}</Table.Td>
                    <Table.Td>{at(a.first_at)}</Table.Td>
                    <Table.Td>{at(a.last_at)}</Table.Td>
                    <Table.Td ta="end">
                      <Anchor
                        component="button"
                        size="sm"
                        onClick={() => {
                          setAccount({ id: a.account_id, label: who(a) });
                          setPage(1);
                        }}
                      >
                        {t("att.showFiles")}
                      </Anchor>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
        {accPages > 1 && (
          <Group justify="center" mt="md">
            <Pagination total={accPages} value={accPage} onChange={setAccPage} size="sm" />
          </Group>
        )}
      </Card>

      <Card title={t("att.list")} icon="list">
        <Group gap="sm" mb="md">
          <SegmentedControl
            size="xs"
            value={kind}
            onChange={(v) => {
              setKind(v as typeof kind);
              setPage(1);
            }}
            data={KINDS.map((k) => ({ value: k, label: t(`att.kind.${k}`) }))}
          />
          <SegmentedControl
            size="xs"
            value={state}
            onChange={(v) => {
              setState(v as typeof state);
              setPage(1);
            }}
            data={STATES.map((k) => ({ value: k, label: t(`att.state.${k}`) }))}
          />
          {account && (
            <Badge
              variant="light"
              size="lg"
              rightSection={
                <UnstyledButton
                  aria-label={t("att.clearAccount")}
                  title={t("att.clearAccount")}
                  onClick={() => {
                    setAccount(null);
                    setPage(1);
                  }}
                  c="inherit"
                >
                  ×
                </UnstyledButton>
              }
            >
              {t("att.onlyAccount", { account: account.label })}
            </Badge>
          )}
        </Group>
        {files.error && <ApiErrorAlert error={files.error} onRetry={files.reload} />}
        {!files.data && !files.error && <Loading />}
        {files.data && (
          <Text size="sm" c="dimmed" mb="xs">
            {t("att.files", { count: files.data.total })}
          </Text>
        )}
        {files.data && files.data.items.length === 0 && <Empty text={t("att.none")} icon="file" />}
        {files.data && files.data.items.length > 0 && (
          <Table.ScrollContainer minWidth={760}>
            <Table className="stack" verticalSpacing="xs" highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t("att.account")}</Table.Th>
                  <Table.Th>{t("att.kindHead")}</Table.Th>
                  {sortHead("size", t("att.size"), true)}
                  <Table.Th>{t("att.stateHead")}</Table.Th>
                  {sortHead("date", t("att.uploaded"))}
                  <Table.Th>{t("att.expires")}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {files.data.items.map((f, i) => (
                  <Table.Tr key={`${page}-${i}`}>
                    <Table.Td>
                      <Anchor component="button" fw={600} onClick={() => openAccount(f.account_id)}>
                        {who(f)}
                      </Anchor>
                    </Table.Td>
                    <Table.Td>{t(`att.kind.${f.kind}`, { defaultValue: f.kind })}</Table.Td>
                    <Table.Td ta="end" fw={600}>
                      {fmtBytes(f.size)}
                    </Table.Td>
                    <Table.Td>
                      <span className={`pill ${f.state === "uploaded" ? "tone-ok" : "tone-warn"}`}>{t(`att.state.${f.state}`)}</span>
                    </Table.Td>
                    <Table.Td>{at(f.uploaded_at ?? f.created_at)}</Table.Td>
                    <Table.Td c={f.expires_at ? undefined : "dimmed"}>{f.expires_at ? at(f.expires_at) : t("att.never")}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
        {filePages > 1 && (
          <Group justify="center" mt="md">
            <Pagination total={filePages} value={page} onChange={setPage} size="sm" />
          </Group>
        )}
        <Text size="xs" c="dimmed" mt="sm">
          {t("att.note")}
        </Text>
      </Card>
      {/* A server that does not know the endpoint yet answers 404: no card. */}
      {direct.error && direct.error.status !== 404 && <ApiErrorAlert error={direct.error} onRetry={direct.reload} />}
      {direct.data && (
        <Card title={t("att.direct.title")} icon="send">
          <Direct d={direct.data} />
        </Card>
      )}
    </div>
  );
}

const DIRECT_SIZES = { "10mb": "< 10 MB", "100mb": "10–100 MB", "1gb": "100 MB – 1 GB", more: "> 1 GB" } as const;

/** Direct transfers as the sending apps reported them: totals only, nothing about any one transfer. */
function Direct({ d }: { d: DirectTransfers }) {
  const { t } = useTranslation();
  if (!d.offered) return <Empty text={t("att.direct.empty")} icon="send" />;
  const pct = (n: number) => t("att.direct.share", { pct: fmtNum((n / d.offered) * 100, 0) });
  const open = Math.max(0, d.offered - d.done - d.declined - d.cancelled - d.failed);
  const today = d.series.length ? d.series[d.series.length - 1].accounts : 0;
  return (
    <div data-direct-transfers>
      <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="md" mb="md">
        <Kpi icon="send" label={t("att.direct.offered")} value={fmtNum(d.offered)} hint={t("att.direct.days", { n: d.days })} />
        <Kpi icon="check" label={t("att.direct.done")} value={fmtNum(d.done)} hint={pct(d.done)} tone={d.done ? "ok" : "neutral"} />
        <Kpi icon="alert" label={t("att.direct.failed")} value={fmtNum(d.failed)} hint={pct(d.failed)} tone={d.failed > d.done ? "bad" : d.failed ? "warn" : "neutral"} />
        <Kpi icon="users" label={t("att.direct.accounts")} value={fmtNum(today)} hint={t("calls.today")} />
      </SimpleGrid>
      <div className="chart-box">
        <div className="chart-head">
          <span>{t("att.direct.byDay")}</span>
          <b>{fmtNum(d.offered)}</b>
        </div>
        <Chart data={d.series.map((x) => ({ date: x.date, value: x.offered }))} color="#0ea5a4" kind="bar" label={t("att.direct.offered")} />
      </div>
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md" mt="md">
        <Table verticalSpacing="xs">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t("att.direct.outcome")}</Table.Th>
              <Table.Th ta="end">{t("att.direct.count")}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {(
              [
                ["accepted", d.accepted],
                ["done", d.done],
                ["declined", d.declined],
                ["cancelled", d.cancelled],
                ["failed", d.failed],
                ["open", open],
              ] as const
            ).map(([k, n]) => (
              <Table.Tr key={k}>
                <Table.Td>{t(`att.direct.o.${k}`)}</Table.Td>
                <Table.Td ta="end" fw={600}>
                  {fmtNum(n)}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
        <Table verticalSpacing="xs">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t("att.size")}</Table.Th>
              <Table.Th ta="end">{t("att.direct.offered")}</Table.Th>
              <Table.Th ta="end">{t("att.direct.done")}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {d.sizes.map((z) => (
              <Table.Tr key={z.size}>
                <Table.Td>{DIRECT_SIZES[z.size]}</Table.Td>
                <Table.Td ta="end">{fmtNum(z.offered)}</Table.Td>
                <Table.Td ta="end" fw={600}>
                  {fmtNum(z.done)}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </SimpleGrid>
      <Text size="xs" c="dimmed" mt="sm">
        {t("att.direct.note")}
      </Text>
    </div>
  );
}
