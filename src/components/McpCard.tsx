import { Alert, Button, Group, NumberInput, SegmentedControl, Stack, Switch, Text } from "@mantine/core";
import { modals } from "@mantine/modals";
import { notifications } from "@mantine/notifications";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { backend, toAdminError } from "../lib/api";
import { localError } from "../lib/errors";
import type { McpLevel, McpStatus } from "../lib/types";
import { Icon } from "./Icon";
import { Card, Copyable } from "./ui";

type Settings = Pick<McpStatus, "enabled" | "port" | "network" | "level">;

const PROBLEMS: Record<string, string> = { mcp_port_in_use: "ai.portInUse", mcp_invalid_port: "ai.portInvalid", mcp_port_failed: "ai.portFailed" };

/** Access for an AI assistant through MCP: off until it is turned on here. */
export function McpCard() {
  const { t } = useTranslation();
  const [s, setS] = useState<McpStatus | null>(null);
  const [port, setPort] = useState<number | string>("");
  /** Just made: in this window's memory only, until the page is left. */
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const status = await backend.mcpStatus();
    setS(status);
    setPort(status.port);
  }, []);
  useEffect(() => {
    let gone = false;
    backend.mcpStatus().then(
      (status) => {
        if (gone) return;
        setS(status);
        setPort(status.port);
      },
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, []);
  if (!s) return null;

  const problemText = (code: string, fallback: string) => (PROBLEMS[code] ? t(PROBLEMS[code]) : fallback);

  const act = async (what: () => Promise<void>) => {
    setBusy(true);
    try {
      await what();
    } catch (e) {
      notifications.show({ color: "red", message: problemText(toAdminError(e).code ?? "", localError(t, e)) });
    } finally {
      await load().catch(() => undefined);
      setBusy(false);
    }
  };

  const change = (patch: Partial<Settings>) =>
    void act(async () => {
      const { enabled, port, network, level } = { ...s, ...patch };
      // The first time, a token comes with it: without one nothing could connect.
      if (enabled && !s.has_token) setToken(await backend.mcpNewToken());
      await backend.mcpSet({ enabled, port, network, level });
    });

  const newToken = () => {
    const make = () => void act(async () => setToken(await backend.mcpNewToken()));
    if (!s.has_token) return make();
    modals.openConfirmModal({
      title: t("ai.newTokenTitle"),
      children: <Text size="sm">{t("ai.newTokenBody")}</Text>,
      labels: { confirm: t("ai.newToken"), cancel: t("common.cancel") },
      confirmProps: { color: "red" },
      onConfirm: make,
    });
  };

  const portOk = typeof port === "number" && Number.isInteger(port) && port >= 1024 && port <= 65535;

  return (
    <Card
      title={t("ai.title")}
      icon="plug"
      extra={s.running ? <span className="pill tone-ok">{t("ai.running")}</span> : undefined}
    >
      <Stack gap={6}>
        <Text size="sm" c="dimmed">
          {t("ai.hint")}
        </Text>
        <Text size="sm" c="dimmed">
          {t("ai.privacy")}
        </Text>
      </Stack>
      {s.enabled && s.problem && (
        <Alert color="red" variant="light" mt="sm">
          {problemText(s.problem.split(":")[0], s.problem)}
        </Alert>
      )}
      <div className="form-rows">
        <div className="form-row">
          <div className="form-row-text">
            <div className="form-row-label">{t("ai.on")}</div>
          </div>
          <Switch checked={s.enabled} disabled={busy} onChange={(e) => change({ enabled: e.currentTarget.checked })} aria-label={t("ai.on")} data-mcp-on />
        </div>
        <div className="form-row">
          <div className="form-row-text">
            <div className="form-row-label">{t("ai.level")}</div>
            <div className="form-row-hint">{t("ai.levelHint")}</div>
          </div>
          <SegmentedControl
            value={s.level}
            disabled={busy}
            style={{ flexShrink: 0 }}
            onChange={(v) => change({ level: v as McpLevel })}
            data={[
              { value: "read", label: t("ai.levelRead") },
              { value: "change", label: t("ai.levelChange") },
            ]}
            aria-label={t("ai.level")}
          />
        </div>
        <div className="form-row">
          <div className="form-row-text">
            <div className="form-row-label">{t("ai.port")}</div>
          </div>
          <Group gap="sm" wrap="nowrap" align="flex-start">
            <NumberInput
              w={130}
              value={port}
              onChange={setPort}
              min={1024}
              max={65535}
              clampBehavior="none"
              allowDecimal={false}
              thousandSeparator={false}
              error={portOk ? undefined : t("ai.portInvalid")}
              aria-label={t("ai.port")}
            />
            <Button variant="default" disabled={!portOk || port === s.port || busy} onClick={() => change({ port: Number(port) })}>
              {t("common.save")}
            </Button>
          </Group>
        </div>
        <div className="form-row">
          <div className="form-row-text">
            <div className="form-row-label">{t("ai.network")}</div>
            <div className="form-row-hint">{t("ai.networkHint")}</div>
            <div className="form-row-hint" style={{ color: "#c0741a" }}>
              {t("ai.networkWarn")}
            </div>
          </div>
          <Switch checked={s.network} disabled={busy} onChange={(e) => change({ network: e.currentTarget.checked })} aria-label={t("ai.network")} data-mcp-network />
        </div>
        <div className="form-row">
          <div className="form-row-text" style={{ flex: 1 }}>
            <div className="form-row-label">{t("ai.token")}</div>
            <div className="form-row-hint">{token ? t("ai.tokenOnce") : t(s.has_token ? "ai.tokenHave" : "ai.tokenNone")}</div>
            {token && <Copyable value={token} />}
          </div>
          <Button variant="default" disabled={busy} leftSection={<Icon name="key" size={16} />} onClick={newToken}>
            {t("ai.newToken")}
          </Button>
        </div>
        <div className="form-row">
          <div className="form-row-text" style={{ flex: 1 }}>
            <div className="form-row-label">{t("ai.address")}</div>
            {s.addresses.map((a) => (
              <Copyable key={a} value={a} />
            ))}
            <div className="form-row-hint" style={{ marginTop: 10 }}>
              {t("ai.addressHint")}
            </div>
            <Copyable value={`Authorization: Bearer ${token ?? "<token>"}`} />
          </div>
        </div>
      </div>
    </Card>
  );
}
