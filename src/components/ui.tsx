import { ActionIcon, Alert, Button, Code, CopyButton, Group, Loader, Radio, Stack, Text, TextInput, Tooltip } from "@mantine/core";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { AdminError } from "../lib/api";
import { fmtNum } from "../lib/format";
import { useNow } from "../lib/hooks";
import { passwordStrength, type PasswordRule } from "../lib/password";
import { useSession } from "../lib/session";
import { installUpdate, startUpdater, useUpdater } from "../lib/updater";
import { Icon, type IconName } from "./Icon";

export type Tone = "ok" | "warn" | "bad" | "off" | "neutral";

export function PageHeader({
  title,
  subtitle,
  updatedAt,
  loading,
  onRefresh,
  children,
}: {
  title: string;
  subtitle?: string;
  updatedAt?: number | null;
  loading?: boolean;
  onRefresh?: () => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="page-head">
      <div style={{ minWidth: 0 }}>
        <h1>{title}</h1>
        {subtitle && <div className="page-sub">{subtitle}</div>}
      </div>
      <Group gap={10} wrap="nowrap">
        {children}
        {updatedAt !== undefined && <UpdatedLabel at={updatedAt ?? null} />}
        {onRefresh && (
          <Tooltip label={t("common.refresh")}>
            <ActionIcon variant="light" color="gray" size={36} radius="var(--r-input)" onClick={onRefresh} aria-label={t("common.refresh")}>
              {loading ? <Loader size={16} color="var(--muted)" /> : <Icon name="refresh" size={18} />}
            </ActionIcon>
          </Tooltip>
        )}
      </Group>
    </div>
  );
}

function UpdatedLabel({ at }: { at: number | null }) {
  const { t } = useTranslation();
  const now = useNow(5000);
  if (!at) return null;
  const s = Math.max(0, Math.round((now - at) / 1000));
  return <span className="updated">{s < 5 ? t("common.updatedNow") : t("common.updatedAgo", { s })}</span>;
}

export function Card({ title, icon, extra, children, className }: { title?: string; icon?: IconName; extra?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className ?? ""}`}>
      {(title || extra) && (
        <div className="card-head">
          <div className="card-title">
            {icon && <Icon name={icon} size={17} />}
            {title}
          </div>
          {extra}
        </div>
      )}
      {children}
    </section>
  );
}

export function Kpi({ label, value, hint, tone = "neutral", icon, onClick }: { label: string; value: ReactNode; hint?: ReactNode; tone?: Tone; icon?: IconName; onClick?: () => void }) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag className={`kpi tone-${tone}`} onClick={onClick} type={onClick ? "button" : undefined}>
      <div className="kpi-label">
        {icon && <Icon name={icon} size={15} />}
        {label}
      </div>
      <div className="kpi-value">{value}</div>
      {hint && <div className="kpi-hint">{hint}</div>}
    </Tag>
  );
}

/** Horizontal meter; `pct` 0..100 (null: unknown). */
export function Gauge({ label, pct, detail, tone }: { label: string; pct: number | null; detail: ReactNode; tone: Tone }) {
  const p = pct === null ? 0 : Math.max(0, Math.min(100, pct));
  return (
    <div className={`gauge tone-${tone}`}>
      <div className="gauge-top">
        <span>{label}</span>
        {/* Under 10% one decimal shows: a server process that uses 0.3% is not at "0%". */}
        <b>{pct === null ? "—" : `${fmtNum(pct, pct < 10 ? 1 : 0)}%`}</b>
      </div>
      <div className="gauge-bar" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p)}>
        <i style={{ width: `${p}%` }} />
      </div>
      <div className="gauge-detail">{detail}</div>
    </div>
  );
}

export function StatusChip({ label, tone, value }: { label: string; tone: Tone; value?: ReactNode }) {
  return (
    <div className={`chip tone-${tone}`}>
      <span className="dot" />
      <span className="chip-label">{label}</span>
      {value !== undefined && <span className="chip-value">{value}</span>}
    </div>
  );
}

export function BoolBadge({ on, onLabel, offLabel }: { on: boolean | null | undefined; onLabel?: string; offLabel?: string }) {
  const { t } = useTranslation();
  if (on === null || on === undefined) return <span className="pill tone-off">—</span>;
  return <span className={`pill tone-${on ? "ok" : "off"}`}>{on ? (onLabel ?? t("common.on")) : (offLabel ?? t("common.off"))}</span>;
}

export function Copyable({ value, mono = true }: { value: string; mono?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="copyable">
      <code className={mono ? "mono" : undefined}>{value}</code>
      <CopyButton value={value} timeout={1600}>
        {({ copied, copy }) => (
          <Button size="xs" variant={copied ? "light" : "default"} onClick={copy} leftSection={<Icon name={copied ? "check" : "copy"} size={14} />}>
            {copied ? t("common.copied") : t("common.copy")}
          </Button>
        )}
      </CopyButton>
    </div>
  );
}

/** How to authorize this key on the server. */
export function KeyInstructions({ publicKey }: { publicKey: string }) {
  const { t } = useTranslation();
  const line = `CHATAPP_ADMIN_PUBLIC_KEYS=${publicKey}`;
  return (
    <div className="steps">
      <ol>
        <li>{t("setup.step1")}</li>
        <li>
          {t("setup.step2")}
          <Copyable value={line} />
          <Text size="xs" c="dimmed" mt={4}>
            {t("setup.step2hint")}
          </Text>
        </li>
        <li>
          {t("setup.step3")}
          <Code block mt={6}>
            docker compose up -d server
          </Code>
        </li>
        <li>{t("setup.step4")}</li>
      </ol>
    </div>
  );
}

export function ApiErrorAlert({ error, onRetry }: { error: AdminError; onRetry?: () => void }) {
  const { t } = useTranslation();
  const publicKey = useSession((s) => s.status?.public_key);
  const server = useSession((s) => s.status?.server_url);
  let title: string;
  let body: ReactNode;
  switch (error.kind) {
    case "unauthorized":
      title = t("errors.unauthorizedTitle");
      body = (
        <>
          <Text size="sm">{t("errors.unauthorizedBody", { server })}</Text>
          {publicKey && <KeyInstructions publicKey={publicKey} />}
        </>
      );
      break;
    case "disabled":
      title = t("errors.disabledTitle");
      body = <Text size="sm">{t("errors.disabledBody")}</Text>;
      break;
    case "network":
      title = t("errors.networkTitle");
      body = <Text size="sm">{t("errors.networkBody", { server })}</Text>;
      break;
    case "locked":
      title = t("errors.lockedTitle");
      body = null;
      break;
    default:
      title = t("errors.genericTitle");
      body = (
        <Text size="sm" className="mono">
          {error.status ? `HTTP ${error.status} · ` : ""}
          {error.message}
        </Text>
      );
  }
  return (
    <Alert color="red" variant="light" title={title} icon={<Icon name="alert" size={18} />} className="api-error">
      {body}
      {onRetry && (
        <Button size="xs" variant="default" mt="sm" onClick={onRetry}>
          {t("common.retry")}
        </Button>
      )}
    </Alert>
  );
}

export function Loading() {
  return (
    <div className="center-pad">
      <Loader size="sm" color="var(--accent)" />
    </div>
  );
}

export function Empty({ text, icon = "info" }: { text: string; icon?: IconName }) {
  return (
    <div className="empty">
      <Icon name={icon} size={22} />
      <span>{text}</span>
    </div>
  );
}

const STRENGTH_COLORS = ["var(--danger)", "var(--danger)", "#d98b1b", "#c9a800", "var(--accent)"];

export function PasswordStrength({ value, problems }: { value: string; problems: PasswordRule[] }) {
  const { t } = useTranslation();
  if (!value) return null;
  const score = passwordStrength(value);
  return (
    <div>
      <div className="strength">
        {[0, 1, 2, 3].map((i) => (
          <i key={i} style={i < Math.max(1, score) ? { background: STRENGTH_COLORS[score] } : undefined} />
        ))}
      </div>
      <div className="strength-meta" style={{ marginTop: 6 }}>
        <span>{t("password.strength")}</span>
        <span style={{ color: STRENGTH_COLORS[score], fontWeight: 650 }}>{t(`password.level${score}`)}</span>
      </div>
      {problems.length > 0 && (
        <ul className="rules">
          {problems.map((p) => (
            <li key={p}>{t(`password.rule.${p}`)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

const host = (url: string) => url.replace(/^https?:\/\//, "");

/** The server to manage: the official one unless the admin chooses "Change" and enters the
 *  address of another. `value` is the address that will be used; the other address stays
 *  saved in the app whichever of the two is chosen. */
export function ServerChoice({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (url: string) => void;
  error?: string | null;
}) {
  const { t } = useTranslation();
  const official = useSession((s) => s.status?.default_server_url) ?? "";
  const saved = useSession((s) => s.status?.other_server_url) ?? "";
  const [open, setOpen] = useState(false);
  const [other, setOther] = useState(saved || (value !== official ? value : ""));
  const useOther = value !== official;

  if (!open && !error) {
    return (
      <div>
        <div className="field-label">{t("server.label")}</div>
        <Group gap="sm" justify="space-between" wrap="nowrap">
          <Text size="sm" className="mono" style={{ wordBreak: "break-all", unicodeBidi: "normal" }}>
            {host(value)}
            {!useOther && (
              <Text span size="xs" c="dimmed" ms={8} style={{ fontFamily: "var(--mantine-font-family)" }}>
                {t("server.official")}
              </Text>
            )}
          </Text>
          <Button variant="subtle" size="compact-sm" onClick={() => setOpen(true)}>
            {t("server.change")}
          </Button>
        </Group>
      </div>
    );
  }

  return (
    <Radio.Group
      label={t("server.label")}
      value={useOther ? "other" : "official"}
      onChange={(v) => onChange(v === "official" ? official : other)}
    >
      <Stack gap="xs" mt={6}>
        <Radio value="official" label={`${t("server.officialOption")} (${host(official)})`} />
        <Radio value="other" label={t("server.otherOption")} />
        {useOther && (
          <TextInput
            aria-label={t("server.otherOption")}
            description={t("setup.serverHint")}
            placeholder="https://chat.example.org"
            value={other}
            onChange={(e) => {
              setOther(e.currentTarget.value);
              onChange(e.currentTarget.value);
            }}
            error={error ?? undefined}
            spellCheck={false}
            autoCapitalize="off"
            autoFocus
          />
        )}
      </Stack>
    </Radio.Group>
  );
}

/** "Dialog Admin X is available", with the button that installs it. Nothing is downloaded
 *  before the click; the update is accepted only with the publisher's signature. */
export function UpdateBanner() {
  const { t } = useTranslation();
  const available = useUpdater((s) => s.available);
  const enabled = useUpdater((s) => s.enabled);
  const installing = useUpdater((s) => s.installing);
  const [error, setError] = useState(false);
  useEffect(() => startUpdater(), []);
  if (!enabled || !available) return null;
  const install = () => {
    setError(false);
    installUpdate().catch(() => setError(true));
  };
  return (
    <Alert color={error ? "red" : "brand"} variant="light" icon={<Icon name="info" size={18} />} className="update-banner">
      <Group justify="space-between" gap="sm" wrap="nowrap">
        <Text size="sm">{error ? t("update.failed") : t("update.available", { version: available.version })}</Text>
        <Button size="compact-sm" onClick={install} loading={installing}>
          {t("update.install")}
        </Button>
      </Group>
    </Alert>
  );
}
