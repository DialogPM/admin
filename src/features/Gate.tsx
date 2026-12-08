// First run (create the key) and later runs (unlock it with the password).
import { Alert, Button, PasswordInput, Stack, Text, TextInput } from "@mantine/core";
import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../components/Icon";
import { KeyInstructions, PasswordStrength } from "../components/ui";
import { backend, USE_MOCK } from "../lib/api";
import { localError } from "../lib/errors";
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
          <div style={{ marginLeft: "auto" }}>
            <LanguageSwitch compact />
          </div>
        </div>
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
          <TextInput
            label={t("setup.server")}
            description={t("setup.serverHint")}
            placeholder="https://chat.example.org"
            value={server}
            onChange={(e) => setServer(e.currentTarget.value)}
            spellCheck={false}
            autoCapitalize="off"
            required
          />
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
  const [server, setServer] = useState(status?.server_url ?? "");
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!password || !server.trim() || busy) return;
    setBusy(true);
    setError(null);
    setServerError(null);
    try {
      if (server.trim() !== status?.server_url) {
        try {
          setServer(await backend.setServer(server));
        } catch (err) {
          setServerError(localError(t, err));
          return;
        }
      }
      await backend.unlock(password);
      setPassword("");
      await refresh();
    } catch (err) {
      setError(localError(t, err));
    } finally {
      setBusy(false);
    }
  };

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
          <TextInput
            label={t("setup.server")}
            description={t("unlock.serverHint")}
            placeholder="https://chat.example.org"
            value={server}
            onChange={(e) => setServer(e.currentTarget.value)}
            error={serverError ?? undefined}
            spellCheck={false}
            autoCapitalize="off"
          />
          <PasswordInput
            label={t("setup.password")}
            value={password}
            onChange={(e) => setPassword(e.currentTarget.value)}
            error={error ?? undefined}
            autoFocus
            autoComplete="current-password"
          />
          <Button type="submit" size="md" disabled={!password || !server.trim()} loading={busy} leftSection={<Icon name="unlock" size={18} />}>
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
        </Stack>
      </form>
    </Shell>
  );
}
