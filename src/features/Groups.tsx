// Groups (docs/ADMIN-API.md): what the server holds about each classic group. Who created it,
// who is in it, its rules, its invite link, its public @name if it has one and the minute it
// last carried a message (to tell live groups from abandoned ones). Never its name,
// description, picture, messages or who sent them: the server cannot read or does not keep them.
import { Anchor, Badge, Drawer, Group, Pagination, SegmentedControl, Table, Text, TextInput, Tooltip } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../components/Icon";
import { ApiErrorAlert, Copyable, Empty, Loading, PageHeader } from "../components/ui";
import { withQuery } from "../lib/api";
import { fmtDateTime, fmtDuration, fmtNum, fmtRelative, shortId } from "../lib/format";
import { useAdminQuery } from "../lib/hooks";
import { useSession } from "../lib/session";
import type { AdminGroup, AdminGroupDetail, AdminGroups } from "../lib/types";

const PAGE_SIZE = 50;
const FILTERS = ["all", "public", "link"] as const;
type Filter = (typeof FILTERS)[number];

/** The admin API gives times as unix milliseconds. */
const isoOf = (ms: number) => new Date(ms).toISOString();

function When({ ms }: { ms: number | null | undefined }) {
  // Undefined: a server older than the field.
  if (ms == null) return <span>—</span>;
  return (
    <Tooltip label={fmtDateTime(isoOf(ms))}>
      <span>{fmtRelative(isoOf(ms))}</span>
    </Tooltip>
  );
}

/**
 * When the group last carried a message. Without one it says why: a group of one never sends
 * anything to the server, and any other has simply not written since the server began
 * recording it. Undefined: a server older than the field.
 */
function LastMessage({ g, full }: { g: AdminGroup; full?: boolean }) {
  const { t } = useTranslation();
  if (g.last_message_at === undefined) return <span>—</span>;
  if (g.last_message_at === null) {
    const alone = g.members <= 1;
    return (
      <Tooltip multiline w={280} label={t(alone ? "groups.lastMessageAloneHint" : "groups.lastMessageNoneHint")}>
        <Text span inherit c="dimmed">
          {t(alone ? "groups.lastMessageAlone" : "groups.lastMessageNone")}
        </Text>
      </Tooltip>
    );
  }
  return full ? <span>{fmtDateTime(isoOf(g.last_message_at))}</span> : <When ms={g.last_message_at} />;
}

/** What the group is known by: its public @name, else the start of its id. */
function GroupName({ g }: { g: AdminGroup }) {
  const { t } = useTranslation();
  return g.public_name ? (
    <Text fw={600} size="sm">
      @{g.public_name}
    </Text>
  ) : (
    <Tooltip label={t("groups.nameHidden")}>
      <Text size="sm" className="mono" c="dimmed">
        {shortId(g.id)}
      </Text>
    </Tooltip>
  );
}

function Flags({ g }: { g: AdminGroup }) {
  const { t } = useTranslation();
  return (
    <Group gap={4} mt={4}>
      {g.public_name && (
        <Badge color="brand" variant="light" size="sm">
          {t("groups.public")}
        </Badge>
      )}
      {g.invite_link && !g.public_name && (
        <Badge color="blue" variant="light" size="sm">
          {t("groups.link")}
        </Badge>
      )}
      {g.invite_approval && (
        <Badge color="gray" variant="light" size="sm">
          {t("groups.approval")}
        </Badge>
      )}
      {g.only_admins_send && (
        <Badge color="orange" variant="light" size="sm">
          {t("groups.adminsSend")}
        </Badge>
      )}
    </Group>
  );
}

function Creator({ g }: { g: AdminGroup }) {
  const { t } = useTranslation();
  const openAccount = useSession((s) => s.openAccount);
  if (!g.creator_number)
    return (
      <Text size="sm" c="dimmed">
        {t("groups.creatorGone")}
      </Text>
    );
  return (
    <div>
      <Anchor component="button" className="mono" size="sm" onClick={() => openAccount(g.created_by)}>
        {g.creator_number}
      </Anchor>
      {g.creator_username && (
        <Text size="xs" c="dimmed">
          @{g.creator_username}
        </Text>
      )}
    </div>
  );
}

export function Groups() {
  const { t } = useTranslation();
  const version = useSession((s) => s.version);
  const [search, setSearch] = useState("");
  const [query] = useDebouncedValue(search.trim(), 300);
  const [filter, setFilter] = useState<Filter>("all");
  // The page belongs to one search and filter: another one starts at its first page.
  const [at, setAt] = useState({ key: "", page: 1 });
  const key = `${filter} ${query}`;
  const page = at.key === key ? at.page : 1;
  const setPage = (p: number) => setAt({ key, page: p });
  const [open, setOpen] = useState<string | null>(null);

  const q = useAdminQuery<AdminGroups>(
    withQuery("/v1/admin/groups/list", { limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE, filter, ...(query ? { query } : {}) }),
    null,
    version,
  );
  const items = q.data?.items ?? [];
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / PAGE_SIZE)) : 1;
  // A server that does not know the list yet answers 404 (or 400: "list" is not a group id).
  const old = !!q.error && (q.error.status === 404 || q.error.status === 400) && !query;

  return (
    <div className="page">
      <PageHeader title={t("nav.groups")} subtitle={t("groups.subtitle")} updatedAt={q.updatedAt} loading={q.loading} onRefresh={q.reload} />
      <div className="acc-bar">
        <TextInput
          placeholder={t("groups.search")}
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
          leftSection={<Icon name="search" size={16} />}
          maxLength={64}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          style={{ flex: 1, minWidth: 200 }}
          data-groups-search
        />
        <SegmentedControl
          size="xs"
          value={filter}
          onChange={(v) => setFilter(v as Filter)}
          data={FILTERS.map((f) => ({ value: f, label: t(`groups.filter.${f}`) }))}
          data-groups-filter
        />
      </div>
      {old && <Empty text={t("groups.oldServer")} icon="info" />}
      {q.error && !old && <ApiErrorAlert error={q.error} onRetry={q.reload} />}
      {!q.data && !q.error && <Loading />}
      {q.data && items.length === 0 && <Empty text={t(query || filter !== "all" ? "groups.noMatch" : "groups.empty")} icon="search" />}
      {items.length > 0 && (
        <div className="card table-card">
          <Table className="stack" verticalSpacing="sm" highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t("groups.group")}</Table.Th>
                <Table.Th>{t("groups.creator")}</Table.Th>
                <Table.Th ta="end">{t("groups.members")}</Table.Th>
                <Table.Th>{t("groups.created")}</Table.Th>
                <Table.Th>{t("groups.lastJoin")}</Table.Th>
                <Table.Th>{t("groups.lastMessage")}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {items.map((g) => (
                <Table.Tr key={g.id} data-group={g.id} style={{ cursor: "pointer" }} onClick={() => setOpen(g.id)}>
                  <Table.Td>
                    <GroupName g={g} />
                    <Flags g={g} />
                  </Table.Td>
                  <Table.Td onClick={(e) => e.stopPropagation()}>
                    <Creator g={g} />
                  </Table.Td>
                  <Table.Td ta="end">
                    <Tooltip label={t("groups.adminsCount", { n: fmtNum(g.admins) })}>
                      <span>{fmtNum(g.members)}</span>
                    </Tooltip>
                  </Table.Td>
                  <Table.Td>
                    <When ms={g.created_at} />
                  </Table.Td>
                  <Table.Td>
                    <When ms={g.last_joined_at} />
                  </Table.Td>
                  <Table.Td>
                    <LastMessage g={g} />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          <Group justify="space-between" p="md">
            <Text size="xs" c="dimmed">
              {t("groups.total", { n: fmtNum(q.data?.total ?? 0) })}
            </Text>
            {pages > 1 && <Pagination total={pages} value={page} onChange={setPage} size="sm" />}
          </Group>
        </div>
      )}
      <Text size="xs" c="dimmed" mt="sm">
        {t("groups.note")}
      </Text>
      <Drawer opened={!!open} onClose={() => setOpen(null)} position="right" size={520} title={t("groups.detail")} padding="lg">
        {open && <GroupDetail id={open} onClose={() => setOpen(null)} />}
      </Drawer>
    </div>
  );
}

function Row({ label, wide, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div style={wide ? { gridColumn: "1 / -1" } : undefined}>
      <span>{label}</span>
      <span>{children}</span>
    </div>
  );
}

function GroupDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const version = useSession((s) => s.version);
  const openAccount = useSession((s) => s.openAccount);
  const q = useAdminQuery<AdminGroupDetail>(`/v1/admin/groups/${encodeURIComponent(id)}`, null, version);
  if (q.error) return <ApiErrorAlert error={q.error} onRetry={q.reload} />;
  const g = q.data;
  if (!g) return <Loading />;
  const yes = (on: boolean) => t(on ? "common.on" : "common.off");
  return (
    <div data-group-detail>
      <GroupName g={g} />
      <Flags g={g} />
      <div className="kv-grid" style={{ marginTop: 16 }}>
        <Row label={t("groups.id")} wide>
          <Copyable value={g.id} />
        </Row>
        <Row label={t("groups.creator")}>
          <Creator g={g} />
        </Row>
        <Row label={t("groups.created")}>{fmtDateTime(isoOf(g.created_at))}</Row>
        <Row label={t("groups.lastMessage")}><LastMessage g={g} full /></Row>
        <Row label={t("groups.members")}>
          {fmtNum(g.members)} · {t("groups.adminsCount", { n: fmtNum(g.admins) })}
        </Row>
        <Row label={t("groups.inviteLink")} wide>{g.invite_link ? (g.invite_approval ? t("groups.linkApproval") : t("groups.linkOpen")) : t("common.off")}</Row>
        <Row label={t("groups.requests")}>{fmtNum(g.join_requests)}</Row>
        <Row label={t("groups.bans")}>{fmtNum(g.bans)}</Row>
        <Row label={t("groups.adminsSend")}>{yes(g.only_admins_send)}</Row>
        <Row label={t("groups.adminsEdit")}>{yes(g.only_admins_edit)}</Row>
        <Row label={t("groups.hideMembers")}>{yes(g.hide_members)}</Row>
        <Row label={t("groups.disappearing")}>{g.disappearing_seconds > 0 ? fmtDuration(g.disappearing_seconds) : t("common.off")}</Row>
      </div>
      <Text fw={600} size="sm" mt="lg" mb={6}>
        {t("groups.memberList")}
      </Text>
      {g.member_list.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t("groups.noMembers")}
        </Text>
      ) : (
        <Table verticalSpacing={6}>
          <Table.Tbody>
            {g.member_list.map((m) => (
              <Table.Tr key={m.account_id} data-member={m.account_id}>
                <Table.Td>
                  <Anchor
                    component="button"
                    className="mono"
                    size="sm"
                    onClick={() => {
                      onClose();
                      openAccount(m.account_id);
                    }}
                  >
                    {m.number}
                  </Anchor>
                  {m.username && (
                    <Text size="xs" c="dimmed">
                      @{m.username}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  <Group gap={4}>
                    {m.role === "admin" && (
                      <Badge color="brand" variant="light" size="sm">
                        {t("groups.admin")}
                      </Badge>
                    )}
                    {m.banned_at && (
                      <Badge color="red" variant="light" size="sm">
                        {t("groups.banned")}
                      </Badge>
                    )}
                  </Group>
                </Table.Td>
                <Table.Td ta="end">
                  <Text size="xs" c="dimmed">
                    <When ms={m.joined_at} />
                  </Text>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </div>
  );
}
