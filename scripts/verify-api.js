const baseUrl = process.env.BASE_URL || "http://127.0.0.1:8787";

async function call(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    headers: { "content-type": "application/json" },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const text = await response.text();
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch { payload = text; }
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
  assert(health.ok === true && health.service.includes("Mobile"), "health should be mobile service");

  await expectBadRequest("/api/runs", { suiteId: "MS-NOT-FOUND", appId: "APP-001", trigger: "手动" });

  const project = await call("/api/projects", { method: "POST", body: { name: "验证移动项目", owner: "验证脚本", env: "staging", health: 92 } });
  assert(project.id && project.name === "验证移动项目", "project should be created");

  const device = await call("/api/devices", { method: "POST", body: { name: "验证 Android 设备", platform: "Android", osVersion: "14", model: "Verify Phone", udid: `verify-android-${Date.now()}` } });
  assert(device.id && device.runner === "UIAutomator2", "android device should be created");

  const app = await call("/api/apps", { method: "POST", body: { name: "验证 Android App", platform: "Android", packageType: "APK", packageName: "com.verify.app", version: "1.0.0", artifactUrl: "artifacts/apps/verify.apk" } });
  assert(app.id && app.packageType === "APK", "app build should be created");

  const testCase = await call("/api/cases", { method: "POST", body: { name: "验证移动登录用例", platform: "Android", module: "验证", priority: "P1", steps: "Install app\nLaunch app\nAssert home visible" } });
  assert(testCase.id && testCase.type === "MobileApp", "mobile case should be created");

  const flaky = await call(`/api/cases/${encodeURIComponent(testCase.id)}/flaky`, { method: "POST" });
  assert(flaky.status === "flaky", "mobile case should be marked flaky");

  const task = await call("/api/runs", { method: "POST", body: { suiteId: "MS-001", appId: app.id, deviceIds: [device.id], trigger: "验证脚本" } });
  assert(task.status === "running", "mobile task should be running");
  assert(task.deviceIds.includes(device.id), "task should lock selected device");

  let current = task;
  for (let index = 0; index < 10 && current.status === "running"; index += 1) {
    current = await call(`/api/runs/${encodeURIComponent(task.id)}/advance`, { method: "POST" });
  }
  assert(current.status === "passed", "verification mobile task should pass");
  assert(current.reportId, "task should have reportId");

  const report = await call(`/api/reports/${encodeURIComponent(current.reportId)}`);
  assert(report.runId === current.id, "report should reference runId");
  assert(Array.isArray(report.deviceResults) && report.deviceResults.length > 0, "report should include device results");
  assert(report.evidence && report.evidence.artifactsRoot, "report should include evidence root");

  const matrix = await call("/api/matrix");
  assert(Array.isArray(matrix) && matrix.some(item => item.deviceId === device.id), "matrix should include new device");

  const logs = await call(`/api/logs?runId=${encodeURIComponent(current.id)}`);
  assert(Array.isArray(logs) && logs.length > 0, "run logs should exist");

  const bootstrap = await call("/api/bootstrap");
  assert(bootstrap.stats && bootstrap.stats.availableDevices >= 1, "bootstrap should include mobile stats");
  assert(Array.isArray(bootstrap.devices) && Array.isArray(bootstrap.apps), "bootstrap should include devices and apps");

  console.log(JSON.stringify({
    ok: true,
    project: project.id,
    device: device.id,
    app: app.id,
    case: testCase.id,
    task: current.id,
    report: report.id,
    matrix: matrix.length,
    logs: logs.length
  }, null, 2));
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
