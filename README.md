# Mobile App Test Hub

这是面向 Android / iOS App 自动化测试的服务版 MVP。当前分支将原 Web/API 自动化测试平台改造为移动 App 测试平台，核心围绕设备池、App 构建包、移动用例、Appium 执行、兼容性矩阵和证据报告。

## 分支说明

- `main`：通用自动化测试平台服务版 MVP 基线。
- `feature/mobile-app-testing`：Android / iOS App 测试平台改造分支。

## 启动

```bash
cd autotest-platform-service
node server.js
```

推荐使用当前环境的托管 Node：

```bash
"C:/Users/PC/.workbuddy/binaries/node/versions/22.22.2/node.exe" server.js
```

启动后访问：

```text
http://localhost:8787
```

## 已实现能力

- 移动质量看板：移动通过率、可用设备、App 构建包、移动门禁阻断。
- 设备管理：Android/iOS、型号、OS、分辨率、UDID、位置、本地/云真机、占用状态、电量、网络、Runner。
- App 构建包：APK/AAB/IPA、版本、包名/Bundle ID、构建号、渠道、制品路径、校验状态。
- 移动用例：`MobileApp` 类型，用例平台支持 Android/iOS/Both，覆盖安装、启动、权限、弱网、升级和核心业务链路。
- 执行任务：按套件选择 App 构建包与设备矩阵，锁定设备后模拟 Appium Grid 执行。
- Runner 语义：Android 使用 UIAutomator2，iOS 使用 XCUITest，执行阶段包含安装包、启动会话、执行步骤、采集证据、矩阵汇总和门禁决策。
- 报告中心：设备维度结果、失败用例、截图、录屏、Appium log、device log、crash log、证据根目录和移动门禁策略。
- 兼容性矩阵：按设备、平台、OS 版本统计通过率和最近任务。
- CI/CD 集成：支持流水线通过 `appId + suiteId + deviceIds` 触发移动测试任务。

## API 摘要

```text
GET  /api/health
GET  /api/bootstrap
GET  /api/stats
GET  /api/matrix
GET  /api/projects?q=&limit=&offset=
POST /api/projects
GET  /api/devices?q=&limit=&offset=
POST /api/devices
GET  /api/apps?q=&limit=&offset=
POST /api/apps
GET  /api/cases?q=&limit=&offset=
POST /api/cases
POST /api/cases/:id/flaky
GET  /api/suites?q=&limit=&offset=
GET  /api/tasks?q=&limit=&offset=
POST /api/runs
POST /api/runs/:id/advance
GET  /api/reports?q=&limit=&offset=
GET  /api/reports/:id
GET  /api/integrations
GET  /api/logs?runId=
```

## 移动测试任务示例

```bash
curl -X POST http://localhost:8787/api/runs \
  -H "content-type: application/json" \
  -d '{"suiteId":"MS-001","appId":"APP-001","deviceIds":["DEV-001","DEV-003"],"trigger":"CI/CD"}'
```

然后推进状态机：

```bash
curl -X POST http://localhost:8787/api/runs/R-xxx/advance
```

## 验证

服务启动后运行：

```bash
"C:/Users/PC/.workbuddy/binaries/node/versions/22.22.2/node.exe" scripts/verify-api.js
```

覆盖路径：健康检查、非法套件校验、创建移动项目、登记 Android 设备、上传 APK 构建包、创建移动用例、标记 flaky、触发移动测试任务、推进 Appium 状态机、生成移动报告、读取兼容性矩阵、读取任务日志、读取移动统计数据。

## 下一步建议

- 接入真实 Appium Server / Appium Grid。
- 接入本地真机 ADB 与 iOS WebDriverAgent / XCUITest。
- 用 SQLite/PostgreSQL 替代 JSON 文件存储。
- 增加设备占用 TTL、心跳、异常回收和排队调度。
- 支持上传真实 APK/IPA 文件、签名校验、安装失败诊断。
- 增加 WebSocket 实时日志、截图/录屏产物浏览和 Crash 解析。
- 增加用户登录、角色权限、项目隔离和审计日志。
