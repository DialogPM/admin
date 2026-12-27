// Notices from the operator, shown in the apps: to everyone or to one account. Each one is
// signed with the admin key on this computer; the apps verify the signature, so the server
// only stores and delivers what was written here.
import { ActionIcon, Button, FileButton, Group, Modal, Pagination, Progress, SegmentedControl, Stack, Table, Text, Textarea, TextInput, Tooltip } from "@mantine/core";
import { modals } from "@mantine/modals";
import { notifications } from "@mantine/notifications";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../components/Icon";
import { ApiErrorAlert, Card, Copyable, Empty, Loading, PageHeader } from "../components/ui";
import { adminCall, backend, uploadNoticeVideo, withQuery } from "../lib/api";
import { notifyError } from "../lib/errors";
import { fmtBytes, fmtDateTime, fmtNum, fmtRelative, shortId } from "../lib/format";
import { useAdminQuery } from "../lib/hooks";
import { isTypedAccount } from "../lib/noticeTarget";
import { videoProblem } from "../lib/noticeVideo";
import { useSession } from "../lib/session";
import type { AccountSummary, Badges, Notice, Notices as NoticesT } from "../lib/types";

const PAGE = 20;
const isoOf = (ms: number) => new Date(ms).toISOString();

/** How many accounts got the notice and read it; nothing on a server that does not count. */
function Seen({ notice: n }: { notice: Notice }) {
  const { t } = useTranslation();
  if (n.received === undefined || n.read === undefined || n.audience === undefined) return null;
  const text =
    n.target === "*"
      ? t("notices.seenCounts", { received: fmtNum(n.received), audience: fmtNum(n.audience), read: fmtNum(n.read) })
      : t(n.read ? "notices.seenRead" : n.received ? "notices.seenReceived" : "notices.seenNone");
  return (
    <Text size="xs" c="dimmed" mt={6}>
      {text}
    </Text>
  );
}

export function Notices() {
  const { t } = useTranslation();
  const version = useSession((s) => s.version);
  const bump = useSession((s) => s.bump);
  const openAccount = useSession((s) => s.openAccount);
  const [page, setPage] = useState(1);
  const q = useAdminQuery<NoticesT>(withQuery("/v1/admin/notices", { limit: PAGE, offset: (page - 1) * PAGE }), null, version);
  const badges = useAdminQuery<Badges>("/v1/admin/badges", null, version);

  const [to, setTo] = useState<"everyone" | "account">("everyone");
  const [who, setWho] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  // The video to attach: `url` shows it from the disk, nothing is uploaded before publishing.
  const [video, setVideo] = useState<{ file: File; url: string } | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [sent, setSent] = useState<number | null>(null);
  const resetPicker = useRef<() => void>(null);
  const maxBytes = q.data?.media_max_bytes ?? 0;
  useEffect(() => () => void (video && URL.revokeObjectURL(video.url)), [video]);

  const pickVideo = async (file: File | null) => {
    // The same file can be picked again after it was removed.
    resetPicker.current?.();
    if (!file) return;
    const problem = await videoProblem(file, maxBytes);
    setVideoError(
      problem === "size" ? t("notices.videoTooLarge", { size: fmtBytes(file.size), max: fmtBytes(maxBytes) }) : problem ? t("notices.videoType") : null,
    );
    if (!problem) setVideo({ file, url: URL.createObjectURL(file) });
  };

  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<{ target: string; label: string } | null>(null);

  // The account a notice goes to: looked up by number, @username or id before anything is signed.
  const review = async () => {
    if (!title.trim() || !body.trim()) return;
    if (to === "everyone") return setConfirm({ target: "*", label: t("notices.everyone") });
    setBusy(true);
    try {
      const found = await adminCall<{ items: AccountSummary[] }>("GET", withQuery("/v1/admin/accounts", { query: who.trim(), limit: 2 }));
      if (found.items.length !== 1) {
        notifications.show({ color: "red", message: t(found.items.length ? "notices.manyAccounts" : "notices.noAccount") });
        return;
      }
      const a = found.items[0];
      if (!isTypedAccount(who, a)) {
        notifications.show({ color: "red", message: t("notices.noAccount") });
        return;
      }
      setConfirm({ target: a.id, label: a.number ?? (a.username ? `@${a.username}` : shortId(a.id)) });
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  const publish = async () => {
    if (!confirm) return;
    setBusy(true);
    try {
      const text = { title: title.trim(), body: body.trim().replace(/\r\n/g, "\n") };
      // The file first: a notice is signed about now, and a large upload takes minutes.
      if (video) setSent(0);
      const media = video ? await uploadNoticeVideo(video.file, setSent) : null;
      const s = await backend.signNotice(confirm.target, text.title, text.body, media);
      await adminCall("POST", "/v1/admin/notices", {
        target: confirm.target,
        ...text,
        created_at: s.time,
        key: s.key,
        signature: s.signature,
        ...(media && { media: { ...media, signature: s.media_signature } }),
      });
      notifications.show({ color: "brand", message: t("notices.published") });
      setConfirm(null);
      setTitle("");
      setBody("");
      setWho("");
      setVideo(null);
      setPage(1);
      bump();
    } catch (e) {
      notifyError(e);
    } finally {
      setSent(null);
      setBusy(false);
    }
  };

  const remove = (id: number) =>
    modals.openConfirmModal({
      title: t("notices.deleteTitle"),
      children: <Text size="sm">{t("notices.deleteBody")}</Text>,
      labels: { confirm: t("notices.delete"), cancel: t("common.cancel") },
      confirmProps: { color: "red" },
      onConfirm: async () => {
        try {
          await adminCall("POST", `/v1/admin/notices/${encodeURIComponent(id)}/delete`);
          bump();
        } catch (e) {
          notifyError(e);
        }
      },
    });

  const total = q.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const official = badges.data?.items ?? [];
  return (
    <div className="page">
      <PageHeader title={t("nav.notices")} subtitle={t("notices.subtitle")} updatedAt={q.updatedAt} loading={q.loading} onRefresh={q.reload} />
      <Card title={t("notices.write")} icon="bell">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void review();
          }}
        >
          <Stack gap="sm">
            <Group align="flex-end">
              <SegmentedControl
                value={to}
                onChange={(v) => setTo(v as "everyone" | "account")}
                data={[
                  { value: "everyone", label: t("notices.everyone") },
                  { value: "account", label: t("notices.oneAccount") },
                ]}
              />
              {to === "account" && (
                <TextInput style={{ flex: 1 }} placeholder={t("notices.accountHint")} value={who} onChange={(e) => setWho(e.currentTarget.value)} spellCheck={false} />
              )}
            </Group>
            <TextInput label={t("notices.title")} value={title} onChange={(e) => setTitle(e.currentTarget.value)} maxLength={120} />
            <Textarea label={t("notices.body")} description={t("notices.bodyHint")} value={body} onChange={(e) => setBody(e.currentTarget.value)} autosize minRows={3} maxLength={2000} />
            {maxBytes > 0 && !video && (
              <div>
                <FileButton onChange={(f) => void pickVideo(f)} accept="video/mp4,.mp4" resetRef={resetPicker}>
                  {(props) => (
                    <Button {...props} variant="default" leftSection={<Icon name="video" size={17} />}>
                      {t("notices.addVideo")}
                    </Button>
                  )}
                </FileButton>
                <Text size="xs" c={videoError ? "red" : "dimmed"} mt={6} role={videoError ? "alert" : undefined}>
                  {videoError ?? t("notices.videoHint", { max: fmtBytes(maxBytes) })}
                </Text>
              </div>
            )}
            {video && (
              <div className="notice-video">
                <video src={video.url} controls preload="metadata" />
                <div className="notice-video-info">
                  <Text size="sm" fw={600} style={{ overflowWrap: "anywhere" }}>
                    {video.file.name}
                  </Text>
                  <Text size="sm" c="dimmed">
                    {fmtBytes(video.file.size)}
                  </Text>
                  <Button variant="subtle" color="red" size="compact-sm" onClick={() => setVideo(null)}>
                    {t("notices.removeVideo")}
                  </Button>
                </div>
              </div>
            )}
            <Group justify="flex-end">
              <Button type="submit" loading={busy && !confirm} disabled={!title.trim() || !body.trim() || (to === "account" && !who.trim())}>
                {t("notices.review")}
              </Button>
            </Group>
          </Stack>
        </form>
      </Card>

      {q.error && <ApiErrorAlert error={q.error} onRetry={q.reload} />}
      {!q.data && !q.error && <Loading />}
      {q.data && q.data.items.length === 0 && <Empty text={t("notices.empty")} icon="bell" />}
      {q.data && q.data.items.length > 0 && (
        <div className="card table-card">
          <Table className="stack" verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t("notices.sent")}</Table.Th>
                <Table.Th>{t("notices.to")}</Table.Th>
                <Table.Th>{t("notices.text")}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {q.data.items.map((n) => (
                <Table.Tr key={n.id}>
                  <Table.Td style={{ whiteSpace: "nowrap" }}>
                    <Tooltip label={fmtDateTime(isoOf(n.created_at))}>
                      <span>{fmtRelative(isoOf(n.created_at))}</span>
                    </Tooltip>
                  </Table.Td>
                  <Table.Td style={{ whiteSpace: "nowrap" }}>
                    {n.target === "*" ? (
                      <span className="pill tone-neutral">{t("notices.everyone")}</span>
                    ) : (
                      <Button variant="subtle" size="compact-sm" onClick={() => openAccount(n.target)}>
                        {n.number ?? shortId(n.target)}
                      </Button>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Text fw={600} size="sm">
                      {n.title}
                    </Text>
                    <Text size="sm" c="dimmed" style={{ whiteSpace: "pre-wrap" }}>
                      {n.body}
                    </Text>
                    {n.media && (
                      <span className="pill tone-neutral" style={{ marginTop: 6 }}>
                        <Icon name="video" size={14} />
                        {t("notices.video")} · {fmtBytes(n.media.size)}
                      </span>
                    )}
                    <Seen notice={n} />
                  </Table.Td>
                  <Table.Td ta="end">
                    <Tooltip label={t("notices.delete")}>
                      <ActionIcon variant="subtle" color="gray" onClick={() => remove(n.id)} aria-label={t("notices.delete")}>
                        <Icon name="trash" size={17} />
                      </ActionIcon>
                    </Tooltip>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          {pages > 1 && (
            <Group justify="space-between" p="md">
              <Text size="sm" c="dimmed">
                {t("common.totalItems", { n: fmtNum(total) })}
              </Text>
              <Pagination total={pages} value={page} onChange={setPage} size="sm" />
            </Group>
          )}
        </div>
      )}

      <Card title={t("notices.official")} icon="okcircle">
        {official.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("notices.officialEmpty")}
          </Text>
        ) : (
          <Table verticalSpacing="xs">
            <Table.Tbody>
              {official.map((b) => (
                <Table.Tr key={b.account_id}>
                  <Table.Td fw={600}>{b.label}</Table.Td>
                  <Table.Td>
                    <Button variant="subtle" size="compact-sm" onClick={() => openAccount(b.account_id)}>
                      {b.number}
                      {b.username ? ` · @${b.username}` : ""}
                    </Button>
                  </Table.Td>
                  <Table.Td ta="end" c="dimmed">
                    {fmtRelative(isoOf(b.issued_at))}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Card>

      <Modal opened={!!confirm} onClose={() => !busy && setConfirm(null)} title={t("notices.confirmTitle")}>
        {confirm && (
          <Stack>
            <Text size="sm">{confirm.target === "*" ? t("notices.confirmEveryone") : t("notices.confirmOne", { label: confirm.label })}</Text>
            {/* The id is what gets signed; the number and the name are what the server says. */}
            {confirm.target !== "*" && <Copyable value={confirm.target} />}
            <div className="ban-box" style={{ whiteSpace: "pre-wrap" }}>
              <b>{title.trim()}</b>
              <div>{body.trim()}</div>
              {video && (
                <div>
                  {t("notices.video")}: {video.file.name} · {fmtBytes(video.file.size)}
                </div>
              )}
            </div>
            {video && sent !== null && (
              <div>
                <Text size="sm" mb={6}>
                  {t("notices.sendingVideo", { sent: fmtBytes(sent), size: fmtBytes(video.file.size) })}
                </Text>
                <Progress value={(sent / Math.max(1, video.file.size)) * 100} aria-label={t("notices.video")} />
              </div>
            )}
            <Text size="xs" c="dimmed">
              {t("notices.confirmNote")}
            </Text>
            <Group justify="flex-end">
              <Button variant="default" disabled={busy} onClick={() => setConfirm(null)}>
                {t("common.cancel")}
              </Button>
              <Button loading={busy} onClick={() => void publish()}>
                {t("notices.publish")}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </div>
  );
}
