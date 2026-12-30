import { Alert, Anchor, Button, Checkbox, Drawer, Group, Modal, Pagination, SegmentedControl, Stack, Switch, Table, Text, TextInput, Textarea } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { modals } from "@mantine/modals";
import { notifications } from "@mantine/notifications";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../components/Icon";
import { ApiErrorAlert, BoolBadge, Copyable, Empty, Loading, PageHeader } from "../components/ui";
import { adminCall, withQuery, backend } from "../lib/api";
import { DASH, fmtDateTime, fmtNum, fmtPhone, fmtRelative, shortId } from "../lib/format";
import { useAdminQuery } from "../lib/hooks";
import { useSession } from "../lib/session";
import type { AccountDetail, AccountList } from "../lib/types";

type AccountRow = AccountList["items"][number];
import { notifyError } from "../lib/errors";

export function Accounts() {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [debounced] = useDebouncedValue(query.trim(), 350);
  const version = useSession((s) => s.version);
  const openAccount = useSession((s) => s.openAccount);
  // Empty search: every account, newest first, a page at a time. Otherwise a search (number,
  // username, account id prefix of at least 4 characters, or a whole phone number with its +).
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<Filter>("all");
  const searching = debounced.length >= 4;
  const tooShort = debounced.length > 0 && !searching;
  // "Today" is the admin's own day: from local midnight.
  const filters = {
    active_hours: filter === "active24" ? 24 : filter === "active48" ? 48 : null,
    created_since: filter === "today" ? new Date().setHours(0, 0, 0, 0) : null,
    with_phone: filter === "phone" ? 1 : null,
  };
  const path = searching
    ? withQuery("/v1/admin/accounts", { query: debounced, limit: 50, ...filters })
    : withQuery("/v1/admin/accounts", { limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE, ...filters });
  const q = useAdminQuery<AccountList>(tooShort ? null : path, null, version);
  const pages = !searching && q.data?.total ? Math.max(1, Math.ceil(q.data.total / PAGE_SIZE)) : 1;
  // A server older than the filters ignores them and lists every account: say so.
  const unfiltered = filter !== "all" && !!q.data && (filter === "phone" ? !q.data.filter?.with_phone : !q.data.filter);
  const [view, setViewState] = useState<View>(loadView);
  const setView = (v: View) => {
    setViewState(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* ignore */
    }
  };
  const systems = (a: AccountRow) => (a.platforms?.length ? a.platforms.map((p) => t(`acc.system.${p}`, { defaultValue: p })).join(", ") : null);
  const status = (a: AccountRow) =>
    a.banned_at ? <span className="pill tone-bad">{t("acc.banned")}</span> : <span className="pill tone-ok">{t("acc.active")}</span>;

  return (
    <div className="page">
      <PageHeader title={t("nav.accounts")} subtitle={t("acc.subtitle")} updatedAt={q.updatedAt} loading={q.loading} onRefresh={q.reload} />
      <TextInput
        size="md"
        placeholder={t("acc.search")}
        leftSection={<Icon name="search" size={18} />}
        value={query}
        onChange={(e) => setQuery(e.currentTarget.value)}
        spellCheck={false}
        autoCapitalize="off"
        autoFocus
        className="search"
      />
      <div className="acc-bar">
        <SegmentedControl
          size="sm"
          value={filter}
          onChange={(v) => {
            setFilter(v as Filter);
            setPage(1);
          }}
          data={FILTERS.map((f) => ({ value: f, label: t(`acc.filter.${f}`) }))}
        />
        <SegmentedControl
          size="sm"
          aria-label={t("acc.view.label")}
          value={view}
          onChange={(v) => setView(v as View)}
          data={VIEWS.map((v) => ({
            value: v,
            label: (
              <span className="acc-view-opt" title={t(`acc.view.${v}`)} aria-label={t(`acc.view.${v}`)}>
                <Icon name={VIEW_ICON[v]} size={17} />
              </span>
            ),
          }))}
        />
      </div>
      {unfiltered && (
        <Alert color="yellow" mb="md">
          {t("acc.filterUnsupported")}
        </Alert>
      )}
      {tooShort && <Empty text={t("acc.hint")} icon="search" />}
      {!tooShort && q.error && <ApiErrorAlert error={q.error} onRetry={q.reload} />}
      {!tooShort && !q.data && !q.error && <Loading />}
      {!tooShort && q.data && !searching && q.data.total != null && (
        <Text size="sm" c="dimmed" mb="xs">
          {t(filter === "all" || unfiltered ? "acc.total" : "acc.totalFiltered", { count: q.data.total })}
        </Text>
      )}
      {!tooShort && q.data && q.data.items.length === 0 && <Empty text={t("acc.none")} icon="users" />}
      {!tooShort && q.data && q.data.items.length > 0 && view === "cards" && (
        <div className="acc-cards">
          {q.data.items.map((a) => (
            <button type="button" key={a.id} className="acc-card" onClick={() => openAccount(a.id)}>
              <span className={`acc-avatar${a.banned_at ? " banned" : ""}`} aria-hidden>
                {(a.username ?? "").slice(0, 1).toUpperCase() || <Icon name="user" size={18} />}
              </span>
              <span className="acc-card-main">
                <span className="acc-card-top">
                  <span className="acc-card-name">{a.username ? `@${a.username}` : (a.number ?? shortId(a.id))}</span>
                  {status(a)}
                </span>
                <span className="acc-card-line">
                  {a.username && a.number ? `${a.number} · ` : ""}
                  <span className="mono">{shortId(a.id)}</span>
                </span>
                {a.phone !== undefined && (
                  <span className="acc-card-line">
                    {t("acc.phone")}: <Phone value={a.phone} />
                  </span>
                )}
                <span className="acc-card-facts">
                  <span>
                    <Icon name="devices" size={14} /> {fmtNum(a.devices)}
                    {systems(a) ? ` · ${systems(a)}` : ""}
                  </span>
                  <span>
                    <Icon name="clock" size={14} /> {a.last_seen_at ? fmtRelative(a.last_seen_at) : DASH}
                  </span>
                  {a.created_at && (
                    <span>
                      <Icon name="plus" size={14} /> {fmtDateTime(a.created_at)}
                    </span>
                  )}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
      {!tooShort && q.data && q.data.items.length > 0 && view === "grid" && (
        <div className="acc-grid">
          {q.data.items.map((a) => (
            <button type="button" key={a.id} className="acc-tile" onClick={() => openAccount(a.id)}>
              <span className={`acc-avatar${a.banned_at ? " banned" : ""}`} aria-hidden>
                {(a.username ?? "").slice(0, 1).toUpperCase() || <Icon name="user" size={18} />}
              </span>
              <span className="acc-tile-name">{a.username ? `@${a.username}` : (a.number ?? shortId(a.id))}</span>
              <span className="acc-tile-sub">{systems(a) ?? DASH}</span>
              <span className="acc-tile-sub">{a.last_seen_at ? fmtRelative(a.last_seen_at) : DASH}</span>
              {a.phone !== undefined && (
                <span className="acc-tile-sub" title={t("acc.phone")}>
                  <Phone value={a.phone} />
                </span>
              )}
              {status(a)}
            </button>
          ))}
        </div>
      )}
      {!tooShort && q.data && q.data.items.length > 0 && view === "table" && (
        <div className="card table-card">
          <Table.ScrollContainer minWidth={1040}>
            <Table verticalSpacing="sm" highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t("acc.number")}</Table.Th>
                  <Table.Th>{t("acc.username")}</Table.Th>
                  <Table.Th>{t("acc.phone")}</Table.Th>
                  <Table.Th>{t("acc.id")}</Table.Th>
                  <Table.Th>{t("acc.created")}</Table.Th>
                  <Table.Th ta="end">{t("acc.devices")}</Table.Th>
                  <Table.Th>{t("acc.systems")}</Table.Th>
                  <Table.Th ta="end">{t("acc.aliases")}</Table.Th>
                  <Table.Th>{t("acc.lastSeen")}</Table.Th>
                  <Table.Th>{t("acc.status")}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {q.data.items.map((a) => (
                  <Table.Tr key={a.id} className="clickable" onClick={() => openAccount(a.id)}>
                    <Table.Td>
                      <Anchor component="button" fw={600}>
                        {a.number ?? DASH}
                      </Anchor>
                    </Table.Td>
                    <Table.Td>{a.username ? `@${a.username}` : DASH}</Table.Td>
                    <Table.Td style={{ whiteSpace: "nowrap" }}>
                      <Phone value={a.phone} />
                    </Table.Td>
                    <Table.Td className="mono">{shortId(a.id)}</Table.Td>
                    <Table.Td>{a.created_at ? fmtDateTime(a.created_at) : DASH}</Table.Td>
                    <Table.Td ta="end">{fmtNum(a.devices)}</Table.Td>
                    <Table.Td>{a.platforms?.length ? a.platforms.map((p) => t(`acc.system.${p}`, { defaultValue: p })).join(", ") : DASH}</Table.Td>
                    <Table.Td ta="end" c={a.aliases ? undefined : "dimmed"}>
                      {a.aliases == null ? DASH : fmtNum(a.aliases)}
                    </Table.Td>
                    <Table.Td>{a.last_seen_at ? fmtRelative(a.last_seen_at) : DASH}</Table.Td>
                    <Table.Td>
                      {a.banned_at ? <span className="pill tone-bad">{t("acc.banned")}</span> : <span className="pill tone-ok">{t("acc.active")}</span>}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </div>
      )}
      {!searching && !tooShort && pages > 1 && (
        <Group justify="center" mt="md">
          <Pagination total={pages} value={page} onChange={setPage} size="sm" />
        </Group>
      )}
    </div>
  );
}

const PAGE_SIZE = 50;
const VIEWS = ["table", "cards", "grid"] as const;
type View = (typeof VIEWS)[number];
const VIEW_ICON = { table: "list", cards: "cards", grid: "grid" } as const;
const VIEW_KEY = "dialog-admin-accounts-view";
/** The choice kept on this device; before one is made, cards on a phone and the table elsewhere. */
function loadView(): View {
  try {
    const v = localStorage.getItem(VIEW_KEY);
    if (v === "table" || v === "cards" || v === "grid") return v;
  } catch {
    /* ignore */
  }
  return window.matchMedia("(max-width: 767px)").matches ? "cards" : "table";
}
const FILTERS = ["all", "active24", "active48", "today", "phone"] as const;
type Filter = (typeof FILTERS)[number];

/** A verified phone number, left to right in every language; a dash when there is none. */
function Phone({ value }: { value: string | null | undefined }) {
  return value ? <bdi dir="ltr">{fmtPhone(value)}</bdi> : DASH;
}

/** Account detail drawer, opened from any screen (useSession.openAccount). */
export function AccountDrawer() {
  const { t } = useTranslation();
  const id = useSession((s) => s.accountId);
  const openAccount = useSession((s) => s.openAccount);
  return (
    <Drawer opened={!!id} onClose={() => openAccount(null)} position="right" size={520} title={t("acc.detail")} padding="lg">
      {id && <AccountView id={id} />}
    </Drawer>
  );
}

function AccountView({ id }: { id: string }) {
  const { t } = useTranslation();
  const version = useSession((s) => s.version);
  const bump = useSession((s) => s.bump);
  const openAccount = useSession((s) => s.openAccount);
  const q = useAdminQuery<AccountDetail>(`/v1/admin/accounts/${encodeURIComponent(id)}`, null, version);
  const [banOpen, setBanOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [badgeOpen, setBadgeOpen] = useState(false);
  const [badgeLabel, setBadgeLabel] = useState("");
  const [nameOpen, setNameOpen] = useState(false);
  const [nameBlock, setNameBlock] = useState(true);

  // The badge is signed here, with the admin key, over the account's current identity key:
  // the apps verify that signature, the server only passes it on.
  const grantBadge = async (identityKey: string) => {
    setBusy(true);
    try {
      const label = badgeLabel.trim();
      const s = await backend.signBadge(id, identityKey, label);
      await adminCall("POST", `/v1/admin/accounts/${encodeURIComponent(id)}/badge`, { label, issued_at: s.time, key: s.key, signature: s.signature });
      notifications.show({ color: "brand", message: t("acc.badgeGranted") });
      setBadgeOpen(false);
      setBadgeLabel("");
      bump();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  const act = async (path: string, body: unknown, ok: string) => {
    setBusy(true);
    try {
      await adminCall("POST", `/v1/admin/accounts/${encodeURIComponent(id)}/${path}`, body);
      notifications.show({ color: "brand", message: ok });
      setBanOpen(false);
      setNameOpen(false);
      setReason("");
      bump();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  // The drawer closes before the lists reload: the deleted account can no longer be read.
  const remove = async () => {
    setBusy(true);
    try {
      await adminCall("POST", `/v1/admin/accounts/${encodeURIComponent(id)}/delete`);
      notifications.show({ color: "brand", message: t("acc.deleted") });
      openAccount(null);
      bump();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  if (q.error) return <ApiErrorAlert error={q.error} onRetry={q.reload} />;
  const a = q.data;
  if (!a) return <Loading />;
  const label = a.number ?? (a.username ? `@${a.username}` : shortId(a.id));

  const confirmUnban = () =>
    modals.openConfirmModal({
      title: t("acc.unbanTitle"),
      children: <Text size="sm">{t("acc.unbanBody", { label })}</Text>,
      labels: { confirm: t("acc.unban"), cancel: t("common.cancel") },
      onConfirm: () => void act("unban", undefined, t("acc.unbanned")),
    });
  const confirmDelete = () =>
    modals.openConfirmModal({
      title: t("acc.deleteTitle"),
      children: <Text size="sm">{t("acc.deleteBody", { label })}</Text>,
      labels: { confirm: t("acc.delete"), cancel: t("common.cancel") },
      confirmProps: { color: "red" },
      onConfirm: () => void remove(),
    });
  const confirmLogout = () =>
    modals.openConfirmModal({
      title: t("acc.logoutTitle"),
      children: <Text size="sm">{t("acc.logoutBody", { label, n: a.devices.length })}</Text>,
      labels: { confirm: t("acc.logout"), cancel: t("common.cancel") },
      confirmProps: { color: "red" },
      onConfirm: () => void act("logout", undefined, t("acc.loggedOut")),
    });

  return (
    <Stack gap="lg">
      <div className="acc-head">
        <div className="acc-avatar">
          <Icon name="user" size={22} />
        </div>
        <div style={{ minWidth: 0 }}>
          <div className="acc-title">{label}</div>
          <div className="acc-sub">
            {a.username ? `@${a.username} · ` : ""}
            {t("acc.since", { date: fmtDateTime(a.created_at) })}
          </div>
        </div>
        {a.banned_at ? <span className="pill tone-bad">{t("acc.banned")}</span> : <span className="pill tone-ok">{t("acc.active")}</span>}
      </div>

      {a.badge && (
        <div className="hint-row">
          <Icon name="okcircle" size={18} />
          <span>{t("acc.badgeHas", { label: a.badge.label })}</span>
        </div>
      )}

      {a.banned_at && (
        <div className="ban-box">
          <b>{t("acc.bannedAt", { date: fmtDateTime(a.banned_at) })}</b>
          {a.ban_reason && <div>{a.ban_reason}</div>}
        </div>
      )}

      <div>
        <div className="field-label">{t("acc.id")}</div>
        <Copyable value={a.id} />
      </div>

      <div className="kv-grid">
        <div>
          <span>{t("acc.totp")}</span>
          <BoolBadge on={a.totp_enabled} />
        </div>
        <div>
          <span>{t("acc.loginApproval")}</span>
          <BoolBadge on={a.login_approval} />
        </div>
        {a.phone !== undefined && (
          <div>
            <span>{t("acc.phone")}</span>
            <b>
              <Phone value={a.phone} />
            </b>
          </div>
        )}
        <div>
          <span>{t("acc.discoverable")}</span>
          <BoolBadge on={a.discoverable} />
        </div>
        <div>
          <span>{t("acc.reportsAgainst")}</span>
          <b className={a.reports_against ? "text-warn" : undefined}>{fmtNum(a.reports_against)}</b>
        </div>
        <div>
          <span>{t("acc.reportsBy")}</span>
          <b>{fmtNum(a.reports_by)}</b>
        </div>
        {a.inactive_delete_days != null && (
          <>
            <div>
              <span>{t("acc.lastActive")}</span>
              <b>{a.last_active_at ? fmtRelative(a.last_active_at) : DASH}</b>
            </div>
            <div>
              <span>{t("acc.inactiveDelete")}</span>
              <b>{a.inactive_delete_days > 0 ? t("acc.inactiveDays", { count: a.inactive_delete_days }) : t("acc.inactiveNever")}</b>
            </div>
            <div>
              <span>{t("acc.inactiveDeleteAt")}</span>
              <b>{a.inactive_delete_at ? fmtDateTime(a.inactive_delete_at) : t("acc.inactiveNever")}</b>
            </div>
          </>
        )}
      </div>

      <div>
        <div className="field-label">
          {t("acc.devices")} ({a.devices.length})
        </div>
        <div className="device-list">
          {a.devices.length === 0 && <Text size="sm" c="dimmed">{t("acc.noDevices")}</Text>}
          {a.devices.map((d) => (
            <div key={d.device_id} className="device">
              <Icon name={d.platform === "desktop" ? "devices" : "phone"} size={18} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="device-name">
                  {d.system ? t(`acc.system.${d.system}`, { defaultValue: d.system }) : t(`acc.platforms.${d.platform ?? "unknown"}`, { defaultValue: d.platform ?? DASH })}
                  <span className="device-id">#{d.device_id}</span>
                  {d.device_id === 1 && <span className="pill tone-neutral">{t("acc.primary")}</span>}
                </div>
                <div className="device-sub">
                  {t("acc.deviceCreated", { date: fmtDateTime(d.created_at) })} · {t("acc.lastSeen", { rel: fmtRelative(d.last_seen_at) })}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {a.aliases && (
        <div>
          <div className="field-label">
            {t("acc.aliases")} ({a.aliases.length})
          </div>
          <div className="device-list">
            {a.aliases.length === 0 && <Text size="sm" c="dimmed">{t("acc.noAliases")}</Text>}
            {a.aliases.map((al) => (
              <div key={al.alias} className="device">
                <Icon name="user" size={18} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="device-name">
                    @{al.alias}
                    {al.display_name && <span className="device-id">{al.display_name}</span>}
                  </div>
                  <div className="device-sub">{t("acc.deviceCreated", { date: fmtDateTime(al.created_at) })}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {a.public_stories !== undefined && (
        <Switch
          checked={a.public_stories}
          disabled={busy}
          onChange={(e) => {
            const on = e.currentTarget.checked;
            void act(`public-stories/${on ? "allow" : "disallow"}`, undefined, t(on ? "acc.publicStoriesOn" : "acc.publicStoriesOff"));
          }}
          label={t("acc.publicStories")}
          description={t("acc.publicStoriesHint")}
          data-public-stories
        />
      )}

      <Group gap="sm">
        {a.banned_at ? (
          <Button variant="default" onClick={confirmUnban} loading={busy} leftSection={<Icon name="unlock" size={16} />}>
            {t("acc.unban")}
          </Button>
        ) : (
          <Button color="red" variant="light" onClick={() => setBanOpen(true)} loading={busy} leftSection={<Icon name="ban" size={16} />}>
            {t("acc.ban")}
          </Button>
        )}
        <Button variant="default" onClick={confirmLogout} loading={busy} disabled={a.devices.length === 0} leftSection={<Icon name="logout" size={16} />}>
          {t("acc.logout")}
        </Button>
        <Button color="red" variant="light" onClick={confirmDelete} loading={busy} leftSection={<Icon name="trash" size={16} />}>
          {t("acc.delete")}
        </Button>
        {a.username && (
          <Button
            variant="default"
            loading={busy}
            onClick={() => {
              setNameBlock(true);
              setNameOpen(true);
            }}
            leftSection={<Icon name="ban" size={16} />}
          >
            {t("acc.nameRemove")}
          </Button>
        )}
        {a.badge ? (
          <Button
            variant="default"
            loading={busy}
            onClick={() =>
              modals.openConfirmModal({
                title: t("acc.badgeRemoveTitle"),
                children: <Text size="sm">{t("acc.badgeRemoveBody", { label })}</Text>,
                labels: { confirm: t("acc.badgeRemove"), cancel: t("common.cancel") },
                onConfirm: () => void act("unbadge", undefined, t("acc.badgeRemoved")),
              })
            }
          >
            {t("acc.badgeRemove")}
          </Button>
        ) : (
          a.identity_key && (
            <Button variant="default" loading={busy} disabled={!!a.banned_at} onClick={() => setBadgeOpen(true)} leftSection={<Icon name="okcircle" size={16} />}>
              {t("acc.badgeGrant")}
            </Button>
          )
        )}
      </Group>

      <Modal opened={badgeOpen} onClose={() => setBadgeOpen(false)} title={t("acc.badgeTitle")}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (badgeLabel.trim() && a.identity_key) void grantBadge(a.identity_key);
          }}
        >
          <Stack>
            <Text size="sm">{t("acc.badgeBody", { label })}</Text>
            <TextInput
              label={t("acc.badgeLabel")}
              description={t("acc.badgeLabelHint")}
              placeholder="Dialog Support"
              value={badgeLabel}
              onChange={(e) => setBadgeLabel(e.currentTarget.value)}
              maxLength={40}
              required
              data-autofocus
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setBadgeOpen(false)}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" loading={busy} disabled={!badgeLabel.trim()}>
                {t("acc.badgeGrant")}
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>

      <Modal opened={nameOpen} onClose={() => setNameOpen(false)} title={t("acc.nameRemoveTitle")}>
        <Stack gap="md">
          <Text size="sm">{t("acc.nameRemoveBody", { name: `@${a.username ?? ""}` })}</Text>
          <Checkbox
            checked={nameBlock}
            onChange={(e) => setNameBlock(e.currentTarget.checked)}
            label={t("acc.nameRemoveBlock")}
            description={t("acc.nameRemoveBlockHint")}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setNameOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button color="red" loading={busy} onClick={() => void act("username/remove", { block: nameBlock }, t("acc.nameRemoved"))}>
              {t("acc.nameRemove")}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal opened={banOpen} onClose={() => setBanOpen(false)} title={t("acc.banTitle")}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim()) void act("ban", { reason: reason.trim() }, t("acc.bannedOk"));
          }}
        >
          <Stack>
            <Text size="sm">{t("acc.banBody", { label })}</Text>
            <Textarea
              label={t("acc.reason")}
              value={reason}
              onChange={(e) => setReason(e.currentTarget.value)}
              autosize
              minRows={2}
              maxLength={500}
              required
              data-autofocus
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setBanOpen(false)}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" color="red" loading={busy} disabled={!reason.trim()}>
                {t("acc.banConfirm")}
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>
    </Stack>
  );
}
