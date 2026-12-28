import { Alert, Button, Group, Modal, PasswordInput, SegmentedControl, Select, Stack, Switch, Text } from "@mantine/core";
import { modals } from "@mantine/modals";
import { notifications } from "@mantine/notifications";
import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../components/Icon";
import { McpCard } from "../components/McpCard";
import { PushCard } from "../components/PushCard";
import { KeyQrModal } from "../components/KeyTransfer";
import { Card, Copyable, KeyInstructions, PageHeader, PasswordStrength, ServerChoice } from "../components/ui";
import { LANGUAGES, setLanguage, type LanguageCode } from "../i18n";
import { backend } from "../lib/api";
import { useAppearance, type ThemePref } from "../lib/appearance";
import { playNewAccountSound, useNewAccountSound } from "../lib/newAccounts";
import { usePasswordPair } from "../lib/password";
import { forgetPush } from "../lib/push";
import { useSession } from "../lib/session";
import { checkForUpdate, startUpdater, useUpdater } from "../lib/updater";
import { localError, touchIdCancelled } from "../lib/errors";
import { fmtMinutes } from "../lib/format";

export function LanguageSwitch({ compact }: { compact?: boolean }) {
  const { i18n, t } = useTranslation();
  return (
    <Select
      size={compact ? "xs" : "sm"}
      w={compact ? 150 : 220}
      aria-label={t("app.language")}
      value={i18n.language}
      onChange={(v) => v && setLanguage(v as LanguageCode)}
      data={LANGUAGES.map((l) => ({ value: l.code, label: l.label }))}
      allowDeselect={false}
      checkIconPosition="right"
      maxDropdownHeight={320}
      comboboxProps={{ withinPortal: true }}
    />
  );
}

/** This app's version, and its updates in the copies that update themselves. */
function UpdateCard() {
  const { t } = useTranslation();
  const enabled = useUpdater((s) => s.enabled);
  const available = useUpdater((s) => s.available);
  const [busy, setBusy] = useState(false);
  useEffect(() => startUpdater(), []);
  const check = async () => {
    setBusy(true);
    try {
      const s = await checkForUpdate();
      if (!s.available) notifications.show({ color: "brand", message: t("update.upToDate") });
    } catch {
      notifications.show({ color: "red", message: t("update.checkFailed") });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title={t("update.title")} icon="info">
      <Group justify="space-between" gap="sm">
        <Text size="sm">
          {t("update.version", { version: __APP_VERSION__ })}
          {available && ` · ${t("update.available", { version: available.version })}`}
        </Text>
        {enabled ? (
          <Button variant="default" loading={busy} onClick={() => void check()}>
            {t("update.check")}
          </Button>
        ) : (
          <Text size="xs" c="dimmed">
            {t("update.manual")}
          </Text>
        )}
      </Group>
    </Card>
  );
}

export function AppSettings() {
  const { t } = useTranslation();
  const status = useSession((s) => s.status);
  const refresh = useSession((s) => s.refreshStatus);
  const theme = useAppearance((s) => s.theme);
  const setTheme = useAppearance((s) => s.setTheme);
  const [server, setServer] = useState(status?.server_url ?? "");
  const [serverErr, setServerErr] = useState<string | null>(null);
  const [pwOpen, setPwOpen] = useState(false);

  const saveServer = async (e: FormEvent) => {
    e.preventDefault();
    setServerErr(null);
    try {
      // The server being left stops notifying this device (not for an address that cannot be one).
      if (URL.canParse(server.trim())) await forgetPush();
      const url = await backend.setServer(server);
      setServer(url);
      await refresh();
      notifications.show({ color: "brand", message: t("app.serverSaved") });
    } catch (err) {
      setServerErr(localError(t, err));
    }
  };

  const lock = async () => {
    await backend.lock();
    await refresh();
  };

  const setAutoLock = async (minutes: number) => {
    try {
      await backend.setAutoLock(minutes);
    } catch (err) {
      notifications.show({ color: "red", message: localError(t, err) });
    } finally {
      await refresh().catch(() => undefined);
    }
  };

  const [qrOpen, setQrOpen] = useState(false);
  const sound = useNewAccountSound((s) => s.on);
  const setSound = useNewAccountSound((s) => s.setOn);
  const [touchBusy, setTouchBusy] = useState(false);
  const setTouchId = async (on: boolean) => {
    setTouchBusy(true);
    try {
      await (on ? backend.touchIdEnable(t("unlock.touchIdReason")) : backend.touchIdDisable());
    } catch (err) {
      if (!touchIdCancelled(err)) notifications.show({ color: "red", message: localError(t, err) });
    } finally {
      await refresh().catch(() => undefined);
      setTouchBusy(false);
    }
  };

  const reset = () =>
    modals.openConfirmModal({
      title: t("app.resetTitle"),
      children: (
        <Stack gap="xs">
          <Text size="sm">{t("app.resetBody")}</Text>
          <Text size="sm" c="red" fw={600}>
            {t("app.resetWarn")}
          </Text>
        </Stack>
      ),
      labels: { confirm: t("app.resetConfirm"), cancel: t("common.cancel") },
      confirmProps: { color: "red" },
      onConfirm: () =>
        void forgetPush()
          .then(() => backend.resetKey())
          .then(() => refresh())
          .catch((err: unknown) => notifications.show({ color: "red", message: localError(t, err) })),
    });

  return (
    <div className="page">
      <KeyQrModal opened={qrOpen} onClose={() => setQrOpen(false)} />
      <PageHeader title={t("nav.settings")} subtitle={t("app.subtitle")} />

      <Card title={t("app.server")} icon="server">
        <form onSubmit={(e) => void saveServer(e)}>
          <Group align="flex-end" gap="sm">
            <div style={{ flex: 1, minWidth: 260 }}>
              <ServerChoice
                value={server}
                onChange={(url) => {
                  setServer(url);
                  setServerErr(null);
                }}
                error={serverErr}
              />
            </div>
            <Button type="submit" disabled={!server || server === status?.server_url}>
              {t("common.save")}
            </Button>
          </Group>
        </form>
      </Card>

      <UpdateCard />

      <Card title={t("app.key")} icon="key">
        <Stack gap="sm">
          <Text size="sm" c="dimmed">
            {t("app.keyHint")}
          </Text>
          {status?.public_key && <Copyable value={status.public_key} />}
          {status?.public_key && (
            <details className="details">
              <summary>{t("app.howAuthorize")}</summary>
              <KeyInstructions publicKey={status.public_key} />
            </details>
          )}
          <Group gap="sm" mt="xs">
            <Button variant="default" leftSection={<Icon name="key" size={16} />} onClick={() => setPwOpen(true)}>
              {t("app.changePassword")}
            </Button>
            <Button variant="default" leftSection={<Icon name="lock" size={16} />} onClick={() => void lock()}>
              {t("app.lockNow")}
            </Button>
            <Button variant="default" leftSection={<Icon name="key" size={16} />} onClick={() => setQrOpen(true)}>
              {t("app.toDevice")}
            </Button>
            <Button color="red" variant="light" leftSection={<Icon name="trash" size={16} />} onClick={reset}>
              {t("app.resetKey")}
            </Button>
          </Group>
          {status && (
            <div className="form-rows">
              <div className="form-row">
                <div className="form-row-text">
                  <div className="form-row-label">{t("app.autoLock")}</div>
                  <div className="form-row-hint">{t("app.autoLockHint")}</div>
                </div>
                <Select
                  w={150}
                  value={String(status.auto_lock_minutes)}
                  onChange={(v) => v && void setAutoLock(Number(v))}
                  data={status.auto_lock_choices.map((m) => ({ value: String(m), label: fmtMinutes(m) }))}
                  allowDeselect={false}
                  aria-label={t("app.autoLock")}
                />
              </div>
            </div>
          )}
          {status?.touch_id_available && (
            <div className="form-rows">
              <div className="form-row">
                <div className="form-row-text">
                  <div className="form-row-label">{t(status.biometry === "face" ? "unlock.faceId" : "unlock.touchId")}</div>
                  <div className="form-row-hint">{t(status.biometry === "face" ? "app.faceIdHint" : "app.touchIdHint")}</div>
                </div>
                <Switch
                  checked={status.touch_id_enabled}
                  disabled={touchBusy}
                  onChange={(e) => void setTouchId(e.currentTarget.checked)}
                  aria-label={t(status.biometry === "face" ? "unlock.faceId" : "unlock.touchId")}
                />
              </div>
            </div>
          )}
        </Stack>
      </Card>

      <PushCard key={status?.server_url} />

      {status?.mcp_supported && <McpCard />}

      <Card title={t("app.appearance")} icon="palette">
        <div className="form-rows">
          <div className="form-row">
            <div className="form-row-text">
              <div className="form-row-label">{t("app.theme")}</div>
            </div>
            <SegmentedControl
              value={theme}
              onChange={(v) => setTheme(v as ThemePref)}
              data={[
                { value: "light", label: t("app.light") },
                { value: "dark", label: t("app.dark") },
                { value: "auto", label: t("app.auto") },
              ]}
            />
          </div>
          <div className="form-row">
            <div className="form-row-text">
              <div className="form-row-label">{t("app.language")}</div>
            </div>
            <LanguageSwitch />
          </div>
          <div className="form-row">
            <div className="form-row-text">
              <div className="form-row-label">{t("app.newAccountSound")}</div>
              <div className="form-row-hint">{t("app.newAccountSoundHint")}</div>
            </div>
            <Group gap="sm" wrap="nowrap">
              <Button variant="default" size="xs" onClick={playNewAccountSound}>
                {t("app.newAccountSoundTest")}
              </Button>
              <Switch checked={sound} onChange={(e) => setSound(e.currentTarget.checked)} aria-label={t("app.newAccountSound")} />
            </Group>
          </div>
        </div>
      </Card>

      <Card title={t("app.about")} icon="info">
        <Stack gap={6}>
          <Text size="sm">
            Dialog Admin {__APP_VERSION__}
          </Text>
          <Text size="sm" c="dimmed">
            {t("privacy.notice")}
          </Text>
          <Text size="sm" c="dimmed">
            {t("app.keySecurity")}
          </Text>
        </Stack>
      </Card>

      <ChangePasswordModal opened={pwOpen} onClose={() => setPwOpen(false)} />
    </div>
  );
}

function ChangePasswordModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const [old, setOld] = useState("");
  const pair = usePasswordPair();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setOld("");
    pair.reset();
    setError(null);
    onClose();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pair.valid || !old) return;
    setBusy(true);
    setError(null);
    try {
      await backend.changePassword(old, pair.password);
      notifications.show({ color: "brand", message: t("app.passwordChanged") });
      close();
    } catch (err) {
      setError(localError(t, err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened={opened} onClose={close} title={t("app.changePassword")}>
      <form onSubmit={(e) => void submit(e)}>
        <Stack>
          <PasswordInput label={t("app.oldPassword")} value={old} onChange={(e) => setOld(e.currentTarget.value)} autoComplete="current-password" data-autofocus />
          <PasswordInput label={t("app.newPassword")} value={pair.password} onChange={(e) => pair.setPassword(e.currentTarget.value)} autoComplete="new-password" />
          <PasswordStrength value={pair.password} problems={pair.problems} />
          <PasswordInput
            label={t("setup.confirm")}
            value={pair.confirm}
            onChange={(e) => pair.setConfirm(e.currentTarget.value)}
            error={pair.mismatch ? t("password.mismatch") : undefined}
            autoComplete="new-password"
          />
          {error && (
            <Alert color="red" variant="light">
              {error}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={close}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" loading={busy} disabled={!pair.valid || !old}>
              {t("app.changePassword")}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
