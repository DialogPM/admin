// What AI assistants did through this app (MCP), from the log this app keeps on the computer.
import { Alert, Button, Group, Modal, Switch, Table, Text } from "@mantine/core";
import { modals } from "@mantine/modals";
import { notifications } from "@mantine/notifications";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Empty, Loading, PageHeader, type Tone } from "../components/ui";
import { backend } from "../lib/api";
import { localError } from "../lib/errors";
import { DASH, fmtTime } from "../lib/format";
import type { McpEntry } from "../lib/types";

type T = ReturnType<typeof useTranslation>["t"];

const when = (e: McpEntry) => fmtTime(new Date(e.at).toISOString());

function result(t: T, e: McpEntry): { tone: Tone; label: string } {
  if (e.outcome === "refused") return { tone: "warn", label: t("ai.refused") };
  if (e.changed === "unknown") return { tone: "bad", label: t("ai.unknown") };
  if (e.outcome === "error") return { tone: "bad", label: t("ai.error") };
  return e.changed === "yes" ? { tone: "ok", label: t("ai.changed") } : { tone: "neutral", label: t("ai.ok") };
}

function Result({ e }: { e: McpEntry }) {
  const { t } = useTranslation();
  const r = result(t, e);
  return <span className={`pill tone-${r.tone}`}>{r.label}</span>;
}

/** A setting is `{value, source}`; the source is shown when only that changed. */
function setting(t: T, v: unknown, withSource: boolean): string {
  if (typeof v !== "object" || v === null || !("value" in v)) return DASH;
  const { value, source } = v as { value: unknown; source?: unknown };
  const text = typeof value === "boolean" ? t(value ? "common.on" : "common.off") : value === "" || value === null ? DASH : String(value);
  return withSource && typeof source === "string" ? `${text} (${t(`srv.source.${source}`, { defaultValue: source })})` : text;
}

function changesOf(t: T, e: McpEntry) {
  return (e.changes ?? []).map((c) => {
    const same = setting(t, c.before, false) === setting(t, c.after, false);
    return { key: c.key, label: t(`srv.f.${c.key}`, { defaultValue: c.key }), before: setting(t, c.before, same), after: setting(t, c.after, same) };
  });
}

/** Refusals of the app itself in the panel's language; what the server said, as it said it. */
const reason = (t: T, e: McpEntry) => (e.code ? t(`ai.code.${e.code}`, { defaultValue: e.error }) : "");

const client = (e: McpEntry) => [e.client_name, e.client_version].filter(Boolean).join(" ") || DASH;

export function AiActivity() {
  const { t } = useTranslation();
  const [changesOnly, setChangesOnly] = useState(false);
  const [items, setItems] = useState<McpEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  // Only the answer to the latest question counts.
  const asked = useRef(0);

  const load = useCallback(() => {
    const n = ++asked.current;
    backend.mcpActivity(changesOnly).then(
      (list) => {
        if (n !== asked.current) return;
        setItems(list);
        setError(null);
      },
      (e: unknown) => {
        if (n === asked.current) setError(localError(t, e));
      },
    );
  }, [changesOnly, t]);

  useEffect(() => {
    load();
    let gone = false;
    let stop: (() => void) | null = null;
    // Several calls at once are one reload.
    let timer = 0;
    void backend
      .onMcpActivity(() => {
        window.clearTimeout(timer);
        timer = window.setTimeout(load, 200);
      })
      .then((s) => {
        if (gone) s();
        else stop = s;
      });
    return () => {
      gone = true;
      window.clearTimeout(timer);
      stop?.();
    };
  }, [load]);

  const clear = () =>
    modals.openConfirmModal({
      title: t("ai.clearTitle"),
      children: <Text size="sm">{t("ai.clearBody")}</Text>,
      labels: { confirm: t("logs.clear"), cancel: t("common.cancel") },
      confirmProps: { color: "red" },
      onConfirm: () =>
        void backend
          .mcpClearActivity()
          .catch((e: unknown) => notifications.show({ color: "red", message: localError(t, e) }))
          .then(load),
    });

  // By id: the entry of a change under way is replaced when it is over.
  const shown = items?.find((e) => e.id === open);

  return (
    <div className="page">
      <PageHeader title={t("nav.ai")} subtitle={t("ai.logSubtitle")} onRefresh={load} />
      <Group justify="space-between">
        <Switch label={t("ai.changesOnly")} checked={changesOnly} onChange={(e) => setChangesOnly(e.currentTarget.checked)} data-ai-changes />
        <Button variant="default" disabled={!items?.length} onClick={clear} data-ai-clear>
          {t("logs.clear")}
        </Button>
      </Group>
      {error && (
        <Alert color="red" variant="light">
          {error}
        </Alert>
      )}
      {!items && !error && <Loading />}
      {items?.length === 0 && <Empty text={t(changesOnly ? "ai.noneChanges" : "ai.none")} icon="plug" />}
      {!!items?.length && (
        <section className="card">
          <Table className="stack" verticalSpacing="xs" highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t("ai.time")}</Table.Th>
                <Table.Th>{t("ai.client")}</Table.Th>
                <Table.Th>{t("ai.tool")}</Table.Th>
                <Table.Th>{t("ai.result")}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {items.map((e) => (
                <Table.Tr key={e.id} onClick={() => setOpen(e.id)} style={{ cursor: "pointer" }}>
                  <Table.Td style={{ whiteSpace: "nowrap" }}>{when(e)}</Table.Td>
                  <Table.Td>
                    {client(e)}
                    <Text size="xs" c="dimmed">
                      {e.address}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    {e.tool ? <span className="mono">{e.tool}</span> : t("ai.connection")}
                    {changesOf(t, e).map((c) => (
                      <Text size="xs" c="dimmed" key={c.key}>
                        {c.label}: <bdi>{c.before}</bdi> → <bdi>{c.after}</bdi>
                      </Text>
                    ))}
                    {reason(t, e) && (
                      <Text size="xs" c="dimmed" lineClamp={2}>
                        {reason(t, e)}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Result e={e} />
                  </Table.Td>
                  <Table.Td ta="end">
                    <Button variant="subtle" size="xs" onClick={() => setOpen(e.id)}>
                      {t("ai.detail")}
                    </Button>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </section>
      )}
      <Modal opened={!!shown} onClose={() => setOpen(null)} title={t("ai.detail")} size="lg">
        {shown && <Detail e={shown} />}
      </Modal>
    </div>
  );
}

function Detail({ e }: { e: McpEntry }) {
  const { t } = useTranslation();
  const changes = changesOf(t, e);
  const rows: [string, React.ReactNode][] = [
    [t("ai.time"), when(e)],
    [t("ai.client"), client(e)],
    [t("ai.from"), e.address],
    [t("app.server"), e.server],
    [t("ai.tool"), e.tool ? <span className="mono">{e.tool}</span> : t("ai.connection")],
    [t("ai.result"), <Result key="r" e={e} />],
  ];
  return (
    <>
      <Table verticalSpacing={6}>
        <Table.Tbody>
          {rows.map(([k, v]) => (
            <Table.Tr key={k}>
              <Table.Td c="dimmed" w="30%">
                {k}
              </Table.Td>
              <Table.Td fw={500} style={{ wordBreak: "break-word" }}>
                {v}
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      {reason(t, e) && (
        <Alert color={e.outcome === "refused" ? "orange" : "red"} variant="light" mt="sm">
          {reason(t, e)}
        </Alert>
      )}
      {e.changed === "unknown" && (
        <Alert color="red" variant="light" mt="sm">
          {t("ai.unknownHint")}
        </Alert>
      )}
      {changes.length > 0 && (
        <Table verticalSpacing={6} mt="md">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t("ai.changes")}</Table.Th>
              <Table.Th>{t("ai.before")}</Table.Th>
              <Table.Th>{t("ai.after")}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {changes.map((c) => (
              <Table.Tr key={c.key}>
                <Table.Td>{c.label}</Table.Td>
                <Table.Td>{c.before}</Table.Td>
                <Table.Td fw={600}>{c.after}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {e.arguments !== null && (
        <>
          <Text size="sm" fw={600} mt="md" mb={4}>
            {t("ai.arguments")}
          </Text>
          <pre className="mono" dir="ltr" style={{ margin: 0, padding: 12, fontSize: 12.5, whiteSpace: "pre-wrap", wordBreak: "break-word", background: "var(--sunk)", borderRadius: 10 }}>
            {JSON.stringify(e.arguments, null, 2)}
          </pre>
        </>
      )}
      <Text size="xs" c="dimmed" mt="sm">
        {t("ai.clientNote")}
      </Text>
    </>
  );
}
