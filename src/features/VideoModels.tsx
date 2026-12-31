import { ActionIcon, Button, Checkbox, Group, NativeSelect, Stack, TextInput } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Icon } from "../components/Icon";
import { MAX_MODELS } from "../lib/callModels";
import { VIDEO_STARTS, type VideoModel, type VideoStart } from "../lib/types";

/** Phones that send simpler video: a model, and what it leaves out. */
export function VideoModels({ value, onChange }: { value: VideoModel[]; onChange: (v: VideoModel[]) => void }) {
  const { t } = useTranslation();
  const set = (i: number, patch: Partial<VideoModel>) => onChange(value.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <Stack gap="xs" align="flex-start">
      {value.map((r, i) => (
        <Group key={i} gap="xs">
          <TextInput
            w={150}
            dir="ltr"
            placeholder="SM-A12*"
            maxLength={64}
            value={r.model}
            onChange={(e) => set(i, { model: e.currentTarget.value })}
            aria-label={t("srv.model")}
          />
          <NativeSelect
            value={r.start ?? ""}
            onChange={(e) => set(i, { start: (e.currentTarget.value || null) as VideoStart | null })}
            data={[{ value: "", label: t("srv.videoAuto") }, ...VIDEO_STARTS.map((s) => ({ value: s, label: t("srv.videoUpTo", { p: `${s}p` }) }))]}
            aria-label={t("srv.f.calls_video_models")}
          />
          <Checkbox label={t("srv.noVp9")} checked={r.no_vp9} onChange={(e) => set(i, { no_vp9: e.currentTarget.checked })} />
          <ActionIcon variant="subtle" color="red" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label={t("srv.removeModel")}>
            <Icon name="trash" size={17} />
          </ActionIcon>
        </Group>
      ))}
      <Button variant="default" size="xs" disabled={value.length >= MAX_MODELS} onClick={() => onChange([...value, { model: "", no_vp9: false, start: null }])}>
        {t("srv.addModel")}
      </Button>
    </Stack>
  );
}
