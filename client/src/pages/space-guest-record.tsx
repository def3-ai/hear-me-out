import { useState, useRef, useEffect, useCallback } from "react";
import { useParams } from "wouter";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { Mic, MicOff, Send, Loader2, CheckCircle, AlertCircle, Users } from "lucide-react";
import { Link } from "wouter";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  deleteGuestRecordingDraft,
  getGuestRecordingDraft,
  saveGuestRecordingDraft,
  type GuestDraftIdentity,
} from "@/lib/guestRecordingDraft";

type RecordingState = "idle" | "recording" | "recorded" | "submitting" | "done";
type GuestProcessingStatus = "checking" | "processing" | "ready" | "failed" | "retrying" | "unavailable";
type DraftStorageState =
  | "checking"
  | "ready"
  | "saving"
  | "saved"
  | "unavailable"
  | "deleting"
  | "cleanup-failed";

function getLeaveWarning(storageState: DraftStorageState): string {
  if (storageState === "saved") {
    return "Your unsent recording is saved on this device. You can return to this page to finish it. Leave this page?";
  }
  if (storageState === "saving" || storageState === "deleting") {
    return "Your unsent recording is still being saved. If you leave now, it may be lost. Leave this page?";
  }
  if (storageState === "cleanup-failed") {
    return "This recording has not been submitted, and its saved copy could not be removed. It may remain on this device. Leave this page?";
  }
  return "Your unsent recording is not saved on this device and may be lost if you leave. Leave this page?";
}

let activeGuestRecordingPopStateGuard: ((event: PopStateEvent) => void) | null = null;
if (typeof window !== "undefined") {
  // Register before Wouter's router listeners so a popstate can be guarded
  // before the router commits the previous route.
  window.addEventListener("popstate", event => {
    activeGuestRecordingPopStateGuard?.(event);
  }, true);
}

export default function SpaceGuestRecordPage() {
  const params = useParams<{ id: string }>();
  const spaceId = parseInt(params.id || "0");
  const { toast } = useToast();

  const [state, setState] = useState<RecordingState>("idle");
  const [submittedSubmissionId, setSubmittedSubmissionId] = useState<string | null>(null);
  const [guestProcessingStatus, setGuestProcessingStatus] = useState<GuestProcessingStatus>("checking");
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [title, setTitle] = useState("");
  const [duration, setDuration] = useState(0);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [draftIdentity, setDraftIdentity] = useState<GuestDraftIdentity | null>(null);
  const [draftStorageState, setDraftStorageState] = useState<DraftStorageState>("checking");
  const [draftStorageMessage, setDraftStorageMessage] = useState<string | null>(null);
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [leaveConfirmationOpen, setLeaveConfirmationOpen] = useState(false);
  const hasUnsentRecording = state === "recording" ||
    ((state === "recorded" || state === "submitting") && audioBlob !== null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const submissionIdRef = useRef<string | null>(null);
  const draftWriteQueueRef = useRef<Promise<void>>(Promise.resolve());
  const draftWriteVersionRef = useRef(0);
  const hasUnsentRecordingRef = useRef(false);
  const leaveWarningRef = useRef(getLeaveWarning("checking"));
  const pendingBackNavigationRef = useRef(false);
  const allowNextPopStateRef = useRef(false);
  const guardedLocationRef = useRef<{ href: string; historyState: unknown }>({
    href: "",
    historyState: null,
  });

  hasUnsentRecordingRef.current = hasUnsentRecording;
  leaveWarningRef.current = getLeaveWarning(draftStorageState);

  const queueDraftSave = useCallback((
    identity: GuestDraftIdentity,
    blob: Blob,
    draftTitle: string,
    draftDuration: number,
    submissionId: string,
  ) => {
    const write = draftWriteQueueRef.current
      .catch(() => undefined)
      .then(() => saveGuestRecordingDraft(identity, {
        blob,
        title: draftTitle,
        duration: draftDuration,
        mediaType: blob.type || "audio/webm",
        submissionId,
      }));
    draftWriteQueueRef.current = write;
    return write;
  }, []);

  const persistDraft = useCallback(async (
    identity: GuestDraftIdentity,
    blob: Blob,
    draftTitle: string,
    draftDuration: number,
    submissionId: string,
  ) => {
    const version = ++draftWriteVersionRef.current;
    setDraftStorageState("saving");
    setDraftStorageMessage("Saving this recording on this device…");
    try {
      await queueDraftSave(identity, blob, draftTitle, draftDuration, submissionId);
      if (draftWriteVersionRef.current === version) {
        setDraftStorageState("saved");
        setDraftStorageMessage("Saved on this device. You can return later to finish your recording.");
      }
      return true;
    } catch {
      if (draftWriteVersionRef.current === version) {
        setDraftStorageState("unavailable");
        setDraftStorageMessage(
          "Could not save this recording on this device. You can still submit it, but it may be lost if you leave or reload.",
        );
      }
      return false;
    }
  }, [queueDraftSave]);

  useEffect(() => {
    let cancelled = false;

    const loadDraft = async () => {
      let identity: GuestDraftIdentity;
      try {
        const response = await fetch(`/api/spaces/${spaceId}/guest-session`, {
          credentials: "include",
          cache: "no-store",
        });
        if (!response.ok) {
          throw new Error("Could not verify the guest session.");
        }

        const session = await response.json() as {
          inviteId?: unknown;
          spaceId?: unknown;
        };
        if (
          typeof session.inviteId !== "number" ||
          !Number.isSafeInteger(session.inviteId) ||
          session.inviteId <= 0 ||
          session.spaceId !== spaceId
        ) {
          throw new Error("The guest session details were invalid.");
        }

        identity = { inviteId: session.inviteId, spaceId };
      } catch {
        if (!cancelled) {
          setDraftStorageState("unavailable");
          setDraftStorageMessage(
            "Could not verify this guest invite. Reopen the invite link before recording.",
          );
          setDraftLoaded(true);
        }
        return;
      }

      if (cancelled) return;
      setDraftIdentity(identity);
      try {
        const draft = await getGuestRecordingDraft(identity);
        if (cancelled) return;

        if (draft) {
          submissionIdRef.current = draft.submissionId;
          setAudioBlob(draft.blob);
          setTitle(draft.title);
          setDuration(draft.duration);
          setState("recorded");
          setDraftStorageState("saved");
          setDraftStorageMessage("Restored your saved recording from this device.");
        } else {
          setDraftStorageState("ready");
          setDraftStorageMessage(null);
        }
      } catch {
        if (cancelled) return;
        setDraftStorageState("unavailable");
        setDraftStorageMessage(
          "Could not check saved recordings on this device. New recordings may be lost if you leave or reload.",
        );
      } finally {
        if (!cancelled) setDraftLoaded(true);
      }
    };

    void loadDraft();
    return () => {
      cancelled = true;
    };
  }, [spaceId]);

  useEffect(() => {
    if (state !== "done" || !submittedSubmissionId) return;

    let cancelled = false;
    let timeout: ReturnType<typeof setTimeout> | null = null;

    const checkStatus = async () => {
      try {
        const response = await fetch(
          `/api/spaces/${spaceId}/guest-recording/${encodeURIComponent(submittedSubmissionId)}/status`,
          { credentials: "include", cache: "no-store" },
        );
        if (cancelled) return;

        if (response.status === 403 || response.status === 404) {
          setGuestProcessingStatus("unavailable");
          return;
        }
        if (!response.ok) {
          setGuestProcessingStatus("retrying");
          timeout = setTimeout(() => void checkStatus(), 5000);
          return;
        }

        const result = await response.json() as { status?: unknown };
        if (cancelled) return;
        if (
          result.status !== "processing" &&
          result.status !== "ready" &&
          result.status !== "failed"
        ) {
          setGuestProcessingStatus("unavailable");
          return;
        }

        setGuestProcessingStatus(result.status);
        if (result.status === "processing") {
          timeout = setTimeout(() => void checkStatus(), 3000);
        }
      } catch {
        if (cancelled) return;
        setGuestProcessingStatus("retrying");
        timeout = setTimeout(() => void checkStatus(), 5000);
      }
    };

    setGuestProcessingStatus("checking");
    void checkStatus();
    return () => {
      cancelled = true;
      if (timeout) clearTimeout(timeout);
    };
  }, [spaceId, state, submittedSubmissionId]);

  useEffect(() => {
    if (!draftLoaded || state !== "recorded" || !audioBlob) return;
    if (!draftIdentity) {
      setDraftStorageState("unavailable");
      return;
    }

    submissionIdRef.current ??= crypto.randomUUID();
    void persistDraft(
      draftIdentity,
      audioBlob,
      title,
      duration,
      submissionIdRef.current,
    );
  }, [audioBlob, draftIdentity, draftLoaded, duration, persistDraft, state]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (mediaRecorderRef.current?.state === "recording") {
        mediaRecorderRef.current.stop();
      }
    };
  }, []);

  useEffect(() => {
    guardedLocationRef.current = {
      href: window.location.href,
      historyState: window.history.state,
    };

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasUnsentRecordingRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };

    const handleInternalLinkClick = (event: MouseEvent) => {
      if (
        !hasUnsentRecordingRef.current ||
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }

      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest<HTMLAnchorElement>("a[href]");
      if (!link || link.hasAttribute("download")) return;
      if (link.target && link.target.toLowerCase() !== "_self") return;

      const destination = new URL(link.href, window.location.href);
      if (
        destination.origin !== window.location.origin ||
        destination.pathname === window.location.pathname
      ) {
        return;
      }

       if (window.confirm(leaveWarningRef.current)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };

    const handleBackOrForward = (event: PopStateEvent) => {
      if (allowNextPopStateRef.current) {
        allowNextPopStateRef.current = false;
        guardedLocationRef.current = {
          href: window.location.href,
          historyState: window.history.state,
        };
        return;
      }

      if (!hasUnsentRecordingRef.current) {
        guardedLocationRef.current = {
          href: window.location.href,
          historyState: window.history.state,
        };
        return;
      }

      // Popstate runs after the browser has changed history, and native
      // confirms can be suppressed there. Restore the current route and ask
      // with an accessible in-app dialog before deciding whether to leave.
      event.stopImmediatePropagation();
      if (!pendingBackNavigationRef.current) {
        pendingBackNavigationRef.current = true;
        setLeaveConfirmationOpen(true);
      }
      window.history.pushState(
        guardedLocationRef.current.historyState,
        "",
        guardedLocationRef.current.href,
      );
    };

    const handleRecordingShortcut = (event: KeyboardEvent) => {
      if (!hasUnsentRecordingRef.current || event.key.toLowerCase() !== "n") return;

      const activeElement = document.activeElement;
      if (
        activeElement instanceof HTMLElement &&
        (["INPUT", "TEXTAREA", "SELECT"].includes(activeElement.tagName) ||
          activeElement.isContentEditable)
      ) {
        return;
      }

       if (window.confirm(leaveWarningRef.current)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    document.addEventListener("click", handleInternalLinkClick, true);
    activeGuestRecordingPopStateGuard = handleBackOrForward;
    window.addEventListener("keydown", handleRecordingShortcut, true);

    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      document.removeEventListener("click", handleInternalLinkClick, true);
      if (activeGuestRecordingPopStateGuard === handleBackOrForward) {
        activeGuestRecordingPopStateGuard = null;
      }
      window.removeEventListener("keydown", handleRecordingShortcut, true);
    };
  }, []);

  const confirmBackNavigation = () => {
    if (!pendingBackNavigationRef.current) return;
    pendingBackNavigationRef.current = false;
    allowNextPopStateRef.current = true;
    setLeaveConfirmationOpen(false);
    window.history.back();
  };

  const startRecording = async () => {
    try {
      submissionIdRef.current = null;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      chunksRef.current = [];
      mr.ondataavailable = e => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      mr.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        submissionIdRef.current = crypto.randomUUID();
        setAudioBlob(blob);
        setState("recorded");
        stream.getTracks().forEach(t => t.stop());
        if (timerRef.current) clearInterval(timerRef.current);
      };
      mr.start();
      mediaRecorderRef.current = mr;
      setState("recording");
      setDuration(0);
      timerRef.current = setInterval(() => setDuration(d => d + 1), 1000);
    } catch (err) {
      toast({ title: "Microphone access denied", description: "Please allow microphone access to record.", variant: "destructive" });
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current?.state === "recording") {
      mediaRecorderRef.current.stop();
    }
  };

  const handleDiscard = async () => {
    if (draftStorageState === "deleting" || state === "submitting") return;
    ++draftWriteVersionRef.current;
    setDraftStorageState("deleting");
    setDraftStorageMessage("Removing the saved recording from this device…");

    try {
      await draftWriteQueueRef.current.catch(() => undefined);
      if (draftIdentity) {
        await deleteGuestRecordingDraft(draftIdentity);
      }
    } catch {
      setDraftStorageState("cleanup-failed");
      setDraftStorageMessage(
        "Could not remove the saved recording from this device. It is still here; try discarding it again.",
      );
      return;
    }

    submissionIdRef.current = null;
    setAudioBlob(null);
    setTitle("");
    setDuration(0);
    setSubmitError(null);
    setDraftStorageState(draftIdentity ? "ready" : "unavailable");
    setDraftStorageMessage(
      draftIdentity
        ? null
        : "This recording was discarded from this page, but this device could not save or check local drafts.",
    );
    setState("idle");
  };

  const handleSubmit = async () => {
    if (!audioBlob) return;
    if (!draftIdentity) {
      setSubmitError("Could not verify this guest invite. Reopen the invite link before submitting.");
      return;
    }
    submissionIdRef.current ??= crypto.randomUUID();
    setSubmitError(null);
    setState("submitting");
    try {
      if (draftIdentity && submissionIdRef.current) {
        await persistDraft(
          draftIdentity,
          audioBlob,
          title,
          duration,
          submissionIdRef.current,
        );
      }

      const sessionResponse = await fetch(`/api/spaces/${spaceId}/guest-session`, {
        credentials: "include",
        cache: "no-store",
      });
      if (!sessionResponse.ok) {
        throw new Error("Could not verify this guest invite. Your recording is still saved on this device.");
      }
      const activeSession = await sessionResponse.json() as { inviteId?: unknown };
      if (activeSession.inviteId !== draftIdentity.inviteId) {
        throw new Error(
          "This browser is using a different guest invite. Reopen the original invite to submit this saved recording.",
        );
      }

      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result !== "string") {
            reject(new Error("Could not read the recording."));
            return;
          }
          resolve(reader.result.split(",")[1]);
        };
        reader.onerror = () => reject(reader.error || new Error("Could not read the recording."));
        reader.onabort = () => reject(new Error("Reading the recording was interrupted."));
        reader.readAsDataURL(audioBlob);
      });
      const res = await fetch(`/api/spaces/${spaceId}/guest-recording`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          audioData: base64,
          title: title.trim() || undefined,
          submissionId: submissionIdRef.current,
          expectedInviteId: draftIdentity?.inviteId,
        }),
      });
      if (!res.ok) {
        let message = "Failed to submit recording.";
        try {
          const error = await res.json();
          if (typeof error.message === "string") message = error.message;
        } catch {
          // Keep a useful retry message even when the server returns a non-JSON error.
        }
        throw new Error(message);
      }

      const acceptedSubmissionId = submissionIdRef.current;
      ++draftWriteVersionRef.current;
      if (draftIdentity) {
        try {
          await draftWriteQueueRef.current.catch(() => undefined);
          await deleteGuestRecordingDraft(draftIdentity);
          setDraftStorageState("ready");
          setDraftStorageMessage(null);
        } catch {
          setDraftStorageState("cleanup-failed");
          setDraftStorageMessage(
            "Your recording was submitted, but its saved copy could not be removed from this device.",
          );
        }
      } else {
        setDraftStorageState("ready");
        setDraftStorageMessage(null);
      }
      setSubmittedSubmissionId(acceptedSubmissionId);
      setGuestProcessingStatus("checking");
      setState("done");
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "An unexpected error occurred.";
      const retryMessage = `${message} Your recording is still here. Please try again.`;
      setSubmitError(retryMessage);
      toast({
        title: "Recording not submitted",
        description: retryMessage,
        variant: "destructive",
      });
      setState("recorded");
    }
  };

  const formatDuration = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${m}:${sec.toString().padStart(2, "0")}`;
  };

  if (state === "done") {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        <div className="w-16 h-16 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center mb-4">
          <CheckCircle className="w-8 h-8 text-green-600 dark:text-green-400" />
        </div>
        <h2 className="text-xl font-bold mb-2">Recording submitted!</h2>
        <div
          role={guestProcessingStatus === "failed" || guestProcessingStatus === "unavailable" ? "alert" : "status"}
          aria-live="polite"
          className={`text-sm mb-6 flex items-center justify-center gap-2 ${
            guestProcessingStatus === "ready"
              ? "text-green-700 dark:text-green-400"
              : guestProcessingStatus === "failed" || guestProcessingStatus === "unavailable"
                ? "text-destructive"
                : "text-muted-foreground"
          }`}
          data-testid="text-guest-processing-status"
        >
          {guestProcessingStatus === "ready" ? (
            <>
              <CheckCircle className="w-4 h-4 shrink-0" />
              <span>Your contribution is ready in the shared Space.</span>
            </>
          ) : guestProcessingStatus === "failed" ? (
            <>
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>Your recording was saved, but processing could not finish. You can still return to the shared Space.</span>
            </>
          ) : guestProcessingStatus === "unavailable" ? (
            <>
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>We could not verify the processing status. You can still return to the shared Space.</span>
            </>
          ) : guestProcessingStatus === "retrying" ? (
            <>
              <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
              <span>We could not check the status just now. We will try again.</span>
            </>
          ) : guestProcessingStatus === "processing" ? (
            <>
              <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
              <span>Your recording is still processing. This page will update when it is ready.</span>
            </>
          ) : (
            <>
              <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
              <span>Checking whether your recording is ready…</span>
            </>
          )}
        </div>
        {draftStorageState === "cleanup-failed" && draftStorageMessage && (
          <p role="alert" className="text-sm text-destructive mb-6" data-testid="text-guest-draft-status">
            {draftStorageMessage}
          </p>
        )}
        <div className="flex gap-3">
          <Button variant="outline" onClick={() => { submissionIdRef.current = null; setSubmittedSubmissionId(null); setGuestProcessingStatus("checking"); setAudioBlob(null); setTitle(""); setDuration(0); setSubmitError(null); setDraftStorageState("ready"); setDraftStorageMessage(null); setState("idle"); }} data-testid="button-record-again">
            <Mic className="w-4 h-4 mr-2" />
            Record another
          </Button>
          <Link href={`/spaces/${spaceId}`}>
            <Button data-testid="button-view-space">
              <Users className="w-4 h-4 mr-2" />
              View space
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <>
      <AlertDialog
        open={leaveConfirmationOpen}
        onOpenChange={open => {
          setLeaveConfirmationOpen(open);
          if (!open) pendingBackNavigationRef.current = false;
        }}
      >
        <AlertDialogContent data-testid="alert-guest-recording-leave">
          <AlertDialogHeader>
            <AlertDialogTitle>Leave this recording?</AlertDialogTitle>
            <AlertDialogDescription>
              {getLeaveWarning(draftStorageState)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-stay-on-guest-recording">
              Stay here
            </AlertDialogCancel>
            <AlertDialogAction
              data-testid="button-leave-guest-recording"
              onClick={event => {
                event.preventDefault();
                confirmBackNavigation();
              }}
            >
              Leave page
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <div className="max-w-sm mx-auto px-4 py-10">
        <div className="text-center mb-8">
          <div className="w-14 h-14 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-3">
            <Mic className="w-7 h-7 text-primary" />
          </div>
          <h1 className="text-xl font-bold">Record a memory</h1>
          <p className="text-sm text-muted-foreground mt-1">Your recording will be added to the shared space.</p>
        </div>

        <Card>
          <CardContent className="p-6 space-y-5">
          {/* Big record button */}
          <div className="flex flex-col items-center gap-3">
            {state === "idle" && (
              <Button
                size="lg"
                className="w-24 h-24 rounded-full text-base"
                onClick={startRecording}
                disabled={!draftLoaded || !draftIdentity}
                data-testid="button-start-guest-recording"
              >
                {draftLoaded ? <Mic className="w-8 h-8" /> : <Loader2 className="w-8 h-8 animate-spin" />}
              </Button>
            )}
            {state === "recording" && (
              <>
                <Button
                  size="lg"
                  variant="destructive"
                  className="w-24 h-24 rounded-full animate-pulse"
                  onClick={stopRecording}
                  data-testid="button-stop-guest-recording"
                >
                  <MicOff className="w-8 h-8" />
                </Button>
                <p className="text-2xl font-mono font-bold text-destructive" data-testid="text-recording-timer">
                  {formatDuration(duration)}
                </p>
              </>
            )}
            {(state === "recorded" || state === "submitting") && (
              <>
                <div className="w-24 h-24 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center">
                  <CheckCircle className="w-10 h-10 text-green-600 dark:text-green-400" />
                </div>
                <p className="text-sm text-muted-foreground">
                  Recorded {formatDuration(duration)}
                </p>
              </>
            )}
          </div>

          {(state === "recorded" || state === "submitting") && (
            <div>
              <label className="text-sm font-medium mb-1 block">Title (optional)</label>
              <Input
                value={title}
                onChange={e => {
                  const nextTitle = e.target.value;
                  setTitle(nextTitle);
                  if (draftIdentity && audioBlob && submissionIdRef.current) {
                    void persistDraft(
                      draftIdentity,
                      audioBlob,
                      nextTitle,
                      duration,
                      submissionIdRef.current,
                    );
                  }
                }}
                placeholder="Give your recording a title…"
                data-testid="input-guest-recording-title"
                disabled={state === "submitting"}
              />
            </div>
          )}

          {draftStorageMessage && (
            <p
              role={draftStorageState === "unavailable" || draftStorageState === "cleanup-failed" ? "alert" : "status"}
              aria-live={draftStorageState === "unavailable" || draftStorageState === "cleanup-failed" ? "assertive" : "polite"}
              className={`text-sm ${draftStorageState === "unavailable" || draftStorageState === "cleanup-failed" ? "text-destructive" : "text-muted-foreground"}`}
              data-testid="text-guest-draft-status"
            >
              {draftStorageMessage}
            </p>
          )}

          {state === "recorded" && (
            <div className="flex gap-2">
              <Button
                variant="outline"
                className="flex-1"
                onClick={() => void handleDiscard()}
                disabled={draftStorageState === "deleting"}
                data-testid="button-discard-guest-recording"
              >
                Discard
              </Button>
              <Button
                className="flex-1"
                onClick={handleSubmit}
                disabled={draftStorageState === "deleting"}
                data-testid="button-submit-guest-recording"
              >
                <Send className="w-4 h-4 mr-2" />
                Submit
              </Button>
            </div>
          )}

          {submitError && (
            <p role="alert" className="text-sm text-destructive" data-testid="text-guest-recording-submit-error">
              {submitError}
            </p>
          )}

          {state === "submitting" && (
            <Button disabled className="w-full" data-testid="button-submitting-guest-recording">
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              Submitting…
            </Button>
          )}

          {state === "idle" && (
            <p className="text-xs text-center text-muted-foreground">
              {!draftLoaded
                ? "Checking for a saved recording…"
                : draftIdentity
                  ? "Tap the button above to start recording"
                  : "Reopen the invite link to verify your guest session before recording"}
            </p>
          )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
