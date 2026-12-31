# 临床题库 PWA · Clinical Quiz PWA

**中文名：临床题库 PWA ｜ English name: Clinical Quiz PWA**

A local-first clinical medical quiz PWA with an offline question bank, knowledge-point library, and Android WebView wrapper. No backend server is required; study progress stays in the local browser.

一个面向医学/临床考试的本地优先刷题应用：**离线 JSON 题库 + 可安装 PWA + Android WebView 封装**，不依赖后端服务器，学习记录只保存在本机浏览器。

当前版本：**v2.6.6**（2026-12-31）  
题库规模：**26,896 题** · **1,197 个考点** · **29 个学科** · **657 道多选题**

<p>
  <img src="docs/screenshots/desktop-home.png" alt="桌面端首页" width="68%" />
  <img src="docs/screenshots/mobile-home.png" alt="移动端首页" width="24%" />
</p>

| 移动端：长考点两行紧凑排布 | 共用题干题组（四小题轮播） | 桌面端：外观与字体设置 |
| --- | --- | --- |
| <img src="docs/screenshots/mobile-long-kp.png" width="240" /> | <img src="docs/screenshots/shared-group.png" width="240" /> | <img src="docs/screenshots/font-settings.png" width="360" /> |

---

## 功能特性

- **多种练习模式**
  - 按学科 / 题型 / 章节 / 考点筛选（章节与题型支持连续多选、结果累加，面板不误关闭）
  - 题目顺序设置：按章节顺序（人卫教材 篇 → 章 → 节）或随机顺序（当前筛选范围内稳定打乱，可重新洗牌）
  - 单选、多选、判断等题型支持
  - 手动提交判题，或开启「答对自动下一题」
  - 共用题干题组（A3/A4/B1 等）公共题干面板 + 小题轮播，逐题作答、逐题精析
  - 桌面端底部固定「上一题 / 下一题 / 答题卡」翻题栏，随题卡区自适应对齐；左侧学科栏独立滚动并自动定位当前学科
- **学习管理**
  - 自动记录答题进度、正确率、连续学习天数
  - 错题本、收藏夹、手动笔记、笔记夹
  - 学习数据导入 / 导出 / 备份（仅本机处理）
  - 答题卡、题目序号跳转、题目搜索
- **考点与知识库**
  - 1,197 个叶子考点，支持考点详情、章节导航、知识地图与跨章搜索（含「统计学与流行病学」62 个细粒度知识点与 160 条逐题精析）
  - 单题精析只保留与本题直接相关的内容：**答案病因 / 答案辨析**（如马方综合征如何导致长颅畸形、反向设问为何选“不必要”项）、**共用题干 · 病例背景**（解释共用题干与本题答案的推理关系）、逐项选项相关知识点与本题判断；可对比的体征组合题/疾病选项题自动生成**选项对比表**（如语颤/叩诊/呼吸音组合逐项对应大叶性肺炎实变、胸腔积液、肺气肿、肺内空洞等），原解析缺少逐项表格的题目也从原解析逐项抽取补齐；章节已有发病机制链时不再重复显示同义因果链
  - 题目信息条展示考点路径，来源浮层展示题号 / 页码 / 来源文件
  - 考点行紧凑展示，长考点最多两行省略，悬停可看完整标题
- **阅读与外观**
  - 浅色 / 深色主题
  - 字号：小 / 标准 / 大 / 特大
  - 字体族：跟随系统 / 默认黑体
  - 答题音效与彩虹反馈（可开关）
- **AI 学习助手（可选）**
  - 设置中填写自己的 DeepSeek API Key 后，可对当前题追问或生成学习分析报告
  - API Key 仅存储在浏览器 `localStorage`，前端直连模型服务，不经过任何第三方后端；不填则不影响普通刷题
- **PWA / Android**
  - 可添加到主屏幕离线使用（Service Worker 缓存）
  - Android WebView 壳支持文件导入 / 导出与返回键处理

## 仓库结构

```text
clinical-quiz-pwa/
├─ web/                     # 可直接部署的 PWA 站点（纯静态）
│  ├─ index.html            # 应用入口
│  ├─ app.js                # 应用主逻辑
│  ├─ styles.css / design_v2.css / design_v3.css
│  ├─ sw.js                 # Service Worker 离线缓存
│  ├─ manifest.webmanifest
│  ├─ data_manifest.js      # 题库索引
│  ├─ data_q/               # 题库分片（按学科拆分）
│  ├─ kb_manifest.js / kb_q/    # 考点知识库
│  ├─ kg_manifest.js / kg_q/    # 知识关系图
│  ├─ skp_manifest.js / skp_q/ / skp_concepts.js  # 题目—考点映射
│  ├─ images/               # 题目配图
│  ├─ question-ai.js        # DeepSeek 学习助手
│  ├─ answer_etiology.js    # 单题精析·逐题人工校订答案病因
│  ├─ analysis_plus.js      # 单题精析·共用题干关系与逐项选项对比表（人工校订）
│  ├─ image_supplements.js / sfx.js
│  └─ 使用说明.txt
├─ android/                 # Android WebView 壳源码（Gradle）
│  ├─ build.gradle / settings.gradle / gradle.properties
│  └─ app/
│     ├─ build.gradle
│     └─ src/main/
│        ├─ AndroidManifest.xml
│        ├─ java/cn/lazynote/clinicalquiz/MainActivity.java
│        └─ res/
├─ docs/screenshots/        # README 截图
├─ LICENSE                  # MIT（仅覆盖代码）
└─ NOTICE                   # 题库内容权利说明
```

> `android/app/src/main/assets/` 未提交，以免 138MB 题库重复存两份；构建前从 `web/` 同步即可（见下文）。

## 本地运行（PWA）

站点是纯静态文件 + 分片 JSON/JS，**不能直接双击 `web/index.html`**（浏览器对 `file://` 的 `fetch` 有限制），请用本地静态服务器：

```bash
# 任选其一
python -m http.server 8080 --directory web
npx serve web
```

然后打开 <http://localhost:8080>。

部署到 GitHub Pages / 任意静态托管：将 `web/` 目录作为站点根目录即可；首次加载后 Service Worker 会缓存核心资源供离线使用。

## 构建 Android APK

环境要求：

- Android SDK Platform 35（`compileSdk 35` / `targetSdk 35`，`minSdk 23`）
- JDK 17
- Gradle 8.9+（Android Studio Ladybug / Hedgehog 均可）

步骤：

1. 把 PWA 资源同步到 Android assets：

   **Windows PowerShell**

   ```powershell
   cd android
   New-Item -ItemType Directory -Force app\src\main\assets | Out-Null
   Copy-Item -Path ..\web\* -Destination app\src\main\assets -Recurse -Force
   ```

   **macOS / Linux**

   ```bash
   cd android
   rm -rf app/src/main/assets && mkdir -p app/src/main/assets
   cp -R ../web/. app/src/main/assets/
   ```

2. 构建 Debug APK：

   ```bash
   gradle assembleDebug
   # 或在 Android Studio 中打开 android/ 目录后点击 Run / Build APK
   ```

   产物路径：`android/app/build/outputs/apk/debug/app-debug.apk`。

> `MainActivity` 通过 `file:///android_asset/index.html` 加载页面，并把 `Android` 宿主的导出/恢复桥接注入为 `window.ClinicalQuizExport`。

## 数据说明

- 题库、考点、映射与配图均为构建时生成的静态 JS 分片，运行时按需加载。
- 学习进度、错题、收藏、笔记、偏好设置保存在浏览器 `localStorage`（键名 `clinical-quiz-progress-v4-20261116-2225`）；清除站点数据会重置学习记录，请先在设置中导出备份。
- 题库内容来自公开学习资料的整理与校对；如发现题目、答案或解析有误，欢迎通过 Issue 反馈，但请勿直接提交未核实的批量改写。
- 当前版本已对 26,896 题做过全库 29 科结构体检与共用题组归一；诊断学、健康评估共修补 40+20 组共用题干并清理残留脏记录；新增独立大类「统计学与流行病学」（160 题）。v2.6.3 将单题精析收束为本题专属的“答案病因 + 本题要点 + 选项相关知识点”，其余选项也逐项给出相关知识点与选/不选理由；整章通用逻辑链归入章节知识点。v2.6.4 新增共用题干病例背景与逐项选项对比表，修复共用题干题（如脊髓 T8 右侧受压题）普通解析与单题精析的题干推理，清理与题干脱节的解析套话，并去除章节知识点页重复的因果链区块。答题记录沿用同一 `localStorage` 键与既有题目 ID，旧版记录可直接继承到新版本（详见 [v2.6.5 更新说明](docs/RELEASE_v2.6.5.md)）。v2.6.5 修复章节 / 题型多选筛选（连续勾选累加，不再只剩最后一节），新增「题目顺序」设置（按章节顺序 / 随机顺序），并把全库单题精析补齐为每题专属的逐项选项知识点表与答案依据（反向设问逐项说明为何选或不选，弱题从原解析逐项抽取，不再退回空白卡片）。v2.6.6 校订诊断学问诊题「护士与该病人交谈时，应从下列哪项开始」标准答案为 A（主诉）并重写逐项解析，同步对齐全库 8 道「题库答案 / 单题精析」不一致记录，已作答记录加载时按当前标准答案自动重算对错且保留原有进度；为 T8 脊髓半切等分类题补充每个选项对应的病变/分类情况；并优化首屏默认学科（诊断学）、拆分按学科懒加载考点概念、缓存章节归属以缓解卡顿（详见 [v2.6.6 更新说明](docs/RELEASE_v2.6.6.md)）。

## 贡献

欢迎提交 Issue 或 Pull Request：

1. Fork 本仓库并创建分支（`feature/your-feature` 或 `fix/your-fix`）
2. 修改后请保留原有数据文件格式，并在本地验证页面无控制台报错
3. 提交 PR 时说明改动范围（前端 / Android / 数据修复）与测试方式

## 开源协议与免责声明

- **代码**（HTML / CSS / JavaScript / Java / Gradle 脚本等）采用 [MIT License](LICENSE)。
- **题库、解析、考点知识库、配图等内容数据不属于 MIT 授权范围**，仅用于学习交流，版权归原权利人所有；详见 [NOTICE](NOTICE)。
- 本项目与任何医学考试机构、出版社或培训平台无关；题库与解析可能存在错误，仅供学习参考，**不构成医疗建议、诊断依据或考试官方答案**。如内容侵犯了你的权益，请通过 Issue 联系删除或修改。