import { Alert, Anchor, Button, Drawer, Group, Modal, Pagination, Stack, Table, Tabs, Text, Textarea } from "@mantine/core";
import { modals } from "@mantine/modals";
import { notifications } from "@mantine/notifications";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../components/Icon";
import { ApiErrorAlert, Empty, Loading, PageHeader } from "../components/ui";
import { adminCall, withQuery } from "../lib/api";
import { notifyError } from "../lib/errors";
import { fmtDateTime, fmtNum, fmtRelative, shortId } from "../lib/format";
import { useAdminQuery } from "../lib/hooks";
import { useSession } from "../lib/session";
import type { Report, ReportDetail, ReportMessage, Reports } from "../lib/types";

const PAGE = 20;
type Tab = "open" | "resolved" | "all";

export function Moderation() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>("open");
  const [page, setPage] = useState(1);
  const version = useSession((s) => s.version);
  const bump = useSession((s) => s.bump);
  const openAccount = useSession((s) => s.openAccount);
  const path = withQuery("/v1/admin/reports", {
    status: tab === "all" ? undefined : tab,
    limit: PAGE,
    offset: (page - 1) * PAGE,
  });
  const q = useAdminQuery<Reports>(path, 60_000, version);
  const [open, setOpen] = useState<Report | null>(null);
  const [banning, setBanning] = useState<Report | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const resolve = async (r: Report, action: "dismiss" | "ban", n?: string) => {
    setBusy(true);
    try {
      await adminCall("POST", `/v1/admin/reports/${encodeURIComponent(r.id)}/resolve`, n ? { action, note: n } : { action });
      notifications.show({ color: "brand", message: action === "ban" ? t("mod.banned") : t("mod.dismissed") });
      setBanning(null);
      setNote("");
      bump();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  const confirmDismiss = (r: Report) =>
    modals.openConfirmModal({
      title: t("mod.dismissTitle"),
      children: <Text size="sm">{t("mod.dismissBody", { number: r.reported_number ?? shortId(r.reported_account_id) })}</Text>,
      labels: { confirm: t("mod.dismiss"), cancel: t("common.cancel") },
      onConfirm: () => void resolve(r, "dismiss"),
    });

  const total = q.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));

  return (
    <div className="page">
      <PageHeader title={t("nav.moderation")} subtitle={t("mod.subtitle")} updatedAt={q.updatedAt} loading={q.loading} onRefresh={q.reload} />
      <Tabs
        value={tab}
        onChange={(v) => {
          setTab((v as Tab) ?? "open");
          setPage(1);
        }}
      >
        <Tabs.List>
          <Tabs.Tab value="open">{t("mod.open")}</Tabs.Tab>
          <Tabs.Tab value="resolved">{t("mod.resolved")}</Tabs.Tab>
          <Tabs.Tab value="all">{t("mod.all")}</Tabs.Tab>
        </Tabs.List>
      </Tabs>
      {q.error && <ApiErrorAlert error={q.error} onRetry={q.reload} />}
      {!q.data && !q.error && <Loading />}
      {q.data && q.data.items.length === 0 && <Empty text={tab === "open" ? t("mod.emptyOpen") : t("mod.empty")} icon="flag" />}
      {q.data && q.data.items.length > 0 && (
        <div className="card table-card">
          <Table.ScrollContainer minWidth={820}>
            <Table className="stack" verticalSpacing="sm" highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t("mod.date")}</Table.Th>
                  <Table.Th>{t("mod.reported")}</Table.Th>
                  <Table.Th>{t("mod.reason")}</Table.Th>
                  <Table.Th ta="end">{t("mod.messages")}</Table.Th>
                  <Table.Th>{t("mod.reporter")}</Table.Th>
                  <Table.Th>{t("mod.status")}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {q.data.items.map((r) => (
                  <Table.Tr key={r.id}>
                    <Table.Td>
                      <div>{fmtRelative(r.created_at)}</div>
                      <Text size="xs" c="dimmed">
                        {fmtDateTime(r.created_at)}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      {r.reported_account_id ? (
                        <Anchor component="button" onClick={() => openAccount(r.reported_account_id)}>
                          {r.reported_number ?? shortId(r.reported_account_id)}
                        </Anchor>
                      ) : (
                        (r.reported_number ?? "—")
                      )}
                      <Text size="xs" c="dimmed" className="mono">
                        {shortId(r.reported_account_id)}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <ReasonPill reason={r.reason} />
                    </Table.Td>
                    <Table.Td ta="end">{fmtNum(r.message_count ?? r.envelope_count)}</Table.Td>
                    <Table.Td>
                      {r.reporter_account_id ? (
                        <Anchor component="button" className="mono" size="sm" onClick={() => openAccount(r.reporter_account_id)}>
                          {shortId(r.reporter_account_id)}
                        </Anchor>
                      ) : (
                        "—"
                      )}
                    </Table.Td>
                    <Table.Td>
                      <span className={`pill tone-${r.status === "open" ? "warn" : r.status === "banned" ? "bad" : "off"}`}>
                        {t(`mod.statuses.${r.status}`, { defaultValue: r.status })}
                      </span>
                      {r.resolved_at && (
                        <Text size="xs" c="dimmed">
                          {fmtRelative(r.resolved_at)}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Group gap={6} justify="flex-end" wrap="nowrap">
                        <Button size="xs" variant="default" onClick={() => setOpen(r)}>
                          {t("mod.details")}
                        </Button>
                        {r.status === "open" && (
                          <>
                            <Button size="xs" variant="default" disabled={busy} onClick={() => confirmDismiss(r)}>
                              {t("mod.dismiss")}
                            </Button>
                            <Button size="xs" color="red" variant="light" disabled={busy} onClick={() => setBanning(r)}>
                              {t("mod.ban")}
                            </Button>
                          </>
                        )}
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
          {pages > 1 && (
            <Group justify="space-between" p="md">
              <Text size="sm" c="dimmed">
                {t("common.totalItems", { n: fmtNum(total) })}
              </Text>
              <Pagination total={pages} value={page} onChange={setPage} size="sm" />
            </Group>
          )}
        </div>
      )}

      <Drawer opened={!!open} onClose={() => setOpen(null)} position="right" size={520} title={t("mod.detailTitle")} padding="lg">
        {open && <ReportView id={open.id} />}
      </Drawer>

      <Modal opened={!!banning} onClose={() => setBanning(null)} title={t("mod.banTitle")}>
        {banning && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void resolve(banning, "ban", note.trim() || undefined);
            }}
          >
            <Stack>
              <Text size="sm">{t("mod.banBody", { number: banning.reported_number ?? shortId(banning.reported_account_id) })}</Text>
              <Textarea
                label={t("mod.note")}
                description={t("mod.noteHint")}
                value={note}
                onChange={(e) => setNote(e.currentTarget.value)}
                autosize
                minRows={2}
                maxLength={500}
                data-autofocus
              />
              <Group justify="flex-end">
                <Button variant="default" onClick={() => setBanning(null)}>
                  {t("common.cancel")}
                </Button>
                <Button type="submit" color="red" loading={busy}>
                  {t("mod.banConfirm")}
                </Button>
              </Group>
            </Stack>
          </form>
        )}
      </Modal>
    </div>
  );
}

function ReasonPill({ reason }: { reason: string | null }) {
  const { t } = useTranslation();
  return <span className="pill tone-neutral">{reason ? t(`mod.reasons.${reason}`, { defaultValue: reason }) : "—"}</span>;
}

/** One report, loaded when opened: why it was made and the messages the reporter chose to send. */
function ReportView({ id }: { id: string }) {
  const { t } = useTranslation();
  const q = useAdminQuery<ReportDetail>(`/v1/admin/reports/${encodeURIComponent(id)}`);
  if (q.error) return <ApiErrorAlert error={q.error} onRetry={q.reload} />;
  const r = q.data;
  if (!r) return <Loading />;
  return (
    <Stack gap="md">
      <div className="kv-grid">
        <div>
          <span>{t("mod.reason")}</span>
          <ReasonPill reason={r.reason} />
        </div>
        <div>
          <span>{t("mod.timesReported")}</span>
          <span>{fmtNum(r.report_count)}</span>
        </div>
        <div style={{ gridColumn: "1 / -1" }}>
          <span>{t("mod.reported")}</span>
          <span className="mono">{r.reported_number ?? shortId(r.reported_account_id)}</span>
        </div>
      </div>
      <div>
        <Text fw={600} size="sm" mb={6}>
          {t("mod.comment")}
        </Text>
        <Text size="sm" className="report-text" dir="auto">
          {r.comment || "—"}
        </Text>
      </div>
      <div>
        <Text fw={600} size="sm" mb={6}>
          {t("mod.conversation")}
        </Text>
        {r.messages.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t(r.details_expired ? "mod.detailsExpired" : "mod.noMessages")}
          </Text>
        ) : (
          <>
            <Alert color="yellow" variant="light" icon={<Icon name="alert" size={18} />} mb="sm">
              {t("mod.unverified")}
            </Alert>
            <ol className="transcript">
              {r.messages.map((m, i) => (
                <TranscriptMessage key={i} m={m} />
              ))}
            </ol>
          </>
        )}
      </div>
    </Stack>
  );
}

function TranscriptMessage({ m }: { m: ReportMessage }) {
  const { t } = useTranslation();
  return (
    <li data-from={m.from_reporter ? "reporter" : "reported"}>
      <div className="transcript-head">
        <b>{t(m.from_reporter ? "mod.reporter" : "mod.reported")}</b>
        <span>{fmtDateTime(new Date(m.sent_at).toISOString())}</span>
      </div>
      {m.kind !== "text" && <span className="pill tone-neutral">{t(`mod.kinds.${m.kind}`, { defaultValue: m.kind })}</span>}
      {m.text && (
        <div className="report-text" dir="auto">
          {m.text}
        </div>
      )}
    </li>
  );
}
