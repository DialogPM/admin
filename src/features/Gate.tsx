// First run (create the key) and later runs (unlock it with the password).
import { Alert, Button, Checkbox, PasswordInput, Stack, Text } from "@mantine/core";
import { modals } from "@mantine/modals";
import { notifications } from "@mantine/notifications";
import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../components/Icon";
import { KeyScan } from "../components/KeyTransfer";
import { KeyInstructions, PasswordStrength, ServerChoice, UpdateBanner } from "../components/ui";
import { backend, USE_MOCK } from "../lib/api";
import { localError, touchIdCancelled } from "../lib/errors";
import { usePasswordPair } from "../lib/password";
import { useSession } from "../lib/session";
import { LanguageSwitch } from "./AppSettings";

function Shell({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="gate">
      <div className="gate-card">
        <div className="gate-brand">
          <img src="/icon.svg" alt="" width={44} height={44} />
          <div>
            <div className="gate-title">Dialog Admin</div>
            <div className="gate-sub">{t("gate.tagline")}</div>
          </div>
          <div style={{ marginInlineStart: "auto" }}>
            <LanguageSwitch compact />
          </div>
        </div>
        <UpdateBanner />
        {children}
        {USE_MOCK && <div className="mock-note">{t("gate.mock")}</div>}
      </div>
    </div>
  );
}

export function SetupScreen() {
  const { t } = useTranslation();
  const status = useSession((s) => s.status);
  const refresh = useSession((s) => s.refreshStatus);
  const pair = usePasswordPair();
  const [server, setServer] = useState(status?.server_url ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pair.valid || !server.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await backend.setServer(server);
      const pk = await backend.createKey(pair.password);
      pair.reset();
      setCreated(pk);
    } catch (err) {
      setError(localError(t, err));
    } finally {
      setBusy(false);
    }
  };

  if (scanning) {
    return (
      <Shell>
        <KeyScan
          onBack={() => setScanning(false)}
          onDone={() => {
            notifications.show({ color: "brand", message: t("setup.scanDone"), autoClose: 8000 });
            void refresh();
          }}
        />
      </Shell>
    );
  }

  if (created) {
    return (
      <Shell>
        <Stack gap="md">
          <Alert color="brand" variant="light" icon={<Icon name="check" size={18} />} title={t("setup.createdTitle")}>
            {t("setup.createdBody")}
          </Alert>
          <div>
            <div className="field-label">{t("setup.publicKey")}</div>
            <KeyInstructions publicKey={created} />
          </div>
          <Button size="md" onClick={() => void refresh()}>
            {t("setup.continue")}
          </Button>
        </Stack>
      </Shell>
    );
  }

  return (
    <Shell>
      <form onSubmit={(e) => void submit(e)}>
        <Stack gap="md">
          <div>
            <h2 className="gate-h">{t("setup.title")}</h2>
            <Text size="sm" c="dimmed">
              {t("setup.intro")}
            </Text>
          </div>
          <ul className="bullets">
            <li>{t("setup.point1")}</li>
            <li>{t("setup.point2")}</li>
            <li>{t("setup.point3")}</li>
          </ul>
          <ServerChoice value={server} onChange={setServer} />
          <PasswordInput
            label={t("setup.password")}
            description={t("setup.passwordHint")}
            value={pair.password}
            onChange={(e) => pair.setPassword(e.currentTarget.value)}
            autoComplete="new-password"
          />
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
          <Button type="submit" size="md" disabled={!pair.valid || !server.trim()} loading={busy} leftSection={<Icon name="key" size={18} />}>
            {t("setup.create")}
          </Button>
          <Button variant="subtle" size="md" disabled={busy} onClick={() => setScanning(true)}>
            {t("setup.haveKey")}
          </Button>
          {busy && (
            <Text size="xs" c="dimmed" ta="center">
              {t("gate.deriving")}
            </Text>
          )}
        </Stack>
      </form>
    </Shell>
  );
}

export function UnlockScreen() {
  const { t } = useTranslation();
  const status = useSession((s) => s.status);
  const refresh = useSession((s) => s.refreshStatus);
  const [password, setPassword] = useState("");
  // The same key works with any server that lists its public key: the server can be changed here.
  const [server, setServerValue] = useState(status?.server_url ?? "");
  const setServer = (url: string) => {
    setServerValue(url);
    setServerError(null);
  };
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [remember, setRemember] = useState(false);
  const [touchBusy, setTouchBusy] = useState(false);
  const touchId = status?.touch_id_enabled ?? false;
  const face = status?.biometry === "face";

  /** Saves the server typed on this screen, if it is another one. False when it was refused. */
  const applyServer = async () => {
    if (server.trim() === status?.server_url) return true;
    try {
      setServerValue(await backend.setServer(server));
      return true;
    } catch (err) {
      setServerError(localError(t, err));
      return false;
    }
  };

  const withTouchId = async () => {
    if (busy || touchBusy || !server.trim()) return;
    setTouchBusy(true);
    setError(null);
    setServerError(null);
    try {
      if (!(await applyServer())) return;
      await backend.touchIdUnlock(t("unlock.touchIdReason"));
      await refresh();
    } catch (err) {
      if (!touchIdCancelled(err)) setError(localError(t, err));
      // A changed fingerprint set turns the option off: show the screen without the button.
      await refresh().catch(() => undefined);
    } finally {
      setTouchBusy(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!password || !server.trim() || busy) return;
    setBusy(true);
    setError(null);
    setServerError(null);
    try {
      if (!(await applyServer())) return;
      await backend.unlock(password);
      setPassword("");
      if (remember) {
        // The panel opens either way; a fingerprint that was not given is said, not hidden.
        await backend.touchIdEnable(t("unlock.touchIdReason")).catch((err: unknown) => {
          if (!touchIdCancelled(err)) notifications.show({ color: "red", message: localError(t, err) });
        });
      }
      await refresh();
    } catch (err) {
      setError(localError(t, err));
    } finally {
      setBusy(false);
    }
  };

  // A key whose password is lost, or one made here before the real one was brought from another
  // device, can only be replaced: deleting it leads back to the first screen.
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
        void backend
          .resetKey()
          .then(() => refresh())
          .catch((err: unknown) => setError(localError(t, err))),
    });

  return (
    <Shell>
      <form onSubmit={(e) => void submit(e)}>
        <Stack gap="md">
          <div>
            <h2 className="gate-h">{t("unlock.title")}</h2>
            <Text size="sm" c="dimmed">
              {t("unlock.body")}
            </Text>
          </div>
          <ServerChoice value={server} onChange={setServer} error={serverError} />
          {touchId && (
            <Button
              size="md"
              variant="light"
              disabled={!server.trim() || busy}
              loading={touchBusy}
              leftSection={<Icon name="fingerprint" size={18} />}
              onClick={() => void withTouchId()}
            >
              {t(face ? "unlock.faceId" : "unlock.touchId")}
            </Button>
          )}
          <PasswordInput
            label={t("setup.password")}
            value={password}
            onChange={(e) => setPassword(e.currentTarget.value)}
            error={error ?? undefined}
            autoFocus
            autoComplete="current-password"
          />
          {!touchId && status?.touch_id_available && (
            <Checkbox label={t(face ? "unlock.rememberFace" : "unlock.remember")} checked={remember} onChange={(e) => setRemember(e.currentTarget.checked)} />
          )}
          <Button
            type="submit"
            size="md"
            variant={touchId ? "default" : undefined}
            disabled={!password || !server.trim() || touchBusy}
            loading={busy}
            leftSection={<Icon name="unlock" size={18} />}
          >
            {t("unlock.submit")}
          </Button>
          {busy && (
            <Text size="xs" c="dimmed" ta="center">
              {t("gate.deriving")}
            </Text>
          )}
          {status?.public_key && (
            <Text size="xs" c="dimmed" className="mono" ta="center" style={{ wordBreak: "break-all" }}>
              {t("unlock.keyFingerprint")}: {status.public_key.slice(0, 16)}…
            </Text>
          )}
          <Button variant="subtle" color="red" size="xs" disabled={busy || touchBusy} leftSection={<Icon name="trash" size={14} />} onClick={reset}>
            {t("app.resetKey")}
          </Button>
        </Stack>
      </form>
    </Shell>
  );
}
