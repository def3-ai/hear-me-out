import { useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { Link } from "wouter";
import {
  ArrowLeft,
  Activity,
  Code,
  TestTube,
  Play,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Info,
  RefreshCw,
  Clock,
  Calendar,
} from "lucide-react";
import { format, formatDistanceToNow } from "date-fns";

type AgentType = "monitoring" | "code_quality" | "testing";
type AgentStatus = "running" | "success" | "failed";
type Severity = "critical" | "warning" | "info" | "pass" | "fail";

interface AgentFinding {
  id: number;
  runId: number;
  severity: Severity;
  category: string;
  title: string;
  detail: string | null;
  metric: string | null;
}

interface AgentRun {
  id: number;
  agentType: AgentType;
  status: AgentStatus;
  startedAt: string;
  completedAt: string | null;
  summary: string | null;
  findings: AgentFinding[];
}

interface AgentSummary {
  monitoring: (AgentRun) | null;
  codeQuality: (AgentRun) | null;
  testing: (AgentRun) | null;
}

function SeverityBadge({ severity }: { severity: Severity }) {
  const config: Record<Severity, { label: string; variant: "destructive" | "secondary" | "default" | "outline"; icon: React.ReactNode }> = {
    critical: { label: "Critical", variant: "destructive", icon: <XCircle className="w-3 h-3" /> },
    warning: { label: "Warning", variant: "secondary", icon: <AlertTriangle className="w-3 h-3" /> },
    info: { label: "Info", variant: "outline", icon: <Info className="w-3 h-3" /> },
    pass: { label: "Pass", variant: "default", icon: <CheckCircle2 className="w-3 h-3" /> },
    fail: { label: "Fail", variant: "destructive", icon: <XCircle className="w-3 h-3" /> },
  };
  const { label, variant, icon } = config[severity] || config.info;
  return (
    <Badge variant={variant} className="flex items-center gap-1 text-xs">
      {icon}
      {label}
    </Badge>
  );
}

function StatusBadge({ status }: { status: AgentStatus }) {
  const config: Record<AgentStatus, { label: string; className: string }> = {
    running: { label: "Running", className: "bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-200" },
    success: { label: "Success", className: "bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-200" },
    failed: { label: "Failed", className: "bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-200" },
  };
  const { label, className } = config[status] || config.running;
  return (
    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${className}`}>
      {label}
    </span>
  );
}

function FindingsTable({ findings }: { findings: AgentFinding[] }) {
  if (findings.length === 0) {
    return <p className="text-sm text-muted-foreground py-4 text-center">No findings recorded</p>;
  }

  const order: Severity[] = ["critical", "fail", "warning", "info", "pass"];
  const sorted = [...findings].sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));

  return (
    <div className="space-y-2 mt-3">
      {sorted.map((finding) => (
        <div
          key={finding.id}
          className="flex items-start gap-3 p-3 rounded-lg border bg-muted/30"
          data-testid={`finding-row-${finding.id}`}
        >
          <div className="flex-shrink-0 mt-0.5">
            <SeverityBadge severity={finding.severity} />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium leading-tight">{finding.title}</p>
            {finding.detail && (
              <p className="text-xs text-muted-foreground mt-1 leading-relaxed">{finding.detail}</p>
            )}
            <div className="flex items-center gap-2 mt-1.5">
              <span className="text-xs text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                {finding.category}
              </span>
              {finding.metric && (
                <span className="text-xs text-muted-foreground">{finding.metric}</span>
              )}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function AgentCard({
  agentType,
  icon,
  label,
  description,
  run,
  isExpanded,
  onToggle,
}: {
  agentType: AgentType;
  icon: React.ReactNode;
  label: string;
  description: string;
  run: AgentRun | null | undefined;
  isExpanded: boolean;
  onToggle: () => void;
}) {
  const criticalCount = run?.findings.filter((f) => f.severity === "critical" || f.severity === "fail").length ?? 0;
  const warningCount = run?.findings.filter((f) => f.severity === "warning").length ?? 0;
  const passCount = run?.findings.filter((f) => f.severity === "pass" || f.severity === "info").length ?? 0;

  return (
    <Card data-testid={`card-agent-${agentType}`}>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center text-primary">
              {icon}
            </div>
            <div>
              <CardTitle className="text-base" data-testid={`text-agent-name-${agentType}`}>{label}</CardTitle>
              <CardDescription className="text-xs">{description}</CardDescription>
            </div>
          </div>
          {run && <StatusBadge status={run.status} />}
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
        {!run ? (
          <p className="text-sm text-muted-foreground" data-testid={`text-no-run-${agentType}`}>
            No runs yet. Click "Run Now" to start.
          </p>
        ) : (
          <>
            {run.summary && (
              <p className="text-sm" data-testid={`text-summary-${agentType}`}>{run.summary}</p>
            )}

            <div className="flex items-center gap-4 text-xs text-muted-foreground">
              <span className="flex items-center gap-1">
                <Calendar className="w-3 h-3" />
                {formatDistanceToNow(new Date(run.startedAt), { addSuffix: true })}
              </span>
              {run.completedAt && (
                <span className="flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  {Math.round((new Date(run.completedAt).getTime() - new Date(run.startedAt).getTime()) / 1000)}s
                </span>
              )}
            </div>

            <div className="flex gap-2">
              {criticalCount > 0 && (
                <Badge variant="destructive" className="text-xs">
                  {criticalCount} critical/fail
                </Badge>
              )}
              {warningCount > 0 && (
                <Badge variant="secondary" className="text-xs">
                  {warningCount} warnings
                </Badge>
              )}
              {passCount > 0 && (
                <Badge variant="outline" className="text-xs">
                  {passCount} ok
                </Badge>
              )}
            </div>

            <Button
              variant="ghost"
              size="sm"
              className="w-full justify-between text-xs"
              onClick={onToggle}
              data-testid={`button-toggle-findings-${agentType}`}
            >
              {isExpanded ? "Hide" : "Show"} findings ({run.findings.length})
              {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </Button>

            {isExpanded && <FindingsTable findings={run.findings} />}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function NextRunInfo() {
  const now = new Date();
  const next = new Date();
  next.setUTCHours(11, 0, 0, 0);
  if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
  return (
    <span className="text-sm text-muted-foreground">
      Next scheduled run: {format(next, "MMM d, yyyy 'at' h:mm a 'UTC'")} (6am EST)
    </span>
  );
}

export default function AgentDashboard() {
  const { isAuthenticated, isSuperAdmin } = useAuth();
  const { toast } = useToast();
  const [expandedAgents, setExpandedAgents] = useState<Set<AgentType>>(new Set());
  const [isRunning, setIsRunning] = useState(false);

  const { data: summary, isLoading: summaryLoading } = useQuery<AgentSummary>({
    queryKey: ["/api/admin/agents/summary"],
    refetchInterval: isRunning ? 3000 : false,
  });

  const runMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/agents/run");
      return res.json();
    },
    onSuccess: () => {
      setIsRunning(true);
      toast({ title: "Agents started", description: "All three agents are now running in the background." });
      setTimeout(() => {
        setIsRunning(false);
        queryClient.invalidateQueries({ queryKey: ["/api/admin/agents/summary"] });
        queryClient.invalidateQueries({ queryKey: ["/api/admin/agents/runs"] });
      }, 60000);
    },
    onError: () => {
      toast({ title: "Error", description: "Failed to start agent run.", variant: "destructive" });
    },
  });

  const toggleAgent = (agentType: AgentType) => {
    setExpandedAgents((prev) => {
      const next = new Set(prev);
      if (next.has(agentType)) next.delete(agentType);
      else next.add(agentType);
      return next;
    });
  };

  if (!isAuthenticated) {
    return (
      <div className="flex items-center justify-center min-h-screen p-4">
        <Card className="w-full max-w-md">
          <CardContent className="pt-6 text-center">
            <p className="text-muted-foreground">Please log in to access the agent dashboard.</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!isSuperAdmin) {
    return (
      <div className="flex items-center justify-center min-h-screen p-4">
        <Card className="w-full max-w-md">
          <CardContent className="pt-6 text-center space-y-4">
            <h2 className="text-xl font-bold text-destructive" data-testid="text-access-denied">Access Denied</h2>
            <p className="text-muted-foreground">You do not have permission to access this area. Super admin privileges are required.</p>
            <Link href="/profile">
              <Button variant="outline" data-testid="button-go-profile">Go to Profile</Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  const agents: { agentType: AgentType; icon: React.ReactNode; label: string; description: string; run: AgentRun | null | undefined }[] = [
    {
      agentType: "monitoring",
      icon: <Activity className="w-5 h-5" />,
      label: "Monitoring Agent",
      description: "Pings key API endpoints and measures response time",
      run: summary?.monitoring,
    },
    {
      agentType: "code_quality",
      icon: <Code className="w-5 h-5" />,
      label: "AI Code Quality Agent",
      description: "Analyzes source files for bugs, security issues, and performance",
      run: summary?.codeQuality,
    },
    {
      agentType: "testing",
      icon: <TestTube className="w-5 h-5" />,
      label: "Automated Testing Agent",
      description: "Runs HTTP-based tests covering core user flows",
      run: summary?.testing,
    },
  ];

  return (
    <div className="min-h-screen bg-background p-4 pb-20">
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="flex items-center gap-3">
          <Link href="/profile">
            <Button variant="ghost" size="icon" data-testid="button-back">
              <ArrowLeft className="w-5 h-5" />
            </Button>
          </Link>
          <div className="flex-1">
            <h1 className="text-2xl font-bold" data-testid="text-page-title">Agent Dashboard</h1>
            <p className="text-sm text-muted-foreground">Autonomous daily performance monitoring</p>
          </div>
        </div>

        <Card>
          <CardContent className="pt-4 pb-4">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div>
                <NextRunInfo />
                {isRunning && (
                  <p className="text-sm text-blue-600 dark:text-blue-400 mt-1 flex items-center gap-1">
                    <RefreshCw className="w-3 h-3 animate-spin" />
                    Agents are running...
                  </p>
                )}
              </div>
              <Button
                onClick={() => runMutation.mutate()}
                disabled={runMutation.isPending || isRunning}
                data-testid="button-run-now"
                className="flex-shrink-0"
              >
                <Play className="w-4 h-4 mr-2" />
                {runMutation.isPending ? "Starting..." : "Run Now"}
              </Button>
            </div>
          </CardContent>
        </Card>

        {summaryLoading ? (
          <div className="space-y-4">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-48 w-full" />
            ))}
          </div>
        ) : (
          <div className="space-y-4">
            {agents.map(({ agentType, icon, label, description, run }) => (
              <AgentCard
                key={agentType}
                agentType={agentType}
                icon={icon}
                label={label}
                description={description}
                run={run}
                isExpanded={expandedAgents.has(agentType)}
                onToggle={() => toggleAgent(agentType)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
