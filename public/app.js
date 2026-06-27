const state = {
  activeView: "dashboard",
  activeCaseType: "all",
  data: null,
  currentRunId: null,
  runTimer: null,
  query: "",
  selectedReportId: null
};

const viewMeta = {
  dashboard: ["质量看板", "从服务端读取数据，支持接口创建、任务执行和报告持久化。"],
  projects: ["项目管理", "维护项目空间、成员边界、默认环境和质量状态。"],
  cases: ["用例管理", "统一管理 API 与 Web 自动化用例，支持标签、优先级和稳定性指标。"],
  suites: ["测试套件", "按业务链路、模块和优先级组合测试套件，供调度和流水线复用。"],
  tasks: ["任务调度", "管理手动、定时、Webhook 与 CI/CD 触发的自动化执行任务。"],
  reports: ["测试报告", "聚合通过率、失败用例、日志截图、flaky 与质量门禁结果。"],
  envs: ["环境配置", "维护多环境 baseUrl、变量集、密钥引用和账号池。"],
  cicd: ["CI/CD 集成", "对接流水线触发、回调状态和发布质量门禁策略。"]
};

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "content-type": "application/json" },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  if (!response.ok) {
    let payload = null;
    try { payload = await response.json(); } catch { payload = { message: await response.text() }; }
    throw new Error(payload.message || `Request failed: ${response.status}`);
  }
  return response.json();
}

async function loadData() {
  state.data = await api("/api/bootstrap");
  render();
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[char]));
}

function badge(text, type = "") {
  return `<span class="badge ${type}">${escapeHtml(text)}</span>`;
}

function statusBadge(value) {
  const normalized = String(value).toLowerCase();
  if (["passed", "通过", "ready", "active", "connected", "可用", "放行"].includes(normalized)) return badge(value, "green");
  if (["failed", "失败", "阻断", "error"].includes(normalized)) return badge(value, "red");
  if (["flaky", "维护中", "running", "warn"].includes(normalized)) return badge(value, "yellow");
  return badge(value, "blue");
}

function metricCard(label, value, trend) {
  return `<div class="card pad metric"><div><div class="label">${label}</div><div class="value">${value}</div></div><div class="trend">${trend}</div></div>`;
}

function shellTable(headers, rows) {
  const body = rows.length ? rows.join("") : `<tr><td colspan="${headers.length}"><div class="empty">没有匹配数据</div></td></tr>`;
  return `<div class="table-scroll"><table><thead><tr>${headers.map(item => `<th>${item}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function includesQuery(item, fields) {
  const query = state.query.trim().toLowerCase();
  if (!query) return true;
  return fields.some(field => String(item[field] ?? "").toLowerCase().includes(query));
}

function latestTask() {
  return state.data.tasks[0] || { name: "暂无任务", env: "-", trigger: "-", progress: 0, stage: "空闲", status: "ready" };
}

function renderTaskTable(tasks) {
  const filtered = tasks.filter(item => includesQuery(item, ["id", "name", "suite", "env", "status", "trigger"]));
  return shellTable(["任务", "套件", "环境", "状态", "结果", "耗时", "触发"], filtered.map(item => `
    <tr><td class="name-cell"><strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.id)}</span></td><td>${escapeHtml(item.suite)}</td><td>${escapeHtml(item.env)}</td><td>${statusBadge(item.status)}</td><td>${Number(item.pass || 0)} 通过 / ${Number(item.fail || 0)} 失败</td><td>${escapeHtml(item.duration)}</td><td>${escapeHtml(item.trigger)}</td></tr>
  `));
}

function renderLogs(logs, runId = null) {
  const filtered = runId ? logs.filter(log => log.runId === runId) : logs;
  return filtered.slice(-16).map(log => {
    const level = typeof log === "string" ? "info" : log.level;
    const message = typeof log === "string" ? log : log.message;
    const time = typeof log === "string" ? "" : new Date(log.time).toLocaleTimeString("zh-CN", { hour12: false });
    return `<div class="log-line ${level === "error" ? "error" : level === "warn" ? "warn" : ""}">${escapeHtml(time)} ${escapeHtml(message)}</div>`;
  }).join("");
}

function renderRunPanel() {
  const task = latestTask();
  return `
    <div class="card">
      <div class="card-head"><div><h3>执行控制台</h3><p>通过后端 API 创建任务、推进执行进度并持久化报告。</p></div>${statusBadge(task.status)}</div>
      <div class="card-body run-panel">
        <div class="run-status">
          <h4>${escapeHtml(task.stage || "空闲")}</h4>
          <p>最近任务：${escapeHtml(task.name)} / ${escapeHtml(task.env)} / ${escapeHtml(task.trigger)}</p>
          <div class="progress-wrap" style="margin-top:18px;"><div class="progress-bar" style="width:${Number(task.progress || 0)}%"></div></div>
          <p style="margin-top:10px;">进度 ${Number(task.progress || 0)}%</p>
        </div>
        <div class="top-actions" style="justify-content:flex-start;">
          <button class="btn primary" data-action="run-smoke">执行冒烟测试</button>
          <button class="btn" data-action="run-api">执行 API 套件</button>
          <button class="btn warn" data-action="mark-flaky">标记 Flaky</button>
        </div>
        <div class="log-box">${renderLogs(state.data.logs)}</div>
      </div>
    </div>
  `;
}

function formCard(type) {
  if (type === "project") {
    return `<div class="card"><div class="card-head"><div><h3>新建项目</h3><p>提交后写入服务端 JSON 数据。</p></div></div><div class="card-body"><form class="form-grid" data-form="project"><div class="field"><label>项目名称</label><input name="name" required value="新业务演示项目" /></div><div class="field"><label>负责人</label><input name="owner" required value="自动化测试组" /></div><div class="field"><label>默认环境</label><select name="env"><option>test</option><option>staging</option><option>pre</option></select></div><div class="field"><label>健康度</label><input name="health" type="number" min="0" max="100" value="90" /></div><button class="btn primary" type="submit">创建项目</button></form></div></div>`;
  }
  if (type === "case") {
    return `<div class="card"><div class="card-head"><div><h3>新建用例</h3><p>支持 API/Web 类型和步骤定义。</p></div></div><div class="card-body"><form class="form-grid" data-form="case"><div class="field"><label>用例名称</label><input name="name" required value="新增服务端 API 用例" /></div><div class="field"><label>类型</label><select name="type"><option>API</option><option>Web</option></select></div><div class="field"><label>模块</label><input name="module" required value="演示模块" /></div><div class="field"><label>优先级</label><select name="priority"><option>P0</option><option selected>P1</option><option>P2</option></select></div><div class="field" style="grid-column:1/-1;"><label>步骤定义</label><textarea name="steps">GET {{baseUrl}}/health\nAssert status = 200</textarea></div><button class="btn primary" type="submit">创建用例</button></form></div></div>`;
  }
  if (type === "env") {
    return `<div class="card"><div class="card-head"><div><h3>新增环境</h3><p>密钥仅保存引用，不保存明文。</p></div></div><div class="card-body"><form class="form-grid" data-form="env"><div class="field"><label>环境名称</label><input name="name" required value="演示环境" /></div><div class="field"><label>Base URL</label><input name="baseUrl" required value="https://demo.example.local" /></div><div class="field"><label>变量数</label><input name="vars" type="number" min="0" value="8" /></div><div class="field"><label>密钥引用数</label><input name="secrets" type="number" min="0" value="1" /></div><button class="btn primary" type="submit">创建环境</button></form></div></div>`;
  }
  return "";
}

const views = {
  dashboard() {
    const stats = state.data.stats;
    return `
      <div class="grid cols-4">
        ${metricCard("总通过率", `${stats.passRate}%`, "由服务端统计任务通过 / 失败数量")}
        ${metricCard("失败用例", stats.totalFail, "用于判断回归风险和发布准入")}
        ${metricCard("运行中任务", stats.running, "后端状态机推进中的任务数量")}
        ${metricCard("门禁阻断", stats.blocked, "报告 gate=阻断 的累计数量")}
      </div>
      <div class="grid main" style="margin-top:16px;">
        <div class="card"><div class="card-head"><div><h3>最新执行任务</h3><p>任务来自后端 JSON 存储。</p></div><button class="btn primary" data-action="run-smoke">执行冒烟测试</button></div>${renderTaskTable(state.data.tasks)}</div>
        <div class="run-panel">${renderRunPanel()}<div class="card"><div class="card-head"><div><h3>CI/CD 质量门禁</h3><p>模拟流水线触发、报告生成和状态回写。</p></div>${statusBadge(stats.blocked > 0 ? "阻断" : "放行")}</div><div class="card-body"><div class="pipeline"><div class="pipe-step"><strong>提交代码</strong><span>Git push / MR</span></div><div class="pipe-step"><strong>触发测试</strong><span>POST /api/runs</span></div><div class="pipe-step"><strong>状态推进</strong><span>服务端状态机</span></div><div class="pipe-step"><strong>生成报告</strong><span>结构化失败证据</span></div><div class="pipe-step"><strong>门禁决策</strong><span>放行 / 阻断</span></div></div></div></div></div>
      </div>
    `;
  },
  projects() {
    const projects = state.data.projects.filter(item => includesQuery(item, ["id", "name", "owner", "env", "status"]));
    return `<div class="grid main"><div class="card"><div class="card-head"><div><h3>项目列表</h3><p>项目空间是后续用例、套件、任务的主上下文。</p></div></div>${shellTable(["项目", "负责人", "默认环境", "健康度", "状态"], projects.map(item => `<tr><td class="name-cell"><strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.id)}</span></td><td>${escapeHtml(item.owner)}</td><td>${escapeHtml(item.env)}</td><td>${item.health}%</td><td>${statusBadge(item.status)}</td></tr>`))}</div>${formCard("project")}</div>`;
  },
  cases() {
    const tabs = ["all", "API", "Web", "flaky"];
    const labels = { all: "全部", API: "API 用例", Web: "Web 用例", flaky: "Flaky" };
    const cases = state.data.cases.filter(item => (state.activeCaseType === "all" || item.type === state.activeCaseType || item.status === state.activeCaseType) && includesQuery(item, ["id", "name", "type", "module", "priority", "status"]));
    return `<div class="tabs">${tabs.map(item => `<button class="tab ${state.activeCaseType === item ? "active" : ""}" data-case-tab="${item}">${labels[item]}</button>`).join("")}</div><div class="grid main"><div class="card"><div class="card-head"><div><h3>自动化用例</h3><p>支持服务端创建和 flaky 状态更新。</p></div></div>${shellTable(["用例", "类型", "模块", "优先级", "稳定性", "最近更新"], cases.map(item => `<tr><td class="name-cell"><strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.id)}</span></td><td>${badge(item.type, item.type === "API" ? "blue" : "green")}</td><td>${escapeHtml(item.module)}</td><td>${badge(item.priority, item.priority === "P0" ? "red" : "yellow")}</td><td>${item.passRate}% ${statusBadge(item.status)}</td><td>${escapeHtml(item.updated)}</td></tr>`))}</div>${formCard("case")}</div>`;
  },
  suites() {
    const suites = state.data.suites.filter(item => includesQuery(item, ["id", "name", "trigger", "env", "last"]));
    return `<div class="card"><div class="card-head"><div><h3>测试套件</h3><p>套件是调度任务和 CI/CD 的执行单位。</p></div><button class="btn primary" data-action="run-smoke">运行 P0 冒烟回归</button></div>${shellTable(["套件", "范围", "触发方式", "环境", "最近结果", "通过率"], suites.map(item => `<tr><td class="name-cell"><strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.id)}</span></td><td>${escapeHtml(item.scope)}</td><td>${escapeHtml(item.trigger)}</td><td>${escapeHtml(item.env)}</td><td>${statusBadge(item.last)}</td><td>${item.passRate}%</td></tr>`))}</div>`;
  },
  tasks() {
    return `<div class="grid main"><div class="card"><div class="card-head"><div><h3>任务调度列表</h3><p>任务状态由服务端状态机推进，完成后生成结构化报告。</p></div><button class="btn primary" data-action="run-smoke">立即执行</button></div>${renderTaskTable(state.data.tasks)}</div>${renderRunPanel()}</div>`;
  },
  reports() {
    const reports = state.data.reports.filter(item => includesQuery(item, ["id", "task", "result", "gate", "summary"]));
    const selected = state.data.reports.find(item => item.id === state.selectedReportId) || reports[0];
    return `<div class="grid main"><div class="card"><div class="card-head"><div><h3>测试报告</h3><p>报告包含失败用例、证据路径、门禁策略。</p></div><button class="btn" data-action="refresh">刷新报告</button></div>${shellTable(["报告", "任务", "结果", "通过率", "Flaky", "门禁", "操作"], reports.map(item => `<tr><td class="name-cell"><strong>${escapeHtml(item.id)}</strong><span>${escapeHtml(item.summary)}</span></td><td>${escapeHtml(item.task)}</td><td>${statusBadge(item.result)}</td><td>${item.passRate}%</td><td>${item.flaky}</td><td>${statusBadge(item.gate)}</td><td><button class="btn" data-report-id="${escapeHtml(item.id)}">查看详情</button></td></tr>`))}</div>${renderReportDetail(selected)}</div>`;
  },
  envs() {
    const envs = state.data.envs.filter(item => includesQuery(item, ["id", "name", "baseUrl", "status"]));
    return `<div class="grid main"><div class="card"><div class="card-head"><div><h3>环境配置</h3><p>环境变量与密钥引用由服务端持久化。</p></div></div>${shellTable(["环境", "Base URL", "变量", "密钥引用", "状态"], envs.map(item => `<tr><td class="name-cell"><strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.id)}</span></td><td>${escapeHtml(item.baseUrl)}</td><td>${item.vars}</td><td>${item.secrets}</td><td>${statusBadge(item.status)}</td></tr>`))}</div>${formCard("env")}</div>`;
  },
  cicd() {
    return `<div class="grid main"><div class="card"><div class="card-head"><div><h3>流水线集成</h3><p>POST /api/runs 可作为流水线触发入口。</p></div><button class="btn primary" data-action="run-ci">模拟 CI 触发</button></div>${shellTable(["集成", "连接状态", "门禁策略", "回调"], state.data.integrations.map(item => `<tr><td class="name-cell"><strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.id)}</span></td><td>${statusBadge(item.status)}</td><td>${escapeHtml(item.gate)}</td><td>${escapeHtml(item.callback)}</td></tr>`))}</div><div class="card"><div class="card-head"><div><h3>接入示例</h3><p>真实流水线可直接调用服务接口。</p></div></div><div class="card-body"><div class="log-box">curl -X POST http://localhost:8787/api/runs<br />  -H "content-type: application/json"<br />  -d '{"suiteId":"S-001","env":"staging","trigger":"CI/CD"}'</div></div></div></div>`;
  }
};

function renderReportDetail(report) {
  if (!report) return `<div class="card"><div class="card-head"><div><h3>报告详情</h3><p>暂无报告。</p></div></div><div class="card-body"><div class="empty">执行一次任务后会生成报告详情</div></div></div>`;
  const failedRows = (report.failedCases || []).map(item => `<tr><td class="name-cell"><strong>${escapeHtml(item.caseName)}</strong><span>${escapeHtml(item.caseId)}</span></td><td>${badge(item.type)}</td><td>${badge(item.priority, item.priority === "P0" ? "red" : "yellow")}</td><td>${statusBadge(item.status)}</td><td>${escapeHtml(item.assertion)}</td></tr>`);
  return `<div class="card"><div class="card-head"><div><h3>报告详情：${escapeHtml(report.id)}</h3><p>${escapeHtml(report.summary)}</p></div>${statusBadge(report.gate)}</div><div class="card-body"><p><strong>门禁策略：</strong>${escapeHtml(report.gatePolicy || "P0 失败或通过率低于 95% 阻断")}</p><p><strong>证据路径：</strong>${escapeHtml(report.evidence?.artifactsRoot || "暂无")}</p><div style="margin-top:14px;">${shellTable(["失败用例", "类型", "优先级", "状态", "失败依据"], failedRows)}</div><div class="log-box" style="margin-top:14px;">${renderLogs(state.data.logs, report.runId)}</div></div></div>`;
}

function render() {
  if (!state.data) return;
  const [title, subtitle] = viewMeta[state.activeView];
  document.getElementById("pageTitle").textContent = title;
  document.getElementById("pageSubtitle").textContent = subtitle;
  document.querySelectorAll(".nav-btn").forEach(btn => btn.classList.toggle("active", btn.dataset.view === state.activeView));
  document.getElementById("globalSearch").value = state.query;
  document.getElementById("viewRoot").innerHTML = views[state.activeView]();
  bindViewEvents();
}

function bindViewEvents() {
  document.querySelectorAll("[data-action]").forEach(btn => btn.addEventListener("click", () => handleAction(btn.dataset.action)));
  document.querySelectorAll("[data-case-tab]").forEach(btn => btn.addEventListener("click", () => {
    state.activeCaseType = btn.dataset.caseTab;
    render();
  }));
  document.querySelectorAll("[data-report-id]").forEach(btn => btn.addEventListener("click", () => {
    state.selectedReportId = btn.dataset.reportId;
    render();
  }));
  document.querySelectorAll("[data-form]").forEach(form => form.addEventListener("submit", handleFormSubmit));
}

async function handleFormSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const payload = Object.fromEntries(new FormData(form).entries());
  try {
    if (form.dataset.form === "project") await api("/api/projects", { method: "POST", body: payload });
    if (form.dataset.form === "case") await api("/api/cases", { method: "POST", body: payload });
    if (form.dataset.form === "env") await api("/api/envs", { method: "POST", body: payload });
    await loadData();
    toast("表单已提交并持久化。 ");
  } catch (error) {
    toast(`提交失败：${error.message}`);
  }
}

async function handleAction(action) {
  try {
    if (action === "run-smoke") await startRun({ suiteId: "S-001", env: "staging", trigger: "手动" });
    if (action === "run-api") await startRun({ suiteId: "S-003", env: "pre", trigger: "手动" });
    if (action === "run-ci") await startRun({ suiteId: "S-001", env: "staging", trigger: "CI/CD" });
    if (action === "mark-flaky") await markFirstReadyCaseFlaky();
    if (action === "refresh") await loadData();
    if (!["run-smoke", "run-api", "run-ci", "refresh"].includes(action)) {
      await loadData();
      toast("操作已写入服务端数据。 ");
    }
  } catch (error) {
    toast(`操作失败：${error.message}`);
  }
}

async function startRun(payload) {
  if (state.currentRunId) {
    toast("已有任务正在执行，请等待完成。 ");
    return;
  }
  const task = await api("/api/runs", { method: "POST", body: payload });
  state.currentRunId = task.id;
  toast("任务已创建，开始由服务端推进执行。 ");
  await loadData();
  clearInterval(state.runTimer);
  state.runTimer = setInterval(async () => {
    try {
      const updated = await api(`/api/runs/${encodeURIComponent(state.currentRunId)}/advance`, { method: "POST" });
      await loadData();
      if (updated.status !== "running") {
        clearInterval(state.runTimer);
        state.currentRunId = null;
        state.selectedReportId = updated.reportId;
        toast(updated.status === "passed" ? "执行完成：门禁放行。" : "执行完成：门禁阻断。 ");
      }
    } catch (error) {
      clearInterval(state.runTimer);
      state.currentRunId = null;
      toast(`执行中断：${error.message}`);
    }
  }, 700);
}

async function markFirstReadyCaseFlaky() {
  const target = state.data.cases.find(item => item.status !== "flaky");
  if (!target) {
    toast("当前没有可标记的用例。 ");
    return;
  }
  await api(`/api/cases/${encodeURIComponent(target.id)}/flaky`, { method: "POST" });
}

function toast(message) {
  const node = document.getElementById("toast");
  node.textContent = message;
  node.classList.add("show");
  clearTimeout(node.timer);
  node.timer = setTimeout(() => node.classList.remove("show"), 2600);
}

document.querySelectorAll(".nav-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    state.activeView = btn.dataset.view;
    render();
  });
});

document.getElementById("quickRunBtn").addEventListener("click", () => handleAction("run-smoke"));
document.getElementById("refreshBtn").addEventListener("click", async () => {
  await loadData();
  toast("已刷新服务端数据。 ");
});
document.getElementById("globalSearch").addEventListener("input", event => {
  state.query = event.target.value.trim();
  render();
});

loadData().catch(error => {
  document.getElementById("viewRoot").innerHTML = `<div class="empty">服务连接失败：${escapeHtml(error.message)}</div>`;
});
