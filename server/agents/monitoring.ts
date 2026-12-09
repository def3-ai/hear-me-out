import http from "http";
import https from "https";
import type { FindingSeverity } from "@shared/schema";
import { storage } from "../storage";

export interface MonitoringFinding {
  severity: FindingSeverity;
  category: string;
  title: string;
  detail: string;
  metric: string;
}

interface PublicEndpoint {
  path: string;
  method: string;
  name: string;
  requiresAuth: false;
}

interface InternalCheck {
  name: string;
  requiresAuth: true;
  check: () => Promise<void>;
}

type EndpointSpec = PublicEndpoint | InternalCheck;

async function pingPublicEndpoint(
  baseUrl: string,
  path: string,
  method: string
): Promise<{ status: number; duration: number; error?: string }> {
  return new Promise((resolve) => {
    const start = Date.now();
    const url = new URL(path, baseUrl);
    const lib = url.protocol === "https:" ? https : http;

    const req = lib.request(
      {
        hostname: url.hostname,
        port: url.port || (url.protocol === "https:" ? 443 : 80),
        path: url.pathname + url.search,
        method,
        timeout: 10000,
        headers: {
          Accept: "application/json",
          "X-Agent-Check": "monitoring",
        },
      },
      (res) => {
        res.resume();
        res.on("end", () => {
          resolve({ status: res.statusCode || 0, duration: Date.now() - start });
        });
      }
    );

    req.on("timeout", () => {
      req.destroy();
      resolve({ status: 0, duration: Date.now() - start, error: "Request timed out after 10s" });
    });

    req.on("error", (err) => {
      resolve({ status: 0, duration: Date.now() - start, error: err.message });
    });

    req.end();
  });
}

// Direct internal checks bypass HTTP and call the storage/service layer directly
// This is the "direct internal calls" approach specified in the task
const INTERNAL_CHECKS: { name: string; category: string; check: () => Promise<void> }[] = [
  {
    name: "Recordings data layer",
    category: "data_layer",
    check: async () => {
      // Test storage is accessible by fetching recordings for a sentinel user (empty result expected)
      await storage.getRecordingsByOwner("__agent_monitor_probe__");
    },
  },
  {
    name: "Subscription data layer",
    category: "data_layer",
    check: async () => {
      await storage.getSubscription("__agent_monitor_probe__");
    },
  },
  {
    name: "Case Studies data layer",
    category: "data_layer",
    check: async () => {
      await storage.getCaseStudiesByOwner("__agent_monitor_probe__");
    },
  },
  {
    name: "Branding data layer",
    category: "data_layer",
    check: async () => {
      await storage.getBranding();
    },
  },
  {
    name: "Auth user data layer",
    category: "data_layer",
    check: async () => {
      await storage.getUserById("__agent_monitor_probe__");
    },
  },
];

// Public endpoints to test via HTTP (no auth required)
const PUBLIC_HTTP_ENDPOINTS: { path: string; method: string; name: string }[] = [
  { path: "/api/branding", method: "GET", name: "Branding API (public HTTP)" },
];

export async function runMonitoringAgent(baseUrl: string): Promise<{ findings: MonitoringFinding[]; summary: string }> {
  const findings: MonitoringFinding[] = [];
  let slowCount = 0;
  let errorCount = 0;
  let okCount = 0;

  // 1. Check public HTTP endpoints
  for (const endpoint of PUBLIC_HTTP_ENDPOINTS) {
    const result = await pingPublicEndpoint(baseUrl, endpoint.path, endpoint.method);

    if (result.error || result.status === 0) {
      errorCount++;
      findings.push({
        severity: "critical",
        category: "availability",
        title: `${endpoint.name} is unreachable`,
        detail: result.error || "No response received",
        metric: `${result.duration}ms`,
      });
    } else if (result.status >= 500) {
      errorCount++;
      findings.push({
        severity: "critical",
        category: "http_error",
        title: `${endpoint.name} returned ${result.status}`,
        detail: `${endpoint.method} ${endpoint.path} responded with HTTP ${result.status} in ${result.duration}ms`,
        metric: `${result.duration}ms`,
      });
    } else if (result.status >= 400) {
      errorCount++;
      findings.push({
        severity: "warning",
        category: "http_error",
        title: `${endpoint.name} returned ${result.status}`,
        detail: `${endpoint.method} ${endpoint.path} responded with HTTP ${result.status} in ${result.duration}ms`,
        metric: `${result.duration}ms`,
      });
    } else if (result.duration > 1000) {
      slowCount++;
      findings.push({
        severity: result.duration > 3000 ? "critical" : "warning",
        category: "performance",
        title: `${endpoint.name} is slow`,
        detail: `${endpoint.method} ${endpoint.path} took ${result.duration}ms (threshold: 1000ms)`,
        metric: `${result.duration}ms`,
      });
    } else {
      okCount++;
      findings.push({
        severity: "info",
        category: "performance",
        title: `${endpoint.name} is healthy`,
        detail: `${endpoint.method} ${endpoint.path} responded with HTTP ${result.status} in ${result.duration}ms`,
        metric: `${result.duration}ms`,
      });
    }
  }

  // 2. Check protected data layers via direct internal calls (bypassing HTTP auth)
  for (const check of INTERNAL_CHECKS) {
    const start = Date.now();
    try {
      await check.check();
      const duration = Date.now() - start;

      if (duration > 1000) {
        slowCount++;
        findings.push({
          severity: duration > 3000 ? "critical" : "warning",
          category: "performance",
          title: `${check.name} is slow`,
          detail: `Internal call to ${check.name} took ${duration}ms (threshold: 1000ms)`,
          metric: `${duration}ms`,
        });
      } else {
        okCount++;
        findings.push({
          severity: "info",
          category: check.category,
          title: `${check.name} is healthy`,
          detail: `Internal data layer call completed in ${duration}ms`,
          metric: `${duration}ms`,
        });
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      errorCount++;
      findings.push({
        severity: "critical",
        category: check.category,
        title: `${check.name} failed`,
        detail: `Internal data layer call threw an error: ${message}`,
        metric: `${Date.now() - start}ms`,
      });
    }
  }

  const total = PUBLIC_HTTP_ENDPOINTS.length + INTERNAL_CHECKS.length;
  const summary = `Checked ${total} endpoints/services: ${okCount} healthy, ${slowCount} slow, ${errorCount} errors`;
  return { findings, summary };
}
