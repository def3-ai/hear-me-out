import { useState, useRef, useEffect } from "react";
import { useAuth } from "@/hooks/use-auth";
import {
  useCreateRecording,
  useCreateVideoRecording,
  useRecordingUsage,
  useUpdateWaveform,
  type RecordingCreationError,
} from "@/hooks/use-recordings";
import { generateWaveformData } from "@/pages/timeline";
import { PendingUploadsSection } from "@/components/PendingUploads";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { AlertCircle, Mic, Square, Loader2, Check, Calendar, Crown, Upload, Video, HardDrive, Lightbulb, Download } from "lucide-react";
import {
  EmptyAudioRecordingError,
  getMicrophoneStartErrorMessage,
  useVoiceRecorder,
} from "../../replit_integrations/audio/useVoiceRecorder";
import { Link, useLocation, useSearch } from "wouter";
import { downloadBlob, getLocalBackupStorageStatus, saveLocalBackup, updateLocalBackupServerId, LocalBackupCompatibilityError } from "@/lib/localBackup";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useSpaces } from "@/hooks/use-spaces";
import { Users } from "lucide-react";
import { VIDEO_UPGRADE_PRICE } from "@shared/schema";

type UnsavedMedia = { blob: Blob; title: string; type: "audio" | "video" };

export default function Record() {
  const { user, isAuthenticated, login, isPremium, hasVideoAccess } = useAuth();
  const { state: recordingState, startRecording, stopRecording } = useVoiceRecorder();
  const createRecording = useCreateRecording();
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const search = useSearch();
  const queryClient = useQueryClient();

  const promptFromUrl = new URLSearchParams(search).get("prompt") || "";

  const [title, setTitle] = useState(promptFromUrl);
  const [storyDate, setStoryDate] = useState("");
  const [selectedSpaceId, setSelectedSpaceId] = useState<string>("personal");
  const { data: spaces } = useSpaces();
  const recordableSpaces = (spaces || []).filter((s) => s.role === "owner" || s.role === "contributor");
  const spaceIdForUpload = selectedSpaceId !== "personal" ? parseInt(selectedSpaceId) : undefined;
  const { data: recordingUsage } = useRecordingUsage(spaceIdForUpload);
  const [elapsedTime, setElapsedTime] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [saveComplete, setSaveComplete] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [recordingMode, setRecordingMode] = useState<"audio" | "video">("audio");
  const [isVideoRecording, setIsVideoRecording] = useState(false);
  const [videoBlob, setVideoBlob] = useState<Blob | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [unsavedMedia, setUnsavedMedia] = useState<UnsavedMedia[]>([]);
  const unsavedMediaRef = useRef<UnsavedMedia[]>([]);
  const [localStorageLow, setLocalStorageLow] = useState(false);
  const [limitAlert, setLimitAlert] = useState<{ message: string; upgradeUrl: string | null } | null>(null);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const updateUnsavedMedia = (update: (current: UnsavedMedia[]) => UnsavedMedia[]) => {
    const next = update(unsavedMediaRef.current);
    unsavedMediaRef.current = next;
    setUnsavedMedia(next);
  };

  const createVideoRecording = useCreateVideoRecording();

  const showRecordingLimitError = (error: unknown) => {
    const limitError = error as RecordingCreationError;
    if (limitError?.code !== "FREE_RECORDING_LIMIT_REACHED") return false;
    const message = limitError.message || "This account has reached its free recording limit for this month.";
    setLimitAlert({ message, upgradeUrl: limitError.upgradeUrl ?? null });
    queryClient.invalidateQueries({ queryKey: ["/api/recording-usage"] });
    queryClient.invalidateQueries({ queryKey: ["/api/auth/user"] });
    queryClient.invalidateQueries({ queryKey: ["/api/subscription"] });
    toast({ title: "Recording limit reached", description: message, variant: "destructive" });
    return true;
  };

  const recordingResetLabel = recordingUsage
    ? new Date(recordingUsage.resetAt).toLocaleDateString(undefined, {
      timeZone: recordingUsage.timeZone,
      dateStyle: "long",
    })
    : "";
  const locallyReachedLimit = !!recordingUsage && !recordingUsage.canRecord;
  const showQuotaUpgrade = recordingUsage?.canUpgrade && !recordingUsage.canRecord;

  useEffect(() => {
    if (recordingUsage?.canRecord) setLimitAlert(null);
  }, [recordingUsage?.canRecord, selectedSpaceId]);

  const refreshLocalStorageWarning = async (requiredBytes = 0) => {
    const status = await getLocalBackupStorageStatus(requiredBytes);
    setLocalStorageLow(status.known && status.isLow);
    return status;
  };

  const reportLocalBackupFailure = (error: unknown, blob: Blob, backupTitle: string, type: "audio" | "video") => {
    console.error("Failed to save local backup:", error);
    updateUnsavedMedia(current =>
      current.some(media => media.blob === blob)
        ? current
        : [...current, { blob, title: backupTitle, type }]
    );
    toast({
      title: "Local backup unavailable",
      description: `${error instanceof LocalBackupCompatibilityError ? `${error.message} ` : ""}The upload will still be attempted. If it fails, download the original from this page before leaving.`,
      variant: "destructive",
    });
  };

  const showUploadFailure = (title: string, localBackupId?: string) => {
    const hasLocalCopy = Boolean(localBackupId);
    toast({
      title,
      description: hasLocalCopy
        ? "The upload didn't complete, but your original is saved in this browser. Open Timeline, then choose Pending uploads to retry it. Keep browser data until it appears in your Timeline."
        : "The upload didn't complete and no browser copy was saved. Download the original from this page before leaving.",
      variant: "destructive",
      action: hasLocalCopy ? (
        <ToastAction altText="Open Timeline recovery" onClick={() => setLocation("/timeline")}>
          Open Timeline
        </ToastAction>
      ) : undefined,
    });
  };

  const markLocalBackupSynced = async (localBackupId: string | undefined, serverId: number | undefined) => {
    if (!localBackupId || !serverId || !user?.id) return;
    try {
      await updateLocalBackupServerId(localBackupId, user.id, serverId);
    } catch (error) {
      if (!(error instanceof LocalBackupCompatibilityError)) throw error;
      console.warn(
        "The server accepted the recording, but its local copy could not be marked as synced after a database upgrade:",
        error,
      );
    }
  };

  const handleDownloadUnsavedMedia = async (media: { blob: Blob; title: string; type: "audio" | "video" }) => {
    try {
      await downloadBlob(media.blob, media.title, media.type);
    } catch (error) {
      console.error("Failed to download the original recording:", error);
      toast({
        title: "Download failed",
        description: "The original is still available on this page. Please try again.",
        variant: "destructive",
      });
    }
  };

  useEffect(() => {
    let active = true;
    getLocalBackupStorageStatus().then(status => {
      if (active) setLocalStorageLow(status.known && status.isLow);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (recordingState === "recording" || isVideoRecording) {
      timerRef.current = setInterval(() => {
        setElapsedTime((prev) => prev + 1);
      }, 1000);
    } else {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [recordingState, isVideoRecording]);

  useEffect(() => {
    return () => {
      if (videoPreviewUrl) {
        URL.revokeObjectURL(videoPreviewUrl);
      }
    };
  }, [videoPreviewUrl]);

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  };

  const handleStartRecording = async () => {
    if (!isAuthenticated) {
      login();
      return;
    }

    if (locallyReachedLimit) {
      setLimitAlert({
        message: `You've reached the free plan limit of 5 recordings this month. Your limit resets on ${recordingResetLabel}.`,
        upgradeUrl: recordingUsage?.canUpgrade ? "/pricing" : null,
      });
      return;
    }

    setElapsedTime(0);
    setSaveComplete(false);
    try {
      await startRecording();
    } catch (error) {
      setElapsedTime(0);
      setSaveComplete(false);
      toast({
        title: "Couldn't start recording",
        description: getMicrophoneStartErrorMessage(error),
        variant: "destructive",
      });
    }
  };

  const handleStopRecording = async () => {
    setIsSaving(true);
    try {
      const blob = await stopRecording();
      
      let localBackupId: string | undefined;
      try {
        if (!user?.id) throw new Error("Cannot save a recording backup without an account owner");
        await refreshLocalStorageWarning(blob.size);
        localBackupId = await saveLocalBackup(blob, title || "Recording", "audio", user.id);
        toast({
          title: "Saved to device",
          description: "Recording backed up locally",
        });
      } catch (e) {
        reportLocalBackupFailure(e, blob, title || `Recording ${new Date().toLocaleDateString()}`, "audio");
      }

      const reader = new FileReader();
      reader.onloadend = async () => {
        const base64 = (reader.result as string).split(",")[1];
        
        try {
          const result = await createRecording.mutateAsync({
            audioData: base64,
            title: title || `Recording ${new Date().toLocaleDateString()}`,
            storyDate: storyDate || undefined,
            spaceId: spaceIdForUpload,
            clientUploadKey: localBackupId,
          });
          
          await markLocalBackupSynced(localBackupId, result.id);

          // Generate and cache waveform data at upload time (fire-and-forget)
          if (result.id) {
            generateWaveformData(base64).then(waveformData => {
              if (waveformData.length > 0) {
                apiRequest("PATCH", `/api/recordings/${result.id}/waveform`, { waveformData }).catch(() => {});
              }
            }).catch(() => {});
          }

          if (result.storageWarning) {
            toast({
              title: "Storage nearly full",
              description: "You've used over 80% of your storage quota. Consider upgrading to premium.",
              variant: "destructive",
            });
          }
          
          setSaveComplete(true);
          updateUnsavedMedia(current => current.filter(media => media.blob !== blob));
          toast({
            title: "Recording saved!",
            description: "Your memory is being transcribed...",
          });
          
          setTimeout(() => {
            setTitle("");
            setStoryDate("");
            setElapsedTime(0);
            setSaveComplete(false);
            if (unsavedMediaRef.current.length === 0) setLocation("/timeline");
          }, 1500);
        } catch (error: any) {
          if (showRecordingLimitError(error)) {
            // The usage panel carries the reset date and upgrade action.
          } else if (error.upgradeRequired) {
            toast({
              title: "Upgrade required",
              description: "You've reached your free recording limit",
              variant: "destructive",
            });
          } else {
            showUploadFailure("Error saving recording", localBackupId);
          }
        }
      };
      reader.readAsDataURL(blob);
    } catch (error) {
      if (error instanceof EmptyAudioRecordingError) {
        setElapsedTime(0);
        setSaveComplete(false);
        toast({
          title: "No audio captured",
          description: "We didn't capture any audio. Check your microphone and try again.",
          variant: "destructive",
        });
      } else {
        toast({
          title: "Recording failed",
          description: "Please check microphone permissions",
          variant: "destructive",
        });
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleStartVideoRecording = async () => {
    if (!isAuthenticated) {
      login();
      return;
    }

    if (!hasVideoAccess) {
      toast({
        title: "Video upgrade required",
        description: `Unlock video access with a one-time payment of $${VIDEO_UPGRADE_PRICE}.`,
        variant: "destructive",
      });
      return;
    }

    if (locallyReachedLimit) {
      setLimitAlert({
        message: `You've reached the free plan limit of 5 recordings this month. Your limit resets on ${recordingResetLabel}.`,
        upgradeUrl: recordingUsage?.canUpgrade ? "/pricing" : null,
      });
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user" },
        audio: true
      });
      videoStreamRef.current = stream;

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play();
      }

      const mediaRecorder = new MediaRecorder(stream, {
        mimeType: MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
          ? "video/webm;codecs=vp9,opus"
          : "video/webm"
      });

      chunksRef.current = [];
      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };

      mediaRecorderRef.current = mediaRecorder;
      mediaRecorder.start(1000);
      setIsVideoRecording(true);
      setElapsedTime(0);
      setSaveComplete(false);
    } catch (error) {
      videoStreamRef.current?.getTracks().forEach(track => track.stop());
      videoStreamRef.current = null;
      if (videoRef.current) videoRef.current.srcObject = null;
      toast({
        title: "Camera access denied",
        description: "Please allow camera and microphone access",
        variant: "destructive",
      });
    }
  };

  const handleStopVideoRecording = async () => {
    if (!mediaRecorderRef.current) return;

    setIsSaving(true);
    
    return new Promise<void>((resolve) => {
      mediaRecorderRef.current!.onstop = async () => {
        const blob = new Blob(chunksRef.current, { type: "video/webm" });
        const stream = videoStreamRef.current;
        stream?.getTracks().forEach(track => track.stop());
        videoStreamRef.current = null;
        if (videoRef.current) {
          videoRef.current.srcObject = null;
        }

        if (blob.size === 0) {
          setVideoBlob(null);
          setVideoPreviewUrl(null);
          setElapsedTime(0);
          toast({
            title: "No video captured",
            description: "No video data was captured. Please try recording again.",
            variant: "destructive",
          });
          setIsSaving(false);
          resolve();
          return;
        }

        setVideoBlob(blob);
        setVideoPreviewUrl(URL.createObjectURL(blob));

        let localBackupId: string | undefined;
        try {
          if (!user?.id) throw new Error("Cannot save a recording backup without an account owner");
          await refreshLocalStorageWarning(blob.size);
          localBackupId = await saveLocalBackup(blob, title || "Video", "video", user.id);
          toast({
            title: "Saved to device",
            description: "Video backed up locally",
          });
        } catch (e) {
          reportLocalBackupFailure(e, blob, title || `Video ${new Date().toLocaleDateString()}`, "video");
        }

        const reader = new FileReader();
        reader.onloadend = async () => {
          const base64 = (reader.result as string).split(",")[1];
          
          try {
            const result = await createVideoRecording.mutateAsync({
              videoData: base64,
              videoContentType: blob.type || "video/webm",
              title: title || `Video ${new Date().toLocaleDateString()}`,
              storyDate: storyDate || undefined,
              spaceId: spaceIdForUpload,
              clientUploadKey: localBackupId,
            });
            
            await markLocalBackupSynced(localBackupId, result.id);

            if (result.storageWarning) {
              toast({
                title: "Storage nearly full",
                description: "You've used over 80% of your storage quota. Consider upgrading to premium.",
                variant: "destructive",
              });
            }
            
            setSaveComplete(true);
            updateUnsavedMedia(current => current.filter(media => media.blob !== blob));
            toast({
              title: "Video saved!",
              description: "Your memory is being transcribed...",
            });
            
            setTimeout(() => {
              setTitle("");
              setStoryDate("");
              setElapsedTime(0);
              setSaveComplete(false);
              setVideoBlob(null);
              setVideoPreviewUrl(null);
              if (unsavedMediaRef.current.length === 0) setLocation("/timeline");
            }, 1500);
          } catch (error: any) {
            if (showRecordingLimitError(error)) {
              // The usage panel carries the reset date and upgrade action.
            } else if (error.videoUpgradeRequired) {
              toast({
                title: "Video upgrade required",
                description: `Unlock video access with a one-time payment of $${VIDEO_UPGRADE_PRICE}.`,
                variant: "destructive",
              });
            } else if (error.upgradeRequired) {
              toast({
                title: "Upgrade required",
                description: "You've reached your free recording limit",
                variant: "destructive",
              });
            } else {
              showUploadFailure("Error saving video", localBackupId);
            }
          }
          setIsSaving(false);
          resolve();
        };
        reader.readAsDataURL(blob);
      };

      mediaRecorderRef.current!.stop();
      setIsVideoRecording(false);
    });
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!isAuthenticated) {
      login();
      return;
    }

    if (locallyReachedLimit) {
      setLimitAlert({
        message: `You've reached the free plan limit of 5 recordings this month. Your limit resets on ${recordingResetLabel}.`,
        upgradeUrl: recordingUsage?.canUpgrade ? "/pricing" : null,
      });
      return;
    }

    if (file.size === 0) {
      e.currentTarget.value = "";
      toast({
        title: "Empty audio file",
        description: "This file has no audio data. Choose another file and try again.",
        variant: "destructive",
      });
      return;
    }

    const validTypes = ["audio/mpeg", "audio/mp3", "audio/wav", "audio/webm", "audio/ogg", "audio/m4a", "audio/x-m4a", "audio/mp4"];
    if (!validTypes.some(t => file.type.includes(t.split("/")[1]))) {
      toast({
        title: "Invalid file type",
        description: "Please upload an audio file (MP3, WAV, M4A, WebM, or OGG)",
        variant: "destructive",
      });
      return;
    }

    if (file.size > 25 * 1024 * 1024) {
      toast({
        title: "File too large",
        description: "Maximum file size is 25MB",
        variant: "destructive",
      });
      return;
    }

    setIsUploading(true);
    try {
      let localBackupId: string | undefined;
      try {
        if (!user?.id) throw new Error("Cannot save a recording backup without an account owner");
        await refreshLocalStorageWarning(file.size);
        localBackupId = await saveLocalBackup(file, file.name, "audio", user.id);
        toast({
          title: "Saved to device",
          description: "File backed up locally",
        });
      } catch (err) {
        reportLocalBackupFailure(err, file, file.name, "audio");
      }

      const reader = new FileReader();
      reader.onloadend = async () => {
        const base64 = (reader.result as string).split(",")[1];
        
        try {
          const result = await createRecording.mutateAsync({
            audioData: base64,
            title: title || file.name.replace(/\.[^/.]+$/, "") || `Upload ${new Date().toLocaleDateString()}`,
            storyDate: storyDate || undefined,
            spaceId: spaceIdForUpload,
            clientUploadKey: localBackupId,
          });
          
          await markLocalBackupSynced(localBackupId, result.id);

          if (result.storageWarning) {
            toast({
              title: "Storage nearly full",
              description: "You've used over 80% of your storage quota. Consider upgrading to premium.",
              variant: "destructive",
            });
          }
          
          setSaveComplete(true);
          updateUnsavedMedia(current => current.filter(media => media.blob !== file));
          toast({
            title: "File uploaded!",
            description: "Your memory is being transcribed...",
          });
          
          setTimeout(() => {
            setTitle("");
            setStoryDate("");
            setSaveComplete(false);
            if (unsavedMediaRef.current.length === 0) setLocation("/timeline");
          }, 1500);
        } catch (error: any) {
          if (showRecordingLimitError(error)) {
            // The usage panel carries the reset date and upgrade action.
          } else if (error.upgradeRequired) {
            toast({
              title: "Upgrade required",
              description: "You've reached your free recording limit",
              variant: "destructive",
            });
          } else {
            showUploadFailure("Error uploading file", localBackupId);
          }
        }
      };
      reader.readAsDataURL(file);
    } catch (error) {
      toast({
        title: "Upload failed",
        description: "Please try again",
        variant: "destructive",
      });
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const handleVideoFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!isAuthenticated) {
      login();
      return;
    }

    if (!hasVideoAccess) {
      toast({
        title: "Video upgrade required",
        description: `Unlock video access with a one-time payment of $${VIDEO_UPGRADE_PRICE}.`,
        variant: "destructive",
      });
      return;
    }

    if (locallyReachedLimit) {
      setLimitAlert({
        message: `You've reached the free plan limit of 5 recordings this month. Your limit resets on ${recordingResetLabel}.`,
        upgradeUrl: recordingUsage?.canUpgrade ? "/pricing" : null,
      });
      return;
    }

    if (file.size === 0) {
      e.currentTarget.value = "";
      toast({
        title: "Empty video file",
        description: "This file has no video data. Choose another file and try again.",
        variant: "destructive",
      });
      return;
    }

    const validTypes = ["video/mp4", "video/webm", "video/quicktime", "video/x-m4v"];
    if (!validTypes.some(t => file.type.includes(t.split("/")[1]))) {
      toast({
        title: "Invalid file type",
        description: "Please upload a video file (MP4, WebM, MOV, or M4V)",
        variant: "destructive",
      });
      return;
    }

    if (file.size > 100 * 1024 * 1024) {
      toast({
        title: "File too large",
        description: "Maximum file size is 100MB",
        variant: "destructive",
      });
      return;
    }

    setIsUploading(true);
    try {
      let localBackupId: string | undefined;
      try {
        if (!user?.id) throw new Error("Cannot save a recording backup without an account owner");
        await refreshLocalStorageWarning(file.size);
        localBackupId = await saveLocalBackup(file, file.name, "video", user.id);
        toast({
          title: "Saved to device",
          description: "Video backed up locally",
        });
      } catch (err) {
        reportLocalBackupFailure(err, file, file.name, "video");
      }

      const reader = new FileReader();
      reader.onloadend = async () => {
        const base64 = (reader.result as string).split(",")[1];
        
        try {
          const result = await createVideoRecording.mutateAsync({
            videoData: base64,
            videoContentType: file.type || undefined,
            title: title || file.name.replace(/\.[^/.]+$/, "") || `Video ${new Date().toLocaleDateString()}`,
            storyDate: storyDate || undefined,
            spaceId: spaceIdForUpload,
            clientUploadKey: localBackupId,
          });
          
          await markLocalBackupSynced(localBackupId, result.id);

          if (result.storageWarning) {
            toast({
              title: "Storage nearly full",
              description: "You've used over 80% of your storage quota. Consider upgrading to premium.",
              variant: "destructive",
            });
          }
          
          setSaveComplete(true);
          updateUnsavedMedia(current => current.filter(media => media.blob !== file));
          toast({
            title: "Video uploaded!",
            description: "Your memory is being transcribed...",
          });
          
          setTimeout(() => {
            setTitle("");
            setStoryDate("");
            setSaveComplete(false);
            if (unsavedMediaRef.current.length === 0) setLocation("/timeline");
          }, 1500);
        } catch (error: any) {
            if (showRecordingLimitError(error)) {
              // The usage panel carries the reset date and upgrade action.
            } else if (error.videoUpgradeRequired) {
            toast({
              title: "Video upgrade required",
              description: `Unlock video access with a one-time payment of $${VIDEO_UPGRADE_PRICE}.`,
              variant: "destructive",
            });
          } else if (error.upgradeRequired) {
            toast({
              title: "Upgrade required",
              description: "You've reached your free recording limit",
              variant: "destructive",
            });
          } else {
            showUploadFailure("Error uploading video", localBackupId);
          }
        }
      };
      reader.readAsDataURL(file);
    } catch (error) {
      toast({
        title: "Upload failed",
        description: "Please try again",
        variant: "destructive",
      });
    } finally {
      setIsUploading(false);
      if (videoInputRef.current) {
        videoInputRef.current.value = "";
      }
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        <div className="w-20 h-20 rounded-full bg-muted flex items-center justify-center mb-6">
          <Mic className="w-10 h-10 text-muted-foreground" />
        </div>
        <h2 className="text-2xl font-bold mb-2">Sign in to Record</h2>
        <p className="text-muted-foreground mb-6 max-w-xs">
          Create an account to start recording your precious memories
        </p>
            <Button size="lg" onClick={() => login()} data-testid="button-login-record">
          Sign In
        </Button>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col overflow-auto">
      <div className="flex-1 flex flex-col items-center justify-start p-6 space-y-6">
        <div className="text-center space-y-2">
          <h1 className="text-2xl font-bold tracking-tight">Record a Memory</h1>
          <p className="text-muted-foreground">
            {recordingMode === "audio" ? (
              <>
                {recordingState === "idle" && "Tap the microphone to start"}
                {recordingState === "recording" && "Recording in progress..."}
                {recordingState === "stopped" && (saveComplete ? "Saved successfully!" : "Saving your memory...")}
              </>
            ) : (
              <>
                {!isVideoRecording && !videoBlob && "Tap the camera to start"}
                {isVideoRecording && "Recording video..."}
                {videoBlob && (saveComplete ? "Saved successfully!" : "Saving your video...")}
              </>
            )}
          </p>
        </div>

        {recordingUsage && (!recordingUsage.isPremium || limitAlert) && (
          <Card
            className={`w-full max-w-sm ${!recordingUsage.canRecord || limitAlert ? "border-amber-400 bg-amber-50/70 dark:bg-amber-950/20" : ""}`}
            role={!recordingUsage.canRecord || limitAlert ? "alert" : "status"}
            data-testid="recording-usage-panel"
          >
            <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-sm">
                <p className="font-semibold" data-testid="recording-usage-count">
                  {recordingUsage.isPremium
                    ? "Premium — unlimited recordings"
                    : `${recordingUsage.used} of ${recordingUsage.limit} recordings this month`}
                </p>
                <p className="mt-1 text-muted-foreground">
                  {limitAlert?.message || (!recordingUsage.canRecord
                    ? recordingUsage.quotaOwner === "space" && !recordingUsage.canUpgrade
                      ? `The Space owner's limit resets on ${recordingResetLabel}.`
                      : `Your limit resets on ${recordingResetLabel}.`
                    : recordingUsage.quotaOwner === "space"
                      ? "Space recordings count toward the Space owner's monthly limit."
                      : "Your free recording allowance resets each month.")}
                </p>
              </div>
              {((limitAlert?.upgradeUrl && limitAlert.upgradeUrl === "/pricing") || showQuotaUpgrade) && (
                <Link href="/pricing">
                  <Button size="sm" className="shrink-0" data-testid="button-recording-limit-upgrade">
                    Upgrade to Premium
                  </Button>
                </Link>
              )}
            </CardContent>
          </Card>
        )}

        {localStorageLow && (
          <div
            className="w-full max-w-sm flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:border-amber-800 dark:bg-amber-950/20 dark:text-amber-100"
            role="alert"
            data-testid="local-backup-storage-warning"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="text-sm">
              <p className="font-medium">Browser storage is running low.</p>
              <p className="text-xs">
                We will still attempt the backup and upload. If neither can save it, download the original from this page before leaving.
              </p>
            </div>
          </div>
        )}

        {unsavedMedia.map((media, index) => {
          const matchingMedia = unsavedMedia.filter(candidate => candidate.title === media.title);
          const copyNumber = unsavedMedia
            .slice(0, index + 1)
            .filter(candidate => candidate.title === media.title).length;
          const displayName = matchingMedia.length > 1
            ? `${media.title} (copy ${copyNumber})`
            : media.title;

          return (
            <div
              key={`${media.type}-${media.title}-${index}`}
              className="w-full max-w-sm rounded-md border border-destructive/30 bg-destructive/5 p-3"
              role="alert"
              data-testid={`memory-only-original-${index}`}
            >
              <p className="text-sm font-semibold break-all" data-testid="text-memory-only-original-name">
                {displayName}
              </p>
              <p className="text-sm font-medium">This original is only available on this page.</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Download it now to keep a copy before you leave.
              </p>
              <Button
                type="button"
                variant="outline"
                className="mt-3 w-full"
                onClick={() => handleDownloadUnsavedMedia(media)}
                aria-label={`Download ${displayName}`}
                data-testid="button-download-original"
              >
                <Download className="mr-2 h-4 w-4" />
                Download original
              </Button>
            </div>
          );
        })}

        {recordableSpaces.length > 0 && (
          <div className="w-full max-w-sm">
            <Label htmlFor="record-into-space" className="text-sm text-muted-foreground flex items-center gap-2">
              <Users className="w-4 h-4" />
              Record into…
            </Label>
            <Select value={selectedSpaceId} onValueChange={setSelectedSpaceId}>
              <SelectTrigger id="record-into-space" className="mt-1.5" data-testid="select-record-space">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="personal" data-testid="select-space-personal">My personal timeline</SelectItem>
                {recordableSpaces.map((s) => (
                  <SelectItem key={s.id} value={String(s.id)} data-testid={`select-space-${s.id}`}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground mt-1">
              {selectedSpaceId === "personal"
                ? "This recording will appear on your personal timeline."
                : "This recording will appear in the selected Space's timeline."}
            </p>
          </div>
        )}

        <Tabs value={recordingMode} onValueChange={(v) => setRecordingMode(v as "audio" | "video")} className="w-full max-w-sm">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="audio" className="flex items-center gap-2" data-testid="tab-audio">
              <Mic className="w-4 h-4" />
              Voice
            </TabsTrigger>
            <TabsTrigger value="video" className="flex items-center gap-2" data-testid="tab-video">
              <Video className="w-4 h-4" />
              Video
              {!hasVideoAccess && <Crown className="w-3 h-3 text-yellow-500" />}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="audio" className="mt-6 space-y-6">
            <div className={`text-5xl font-mono tabular-nums tracking-wider text-center ${
              recordingState === "recording" ? "text-destructive" : "text-muted-foreground"
            }`} data-testid="text-timer">
              {formatTime(elapsedTime)}
            </div>

            <div className="relative flex justify-center">
              {recordingState === "recording" && (
                <div className="absolute inset-0 rounded-full bg-destructive/20 animate-ping pointer-events-none" style={{ width: 128, height: 128, left: "50%", marginLeft: -64 }} />
              )}
              <button
                type="button"
                aria-label={
                  isSaving || createRecording.isPending
                    ? "Saving recording"
                    : saveComplete
                    ? "Recording saved"
                    : recordingState === "recording"
                    ? "Stop recording"
                    : "Start recording"
                }
                aria-pressed={recordingState === "recording"}
                className={`w-32 h-32 rounded-full flex items-center justify-center transition-colors text-primary-foreground select-none touch-manipulation ${
                  recordingState === "recording"
                    ? "bg-destructive hover:bg-destructive/90 active:bg-destructive/80"
                    : saveComplete
                    ? "bg-green-600 hover:bg-green-700 active:bg-green-800"
                    : "bg-primary hover:bg-primary/90 active:bg-primary/80"
                } ${(isSaving || createRecording.isPending) ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}
                onClick={recordingState === "recording" ? handleStopRecording : handleStartRecording}
                onTouchEnd={(e) => {
                  if (isSaving || createRecording.isPending || (locallyReachedLimit && recordingState !== "recording")) return;
                  e.preventDefault();
                  if (recordingState === "recording") {
                    handleStopRecording();
                  } else {
                    handleStartRecording();
                  }
                }}
                disabled={isSaving || createRecording.isPending || (locallyReachedLimit && recordingState !== "recording")}
                data-testid="button-record"
              >
                {isSaving || createRecording.isPending ? (
                  <Loader2 className="w-12 h-12 animate-spin" />
                ) : saveComplete ? (
                  <Check className="w-12 h-12" />
                ) : recordingState === "recording" ? (
                  <Square className="w-10 h-10" />
                ) : (
                  <Mic className="w-12 h-12" />
                )}
              </button>
            </div>

            <div className="w-full max-w-sm">
              <Label htmlFor="story-date-audio" className="text-sm text-muted-foreground flex items-center gap-2">
                <Calendar className="w-4 h-4" />
                When did this story happen?
              </Label>
              <Input
                id="story-date-audio"
                type="date"
                value={storyDate}
                onChange={(e) => setStoryDate(e.target.value)}
                placeholder="Approximate date"
                className="mt-1.5"
                data-testid="input-story-date-audio"
              />
              <p className="text-xs text-muted-foreground mt-1">
                Optional — helps organize your timeline
              </p>
            </div>

            <div className="flex items-center gap-3 text-muted-foreground">
              <div className="h-px flex-1 bg-border" />
              <span className="text-sm">or</span>
              <div className="h-px flex-1 bg-border" />
            </div>

            <div className="w-full">
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleFileUpload}
                accept="audio/*,.mp3,.wav,.m4a,.webm,.ogg"
                className="hidden"
                data-testid="input-file-upload"
              />
              <Button
                variant="outline"
                className="w-full"
                onClick={() => fileInputRef.current?.click()}
                disabled={isUploading || isSaving || recordingState === "recording" || locallyReachedLimit}
                data-testid="button-upload"
              >
                {isUploading ? (
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <Upload className="w-4 h-4 mr-2" />
                )}
                {isUploading ? "Uploading..." : "Upload Audio File"}
              </Button>
              <p className="text-xs text-muted-foreground text-center mt-2">
                MP3, WAV, M4A, WebM, or OGG (max 25MB)
              </p>
            </div>
          </TabsContent>

          <TabsContent value="video" className="mt-6 space-y-6">
            {!hasVideoAccess ? (
              <Card className="border-dashed">
                <CardContent className="p-6 text-center space-y-4">
                  <div className="w-16 h-16 rounded-full bg-muted mx-auto flex items-center justify-center">
                    <Video className="w-8 h-8 text-muted-foreground" />
                  </div>
                  <div>
                    <h3 className="font-semibold text-lg">Video Recording</h3>
                    <p className="text-muted-foreground text-sm mt-1">
                      Upgrade to record and upload video memories
                    </p>
                  </div>
                  <div className="flex items-center justify-center gap-2">
                    <span className="text-2xl font-bold text-primary">$2.99</span>
                    <span className="text-muted-foreground">/month</span>
                  </div>
                  <Link href="/profile">
                    <Button className="w-full" data-testid="button-upgrade-video">
                      <Crown className="w-4 h-4 mr-2" />
                      Upgrade to Video
                    </Button>
                  </Link>
                </CardContent>
              </Card>
            ) : (
              <>
                <div className={`text-5xl font-mono tabular-nums tracking-wider text-center ${
                  isVideoRecording ? "text-destructive" : "text-muted-foreground"
                }`} data-testid="text-video-timer">
                  {formatTime(elapsedTime)}
                </div>

                {(isVideoRecording || videoPreviewUrl) && (
                  <div className="relative w-full max-w-sm mx-auto aspect-video bg-black rounded-lg overflow-hidden">
                    <video
                      ref={videoRef}
                      className="w-full h-full object-cover"
                      muted={isVideoRecording}
                      playsInline
                      src={videoPreviewUrl || undefined}
                    />
                  </div>
                )}

                <div className="relative flex justify-center">
                  {isVideoRecording && (
                    <div className="absolute inset-0 rounded-full bg-destructive/20 animate-ping pointer-events-none" style={{ width: 128, height: 128, left: "50%", marginLeft: -64 }} />
                  )}
                  <button
                    type="button"
                    className={`w-32 h-32 rounded-full flex items-center justify-center transition-colors text-primary-foreground select-none touch-manipulation ${
                      isVideoRecording
                        ? "bg-destructive hover:bg-destructive/90 active:bg-destructive/80"
                        : saveComplete
                        ? "bg-green-600 hover:bg-green-700 active:bg-green-800"
                        : "bg-secondary hover:bg-secondary/90 active:bg-secondary/80"
                    } ${(isSaving || createVideoRecording.isPending) ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}
                    onClick={isVideoRecording ? handleStopVideoRecording : handleStartVideoRecording}
                    onTouchEnd={(e) => {
                    if (isSaving || createVideoRecording.isPending || (locallyReachedLimit && !isVideoRecording)) return;
                      e.preventDefault();
                      if (isVideoRecording) {
                        handleStopVideoRecording();
                      } else {
                        handleStartVideoRecording();
                      }
                    }}
                    disabled={isSaving || createVideoRecording.isPending || (locallyReachedLimit && !isVideoRecording)}
                    data-testid="button-record-video"
                  >
                    {isSaving || createVideoRecording.isPending ? (
                      <Loader2 className="w-12 h-12 animate-spin" />
                    ) : saveComplete ? (
                      <Check className="w-12 h-12" />
                    ) : isVideoRecording ? (
                      <Square className="w-10 h-10" />
                    ) : (
                      <Video className="w-12 h-12" />
                    )}
                  </button>
                </div>

                <div className="w-full max-w-sm">
                  <Label htmlFor="story-date-video" className="text-sm text-muted-foreground flex items-center gap-2">
                    <Calendar className="w-4 h-4" />
                    When did this story happen?
                  </Label>
                  <Input
                    id="story-date-video"
                    type="date"
                    value={storyDate}
                    onChange={(e) => setStoryDate(e.target.value)}
                    placeholder="Approximate date"
                    className="mt-1.5"
                    data-testid="input-story-date-video"
                  />
                  <p className="text-xs text-muted-foreground mt-1">
                    Optional — helps organize your timeline
                  </p>
                </div>

                <div className="flex items-center gap-3 text-muted-foreground">
                  <div className="h-px flex-1 bg-border" />
                  <span className="text-sm">or</span>
                  <div className="h-px flex-1 bg-border" />
                </div>

                <div className="w-full">
                  <input
                    type="file"
                    ref={videoInputRef}
                    onChange={handleVideoFileUpload}
                    accept="video/*,.mp4,.webm,.mov,.m4v"
                    className="hidden"
                    data-testid="input-video-upload"
                  />
                  <Button
                    variant="outline"
                    className="w-full"
                    onClick={() => videoInputRef.current?.click()}
                    disabled={isUploading || isSaving || isVideoRecording || locallyReachedLimit}
                    data-testid="button-upload-video"
                  >
                    {isUploading ? (
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    ) : (
                      <Upload className="w-4 h-4 mr-2" />
                    )}
                    {isUploading ? "Uploading..." : "Upload Video File"}
                  </Button>
                  <p className="text-xs text-muted-foreground text-center mt-2">
                    MP4, WebM, MOV, or M4V (max 100MB)
                  </p>
                </div>
              </>
            )}
          </TabsContent>
        </Tabs>

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <HardDrive className="w-3 h-3" />
          <span>Local backups use browser storage and may be limited by available space</span>
        </div>

        <PendingUploadsSection />

        {!isPremium && (
          <Card className="w-full max-w-sm border-dashed">
            <CardContent className="p-4 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-muted flex items-center justify-center">
                  <Crown className="w-5 h-5 text-muted-foreground" />
                </div>
                <div>
                  <p className="text-sm font-medium">
                    {user?.recordingsRemaining === 0 
                      ? "Limit reached"
                      : `${user?.recordingsRemaining} free left`
                    }
                  </p>
                  <p className="text-xs text-muted-foreground">this month</p>
                </div>
              </div>
              <Link href="/profile">
                <Button variant="outline" size="sm" data-testid="link-upgrade">
                  Upgrade
                </Button>
              </Link>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
