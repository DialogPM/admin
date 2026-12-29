// How much stories are used, and the public ones there are now (docs/ADMIN-API.md). Of an
// ordinary story the server knows that an account posted one, its kind and when: never what it
// says or who received it. Public stories are for everyone, so their text is shown here.
import { ActionIcon, Anchor, Badge, Group, Pagination, SegmentedControl, SimpleGrid, Table, Text, Tooltip } from "@mantine/core";
import { modals } from "@mantine/modals";
import { notifications } from "@mantine/notifications";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Chart } from "../components/charts";
import { Icon } from "../components/Icon";
import { ApiErrorAlert, Card, Empty, Kpi, Loading, PageHeader } from "../components/ui";
import { adminCall, withQuery } from "../lib/api";
import { notifyError } from "../lib/errors";
import { DASH, fmtDate, fmtDateTime, fmtNum, fmtRelative } from "../lib/format";
import { useAdminQuery } from "../lib/hooks";
import { useSession } from "../lib/session";
import { STORY_KINDS, type PublicStories, type PublicStory, type StoryAuthors, type StoryCounts, type StoryStats } from "../lib/types";

const AUTHORS_PAGE = 20;
const PERIODS = [7, 30, 90];

const iso = (ms: number) => new Date(ms).toISOString();
const sum = (c: StoryCounts) => STORY_KINDS.reduce((n, k) => n + c[k], 0);
const who = (a: { number: string | null; username: string | null }) => a.number ?? (a.username ? `@${a.username}` : DASH);

export function Stories() {
  const { t } = useTranslation();
  const openAccount = useSession((s) => s.openAccount);
  const version = useSession((s) => s.version);
  const bump = useSession((s) => s.bump);
  const [days, setDays] = useState(30);
  const [page, setPage] = useState(1);
  const stats = useAdminQuery<StoryStats>(withQuery("/v1/admin/stories", { days }), null, version);
  const authors = useAdminQuery<StoryAuthors>(
    withQuery("/v1/admin/stories/authors", { days, limit: AUTHORS_PAGE, offset: (page - 1) * AUTHORS_PAGE }),
    null,
    version,
  );
  const now = useAdminQuery<PublicStories>("/v1/admin/stories/public", null, version);
  const reload = () => {
    stats.reload();
    authors.reload();
    now.reload();
  };

  const remove = async (id: string) => {
    try {
      await adminCall("POST", `/v1/admin/stories/${encodeURIComponent(id)}/delete`);
      notifications.show({ color: "brand", message: t("stories.deleted") });
      bump();
    } catch (e) {
      notifyError(e);
    }
  };
  const confirmDelete = (s: PublicStory) =>
    modals.openConfirmModal({
      title: t("stories.deleteTitle"),
      children: <Text size="sm">{t("stories.deleteBody")}</Text>,
      labels: { confirm: t("stories.delete"), cancel: t("common.cancel") },
      confirmProps: { color: "red" },
      onConfirm: () => void remove(s.id),
    });

  const s = stats.data;
  const pages = authors.data ? Math.ceil(authors.data.total / AUTHORS_PAGE) : 0;
  return (
    <div className="page">
      <PageHeader
        title={t("nav.stories")}
        subtitle={t("stories.subtitle")}
        updatedAt={stats.updatedAt}
        loading={stats.loading || authors.loading || now.loading}
        onRefresh={reload}
      />
      {stats.error && <ApiErrorAlert error={stats.error} onRetry={stats.reload} />}
      {!s && !stats.error && <Loading />}
      {s && !s.enabled && (
        <div className="hint-row" style={{ marginBottom: 16 }}>
          <Icon name="info" size={18} />
          <span>{t("stories.off")}</span>
        </div>
      )}
      {s && (
        <>
          <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="md" mb="md">
            <Kpi icon="camera" label={t("stories.total")} value={fmtNum(s.total)} hint={t("att.days", { n: s.days })} />
            <Kpi icon="users" label={t("stories.authors")} value={fmtNum(s.authors)} hint={t("att.days", { n: s.days })} />
            <Kpi icon="globe" label={t("stories.public")} value={fmtNum(sum(s.public))} hint={t("att.days", { n: s.days })} />
            <Kpi icon="eye" label={t("stories.now")} value={now.data ? fmtNum(now.data.items.length) : DASH} />
          </SimpleGrid>
          <Card
            title={t("stories.usage")}
            icon="activity"
            extra={
              <SegmentedControl
                size="xs"
                value={String(days)}
                onChange={(v) => {
                  setDays(Number(v));
                  setPage(1);
                }}
                data={PERIODS.map((d) => ({ value: String(d), label: t("att.days", { n: d }) }))}
              />
            }
          >
            <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
              <div className="chart-box">
                <div className="chart-head">
                  <span>{t("stories.perDay")}</span>
                  <b>{fmtNum(s.total)}</b>
                </div>
                <Chart data={s.series.map((d) => ({ date: d.date, value: sum(d.private) + sum(d.public) }))} kind="bar" label={t("stories.perDay")} />
              </div>
              <div className="chart-box">
                <div className="chart-head">
                  <span>{t("stories.authorsPerDay")}</span>
                </div>
                <Chart data={s.series.map((d) => ({ date: d.date, value: d.authors }))} color="#8b5cf6" kind="bar" label={t("stories.authorsPerDay")} />
              </div>
            </SimpleGrid>
            <Table verticalSpacing="xs" mt="md">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t("stories.kind")}</Table.Th>
                  <Table.Th ta="end">{t("stories.private")}</Table.Th>
                  <Table.Th ta="end">{t("stories.public")}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {STORY_KINDS.map((k) => (
                  <Table.Tr key={k}>
                    <Table.Td>{t(`stories.kinds.${k}`)}</Table.Td>
                    <Table.Td ta="end">{fmtNum(s.private[k])}</Table.Td>
                    <Table.Td ta="end">{fmtNum(s.public[k])}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
            <Text size="xs" c="dimmed" mt="sm">
              {t("stories.note", { days: s.keep_days })}
            </Text>
          </Card>
        </>
      )}

      {s && (
        <Card title={t("stories.now")} icon="globe">
          {now.error && <ApiErrorAlert error={now.error} onRetry={now.reload} />}
          {!now.data && !now.error && <Loading />}
          {now.data && now.data.items.length === 0 && <Empty text={t("stories.nowNone")} icon="globe" />}
          {now.data && now.data.items.length > 0 && (
            <Table className="stack" verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t("att.account")}</Table.Th>
                  <Table.Th>{t("stories.content")}</Table.Th>
                  <Table.Th ta="end">{t("stories.views")}</Table.Th>
                  <Table.Th>{t("stories.posted")}</Table.Th>
                  <Table.Th>{t("stories.ends")}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {now.data.items.map((p) => (
                  <Table.Tr key={p.id} data-public-story={p.id}>
                    <Table.Td>
                      <Anchor component="button" fw={600} size="sm" onClick={() => openAccount(p.account_id)}>
                        {who(p)}
                      </Anchor>
                    </Table.Td>
                    <Table.Td style={{ maxWidth: 340 }}>
                      <Group gap={6}>
                        <Badge color={p.kind === "photo" ? "brand" : "gray"} variant="light" size="sm">
                          {t(`stories.kinds.${p.kind === "photo" ? "photo" : p.text ? "text" : "link"}`)}
                        </Badge>
                        {!p.shown && (
                          <Badge color="orange" variant="light" size="sm">
                            {t("stories.hidden")}
                          </Badge>
                        )}
                      </Group>
                      {p.text && (
                        <Text size="sm" lineClamp={3} mt={4} dir="auto">
                          {p.text}
                        </Text>
                      )}
                      {/* Not a link: it is somebody else's address. */}
                      {p.link && (
                        <Text size="xs" c="dimmed" truncate mt={2} dir="ltr" title={p.link}>
                          {p.link}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td ta="end" fw={600}>
                      {fmtNum(p.views)}
                    </Table.Td>
                    <Table.Td>
                      <Tooltip label={fmtDateTime(iso(p.created_at))}>
                        <span>{fmtRelative(iso(p.created_at))}</span>
                      </Tooltip>
                    </Table.Td>
                    <Table.Td>{fmtDateTime(iso(p.expires_at))}</Table.Td>
                    <Table.Td ta="end">
                      <Tooltip label={t("stories.delete")}>
                        <ActionIcon variant="light" color="red" onClick={() => confirmDelete(p)} aria-label={t("stories.delete")}>
                          <Icon name="trash" size={16} />
                        </ActionIcon>
                      </Tooltip>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Card>
      )}

      {s && (
        <Card title={t("stories.authors")} icon="users">
          {authors.error && <ApiErrorAlert error={authors.error} onRetry={authors.reload} />}
          {!authors.data && !authors.error && <Loading />}
          {authors.data && authors.data.items.length === 0 && <Empty text={t("stories.none")} icon="users" />}
          {authors.data && authors.data.items.length > 0 && (
            <Table className="stack" verticalSpacing="xs" highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t("att.account")}</Table.Th>
                  <Table.Th>{t("acc.username")}</Table.Th>
                  <Table.Th ta="end">{t("nav.stories")}</Table.Th>
                  <Table.Th ta="end">{t("stories.public")}</Table.Th>
                  <Table.Th>{t("stories.last")}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {authors.data.items.map((a) => (
                  <Table.Tr key={a.account_id} className="clickable" onClick={() => openAccount(a.account_id)} data-story-author={a.account_id}>
                    <Table.Td>
                      <Anchor component="button" fw={600} size="sm">
                        {who(a)}
                      </Anchor>
                    </Table.Td>
                    <Table.Td>{a.username ? `@${a.username}` : DASH}</Table.Td>
                    <Table.Td ta="end" fw={600}>
                      {fmtNum(a.stories)}
                    </Table.Td>
                    <Table.Td ta="end" c={a.public ? undefined : "dimmed"}>
                      {fmtNum(a.public)}
                    </Table.Td>
                    <Table.Td>{fmtDate(a.last_at)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
          {pages > 1 && (
            <Group justify="center" mt="md">
              <Pagination total={pages} value={page} onChange={setPage} size="sm" />
            </Group>
          )}
        </Card>
      )}
    </div>
  );
}
