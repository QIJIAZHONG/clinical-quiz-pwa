# v2.6.11 — 题目配图补充：III度房室传导阻滞心电图（开放授权）

## 本次更新

针对题干写“心电图如下 / 影像如下”但原卷没有配图的题目，按标准答案与解析中的关键特征，从开放授权医学图库找图并核对后补入；每题标注图源、作者与许可，不直接使用来源不明的图片。

### 已补配题目

- 题目：诊断学「患者，男，16岁，上感2周后出现心悸、气促，心电图如下，该心电图的诊断为」
- 标准答案：C（III度房室传导阻滞）
- 配图：`images/diagnostics-91385a4e49c2c6355d57-ecg.png`
- 来源：Wikimedia Commons《3rd degree heart block.PNG》
- 作者：Gregory Marcus, MD, MAS, FACC
- 许可：CC BY 3.0（https://creativecommons.org/licenses/by/3.0/）
- 核对要点：两条同步导联可见P波（实线箭头）与QRS波（虚线箭头）完全无关，心房率快于心室率，心室律缓慢规则，符合III度（完全性）房室传导阻滞，与题目答案和解析一致；图注中已写明图源、作者、许可与箭头含义。

### 功能改进

- 题目配图支持在 `images` 条目中填写 `caption`（自定义图注/来源署名）与 `source` / `sourceUrl` 字段；题卡配图下方优先显示自定义图注，未填写时仍显示“题目配图 · 点击查看原图”。
- 本题不再显示“原卷配图缺失”，作答前即可看到心电图；点击图片可查看原图。

### 关于“按答案去网上找图”的说明

- 可以按标准答案去开放授权图库检索，但不能只凭答案标签直接贴图：必须核对图片实际表现与题干、解析描述的关键特征一致（如本题必须是P波与QRS波完全分离的III度房室传导阻滞，而不是II度阻滞或窦性心动过缓），并记录图源与许可。
- 本次仅补配这一道心电图题；全库还有若干真正缺图的影像/心电图题，后续可按同一流程逐题核对补配，找不到合适开放授权图片的题目保留文字影像特征描述，避免用不相干图片误导。

## 版本与继承

- 站点版本 v2.6.11：资源查询参数 `20270101-v2-6-11`，SW 缓存 `clinical-quiz-pwa-20270101-v2611`，`settingsVer=2.6.11`，`data_manifest` / `skp_manifest` / `manifest.webmanifest` 均为 2.6.11。
- Android versionCode 34 / versionName 2.6.11。
- APK：`outputs/临床题库_详细解析版_20270102_v2.6.11.apk`，33,520,210 字节，SHA-256 `da6a21cbe19390d14151e20e860fe9d323e681496afff3eed483b727633d312c`。
- 答题记录继续继承：沿用同一 localStorage 键 `clinical-quiz-progress-v4-20261116-2225` 与全部题目 ID，v2.6.10 的进度、错题、收藏、笔记等自动继承。
- 题库规模保持 26,896 题 / 29 科 / 1,197 个考点；上一版慢粒白血病题（ABDE / 白细胞分类计数与异常白细胞）修正保留。

## 验证

- `node --check` 通过：`app.js`、`data_q/s05.js`。
- Edge + Playwright 回归（`work/v2611/test_v2611.cjs`）：
  - 题卡正常显示心电图（naturalWidth=482、naturalHeight=219，加载成功）；
  - 配图下方图注含 Wikimedia Commons、Gregory Marcus、CC BY 3.0 署名；
  - 不再显示“原卷配图缺失”；点击图片可打开原图查看对话框；
  - 控制台零错误，版本号显示 2.6.11；
  - 截图 `work/v2611/v2611_ecg_card.png` 排版正常。
- APK 经 aapt2 与 ZIP 校验：versionCode 34 / versionName 2.6.11，198 个 `skp_parts_q` 分片、无旧 `skp_q`，包内含 ECG 图片（147,541 字节）与 `q.images` 元数据。
