import { Alert, Button, Group, NumberInput, SegmentedControl, Switch, Text, TextInput } from "@mantine/core";
import { modals } from "@mantine/modals";
import { notifications } from "@mantine/notifications";
import { Fragment, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../components/Icon";
import { ApiErrorAlert, Card, Loading, PageHeader } from "../components/ui";
import { adminCall } from "../lib/api";
import { useAdminQuery } from "../lib/hooks";
import { useSession } from "../lib/session";
import { RELAY_POLICIES, type RelayPolicy, type ServerSettings as Settings, type SettingsPatch } from "../lib/types";
import { notifyError } from "../lib/errors";

const MB = 1024 * 1024;

interface Form {
  registration_enabled: boolean;
  pow_bits: number | string;
  max_devices: number | string;
  attachment_max_mb: number | string;
  inactive_device_days: number | string;
  login_replaces_idle_device_hours: number | string;
  message_ttl_days: number | string;
  pow_adaptive: boolean;
  pow_adaptive_threshold: number | string;
  pow_adaptive_max_bits: number | string;
  client_latest_desktop: string;
  client_min_desktop: string;
  client_latest_android: string;
  client_min_android: string;
  client_latest_ios: string;
  client_min_ios: string;
  calls_relay_strangers: boolean;
  calls_relay_policy: RelayPolicy;
  calls_large_enabled: boolean;
  default_call_show_caller: boolean;
  default_call_system_history: boolean;
}

/** Defaults of per-device settings of the apps (`defaults` of /v1/info). */
const DEFAULT_KEYS = ["default_call_show_caller", "default_call_system_history"] as const;

/** App versions announced to the apps (`client_versions` of /v1/info): "" = not announced. */
const VERSION_KEYS = [
  "client_latest_desktop",
  "client_min_desktop",
  "client_latest_android",
  "client_min_android",
  "client_latest_ios",
  "client_min_ios",
] as const;

type VersionKey = (typeof VERSION_KEYS)[number];

const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

function versionNumber(v: string): number {
  const [a, b, c] = v.split(".").map(Number);
  return a * 1e8 + b * 1e4 + c;
}

/** Error key of a version field: malformed, or a minimum above the latest of its platform. */
function versionError(form: Form, k: VersionKey): string | null {
  const v = form[k].trim();
  if (v === "") return null;
  if (!VERSION_RE.test(v)) return "srv.versionFormat";
  if (k.startsWith("client_min_")) {
    const latest = form[k.replace("client_min_", "client_latest_") as VersionKey].trim();
    if (VERSION_RE.test(latest) && versionNumber(v) > versionNumber(latest)) return "srv.versionMinAboveLatest";
  }
  return null;
}

const RANGES = {
  pow_bits: [0, 28],
  max_devices: [1, 20],
  attachment_max_mb: [1, 2048],
  inactive_device_days: [7, 365],
  login_replaces_idle_device_hours: [0, 8760],
  message_ttl_days: [1, 365],
  pow_adaptive_threshold: [10, 100000],
  pow_adaptive_max_bits: [0, 28],
} as const;

type NumKey = keyof typeof RANGES;

function fromSettings(s: Settings): Form {
  return {
    registration_enabled: s.registration_enabled.value,
    pow_bits: s.pow_bits.value,
    max_devices: s.max_devices.value,
    attachment_max_mb: Math.round((s.attachment_max_bytes.value / MB) * 10) / 10,
    inactive_device_days: s.inactive_device_days.value,
    login_replaces_idle_device_hours: s.login_replaces_idle_device_hours?.value ?? 24,
    message_ttl_days: s.message_ttl_days?.value ?? 30,
    // Servers before adaptive proof-of-work: the defaults of the current server.
    pow_adaptive: s.pow_adaptive?.value ?? true,
    pow_adaptive_threshold: s.pow_adaptive_threshold?.value ?? 100,
    pow_adaptive_max_bits: s.pow_adaptive_max_bits?.value ?? 23,
    // Servers before the update announcement omit these.
    client_latest_desktop: s.client_latest_desktop?.value ?? "",
    client_min_desktop: s.client_min_desktop?.value ?? "",
    client_latest_android: s.client_latest_android?.value ?? "",
    client_min_android: s.client_min_android?.value ?? "",
    client_latest_ios: s.client_latest_ios?.value ?? "",
    client_min_ios: s.client_min_ios?.value ?? "",
    // Servers before the setting do not relay the calls with strangers.
    calls_relay_strangers: s.calls_relay_strangers?.value ?? false,
    calls_relay_policy: s.calls_relay_policy?.value ?? "user",
    calls_large_enabled: s.calls_large_enabled?.value ?? false,
    // On unless the operator turns them off.
    default_call_show_caller: s.default_call_show_caller?.value ?? true,
    default_call_system_history: s.default_call_system_history?.value ?? true,
  };
}

function invalid(form: Form, k: NumKey): boolean {
  const v = form[k];
  const [lo, hi] = RANGES[k];
  return typeof v !== "number" || !Number.isFinite(v) || v < lo || v > hi || (k !== "attachment_max_mb" && !Number.isInteger(v));
}

export function ServerSettings() {
  const { t } = useTranslation();
  const version = useSession((s) => s.version);
  const q = useAdminQuery<Settings>("/v1/admin/settings", null, version);
  return (
    <div className="page">
      <PageHeader title={t("nav.server")} subtitle={t("srv.subtitle")} updatedAt={q.updatedAt} loading={q.loading} onRefresh={q.reload} />
      {q.error && <ApiErrorAlert error={q.error} onRetry={q.reload} />}
      {!q.data && !q.error && <Loading />}
      {/* Keyed by the loaded data so the form resets after a save or refresh. */}
      {q.data && <SettingsForm key={q.updatedAt} settings={q.data} />}
    </div>
  );
}

function SettingsForm({ settings }: { settings: Settings }) {
  const { t } = useTranslation();
  const bump = useSession((s) => s.bump);
  const [form, setForm] = useState<Form>(() => fromSettings(settings));
  const [busy, setBusy] = useState(false);
  const initial = fromSettings(settings);

  const patch: SettingsPatch = {};
  if (form.registration_enabled !== initial.registration_enabled) patch.registration_enabled = form.registration_enabled;
  if (form.pow_bits !== initial.pow_bits) patch.pow_bits = Number(form.pow_bits);
  if (form.max_devices !== initial.max_devices) patch.max_devices = Number(form.max_devices);
  if (form.attachment_max_mb !== initial.attachment_max_mb) patch.attachment_max_bytes = Math.round(Number(form.attachment_max_mb) * MB);
  if (form.inactive_device_days !== initial.inactive_device_days) patch.inactive_device_days = Number(form.inactive_device_days);
  if (form.login_replaces_idle_device_hours !== initial.login_replaces_idle_device_hours) patch.login_replaces_idle_device_hours = Number(form.login_replaces_idle_device_hours);
  if (form.message_ttl_days !== initial.message_ttl_days) patch.message_ttl_days = Number(form.message_ttl_days);
  if (form.pow_adaptive !== initial.pow_adaptive) patch.pow_adaptive = form.pow_adaptive;
  if (form.pow_adaptive_threshold !== initial.pow_adaptive_threshold) patch.pow_adaptive_threshold = Number(form.pow_adaptive_threshold);
  if (form.pow_adaptive_max_bits !== initial.pow_adaptive_max_bits) patch.pow_adaptive_max_bits = Number(form.pow_adaptive_max_bits);
  for (const k of VERSION_KEYS) {
    if (form[k].trim() !== initial[k]) patch[k] = form[k].trim();
  }
  if (form.calls_relay_strangers !== initial.calls_relay_strangers) patch.calls_relay_strangers = form.calls_relay_strangers;
  if (form.calls_relay_policy !== initial.calls_relay_policy) patch.calls_relay_policy = form.calls_relay_policy;
  if (form.calls_large_enabled !== initial.calls_large_enabled) patch.calls_large_enabled = form.calls_large_enabled;
  for (const k of DEFAULT_KEYS) {
    if (form[k] !== initial[k]) patch[k] = form[k];
  }
  const changed = Object.keys(patch);
  const hasErrors = (Object.keys(RANGES) as NumKey[]).some((k) => invalid(form, k)) || VERSION_KEYS.some((k) => versionError(form, k) !== null);
  const versionsSupported = settings.client_latest_desktop !== undefined;
  // A server that does not know the setting would refuse the whole change: not shown there.
  const loginReplacesSupported = settings.login_replaces_idle_device_hours !== undefined;
  const relayStrangersSupported = settings.calls_relay_strangers !== undefined;
  const relayPolicySupported = settings.calls_relay_policy !== undefined;
  const largeCallsSupported = settings.calls_large_enabled !== undefined;
  const appDefaultsSupported = settings.default_call_show_caller !== undefined;
  // Without a media server the setting does nothing: it can be turned off, not on.
  const noMediaServer = settings.sfu_configured === false;

  const save = async () => {
    setBusy(true);
    try {
      await adminCall("PUT", "/v1/admin/settings", patch);
      notifications.show({ color: "brand", message: t("srv.saved") });
      bump();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  const confirm = () =>
    modals.openConfirmModal({
      title: t("srv.confirmTitle"),
      children: (
        <>
          <Text size="sm" mb="xs">
            {t("srv.confirmBody")}
          </Text>
          <ul className="bullets">
            {changed.map((k) => (
              <li key={k}>
                <b>{t(`srv.f.${k}`)}</b>:{" "}
                {k === "attachment_max_bytes" ? `${form.attachment_max_mb} MB` : k === "calls_relay_policy" ? t(`srv.relayPolicy.${form.calls_relay_policy}`) : String(patch[k as keyof SettingsPatch]) || t("srv.versionNone")}
              </li>
            ))}
          </ul>
        </>
      ),
      labels: { confirm: t("common.save"), cancel: t("common.cancel") },
      onConfirm: () => void save(),
    });

  const num = (k: NumKey, field: Exclude<keyof Settings, "sfu_configured">, suffix?: string, step = 1) => {
    const [lo, hi] = RANGES[k];
    return (
      <Row label={t(`srv.f.${field}`)} hint={t(`srv.h.${field}`)} source={settings[field]?.source ?? "default"}>
        <NumberInput
          w={180}
          min={lo}
          max={hi}
          step={step}
          decimalScale={k === "attachment_max_mb" ? 1 : 0}
          clampBehavior="none"
          value={form[k]}
          onChange={(v) => setForm((f) => ({ ...f, [k]: v }))}
          rightSection={suffix ? <span className="suffix">{suffix}</span> : undefined}
          rightSectionWidth={suffix ? 44 : undefined}
          error={invalid(form, k) ? t("srv.range", { lo, hi }) : undefined}
          aria-label={t(`srv.f.${field}`)}
        />
      </Row>
    );
  };

  const version = (k: VersionKey) => {
    const err = versionError(form, k);
    return (
      <Row label={t(`srv.f.${k}`)} hint={t(k.startsWith("client_min_") ? "srv.h.client_min" : "srv.h.client_latest")} source={settings[k]?.source ?? "default"}>
        <TextInput
          w={180}
          placeholder="1.0.0"
          value={form[k]}
          onChange={(e) => {
            const v = e.currentTarget.value;
            setForm((f) => ({ ...f, [k]: v }));
          }}
          error={err ? t(err) : undefined}
          aria-label={t(`srv.f.${k}`)}
        />
      </Row>
    );
  };

  return (
    <>
      <Alert variant="light" color="gray" icon={<Icon name="info" size={18} />}>
        {t("srv.note")}
      </Alert>
      <Card>
        <div className="form-rows">
          <Row label={t("srv.f.registration_enabled")} hint={t("srv.h.registration_enabled")} source={settings.registration_enabled.source}>
            <Switch
              size="md"
              checked={form.registration_enabled}
              onChange={(e) => {
                const v = e.currentTarget.checked;
                setForm((f) => ({ ...f, registration_enabled: v }));
              }}
              aria-label={t("srv.f.registration_enabled")}
            />
          </Row>
          {num("pow_bits", "pow_bits", "bit")}
          <Row label={t("srv.f.pow_adaptive")} hint={t("srv.h.pow_adaptive")} source={settings.pow_adaptive?.source ?? "default"}>
            <Switch
              size="md"
              checked={form.pow_adaptive}
              onChange={(e) => {
                const v = e.currentTarget.checked;
                setForm((f) => ({ ...f, pow_adaptive: v }));
              }}
              aria-label={t("srv.f.pow_adaptive")}
            />
          </Row>
          {form.pow_adaptive && num("pow_adaptive_threshold", "pow_adaptive_threshold", t("srv.perHour"))}
          {form.pow_adaptive && num("pow_adaptive_max_bits", "pow_adaptive_max_bits", "bit")}
          {num("max_devices", "max_devices")}
          {num("attachment_max_mb", "attachment_max_bytes", "MB", 1)}
          {num("inactive_device_days", "inactive_device_days", t("srv.daysSuffix"))}
          {loginReplacesSupported && num("login_replaces_idle_device_hours", "login_replaces_idle_device_hours", t("srv.hoursSuffix"))}
          {num("message_ttl_days", "message_ttl_days", t("srv.daysSuffix"))}
          {relayPolicySupported && (
            <Row
              label={t("srv.f.calls_relay_policy")}
              hint={
                <>
                  {RELAY_POLICIES.map((p) => (
                    <div key={p}>
                      <b>{t(`srv.relayPolicy.${p}`)}</b>: {t(`srv.relayPolicyHint.${p}`)}
                    </div>
                  ))}
                  {t("srv.h.calls_relay_policy")}
                </>
              }
              source={settings.calls_relay_policy?.source ?? "default"}
            >
              <SegmentedControl
                orientation="vertical"
                value={form.calls_relay_policy}
                onChange={(v) => setForm((f) => ({ ...f, calls_relay_policy: v as RelayPolicy }))}
                data={RELAY_POLICIES.map((p) => ({ value: p, label: t(`srv.relayPolicy.${p}`) }))}
                aria-label={t("srv.f.calls_relay_policy")}
              />
            </Row>
          )}
          {relayStrangersSupported && (
            <Row label={t("srv.f.calls_relay_strangers")} hint={t("srv.h.calls_relay_strangers")} source={settings.calls_relay_strangers?.source ?? "default"}>
              <Switch
                size="md"
                checked={form.calls_relay_strangers}
                onChange={(e) => {
                  const v = e.currentTarget.checked;
                  setForm((f) => ({ ...f, calls_relay_strangers: v }));
                }}
                aria-label={t("srv.f.calls_relay_strangers")}
              />
            </Row>
          )}
          {largeCallsSupported && (
            <Row
              label={t("srv.f.calls_large_enabled")}
              hint={noMediaServer ? `${t("srv.h.calls_large_enabled")} ${t("srv.h.calls_large_unconfigured")}` : t("srv.h.calls_large_enabled")}
              source={settings.calls_large_enabled?.source ?? "default"}
            >
              <Switch
                size="md"
                checked={form.calls_large_enabled}
                disabled={noMediaServer && !form.calls_large_enabled}
                onChange={(e) => {
                  const v = e.currentTarget.checked;
                  setForm((f) => ({ ...f, calls_large_enabled: v }));
                }}
                aria-label={t("srv.f.calls_large_enabled")}
              />
            </Row>
          )}
        </div>
        {appDefaultsSupported && (
          <>
            <div className="form-section-title">{t("srv.appDefaultsTitle")}</div>
            <div className="form-section-hint">{t("srv.appDefaultsHint")}</div>
            <div className="form-rows">
              {DEFAULT_KEYS.map((k) => (
                <Row key={k} label={t(`srv.f.${k}`)} hint={t(`srv.h.${k}`)} source={settings[k]?.source ?? "default"}>
                  <Switch
                    size="md"
                    checked={form[k]}
                    onChange={(e) => {
                      const v = e.currentTarget.checked;
                      setForm((f) => ({ ...f, [k]: v }));
                    }}
                    aria-label={t(`srv.f.${k}`)}
                  />
                </Row>
              ))}
            </div>
          </>
        )}
        {versionsSupported && (
          <>
            <div className="form-section-title">{t("srv.versionsTitle")}</div>
            <div className="form-section-hint">{t("srv.versionsHint")}</div>
            <div className="form-rows">
              {VERSION_KEYS.map((k) => (
                <Fragment key={k}>{version(k)}</Fragment>
              ))}
            </div>
          </>
        )}
        <Group justify="flex-end" mt="lg" gap="sm">
          <Button variant="default" disabled={changed.length === 0 || busy} onClick={() => setForm(initial)}>
            {t("srv.reset")}
          </Button>
          <Button disabled={changed.length === 0 || hasErrors} loading={busy} onClick={confirm}>
            {changed.length ? t("srv.save", { count: changed.length, n: changed.length }) : t("common.save")}
          </Button>
        </Group>
      </Card>
    </>
  );
}

function Row({ label, hint, source, children }: { label: string; hint: ReactNode; source: string; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="form-row">
      <div className="form-row-text">
        <div className="form-row-label">
          {label}
          <span className={`pill tone-${source === "override" ? "warn" : "neutral"}`} title={t(`srv.sourceHint.${source}`, { defaultValue: "" })}>
            {t(`srv.source.${source}`, { defaultValue: source })}
          </span>
        </div>
        <div className="form-row-hint">{hint}</div>
      </div>
      <div className="form-row-ctl">{children}</div>
    </div>
  );
}
