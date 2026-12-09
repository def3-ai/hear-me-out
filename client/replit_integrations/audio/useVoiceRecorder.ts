/**
 * React hook for voice recording using MediaRecorder API.
 * Prefers WebM/Opus, with MP4 and Ogg alternatives for other browser engines.
 */
import { useRef, useCallback, useState } from "react";

export type RecordingState = "idle" | "recording" | "stopped";

export class EmptyAudioRecordingError extends Error {
  constructor() {
    super("The microphone did not provide any audio data");
    this.name = "EmptyAudioRecordingError";
  }
}

export function getMicrophoneStartErrorMessage(error: unknown): string {
  const name = error && typeof error === "object" && "name" in error
    ? String((error as { name?: unknown }).name)
    : "";

  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
    return "Microphone access was denied. Allow microphone access for this site in your browser settings, then try again.";
  }

  if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") {
    return "No available microphone was found. Connect or enable a microphone, then try again.";
  }

  if (name === "NotReadableError" || name === "TrackStartError" || name === "AbortError") {
    return "The microphone is unavailable or being used by another app. Close other apps using it, then try again.";
  }

  if (name === "NotSupportedError" || name === "ReferenceError") {
    return "This browser couldn't start audio recording. Try another supported browser or update this one.";
  }

  return "Couldn't access your microphone. Check that it's connected and enabled, then try again.";
}

function stopStreamTracks(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => {
    try {
      track.stop();
    } catch {
      // Continue stopping the remaining tracks even if one browser track throws.
    }
  });
}

export function useVoiceRecorder() {
  const [state, setState] = useState<RecordingState>("idle");
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const startRecording = useCallback(async (): Promise<void> => {
    let stream: MediaStream | null = null;
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        const error = new Error("Audio recording is not supported in this browser");
        error.name = "NotSupportedError";
        throw error;
      }

      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/mp4",
        "audio/ogg;codecs=opus",
        "audio/ogg",
      ].find(type => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.start(100); // Collect chunks every 100ms
      mediaRecorderRef.current = recorder;
      setState("recording");
    } catch (error) {
      stopStreamTracks(stream);
      mediaRecorderRef.current = null;
      chunksRef.current = [];
      setState("idle");
      throw error;
    }
  }, []);

  const stopRecording = useCallback((): Promise<Blob> => {
    return new Promise((resolve, reject) => {
      const recorder = mediaRecorderRef.current;
      if (!recorder || recorder.state !== "recording") {
        mediaRecorderRef.current = null;
        chunksRef.current = [];
        setState("idle");
        reject(new EmptyAudioRecordingError());
        return;
      }

      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || chunksRef.current[0]?.type || "",
        });
        stopStreamTracks(recorder.stream);
        mediaRecorderRef.current = null;
        chunksRef.current = [];
        if (blob.size === 0) {
          setState("idle");
          reject(new EmptyAudioRecordingError());
          return;
        }
        setState("stopped");
        resolve(blob);
      };

      recorder.stop();
    });
  }, []);

  return { state, startRecording, stopRecording };
}

