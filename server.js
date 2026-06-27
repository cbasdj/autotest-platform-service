import { createServer } from "node:http";
import { readFile, writeFile, rename } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.join(__dirname, "public");
const dbPath = path.join(__dirname, "data", "db.json");
const port = Number(process.env.PORT || 8787);
const bodyLimitBytes = 256 * 1024;
let writeQueue = Promise.resolve();

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

const runStages = [
  { progress: 10, stage: "锁定移动设备", level: "info", message: "按平台、OS、状态和设备过滤条件锁定 Android/iOS 设备。" },
  { progress: 24, stage: "安装 App 构建包", level: "info", message: "下发 APK/IPA，执行安装、签名和包名校验。" },
  { progress: 38, stage: "启动 Appium 会话", level: "info", message: "创建 UIAutomator2/XCUITest 会话并注入 desired capabilities。" },
  { progress: 56, stage: "执行移动用例", level: "info", message: "执行点击、输入、权限弹窗、弱网和断言步骤。" },
  { progress: 74, stage: "采集真机证据", level: "info", message: "采集截图、录屏、Appium log、device log 和 crash log。" },
  { progress: 90, stage: "汇总兼容性矩阵", level: "info", message: "按设备、系统版本、App 版本聚合执行结果。" },
  { progress: 100, stage: "移动质量门禁完成", level: "info", message: "按 P0、Crash、安装失败和设备通过率执行门禁决策。" }
];

class HttpError extends Error {
  constructor(statusCode, code, message, details = undefined) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  res.end(JSON.stringify(payload, null, 2));
}

function sendText(res, statusCode, text) {
  res.writeHead(statusCode, { "content-type": "text/plain; charset=utf-8" });
  res.end(text);
}

function sendError(res, error) {
  const statusCode = error instanceof HttpError ? error.statusCode : 500;
  const payload = {
    error: error instanceof HttpError ? error.code : "INTERNAL_ERROR",
    message: error instanceof HttpError ? error.message : "服务内部错误",
    requestId: crypto.randomUUID()
  };
  if (error instanceof HttpError && error.details) payload.details = error.details;
  sendJson(res, statusCode, payload);
}

async function readDb() {
  const content = await readFile(dbPath, "utf8");
  const db = JSON.parse(content);
  normalizeDb(db);
  return db;
}

async function writeDbAtomic(db) {
  normalizeDb(db);
  const tempPath = `${dbPath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(db, null, 2)}\n`, "utf8");
  await rename(tempPath, dbPath);
}

function withWriteLock(mutator) {
  const next = writeQueue.then(async () => {
    const db = await readDb();
    const result = await mutator(db);
    db.meta.updatedAt = new Date().toISOString();
    await writeDbAtomic(db);
    return result;
  });
  writeQueue = next.catch(() => undefined);
  return next;
}

function normalizeDb(db) {
  db.projects ||= [];
  db.devices ||= [];
  db.apps ||= [];
  db.cases ||= [];
  db.suites ||= [];
  db.tasks ||= [];
  db.reports ||= [];
  db.integrations ||= [];
  db.logs ||= [];
  db.logs = db.logs.map(log => typeof log === "string" ? createLog("info", log) : log);
  db.meta ||= { product: "Mobile App Test Hub" };
  db.meta.updatedAt ||= new Date().toISOString();
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > bodyLimitBytes) throw new HttpError(413, "BODY_TOO_LARGE", "请求体超过 256KB 限制");
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, "INVALID_JSON", "请求体不是合法 JSON");
  }
}

function nowLabel() {
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  }).format(new Date());
}

function createLog(level, message, context = {}) {
  return { id: crypto.randomUUID(), time: new Date().toISOString(), level, message, ...context };
}

function addLog(db, level, message, context = {}) {
  db.logs.push(createLog(level, message, context));
  db.logs = db.logs.slice(-500);
}

function nextId(prefix, collection, start = 1) {
  const max = collection.reduce((current, item) => {
    const match = String(item.id || "").match(new RegExp(`^${prefix}-(\\d+)$`));
    return match ? Math.max(current, Number(match[1])) : current;
  }, start - 1);
  return `${prefix}-${String(max + 1).padStart(3, "0")}`;
}

function nextProjectId(collection) {
  const max = collection.reduce((current, item) => {
    const match = String(item.id || "").match(/^P-(\d+)$/);
    return match ? Math.max(current, Number(match[1])) : current;
  }, 1000);
  return `P-${max + 1}`;
}

function createRunId(collection) {
  const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const max = collection.reduce((current, item) => {
    const match = String(item.id || "").match(new RegExp(`^R-${day}-(\\d+)$`));
    return match ? Math.max(current, Number(match[1])) : current;
  }, 0);
  return `R-${day}-${String(max + 1).padStart(3, "0")}`;
}

function getStats(db) {
  const totalPass = db.tasks.reduce((sum, task) => sum + Number(task.pass || 0), 0);
  const totalFail = db.tasks.reduce((sum, task) => sum + Number(task.fail || 0), 0);
  const passRate = Math.round((totalPass / Math.max(1, totalPass + totalFail)) * 100);
  const flaky = db.cases.filter(testCase => testCase.status === "flaky").length;
  const blocked = db.reports.filter(report => report.gate === "阻断").length;
  const running = db.tasks.filter(task => task.status === "running").length;
  const availableDevices = db.devices.filter(device => device.status === "available").length;
  const androidDevices = db.devices.filter(device => device.platform === "Android").length;
  const iosDevices = db.devices.filter(device => device.platform === "iOS").length;
  return { totalPass, totalFail, passRate, flaky, blocked, running, availableDevices, androidDevices, iosDevices, appBuilds: db.apps.length };
}

function getCompatibilityMatrix(db) {
  return db.devices.map(device => {
    const relatedTasks = db.tasks.filter(task => Array.isArray(task.deviceIds) && task.deviceIds.includes(device.id));
    const pass = relatedTasks.reduce((sum, task) => sum + Number(task.pass || 0), 0);
    const fail = relatedTasks.reduce((sum, task) => sum + Number(task.fail || 0), 0);
    return {
      deviceId: device.id,
      deviceName: device.name,
      platform: device.platform,
      osVersion: device.osVersion,
      model: device.model,
      status: device.status,
      pass,
      fail,
      passRate: Math.round((pass / Math.max(1, pass + fail)) * 100),
      lastRun: relatedTasks[0]?.id || null
    };
  });
}

function assertString(value, field, { min = 1, max = 120 } = {}) {
  if (typeof value !== "string" || value.trim().length < min || value.trim().length > max) {
    throw new HttpError(400, "VALIDATION_ERROR", `${field} 长度需在 ${min}-${max} 个字符之间`);
  }
  return value.trim();
}

function assertEnum(value, field, options) {
  if (!options.includes(value)) throw new HttpError(400, "VALIDATION_ERROR", `${field} 必须是 ${options.join("/")} 之一`);
  return value;
}

function assertNumber(value, field, { min = 0, max = 100 } = {}) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) {
    throw new HttpError(400, "VALIDATION_ERROR", `${field} 必须是 ${min}-${max} 之间的数字`);
  }
  return number;
}

function assertArray(value, field, { optional = false } = {}) {
  if (value === undefined && optional) return [];
  if (!Array.isArray(value)) throw new HttpError(400, "VALIDATION_ERROR", `${field} 必须是数组`);
  return value;
}

function createRunTask(db, payload) {
  const suiteId = assertString(payload.suiteId || "MS-001", "suiteId", { max: 40 });
  const suite = db.suites.find(item => item.id === suiteId);
  if (!suite) throw new HttpError(400, "SUITE_NOT_FOUND", `移动测试套件不存在：${suiteId}`);
  const appId = assertString(payload.appId || db.apps[0]?.id, "appId", { max: 40 });
  const app = db.apps.find(item => item.id === appId);
  if (!app) throw new HttpError(400, "APP_NOT_FOUND", `App 构建包不存在：${appId}`);
  const trigger = assertEnum(payload.trigger || "手动", "trigger", ["手动", "定时", "Webhook", "CI/CD", "验证脚本"]);
  const selectedDevices = selectDevices(db, suite, payload.deviceIds);
  if (selectedDevices.length === 0) throw new HttpError(400, "NO_DEVICE_AVAILABLE", "没有可用设备匹配当前套件");
  const suiteCases = selectSuiteCases(db, suite);
  const task = {
    id: createRunId(db.tasks),
    name: payload.name ? assertString(payload.name, "name", { max: 80 }) : suite.name,
    suite: suite.id,
    appId: app.id,
    appVersion: app.version,
    packageName: app.packageName,
    deviceIds: selectedDevices.map(device => device.id),
    status: "running",
    pass: 0,
    fail: 0,
    duration: "执行中",
    trigger,
    progress: 0,
    stage: "任务已入队",
    runner: "Appium Grid",
    gatePolicy: payload.gatePolicy || "P0 失败、Crash、安装失败或设备通过率低于 90% 阻断",
    caseSnapshot: suiteCases.map(item => ({ id: item.id, name: item.name, type: item.type, platform: item.platform, priority: item.priority, module: item.module })),
    deviceSnapshot: selectedDevices.map(device => ({ id: device.id, name: device.name, platform: device.platform, osVersion: device.osVersion, model: device.model, runner: device.runner })),
    stepResults: [],
    version: 0,
    reportId: null,
    startedAt: nowLabel(),
    updatedAt: nowLabel()
  };
  selectedDevices.forEach(device => {
    device.status = "busy";
    device.lockedBy = task.id;
  });
  db.tasks.unshift(task);
  addLog(db, "info", `${task.name} 已入队，App ${app.name} ${app.version}，设备 ${selectedDevices.map(device => device.name).join("、")}。`, { runId: task.id, appId: app.id });
  return task;
}

function selectDevices(db, suite, requestedIds = undefined) {
  const requested = assertArray(requestedIds, "deviceIds", { optional: true });
  if (requested.length > 0) {
    return requested.map(id => {
      const device = db.devices.find(item => item.id === id);
      if (!device) throw new HttpError(400, "DEVICE_NOT_FOUND", `设备不存在：${id}`);
      if (device.status !== "available") throw new HttpError(409, "DEVICE_NOT_AVAILABLE", `设备不可用：${id}`);
      return device;
    });
  }
  const platforms = suite.platforms || ["Android", "iOS"];
  const selected = [];
  for (const platform of platforms) {
    const device = db.devices.find(item => item.platform === platform && item.status === "available");
    if (device) selected.push(device);
  }
  return selected;
}

function selectSuiteCases(db, suite) {
  const platforms = suite.platforms || ["Android", "iOS"];
  return db.cases.filter(item => item.platform === "Both" || platforms.includes(item.platform)).slice(0, 12);
}

function advanceTask(db, task) {
  if (task.status !== "running") return task;
  const nextStage = runStages.find(stage => Number(stage.progress) > Number(task.progress || 0));
  if (!nextStage) return task;
  task.version = Number(task.version || 0) + 1;
  task.progress = nextStage.progress;
  task.stage = nextStage.stage;
  task.updatedAt = nowLabel();
  addLog(db, nextStage.level, nextStage.message, { runId: task.id });
  if (task.progress === 38) {
    task.deviceSnapshot.forEach(device => addLog(db, "info", `${device.name} 启动 ${device.runner} 会话。`, { runId: task.id, deviceId: device.id }));
  }
  if (task.progress >= 100) finalizeTask(db, task);
  return task;
}

function finalizeTask(db, task) {
  if (task.reportId && db.reports.some(report => report.id === task.reportId)) return;
  const cases = task.caseSnapshot || [];
  const devices = task.deviceSnapshot || [];
  const deviceResults = devices.map((device, deviceIndex) => {
    const compatibleCases = cases.filter(testCase => testCase.platform === "Both" || testCase.platform === device.platform);
    const shouldFail = shouldDeviceFail(task, device, deviceIndex);
    const failedCase = shouldFail ? compatibleCases.find(testCase => testCase.priority === "P0") || compatibleCases[0] : null;
    const pass = compatibleCases.length - (failedCase ? 1 : 0);
    const fail = failedCase ? 1 : 0;
    return {
      deviceId: device.id,
      deviceName: device.name,
      platform: device.platform,
      osVersion: device.osVersion,
      runner: device.runner,
      status: fail > 0 ? "failed" : "passed",
      pass,
      fail,
      durationMs: 210000 + deviceIndex * 64000,
      failedCase
    };
  });
  const failedCases = deviceResults.flatMap(result => result.failedCase ? [{
    caseId: result.failedCase.id,
    caseName: result.failedCase.name,
    deviceId: result.deviceId,
    deviceName: result.deviceName,
    platform: result.platform,
    status: "failed",
    assertion: result.platform === "iOS" ? "XCUITest 等待元素超时或权限弹窗未处理" : "UIAutomator2 定位器未匹配或弱网断言失败",
    evidence: {
      screenshot: `artifacts/${task.id}/${result.deviceId}/${result.failedCase.id}.png`,
      video: `artifacts/${task.id}/${result.deviceId}/session.mp4`,
      appiumLog: `artifacts/${task.id}/${result.deviceId}/appium.log`,
      deviceLog: `artifacts/${task.id}/${result.deviceId}/device.log`,
      crashLog: result.platform === "Android" ? `artifacts/${task.id}/${result.deviceId}/crash.log` : null
    }
  }] : []);
  const pass = deviceResults.reduce((sum, item) => sum + item.pass, 0);
  const fail = deviceResults.reduce((sum, item) => sum + item.fail, 0);
  const passRate = Math.round((pass / Math.max(1, pass + fail)) * 100);
  const hasP0Failure = failedCases.some(item => cases.find(testCase => testCase.id === item.caseId)?.priority === "P0");
  const gateBlocked = hasP0Failure || passRate < 90;

  task.status = gateBlocked ? "failed" : "passed";
  task.pass = pass;
  task.fail = fail;
  task.duration = `${Math.max(4, Math.ceil((pass + fail) * devices.length * 0.7))}m ${gateBlocked ? "42" : "18"}s`;
  task.stage = gateBlocked ? "执行完成：移动门禁阻断" : "执行完成：移动门禁放行";
  task.stepResults = deviceResults;
  task.completedAt = nowLabel();

  db.devices.forEach(device => {
    if (task.deviceIds.includes(device.id) && device.lockedBy === task.id) {
      device.status = "available";
      delete device.lockedBy;
    }
  });

  const report = {
    id: nextId("REP", db.reports),
    runId: task.id,
    task: task.name,
    appId: task.appId,
    appVersion: task.appVersion,
    result: gateBlocked ? "失败" : "通过",
    passRate,
    flaky: failedCases.filter(item => cases.find(testCase => testCase.id === item.caseId)?.priority !== "P0").length,
    gate: gateBlocked ? "阻断" : "放行",
    gatePolicy: task.gatePolicy,
    created: "刚刚",
    summary: gateBlocked ? `${task.name} 在 ${failedCases.length} 个设备/用例组合上失败，移动质量门禁已阻断。` : `${task.name} Android/iOS 设备矩阵通过，移动质量门禁已放行。`,
    deviceResults: deviceResults.map(({ failedCase, ...result }) => result),
    failedCases,
    evidence: {
      logQuery: `/api/logs?runId=${encodeURIComponent(task.id)}`,
      artifactsRoot: `artifacts/${task.id}/`
    }
  };
  task.reportId = report.id;
  db.reports.unshift(report);
  addLog(db, gateBlocked ? "error" : "info", gateBlocked ? `${task.name} 移动门禁阻断，报告 ${report.id} 已生成。` : `${task.name} 移动门禁放行，报告 ${report.id} 已生成。`, { runId: task.id, reportId: report.id });
}

function shouldDeviceFail(task, device, deviceIndex) {
  if (task.trigger === "验证脚本") return false;
  if (task.suite === "MS-002" && device.platform === "Android" && deviceIndex === 0) return true;
  const sameSuiteFinished = task.id ? Number(task.id.slice(-3)) : 0;
  return sameSuiteFinished % 4 === 0 && device.platform === "iOS";
}

function applyQuery(items, url, searchableFields) {
  const query = (url.searchParams.get("q") || "").trim().toLowerCase();
  const limit = Math.min(Number(url.searchParams.get("limit") || 100), 200);
  const offset = Math.max(Number(url.searchParams.get("offset") || 0), 0);
  let result = items;
  if (query) result = result.filter(item => searchableFields.some(field => String(item[field] ?? "").toLowerCase().includes(query)));
  return result.slice(offset, offset + limit);
}

async function handleApi(req, res, url) {
  const route = url.pathname;

  if (req.method === "GET" && route === "/api/health") {
    return sendJson(res, 200, { ok: true, service: "Mobile App Test Hub", time: new Date().toISOString() });
  }

  if (req.method === "GET" && route === "/api/bootstrap") {
    const db = await readDb();
    return sendJson(res, 200, { ...db, stats: getStats(db), matrix: getCompatibilityMatrix(db) });
  }

  if (req.method === "GET" && route === "/api/stats") {
    const db = await readDb();
    return sendJson(res, 200, getStats(db));
  }

  if (req.method === "GET" && route === "/api/matrix") {
    const db = await readDb();
    return sendJson(res, 200, getCompatibilityMatrix(db));
  }

  const listRoutes = {
    "/api/projects": ["projects", ["id", "name", "owner", "env", "status"]],
    "/api/devices": ["devices", ["id", "name", "platform", "osVersion", "model", "manufacturer", "status", "udid"]],
    "/api/apps": ["apps", ["id", "name", "platform", "packageType", "packageName", "version", "channel", "status"]],
    "/api/cases": ["cases", ["id", "name", "type", "platform", "module", "priority", "status"]],
    "/api/suites": ["suites", ["id", "name", "trigger", "deviceFilter", "last"]],
    "/api/tasks": ["tasks", ["id", "name", "suite", "appId", "status", "trigger", "runner"]],
    "/api/reports": ["reports", ["id", "task", "result", "gate", "summary", "appVersion"]],
    "/api/integrations": ["integrations", ["id", "name", "status", "gate"]]
  };

  if (req.method === "GET" && listRoutes[route]) {
    const db = await readDb();
    const [collection, fields] = listRoutes[route];
    return sendJson(res, 200, applyQuery(db[collection], url, fields));
  }

  if (req.method === "GET" && route === "/api/logs") {
    const db = await readDb();
    const runId = url.searchParams.get("runId");
    const logs = runId ? db.logs.filter(log => log.runId === runId) : db.logs;
    return sendJson(res, 200, logs.slice(-120));
  }

  const reportMatch = route.match(/^\/api\/reports\/([^/]+)$/);
  if (req.method === "GET" && reportMatch) {
    const db = await readDb();
    const report = db.reports.find(item => item.id === decodeURIComponent(reportMatch[1]));
    if (!report) throw new HttpError(404, "REPORT_NOT_FOUND", "报告不存在");
    return sendJson(res, 200, report);
  }

  if (req.method === "POST" && route === "/api/projects") {
    const body = await readBody(req);
    const project = await withWriteLock(async db => {
      const item = {
        id: nextProjectId(db.projects),
        name: assertString(body.name || "新移动 App 项目", "name"),
        owner: assertString(body.owner || "移动质量组", "owner"),
        env: assertString(body.env || "staging", "env", { max: 40 }),
        health: assertNumber(body.health ?? 90, "health"),
        status: "active"
      };
      db.projects.unshift(item);
      addLog(db, "info", `已创建移动项目 ${item.id}。`, { projectId: item.id });
      return item;
    });
    return sendJson(res, 201, project);
  }

  if (req.method === "POST" && route === "/api/devices") {
    const body = await readBody(req);
    const device = await withWriteLock(async db => {
      const platform = assertEnum(body.platform || "Android", "platform", ["Android", "iOS"]);
      const item = {
        id: nextId("DEV", db.devices),
        name: assertString(body.name || (platform === "Android" ? "Android 真机" : "iPhone 真机"), "name"),
        platform,
        osVersion: assertString(body.osVersion || (platform === "Android" ? "14" : "17"), "osVersion", { max: 30 }),
        model: assertString(body.model || "Demo Device", "model", { max: 80 }),
        manufacturer: platform === "iOS" ? "Apple" : assertString(body.manufacturer || "Android OEM", "manufacturer", { max: 80 }),
        resolution: assertString(body.resolution || "1080x2400", "resolution", { max: 40 }),
        udid: assertString(body.udid || `${platform.toLowerCase()}-${Date.now()}`, "udid", { max: 120 }),
        location: assertEnum(body.location || "local-lab", "location", ["local-lab", "cloud-device"]),
        status: "available",
        battery: assertNumber(body.battery ?? 90, "battery", { min: 0, max: 100 }),
        network: assertString(body.network || "Wi-Fi", "network", { max: 40 }),
        runner: platform === "iOS" ? "XCUITest" : "UIAutomator2"
      };
      db.devices.unshift(item);
      addLog(db, "info", `已登记移动设备 ${item.id}。`, { deviceId: item.id });
      return item;
    });
    return sendJson(res, 201, device);
  }

  if (req.method === "POST" && route === "/api/apps") {
    const body = await readBody(req);
    const app = await withWriteLock(async db => {
      const platform = assertEnum(body.platform || "Android", "platform", ["Android", "iOS"]);
      const item = {
        id: nextId("APP", db.apps),
        name: assertString(body.name || `${platform} App 构建包`, "name"),
        platform,
        packageType: assertEnum(body.packageType || (platform === "Android" ? "APK" : "IPA"), "packageType", platform === "Android" ? ["APK", "AAB"] : ["IPA"]),
        packageName: assertString(body.packageName || "com.demo.app", "packageName", { max: 120 }),
        version: assertString(body.version || "1.0.0", "version", { max: 40 }),
        buildNumber: assertString(body.buildNumber || String(Date.now()).slice(-6), "buildNumber", { max: 40 }),
        channel: assertString(body.channel || "staging", "channel", { max: 40 }),
        artifactUrl: assertString(body.artifactUrl || `artifacts/apps/${platform.toLowerCase()}-${Date.now()}`, "artifactUrl", { max: 240 }),
        uploadedBy: assertString(body.uploadedBy || "移动质量组", "uploadedBy", { max: 80 }),
        uploadedAt: "刚刚",
        status: "verified"
      };
      db.apps.unshift(item);
      addLog(db, "info", `已上传 App 构建包 ${item.id}。`, { appId: item.id });
      return item;
    });
    return sendJson(res, 201, app);
  }

  if (req.method === "POST" && route === "/api/cases") {
    const body = await readBody(req);
    const testCase = await withWriteLock(async db => {
      const item = {
        id: nextId("MC", db.cases),
        name: assertString(body.name || "新增移动 App 用例", "name"),
        type: "MobileApp",
        platform: assertEnum(body.platform || "Both", "platform", ["Android", "iOS", "Both"]),
        module: assertString(body.module || "演示模块", "module", { max: 60 }),
        priority: assertEnum(body.priority || "P1", "priority", ["P0", "P1", "P2"]),
        status: "ready",
        passRate: 100,
        updated: "刚刚",
        steps: assertString(body.steps || "Install app\nLaunch app\nAssert home page visible", "steps", { max: 2000 })
      };
      db.cases.unshift(item);
      addLog(db, "info", `已创建移动用例 ${item.id}。`, { caseId: item.id });
      return item;
    });
    return sendJson(res, 201, testCase);
  }

  if (req.method === "POST" && route === "/api/runs") {
    const body = await readBody(req);
    const task = await withWriteLock(async db => createRunTask(db, body));
    return sendJson(res, 201, task);
  }

  const advanceMatch = route.match(/^\/api\/runs\/([^/]+)\/advance$/);
  if (req.method === "POST" && advanceMatch) {
    const task = await withWriteLock(async db => {
      const item = db.tasks.find(taskItem => taskItem.id === decodeURIComponent(advanceMatch[1]));
      if (!item) throw new HttpError(404, "TASK_NOT_FOUND", "任务不存在");
      return advanceTask(db, item);
    });
    return sendJson(res, 200, task);
  }

  const flakyMatch = route.match(/^\/api\/cases\/([^/]+)\/flaky$/);
  if (req.method === "POST" && flakyMatch) {
    const testCase = await withWriteLock(async db => {
      const item = db.cases.find(caseItem => caseItem.id === decodeURIComponent(flakyMatch[1]));
      if (!item) throw new HttpError(404, "CASE_NOT_FOUND", "用例不存在");
      item.status = "flaky";
      item.passRate = Math.min(Number(item.passRate || 100), 82);
      item.updated = "刚刚";
      addLog(db, "warn", `移动用例 ${item.id} 已标记为 flaky。`, { caseId: item.id });
      return item;
    });
    return sendJson(res, 200, testCase);
  }

  throw new HttpError(404, "ROUTE_NOT_FOUND", "API 路由不存在");
}

async function serveStatic(req, res, url) {
  const requestedPath = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
  const normalizedPath = path.normalize(requestedPath).replace(/^([/\\])+/, "");
  const filePath = path.join(publicDir, normalizedPath);
  const relative = path.relative(publicDir, filePath);
  if (relative.startsWith("..") || path.isAbsolute(relative) || !existsSync(filePath)) return sendText(res, 404, "Not found");
  const ext = path.extname(filePath).toLowerCase();
  const content = await readFile(filePath);
  res.writeHead(200, { "content-type": mimeTypes[ext] || "application/octet-stream", "cache-control": "no-cache" });
  res.end(content);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }
    await serveStatic(req, res, url);
  } catch (error) {
    if (!(error instanceof HttpError)) console.error(error);
    sendError(res, error);
  }
});

server.listen(port, () => {
  console.log(`Mobile App Test Hub service running at http://localhost:${port}`);
});
