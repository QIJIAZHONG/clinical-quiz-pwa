# v2.6.8 — DeepSeek API 地址自定义与自动获取模型列表

## 新增与修复

1. **自定义 API 地址**：设置 → DeepSeek 学习助手新增「API 地址」输入框，默认 `https://api.deepseek.com`，支持 DeepSeek 官方地址与 OpenAI 兼容接口。支持 `https://host`、`https://host/v1`、带结尾斜杠，或直接粘贴完整 `https://host/v1/chat/completions`（保存/使用时自动规范化为接口根地址，避免重复拼接路径）。
2. **自动获取模型列表**：
   - 新增「获取模型列表」按钮：携带当前 API Key 请求 `{API 地址}/models`，解析 OpenAI 兼容格式 `data: [{id}]`（同时兼容 `models` 数组与纯字符串数组），填充模型输入框的 `datalist` 候选。
   - 获取成功后自动保存列表与接口地址；若当前模型在列表中则保留，否则默认选中第一个；状态栏显示已获取数量与当前模型。
   - 打开 AI 设置面板时，如果已有 API Key 且该地址尚无模型列表（或更换了地址），会自动获取一次；保存设置时若 API 地址变更且已有 Key，会清空旧候选并自动重新获取。
   - 获取失败显示具体原因：401 Key 无效、404 地址不支持、请求超时、网络/CORS 错误等；不影响手动填写模型。
3. **统一使用自定义地址**：「问 AI · 这道小题」（question-ai.js）与「生成分析报告」（app.js）均改为读取设置中的 API 地址与模型，并改进了 404/402 等错误提示。
4. **兼容旧设置**：`saved.ai` 旧版仅含 `key`/`model` 时自动补默认 `url` 与空 `models`；API Key、地址、模型、模型列表全部只保存在当前浏览器 localStorage，不上传。
5. **版本**：站点 v2.6.8（资源查询参数 `20270101-v2-6-8`，SW 缓存 `clinical-quiz-pwa-20270101-v268`）；Android versionCode 31 / versionName 2.6.8。

## 兼容与继承

- 答题记录沿用同一 localStorage 键 `clinical-quiz-progress-v4-20261116-2225` 与全部题目 ID，v2.6.7 进度、错题、收藏、笔记、个人修订与偏好完整继承。
- 题库数据与 198 个单题精析分片未改动，题库规模保持 26,896 题 / 29 科 / 1,197 个考点。

## 验证

- `node --check` 通过：app.js、question-ai.js、sw.js。
- Edge + Playwright 回归（`work/v260/test_v268.cjs`）：
  - 旧版 `{key, model}` 设置打开 AI 面板自动补默认 URL，并自动请求 `https://api.deepseek.com/models`，3 个模型填充 datalist、状态显示成功；
  - 输入完整地址 `https://mock.example.com/v1/chat/completions/` 点击获取，实际请求规范化后的 `https://mock.example.com/v1/models`，携带 `Authorization: Bearer sk-test-key`；
  - 选择 `deepseek-reasoner` 保存后，设置持久化 `url=https://mock.example.com/v1`、`model=deepseek-reasoner`、`models` 3 项；
  - 「问 AI」与「生成分析报告」的 chat 请求均命中 `https://mock.example.com/v1/chat/completions`，请求体 model 为 `deepseek-reasoner`；
  - 404 地址显示明确失败提示；恢复有效地址保存后自动重新获取成功；
  - 预置的答题记录与收藏在刷新与全部操作后仍保留。
- 桌面 1440px 与手机 390px 截图检查：设置卡片无横向溢出，API 地址输入框与按钮排版正常。
