import type { FindingSeverity } from "@shared/schema";

export interface TestFinding {
  severity: FindingSeverity;
  category: string;
  title: string;
  detail: string;
  metric?: string;
}

interface TestCase {
  name: string;
  category: string;
  run: (baseUrl: string) => Promise<{ passed: boolean; detail: string; duration: number }>;
}

async function fetchWithTimeout(
  url: string,
  opts: RequestInit = {},
  timeout = 10000
): Promise<{ ok: boolean; status: number; text: string; duration: number }> {
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, { signal: controller.signal, ...opts });
    const text = await res.text().catch(() => "");
    clearTimeout(timer);
    return { ok: res.ok, status: res.status, text, duration: Date.now() - start };
  } catch (err: unknown) {
    clearTimeout(timer);
    const message = err instanceof Error ? err.message : "fetch failed";
    return { ok: false, status: 0, text: message, duration: Date.now() - start };
  }
}

const TEST_CASES: TestCase[] = [
  {
    name: "Landing page loads with HTML content",
    category: "page_load",
    run: async (baseUrl) => {
      const start = Date.now();
      const res = await fetchWithTimeout(`${baseUrl}/`, { headers: { Accept: "text/html" } });
      const hasHtml = res.text.includes("<!doctype html") || res.text.includes("<!DOCTYPE html") || res.text.includes("<html");
      const passed = res.ok && hasHtml;
      return {
        passed,
        detail: passed
          ? `Landing page loaded with HTML in ${res.duration}ms (HTTP ${res.status})`
          : `Landing page failed: HTTP ${res.status}, contains HTML: ${hasHtml}`,
        duration: Date.now() - start,
      };
    },
  },
  {
    name: "Auth page is accessible",
    category: "auth_flow",
    run: async (baseUrl) => {
      const start = Date.now();
      const res = await fetchWithTimeout(`${baseUrl}/auth`, { headers: { Accept: "text/html" } });
      const passed = res.ok;
      return {
        passed,
        detail: passed
          ? `Auth page accessible in ${res.duration}ms (HTTP ${res.status})`
          : `Auth page not accessible: HTTP ${res.status} in ${res.duration}ms`,
        duration: Date.now() - start,
      };
    },
  },
  {
    name: "Unauthenticated login returns 401",
    category: "auth_flow",
    run: async (baseUrl) => {
      const start = Date.now();
      const res = await fetchWithTimeout(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ email: "", password: "" }),
      });
      // 400 (validation) or 401 (auth failure) are valid rejections of bad credentials
      const passed = res.status === 400 || res.status === 401;
      return {
        passed,
        detail: passed
          ? `Login endpoint correctly rejects invalid credentials (HTTP ${res.status})`
          : `Login endpoint returned unexpected HTTP ${res.status} for invalid credentials`,
        duration: Date.now() - start,
      };
    },
  },
  {
    name: "Recordings API requires authentication",
    category: "auth_flow",
    run: async (baseUrl) => {
      const start = Date.now();
      const res = await fetchWithTimeout(`${baseUrl}/api/recordings`);
      const passed = res.status === 401 || res.status === 403;
      return {
        passed,
        detail: passed
          ? `Recordings API correctly enforces auth (HTTP ${res.status})`
          : `Recordings API should return 401/403 but returned HTTP ${res.status}`,
        duration: Date.now() - start,
      };
    },
  },
  {
    name: "Timeline route renders (requires auth redirect)",
    category: "page_load",
    run: async (baseUrl) => {
      const start = Date.now();
      const res = await fetchWithTimeout(`${baseUrl}/timeline`, { headers: { Accept: "text/html" } });
      // Without auth, SPA either serves the shell (200) or redirects to auth (302/200 with auth content)
      const passed = res.ok;
      return {
        passed,
        detail: passed
          ? `Timeline route served the SPA shell in ${res.duration}ms (HTTP ${res.status})`
          : `Timeline route failed: HTTP ${res.status} in ${res.duration}ms`,
        duration: Date.now() - start,
      };
    },
  },
  {
    name: "Case Studies API requires authentication",
    category: "auth_flow",
    run: async (baseUrl) => {
      const start = Date.now();
      const res = await fetchWithTimeout(`${baseUrl}/api/case-studies`);
      const passed = res.status === 401 || res.status === 403;
      return {
        passed,
        detail: passed
          ? `Case Studies API correctly enforces auth (HTTP ${res.status})`
          : `Case Studies API should return 401/403 but returned HTTP ${res.status}`,
        duration: Date.now() - start,
      };
    },
  },
  {
    name: "Subscription API requires authentication",
    category: "auth_flow",
    run: async (baseUrl) => {
      const start = Date.now();
      const res = await fetchWithTimeout(`${baseUrl}/api/subscription`);
      const passed = res.status === 401 || res.status === 403;
      return {
        passed,
        detail: passed
          ? `Subscription API correctly enforces auth (HTTP ${res.status})`
          : `Subscription API should return 401/403 but returned HTTP ${res.status}`,
        duration: Date.now() - start,
      };
    },
  },
  {
    name: "Branding API returns valid JSON (public endpoint)",
    category: "api",
    run: async (baseUrl) => {
      const start = Date.now();
      const res = await fetchWithTimeout(`${baseUrl}/api/branding`, {
        headers: { Accept: "application/json" },
      });
      let isValidJson = false;
      let hasExpectedFields = false;
      try {
        const obj = JSON.parse(res.text);
        isValidJson = typeof obj === "object" && obj !== null;
        hasExpectedFields = isValidJson && "appName" in obj && "primaryColor" in obj;
      } catch {}
      const passed = res.ok && hasExpectedFields;
      return {
        passed,
        detail: passed
          ? `Branding API returned valid JSON with expected fields in ${res.duration}ms`
          : `Branding API issue: HTTP ${res.status}, valid JSON: ${isValidJson}, expected fields: ${hasExpectedFields}`,
        duration: Date.now() - start,
      };
    },
  },
  {
    name: "Recording creation requires authentication",
    category: "recording",
    run: async (baseUrl) => {
      const start = Date.now();
      const res = await fetchWithTimeout(`${baseUrl}/api/recordings`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ title: "Test", audioData: "base64data" }),
      });
      const passed = res.status === 401 || res.status === 403;
      return {
        passed,
        detail: passed
          ? `Recording creation correctly enforces auth (HTTP ${res.status})`
          : `Recording creation should return 401/403 but returned HTTP ${res.status}`,
        duration: Date.now() - start,
      };
    },
  },
  {
    name: "Unknown API route returns 404",
    category: "error_handling",
    run: async (baseUrl) => {
      const start = Date.now();
      const res = await fetchWithTimeout(`${baseUrl}/api/nonexistent-endpoint-xyz-test-abc`);
      const passed = res.status === 404;
      return {
        passed,
        detail: passed
          ? `404 handler works correctly (HTTP ${res.status})`
          : `Expected 404 for unknown endpoint, got HTTP ${res.status}`,
        duration: Date.now() - start,
      };
    },
  },
];

export async function runTestingAgent(baseUrl: string): Promise<{ findings: TestFinding[]; summary: string }> {
  const findings: TestFinding[] = [];
  let passCount = 0;
  let failCount = 0;

  for (const testCase of TEST_CASES) {
    try {
      const result = await testCase.run(baseUrl);
      findings.push({
        severity: result.passed ? "pass" : "fail",
        category: testCase.category,
        title: testCase.name,
        detail: result.detail,
        metric: `${result.duration}ms`,
      });
      if (result.passed) passCount++;
      else failCount++;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Unknown error";
      findings.push({
        severity: "fail",
        category: testCase.category,
        title: testCase.name,
        detail: `Test threw an exception: ${message}`,
      });
      failCount++;
    }
  }

  const summary = `Ran ${TEST_CASES.length} tests: ${passCount} passed, ${failCount} failed`;
  return { findings, summary };
}
