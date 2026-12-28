import { Alert, Loader, Switch, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { backend, toAdminError } from "../lib/api";
import { choosePush, PUSH_KINDS, pushRegistration, type PushKind } from "../lib/push";
import type { PushRegistration, PushStatus } from "../lib/types";
import { Card } from "./ui";

/** What this phone is told about: one switch for each kind of event, all off until chosen. */
export function PushCard() {
  const { t } = useTranslation();
  const [device, setDevice] = useState<PushStatus | null>(null);
  const [server, setServer] = useState<PushRegistration | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let gone = false;
    void (async () => {
      try {
        const status = await backend.pushStatus();
        if (gone) return;
        setDevice(status);
        if (!status.supported) return;
        const registration = await pushRegistration();
        if (gone) return;
        setServer(registration);
        if (!registration.available) setProblem("push.noServer");
      } catch (e) {
        // A server from before notifications does not know the address.
        if (!gone) setProblem(toAdminError(e).status === 404 ? "push.noServer" : "push.failed");
      }
    })();
    return () => {
      gone = true;
    };
  }, []);

  const on = (kind: PushKind) => server?.kinds.includes(kind) ?? false;

  const toggle = async (kind: PushKind, checked: boolean) => {
    setBusy(true);
    try {
      setServer(await choosePush(PUSH_KINDS.filter((k) => (k === kind ? checked : on(k)))));
    } catch (e) {
      if (toAdminError(e).code !== "push_denied") notifications.show({ color: "red", message: t("push.failed") });
    } finally {
      await backend.pushStatus().then(setDevice, () => undefined);
      setBusy(false);
    }
  };

  return (
    <Card title={t("push.title")} icon="bell">
      <Text size="sm" c="dimmed">
        {t(device?.supported === false ? "push.unsupported" : "push.hint")}
      </Text>
      {device?.permission === "denied" && (
        <Alert color="orange" variant="light" mt="sm">
          {t("push.denied")}
        </Alert>
      )}
      {problem && (
        <Alert color="orange" variant="light" mt="sm">
          {t(problem)}
        </Alert>
      )}
      {device?.supported !== false && !server && !problem && <Loader size="sm" mt="sm" />}
      {server?.available && (
        <div className="form-rows">
          {PUSH_KINDS.map((kind) => (
            <div className="form-row" key={kind}>
              <div className="form-row-text">
                <div className="form-row-label">{t(`push.${kind}`)}</div>
                <div className="form-row-hint">{t(`push.${kind}Hint`)}</div>
              </div>
              <Switch checked={on(kind)} disabled={busy} onChange={(e) => void toggle(kind, e.currentTarget.checked)} aria-label={t(`push.${kind}`)} />
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
