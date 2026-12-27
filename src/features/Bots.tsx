// Bots (docs/API.md section 22): every bot with its owner. The operator can switch one off
// (its token is refused and nobody can start it, but nothing is lost) or delete it.
import { ActionIcon, Anchor, Badge, Group, Table, Text, TextInput, Tooltip } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { modals } from "@mantine/modals";
import { notifications } from "@mantine/notifications";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../components/Icon";
import { ApiErrorAlert, Empty, Loading, PageHeader } from "../components/ui";
import { adminCall, withQuery } from "../lib/api";
import { notifyError } from "../lib/errors";
import { fmtDateTime, fmtNum, fmtRelative } from "../lib/format";
import { useAdminQuery } from "../lib/hooks";
import { useSession } from "../lib/session";
import type { AdminBot, AdminBots } from "../lib/types";

/** The admin API gives times as unix milliseconds. */
const isoOf = (ms: number) => new Date(ms).toISOString();

export function Bots() {
  const { t } = useTranslation();
  const version = useSession((s) => s.version);
  const bump = useSession((s) => s.bump);
  const openAccount = useSession((s) => s.openAccount);
  const [search, setSearch] = useState("");
  const [query] = useDebouncedValue(search.trim(), 300);
  const q = useAdminQuery<AdminBots>(query ? withQuery("/v1/admin/bots", { q: query }) : "/v1/admin/bots", null, version);

  const act = async (bot: AdminBot, action: "disable" | "enable" | "delete") => {
    try {
      await adminCall("POST", `/v1/admin/bots/${encodeURIComponent(bot.id)}/${action}`, {});
      notifications.show({ color: "brand", message: t(`bots.done.${action}`, { name: `@${bot.username}` }) });
      bump();
    } catch (e) {
      notifyError(e);
    }
  };

  const confirm = (bot: AdminBot, action: "disable" | "delete") =>
    modals.openConfirmModal({
      title: t(`bots.${action}Title`, { name: `@${bot.username}` }),
      children: <Text size="sm">{t(`bots.${action}Body`)}</Text>,
      labels: { confirm: t(`bots.${action}`), cancel: t("common.cancel") },
      confirmProps: { color: "red" },
      onConfirm: () => void act(bot, action),
    });

  const items = q.data?.items ?? [];
  return (
    <div className="page">
      <PageHeader title={t("nav.bots")} subtitle={t("bots.subtitle")} updatedAt={q.updatedAt} loading={q.loading} onRefresh={q.reload} />
      <TextInput
        placeholder={t("bots.search")}
        value={search}
        onChange={(e) => setSearch(e.currentTarget.value)}
        leftSection={<Icon name="search" size={16} />}
        maxLength={64}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        data-bots-search
      />
      {q.error && <ApiErrorAlert error={q.error} onRetry={q.reload} />}
      {!q.data && !q.error && <Loading />}
      {q.data && items.length === 0 && <Empty text={t(query ? "bots.noMatch" : "bots.empty")} icon="search" />}
      {items.length > 0 && (
        <div className="card table-card">
          <Table className="stack" verticalSpacing="sm" highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t("bots.bot")}</Table.Th>
                <Table.Th>{t("bots.owner")}</Table.Th>
                <Table.Th ta="end">{t("bots.subscribers")}</Table.Th>
                <Table.Th>{t("bots.created")}</Table.Th>
                <Table.Th>{t("bots.state")}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {items.map((b) => (
                <Table.Tr key={b.id} data-bot={b.username}>
                  <Table.Td>
                    <Text fw={600} size="sm">
                      {b.name}
                    </Text>
                    <Text size="xs" c="dimmed" className="mono">
                      @{b.username}
                    </Text>
                    {b.about && (
                      <Text size="xs" c="dimmed" lineClamp={2} maw={360}>
                        {b.about}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Anchor component="button" className="mono" size="sm" onClick={() => openAccount(b.owner_account_id)}>
                      {b.owner_number}
                    </Anchor>
                  </Table.Td>
                  <Table.Td ta="end">
                    <Tooltip label={t("bots.pending", { n: fmtNum(b.pending_updates) })}>
                      <span>{fmtNum(b.subscribers)}</span>
                    </Tooltip>
                  </Table.Td>
                  <Table.Td>
                    <Tooltip label={fmtDateTime(isoOf(b.created_at))}>
                      <span>{fmtRelative(isoOf(b.created_at))}</span>
                    </Tooltip>
                  </Table.Td>
                  <Table.Td>
                    {b.disabled_at ? (
                      <Tooltip label={fmtDateTime(isoOf(b.disabled_at))}>
                        <Badge color="red" variant="light">
                          {t("bots.off")}
                        </Badge>
                      </Tooltip>
                    ) : (
                      <Badge color="brand" variant="light">
                        {t("bots.on")}
                      </Badge>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Group gap={4} justify="flex-end" wrap="nowrap">
                      {b.disabled_at ? (
                        <Tooltip label={t("bots.enable")}>
                          <ActionIcon variant="subtle" color="gray" onClick={() => void act(b, "enable")} aria-label={t("bots.enable")} data-bot-enable>
                            <Icon name="okcircle" size={17} />
                          </ActionIcon>
                        </Tooltip>
                      ) : (
                        <Tooltip label={t("bots.disable")}>
                          <ActionIcon variant="subtle" color="gray" onClick={() => confirm(b, "disable")} aria-label={t("bots.disable")} data-bot-disable>
                            <Icon name="ban" size={17} />
                          </ActionIcon>
                        </Tooltip>
                      )}
                      <Tooltip label={t("bots.delete")}>
                        <ActionIcon variant="subtle" color="red" onClick={() => confirm(b, "delete")} aria-label={t("bots.delete")} data-bot-delete>
                          <Icon name="trash" size={17} />
                        </ActionIcon>
                      </Tooltip>
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          {q.data && q.data.total > items.length && (
            <Text size="xs" c="dimmed" p="sm">
              {t("bots.more", { shown: fmtNum(items.length), total: fmtNum(q.data.total) })}
            </Text>
          )}
        </div>
      )}
    </div>
  );
}
