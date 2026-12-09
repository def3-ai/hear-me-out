import type { Page } from "@playwright/test";

export type RecordingStartupFailure = "permission-denied" | "no-device" | "recorder-init";

/**
 * Chromium and Firefox keep their native fake devices. WebKit receives a generated
 * MediaStream, but still use their own MediaRecorder, Blob, and upload APIs.
 * This deliberately does not test hardware microphone permission prompts.
 */
export async function prepareRecordingInput(page: Page, browserName: string) {
  if (browserName !== "webkit") return;

  await page.addInitScript(() => {
    const contexts: AudioContext[] = [];
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      configurable: true,
      value: async (constraints: MediaStreamConstraints) => {
        if (!constraints.audio || constraints.video) {
          throw new Error("The test audio source only supports audio capture");
        }
        const context = new AudioContext();
        contexts.push(context);
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        const destination = context.createMediaStreamDestination();
        oscillator.frequency.value = 440;
        gain.gain.value = 0.1;
        oscillator.connect(gain);
        gain.connect(destination);
        oscillator.start();
        await context.resume();
        return destination.stream;
      },
    });
    window.addEventListener("pagehide", () => {
      for (const context of contexts) void context.close();
    });
  });
}

/**
 * Supply camera frames from a canvas while retaining the browser's native
 * MediaRecorder. Repainting is necessary because canvas capture only records
 * frames when the canvas changes in some headless engines.
 */
export async function prepareVideoRecordingInput(page: Page) {
  await page.addInitScript(() => {
    const nativeGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      configurable: true,
      value: async (constraints: MediaStreamConstraints) => {
        if (!constraints.video) return nativeGetUserMedia(constraints);

        const canvas = document.createElement("canvas");
        canvas.width = 320;
        canvas.height = 240;
        const context = canvas.getContext("2d")!;
        let frame = 0;
        let animationFrame = 0;
        const drawFrame = () => {
          context.fillStyle = "#496b83";
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.fillStyle = "#ffffff";
          context.fillText("Synthetic camera input", 24, 40);
          context.fillStyle = "#ffcc00";
          context.fillRect(frame % canvas.width, 70, 2, 2);
          frame += 1;
          animationFrame = requestAnimationFrame(drawFrame);
        };
        drawFrame();

        const stream = canvas.captureStream(10);
        stream.getVideoTracks()[0]?.addEventListener("ended", () => cancelAnimationFrame(animationFrame), { once: true });
        return stream;
      },
    });
  });
}

/**
 * Fail exactly the first microphone start, then allow the browser's normal capture
 * path. The retry therefore exercises the real MediaRecorder implementation.
 */
export async function prepareRecordingStartupFailure(
  page: Page,
  browserName: string,
  failure: RecordingStartupFailure,
) {
  await prepareRecordingInput(page, browserName);
  await page.addInitScript((startupFailure) => {
    let failurePending = true;
    let failedStream: MediaStream | null = null;
    let backupWrites = 0;

    Object.defineProperty(window, "__recordingStartupProbe", {
      configurable: true,
      get: () => ({
        backupWrites,
        failedStreamTrackStates: failedStream?.getTracks().map((track) => track.readyState) ?? [],
      }),
    });

    const originalPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.transaction?.db?.name === "hearmeout_backup" && this.name === "recordings") {
        backupWrites += 1;
      }
      return originalPut.apply(this, args);
    };

    if (startupFailure === "recorder-init") {
      const mediaDevices = navigator.mediaDevices;
      const nativeGetUserMedia = mediaDevices.getUserMedia.bind(mediaDevices);
      Object.defineProperty(mediaDevices, "getUserMedia", {
        configurable: true,
        value: async (constraints: MediaStreamConstraints) => {
          const stream = await nativeGetUserMedia(constraints);
          if (failurePending) failedStream = stream;
          return stream;
        },
      });

      const NativeMediaRecorder = window.MediaRecorder;
      const failOnce = new Proxy(NativeMediaRecorder, {
        construct(target, args) {
          if (failurePending) {
            failurePending = false;
            throw new DOMException("Recorder initialization failed", "NotSupportedError");
          }
          return Reflect.construct(target, args, target);
        },
      });
      Object.defineProperty(window, "MediaRecorder", {
        configurable: true,
        writable: true,
        value: failOnce,
      });
      return;
    }

    const mediaDevices = navigator.mediaDevices;
    const nativeGetUserMedia = mediaDevices.getUserMedia.bind(mediaDevices);
    Object.defineProperty(mediaDevices, "getUserMedia", {
      configurable: true,
      value: async (constraints: MediaStreamConstraints) => {
        if (failurePending) {
          failurePending = false;
          const name = startupFailure === "permission-denied" ? "NotAllowedError" : "NotFoundError";
          throw new DOMException("Synthetic microphone startup failure", name);
        }
        return nativeGetUserMedia(constraints);
      },
    });
  }, failure);
}

export async function readRecordingStartupProbe(page: Page): Promise<{
  backupWrites: number;
  failedStreamTrackStates: MediaStreamTrackState[];
}> {
  return page.evaluate(() => (window as any).__recordingStartupProbe);
}

/**
 * Make recording start successfully but stop without emitting any media chunks.
 * IndexedDB writes are counted so the test can prove an empty capture is rejected
 * before local recovery or server upload begins.
 */
export async function prepareSilentRecording(page: Page) {
  await page.addInitScript(() => {
    let localBackupWrites = 0;
    let capturedStream: MediaStream | null = null;
    Object.defineProperty(window, "__silentRecordingProbe", {
      configurable: true,
      get: () => ({
        localBackupWrites,
        trackStates: capturedStream?.getTracks().map(track => track.readyState) ?? [],
      }),
    });

    const originalPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.transaction?.db?.name === "hearmeout_backup" && this.name === "recordings") {
        localBackupWrites += 1;
      }
      return originalPut.apply(this, args);
    };

    class SilentMediaRecorder {
      static isTypeSupported() {
        return true;
      }

      readonly stream: MediaStream;
      readonly mimeType: string;
      state: "inactive" | "recording" = "inactive";
      ondataavailable: ((event: BlobEvent) => void) | null = null;
      onstop: ((event: Event) => void) | null = null;

      constructor(stream: MediaStream, options?: MediaRecorderOptions) {
        this.stream = stream;
        capturedStream = stream;
        this.mimeType = options?.mimeType || "audio/webm";
      }

      start() {
        this.state = "recording";
      }

      stop() {
        this.state = "inactive";
        queueMicrotask(() => this.onstop?.(new Event("stop")));
      }
    }

    Object.defineProperty(window, "MediaRecorder", {
      configurable: true,
      writable: true,
      value: SilentMediaRecorder,
    });
  });
}

export async function readSilentRecordingProbe(page: Page): Promise<{
  localBackupWrites: number;
  trackStates: MediaStreamTrackState[];
}> {
  return page.evaluate(() => (window as any).__silentRecordingProbe);
}
