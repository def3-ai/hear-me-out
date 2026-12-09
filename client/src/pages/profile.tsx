import { useAuth, useSubscription, type SubscriptionData, type UserData } from "@/hooks/use-auth";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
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
import { useToast } from "@/hooks/use-toast";
import { User, Crown, Check, ChevronsUpDown, LogOut, Mic, Video, Palette, Activity, Bell, BellOff, PlayCircle, RefreshCw, Shield, Download, Trash2, AlertCircle, HardDrive, Lock, QrCode, Gift, Calendar, History, HeartHandshake } from "lucide-react";
import { Link } from "wouter";
import { format } from "date-fns";
import StripeCheckoutButton from "@/components/StripeCheckoutButton";
import { PREMIUM_PRICE_MONTHLY, PREMIUM_PRICE_ANNUAL, VIDEO_UPGRADE_PRICE, PREMIUM_MAX_UPLOADS } from "@shared/schema";
import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import OnboardingTour from "@/components/OnboardingTour";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

type UpgradeSelection = "none" | "premium" | "video";

function localTimeToUTC(localTime: string): string {
  const [h, m] = localTime.split(":").map(Number);
  const now = new Date();
  now.setHours(h, m, 0, 0);
  return `${now.getUTCHours().toString().padStart(2, "0")}:${now.getUTCMinutes().toString().padStart(2, "0")}`;
}

function utcTimeToLocal(utcTime: string): string {
  const [h, m] = utcTime.split(":").map(Number);
  const now = new Date();
  now.setUTCHours(h, m, 0, 0);
  return `${now.getHours().toString().padStart(2, "0")}:${now.getMinutes().toString().padStart(2, "0")}`;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
}

function formatTimeZoneOption(timeZone: string): string {
  const city = timeZone.split("/").pop()?.replace(/_/g, " ");
  return city && timeZone.includes("/") ? `${city} (${timeZone})` : timeZone;
}

function PushNotificationSettings() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: subscription, isLoading } = useQuery<any>({
    queryKey: ["/api/push/subscription"],
  });

  const { data: vapidData, isLoading: isVapidLoading } = useQuery<{ publicKey: string } | null>({
    queryKey: ["/api/push/vapid-public-key"],
    staleTime: 60 * 60 * 1000,
  });

  const subscribeMutation = useMutation({
    mutationFn: async (data: { endpoint: string; keys: { auth: string; p256dh: string }; frequency: string; scheduledTime: string }) => {
      const res = await apiRequest("POST", "/api/push/subscribe", data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/push/subscription"] });
      toast({ title: "Notifications enabled", description: "You'll receive story prompt reminders." });
    },
    onError: () => {
      toast({ title: "Failed to enable notifications", variant: "destructive" });
    },
  });

  const unsubscribeMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("DELETE", "/api/push/unsubscribe");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/push/subscription"] });
      toast({ title: "Notifications disabled" });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async (data: { frequency?: string; scheduledTime?: string }) => {
      const res = await apiRequest("PATCH", "/api/push/subscription", data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/push/subscription"] });
      toast({ title: "Settings updated" });
    },
  });

  const [frequency, setFrequency] = useState<string>("daily");
  const [scheduledTime, setScheduledTime] = useState<string>("09:00");

  useEffect(() => {
    if (subscription) {
      setFrequency(subscription.frequency ?? "daily");
      setScheduledTime(utcTimeToLocal(subscription.scheduledTime ?? "09:00"));
    }
  }, [subscription]);

  const isSubscribed = !!subscription;
  const notificationsSupported = "Notification" in window && "serviceWorker" in navigator && "PushManager" in window;

  async function handleSubscribe() {
    if (!notificationsSupported) {
      toast({ title: "Push notifications not supported in this browser", variant: "destructive" });
      return;
    }
    if (!vapidData?.publicKey) {
      // The VAPID key fetch failed (or hasn't completed). Distinguish this
      // from "browser doesn't support push" so the user knows to retry.
      toast({
        title: "Push notifications aren't ready yet",
        description: "Couldn't load the server's notification key. Please try again in a moment.",
        variant: "destructive",
      });
      return;
    }
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        toast({ title: "Permission denied", description: "Enable notifications in browser settings.", variant: "destructive" });
        return;
      }
      const swReg = await navigator.serviceWorker.ready;
      const sub = await swReg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidData.publicKey),
      });
      const json = sub.toJSON();
      await subscribeMutation.mutateAsync({
        endpoint: json.endpoint!,
        keys: { auth: json.keys!.auth, p256dh: json.keys!.p256dh },
        frequency,
        scheduledTime: localTimeToUTC(scheduledTime),
      });
    } catch (err: unknown) {
      const detail = err instanceof Error && err.message ? `: ${err.message}` : "";
      toast({ title: `Failed to subscribe to notifications${detail}`, variant: "destructive" });
    }
  }

  async function handleUnsubscribe() {
    try {
      const swReg = await navigator.serviceWorker.ready;
      const sub = await swReg.pushManager.getSubscription();
      await sub?.unsubscribe();
    } catch {}
    unsubscribeMutation.mutate();
  }

  if (isLoading) return <Skeleton className="h-32 w-full" />;

  if (!notificationsSupported) {
    return (
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <BellOff className="w-5 h-5" />
            Story Prompt Reminders
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            Push notifications are not supported in this browser. Try using the app on a mobile device for reminders.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Bell className="w-5 h-5" />
          Story Prompt Reminders
        </CardTitle>
        <CardDescription>
          Get notified with a daily or weekly story prompt to keep recording memories.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-medium">Enable Reminders</p>
            <p className="text-xs text-muted-foreground">Receive push notifications with prompts</p>
          </div>
          <Switch
            checked={isSubscribed}
            onCheckedChange={(checked) => checked ? handleSubscribe() : handleUnsubscribe()}
            disabled={subscribeMutation.isPending || unsubscribeMutation.isPending || (!isSubscribed && isVapidLoading)}
            data-testid="switch-push-notifications"
          />
        </div>

        {isSubscribed && (
          <>
            <div className="space-y-2">
              <Label className="text-sm">Frequency</Label>
              <Select
                value={frequency}
                onValueChange={(val) => {
                  setFrequency(val);
                  updateMutation.mutate({ frequency: val });
                }}
              >
                <SelectTrigger data-testid="select-push-frequency">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="daily">Daily</SelectItem>
                  <SelectItem value="weekly">Weekly</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label className="text-sm">Reminder time</Label>
              <input
                type="time"
                value={scheduledTime}
                onChange={(e) => setScheduledTime(e.target.value)}
                onBlur={() => updateMutation.mutate({ scheduledTime: localTimeToUTC(scheduledTime) })}
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                data-testid="input-push-time"
              />
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function StorageQuotaCard() {
  const { data: storageInfo, isLoading } = useQuery<{
    totalBytes: number;
    recordingCount: number;
    quotaBytes: number;
    usagePercent: number;
    isPremium: boolean;
  }>({
    queryKey: ["/api/account/storage"],
  });

  if (isLoading) return <Skeleton className="h-24 w-full" />;
  if (!storageInfo) return null;

  const isNearLimit = storageInfo.usagePercent >= 80;
  const isAtLimit = storageInfo.usagePercent >= 100;

  return (
    <Card className={isAtLimit ? "border-destructive" : isNearLimit ? "border-amber-400" : ""}>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <HardDrive className="w-5 h-5" />
          Storage Usage
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex justify-between items-center">
          <span className="text-muted-foreground text-sm">
            {formatBytes(storageInfo.totalBytes)} of {formatBytes(storageInfo.quotaBytes)} used
          </span>
          <span className="text-sm font-semibold" data-testid="text-storage-percent">
            {Math.round(storageInfo.usagePercent)}%
          </span>
        </div>
        <Progress
          value={storageInfo.usagePercent}
          className={`h-2 ${isAtLimit ? "[&>div]:bg-destructive" : isNearLimit ? "[&>div]:bg-amber-400" : ""}`}
        />
        <p className="text-xs text-muted-foreground">
          {storageInfo.recordingCount} recording{storageInfo.recordingCount !== 1 ? "s" : ""} stored
        </p>
        {isAtLimit && (
          <div className="flex items-start gap-2 p-3 rounded-md bg-destructive/10 border border-destructive/20">
            <AlertCircle className="w-4 h-4 text-destructive mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-medium text-destructive">Storage limit reached</p>
              <p className="text-xs text-muted-foreground">Upgrade to premium for more storage</p>
            </div>
          </div>
        )}
        {isNearLimit && !isAtLimit && (
          <div className="flex items-start gap-2 p-3 rounded-md bg-amber-50 border border-amber-200 dark:bg-amber-950/20 dark:border-amber-800">
            <AlertCircle className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
            <p className="text-xs text-amber-700 dark:text-amber-400">
              You're nearing your storage limit. Consider upgrading to premium.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function TwoFactorAuthCard() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: twoFaStatus, isLoading } = useQuery<{ totpEnabled: boolean }>({
    queryKey: ["/api/auth/2fa/status"],
  });

  const [enrollData, setEnrollData] = useState<{ qrDataUrl: string; secret: string } | null>(null);
  const [verifyCode, setVerifyCode] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [showDisable, setShowDisable] = useState(false);

  const enrollMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/auth/2fa/enroll");
      return res.json();
    },
    onSuccess: (data) => {
      setEnrollData({ qrDataUrl: data.qrDataUrl, secret: data.secret });
    },
    onError: () => {
      toast({ title: "Failed to start 2FA enrollment", variant: "destructive" });
    },
  });

  const verifyEnrollMutation = useMutation({
    mutationFn: async (token: string) => {
      const res = await apiRequest("POST", "/api/auth/2fa/verify-enroll", { token });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/auth/2fa/status"] });
      setEnrollData(null);
      setVerifyCode("");
      toast({ title: "2FA enabled successfully!", description: "Your account is now protected with two-factor authentication." });
    },
    onError: (err: any) => {
      toast({ title: err?.message || "Invalid code. Please try again.", variant: "destructive" });
    },
  });

  const disableMutation = useMutation({
    mutationFn: async (token: string) => {
      const res = await apiRequest("POST", "/api/auth/2fa/disable", { token });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/auth/2fa/status"] });
      setShowDisable(false);
      setDisableCode("");
      toast({ title: "2FA disabled" });
    },
    onError: (err: any) => {
      toast({ title: err?.message || "Invalid code", variant: "destructive" });
    },
  });

  if (isLoading) return <Skeleton className="h-32 w-full" />;

  const isEnabled = twoFaStatus?.totpEnabled ?? false;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Shield className="w-5 h-5" />
          Two-Factor Authentication
        </CardTitle>
        <CardDescription>
          Add an extra layer of security to your admin account using an authenticator app.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium">Status</span>
            {isEnabled ? (
              <Badge className="bg-green-100 text-green-700 border-green-200">Enabled</Badge>
            ) : (
              <Badge variant="secondary">Disabled</Badge>
            )}
          </div>
        </div>

        {!isEnabled && !enrollData && (
          <Button
            variant="outline"
            onClick={() => enrollMutation.mutate()}
            disabled={enrollMutation.isPending}
            data-testid="button-enroll-2fa"
            className="w-full"
          >
            {enrollMutation.isPending ? (
              <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
            ) : (
              <QrCode className="w-4 h-4 mr-2" />
            )}
            Set Up 2FA
          </Button>
        )}

        {enrollData && (
          <div className="space-y-4">
            <div className="text-sm text-muted-foreground">
              Scan this QR code with your authenticator app (Google Authenticator, Authy, etc.), then enter the 6-digit code below to verify.
            </div>
            <div className="flex justify-center">
              <img src={enrollData.qrDataUrl} alt="2FA QR Code" className="w-48 h-48 border rounded-md" data-testid="img-qr-code" />
            </div>
            <div className="text-xs text-muted-foreground text-center font-mono bg-muted p-2 rounded">
              {enrollData.secret}
            </div>
            <div className="space-y-2">
              <Label className="text-sm">Verification Code</Label>
              <Input
                type="text"
                inputMode="numeric"
                maxLength={6}
                placeholder="Enter 6-digit code"
                value={verifyCode}
                onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, ""))}
                data-testid="input-2fa-verify"
              />
            </div>
            <div className="flex gap-2">
              <Button
                className="flex-1"
                onClick={() => verifyEnrollMutation.mutate(verifyCode)}
                disabled={verifyCode.length !== 6 || verifyEnrollMutation.isPending}
                data-testid="button-verify-2fa"
              >
                {verifyEnrollMutation.isPending ? <RefreshCw className="w-4 h-4 animate-spin" /> : "Verify & Enable"}
              </Button>
              <Button variant="outline" onClick={() => setEnrollData(null)} data-testid="button-cancel-2fa">
                Cancel
              </Button>
            </div>
          </div>
        )}

        {isEnabled && !showDisable && (
          <Button
            variant="outline"
            className="w-full text-destructive hover:text-destructive"
            onClick={() => setShowDisable(true)}
            data-testid="button-disable-2fa"
          >
            <Lock className="w-4 h-4 mr-2" />
            Disable 2FA
          </Button>
        )}

        {isEnabled && showDisable && (
          <div className="space-y-3 border rounded-md p-3">
            <p className="text-sm text-muted-foreground">Enter your current 6-digit code to confirm disabling 2FA.</p>
            <Input
              type="text"
              inputMode="numeric"
              maxLength={6}
              placeholder="6-digit code"
              value={disableCode}
              onChange={(e) => setDisableCode(e.target.value.replace(/\D/g, ""))}
              data-testid="input-2fa-disable"
            />
            <div className="flex gap-2">
              <Button
                variant="destructive"
                className="flex-1"
                onClick={() => disableMutation.mutate(disableCode)}
                disabled={disableCode.length !== 6 || disableMutation.isPending}
                data-testid="button-confirm-disable-2fa"
              >
                {disableMutation.isPending ? <RefreshCw className="w-4 h-4 animate-spin" /> : "Confirm Disable"}
              </Button>
              <Button variant="outline" onClick={() => { setShowDisable(false); setDisableCode(""); }}>
                Cancel
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function AccountActionsCard() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { logout } = useAuth();
  const [exportToken, setExportToken] = useState<string | null>(null);
  const [exportStatus, setExportStatus] = useState<"idle" | "pending" | "ready" | "failed">("idle");

  const requestExportMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/account/export/request");
      return res.json() as Promise<{ token: string }>;
    },
    onSuccess: ({ token }) => {
      setExportToken(token);
      setExportStatus("pending");
      toast({ title: "Export started", description: "Your data is being packaged. We'll notify you when it's ready." });
      // Poll every 2 seconds until ready or failed
      const poll = setInterval(async () => {
        try {
          const r = await fetch(`/api/account/export/status/${token}`);
          const data = await r.json();
          if (data.status === "ready") {
            clearInterval(poll);
            setExportStatus("ready");
            toast({ title: "Export ready", description: "Your data package is ready to download." });
          } else if (data.status === "failed") {
            clearInterval(poll);
            setExportStatus("failed");
            toast({ title: "Export failed", description: "Could not generate export. Please try again.", variant: "destructive" });
          }
        } catch {
          clearInterval(poll);
          setExportStatus("failed");
        }
      }, 2000);
    },
    onError: () => {
      toast({ title: "Export failed", description: "Could not start export. Please try again.", variant: "destructive" });
    },
  });

  const { data: deletionStatus } = useQuery<{ deletionScheduledAt: string | null }>({
    queryKey: ["/api/account/deletion-status"],
  });

  const scheduleDeletionMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/account/schedule-deletion");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/account/deletion-status"] });
      toast({ title: "Account deletion scheduled", description: "Your account will be deleted in 7 days. You can cancel this at any time." });
    },
    onError: () => {
      toast({ title: "Failed to schedule deletion", variant: "destructive" });
    },
  });

  const cancelDeletionMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/account/cancel-deletion");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/account/deletion-status"] });
      toast({ title: "Account deletion cancelled", description: "Your account will not be deleted." });
    },
    onError: () => {
      toast({ title: "Failed to cancel deletion", variant: "destructive" });
    },
  });

  const hasDeletionScheduled = !!deletionStatus?.deletionScheduledAt;
  const deletionDate = deletionStatus?.deletionScheduledAt ? new Date(deletionStatus.deletionScheduledAt) : null;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <User className="w-5 h-5" />
          Account Actions
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {hasDeletionScheduled && deletionDate && (
          <div className="flex items-start gap-3 p-3 rounded-md bg-destructive/10 border border-destructive/20">
            <AlertCircle className="w-4 h-4 text-destructive mt-0.5 shrink-0" />
            <div className="flex-1">
              <p className="text-sm font-medium text-destructive">Account deletion scheduled</p>
              <p className="text-xs text-muted-foreground">
                Your account will be permanently deleted on {format(deletionDate, "MMMM d, yyyy")}
              </p>
              <Button
                size="sm"
                variant="outline"
                className="mt-2 h-7 text-xs"
                onClick={() => cancelDeletionMutation.mutate()}
                disabled={cancelDeletionMutation.isPending}
                data-testid="button-cancel-deletion"
              >
                {cancelDeletionMutation.isPending ? <RefreshCw className="w-3 h-3 animate-spin mr-1" /> : null}
                Cancel Deletion
              </Button>
            </div>
          </div>
        )}

        {exportStatus === "ready" && exportToken ? (
          <a
            href={`/api/account/export/download/${exportToken}`}
            download
            className="block"
            data-testid="link-download-export"
            onClick={() => { setExportStatus("idle"); setExportToken(null); }}
          >
            <Button variant="outline" className="w-full text-green-600 border-green-600 hover:text-green-700">
              <Download className="w-4 h-4 mr-2" />
              Download Export (Ready)
            </Button>
          </a>
        ) : (
          <Button
            variant="outline"
            className="w-full"
            onClick={() => requestExportMutation.mutate()}
            disabled={requestExportMutation.isPending || exportStatus === "pending"}
            data-testid="button-export-data"
          >
            {(requestExportMutation.isPending || exportStatus === "pending") ? (
              <><RefreshCw className="w-4 h-4 mr-2 animate-spin" />Preparing Export…</>
            ) : (
              <><Download className="w-4 h-4 mr-2" />Export My Data</>
            )}
          </Button>
        )}

        {!hasDeletionScheduled && (
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                variant="outline"
                className="w-full text-destructive hover:text-destructive"
                data-testid="button-delete-account"
              >
                <Trash2 className="w-4 h-4 mr-2" />
                Delete My Account
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete your account?</AlertDialogTitle>
                <AlertDialogDescription>
                  This will schedule your account for permanent deletion in 7 days. All your recordings, transcriptions, and data will be removed. You can cancel within 7 days if you change your mind.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep My Account</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => scheduleDeletionMutation.mutate()}
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  data-testid="button-confirm-delete"
                >
                  Schedule Deletion
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </CardContent>
    </Card>
  );
}

const PAYMENT_TYPE_LABELS: Record<string, string> = {
  monthly: "Premium — Monthly",
  annual: "Premium — Annual",
  video: "Video Add-on",
  gift: "Gift Subscription",
};

interface BillingSubscription {
  status: string;
  billingCycle: "monthly" | "annual" | null;
  hasVideoAccess: boolean;
  currentPeriodEnd: string | null;
}

interface GiftItem {
  id: number;
  code: string;
  months: number;
  recipientEmail: string | null;
  status: string;
  purchasedAt: string | null;
  redeemedAt: string | null;
}

interface BillingHistoryResponse {
  subscription: BillingSubscription | null;
  giftsSent: GiftItem[];
  giftsReceived: GiftItem[];
  payments: Array<{ sessionId: string; paidAt: string; type: string; months?: number }>;
}

function BillingHistoryCard() {
  const { data, isLoading } = useQuery<BillingHistoryResponse>({ queryKey: ["/api/billing/history"] });

  if (isLoading) return <Skeleton className="h-32 w-full" />;

  const { subscription, giftsSent = [], giftsReceived = [], payments = [] } = data ?? {};
  const hasActivity = subscription || payments.length > 0 || giftsReceived.length > 0 || giftsSent.length > 0;

  if (!hasActivity) return null;

  return (
    <Card data-testid="card-billing-history">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <History className="w-5 h-5" />
          Billing History
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {subscription && (
          <div className="space-y-1">
            <p className="text-sm font-medium">Current Plan</p>
            <div className="text-sm text-muted-foreground space-y-0.5">
              <p>
                Status: <span className="capitalize font-medium text-foreground">{subscription.status}</span>
                {subscription.billingCycle === "annual" && (
                  <Badge className="ml-2 text-xs" variant="outline">Annual</Badge>
                )}
                {subscription.hasVideoAccess && (
                  <Badge className="ml-2 text-xs" variant="outline">+ Video</Badge>
                )}
              </p>
              {subscription.currentPeriodEnd && (
                <p>
                  {subscription.status === "active" ? "Renews" : "Expires"}:{" "}
                  {format(new Date(subscription.currentPeriodEnd), "MMMM d, yyyy")}
                </p>
              )}
            </div>
          </div>
        )}

        {payments.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm font-medium">Past Payments</p>
            <div className="divide-y">
              {payments.map((p, i) => (
                <div key={p.sessionId} className="flex items-center justify-between py-2 text-sm" data-testid={`row-payment-${i}`}>
                  <div>
                    <span className="font-medium">
                      {PAYMENT_TYPE_LABELS[p.type] ?? p.type}
                    </span>
                    {p.type === "gift" && p.months && (
                      <span className="text-muted-foreground ml-1">({p.months} month{p.months > 1 ? "s" : ""})</span>
                    )}
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {format(new Date(p.paidAt), "MMM d, yyyy")}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {giftsReceived.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm font-medium flex items-center gap-1">
              <Gift className="w-4 h-4" /> Gifts Received
            </p>
            <div className="space-y-1">
              {giftsReceived.map((g) => (
                <div key={g.id} className="flex items-center justify-between text-sm" data-testid={`row-gift-received-${g.id}`}>
                  <span className="text-muted-foreground">
                    {g.months} month{g.months > 1 ? "s" : ""} premium
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {g.redeemedAt ? format(new Date(g.redeemedAt), "MMM d, yyyy") : ""}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {giftsSent.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm font-medium flex items-center gap-1">
              <Gift className="w-4 h-4" /> Gifts Sent
            </p>
            <div className="space-y-1">
              {giftsSent.map((g) => (
                <div key={g.id} className="flex items-center justify-between text-sm" data-testid={`row-gift-sent-${g.id}`}>
                  <div>
                    <p className="text-muted-foreground">
                      {g.months} month{g.months > 1 ? "s" : ""} gift
                      {g.recipientEmail ? ` → ${g.recipientEmail}` : ""}
                    </p>
                    <p className="font-mono text-xs" data-testid={`text-billing-gift-code-${g.id}`}>
                      Gift code: {g.code}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={g.status === "redeemed" ? "default" : "outline"} className="text-xs capitalize">
                      {g.status}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      {g.purchasedAt ? format(new Date(g.purchasedAt), "MMM d, yyyy") : ""}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="pt-1">
          <Link href="/pricing">
            <Button variant="outline" size="sm" className="w-full" data-testid="button-view-pricing-from-billing">
              <Calendar className="w-4 h-4 mr-2" />
              View All Plans & Gift Options
            </Button>
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}

function LargerTextToggle() {
  const [largerText, setLargerText] = useState(() => {
    return localStorage.getItem("largerText") === "true";
  });

  const toggle = (checked: boolean) => {
    setLargerText(checked);
    localStorage.setItem("largerText", checked ? "true" : "false");
    if (checked) {
      document.documentElement.classList.add("larger-text");
    } else {
      document.documentElement.classList.remove("larger-text");
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Palette className="w-5 h-5" aria-hidden="true" />
          Display Preferences
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <Label htmlFor="larger-text-toggle" className="text-sm font-medium">Larger text</Label>
            <p className="text-xs text-muted-foreground mt-0.5">Increase font size for easier reading</p>
          </div>
          <Switch
            id="larger-text-toggle"
            checked={largerText}
            onCheckedChange={toggle}
            aria-label="Toggle larger text mode"
            data-testid="switch-larger-text"
          />
        </div>
      </CardContent>
    </Card>
  );
}

export default function Profile() {
  const { user, isLoading, isAuthenticated, login, logout, isPremium, hasVideoAccess, isSuperAdmin } = useAuth();
  const { data: subscription } = useSubscription();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [billingCycle, setBillingCycle] = useState<"monthly" | "annual">("monthly");
  const [upgradeSelection, setUpgradeSelection] = useState<UpgradeSelection>("none");
  const [showTour, setShowTour] = useState(false);
  const [timeZonePickerOpen, setTimeZonePickerOpen] = useState(false);
  const { data: timeZoneOptions, isError: timeZoneOptionsError } = useQuery<{ timeZones: string[] }>({
    queryKey: ["/api/account/time-zones"],
    enabled: isAuthenticated,
  });
  const timeZoneMutation = useMutation({
    mutationFn: async (timeZone: string): Promise<{ timeZone: string; resetAt: string }> => {
      const response = await apiRequest("PUT", "/api/account/time-zone", { timeZone });
      return response.json();
    },
    onSuccess: result => {
      queryClient.setQueryData<SubscriptionData>(["/api/subscription"], current => current ? {
        ...current,
        timeZone: result.timeZone,
        recordingResetAt: result.resetAt,
        monthlyResetDate: result.resetAt,
      } : current);
      queryClient.setQueryData<UserData | null>(["/api/auth/user"], current => current ? {
        ...current,
        timeZone: result.timeZone,
        savedTimeZone: result.timeZone,
        recordingResetAt: result.resetAt,
      } : current);
      void queryClient.invalidateQueries({ queryKey: ["/api/subscription"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/auth/user"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/recording-usage"] });
      toast({ title: "Timezone updated", description: "Your recording reset calendar now uses this timezone." });
    },
    onError: () => {
      toast({
        title: "Timezone could not be updated",
        description: "Your current setting is unchanged. Please try again.",
        variant: "destructive",
      });
    },
  });


  if (isLoading) {
    return (
      <div className="flex-1 p-6 space-y-6">
        <Skeleton className="h-36 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        <div className="w-20 h-20 rounded-full bg-muted flex items-center justify-center mb-6">
          <User className="w-10 h-10 text-muted-foreground" />
        </div>
        <h2 className="text-2xl font-bold mb-2">Your Profile</h2>
        <p className="text-muted-foreground mb-6">Sign in to manage your account</p>
            <Button size="lg" onClick={() => login()} data-testid="button-login-profile">
          Sign In
        </Button>
      </div>
    );
  }

  const recordingCount = subscription?.monthlyRecordingCount ?? 0;
  const recordingLimit = subscription?.freeLimit ?? 5;
  const accountTimeZone = subscription?.timeZone ?? user?.timeZone ?? "UTC";
  const availableTimeZones = Array.from(new Set([
    ...(timeZoneOptions?.timeZones ?? []),
    accountTimeZone,
  ])).sort((left, right) => left.localeCompare(right));
  const recordingResetLabel = subscription?.recordingResetAt
    ? new Date(subscription.recordingResetAt).toLocaleDateString(undefined, {
      timeZone: accountTimeZone,
      dateStyle: "long",
    })
    : null;

  return (
    <div className="flex-1 overflow-auto">
      <div className="p-6 space-y-6">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-4">
              <Avatar className="w-16 h-16">
                <AvatarImage src={user?.profileImageUrl || undefined} />
                <AvatarFallback className="text-xl">
                  {user?.firstName?.[0] || user?.email?.[0] || "?"}
                </AvatarFallback>
              </Avatar>
              <div className="flex-1">
                <div className="flex items-center gap-2">
                  <h2 className="text-xl font-bold" data-testid="text-user-name">
                    {user?.firstName} {user?.lastName}
                  </h2>
                  {isPremium && (
                    <Badge variant="secondary">
                      <Crown className="w-3 h-3 mr-1" />
                      Premium
                    </Badge>
                  )}
                </div>
                <p className="text-sm text-muted-foreground" data-testid="text-user-email">
                  {user?.email}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Mic className="w-5 h-5" />
              Recording Usage
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex justify-between items-center">
              <span className="text-muted-foreground">Recordings this month</span>
              <span className="font-semibold text-lg" data-testid="text-usage">
                {isPremium ? "Unlimited" : `${recordingCount} of ${recordingLimit}`}
              </span>
            </div>
            {!isPremium && (
              <p className="text-xs text-muted-foreground" data-testid="text-recording-reset-date">
                Free plan includes 5 recordings per month{recordingResetLabel ? ` · Resets ${recordingResetLabel}` : ""}.
              </p>
            )}
            {isPremium && (
              <p className="text-xs text-muted-foreground">Premium — unlimited recordings, 5 GB storage</p>
            )}
            <div className="space-y-2 border-t pt-4">
              <div>
                <Label htmlFor="recording-timezone-trigger">Reset timezone</Label>
                <p className="mt-1 text-xs text-muted-foreground">
                  Sets the calendar used for your monthly free recording limit.
                </p>
              </div>
              <Popover open={timeZonePickerOpen} onOpenChange={setTimeZonePickerOpen}>
                <PopoverTrigger asChild>
                  <Button
                    id="recording-timezone-trigger"
                    type="button"
                    variant="outline"
                    role="combobox"
                    aria-expanded={timeZonePickerOpen}
                    aria-label="Recording reset timezone"
                    className="w-full justify-between"
                    disabled={!timeZoneOptions || timeZoneOptionsError || timeZoneMutation.isPending}
                    data-testid="button-recording-timezone"
                  >
                    <span className="truncate">{formatTimeZoneOption(accountTimeZone)}</span>
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[min(24rem,calc(100vw-3rem))] p-0" align="start">
                  <Command>
                    <CommandInput placeholder="Search city or timezone..." aria-label="Search time zones" />
                    <CommandList>
                      <CommandEmpty>No timezone found.</CommandEmpty>
                      <CommandGroup>
                        {availableTimeZones.map(timeZone => (
                          <CommandItem
                            key={timeZone}
                            value={`${formatTimeZoneOption(timeZone)} ${timeZone}`}
                            data-testid={`timezone-option-${timeZone.replace(/[^a-zA-Z0-9]+/g, "-")}`}
                            onSelect={() => {
                              setTimeZonePickerOpen(false);
                              if (timeZone !== accountTimeZone) timeZoneMutation.mutate(timeZone);
                            }}
                          >
                            <Check
                              className={`mr-2 h-4 w-4 ${accountTimeZone === timeZone ? "opacity-100" : "opacity-0"}`}
                              aria-hidden="true"
                            />
                            {formatTimeZoneOption(timeZone)}
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
              {timeZoneOptionsError && (
                <p className="text-xs text-destructive" role="alert">
                  Timezones could not be loaded. Refresh Profile and try again.
                </p>
              )}
            </div>
          </CardContent>
        </Card>

        <StorageQuotaCard />

        <PushNotificationSettings />

        <LargerTextToggle />

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <PlayCircle className="w-5 h-5" />
              App Tour
            </CardTitle>
            <CardDescription>
              See how the record → transcribe → share loop works.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              variant="outline"
              className="w-full"
              onClick={() => setShowTour(true)}
              data-testid="button-relaunch-tour"
            >
              <RefreshCw className="w-4 h-4 mr-2" />
              Re-launch Welcome Tour
            </Button>
          </CardContent>
        </Card>

        {hasVideoAccess && (
          <Card>
            <CardHeader>
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-secondary/20 flex items-center justify-center">
                  <Video className="w-5 h-5 text-secondary" />
                </div>
                <CardTitle>Video Access Active</CardTitle>
              </div>
            </CardHeader>
            <CardContent>
              <p className="text-muted-foreground">
                You can record and upload video memories
              </p>
            </CardContent>
          </Card>
        )}

        {!isPremium && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Crown className="w-5 h-5 text-yellow-500" />
                Upgrade to Premium
              </CardTitle>
              <CardDescription>
                More storage, priority AI, and advanced exports
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex rounded-lg border overflow-hidden text-sm font-medium">
                <button
                  onClick={() => setBillingCycle("monthly")}
                  className={`flex-1 py-2 transition-colors ${billingCycle === "monthly" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground"}`}
                  data-testid="button-profile-billing-monthly"
                >
                  Monthly — ${PREMIUM_PRICE_MONTHLY}/mo
                </button>
                <button
                  onClick={() => setBillingCycle("annual")}
                  className={`flex-1 py-2 transition-colors ${billingCycle === "annual" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground"}`}
                  data-testid="button-profile-billing-annual"
                >
                  Annual — ${PREMIUM_PRICE_ANNUAL}/yr
                  <span className="ml-1 text-xs opacity-80">
                    (save {Math.round((1 - PREMIUM_PRICE_ANNUAL / (PREMIUM_PRICE_MONTHLY * 12)) * 100)}%)
                  </span>
                </button>
              </div>
              {billingCycle === "monthly" ? (
                <StripeCheckoutButton product="premium_monthly" className="w-full" />
              ) : (
                <StripeCheckoutButton product="premium_annual" className="w-full" />
              )}
            </CardContent>
          </Card>
        )}

        {isPremium && !hasVideoAccess && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Video className="w-5 h-5" />
                Upgrade to Video Access
              </CardTitle>
              <CardDescription>
                Add video recording and uploads for a one-time payment of ${VIDEO_UPGRADE_PRICE}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <StripeCheckoutButton product="video_upgrade" className="w-full" />
            </CardContent>
          </Card>
        )}

        <Card className="border-[#d9c9a8]">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <HeartHandshake className="h-5 w-5 text-[#8a7136]" />
              Legacy Voice
            </CardTitle>
            <CardDescription>
              A separate add-on: $24.99/month for speaker setup, plus metered generated-audio usage paid by each contact after activation.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Voice setup requires the speaker’s consent and transcript approval. Family access requires proof review by an administrator.
            </p>
            <Link href="/legacy-voice">
              <Button variant="outline" className="w-full">Manage Legacy Voice</Button>
            </Link>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Plan Comparison</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b">
                    <th className="text-left py-3 font-medium">Feature</th>
                    <th className="text-center py-3 px-4 font-medium">Free</th>
                    <th className="text-center py-3 px-4 font-medium">Premium</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b">
                    <td className="py-3">Voice recordings</td>
                    <td className="text-center py-3 px-4 font-medium">5 per month</td>
                    <td className="text-center py-3 px-4 font-medium">Unlimited</td>
                  </tr>
                  <tr className="border-b">
                    <td className="py-3">AI Transcription</td>
                    <td className="text-center py-3 px-4">
                      <Check className="w-5 h-5 mx-auto text-primary" />
                    </td>
                    <td className="text-center py-3 px-4">
                      <Check className="w-5 h-5 mx-auto text-primary" />
                    </td>
                  </tr>
                  <tr className="border-b">
                    <td className="py-3">Date Detection</td>
                    <td className="text-center py-3 px-4">
                      <Check className="w-5 h-5 mx-auto text-primary" />
                    </td>
                    <td className="text-center py-3 px-4">
                      <Check className="w-5 h-5 mx-auto text-primary" />
                    </td>
                  </tr>
                  <tr>
                    <td className="py-3">Sharing & Comments</td>
                    <td className="text-center py-3 px-4">
                      <Check className="w-5 h-5 mx-auto text-primary" />
                    </td>
                    <td className="text-center py-3 px-4">
                      <Check className="w-5 h-5 mx-auto text-primary" />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        <BillingHistoryCard />

        {isSuperAdmin && (
          <>
            <TwoFactorAuthCard />
            <Link href="/admin/legacy-voice">
              <Button variant="outline" className="w-full">Legacy Voice activation reviews</Button>
            </Link>

            <Link href="/admin">
              <Button
                variant="outline"
                className="w-full"
                data-testid="button-admin-cms"
              >
                <Palette className="w-4 h-4 mr-2" />
                Admin CMS
              </Button>
            </Link>

            <Link href="/admin/agents">
              <Button
                variant="outline"
                className="w-full"
                data-testid="button-agent-dashboard"
              >
                <Activity className="w-4 h-4 mr-2" />
                Agent Dashboard
              </Button>
            </Link>

            <Link href="/admin/audit-log">
              <Button
                variant="outline"
                className="w-full"
                data-testid="button-audit-log"
              >
                <Shield className="w-4 h-4 mr-2" />
                Audit Log
              </Button>
            </Link>
          </>
        )}

        <AccountActionsCard />

        <Button
          variant="outline"
          className="w-full"
          onClick={() => logout()}
          data-testid="button-logout"
        >
          <LogOut className="w-4 h-4 mr-2" />
          Sign Out
        </Button>
      </div>

      {showTour && (
        <OnboardingTour forceOpen={true} onClose={() => setShowTour(false)} />
      )}
    </div>
  );
}
