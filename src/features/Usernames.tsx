// Usernames nobody can take: names that would pass for the service itself (support, admin).
// Adding one first shows which accounts hold a matching name; they lose it, nothing else.
import { ActionIcon, Button, Checkbox, Group, Modal, Stack, Table, Text, TextInput, Tooltip } from "@mantine/core";
import { modals } from "@mantine/modals";
import { notifications } from "@mantine/notifications";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../components/Icon";
import { ApiErrorAlert, Card, Empty, Loading, PageHeader } from "../components/ui";
import { adminCall, withQuery } from "../lib/api";
import { notifyError } from "../lib/errors";
import { fmtDateTime, fmtNum, fmtRelative } from "../lib/format";
import { useAdminQuery } from "../lib/hooks";
import { useSession } from "../lib/session";
import type { BlockedUsernames, UsernameMatches } from "../lib/types";

export function Usernames() {
  const { t } = useTranslation();
  const version = useSession((s) => s.version);
  const bump = useSession((s) => s.bump);
  const q = useAdminQuery<BlockedUsernames>("/v1/admin/usernames", null, version);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<UsernameMatches | null>(null);
  const [release, setRelease] = useState(true);

  // What the pattern would take away, before anything is blocked.
  const check = async () => {
    if (!value.trim()) return;
    setBusy(true);
    try {
      setPreview(await adminCall<UsernameMatches>("GET", withQuery("/v1/admin/usernames/matches", { pattern: value.trim() })));
      setRelease(true);
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  const block = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const r = await adminCall<{ pattern: string; released: number }>("POST", "/v1/admin/usernames/block", { pattern: preview.pattern, release });
      notifications.show({ color: "brand", message: t("names.blocked", { pattern: r.pattern, count: r.released }) });
      setPreview(null);
      setValue("");
      bump();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  const unblock = (pattern: string) =>
    modals.openConfirmModal({
      title: t("names.unblockTitle"),
      children: <Text size="sm">{t("names.unblockBody", { pattern })}</Text>,
      labels: { confirm: t("names.unblock"), cancel: t("common.cancel") },
      onConfirm: async () => {
        try {
          await adminCall("POST", "/v1/admin/usernames/unblock", { pattern });
          bump();
        } catch (e) {
          notifyError(e);
        }
      },
    });

  const items = q.data?.items ?? [];
  return (
    <div className="page">
      <PageHeader title={t("nav.usernames")} subtitle={t("names.subtitle")} updatedAt={q.updatedAt} loading={q.loading} onRefresh={q.reload} />
      <Card title={t("names.add")} icon="ban">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void check();
          }}
        >
          <Group align="flex-end" wrap="nowrap">
            <TextInput
              style={{ flex: 1 }}
              label={t("names.name")}
              description={t("names.hint")}
              placeholder="support"
              value={value}
              onChange={(e) => setValue(e.currentTarget.value)}
              maxLength={40}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
            <Button type="submit" loading={busy && !preview} disabled={!value.trim()}>
              {t("names.check")}
            </Button>
          </Group>
        </form>
      </Card>
      {q.error && <ApiErrorAlert error={q.error} onRetry={q.reload} />}
      {!q.data && !q.error && <Loading />}
      {q.data && items.length === 0 && <Empty text={t("names.empty")} icon="ban" />}
      {items.length > 0 && (
        <div className="card table-card">
          <Table className="stack" verticalSpacing="sm" highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t("names.name")}</Table.Th>
                <Table.Th>{t("names.covers")}</Table.Th>
                <Table.Th>{t("names.since")}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {items.map((i) => (
                <Table.Tr key={i.pattern}>
                  <Table.Td className="mono" fw={600}>
                    {i.pattern}
                  </Table.Td>
                  <Table.Td>
                    <Text size="sm" c="dimmed">
                      {t(`names.kind.${kindOf(i.pattern)}`, { name: i.pattern.replace(/\*/g, "") })}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Tooltip label={fmtDateTime(isoOf(i.created_at))}>
                      <span>{fmtRelative(isoOf(i.created_at))}</span>
                    </Tooltip>
                  </Table.Td>
                  <Table.Td ta="end">
                    <Tooltip label={t("names.unblock")}>
                      <ActionIcon variant="subtle" color="gray" onClick={() => unblock(i.pattern)} aria-label={t("names.unblock")}>
                        <Icon name="trash" size={17} />
                      </ActionIcon>
                    </Tooltip>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </div>
      )}

      <Modal opened={!!preview} onClose={() => setPreview(null)} title={t("names.confirmTitle", { pattern: preview?.pattern ?? "" })}>
        {preview && (
          <Stack>
            <Text size="sm">{t(`names.kind.${kindOf(preview.pattern)}`, { name: preview.pattern.replace(/\*/g, "") })}</Text>
            {preview.count === 0 ? (
              <Text size="sm" c="dimmed">
                {t("names.nobody")}
              </Text>
            ) : (
              <>
                <Text size="sm">{t("names.holders", { count: preview.count, n: fmtNum(preview.count) })}</Text>
                <Text size="sm" className="mono" c="dimmed">
                  {preview.usernames.map((u) => `@${u}`).join("  ")}
                  {preview.count > preview.usernames.length ? "  …" : ""}
                </Text>
                <Checkbox checked={release} onChange={(e) => setRelease(e.currentTarget.checked)} label={t("names.release")} description={t("names.releaseHint")} />
              </>
            )}
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setPreview(null)}>
                {t("common.cancel")}
              </Button>
              <Button color="red" loading={busy} onClick={() => void block()}>
                {t("names.block")}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </div>
  );
}

/** The admin API gives times as unix milliseconds. */
const isoOf = (ms: number) => new Date(ms).toISOString();

/** How a pattern matches, for the explanation next to it. */
function kindOf(pattern: string): "exact" | "prefix" | "suffix" | "contains" {
  const before = pattern.startsWith("*");
  const after = pattern.endsWith("*");
  return before && after ? "contains" : after ? "prefix" : before ? "suffix" : "exact";
}
