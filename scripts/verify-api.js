const baseUrl = process.env.BASE_URL || "http://127.0.0.1:8787";

async function call(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    headers: { "content-type": "application/json" },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const text = await response.text();
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = text;
  }
  if (!response.ok) {
    const message = typeof payload === "object" && payload ? payload.message : text;
    throw new Error(`${options.method || "GET"} ${path} failed: ${response.status} ${message}`);
  }
  return payload;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function expectBadRequest(path, body) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  assert(response.status === 400, `${path} should return 400, got ${response.status}`);
}

async function main() {
  const health = await call("/api/health");
  assert(health.ok === true, "health should be ok");

  await expectBadRequest("/api/runs", { suiteId: "S-NOT-FOUND", env: "staging", trigger: "手动" });

  const project = await call("/api/projects", { method: "POST", body: { name: "验证项目", owner: "验证脚本", env: "test", health: 91 } });
  assert(project.id && project.name === "验证项目", "project should be created");

  const testCase = await call("/api/cases", { method: "POST", body: { name: "验证 API 用例", type: "API", module: "验证", priority: "P1", steps: "GET /api/health\nAssert ok = true" } });
  assert(testCase.id && testCase.type === "API", "case should be created");

  const env = await call("/api/envs", { method: "POST", body: { name: "验证环境", baseUrl: "https://verify.example.local", vars: 3, secrets: 1 } });
  assert(env.id && env.status === "可用", "env should be created");

  const flaky = await call(`/api/cases/${encodeURIComponent(testCase.id)}/flaky`, { method: "POST" });
  assert(flaky.status === "flaky", "case should be marked flaky");

  const task = await call("/api/runs", { method: "POST", body: { suiteId: "S-001", env: "staging", trigger: "验证脚本" } });
  assert(task.status === "running", "task should be running");

  let current = task;
  for (let index = 0; index < 8 && current.status === "running"; index += 1) {
    current = await call(`/api/runs/${encodeURIComponent(task.id)}/advance`, { method: "POST" });
  }
  assert(current.status !== "running", "task should finish");
  assert(current.reportId, "task should have reportId");

  const report = await call(`/api/reports/${encodeURIComponent(current.reportId)}`);
  assert(report.runId === current.id, "report should reference runId");
  assert(Array.isArray(report.failedCases), "report should include failedCases array");

  const logs = await call(`/api/logs?runId=${encodeURIComponent(current.id)}`);
  assert(Array.isArray(logs) && logs.length > 0, "run logs should exist");

  const bootstrap = await call("/api/bootstrap");
  assert(bootstrap.stats && typeof bootstrap.stats.passRate === "number", "bootstrap should include stats");

  console.log(JSON.stringify({
    ok: true,
    project: project.id,
    case: testCase.id,
    env: env.id,
    task: current.id,
    report: report.id,
    logs: logs.length
  }, null, 2));
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
