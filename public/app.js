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
  dashboard: ["移动质量看板", "面向 Android/iOS App 的设备池、App 构建包、Appium 执行和证据报告。"],
  devices: ["设备管理", "管理 Android/iOS 真机、模拟器、云真机、占用状态和 Runner 能力。"],
  apps: ["App 构建包", "管理 APK/AAB/IPA、版本、包名、渠道、安装校验和上传记录。"],
  cases: ["移动用例", "维护 Appium 移动用例，覆盖安装、启动、权限、弱网、升级和核心业务链路。"],
  matrix: ["兼容性矩阵", "按机型、平台、OS 版本聚合移动测试覆盖率、失败热区和通过率。"],
  tasks: ["执行任务", "选择 App 构建包、移动套件和设备矩阵后触发 Appium Grid 执行。"],
  reports: ["报告中心", "查看设备维度结果、失败截图、录屏、Appium 日志、设备日志和 Crash 证据。"],
  projects: ["项目空间", "维护移动 App 项目、负责人、默认环境和质量健康度。"],
  cicd: ["CI/CD 集成", "对接 App 构建流水线，按 App 包、设备矩阵和移动门禁策略回写状态。"]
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
  if (["passed", "通过", "ready", "active", "connected", "available", "verified", "可用", "放行"].includes(normalized)) return badge(value, "green");
  if (["failed", "失败", "阻断", "error", "offline"].includes(normalized)) return badge(value, "red");
  if (["flaky", "busy", "running", "warn", "维护中"].includes(normalized)) return badge(value, "yellow");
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
  return state.data.tasks[0] || { name: "暂无任务", deviceIds: [], trigger: "-", progress: 0, stage: "空闲", status: "ready" };
}

function deviceName(id) {
  return state.data.devices.find(device => device.id === id)?.name || id;
}

function appName(id) {
  const app = state.data.apps.find(item => item.id === id);
  return app ? `${app.name} ${app.version}` : id;
}

function renderTaskTable(tasks) {
  const filtered = tasks.filter(item => includesQuery(item, ["id", "name", "suite", "appId", "status", "trigger", "runner"]));
  return shellTable(["任务", "App", "设备", "状态", "结果", "耗时", "触发"], filtered.map(item => `
    <tr><td class="name-cell"><strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.id)} · ${escapeHtml(item.runner || "Appium Grid")}</span></td><td>${escapeHtml(appName(item.appId))}</td><td>${(item.deviceIds || []).map(id => badge(deviceName(id), "blue")).join(" ")}</td><td>${statusBadge(item.status)}</td><td>${Number(item.pass || 0)} 通过 / ${Number(item.fail || 0)} 失败</td><td>${escapeHtml(item.duration)}</td><td>${escapeHtml(item.trigger)}</td></tr>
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
      <div class="card-head"><div><h3>Appium 执行控制台</h3><p>锁设备、安装包、启动 UIAutomator2/XCUITest、采集移动证据。</p></div>${statusBadge(task.status)}</div>
      <div class="card-body run-panel">
        <div class="run-status">
          <h4>${escapeHtml(task.stage || "空闲")}</h4>
          <p>最近任务：${escapeHtml(task.name)} / ${(task.deviceIds || []).map(deviceName).join("、") || "暂无设备"}</p>
          <div class="progress-wrap" style="margin-top:18px;"><div class="progress-bar" style="width:${Number(task.progress || 0)}%"></div></div>
          <p style="margin-top:10px;">进度 ${Number(task.progress || 0)}%</p>
        </div>
        <div class="top-actions" style="justify-content:flex-start;">
          <button class="btn primary" data-action="run-mobile-smoke">执行移动冒烟</button>
          <button class="btn" data-action="run-android">Android 矩阵</button>
          <button class="btn" data-action="run-ios">iOS 回归</button>
          <button class="btn warn" data-action="mark-flaky">标记 Flaky</button>
        </div>
        <div class="log-box">${renderLogs(state.data.logs)}</div>
      </div>
    </div>
  `;
}

function formCard(type) {
  if (type === "device") {
    return `<div class="card"><div class="card-head"><div><h3>登记设备</h3><p>登记本地真机或云真机能力。</p></div></div><div class="card-body"><form class="form-grid" data-form="device"><div class="field"><label>设备名称</label><input name="name" required value="新 Android 真机" /></div><div class="field"><label>平台</label><select name="platform"><option>Android</option><option>iOS</option></select></div><div class="field"><label>系统版本</label><input name="osVersion" value="14" /></div><div class="field"><label>型号</label><input name="model" value="Demo Device" /></div><div class="field"><label>UDID</label><input name="udid" value="demo-device-udid" /></div><div class="field"><label>位置</label><select name="location"><option>local-lab</option><option>cloud-device</option></select></div><button class="btn primary" type="submit">登记设备</button></form></div></div>`;
  }
  if (type === "app") {
    return `<div class="card"><div class="card-head"><div><h3>上传 App 构建包</h3><p>MVP 用 URL/路径模拟 APK/IPA 制品。</p></div></div><div class="card-body"><form class="form-grid" data-form="app"><div class="field"><label>App 名称</label><input name="name" required value="移动电商 Android" /></div><div class="field"><label>平台</label><select name="platform"><option>Android</option><option>iOS</option></select></div><div class="field"><label>包类型</label><select name="packageType"><option>APK</option><option>AAB</option><option>IPA</option></select></div><div class="field"><label>包名 / Bundle ID</label><input name="packageName" value="com.demo.mall" /></div><div class="field"><label>版本</label><input name="version" value="2.9.0" /></div><div class="field"><label>制品路径</label><input name="artifactUrl" value="artifacts/apps/demo.apk" /></div><button class="btn primary" type="submit">上传构建包</button></form></div></div>`;
  }
  if (type === "case") {
    return `<div class="card"><div class="card-head"><div><h3>新建移动用例</h3><p>描述 Appium 步骤、权限、弱网、安装升级等场景。</p></div></div><div class="card-body"><form class="form-grid" data-form="case"><div class="field"><label>用例名称</label><input name="name" required value="新增移动 App 用例" /></div><div class="field"><label>平台</label><select name="platform"><option>Both</option><option>Android</option><option>iOS</option></select></div><div class="field"><label>模块</label><input name="module" value="演示模块" /></div><div class="field"><label>优先级</label><select name="priority"><option>P0</option><option selected>P1</option><option>P2</option></select></div><div class="field" style="grid-column:1/-1;"><label>Appium 步骤</label><textarea name="steps">Install app\nLaunch app\nTap login\nAssert home page visible</textarea></div><button class="btn primary" type="submit">创建移动用例</button></form></div></div>`;
  }
  if (type === "project") {
    return `<div class="card"><div class="card-head"><div><h3>新建移动项目</h3><p>项目空间用于隔离 App、设备矩阵与报告。</p></div></div><div class="card-body"><form class="form-grid" data-form="project"><div class="field"><label>项目名称</label><input name="name" required value="新移动 App 项目" /></div><div class="field"><label>负责人</label><input name="owner" value="移动质量组" /></div><div class="field"><label>默认环境</label><select name="env"><option>staging</option><option>test</option><option>pre</option></select></div><div class="field"><label>健康度</label><input name="health" type="number" min="0" max="100" value="90" /></div><button class="btn primary" type="submit">创建项目</button></form></div></div>`;
  }
  return "";
}

const views = {
  dashboard() {
    const stats = state.data.stats;
    return `
      <div class="grid cols-4">
        ${metricCard("移动通过率", `${stats.passRate}%`, "按设备 × 用例矩阵统计")}
        ${metricCard("可用设备", stats.availableDevices, `Android ${stats.androidDevices} / iOS ${stats.iosDevices}`)}
        ${metricCard("App 构建包", stats.appBuilds, "APK/AAB/IPA 制品已纳管")}
        ${metricCard("移动门禁阻断", stats.blocked, "P0/Crash/安装失败/通过率门禁")}
      </div>
      <div class="grid main" style="margin-top:16px;">
        <div class="card"><div class="card-head"><div><h3>最新移动执行任务</h3><p>任务由服务端锁定设备并推进 Appium 状态机。</p></div><button class="btn primary" data-action="run-mobile-smoke">执行移动冒烟</button></div>${renderTaskTable(state.data.tasks)}</div>
        <div class="run-panel">${renderRunPanel()}<div class="card"><div class="card-head"><div><h3>移动测试链路</h3><p>从构建包到设备矩阵再到证据报告。</p></div></div><div class="card-body"><div class="pipeline"><div class="pipe-step"><strong>上传 App</strong><span>APK / AAB / IPA</span></div><div class="pipe-step"><strong>选择设备</strong><span>Android / iOS 真机池</span></div><div class="pipe-step"><strong>Appium 会话</strong><span>UIAutomator2 / XCUITest</span></div><div class="pipe-step"><strong>采集证据</strong><span>截图 / 录屏 / 日志</span></div><div class="pipe-step"><strong>门禁决策</strong><span>放行 / 阻断</span></div></div></div></div></div>
      </div>
    `;
  },
  devices() {
    const devices = state.data.devices.filter(item => includesQuery(item, ["id", "name", "platform", "osVersion", "model", "manufacturer", "status", "udid"]));
    return `<div class="grid main"><div class="card"><div class="card-head"><div><h3>设备池</h3><p>展示真机、云真机、占用状态、电量、网络和 Runner。</p></div></div>${shellTable(["设备", "平台", "系统", "型号", "状态", "电量", "Runner"], devices.map(item => `<tr><td class="name-cell"><strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.id)} · ${escapeHtml(item.udid)}</span></td><td>${badge(item.platform, item.platform === "iOS" ? "blue" : "green")}</td><td>${escapeHtml(item.osVersion)}</td><td>${escapeHtml(item.model)}</td><td>${statusBadge(item.status)}</td><td>${item.battery}% / ${escapeHtml(item.network)}</td><td>${escapeHtml(item.runner)}</td></tr>`))}</div>${formCard("device")}</div>`;
  },
  apps() {
    const apps = state.data.apps.filter(item => includesQuery(item, ["id", "name", "platform", "packageType", "packageName", "version", "channel", "status"]));
    return `<div class="grid main"><div class="card"><div class="card-head"><div><h3>App 构建包</h3><p>纳管移动制品，供 CI/CD 和测试任务选择。</p></div></div>${shellTable(["构建包", "平台", "类型", "包名", "版本", "渠道", "状态"], apps.map(item => `<tr><td class="name-cell"><strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.id)} · ${escapeHtml(item.artifactUrl)}</span></td><td>${badge(item.platform, item.platform === "iOS" ? "blue" : "green")}</td><td>${escapeHtml(item.packageType)}</td><td>${escapeHtml(item.packageName)}</td><td>${escapeHtml(item.version)} (${escapeHtml(item.buildNumber)})</td><td>${escapeHtml(item.channel)}</td><td>${statusBadge(item.status)}</td></tr>`))}</div>${formCard("app")}</div>`;
  },
  cases() {
    const tabs = ["all", "Android", "iOS", "Both", "flaky"];
    const labels = { all: "全部", Android: "Android", iOS: "iOS", Both: "双端", flaky: "Flaky" };
    const cases = state.data.cases.filter(item => (state.activeCaseType === "all" || item.platform === state.activeCaseType || item.status === state.activeCaseType) && includesQuery(item, ["id", "name", "platform", "module", "priority", "status"]));
    return `<div class="tabs">${tabs.map(item => `<button class="tab ${state.activeCaseType === item ? "active" : ""}" data-case-tab="${item}">${labels[item]}</button>`).join("")}</div><div class="grid main"><div class="card"><div class="card-head"><div><h3>移动 App 用例</h3><p>覆盖安装、启动、权限、弱网、升级和业务链路。</p></div></div>${shellTable(["用例", "平台", "模块", "优先级", "稳定性", "最近更新"], cases.map(item => `<tr><td class="name-cell"><strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.id)} · ${escapeHtml(item.type)}</span></td><td>${badge(item.platform, item.platform === "iOS" ? "blue" : item.platform === "Android" ? "green" : "")}</td><td>${escapeHtml(item.module)}</td><td>${badge(item.priority, item.priority === "P0" ? "red" : "yellow")}</td><td>${item.passRate}% ${statusBadge(item.status)}</td><td>${escapeHtml(item.updated)}</td></tr>`))}</div>${formCard("case")}</div>`;
  },
  matrix() {
    const matrix = state.data.matrix.filter(item => includesQuery(item, ["deviceId", "deviceName", "platform", "osVersion", "model", "status"]));
    return `<div class="card"><div class="card-head"><div><h3>兼容性矩阵</h3><p>按设备维度聚合通过率、覆盖与最近任务。</p></div><button class="btn primary" data-action="run-mobile-smoke">执行矩阵冒烟</button></div>${shellTable(["设备", "平台", "OS", "型号", "状态", "通过率", "最近任务"], matrix.map(item => `<tr><td class="name-cell"><strong>${escapeHtml(item.deviceName)}</strong><span>${escapeHtml(item.deviceId)}</span></td><td>${badge(item.platform, item.platform === "iOS" ? "blue" : "green")}</td><td>${escapeHtml(item.osVersion)}</td><td>${escapeHtml(item.model)}</td><td>${statusBadge(item.status)}</td><td>${item.passRate}% (${item.pass}/${item.fail})</td><td>${escapeHtml(item.lastRun || "暂无")}</td></tr>`))}</div>`;
  },
  tasks() {
    return `<div class="grid main"><div class="card"><div class="card-head"><div><h3>移动执行任务</h3><p>任务会选择构建包、锁定设备并采集真机证据。</p></div><button class="btn primary" data-action="run-mobile-smoke">立即执行</button></div>${renderTaskTable(state.data.tasks)}</div>${renderRunPanel()}</div>`;
  },
  reports() {
    const reports = state.data.reports.filter(item => includesQuery(item, ["id", "task", "result", "gate", "summary", "appVersion"]));
    const selected = state.data.reports.find(item => item.id === state.selectedReportId) || reports[0];
    return `<div class="grid main"><div class="card"><div class="card-head"><div><h3>移动报告中心</h3><p>报告包含设备结果、失败证据、录屏、日志和 Crash 信息。</p></div><button class="btn" data-action="refresh">刷新报告</button></div>${shellTable(["报告", "任务", "App", "结果", "通过率", "门禁", "操作"], reports.map(item => `<tr><td class="name-cell"><strong>${escapeHtml(item.id)}</strong><span>${escapeHtml(item.summary)}</span></td><td>${escapeHtml(item.task)}</td><td>${escapeHtml(item.appVersion || "-")}</td><td>${statusBadge(item.result)}</td><td>${item.passRate}%</td><td>${statusBadge(item.gate)}</td><td><button class="btn" data-report-id="${escapeHtml(item.id)}">查看详情</button></td></tr>`))}</div>${renderReportDetail(selected)}</div>`;
  },
  projects() {
    const projects = state.data.projects.filter(item => includesQuery(item, ["id", "name", "owner", "env", "status"]));
    return `<div class="grid main"><div class="card"><div class="card-head"><div><h3>移动项目空间</h3><p>项目空间用于隔离 App、设备矩阵和报告。</p></div></div>${shellTable(["项目", "负责人", "默认环境", "健康度", "状态"], projects.map(item => `<tr><td class="name-cell"><strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.id)}</span></td><td>${escapeHtml(item.owner)}</td><td>${escapeHtml(item.env)}</td><td>${item.health}%</td><td>${statusBadge(item.status)}</td></tr>`))}</div>${formCard("project")}</div>`;
  },
  cicd() {
    return `<div class="grid main"><div class="card"><div class="card-head"><div><h3>移动 CI/CD 集成</h3><p>App 构建流水线可传 appId、suiteId、deviceIds 触发移动测试。</p></div><button class="btn primary" data-action="run-ci">模拟 CI 触发</button></div>${shellTable(["集成", "连接状态", "移动门禁策略", "回调"], state.data.integrations.map(item => `<tr><td class="name-cell"><strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.id)}</span></td><td>${statusBadge(item.status)}</td><td>${escapeHtml(item.gate)}</td><td>${escapeHtml(item.callback)}</td></tr>`))}</div><div class="card"><div class="card-head"><div><h3>接入示例</h3><p>真实流水线可直接调用服务接口。</p></div></div><div class="card-body"><div class="log-box">curl -X POST http://localhost:8787/api/runs<br />  -H "content-type: application/json"<br />  -d '{"suiteId":"MS-001","appId":"APP-001","deviceIds":["DEV-001","DEV-003"],"trigger":"CI/CD"}'</div></div></div></div>`;
  }
};

function renderReportDetail(report) {
  if (!report) return `<div class="card"><div class="card-head"><div><h3>报告详情</h3><p>暂无报告。</p></div></div><div class="card-body"><div class="empty">执行一次移动任务后会生成报告详情</div></div></div>`;
  const failedRows = (report.failedCases || []).map(item => `<tr><td class="name-cell"><strong>${escapeHtml(item.caseName)}</strong><span>${escapeHtml(item.caseId)}</span></td><td>${badge(item.platform)}</td><td>${escapeHtml(item.deviceName)}</td><td>${statusBadge(item.status)}</td><td>${escapeHtml(item.assertion)}</td></tr>`);
  const deviceRows = (report.deviceResults || []).map(item => `<tr><td class="name-cell"><strong>${escapeHtml(item.deviceName)}</strong><span>${escapeHtml(item.deviceId)} · ${escapeHtml(item.runner)}</span></td><td>${badge(item.platform)}</td><td>${escapeHtml(item.osVersion)}</td><td>${statusBadge(item.status)}</td><td>${item.pass} / ${item.fail}</td></tr>`);
  return `<div class="card"><div class="card-head"><div><h3>报告详情：${escapeHtml(report.id)}</h3><p>${escapeHtml(report.summary)}</p></div>${statusBadge(report.gate)}</div><div class="card-body"><p><strong>移动门禁：</strong>${escapeHtml(report.gatePolicy || "P0 失败或设备通过率低于 90% 阻断")}</p><p><strong>证据根目录：</strong>${escapeHtml(report.evidence?.artifactsRoot || "暂无")}</p><div style="margin-top:14px;">${shellTable(["设备", "平台", "OS", "状态", "通过/失败"], deviceRows)}</div><div style="margin-top:14px;">${shellTable(["失败用例", "平台", "设备", "状态", "失败依据"], failedRows)}</div><div class="log-box" style="margin-top:14px;">${renderLogs(state.data.logs, report.runId)}</div></div></div>`;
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
    if (form.dataset.form === "device") await api("/api/devices", { method: "POST", body: payload });
    if (form.dataset.form === "app") await api("/api/apps", { method: "POST", body: payload });
    if (form.dataset.form === "case") await api("/api/cases", { method: "POST", body: payload });
    await loadData();
    toast("表单已提交并持久化。 ");
  } catch (error) {
    toast(`提交失败：${error.message}`);
  }
}

async function handleAction(action) {
  try {
    if (action === "run-mobile-smoke") await startRun({ suiteId: "MS-001", appId: state.data.apps[0]?.id, trigger: "手动" });
    if (action === "run-android") await startRun({ suiteId: "MS-002", appId: state.data.apps.find(app => app.platform === "Android")?.id, trigger: "手动" });
    if (action === "run-ios") await startRun({ suiteId: "MS-003", appId: state.data.apps.find(app => app.platform === "iOS")?.id, trigger: "手动" });
    if (action === "run-ci") await startRun({ suiteId: "MS-001", appId: state.data.apps[0]?.id, trigger: "CI/CD" });
    if (action === "mark-flaky") await markFirstReadyCaseFlaky();
    if (action === "refresh") await loadData();
    if (!["run-mobile-smoke", "run-android", "run-ios", "run-ci", "refresh"].includes(action)) {
      await loadData();
      toast("操作已写入服务端数据。 ");
    }
  } catch (error) {
    toast(`操作失败：${error.message}`);
  }
}

async function startRun(payload) {
  if (state.currentRunId) {
    toast("已有移动任务正在执行，请等待完成。 ");
    return;
  }
  const task = await api("/api/runs", { method: "POST", body: payload });
  state.currentRunId = task.id;
  toast("移动任务已创建，正在锁定设备并启动 Appium。 ");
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
        toast(updated.status === "passed" ? "移动执行完成：门禁放行。" : "移动执行完成：门禁阻断。 ");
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
    toast("当前没有可标记的移动用例。 ");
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

document.getElementById("quickRunBtn").addEventListener("click", () => handleAction("run-mobile-smoke"));
document.getElementById("refreshBtn").addEventListener("click", async () => {
  await loadData();
  toast("已刷新移动测试平台数据。 ");
});
document.getElementById("globalSearch").addEventListener("input", event => {
  state.query = event.target.value.trim();
  render();
});

loadData().catch(error => {
  document.getElementById("viewRoot").innerHTML = `<div class="empty">服务连接失败：${escapeHtml(error.message)}</div>`;
});
