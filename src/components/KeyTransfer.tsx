// Moving the admin key to another device with a QR code. The code is the encrypted key file
// and the server address: it opens only with the password, which is typed on the other device.
import { Alert, Button, Modal, Stack, Text } from "@mantine/core";
import jsQR from "jsqr";
import { QRCodeSVG } from "qrcode.react";
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import { backend } from "../lib/api";
import { localError } from "../lib/errors";
import { Icon } from "./Icon";

/** A phone or a tablet: the only place where the live camera is opened (a desktop build has
 *  no camera permission text, and asking for the camera there ends the app). */
const IS_HANDHELD = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

/** The code of this device's key, for another device to scan. */
export function KeyQrModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!opened) return;
    let live = true;
    backend
      .exportKey()
      .then((c) => live && setCode(c))
      .catch((e: unknown) => live && setError(localError(t, e)));
    return () => {
      live = false;
      // The code is not kept on screen or in memory after the window closes.
      setCode(null);
      setError(null);
    };
  }, [opened, t]);

  return (
    <Modal opened={opened} onClose={onClose} title={t("app.toDevice")} centered>
      <Stack gap="md" align="center">
        <Text size="sm" c="dimmed">
          {t("app.toDeviceBody")}
        </Text>
        {error && (
          <Alert color="red" variant="light" w="100%">
            {error}
          </Alert>
        )}
        {code && (
          <div className="qr-box">
            <QRCodeSVG value={code} size={280} level="L" bgColor="#ffffff" fgColor="#000000" marginSize={2} />
          </div>
        )}
        <Button variant="default" onClick={onClose}>
          {t("common.close")}
        </Button>
      </Stack>
    </Modal>
  );
}

function decode(data: ImageData): string | null {
  return jsQR(data.data, data.width, data.height, { inversionAttempts: "dontInvert" })?.data ?? null;
}

async function decodeFile(file: Blob): Promise<string | null> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return decode(ctx.getImageData(0, 0, canvas.width, canvas.height));
}

/** Reads the code of another device, with the camera or from a picture, and takes its key. */
export function KeyScan({ onDone, onBack }: { onDone: () => void; onBack: () => void }) {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [camera, setCamera] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    setCamera(false);
  }, []);
  useEffect(() => stop, [stop]);

  const take = useCallback(
    async (code: string) => {
      setBusy(true);
      setError(null);
      try {
        await backend.importKey(code);
        onDone();
      } catch (e) {
        setError(localError(t, e));
      } finally {
        setBusy(false);
      }
    },
    [onDone, t],
  );

  // The picture is attached once the <video> exists: it is drawn only after `camera` turns
  // true, so attaching it where the camera is opened finds no element and the frame stays black.
  useEffect(() => {
    const v = videoRef.current;
    if (!camera || !v || !streamRef.current) return;
    v.srcObject = streamRef.current;
    void v.play().catch(() => undefined);
    return () => {
      v.srcObject = null;
    };
  }, [camera]);

  useEffect(() => {
    if (!camera) return;
    let raf = 0;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const tick = () => {
      const v = videoRef.current;
      if (v && ctx && v.readyState >= 2 && v.videoWidth) {
        // A dense code needs detail, but a full camera frame is slow to search: cap the side.
        const scale = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight));
        canvas.width = Math.round(v.videoWidth * scale);
        canvas.height = Math.round(v.videoHeight * scale);
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
        const found = decode(ctx.getImageData(0, 0, canvas.width, canvas.height));
        if (found) {
          stop();
          void take(found);
          return;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [camera, stop, take]);

  const startCamera = async () => {
    setError(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("unsupported");
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1920 } }, audio: false });
      streamRef.current = stream;
      setCamera(true);
    } catch {
      setError(t("setup.scanNoCamera"));
    }
  };

  const fromFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = "";
    if (!file) return;
    setError(null);
    try {
      const found = await decodeFile(file);
      if (found) await take(found);
      else setError(t("setup.scanNotFound"));
    } catch {
      setError(t("setup.scanNotFound"));
    }
  };

  return (
    <Stack gap="md">
      <div>
        <h2 className="gate-h">{t("setup.scanTitle")}</h2>
        <Text size="sm" c="dimmed">
          {t("setup.scanBody")}
        </Text>
      </div>
      {camera && (
        <div className="scan-frame">
          <video ref={videoRef} muted playsInline autoPlay />
        </div>
      )}
      {error && (
        <Alert color="red" variant="light">
          {error}
        </Alert>
      )}
      {IS_HANDHELD && !camera && (
        <Button size="md" loading={busy} leftSection={<Icon name="key" size={18} />} onClick={() => void startCamera()}>
          {t("setup.scanCamera")}
        </Button>
      )}
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => void fromFile(e)} />
      <Button size="md" variant={IS_HANDHELD ? "default" : undefined} loading={busy && !IS_HANDHELD} onClick={() => fileRef.current?.click()}>
        {t("setup.scanPhoto")}
      </Button>
      <Button
        size="md"
        variant="subtle"
        onClick={() => {
          stop();
          onBack();
        }}
      >
        {t("setup.back")}
      </Button>
    </Stack>
  );
}
