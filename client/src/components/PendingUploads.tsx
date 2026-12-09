import { useEffect, useRef, useState } from "react";
import { fetchUser, useAuth } from "@/hooks/use-auth";
import { useCreateRecording, useCreateVideoRecording } from "@/hooks/use-recordings";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { ToastAction } from "@/components/ui/toast";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Download, Loader2, RefreshCw, Trash2, UploadCloud } from "lucide-react";
import { format } from "date-fns";
import {
  discardLocalBackup,
  downloadDamagedBackupMedia,
  downloadLocalBackup,
  getDamagedBackupDownload,
  getLocalBackupInventory,
  LOCAL_BACKUP_READ_ONLY_MESSAGE,
  LocalBackupCompatibilityError,
  LOCAL_BACKUP_UNDO_WINDOW_MS,
  restoreDiscardedLocalBackup,
  subscribeToLocalBackupChanges,
  updateLocalBackupServerId,
  type LocalRecording as LocalBackup,
  type DamagedLocalBackup,
} from "@/lib/localBackup";
function usePendingBackups(ownerId: string | undefined, isAuthLoading: boolean) {
  const [pendingBackups, setPendingBackups] = useState<LocalBackup[]>([]);
  const [damagedBackups, setDamagedBackups] = useState<DamagedLocalBackup[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  const [compatibilityError, setCompatibilityError] = useState<string | null>(null);
  const [isReloading, setIsReloading] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    let refreshVersion = 0;
    setPendingBackups([]);
    setDamagedBackups([]);
    setLoadError(false);
    setReadOnly(false);
    setCompatibilityError(null);
    setLoaded(false);
    setIsReloading(false);

    if (isAuthLoading || !ownerId) {
      setLoaded(!isAuthLoading);
      return () => {
        active = false;
      };
    }

    const refreshPendingBackups = () => {
      const currentVersion = ++refreshVersion;
      getLocalBackupInventory(ownerId).then(({ backups, damagedBackups, readOnly }) => {
        if (!active || currentVersion !== refreshVersion) return;
        setPendingBackups(backups.filter(backup => !backup.synced));
        setDamagedBackups(damagedBackups);
        setReadOnly(readOnly);
        setCompatibilityError(null);
        setLoadError(false);
        setLoaded(true);
        setIsReloading(false);
      }).catch((error) => {
        if (!active || currentVersion !== refreshVersion) return;
        console.error("Failed to load local recording backups:", error);
        setLoadError(true);
        setCompatibilityError(error instanceof LocalBackupCompatibilityError ? error.message : null);
        setReadOnly(true);
        setLoaded(true);
        setIsReloading(false);
      });
    };

    refreshPendingBackups();
    const unsubscribe = subscribeToLocalBackupChanges(refreshPendingBackups);

    return () => {
      active = false;
      unsubscribe();
    };
  }, [isAuthLoading, ownerId, reloadKey]);

  const retryLoad = () => {
    setIsReloading(true);
    setReloadKey(key => key + 1);
  };

  return {
    pendingBackups,
    damagedBackups,
    setPendingBackups,
    loaded,
    loadError,
    readOnly,
    compatibilityError,
    isReloading,
    retryLoad,
  };
}

function DamagedBackupWarnings({
  backups,
  onDownload,
  downloading,
}: {
  backups: DamagedLocalBackup[];
  onDownload: (backup: DamagedLocalBackup) => void;
  downloading: Set<string>;
}) {
  return (
    <>
      {backups.map(backup => (
        <div
          key={backup.id}
          role="alert"
          data-testid={`damaged-backup-${backup.id}`}
          className="flex items-start gap-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/20 dark:text-amber-100"
        >
          <div className="min-w-0 flex-1">
            <p className="font-medium">{backup.title}: saved recording needs attention.</p>
            <p className="mt-1 text-xs">{backup.issues.join(" ")}</p>
            {backup.downloadKey !== undefined ? (
              <p className="mt-1 text-xs">
                The saved media is intact and can be downloaded as a generic file. Upload retry is unavailable until its details are valid.
                Avoid clearing browser data until you have saved a copy.
              </p>
            ) : (
              <p className="mt-1 text-xs">
                This backup has not been deleted. Avoid clearing browser data, which could remove the remaining copy.
              </p>
            )}
          </div>
          {backup.downloadKey !== undefined && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 shrink-0 px-2 text-xs"
              onClick={() => onDownload(backup)}
              disabled={downloading.has(backup.id)}
              aria-label="Download saved media"
              data-testid={`button-rescue-damaged-${backup.id}`}
            >
              {downloading.has(backup.id) ? (
                <Loader2 className="mr-1 h-3 w-3 animate-spin" />
              ) : (
                <Download className="mr-1 h-3 w-3" />
              )}
              Download saved media
            </Button>
          )}
        </div>
      ))}
    </>
  );
}

function BackupCompatibilityWarning() {
  return (
    <div
      role="alert"
      data-testid="backup-database-read-only"
      className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/20 dark:text-amber-100"
    >
      <p className="font-medium">Saved recordings are in read-only recovery mode.</p>
      <p className="text-xs">{LOCAL_BACKUP_READ_ONLY_MESSAGE} Do not clear browser data.</p>
      <Button size="sm" variant="outline" onClick={() => window.location.reload()}>Reload app</Button>
    </div>
  );
}

function PendingBackupLoadWarning({
  onRetry,
  isReloading,
  compatibilityMessage,
}: {
  onRetry: () => void;
  isReloading: boolean;
  compatibilityMessage?: string | null;
}) {
  return (
    <div
      className="flex flex-col gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:border-amber-800 dark:bg-amber-950/20 dark:text-amber-100 sm:flex-row sm:items-center"
      role="alert"
      data-testid="pending-backups-load-error"
    >
      <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="flex-1 text-sm">
        <p className="font-medium">{compatibilityMessage ? "Saved recordings need an updated app." : "Saved recordings could not be loaded."}</p>
        <p className="text-xs">{compatibilityMessage ?? "They may still be stored in this browser. Try again before clearing browser data."}</p>
      </div>
      {compatibilityMessage && <Button size="sm" variant="outline" onClick={() => window.location.reload()}>Reload app</Button>}
      <Button
        size="sm"
        variant="outline"
        onClick={onRetry}
        disabled={isReloading}
        data-testid="button-retry-pending-backups"
      >
        {isReloading ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
        {isReloading ? "Retrying..." : "Try again"}
      </Button>
    </div>
  );
}

export function PendingUploadsSection() {
  const { user, isLoading: isAuthLoading } = useAuth();
  const ownerId = user?.id;
  const ownerIdRef = useRef(ownerId);
  ownerIdRef.current = isAuthLoading ? undefined : ownerId;
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const createRecording = useCreateRecording();
  const createVideoRecording = useCreateVideoRecording();
  const {
    pendingBackups,
    damagedBackups,
    setPendingBackups,
    loaded,
    loadError,
    readOnly,
    compatibilityError,
    isReloading,
    retryLoad,
  } = usePendingBackups(ownerId, isAuthLoading);
  const [retrying, setRetrying] = useState<Set<string>>(new Set());
  const [downloading, setDownloading] = useState<Set<string>>(new Set());
  const [discardDialogId, setDiscardDialogId] = useState<string | null>(null);

  if (!loaded || (pendingBackups.length === 0 && damagedBackups.length === 0 && !loadError && !readOnly)) return null;

  async function handleRetry(backup: LocalBackup) {
    if (readOnly || !ownerId || ownerIdRef.current !== ownerId) return;
    setRetrying(prev => new Set(prev).add(backup.id));
    const isRetryOwnerActive = async () => {
      if (ownerIdRef.current !== ownerId) return false;
      try {
        const activeUser = await fetchUser();
        return activeUser?.id === ownerId && ownerIdRef.current === ownerId;
      } catch (error) {
        console.warn("Could not verify the active account after a pending recording upload:", error);
        return false;
      }
    };
    try {
      const reader = new FileReader();
      const base64 = await new Promise<string>((resolve, reject) => {
        reader.onloadend = () => resolve((reader.result as string).split(",")[1]);
        reader.onerror = reject;
        reader.readAsDataURL(backup.blob);
      });

      if (ownerIdRef.current !== ownerId) return;

      let result: { id?: number };
      if (backup.type === "video") {
        result = await createVideoRecording.mutateAsync({
          videoData: base64,
          videoContentType: backup.blob.type || undefined,
          title: backup.title || "Recovered Video",
          clientUploadKey: backup.id,
        });
      } else {
        result = await createRecording.mutateAsync({
          audioData: base64,
          title: backup.title || "Recovered Recording",
          clientUploadKey: backup.id,
        });
      }

      if (!(await isRetryOwnerActive())) return;

      if (result.id) {
        await updateLocalBackupServerId(backup.id, ownerId, result.id);
      }

      if (!(await isRetryOwnerActive())) return;

      setPendingBackups(prev => prev.filter(item => item.id !== backup.id));
      queryClient.invalidateQueries({ queryKey: ["/api/recordings"] });
      toast({ title: "Recording uploaded successfully!" });
    } catch {
      toast({
        title: "Retry failed",
        description: "Could not upload the recording. Please try again.",
        variant: "destructive",
      });
    } finally {
      setRetrying(prev => {
        const next = new Set(prev);
        next.delete(backup.id);
        return next;
      });
    }
  }

  async function handleDiscard(backup: LocalBackup) {
    if (readOnly || !ownerId || ownerIdRef.current !== ownerId) return false;
    try {
      const discardedAt = await discardLocalBackup(backup.id, ownerId);
      setPendingBackups(prev => prev.filter(item => item.id !== backup.id));
      if (discardedAt === null) {
        toast({
          title: "Recording is no longer pending",
          description: "The saved recording list has been updated.",
        });
        return true;
      }
      const undoTimeRemaining = Math.max(0, discardedAt + LOCAL_BACKUP_UNDO_WINDOW_MS - Date.now());
      toast({
        title: "Recording discarded",
        description: "You can restore it for 10 seconds.",
        duration: undoTimeRemaining,
        action: (
          <ToastAction
            altText="Undo discard"
            onClick={() => void handleRestore(backup, discardedAt)}
            data-testid={`button-undo-discard-${backup.id}`}
          >
            Undo
          </ToastAction>
        ),
      });
      return true;
    } catch (error) {
      console.error("Failed to discard local recording backup:", error);
      toast({
        title: "Could not discard recording",
        description: "The local backup is still available. Please try again.",
        variant: "destructive",
      });
      return false;
    }
  }

  async function handleRestore(backup: LocalBackup, discardedAt: number) {
    if (readOnly || !ownerId || ownerIdRef.current !== ownerId) return;
    const undoExpiresAt = discardedAt + LOCAL_BACKUP_UNDO_WINDOW_MS;
    try {
      const restored = await restoreDiscardedLocalBackup(backup.id, ownerId);
      if (restored) {
        toast({ title: "Recording restored" });
        return;
      }
      toast({
        title: "Undo period ended",
        description: "This recording can no longer be restored.",
        variant: "destructive",
      });
    } catch (error) {
      console.error("Failed to restore discarded local recording backup:", error);
      toast({
        title: "Could not restore recording",
        description: Date.now() < undoExpiresAt
          ? "The saved media is still available. Retry Undo before the 10-second window ends."
          : "The saved media is still available, but the Undo window has ended.",
        variant: "destructive",
        duration: Math.max(0, undoExpiresAt - Date.now()),
        action: Date.now() < undoExpiresAt ? (
          <ToastAction
            altText="Retry Undo"
            onClick={() => void handleRestore(backup, discardedAt)}
            data-testid={`button-retry-undo-discard-${backup.id}`}
          >
            Retry Undo
          </ToastAction>
        ) : undefined,
      });
    }
  }

  async function confirmDiscard(backup: LocalBackup) {
    if (await handleDiscard(backup)) {
      setDiscardDialogId(null);
    }
  }

  async function handleDownload(backup: LocalBackup) {
    if (!ownerId || ownerIdRef.current !== ownerId) return;
    setDownloading(prev => new Set(prev).add(backup.id));
    try {
      await downloadLocalBackup(backup.id, ownerId);
    } catch (error) {
      console.error("Failed to download local recording backup:", error);
      toast({
        title: "Download failed",
        description: "Could not download this saved recording. Try again before clearing browser data.",
        variant: "destructive",
      });
    } finally {
      setDownloading(prev => {
        const next = new Set(prev);
        next.delete(backup.id);
        return next;
      });
    }
  }

  async function handleDownloadDamaged(backup: DamagedLocalBackup) {
    if (!ownerId || ownerIdRef.current !== ownerId || backup.downloadKey === undefined) return;
    setDownloading(prev => new Set(prev).add(backup.id));
    try {
      const damagedBackupDownload = await getDamagedBackupDownload(backup.downloadKey, ownerId);
      if (ownerIdRef.current !== ownerId) return;
      const activeUser = await fetchUser();
      if (activeUser?.id !== ownerId || ownerIdRef.current !== ownerId) return;
      downloadDamagedBackupMedia(damagedBackupDownload.blob);
    } catch (error) {
      console.error("Failed to download damaged local recording backup:", error);
      toast({
        title: "Download failed",
        description: "Could not download this saved recording. Try again before clearing browser data.",
        variant: "destructive",
      });
    } finally {
      setDownloading(prev => {
        const next = new Set(prev);
        next.delete(backup.id);
        return next;
      });
    }
  }

  return (
    <div className="w-full max-w-sm space-y-3">
      {loadError && <PendingBackupLoadWarning onRetry={retryLoad} isReloading={isReloading} compatibilityMessage={compatibilityError} />}
      {readOnly && !loadError && <BackupCompatibilityWarning />}
      <DamagedBackupWarnings
        backups={damagedBackups}
        onDownload={backup => void handleDownloadDamaged(backup)}
        downloading={downloading}
      />
      {pendingBackups.length > 0 && (
        <Card className="border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/20">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2 text-amber-700 dark:text-amber-400">
              <AlertCircle className="w-4 h-4" />
              Pending Uploads ({pendingBackups.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 pt-0">
            <p className="text-xs text-muted-foreground">
              These recordings are saved in this browser but not yet uploaded. Retry here and keep browser data until the upload succeeds.
            </p>
            {pendingBackups.map(backup => (
              <div
                key={backup.id}
                className="flex items-center gap-2 p-2 bg-background rounded-md border"
                data-testid={`pending-backup-${backup.id}`}
              >
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-medium truncate">{backup.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {format(new Date(backup.createdAt), "MMM d, HH:mm")} · {backup.type}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs shrink-0"
                  onClick={() => handleDownload(backup)}
                  disabled={downloading.has(backup.id)}
                  aria-label={`Download ${backup.title}`}
                  data-testid={`button-download-${backup.id}`}
                >
                  {downloading.has(backup.id) ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Download className="w-3 h-3 mr-1" />
                  )}
                  Download
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs shrink-0"
                  onClick={() => handleRetry(backup)}
                  disabled={readOnly || retrying.has(backup.id)}
                  data-testid={`button-retry-${backup.id}`}
                >
                  {retrying.has(backup.id) ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3 h-3 mr-1" />
                  )}
                  Retry
                </Button>
                <AlertDialog
                  open={discardDialogId === backup.id}
                  onOpenChange={(open) => setDiscardDialogId(open ? backup.id : null)}
                >
                  <AlertDialogTrigger asChild>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-destructive hover:text-destructive shrink-0"
                      disabled={readOnly || retrying.has(backup.id)}
                      data-testid={`button-discard-${backup.id}`}
                    >
                      <Trash2 className="w-3 h-3" />
                      <span className="sr-only">Discard {backup.title}</span>
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent data-testid={`dialog-discard-${backup.id}`}>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Discard “{backup.title}”?</AlertDialogTitle>
                      <AlertDialogDescription>
                        This removes the recording from pending uploads. You can undo this for 10 seconds, after which the local copy is permanently deleted.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel data-testid={`button-cancel-discard-${backup.id}`}>
                        Keep recording
                      </AlertDialogCancel>
                      <AlertDialogAction
                        disabled={readOnly}
                        className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                        data-testid={`button-confirm-discard-${backup.id}`}
                        onClick={(event) => {
                          event.preventDefault();
                          void confirmDiscard(backup);
                        }}
                      >
                        Discard permanently
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export function PendingUploadsEntryPoint() {
  const { user, isLoading: isAuthLoading } = useAuth();
  const ownerId = user?.id;
  const {
    pendingBackups,
    damagedBackups,
    loaded,
    loadError,
    readOnly,
    compatibilityError,
    isReloading,
    retryLoad,
  } = usePendingBackups(ownerId, isAuthLoading);
  const pendingCount = pendingBackups.length;
  const [open, setOpen] = useState(false);

  if (!loaded || (pendingCount === 0 && damagedBackups.length === 0 && !loadError && !readOnly)) return null;

  return (
    <>
      {loadError && <PendingBackupLoadWarning onRetry={retryLoad} isReloading={isReloading} compatibilityMessage={compatibilityError} />}
      {readOnly && !loadError && pendingCount === 0 && damagedBackups.length === 0 && <BackupCompatibilityWarning />}
      {(pendingCount > 0 || damagedBackups.length > 0) && (
        <>
          <Button
            variant="outline"
            className="gap-2 border-amber-300 text-amber-800 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-950/30"
            onClick={() => setOpen(true)}
            data-testid="button-pending-uploads"
          >
            <UploadCloud className="w-4 h-4" />
            {pendingCount > 0 ? `Pending uploads (${pendingCount})` : "Saved recordings need attention"}
          </Button>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent className="max-w-md max-h-[90vh] overflow-auto">
              <DialogHeader>
                <DialogTitle>{pendingCount > 0 ? "Pending uploads" : "Saved recordings need attention"}</DialogTitle>
              </DialogHeader>
              <PendingUploadsSection />
            </DialogContent>
          </Dialog>
        </>
      )}
    </>
  );
}
