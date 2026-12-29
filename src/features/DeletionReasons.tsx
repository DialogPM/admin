// Why people deleted their accounts: what they answered in the app (docs/ADMIN-API.md). The
// answers name no account.
import { Pagination, SegmentedControl, Table, Text } from "@mantine/core";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiErrorAlert, Card, Empty, Loading } from "../components/ui";
import { withQuery } from "../lib/api";
import { DASH, fmtDay, fmtNum } from "../lib/format";
import { useAdminQuery } from "../lib/hooks";
import type { DeletionReasons as Data } from "../lib/types";

const PAGE = 20;
const PERIODS = [7, 30, 90];
/** The ranges of ages, by their first day (server-rs/src/api/deletion_reasons.rs AGE_RANGES). */
const AGES: Record<number, string> = { 0: "0", 1: "1–6", 7: "7–29", 30: "30–89", 90: "90–364", 365: "365+" };

/** `version` reloads it when it changes. */
export function DeletionReasons({ refreshMs, version }: { refreshMs: number; version: number }) {
  const { t } = useTranslation();
  const [days, setDays] = useState(30);
  const [page, setPage] = useState(1);
  const q = useAdminQuery<Data>(withQuery("/v1/admin/deletion-reasons", { days, limit: PAGE, offset: (page - 1) * PAGE }), refreshMs, version);
  const d = q.data;
  // A server that does not know the endpoint yet answers 404: no card.
  if (q.error?.status === 404) return null;
  return (
    <Card
      title={t("dash.why.title")}
      icon="trash"
      extra={
        <SegmentedControl
          size="xs"
          value={String(days)}
          onChange={(v) => {
            setDays(Number(v));
            setPage(1);
          }}
          data={PERIODS.map((n) => ({ value: String(n), label: t("dash.days", { n }) }))}
        />
      }
    >
      {q.error && <ApiErrorAlert error={q.error} onRetry={q.reload} />}
      {!d && !q.error && <Loading />}
      {d && <Reasons d={d} />}
      {d && d.comments.total > 0 && (
        <>
          <Text fw={600} size="sm" mt="lg" mb="xs">
            {t("dash.why.comments")}
          </Text>
          <Table className="stack" verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t("dash.why.date")}</Table.Th>
                <Table.Th>{t("dash.why.reason")}</Table.Th>
                <Table.Th>{t("dash.why.comments")}</Table.Th>
                <Table.Th>{t("dash.platform")}</Table.Th>
                <Table.Th ta="end">{t("dash.why.age")}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {d.comments.items.map((c, i) => (
                <Table.Tr key={i}>
                  <Table.Td style={{ whiteSpace: "nowrap" }}>{fmtDay(c.date)}</Table.Td>
                  <Table.Td>{t(`dash.why.reasons.${c.reason}`)}</Table.Td>
                  <Table.Td style={{ maxWidth: 420 }}>
                    <Text size="sm" dir="auto" style={{ overflowWrap: "anywhere" }}>
                      {c.comment}
                    </Text>
                  </Table.Td>
                  <Table.Td>{t(`acc.system.${c.system}`)}</Table.Td>
                  <Table.Td ta="end">{AGES[c.age_from_days] ?? `${c.age_from_days}+`}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          {d.comments.total > PAGE && <Pagination mt="md" size="sm" total={Math.ceil(d.comments.total / PAGE)} value={page} onChange={setPage} />}
        </>
      )}
      {d && d.comments.total === 0 && d.reasons.some((r) => r.count > 0) && (
        <Text size="sm" c="dimmed" mt="md">
          {t("dash.why.commentsNone")}
        </Text>
      )}
      <Text size="xs" c="dimmed" mt="sm">
        {t("dash.why.note")}
      </Text>
    </Card>
  );
}

function Reasons({ d }: { d: Data }) {
  const { t } = useTranslation();
  const rows = [...d.reasons.map((r) => ({ key: r.reason, label: t(`dash.why.reasons.${r.reason}`), n: r.count })).sort((a, b) => b.n - a.n), { key: "", label: t("dash.why.none"), n: d.no_reason }];
  const total = rows.reduce((a, r) => a + r.n, 0);
  if (total === 0) return <Empty text={t("dash.why.empty")} icon="info" />;
  const max = Math.max(...rows.map((r) => r.n));
  return (
    <Table className="stack" verticalSpacing="xs">
      <Table.Thead>
        <Table.Tr>
          <Table.Th>{t("dash.why.reason")}</Table.Th>
          <Table.Th w="34%" />
          <Table.Th ta="end">{t("dash.accounts")}</Table.Th>
          <Table.Th ta="end">{t("dash.share")}</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rows.map((r) => (
          <Table.Tr key={r.key}>
            <Table.Td c={r.key ? undefined : "dimmed"}>{r.label}</Table.Td>
            <Table.Td>
              <div className="bar">
                <i style={{ width: `${(r.n / max) * 100}%` }} />
              </div>
            </Table.Td>
            <Table.Td ta="end" fw={600}>
              {fmtNum(r.n)}
            </Table.Td>
            <Table.Td ta="end">{r.n ? `${fmtNum((r.n / total) * 100, 1)}%` : DASH}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}
