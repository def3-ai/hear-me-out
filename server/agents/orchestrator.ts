import { storage } from "../storage";
import { runMonitoringAgent } from "./monitoring";
import { runCodeQualityAgent } from "./codeQuality";
import { runTestingAgent } from "./testing";
import type { InsertAgentFinding, FindingSeverity } from "@shared/schema";

export interface OrchestratorResult {
  monitoring: { runId: number; summary: string; findingCount: number };
  codeQuality: { runId: number; summary: string; findingCount: number };
  testing: { runId: number; summary: string; findingCount: number };
  totalDuration: number;
}

function getBaseUrl(): string {
  const port = process.env.PORT || "5000";
  return `http://localhost:${port}`;
}

function mapFinding(
  runId: number,
  f: { severity: FindingSeverity; category: string; title: string; detail: string; metric?: string }
): InsertAgentFinding {
  return {
    runId,
    severity: f.severity,
    category: f.category,
    title: f.title,
    detail: f.detail,
    metric: f.metric,
  };
}

async function runWithPersistence<T extends { findings: Array<{ severity: FindingSeverity; category: string; title: string; detail: string; metric?: string }>; summary: string }>(
  agentName: string,
  runId: number,
  agentFn: () => Promise<T>
): Promise<{ summary: string; findingCount: number }> {
  try {
    const res = await agentFn();
    const findings: InsertAgentFinding[] = res.findings.map((f) => mapFinding(runId, f));
    await storage.bulkInsertFindings(findings);
    await storage.updateAgentRun(runId, {
      status: "success",
      completedAt: new Date(),
      summary: res.summary,
    });
    return { summary: res.summary, findingCount: findings.length };
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : String(err);
    console.error(`[Orchestrator] ${agentName} failed:`, errMsg);
    await storage.updateAgentRun(runId, {
      status: "failed",
      completedAt: new Date(),
      summary: `Agent failed: ${errMsg}`,
    });
    return { summary: `Failed: ${errMsg}`, findingCount: 0 };
  }
}

export async function runAllAgents(): Promise<OrchestratorResult> {
  const start = Date.now();
  const baseUrl = getBaseUrl();

  console.log("[Orchestrator] Starting all agents in sequence...");

  // Create all run records upfront
  const monRun = await storage.createAgentRun({ agentType: "monitoring", status: "running" });
  const cqRun = await storage.createAgentRun({ agentType: "code_quality", status: "running" });
  const testRun = await storage.createAgentRun({ agentType: "testing", status: "running" });

  // Run agents sequentially as specified in the task
  const monFinal = await runWithPersistence("Monitoring", monRun.id, () => runMonitoringAgent(baseUrl));
  console.log(`[Orchestrator] Monitoring done: ${monFinal.summary}`);

  const cqFinal = await runWithPersistence("Code Quality", cqRun.id, () => runCodeQualityAgent());
  console.log(`[Orchestrator] Code Quality done: ${cqFinal.summary}`);

  const testFinal = await runWithPersistence("Testing", testRun.id, () => runTestingAgent(baseUrl));
  console.log(`[Orchestrator] Testing done: ${testFinal.summary}`);

  const totalDuration = Date.now() - start;
  console.log(`[Orchestrator] All agents completed in ${totalDuration}ms`);

  return {
    monitoring: { runId: monRun.id, ...monFinal },
    codeQuality: { runId: cqRun.id, ...cqFinal },
    testing: { runId: testRun.id, ...testFinal },
    totalDuration,
  };
}
