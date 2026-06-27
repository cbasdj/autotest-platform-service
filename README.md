# AutoTest Hub 服务版 MVP

这是自动化测试平台的服务化 MVP，不再只是静态 HTML。它包含一个 Node.js HTTP 服务、REST API、JSON 数据存储和前端管理台。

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

- 静态前端服务：`public/index.html`、`public/styles.css`、`public/app.js`
- 后端 API：`server.js`
- 数据持久化：`data/db.json`
- 平台模块：质量看板、项目管理、用例管理、测试套件、任务调度、测试报告、环境配置、CI/CD 集成
- 业务闭环：创建项目、创建用例、创建环境、标记 flaky、触发测试任务、推进执行进度、生成报告、质量门禁放行/阻断

## 专家团评审后改进

- 数据安全：服务端写入改为进程内串行队列 + 临时文件原子替换，降低并发丢写和 JSON 写坏风险。
- 输入校验：新增 JSON 解析错误、请求体大小限制、枚举校验、数值范围校验和不存在套件的 400 错误。
- 任务状态：任务推进改为服务端状态机，完成后幂等生成报告，避免重复推进造成多份报告。
- 报告可信度：报告增加 `runId`、`gatePolicy`、`failedCases`、`evidence`，失败用例包含断言依据与产物路径。
- 日志结构化：日志从字符串升级为包含 `id/time/level/message/runId/reportId` 的结构化记录。
- 前端体验：项目、用例、环境新增真实表单；全局搜索可过滤当前页面；报告页支持查看详情和关联日志。

## API 摘要

```text
GET  /api/health
GET  /api/bootstrap
GET  /api/projects?q=&limit=&offset=
POST /api/projects
GET  /api/cases?q=&limit=&offset=
POST /api/cases
POST /api/cases/:id/flaky
GET  /api/tasks?q=&limit=&offset=
POST /api/runs
POST /api/runs/:id/advance
GET  /api/reports?q=&limit=&offset=
GET  /api/reports/:id
GET  /api/envs?q=&limit=&offset=
POST /api/envs
GET  /api/integrations
GET  /api/logs?runId=
```

## 验证

服务启动后运行：

```bash
"C:/Users/PC/.workbuddy/binaries/node/versions/22.22.2/node.exe" scripts/verify-api.js
```

覆盖路径：健康检查、非法套件校验、创建项目、创建用例、创建环境、标记 flaky、触发测试任务、推进执行、生成报告、读取报告详情、读取任务日志、读取统计数据。

## 下一步建议

- 引入 SQLite/PostgreSQL 替代 JSON 文件存储
- 增加用户登录、角色权限和审计日志
- 将模拟 Runner 替换为真实 Playwright/API 执行器
- 增加任务队列、定时调度和 WebSocket 实时日志
- 拆分为前端工程与后端工程，增加单元测试和接口测试
