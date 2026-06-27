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
  { progress: 12, stage: "加载用例快照", level: "info", message: "锁定套件用例版本、环境变量和执行策略。" },
  { progress: 28, stage: "准备执行环境", level: "info", message: "注入环境变量、密钥引用和账号池。" },
  { progress: 46, stage: "API Runner 执行中", level: "info", message: "API 用例并发执行，采集请求响应与断言。" },
  { progress: 65, stage: "Web Runner 执行中", level: "info", message: "Playwright 浏览器任务执行，采集截图与 trace。" },
  { progress: 82, stage: "汇总测试报告", level: "info", message: "聚合步骤结果、失败日志和趋势指标。" },
  { progress: 100, stage: "质量门禁完成", level: "info", message: "门禁策略执行完成，状态已回写。" }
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
    await writeDbAtomic(db);
    return result;
  });
  writeQueue = next.catch(() => undefined);
  return next;
}

function normalizeDb(db) {
  db.projects ||= [];
  db.cases ||= [];
  db.suites ||= [];
  db.tasks ||= [];
  db.reports ||= [];
  db.envs ||= [];
  db.integrations ||= [];
  db.logs ||= [];
  db.logs = db.logs.map(log => typeof log === "string" ? createLog("info", log) : log);
  db.meta ||= {};
  db.meta.updatedAt ||= new Date().toISOString();
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > bodyLimitBytes) {
      throw new HttpError(413, "BODY_TOO_LARGE", "请求体超过 256KB 限制");
    }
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
  return {
    id: crypto.randomUUID(),
    time: new Date().toISOString(),
    level,
    message,
    ...context
  };
}

function addLog(db, level, message, context = {}) {
  db.logs.push(createLog(level, message, context));
  db.logs = db.logs.slice(-300);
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
  return { totalPass, totalFail, passRate, flaky, blocked, running };
}

function assertString(value, field, { min = 1, max = 120 } = {}) {
  if (typeof value !== "string" || value.trim().length < min || value.trim().length > max) {
    throw new HttpError(400, "VALIDATION_ERROR", `${field} 长度需在 ${min}-${max} 个字符之间`);
  }
  return value.trim();
}

function assertEnum(value, field, options) {
  if (!options.includes(value)) {
    throw new HttpError(400, "VALIDATION_ERROR", `${field} 必须是 ${options.join("/")} 之一`);
  }
  return value;
}

function assertNumber(value, field, { min = 0, max = 100 } = {}) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) {
    throw new HttpError(400, "VALIDATION_ERROR", `${field} 必须是 ${min}-${max} 之间的数字`);
  }
  return number;
}

function createRunTask(db, payload) {
  const suiteId = assertString(payload.suiteId || "S-001", "suiteId", { max: 40 });
  const suite = db.suites.find(item => item.id === suiteId);
  if (!suite) throw new HttpError(400, "SUITE_NOT_FOUND", `测试套件不存在：${suiteId}`);
  const env = assertString(payload.env || suite.env, "env", { max: 40 });
  const trigger = assertEnum(payload.trigger || "手动", "trigger", ["手动", "定时", "Webhook", "CI/CD", "验证脚本"]);
  const suiteCases = selectSuiteCases(db, suite);
  const task = {
    id: createRunId(db.tasks),
    name: payload.name ? assertString(payload.name, "name", { max: 80 }) : suite.name,
    suite: suite.id,
    env,
    status: "running",
    pass: 0,
    fail: 0,
    duration: "执行中",
    trigger,
    progress: 0,
    stage: "任务已入队",
    runner: suite.name.includes("API") ? "api-runner" : "hybrid-runner",
    gatePolicy: payload.gatePolicy || "P0 失败或通过率低于 95% 阻断",
    caseSnapshot: suiteCases.map(item => ({ id: item.id, name: item.name, type: item.type, priority: item.priority, module: item.module })),
    stepResults: [],
    version: 0,
    reportId: null,
    startedAt: nowLabel(),
    updatedAt: nowLabel()
  };
  db.tasks.unshift(task);
  addLog(db, "info", `${task.name} 已入队，环境 ${task.env}，触发方式 ${task.trigger}。`, { runId: task.id });
  return task;
}

function selectSuiteCases(db, suite) {
  if (suite.id === "S-003") return db.cases.filter(item => item.type === "API").slice(0, 8);
  if (suite.id === "S-002") return db.cases.slice(0, 12);
  return db.cases.filter(item => item.priority === "P0").slice(0, 6);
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

  if (task.progress >= 100) finalizeTask(db, task);
  return task;
}

function finalizeTask(db, task) {
  if (task.reportId && db.reports.some(report => report.id === task.reportId)) return;
  const suite = db.suites.find(item => item.id === task.suite);
  const cases = task.caseSnapshot?.length ? task.caseSnapshot : selectSuiteCases(db, suite || db.suites[0]);
  const shouldFail = shouldTaskFail(task, db);
  const failedCaseCount = shouldFail ? Math.max(1, Math.min(2, cases.length)) : 0;
  const failedIds = new Set(cases.slice(0, failedCaseCount).map(item => item.id));
  const stepResults = cases.map((testCase, index) => {
    const failed = failedIds.has(testCase.id);
    return {
      caseId: testCase.id,
      caseName: testCase.name,
      type: testCase.type,
      priority: testCase.priority,
      status: failed ? "failed" : "passed",
      durationMs: 320 + index * 137,
      assertion: failed ? "关键断言失败或页面元素超时" : "断言通过",
      evidence: failed ? {
        screenshot: `artifacts/${task.id}/${testCase.id}.png`,
        trace: `artifacts/${task.id}/${testCase.id}.zip`,
        request: testCase.type === "API" ? "HTTP response code mismatch" : undefined
      } : null
    };
  });
  const pass = stepResults.filter(item => item.status === "passed").length;
  const fail = stepResults.length - pass;
  const passRate = Math.round((pass / Math.max(1, stepResults.length)) * 100);
  const gateBlocked = fail > 0 || passRate < 95;

  task.status = gateBlocked ? "failed" : "passed";
  task.pass = pass;
  task.fail = fail;
  task.duration = task.runner === "api-runner" ? "5m 18s" : gateBlocked ? "4m 06s" : "3m 12s";
  task.stage = gateBlocked ? "执行完成：门禁阻断" : "执行完成：门禁放行";
  task.stepResults = stepResults;
  task.completedAt = nowLabel();

  const report = {
    id: nextId("REP", db.reports),
    runId: task.id,
    task: task.name,
    result: gateBlocked ? "失败" : "通过",
    passRate,
    flaky: stepResults.filter(item => item.status === "failed" && item.priority !== "P0").length,
    gate: gateBlocked ? "阻断" : "放行",
    gatePolicy: task.gatePolicy,
    created: "刚刚",
    summary: gateBlocked ? `${task.name} 存在 ${fail} 个失败用例，质量门禁已阻断。` : `${task.name} 执行通过，质量门禁已放行。`,
    failedCases: stepResults.filter(item => item.status === "failed"),
    evidence: {
      logQuery: `/api/logs?runId=${encodeURIComponent(task.id)}`,
      artifactsRoot: `artifacts/${task.id}/`
    }
  };
  task.reportId = report.id;
  db.reports.unshift(report);
  addLog(db, gateBlocked ? "error" : "info", gateBlocked ? `${task.name} 存在失败用例，报告 ${report.id} 已生成。` : `${task.name} 执行通过，报告 ${report.id} 已生成。`, { runId: task.id, reportId: report.id });
}

function shouldTaskFail(task, db) {
  if (task.suite === "S-003" || task.name.includes("API")) return false;
  const sameSuiteFinished = db.tasks.filter(item => item.suite === task.suite && item.id !== task.id && item.status !== "running").length;
  return sameSuiteFinished % 3 === 2;
}

function applyQuery(items, url, searchableFields) {
  const query = (url.searchParams.get("q") || "").trim().toLowerCase();
  const limit = Math.min(Number(url.searchParams.get("limit") || 100), 200);
  const offset = Math.max(Number(url.searchParams.get("offset") || 0), 0);
  let result = items;
  if (query) {
    result = result.filter(item => searchableFields.some(field => String(item[field] ?? "").toLowerCase().includes(query)));
  }
  return result.slice(offset, offset + limit);
}

async function handleApi(req, res, url) {
  const route = url.pathname;

  if (req.method === "GET" && route === "/api/health") {
    return sendJson(res, 200, { ok: true, service: "AutoTest Hub", time: new Date().toISOString() });
  }

  if (req.method === "GET" && route === "/api/bootstrap") {
    const db = await readDb();
    return sendJson(res, 200, { ...db, stats: getStats(db) });
  }

  if (req.method === "GET" && route === "/api/stats") {
    const db = await readDb();
    return sendJson(res, 200, getStats(db));
  }

  const listRoutes = {
    "/api/projects": ["projects", ["id", "name", "owner", "env", "status"]],
    "/api/cases": ["cases", ["id", "name", "type", "module", "priority", "status"]],
    "/api/suites": ["suites", ["id", "name", "trigger", "env", "last"]],
    "/api/tasks": ["tasks", ["id", "name", "suite", "env", "status", "trigger"]],
    "/api/reports": ["reports", ["id", "task", "result", "gate", "summary"]],
    "/api/envs": ["envs", ["id", "name", "baseUrl", "status"]],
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
    return sendJson(res, 200, logs.slice(-100));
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
        name: assertString(body.name || "新业务项目", "name"),
        owner: assertString(body.owner || "自动化测试组", "owner"),
        env: assertString(body.env || "test", "env", { max: 40 }),
        health: assertNumber(body.health ?? 90, "health"),
        status: "active"
      };
      db.projects.unshift(item);
      addLog(db, "info", `已创建项目 ${item.id}。`, { projectId: item.id });
      return item;
    });
    return sendJson(res, 201, project);
  }

  if (req.method === "POST" && route === "/api/cases") {
    const body = await readBody(req);
    const testCase = await withWriteLock(async db => {
      const item = {
        id: nextId("TC", db.cases),
        name: assertString(body.name || "新增自动化用例", "name"),
        type: assertEnum(body.type || "API", "type", ["API", "Web"]),
        module: assertString(body.module || "演示模块", "module", { max: 60 }),
        priority: assertEnum(body.priority || "P1", "priority", ["P0", "P1", "P2"]),
        status: "ready",
        passRate: 100,
        updated: "刚刚",
        steps: assertString(body.steps || "GET {{baseUrl}}/health\nAssert status = 200", "steps", { max: 2000 })
      };
      db.cases.unshift(item);
      addLog(db, "info", `已创建用例 ${item.id}。`, { caseId: item.id });
      return item;
    });
    return sendJson(res, 201, testCase);
  }

  if (req.method === "POST" && route === "/api/envs") {
    const body = await readBody(req);
    const env = await withWriteLock(async db => {
      const item = {
        id: nextId("ENV", db.envs),
        name: assertString(body.name || "演示环境", "name"),
        baseUrl: assertString(body.baseUrl || "https://demo.example.local", "baseUrl", { max: 200 }),
        vars: assertNumber(body.vars ?? 8, "vars", { min: 0, max: 500 }),
        secrets: assertNumber(body.secrets ?? 1, "secrets", { min: 0, max: 100 }),
        status: assertEnum(body.status || "可用", "status", ["可用", "维护中"])
      };
      db.envs.unshift(item);
      addLog(db, "info", `已创建环境 ${item.id}。`, { envId: item.id });
      return item;
    });
    return sendJson(res, 201, env);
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
      addLog(db, "warn", `用例 ${item.id} 已标记为 flaky。`, { caseId: item.id });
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

  if (relative.startsWith("..") || path.isAbsolute(relative) || !existsSync(filePath)) {
    return sendText(res, 404, "Not found");
  }

  const ext = path.extname(filePath).toLowerCase();
  const content = await readFile(filePath);
  res.writeHead(200, {
    "content-type": mimeTypes[ext] || "application/octet-stream",
    "cache-control": "no-cache"
  });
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
  console.log(`AutoTest Hub service running at http://localhost:${port}`);
});
