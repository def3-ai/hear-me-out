import { useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ArrowLeft, Shield, Search, RefreshCw } from "lucide-react";
import { Link } from "wouter";
import { format } from "date-fns";

interface AuditLogEntry {
  id: number;
  actorId: string;
  actorEmail: string | null;
  actorName?: string | null;
  action: string;
  resourceType: string | null;
  resourceId: string | null;
  details: Record<string, unknown> | null;
  ipAddress: string | null;
  createdAt: string;
}

const ACTION_LABELS: Record<string, string> = {
  "2fa_enroll_started": "2FA Enroll Started",
  "2fa_enabled": "2FA Enabled",
  "2fa_disabled": "2FA Disabled",
  "data_export": "Data Export",
  "account_deletion_scheduled": "Deletion Scheduled",
  "account_deletion_cancelled": "Deletion Cancelled",
  "branding_updated": "Branding Updated",
  "user_role_changed": "Role Changed",
  "login": "Login",
  "login_2fa": "Login (2FA)",
  "cms_prompt_created": "Prompt Created",
  "cms_prompt_updated": "Prompt Updated",
  "cms_prompt_deleted": "Prompt Deleted",
  "recording_created": "Recording Created",
  "recording_updated": "Recording Edited",
  "recording_deleted": "Recording Deleted",
  "recording_shared": "Recording Shared",
  "transcription_completed": "Transcription Done",
  "account.deleted": "Account Deleted",
};

const ACTION_VARIANT: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  "2fa_enabled": "default",
  "2fa_disabled": "destructive",
  "data_export": "secondary",
  "account_deletion_scheduled": "destructive",
  "account_deletion_cancelled": "default",
  "user_role_changed": "secondary",
  "login": "outline",
  "login_2fa": "outline",
  "cms_prompt_created": "secondary",
  "cms_prompt_updated": "secondary",
  "cms_prompt_deleted": "destructive",
  "recording_created": "default",
  "recording_updated": "secondary",
  "recording_deleted": "destructive",
  "recording_shared": "secondary",
  "transcription_completed": "outline",
  "account.deleted": "destructive",
};

const KNOWN_ACTIONS = [
  "2fa_enroll_started",
  "2fa_enabled",
  "2fa_disabled",
  "data_export",
  "account_deletion_scheduled",
  "account_deletion_cancelled",
  "branding_updated",
  "user_role_changed",
  "login",
  "login_2fa",
  "cms_prompt_created",
  "cms_prompt_updated",
  "cms_prompt_deleted",
  "recording_created",
  "recording_updated",
  "recording_deleted",
  "recording_shared",
  "transcription_completed",
  "account.deleted",
];

export default function AdminAuditLog() {
  const { isSuperAdmin } = useAuth();
  const [actorFilter, setActorFilter] = useState("");
  const [actionFilter, setActionFilter] = useState("all");
  const [fromFilter, setFromFilter] = useState("");
  const [toFilter, setToFilter] = useState("");
  const [appliedFilters, setAppliedFilters] = useState<{
    actorId?: string;
    action?: string;
    from?: string;
    to?: string;
  }>({});

  const queryParams = new URLSearchParams();
  if (appliedFilters.actorId) queryParams.set("actorId", appliedFilters.actorId);
  if (appliedFilters.action) queryParams.set("action", appliedFilters.action);
  if (appliedFilters.from) queryParams.set("from", appliedFilters.from);
  if (appliedFilters.to) queryParams.set("to", appliedFilters.to);

  const { data: logs, isLoading, refetch } = useQuery<AuditLogEntry[]>({
    queryKey: ["/api/admin/audit-log", appliedFilters],
    queryFn: async () => {
      const res = await fetch(`/api/admin/audit-log?${queryParams.toString()}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch audit log");
      return res.json();
    },
    enabled: isSuperAdmin,
  });

  function applyFilters() {
    const filters: typeof appliedFilters = {};
    if (actorFilter.trim()) filters.actorId = actorFilter.trim();
    if (actionFilter && actionFilter !== "all") filters.action = actionFilter;
    if (fromFilter) filters.from = fromFilter;
    if (toFilter) filters.to = toFilter;
    setAppliedFilters(filters);
  }

  function clearFilters() {
    setActorFilter("");
    setActionFilter("all");
    setFromFilter("");
    setToFilter("");
    setAppliedFilters({});
  }

  if (!isSuperAdmin) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <p className="text-muted-foreground">Access denied.</p>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-auto">
      <div className="p-6 max-w-6xl mx-auto space-y-6">
        <div className="flex items-center gap-4">
          <Link href="/admin">
            <Button variant="ghost" size="sm" data-testid="button-back-admin">
              <ArrowLeft className="w-4 h-4 mr-2" />
              Admin
            </Button>
          </Link>
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <Shield className="w-6 h-6" />
              Audit Log
            </h1>
            <p className="text-muted-foreground text-sm">Track admin actions and account events</p>
          </div>
        </div>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Search className="w-4 h-4" />
              Filters
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="space-y-1">
                <Label className="text-xs">Actor ID / Email</Label>
                <Input
                  placeholder="User ID or email..."
                  value={actorFilter}
                  onChange={(e) => setActorFilter(e.target.value)}
                  data-testid="input-actor-filter"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Action</Label>
                <Select value={actionFilter} onValueChange={setActionFilter}>
                  <SelectTrigger data-testid="select-action-filter">
                    <SelectValue placeholder="All actions" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All actions</SelectItem>
                    {KNOWN_ACTIONS.map(a => (
                      <SelectItem key={a} value={a}>{ACTION_LABELS[a] || a}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">From date</Label>
                <Input
                  type="date"
                  value={fromFilter}
                  onChange={(e) => setFromFilter(e.target.value)}
                  data-testid="input-from-filter"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">To date</Label>
                <Input
                  type="date"
                  value={toFilter}
                  onChange={(e) => setToFilter(e.target.value)}
                  data-testid="input-to-filter"
                />
              </div>
            </div>
            <div className="flex gap-2 mt-4">
              <Button onClick={applyFilters} size="sm" data-testid="button-apply-filters">
                Apply Filters
              </Button>
              <Button onClick={clearFilters} size="sm" variant="outline" data-testid="button-clear-filters">
                Clear
              </Button>
              <Button onClick={() => refetch()} size="sm" variant="ghost" data-testid="button-refresh-audit">
                <RefreshCw className="w-4 h-4 mr-2" />
                Refresh
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">
              Events {logs ? `(${logs.length})` : ""}
            </CardTitle>
            <CardDescription>
              Most recent events first, up to 200 shown.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {isLoading ? (
              <div className="p-6 space-y-3">
                {[...Array(5)].map((_, i) => (
                  <Skeleton key={i} className="h-14 w-full" />
                ))}
              </div>
            ) : !logs || logs.length === 0 ? (
              <div className="p-12 text-center text-muted-foreground">
                No audit events found
              </div>
            ) : (
              <div className="divide-y">
                {logs.map((log) => (
                  <div key={log.id} className="flex items-start gap-4 p-4 hover:bg-muted/30 transition-colors" data-testid={`audit-log-entry-${log.id}`}>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={ACTION_VARIANT[log.action] ?? "outline"} className="text-xs">
                          {ACTION_LABELS[log.action] || log.action}
                        </Badge>
                        {log.action === "account_deletion_cancelled" && typeof log.details?.source === "string" && (
                          <Badge
                            variant="outline"
                            className="text-xs"
                            data-testid={`badge-cancel-source-${log.id}`}
                          >
                            via {log.details.source === "email_one_click"
                              ? "Email link"
                              : log.details.source === "in_app"
                                ? "Signed-in user"
                                : log.details.source}
                          </Badge>
                        )}
                        {log.resourceType && (
                          <span className="text-xs text-muted-foreground">
                            {log.resourceType}{log.resourceId ? `:${log.resourceId.slice(0, 8)}` : ""}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap gap-2 text-sm">
                        <span className="font-medium truncate max-w-[200px]" title={log.actorEmail ?? log.actorId}>
                          {log.actorName || log.actorEmail || log.actorId}
                        </span>
                        {log.ipAddress && (
                          <span className="text-muted-foreground text-xs font-mono">{log.ipAddress}</span>
                        )}
                      </div>
                      {log.details && Object.keys(log.details).length > 0 && (
                        <p className="text-xs text-muted-foreground mt-1">
                          {JSON.stringify(log.details)}
                        </p>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground whitespace-nowrap shrink-0">
                      {format(new Date(log.createdAt), "MMM d, yyyy HH:mm")}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
