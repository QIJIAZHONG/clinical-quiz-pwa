(() => {
  // ---------- v2.2.0 数据层：manifest 轻索引 + 学科分片懒加载 ----------
  const manifest = window.QUESTION_MANIFEST || null;
  const legacyBank = Array.isArray(window.QUESTION_BANK) ? window.QUESTION_BANK : null;
  const legacyMode = Boolean(legacyBank);
  const chunkBySubject = new Map();
  const byId = new Map();
  const mergedAlias = new Map();
  const hayCache = new Map();
  let qs = [];
  const subjects = legacyMode
    ? [...new Set(legacyBank.map(q => q.subject).filter(Boolean))].sort((a,b) => a.localeCompare(b,'zh'))
    : (manifest ? manifest.subjects.map(s => s.subject) : []);
  const subjectCountMap = new Map();
  if (manifest && !legacyMode) manifest.subjects.forEach(s => subjectCountMap.set(s.subject, s.count));
  const totalQuestionCount = legacyMode ? legacyBank.length : (manifest ? manifest.total : 0);
  const storeKey = 'clinical-quiz-progress-v4-20261116-2225';
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(storeKey) || '{}'); } catch (_) {}
  const progress = saved.progress || {};
  const favorites = new Set(saved.favorites || []);
  const edits = saved.edits || {};
  const notes = saved.notes || {};
  const correctionVersions = saved.correctionVersions || {};
  const savedView = saved.view || {};
  const savedAi = saved.ai && typeof saved.ai === 'object' ? saved.ai : {};
  const aiSettings = Object.assign({key:'', model:'deepseek-chat', url:'https://api.deepseek.com', models:[]}, savedAi);
  if (!Array.isArray(aiSettings.models)) aiSettings.models = [];
  if (!aiSettings.url || !String(aiSettings.url).trim()) aiSettings.url = 'https://api.deepseek.com';
  const DEFAULT_AI_URL = 'https://api.deepseek.com';
  const normalizeAiBaseUrl = raw => {
    let u = String(raw == null ? '' : raw).trim() || DEFAULT_AI_URL;
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    u = u.replace(/\/+$/g, '').replace(/\/(chat\/completions|models)$/i, '').replace(/\/+$/g, '');
    return u || DEFAULT_AI_URL;
  };
  const aiChatEndpoint = raw => normalizeAiBaseUrl(raw) + '/chat/completions';
  const aiModelsEndpoint = raw => normalizeAiBaseUrl(raw) + '/models';
  window.ClinicalAi = Object.assign(window.ClinicalAi || {}, {defaultUrl: DEFAULT_AI_URL, normalizeBaseUrl: normalizeAiBaseUrl, chatEndpoint: aiChatEndpoint, modelsEndpoint: aiModelsEndpoint});
  let subject = subjects.includes(savedView.subject) ? savedView.subject : (subjects.includes('诊断学') ? '诊断学' : (subjects[0] || ''));
  let mode = savedView.mode || 'all', query = savedView.query || '', sourceFilter = savedView.sourceFilter || 'all';
  let modeBeforeQuick = null; // 快捷过滤（错题/收藏）进入前的模式快照，用于再点一次取消恢复
  let questionTypeFilters = Array.isArray(savedView.questionTypeFilters) ? savedView.questionTypeFilters.slice() : (savedView.questionTypeFilter && savedView.questionTypeFilter !== 'all' ? [savedView.questionTypeFilter] : []);
  let chapterFilters = Array.isArray(savedView.chapterFilters) ? savedView.chapterFilters.slice() : (savedView.chapterFilter && savedView.chapterFilter !== 'all' ? [savedView.chapterFilter] : []);
  let chapterPanelOpen = false;
  let qtypePanelOpen = false;
  let kpFilter = null;
  // ---------- v2.3.0 章节导航状态（默认视图） ----------
  let kpTocSubject = 'all';          // 当前学科（'all' 表示学科总览）
  let kpTocPart = null;              // 当前篇
  let kpTocChapter = null;           // 当前章
  let kpTocQuery = '';               // 跨章节关键词
  let kpTocChapterQuery = '';        // 章内过滤
  let kpTocPanel = 'toc';            // 'toc'（学科/章列表） | 'chapter'（章页面）
  let kpStack = [];                  // 导航栈：{type:'toc'|'chapter'|'detail', subject,part,chapter,id,scroll}
  let kpOrigin = 'library';           // 'question' | 'settings' | 'library'
  let b1PanelOpen = false;
  let b1Collapsed = false, a4Collapsed = false, sgFocusId = null, justAnsweredId = null;
  let groupIds = Array.isArray(savedView.groupIds) ? savedView.groupIds : null;
  let groupLabel = savedView.groupLabel || '';
  let groupMode = true;
  let groupSelections = {};
  let noteTargetId = null;
  let list = [], index = Number.isFinite(Number(savedView.index)) ? Number(savedView.index) : 0, selected = null, revealed = false, editing = false;
  const prefs = Object.assign({theme:'auto', font:'normal', fontFamily:'system', kpHint:true, sound:true, order:'chapter'}, saved.prefs || {});
  prefs.order = prefs.order === 'random' ? 'random' : 'chapter';
  // v2.5.0：手动提交答案（默认开启）/ 答对自动下一题（默认关闭）
  const manualSubmit = { on: localStorage.getItem('manualSubmit') !== '0' };
  const autoNext = { on: localStorage.getItem('autoNextOnCorrect') === '1' };
  const pendingSelections = {}; // qid -> 已选但未提交的临时选择（单选字母 / 多选字母串）
  let sgMemberIndex = 0, currentSgGroupId = null;
  const AUTO_NEXT_DELAY = 800;
  let autoNextTimer = null;
  const clearPendingSelections = () => { Object.keys(pendingSelections).forEach(k => delete pendingSelections[k]); };
  const persistManual = () => { try { localStorage.setItem('manualSubmit', manualSubmit.on ? '1' : '0'); } catch (_) {} };
  const persistAutoNext = () => { try { localStorage.setItem('autoNextOnCorrect', autoNext.on ? '1' : '0'); } catch (_) {} };
  // 首次进入把默认值落盘，保证设置键存在且刷新后可读
  if (localStorage.getItem('manualSubmit') == null) persistManual();
  if (localStorage.getItem('autoNextOnCorrect') == null) persistAutoNext();
  const clearAutoNext = () => { if (autoNextTimer) { clearTimeout(autoNextTimer); autoNextTimer = null; } };
  let sgStageCount = 0;
  const sgDrag = { active:false, sx:0, sy:0, dx:0, dy:0, mouse:false };
  const finishSgDrag = () => {
    if (!sgDrag.active) return;
    sgDrag.active = false; sgDrag.mouse = false;
    const stage = $('sgStage'); if (stage) stage.classList.remove('dragging');
    const THRESH = 45;
    if (Math.abs(sgDrag.dx) >= THRESH && Math.abs(sgDrag.dx) > Math.abs(sgDrag.dy) * 1.2) {
      if (sgDrag.dx < 0 && sgMemberIndex < sgStageCount - 1) { clearAutoNext(); sgMemberIndex++; render(); }
      else if (sgDrag.dx > 0 && sgMemberIndex > 0) { clearAutoNext(); sgMemberIndex--; render(); }
    }
  };
  const attachSgStageGestures = (card, count) => {
    sgStageCount = count;
    const stage = card.querySelector('#sgStage'); if (!stage) return;
    const host = card; // 监听挂到题卡容器，确保起点落在公共面板/留白/导航按钮上时事件仍能进入手势
    host.addEventListener('touchstart', e => { const t = e.changedTouches[0]; sgDrag.active = true; sgDrag.sx = t.clientX; sgDrag.sy = t.clientY; sgDrag.dx = 0; sgDrag.dy = 0; }, { passive:true });
    host.addEventListener('touchmove', e => { if (!sgDrag.active) return; const t = e.changedTouches[0]; sgDrag.dx = t.clientX - sgDrag.sx; sgDrag.dy = t.clientY - sgDrag.sy; }, { passive:true });
    host.addEventListener('touchend', finishSgDrag);
    host.addEventListener('mousedown', e => { if (e.button !== 0) return; sgDrag.active = true; sgDrag.mouse = true; sgDrag.sx = e.clientX; sgDrag.sy = e.clientY; sgDrag.dx = 0; sgDrag.dy = 0; stage.classList.add('dragging'); });
    host.addEventListener('mousemove', e => { if (!sgDrag.mouse) return; sgDrag.dx = e.clientX - sgDrag.sx; sgDrag.dy = e.clientY - sgDrag.sy; });
  };
  if (String(savedView.groupLabel || '').startsWith('模拟考试')) { savedView.groupIds = null; savedView.groupLabel = ''; }
  const exam = {active:false, finished:false, ids:[], answers:{}, startedAt:0, deadline:0, limitMin:0, timer:null, result:null};
  const $ = id => document.getElementById(id);
  // 桌面端底部翻题栏：与右侧题卡区同宽并贴住视口底部，移动端继续使用 CSS 的整宽固定栏。
  const syncNavDock = () => {
    const nav = document.querySelector('.nav-row'), panel = document.querySelector('.quiz-panel');
    if (!nav || !panel) return;
    if (window.matchMedia('(max-width:760px)').matches || $('mainView').hidden) {
      nav.style.left = ''; nav.style.width = ''; nav.style.right = '';
      document.body.classList.remove('nav-ready');
      return;
    }
    const r = panel.getBoundingClientRect();
    if (r.width <= 0) { document.body.classList.remove('nav-ready'); return; }
    nav.style.left = Math.round(r.left) + 'px';
    nav.style.width = Math.round(r.width) + 'px';
    nav.style.right = 'auto';
    document.body.classList.add('nav-ready');
  };
  window.addEventListener('resize', syncNavDock);
  if (window.ResizeObserver) {
    const navPanel = document.querySelector('.quiz-panel');
    if (navPanel) new ResizeObserver(syncNavDock).observe(navPanel);
  }
  const sfx = (name, allow) => { try { window.ClinicalSFX && window.ClinicalSFX.play(name, allow); } catch (_) {} };
  const KB = window.KNOWLEDGE_BANK || {points:[]};
  const kpPoints = Array.isArray(KB.points) ? KB.points : [];
  const kpById = new Map(kpPoints.map(p => [p.id, p]));
  window.KNOWLEDGE_DETAILS = window.KNOWLEDGE_DETAILS || {};
  const current = q => edits[q.id] ? Object.assign({}, q, edits[q.id]) : q;
  let dataVersion = 0, listCacheKey = '', listCacheVal = null, saveTimer = null, savePending = false;
  const chapterCache = new WeakMap();
  let sourcesCacheKey = '', sourcesCacheVal = null, chapterItemsCacheKey = '', chapterItemsCacheVal = null, chapterCountCacheKey = '', chapterCountCacheVal = null, qtypeCacheKey = '', qtypeCacheVal = null;
  const migrateMergedData = () => {
    const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
    Object.keys(progress).forEach(old => {
      const to = mergedAlias.get(old); if (!to) return;
      const src = progress[old]; delete progress[old];
      if (!isObj(src)) return;
      const cur = progress[to];
      if (!isObj(cur) || (Number(src.at) || 0) > (Number(cur.at) || 0)) progress[to] = src;
    });
    [...favorites].forEach(old => { const to = mergedAlias.get(old); if (to) { favorites.delete(old); favorites.add(to); } });
    Object.keys(edits).forEach(old => {
      const to = mergedAlias.get(old); if (!to) return;
      const src = edits[old]; delete edits[old];
      if (isObj(src) && !isObj(edits[to])) edits[to] = src;
    });
    Object.keys(notes).forEach(old => {
      const to = mergedAlias.get(old); if (!to) return;
      const src = notes[old]; delete notes[old];
      if (typeof src === 'string' && src.trim()) notes[to] = notes[to] ? (notes[to].trimEnd() + '\n\n' + src) : src;
    });
  };
  migrateMergedData();

  // ---------- 分片注册 / 懒加载 ----------
  const kpTitleOf = raw => { const p = raw.kpId && kpById.get(raw.kpId); return p ? p.title : ''; };
  const hayOfRaw = raw => [raw.sharedGroupStem, raw.caseContext, raw.stem, raw.category, raw.sourceFile, raw.rationale, raw.textbookPath, raw.textbookSection, raw.topic, kpTitleOf(raw), ...Object.values(raw.options || {})].join(' ').toLowerCase();
  // ---------- v2.6.4 解析展示清理与人工精析数据 ----------
  const cleanRationaleDisplay = (s) => {
    let t = String(s || '');
    if (!t) return '';
    t = t.replace(/按本题给定答案[，,、\s]*/g, '依题意，')
         .replace(/按本题固定答案[，,、\s]*/g, '依题意，')
         .replace(/按本题答案[，,、\s]*/g, '依题意，')
         .replace(/按标准答案[，,、\s]*/g, '依正确答案，')
         .replace(/按本题要求[，,、\s]*/g, '依题意，')
         .replace(/符合本题答案[，,、\s]*/g, '符合题意，')
         .replace(/结合本题对应[，,、\s]*/g, '结合题意，')
         .replace(/题干所指节段/g, '病灶节段')
         .replace(/题干未提示/g, '本例未提供依据支持')
         .replace(/题干不支持/g, '本例表现不支持')
         .replace(/本题固定答案/g, '正确答案')
         .replace(/本题给定答案/g, '正确答案');
    return t;
  };
  const skpAnalysisMap = window.ANALYSIS_PLUS || {};
  const applyCorrectionVersions = arr => {
    (arr || qs).forEach(q => {
      if (q && q.id && q.personalCorrectionVersion && correctionVersions[q.id] !== q.personalCorrectionVersion) {
        delete edits[q.id]; correctionVersions[q.id] = q.personalCorrectionVersion;
      }
    });
  };
  const registerChunk = (subj, arr) => {
    chunkBySubject.set(subj, arr);
    let mergedLoaded = false, progressFixed = false;
    arr.forEach(q => {
      if (!q || !q.id) return;
      byId.set(q.id, q);
      knownQuestionIds.add(q.id);
      if (Array.isArray(q.mergedIds)) q.mergedIds.forEach(old => { if (old && old !== q.id) { mergedAlias.set(old, q.id); mergedLoaded = true; } });
      // v2.6.6：题库答案更正后，按当前标准答案重算已作答记录的对错，保留用户选择与作答时间
      const p = progress[q.id];
      if (p && p.answered && p.selected != null && p.selected !== '' && q.answer) {
        const ans = String(q.answer).toUpperCase();
        const sel = String(p.selected).toUpperCase();
        const ok = ans.length > 1 ? [...sel].sort().join('') === [...ans].sort().join('') : sel === ans;
        if (p.correct !== ok) { p.correct = ok; progressFixed = true; }
      }
    });
    applyCorrectionVersions(arr);
    // 题目合并别名按需迁移：旧 id 的答题/收藏/笔记/修订在对应分片加载后立即归并到新题并持久化
    if (mergedLoaded || progressFixed) { migrateMergedData(); save(); }
  };
  const loadScript = src => new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('脚本加载失败：' + src));
    document.head.appendChild(s);
  });
  const pendingLoads = new Map();
  const ensureSubject = async subj => {
    if (legacyMode) { qs = legacyBank; return; }
    if (chunkBySubject.has(subj)) { qs = chunkBySubject.get(subj); return; }
    if (pendingLoads.has(subj)) { await pendingLoads.get(subj); if (chunkBySubject.has(subj)) qs = chunkBySubject.get(subj); return; }
    const entry = manifest.subjects.find(m => m.subject === subj);
    if (!entry) return;
    const p = (async () => {
      await loadScript(entry.file);
      const chunks = window.QUESTION_CHUNKS || {};
      registerChunk(subj, chunks[subj] || []);
    })();
    pendingLoads.set(subj, p);
    try { await p; } finally { pendingLoads.delete(subj); }
    if (chunkBySubject.has(subj)) qs = chunkBySubject.get(subj);
  };
  const ensureKbDetail = async subj => {
    if (window.KNOWLEDGE_DETAILS[subj]) return window.KNOWLEDGE_DETAILS[subj];
    const file = (window.KNOWLEDGE_CHUNKS || {})[subj];
    if (file) { try { await loadScript(file); } catch (_) {} }
    return window.KNOWLEDGE_DETAILS[subj] || {};
  };
  // v2.3.0 图谱/导学懒加载（失败或缺失时优雅降级，不阻塞导航）
  window.KNOWLEDGE_GRAPH = window.KNOWLEDGE_GRAPH || {};
  const kgPending = new Map();
  const ensureGraph = async subj => {
    if (window.KNOWLEDGE_GRAPH[subj]) return window.KNOWLEDGE_GRAPH[subj];
    const chunks = window.KNOWLEDGE_GRAPH_CHUNKS && window.KNOWLEDGE_GRAPH_CHUNKS.subjects;
    const file = chunks && chunks[subj] && chunks[subj].file;
    if (!file) return null;
    if (kgPending.has(subj)) { await kgPending.get(subj); return window.KNOWLEDGE_GRAPH[subj] || null; }
    const p = (async () => { try { await loadScript(file); } catch (_) {} })();
    kgPending.set(subj, p);
    try { await p; } finally { kgPending.delete(subj); }
    return window.KNOWLEDGE_GRAPH[subj] || null;
  };
  const loadedAll = () => legacyMode ? legacyBank : [...chunkBySubject.values()].flat();

  // ---------- SKP 单题精析（与章节考点库 KB 完全分离） ----------
  const SKP_MANIFEST = window.SINGLE_KNOWLEDGE_MANIFEST || null;
  window.SINGLE_KNOWLEDGE = window.SINGLE_KNOWLEDGE || {};
  window.SINGLE_KNOWLEDGE_PARTS = window.SINGLE_KNOWLEDGE_PARTS || {};
  window.SINGLE_KNOWLEDGE_CONCEPTS = window.SINGLE_KNOWLEDGE_CONCEPTS || {};
  const skpPending = new Map();
  const skpPartPending = new Map();
  const skpPartHash = s => {
    let h = 2166136261 >>> 0;
    const str = String(s || '');
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h >>> 0;
  };
  const skpConceptsLoadedSubjects = new Set();
  const skpConceptsPending = new Map();
  const ensureSkpConcepts = async subj => {
    if (!subj || skpConceptsLoadedSubjects.has(subj)) return;
    const rel = SKP_MANIFEST && SKP_MANIFEST.chunks && SKP_MANIFEST.chunks[subj];
    if (!rel) return;
    const file = rel.replace('skp_q/', 'skp_concepts_q/');
    if (skpConceptsPending.has(file)) { await skpConceptsPending.get(file); return; }
    const p = (async () => {
      try { await loadScript(file); skpConceptsLoadedSubjects.add(subj); } catch (_) {}
    })();
    skpConceptsPending.set(file, p);
    try { await p; } finally { skpConceptsPending.delete(file); }
  };
  const ensureSkp = async (subj, qid) => {
    // v2.6.7 性能：按题号哈希只加载约 150 题的小分片，避免打开单题精析时解析整科数 MB 的 skp 文件
    const parts = SKP_MANIFEST && SKP_MANIFEST.parts;
    const n = parts && Number(parts[subj] || 0);
    const rel = SKP_MANIFEST && SKP_MANIFEST.chunks && SKP_MANIFEST.chunks[subj];
    if (n > 0 && qid && rel) {
      const base = rel.replace(/^skp_q\//, '').replace(/\.js$/, '');
      const key = base + '_' + String(skpPartHash(qid) % n).padStart(2, '0');
      const cache = window.SINGLE_KNOWLEDGE_PARTS;
      if (cache[key]) return cache[key];
      if (skpPartPending.has(key)) { await skpPartPending.get(key); return cache[key] || {}; }
      const file = ((SKP_MANIFEST && SKP_MANIFEST.partDir) || 'skp_parts_q') + '/' + key + '.js';
      const p = (async () => { try { await loadScript(file); } catch (_) {} })();
      skpPartPending.set(key, p);
      try { await p; } finally { skpPartPending.delete(key); }
      if (cache[key]) return cache[key];
    }
    if (window.SINGLE_KNOWLEDGE[subj]) return window.SINGLE_KNOWLEDGE[subj];
    if (rel) {
      if (skpPending.has(subj)) { await skpPending.get(subj); return window.SINGLE_KNOWLEDGE[subj] || {}; }
      const p = (async () => { try { await loadScript(rel); } catch (_) {} })();
      skpPending.set(subj, p);
      try { await p; } finally { skpPending.delete(subj); }
    }
    return window.SINGLE_KNOWLEDGE[subj] || {};
  };
  const skpConceptOf = kpId => (kpId && window.SINGLE_KNOWLEDGE_CONCEPTS[kpId]) || null;

  // X 型题即使还没有导入标准答案，也必须按多选题交互；已有多字母答案
  // 作为兼容判断，避免旧数据中的 X 题被当成单选题。
  const isMulti = q => Boolean(q && (q.questionType === 'X' || (typeof q.answer === 'string' && q.answer.length > 1)));
  const normalized = s => [...String(s || '')].sort().join('');
  const snapshot = () => JSON.stringify({progress, favorites:[...favorites], edits, notes, correctionVersions, ai:aiSettings, prefs, view:{subject,mode,query,sourceFilter,chapterFilters,questionTypeFilters,groupIds,groupLabel,groupMode,index}});
  const writeStore = () => { savePending = false; dataVersion++; listCacheKey = ''; try { localStorage.setItem(storeKey, snapshot()); } catch (_) {} };
  const save = () => { dataVersion++; listCacheKey = ''; savePending = true; clearTimeout(saveTimer); saveTimer = setTimeout(writeStore, 180); };
  const saveAll = () => { clearTimeout(saveTimer); writeStore(); };
  window.addEventListener('beforeunload', () => { if (savePending) writeStore(); });
  const subjectQs = () => qs;
  const isAnswered = q => Boolean(progress[q.id] && progress[q.id].answered);
  const answerMissing = q => !q.answer || !String(q.answer).trim();
  const needsReview = q => !answerMissing(q) && (q.reviewStatus === '待核对' || q.reviewStatus === '答案待核对' || q.answerStatus === '题干或选项需修复' || q.answerStatus === 'AI初答·待核对' || q.answerStatus === 'AI补全·待核对' || q.answerStatus === '来源标记·待核对' || q.answerStatus === '题干错位·待核对');
  const needsRepair = q => q.integrityStatus === '题目待修复' || q.integrityStatus === '题目待补图';
  const chapterOf = q => {
    let c = chapterCache.get(q);
    if (c === undefined) {
      c = q.textbookPath || [q.bookPart, q.bookChapter, q.bookSection].filter(Boolean).join(' > ') || q.bookChapter || q.category || q.topic || '未分类章节';
      chapterCache.set(q, c);
    }
    return c;
  };
  const typeOf = q => q.questionType || '未标注';
  const isStructuredGroup = q => Boolean(q && q.sharedGroupId && ((typeOf(q) === 'B1' && q.sharedGroupKind === 'answerOptions') || (typeOf(q) === 'A4' && Boolean(q.sharedGroupStem))));
  const shouldGroup = q => Boolean(q && q.sharedGroupId && (groupMode || isStructuredGroup(q)));
  const getSources = () => {
    if (sourcesCacheKey === subject && sourcesCacheVal) return sourcesCacheVal;
    const map = new Map();
    subjectQs().forEach(q => {
      const key = q.source;
      if (!map.has(key)) map.set(key, {key, file:q.sourceFile || key.split('/').pop(), category:q.bookPart || q.sourceCategory || q.subject || '未分类', role:q.sourceRole || '补充文件', count:0});
      map.get(key).count++;
    });
    sourcesCacheVal = [...map.values()].sort((a,b) => a.category.localeCompare(b.category,'zh') || a.file.localeCompare(b.file,'zh'));
    sourcesCacheKey = subject;
    return sourcesCacheVal;
  };
  const chineseNumber = value => {
    const map={零:0,〇:0,一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10};
    const text=String(value||''); const m=text.match(/第([零〇一二两三四五六七八九十百]+)[篇章节]/);
    if(!m)return null; const n=m[1]; if(n==='十')return 10;
    if(n.includes('十')) { const [a,b]=n.split('十'); return (a?map[a]*10:10)+(b?map[b]:0); }
    return map[n] ?? null;
  };
  const toChineseNumber = n => { const a=['零','一','二','三','四','五','六','七','八','九','十','十一','十二','十三','十四','十五','十六','十七','十八','十九','二十']; return a[n] || String(n); };
  const chapterItems = () => {
    if (chapterItemsCacheKey === subject && chapterItemsCacheVal) return chapterItemsCacheVal;
    const map=new Map();
    subjectQs().forEach((q,order)=>{
      const label=chapterOf(q);
      if(!map.has(label)) {
        const part = q.bookPart || q.textbookPart || q.sourceCategory || '';
        const chapter = q.bookChapter || q.textbookChapter || '';
        const section = q.bookSection || q.textbookSection || '';
        map.set(label,{label,part,chapter,section,
          rankPart:chineseNumber(part), rankChapter:chineseNumber(chapter), rankSection:chineseNumber(section), first:order});
      }
    });
    chapterItemsCacheVal = [...map.values()].sort((a,b)=>{
      const ap=a.rankPart==null?9999:a.rankPart, bp=b.rankPart==null?9999:b.rankPart;
      if (ap-bp) return ap-bp;
      const ac=a.rankChapter==null?9999:a.rankChapter, bc=b.rankChapter==null?9999:b.rankChapter;
      if (ac-bc) return ac-bc;
      const as=a.rankSection==null?9999:a.rankSection, bs=b.rankSection==null?9999:b.rankSection;
      if (as-bs) return as-bs;
      return a.first-b.first || a.label.localeCompare(b.label,'zh');
    });
    chapterItemsCacheKey = subject;
    return chapterItemsCacheVal;
  };
  const getChapters = () => chapterItems().map(x=>x.label);
  const hayOf = raw => {
    let h = hayCache.get(raw.id);
    if (h === undefined) { h = hayOfRaw(raw); hayCache.set(raw.id, h); }
    return h;
  };
  // ---------- 题目顺序：按教材章节顺序 / 随机顺序 ----------
  let orderEpoch = 0;
  let chapterOrderCacheKey = '', chapterOrderCacheVal = null;
  const orderHash = s => { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h >>> 0; };
  const seededShuffle = (arr, seedStr) => {
    let t = orderHash(seedStr);
    const rand = () => { t += 0x6D2B79F5; let r = Math.imul(t ^ t >>> 15, 1 | t); r ^= r + Math.imul(r ^ r >>> 7, 61 | r); return ((r ^ r >>> 14) >>> 0) / 4294967296; };
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); const tmp = a[i]; a[i] = a[j]; a[j] = tmp; }
    return a;
  };
  const chapterOrderMap = () => {
    if (chapterOrderCacheKey === subject && chapterOrderCacheVal) return chapterOrderCacheVal;
    const map = new Map();
    chapterItems().forEach((it, i) => map.set(it.label, i));
    chapterOrderCacheKey = subject; chapterOrderCacheVal = map;
    return map;
  };
  const sortRowsByChapterOrder = rows => {
    if (!rows.length) return rows;
    const rankMap = chapterOrderMap();
    const idxMap = new Map();
    const src = kpFilter ? qs : subjectQs();
    src.forEach((q, i) => { if (!idxMap.has(q.id)) idxMap.set(q.id, i); });
    return rows.slice().sort((a, b) => {
      const ca = chapterOf(a), cb = chapterOf(b);
      const ra = rankMap.has(ca) ? rankMap.get(ca) : 99999;
      const rb = rankMap.has(cb) ? rankMap.get(cb) : 99999;
      if (ra !== rb) return ra - rb;
      return (idxMap.get(a.id) ?? 0) - (idxMap.get(b.id) ?? 0);
    });
  };
  const filtered = () => {
    const coupled = ['unanswered','wrong','correct','favorite','missing','review','repair'].includes(mode);
    const gk = groupIds ? groupIds.length + ':' + groupIds[0] + ':' + groupIds[groupIds.length - 1] : '';
    const orderMode = prefs.order === 'random' ? 'random' : 'chapter';
    const seedKey = [subject, mode, sourceFilter, chapterFilters.join(','), questionTypeFilters.join(','), kpFilter || '', query, gk, orderMode, orderEpoch].join('|');
    const key = seedKey + '|' + (coupled ? dataVersion : 0);
    if (key === listCacheKey && listCacheVal) return listCacheVal;
    const qlow = query.toLowerCase();
    const base = kpFilter ? qs : subjectQs();
    let res = base.filter(raw => {
      const q = current(raw), p = progress[q.id] || {};
      if (kpFilter) { if (q.kpId !== kpFilter) return false; }
      else {
        if (sourceFilter !== 'all' && q.source !== sourceFilter) return false;
        if (chapterFilters.length && !chapterFilters.includes(chapterOf(q))) return false;
        if (questionTypeFilters.length && !questionTypeFilters.includes(typeOf(q))) return false;
      }
      if (mode === 'unanswered' && p.answered) return false;
      if (mode === 'wrong' && !(p.answered && p.correct === false)) return false;
      if (mode === 'correct' && !(p.answered && p.correct === true)) return false;
      if (mode === 'missing' && !answerMissing(q)) return false;
      if (mode === 'review' && !needsReview(q)) return false;
      if (mode === 'repair' && !needsRepair(q)) return false;
      if (mode === 'favorite' && !favorites.has(q.id)) return false;
      if (query && !hayOf(raw).includes(qlow)) return false;
      return true;
    });
    res = orderMode === 'random' ? seededShuffle(res, seedKey) : sortRowsByChapterOrder(res);
    listCacheKey = key; listCacheVal = res; return res;
  };
  const esc = s => String(s == null ? '' : s).replace(/[&<>'"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));
  const questionImages = q => (Array.isArray(q.images) ? q.images : []).filter(img => img && /^images\/[a-zA-Z0-9_./-]+\.(png|jpe?g|webp)$/i.test(img.src) && !img.src.includes('..'));
  const bindImageFallback = (card) => {
    const markBroken = (im) => {
      im.style.display = 'none';
      const fig = im.closest('.question-image');
      if (!fig) return;
      fig.classList.add('img-broken');
      const cap = fig.querySelector('figcaption');
      if (cap) cap.textContent = '配图文件缺失，可参考下方文字补充';
    };
    card.querySelectorAll('.question-image img').forEach(im => {
      im.addEventListener('error', () => markBroken(im));
      if (im.complete && im.naturalWidth === 0) markBroken(im);
    });
  };
  const renderQuestionImages = q => questionImages(q).map(img => '<figure class="question-image"><button type="button" class="question-image-open" data-question-image="'+esc(img.src)+'" aria-label="查看题目配图原图"><img src="'+esc(img.src)+'" alt="'+esc(img.alt || '题目配图')+'"'+(img.width && img.height ? ' width="'+Number(img.width)+'" height="'+Number(img.height)+'"' : '')+'></button><figcaption>'+esc(img.caption || '题目配图 · 点击查看原图')+'</figcaption></figure>').join('');
  const persistCounts = () => {
    const sq = subjectQs();
    let withAns = 0, done = 0, wrong = 0, correct = 0, unans = 0, missing = 0, review = 0, repair = 0, fav = 0, graded = 0, gradedOk = 0;
    for (let i = 0; i < sq.length; i++) {
      const q = sq[i], p = progress[q.id], ans = Boolean(q.answer && String(q.answer).trim());
      if (ans) withAns++;
      const answered = Boolean(p && p.answered);
      if (answered) { done++; if (ans) { graded++; if (p.correct) gradedOk++; } } else unans++;
      if (answered && p.correct === false) wrong++;
      if (answered && p.correct === true) correct++;
      if (!ans) missing++;
      if (ans && (q.reviewStatus === '待核对' || q.reviewStatus === '答案待核对' || q.answerStatus === '题干或选项需修复' || q.answerStatus === 'AI初答·待核对' || q.answerStatus === 'AI补全·待核对' || q.answerStatus === '来源标记·待核对' || q.answerStatus === '题干错位·待核对')) review++;
      if (q.integrityStatus === '题目待修复' || q.integrityStatus === '题目待补图') repair++;
      if (favorites.has(q.id)) fav++;
    }
    $('totalCount').textContent = sq.length;
    $('answerCount').textContent = withAns;
    $('doneCount').textContent = done;
    $('accuracy').textContent = graded ? Math.round(gradedOk / graded * 100) + '%' : '—';
    $('allModeCount').textContent = sq.length;
    $('unansweredCount').textContent = unans;
    $('wrongCount').textContent = wrong;
    $('correctCount').textContent = correct;
    $('missingCount').textContent = missing;
    $('reviewCount').textContent = review;
    $('repairCount').textContent = repair;
    $('favoriteCount').textContent = fav;
  };
  const dayKey = ts => { const d = new Date(ts); return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0'); };
  const answeredEntries = () => Object.entries(progress).filter(([id, p]) => p && p.answered);
  const dailyStats = () => {
    const byDay = new Map();
    answeredEntries().forEach(([id, p]) => {
      const k = dayKey(p.at || Date.now());
      const o = byDay.get(k) || {n:0, ok:0, bad:0};
      o.n++; if (p.correct === true) o.ok++; else if (p.correct === false) o.bad++;
      byDay.set(k, o);
    });
    return byDay;
  };
  const streakDays = byDay => {
    let streak = 0, d = new Date();
    for (let guard = 0; guard < 3650; guard++) {
      const v = byDay.get(dayKey(d.getTime()));
      if (v && v.n) { streak++; d.setDate(d.getDate() - 1); } else break;
    }
    if (!streak) {
      d = new Date(); d.setDate(d.getDate() - 1);
      for (let guard = 0; guard < 3650; guard++) {
        const v = byDay.get(dayKey(d.getTime()));
        if (v && v.n) { streak++; d.setDate(d.getDate() - 1); } else break;
      }
    }
    return streak;
  };
  const renderTodayStrip = () => {
    const el = $('todayStrip'); if (!el) return;
    const byDay = dailyStats(), today = dayKey(Date.now());
    const t = byDay.get(today) || {n:0, ok:0, bad:0};
    const graded = t.ok + t.bad;
    const sq = subjectQs();
    const wrongN = sq.filter(q => progress[q.id] && progress[q.id].answered && progress[q.id].correct === false).length;
    const favN = sq.filter(q => favorites.has(q.id)).length;
    const kpActive = kpFilter ? kpById.get(kpFilter) : null;
    const kpChip = kpActive ? '<button type="button" class="strip-chip active" data-clear-kp="1" title="清除考点筛选：' + esc(kpActive.title) + '">考点：' + esc(kpActive.title.length > 14 ? kpActive.title.slice(0, 14) + '…' : kpActive.title) + ' ✕</button>' : '';
    el.innerHTML = '<b>今日 ' + t.n + ' 题</b><span class="dot"></span><span class="strip-stat">正确率 ' + (graded ? Math.round(t.ok / graded * 100) + '%' : '—') + '</span><span class="dot"></span><span class="strip-stat">连续 ' + streakDays(byDay) + ' 天</span>'
      + (kpChip ? '<span class="dot"></span>' + kpChip : '')
      + '<span class="strip-spacer"></span>'
      + '<button type="button" class="strip-chip' + (mode === 'wrong' ? ' active' : '') + '" data-jump="wrong" aria-pressed="' + (mode === 'wrong') + '">错题 ' + wrongN + '</button>'
      + '<button type="button" class="strip-chip' + (mode === 'favorite' ? ' active' : '') + '" data-jump="favorite" aria-pressed="' + (mode === 'favorite') + '">收藏 ' + favN + '</button>'
      + ((mode === 'wrong' || mode === 'favorite') ? '<button type="button" class="strip-chip mode-exit" data-clear-mode="1">← 返回全部题目</button>' : '');
  };
  const renderStudyStats = () => {
    if (!$('statToday')) return;
    const byDay = dailyStats(), today = dayKey(Date.now());
    const t = byDay.get(today) || {n:0, ok:0, bad:0};
    const entries = answeredEntries();
    $('statToday').textContent = t.n;
    $('statTodayAcc').textContent = (t.ok + t.bad) ? Math.round(t.ok / (t.ok + t.bad) * 100) + '%' : '—';
    $('statTotal').textContent = entries.length;
    $('statStreak').textContent = streakDays(byDay);
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const key = dayKey(d.getTime());
      days.push({key, label:(d.getMonth()+1) + '/' + d.getDate(), n:(byDay.get(key) || {n:0}).n});
    }
    const max = Math.max(1, ...days.map(x => x.n));
    $('statSpark').innerHTML = days.map(x => '<div class="bar-wrap' + (x.key === today ? ' today' : '') + '" title="' + x.label + '：' + x.n + ' 题"><div class="bar" style="height:' + Math.max(3, Math.round(x.n / max * 56)) + 'px"></div><em>' + x.label + '</em></div>').join('');
    const agg = (keyFn) => {
      const map = new Map();
      entries.forEach(([id, p]) => {
        const q = byId.get(id); if (!q) return;
        const k = keyFn(q);
        const o = map.get(k) || {n:0, ok:0, bad:0};
        o.n++; if (p.correct === true) o.ok++; else if (p.correct === false) o.bad++;
        map.set(k, o);
      });
      return map;
    };
    const chap = agg(q => q.subject + '｜' + chapterOf(q));
    const weak = [...chap.entries()].filter(([, v]) => v.ok + v.bad >= 5).map(([k, v]) => ({k, n:v.ok + v.bad, pct:Math.round(v.ok / (v.ok + v.bad) * 100)})).sort((a, b) => a.pct - b.pct).slice(0, 6);
    $('statWeak').innerHTML = weak.length ? weak.map(w => '<div class="weak-item"><span class="weak-name" title="' + esc(w.k) + '">' + esc(w.k) + '</span><span class="weak-bar"><i style="width:' + Math.max(4, w.pct) + '%"></i></span><span class="weak-pct">' + w.pct + '%</span></div>').join('') : '<p class="note-description">还没有足够数据：同一章节至少作答 5 题后显示。</p>';
    const sub = agg(q => q.subject || '未分类');
    const subs = [...sub.entries()].filter(([, v]) => v.ok + v.bad > 0).map(([k, v]) => ({k, n:v.ok + v.bad, pct:Math.round(v.ok / (v.ok + v.bad) * 100)})).sort((a, b) => b.pct - a.pct);
    $('statSubjects').innerHTML = subs.length ? subs.map(w => '<div class="weak-item"><span class="weak-name">' + esc(w.k) + '（' + w.n + ' 题）</span><span class="weak-bar"><i style="width:' + Math.max(4, w.pct) + '%;background:#67b78a"></i></span><span class="weak-pct">' + w.pct + '%</span></div>').join('') : '<p class="note-description">还没有作答记录。</p>';
  };
  const fmtDuration = ms => { const m = Math.floor(ms / 60000), sec = Math.floor(ms % 60000 / 1000); return m ? m + ' 分 ' + sec + ' 秒' : sec + ' 秒'; };
  const refreshExamTimer = () => {
    if (!exam.active || exam.finished) return;
    const el = $('examTimer'), bar = $('examBar');
    if (!el || !bar) return;
    if (!exam.limitMin) { el.textContent = '不限时'; bar.classList.remove('danger'); return; }
    const left = Math.max(0, exam.deadline - Date.now());
    el.textContent = String(Math.floor(left / 60000)).padStart(2, '0') + ':' + String(Math.floor(left % 60000 / 1000)).padStart(2, '0');
    bar.classList.toggle('danger', left < 300000);
    if (left <= 0) finishExam(true);
  };
  const updateExamBar = () => {
    const bar = $('examBar'); if (!bar) return;
    const inExam = exam.active && !exam.finished;
    bar.hidden = !inExam;
    if (!inExam) return;
    const answered = exam.ids.filter(id => exam.answers[id] !== undefined && exam.answers[id] !== '').length;
    $('examProgress').textContent = '模拟考试 · 已答 ' + answered + ' / ' + exam.ids.length;
    refreshExamTimer();
  };
  const showExamResult = () => {
    const r = exam.result; if (!r) return;
    $('examScorePct').textContent = r.acc + '%';
    $('examScoreSub').textContent = '正确率（按已作答计）' + (r.blank ? ' · 未作答 ' + r.blank + ' 题' : ' · 全部作答');
    $('examScoreTotal').textContent = r.total;
    $('examScoreRight').textContent = r.right;
    $('examScoreWrong').textContent = r.wrong + r.blank;
    $('examScoreTime').textContent = fmtDuration(r.used);
    $('examScoreHint').textContent = r.acc >= 85 ? '表现很好，可以继续提高速度与覆盖面。' : r.acc >= 70 ? '基本掌握，建议重点复盘本次错题。' : r.acc >= 50 ? '存在明显薄弱点，建议按章节回看解析。' : '基础还不牢，建议降低题量，按章节逐题精练。';
    const dlg = $('examResultDialog');
    if (dlg && !dlg.open) dlg.showModal();
  };
  const finishExam = auto => {
    if (!exam.active || exam.finished) return;
    const answered = exam.ids.filter(id => exam.answers[id] !== undefined && exam.answers[id] !== '');
    if (!auto && answered.length < exam.ids.length) {
      if (!confirm('还有 ' + (exam.ids.length - answered.length) + ' 题未作答，未作答按错题计入。确认交卷吗？')) return;
    }
    exam.finished = true;
    if (exam.timer) { clearInterval(exam.timer); exam.timer = null; }
    let right = 0, wrong = 0, blank = 0;
    exam.ids.forEach(id => {
      const q = byId.get(id); if (!q) return;
      const picked = exam.answers[id];
      if (picked === undefined || picked === '') { blank++; return; }
      const answer = String(q.answer || '').toUpperCase();
      const ok = isMulti(q) ? normalized(picked) === normalized(answer) : picked === answer;
      progress[id] = {answered:true, selected:isMulti(q) ? normalized(picked) : picked, correct:answer ? ok : null, at:Date.now()};
      if (ok) right++; else wrong++;
    });
    save();
    const used = Math.max(0, Date.now() - exam.startedAt);
    const graded = right + wrong;
    exam.result = {total:exam.ids.length, right, wrong, blank, used, acc:graded ? Math.round(right / graded * 100) : 0};
    sfx('complete');
    showExamResult();
    render();
  };
  const exitExam = () => {
    if (exam.timer) { clearInterval(exam.timer); exam.timer = null; }
    clearAutoNext();
    exam.active = false; exam.finished = false; exam.ids = []; exam.answers = {}; exam.result = null;
    const bar = $('examBar'); if (bar) { bar.hidden = true; bar.classList.remove('danger'); }
  };
  const startExam = () => {
    clearAutoNext();
    if (exam.active && !exam.finished) {
      if (!confirm('当前考试还没有交卷，重新开始会放弃本次作答。继续吗？')) return;
      exitExam();
    }
    const scope = $('examScope') ? $('examScope').value : 'filtered';
    const base = scope === 'subject' ? subjectQs() : filtered();
    const reps = groupedRepresentatives(base).filter(q => !(shouldGroup(q) && groupMembers(q).length > 1));
    if (!reps.length) { $('examStatus').textContent = '当前范围没有可用题目'; return; }
    const want = Math.max(5, Math.min(300, Number($('examCount') && $('examCount').value) || 100));
    const picked = reps.slice().sort(() => Math.random() - .5).slice(0, Math.min(want, reps.length));
    exam.active = true; exam.finished = false; exam.ids = picked.map(q => q.id); exam.answers = {};
    exam.startedAt = Date.now();
    exam.limitMin = Math.max(0, Number($('examLimit') && $('examLimit').value) || 0);
    exam.deadline = exam.limitMin ? exam.startedAt + exam.limitMin * 60000 : 0;
    exam.result = null;
    groupIds = null; groupLabel = '';
    groupIds = exam.ids.slice(); groupLabel = '模拟考试 · ' + picked.length + ' 题';
    mode = 'all'; index = 0; selected = null; revealed = false; editing = false;
    if (exam.timer) clearInterval(exam.timer);
    exam.timer = setInterval(refreshExamTimer, 1000);
    $('examStatus').textContent = '考试进行中：' + picked.length + ' 题' + (exam.limitMin ? '，限时 ' + exam.limitMin + ' 分钟' : '');
    sfx('start');
    closeSettings();
    render();
    window.scrollTo(0, 0);
  };
  const applyPrefs = () => {
    const dark = prefs.theme === 'dark' || (prefs.theme === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.dataset.fontFamily = prefs.fontFamily || 'system';
    document.body.dataset.font = prefs.font || 'normal';
    const kpOn = prefs.kpHint !== false;
    const soundOn = prefs.sound !== false;
    document.body.dataset.kpHint = kpOn ? 'on' : 'off';
    document.body.dataset.sound = soundOn ? 'on' : 'off';
    document.querySelectorAll('#themeSeg [data-theme]').forEach(b => b.classList.toggle('active', b.dataset.theme === prefs.theme));
    document.querySelectorAll('#fontSeg [data-font]').forEach(b => b.classList.toggle('active', b.dataset.font === (prefs.font || 'normal')));
    document.querySelectorAll('#fontFamilySeg [data-font-family]').forEach(b => { const on = b.dataset.fontFamily === (prefs.fontFamily || 'system'); b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
    document.querySelectorAll('#kpHintSeg [data-kphint]').forEach(b => b.classList.toggle('active', (b.dataset.kphint === 'on') === kpOn));
    document.querySelectorAll('#soundSeg [data-sound]').forEach(b => b.classList.toggle('active', (b.dataset.sound === 'on') === soundOn));
    document.querySelectorAll('#manualSubmitSeg [data-manual-submit]').forEach(b => { const on=(b.dataset.manualSubmit==='on')===manualSubmit.on; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
    document.querySelectorAll('#autoNextSeg [data-auto-next]').forEach(b => { const on=(b.dataset.autoNext==='on')===autoNext.on; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
    document.querySelectorAll('#orderSeg [data-order]').forEach(b => { const on = b.dataset.order === (prefs.order === 'random' ? 'random' : 'chapter'); b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
    if (window.ClinicalSFX && typeof window.ClinicalSFX.setEnabled === 'function') {
      try { window.ClinicalSFX.setEnabled(soundOn); } catch (_) {}
    }
  };
  const bindTodayStrip = () => {
    const el = $('todayStrip'); if (!el || el.dataset.bound) return;
    el.dataset.bound = '1';
    el.addEventListener('click', event => {
      if (exam.active && !exam.finished) { alert('模拟考试进行中，请先交卷或退出考试。'); return; }
      const clearKp = event.target.closest('[data-clear-kp]');
      if (clearKp) {
        kpFilter = null; groupIds = null; groupLabel = ''; index = 0; selected = null; revealed = false; editing = false;
        sfx('tab'); render(); return;
      }
      const clearMode = event.target.closest('[data-clear-mode]');
      if (clearMode) {
        modeBeforeQuick = null; mode = 'all'; groupIds = null; groupLabel = ''; selected = null; revealed = false; editing = false;
        sfx('tab'); render(); return;
      }
      const b = event.target.closest('[data-jump]'); if (!b) return;
      const target = b.dataset.jump;
      if (mode === target) {
        // 再点一次：取消快捷过滤，恢复进入前的模式/范围；进入前若是错题/收藏则回到 all
        const prev = modeBeforeQuick; modeBeforeQuick = null;
        const safePrev = prev && ['wrong', 'favorite', 'correct'].includes(prev.mode) ? null : prev;
        mode = safePrev ? safePrev.mode : 'all';
        groupIds = safePrev ? safePrev.groupIds : null;
        groupLabel = safePrev ? safePrev.groupLabel : '';
        selected = null; revealed = false; editing = false;
        if (safePrev && safePrev.qid != null) {
          const idx = list.findIndex(r => r.id === safePrev.qid || (shouldGroup(r) && groupMembers(r).some(m => m.id === safePrev.qid)));
          index = idx >= 0 ? idx : 0;
        }
      } else {
        modeBeforeQuick = { mode, groupIds, groupLabel, index, qid: list[index] ? list[index].id : null };
        mode = target; groupIds = null; groupLabel = ''; index = 0; selected = null; revealed = false; editing = false;
      }
      sfx('tab'); render();
    });
  };
  const keepActiveSubjectVisible = () => {
    const tabs = $('subjectTabs'), side = $('subjectDrawer');
    if (!tabs || !side) return;
    const active = tabs.querySelector('.subject-tab.active');
    if (!active) return;
    const isScrollable = el => el && el.scrollHeight > el.clientHeight + 2 && getComputedStyle(el).overflowY !== 'visible';
    const scroller = isScrollable(tabs) ? tabs : (isScrollable(side) ? side : null);
    if (!scroller) return;
    const r = active.getBoundingClientRect(), sr = scroller.getBoundingClientRect();
    const pad = 12;
    if (r.top < sr.top + pad) scroller.scrollTop -= (sr.top + pad - r.top);
    else if (r.bottom > sr.bottom - pad) scroller.scrollTop += (r.bottom - (sr.bottom - pad));
  };
  const renderSubjects = () => {
    $('subjectTabs').innerHTML = subjects.map(s => '<button class="subject-tab ' + (s===subject?'active':'') + '" data-subject="' + s + '"><span>' + s + '</span><em>' + (subjectCountMap.get(s) || 0) + '</em></button>').join('');
    $('subjectTabs').querySelectorAll('.subject-tab[data-subject]').forEach(b => b.onclick = async () => {
      if (exam.active && !exam.finished) { alert('模拟考试进行中，请先交卷或退出考试再切换科目。'); return; }
      const target = b.dataset.subject;
      subject = target; mode='all'; sourceFilter='all'; chapterFilters=[]; questionTypeFilters=[]; kpFilter=null; query=''; groupIds=null; groupLabel=''; $('searchInput').value=''; index=0; selected=null; revealed=false; editing=false; chapterPanelOpen=false; qtypePanelOpen=false; closeSubjectDrawer();
      const card = $('questionCard');
      if (card) card.innerHTML = '<div class="empty-state"><div class="empty-icon">⌁</div><h3>正在载入…</h3><p>请稍候</p></div>';
      try { await ensureSubject(target); } catch (err) {
        if (card) card.innerHTML = '<div class="empty-state"><div class="empty-icon">✕</div><h3>题目加载失败</h3><p>' + esc(err && err.message || '请刷新重试') + '</p></div>';
        return;
      }
      sfx('tab'); render();
    });
    requestAnimationFrame(keepActiveSubjectVisible);
  };
  const renderSourceSelect = () => {
    const select = $('sourceSelect');
    const sources = getSources();
    const groups = new Map();
    sources.forEach(s => { if (!groups.has(s.category)) groups.set(s.category, []); groups.get(s.category).push(s); });
    select.innerHTML = '<option value="all">全部原始文件（' + subjectQs().length + '）</option>' +
      [...groups.entries()].map(([category, items]) => '<optgroup label="' + esc(category) + '">' +
        items.map(s => '<option value="' + esc(s.key) + '">' + (s.role === '主文件' ? '★ ' : '') + esc(s.file) + '（' + s.count + '）</option>').join('') + '</optgroup>').join('');
    select.value = sourceFilter;
    if (select.value !== sourceFilter) { sourceFilter='all'; select.value='all'; }
  };
  const chapterCountMap = () => {
    if (chapterCountCacheKey === subject && chapterCountCacheVal) return chapterCountCacheVal;
    const map = new Map();
    subjectQs().forEach(q => { const k = chapterOf(q); map.set(k, (map.get(k) || 0) + 1); });
    chapterCountCacheKey = subject; chapterCountCacheVal = map; return map;
  };
  const renderChapterSelect = (visibleCount) => {
    const trigger = $('chapterTrigger');
    if (!trigger) return;
    const counts = chapterCountMap();
    const items = chapterItems();
    const available = items.map(x => x.label);
    chapterFilters = chapterFilters.filter(x => available.includes(x));
    const shortOf = label => {
      const it = items.find(x => x.label === label);
      return (it && (it.section || it.chapter)) || label;
    };
    $('chapterTriggerText').textContent = !chapterFilters.length ? '全部章节'
      : chapterFilters.length === 1 ? shortOf(chapterFilters[0])
      : '已选 ' + chapterFilters.length + ' 节';
    trigger.title = chapterFilters.length === 1 ? chapterFilters[0] : '';
    trigger.classList.toggle('active', chapterFilters.length > 0);
    trigger.setAttribute('aria-expanded', String(chapterPanelOpen));
    $('chapterTriggerCount').textContent = (Number.isFinite(visibleCount) ? visibleCount : filtered().length) + ' 题';
    $('chapterPanel').hidden = !chapterPanelOpen;
    const chapterListEl = $('chapterList');
    const listSig = subject + '\n' + items.map(x => x.label + ':' + (counts.get(x.label) || 0)).join('\n');
    if (chapterListEl.dataset.chapterSig !== listSig) {
      chapterListEl.dataset.chapterSig = listSig;
      let html = '', lastPart = '', lastChapter = '';
      items.forEach(x => {
        if (x.part && x.part !== lastPart) { html += '<div class="chapter-group-head">' + esc(x.part) + '</div>'; lastPart = x.part; lastChapter = ''; }
        if (x.chapter && x.chapter !== lastChapter) { html += '<div class="chapter-subhead">' + esc(x.chapter) + '</div>'; lastChapter = x.chapter; }
        const short = x.section || x.chapter || x.label;
        html += '<label class="multi-item"><input type="checkbox" data-chapter="' + esc(x.label) + '"' + (chapterFilters.includes(x.label) ? ' checked' : '') + '>'
          + '<span title="' + esc(x.label) + '">' + esc(short) + '</span><em>' + (counts.get(x.label) || 0) + '</em></label>';
      });
      chapterListEl.innerHTML = html;
    } else {
      chapterListEl.querySelectorAll('input[data-chapter]').forEach(box => { box.checked = chapterFilters.includes(box.dataset.chapter); });
    }
    const all = $('chapterAll');
    if (all) { all.checked = chapterFilters.length > 0 && chapterFilters.length === available.length; }
    $('chapterPanelCount').textContent = '已选 ' + chapterFilters.length + ' 节 · 当前 ' + (Number.isFinite(visibleCount) ? visibleCount : filtered().length) + ' 题';
    const fc = $('filterCount');
    if (fc) fc.textContent = '当前筛选结果：' + (Number.isFinite(visibleCount) ? visibleCount : filtered().length) + ' 题';
  };
  const qtypeOrder = ['A1','A2','A3','A4','B1','X','未标注'];
  const qtypeLabels = {A1:'A1型（普通单选）',A2:'A2型（病例单选）',A3:'A3型（病例组题）',A4:'A4型（共用题干）',B1:'B1型（共用答案）',X:'X型（多选题）',未标注:'未标注'};
  const qtypeItems = () => {
    if (qtypeCacheKey === subject && qtypeCacheVal) return qtypeCacheVal;
    const counts = new Map();
    subjectQs().forEach(q => counts.set(typeOf(q), (counts.get(typeOf(q)) || 0) + 1));
    const types = [...counts.keys()].sort((a,b) => (qtypeOrder.indexOf(a) < 0 ? 99 : qtypeOrder.indexOf(a)) - (qtypeOrder.indexOf(b) < 0 ? 99 : qtypeOrder.indexOf(b)) || a.localeCompare(b,'zh'));
    qtypeCacheVal = {counts, types}; qtypeCacheKey = subject; return qtypeCacheVal;
  };
  const renderQuestionTypeSelect = (visibleCount) => {
    const trigger = $('qtypeTrigger');
    if (!trigger) return;
    const {counts, types} = qtypeItems();
    questionTypeFilters = questionTypeFilters.filter(t => types.includes(t));
    const n = Number.isFinite(visibleCount) ? visibleCount : filtered().length;
    $('qtypeTriggerText').textContent = !questionTypeFilters.length ? '全部题型'
      : questionTypeFilters.length === 1 ? (qtypeLabels[questionTypeFilters[0]] || questionTypeFilters[0])
      : '已选 ' + questionTypeFilters.length + ' 类题型';
    trigger.classList.toggle('active', questionTypeFilters.length > 0);
    trigger.setAttribute('aria-expanded', String(qtypePanelOpen));
    $('qtypeTriggerCount').textContent = n + ' 题';
    $('qtypePanel').hidden = !qtypePanelOpen;
    const qtypeListEl = $('qtypeList');
    const qtypeSig = subject + '\n' + types.map(t => t + ':' + (counts.get(t) || 0)).join('\n');
    if (qtypeListEl.dataset.qtypeSig !== qtypeSig) {
      qtypeListEl.dataset.qtypeSig = qtypeSig;
      qtypeListEl.innerHTML = types.map(t =>
        '<label class="multi-item"><input type="checkbox" data-qtype="' + esc(t) + '"' + (questionTypeFilters.includes(t) ? ' checked' : '') + '>'
        + '<span title="' + esc(qtypeLabels[t] || t) + '">' + esc(qtypeLabels[t] || t) + '</span><em>' + (counts.get(t) || 0) + '</em></label>'
      ).join('');
    } else {
      qtypeListEl.querySelectorAll('input[data-qtype]').forEach(box => { box.checked = questionTypeFilters.includes(box.dataset.qtype); });
    }
    const all = $('qtypeAll');
    if (all) all.checked = questionTypeFilters.length > 0 && questionTypeFilters.length === types.length;
    $('qtypePanelCount').textContent = '已选 ' + questionTypeFilters.length + ' 类 · 当前 ' + n + ' 题';
    const fc = $('filterCount');
    if (fc) fc.textContent = '当前筛选结果：' + n + ' 题';
  };
  const renderModes = () => { document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('active', b.dataset.mode === mode)); };
  const renderAnswerSheet = () => {
    const grid = $('answerSheetGrid');
    if (!grid) return;
    const windowSize = 200;
    const start = Math.min(Math.max(0, index - 100), Math.max(0, list.length - windowSize));
    const end = Math.min(list.length, start + windowSize);
    grid.innerHTML = list.slice(start, end).map((raw, offset) => {
      const i = start + offset;
      const inExam=exam.active && !exam.finished;
      const members=shouldGroup(raw) ? groupMembers(raw) : [raw], states=members.map(q=>inExam ? (exam.answers[q.id]!==undefined && exam.answers[q.id]!=='' ? {answered:true} : {}) : (progress[q.id]||{})), allAnswered=states.every(p=>p.answered), anyWrong=states.some(p=>p.answered && p.correct===false);
      const state = inExam ? (allAnswered ? 'correct' : 'unanswered') : (!allAnswered || states.some(p => typeof p.correct !== 'boolean') ? 'unanswered' : anyWrong ? 'wrong' : 'correct');
      const title=shouldGroup(raw) && members.length>1 ? (raw.sharedGroupLabel||'共用题组')+'，共'+members.length+'题' : '第'+(i+1)+'题';
      return '<button class="sheet-item ' + state + (i===index?' active':'') + '" data-sheet-index="' + i + '" title="' + esc(title) + '">' + (i+1) + '</button>';
    }).join('');
    grid.querySelectorAll('[data-sheet-index]').forEach(b => b.onclick = () => { index=Number(b.dataset.sheetIndex); selected=null; revealed=false; editing=false; save(); render(); });
    $('sheetHint').textContent = (exam.active && !exam.finished ? '考试中：绿色=已答 · ' : '') + (groupLabel ? groupLabel + ' · ' : '') + (list.length ? '显示第' + (start+1) + '～' + end + ' / ' + list.length + '题' : '暂无题目');
  };
  const renderAiModelOptions = () => {
    const dl = $('deepseekModelList'); if (!dl) return;
    const ids = Array.isArray(aiSettings.models) ? aiSettings.models : [];
    dl.innerHTML = ids.map(m => '<option value="' + esc(String(m)) + '"></option>').join('');
  };
  const parseAiModelList = data => {
    let arr = [];
    if (Array.isArray(data)) arr = data;
    else if (data && Array.isArray(data.data)) arr = data.data;
    else if (data && Array.isArray(data.models)) arr = data.models;
    const out = [];
    arr.forEach(item => {
      let id = typeof item === 'string' ? item : (item && (item.id || item.name || item.model));
      if (!id) return;
      id = String(id).trim().replace(/^models\//, '');
      if (id && !out.includes(id)) out.push(id);
    });
    return out;
  };
  let aiModelsLoading = false;
  const fetchAiModels = async (opts) => {
    opts = opts || {};
    const keyEl = $('deepseekKey'), urlEl = $('deepseekUrl'), modelEl = $('deepseekModel'), btn = $('fetchAiModels');
    if (!keyEl || !urlEl) return [];
    const key = (keyEl.value || '').trim();
    const base = normalizeAiBaseUrl(urlEl.value);
    if (!key) { $('aiStatus').textContent = '请先填写 API Key，再获取模型列表'; keyEl.focus(); return []; }
    if (aiModelsLoading) return [];
    aiModelsLoading = true;
    const oldText = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '获取中…'; }
    $('aiStatus').textContent = '正在从 ' + base + '/models 获取模型列表…';
    aiSettings.key = key; aiSettings.url = base;
    if (urlEl.value !== base) urlEl.value = base;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 15000) : null;
    try {
      const res = await fetch(base + '/models', { method:'GET', headers:{'Accept':'application/json', Authorization:'Bearer ' + key}, signal: ctrl ? ctrl.signal : undefined });
      let data = null;
      try { data = await res.json(); } catch (_) {}
      if (!res.ok) {
        const msg = data && data.error && data.error.message ? data.error.message : (data && data.message ? data.message : '');
        if (res.status === 401) throw new Error('API Key 无效（401），请检查后重试');
        if (res.status === 404) throw new Error('接口地址不支持模型列表（404），请确认 API 地址是否正确（例如以 /v1 结尾）');
        throw new Error((msg || '接口请求失败') + '（' + res.status + '）');
      }
      const ids = parseAiModelList(data);
      if (!ids.length) throw new Error('接口已响应，但没有返回可用模型，请检查 API 地址或手动填写模型名称');
      aiSettings.models = ids;
      aiSettings.modelsUrl = base;
      const current = (modelEl && modelEl.value ? modelEl.value : '').trim();
      if (!current || !ids.includes(current)) {
        aiSettings.model = ids[0];
        if (modelEl) modelEl.value = ids[0];
      } else {
        aiSettings.model = current;
      }
      renderAiModelOptions();
      saveAll();
      $('aiStatus').textContent = '已获取 ' + ids.length + ' 个模型，当前模型：' + aiSettings.model;
      return ids;
    } catch (err) {
      const msg = err && err.name === 'AbortError' ? '获取模型列表超时，请检查 API 地址与网络' : (err && err.message ? err.message : String(err));
      $('aiStatus').textContent = '获取模型列表失败：' + msg;
      if (!opts.silent) console.warn('fetchAiModels failed:', err);
      return [];
    } finally {
      if (timer) clearTimeout(timer);
      aiModelsLoading = false;
      if (btn) { btn.disabled = false; btn.textContent = oldText || '获取模型列表'; }
    }
  };
  const renderAiConfig = () => {
    if ($('deepseekUrl')) $('deepseekUrl').value = aiSettings.url || DEFAULT_AI_URL;
    if ($('deepseekKey')) $('deepseekKey').value = aiSettings.key || '';
    if ($('deepseekModel')) $('deepseekModel').value = aiSettings.model || 'deepseek-chat';
    renderAiModelOptions();
  };
  const reportQuestions = () => list.flatMap(raw => shouldGroup(raw) ? groupMembers(raw) : [raw]).filter(q => progress[q.id] && progress[q.id].answered).slice(0, 120).map(raw => {
    const q=current(raw), p=progress[q.id];
    return {chapter:chapterOf(q), case:q.sharedGroupStem||'', context:q.caseContext||'', question:q.stem, options:q.options, answer:q.answer, userAnswer:p.selected, correct:p.correct, explanation:q.rationale || ''};
  });
  const requestAiReport = async () => {
    const key = ($('deepseekKey').value || '').trim();
    const model = ($('deepseekModel').value || 'deepseek-chat').trim();
    const base = normalizeAiBaseUrl($('deepseekUrl') ? $('deepseekUrl').value : aiSettings.url);
    if (!key) { $('aiStatus').textContent='请先填写 API Key'; $('deepseekKey').focus(); return; }
    const items = reportQuestions();
    if (!items.length) { $('aiStatus').textContent='当前筛选中还没有已作答题目'; return; }
    aiSettings.key=key; aiSettings.model=model; aiSettings.url=base; saveAll();
    const report=$('aiReport'); report.hidden=false; report.textContent='正在生成报告…'; $('aiStatus').textContent='请求中'; $('generateReportBtn').disabled=true;
    const stats={subject,filter:groupLabel || (mode==='all'?'全部题目':mode),total:items.length,correct:items.filter(x=>x.correct).length,wrong:items.filter(x=>x.correct===false).length};
    const prompt='你是一名严谨的医学学习教练。请根据以下做题记录生成中文学习报告。要求：1.先概括正确率和主要表现；2.按章节找出薄弱点；3.分析错题中反复出现的知识误区；4.给出按优先级排序的复习计划；5.对明显题干错位或答案待核对的题目提醒“需回看原文件”。不要编造题库没有的医学结论，报告使用清晰的小标题和项目符号。\n统计：'+JSON.stringify(stats)+'\n记录：'+JSON.stringify(items);
    try {
      const res=await fetch(aiChatEndpoint(base),{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+key},body:JSON.stringify({model,messages:[{role:'system',content:'你是医学教育助手，回答仅用于个人学习，遇到不确定内容明确提示核对教材。'},{role:'user',content:prompt}],temperature:0.2,max_tokens:3000})});
      const data=await res.json();
      if (!res.ok) throw new Error(data.error && data.error.message ? data.error.message : '接口请求失败（' + res.status + '）');
      report.textContent=data.choices && data.choices[0] ? data.choices[0].message.content : '接口未返回报告内容'; $('aiStatus').textContent='报告已生成';
    } catch (err) { report.textContent='生成失败：'+err.message+'。请检查 API 地址、API Key、模型名称和网络连接。'; $('aiStatus').textContent='请求失败'; }
    $('generateReportBtn').disabled=false;
  };
  const groupMembers = raw => {
    if (!raw || !raw.sharedGroupId) return [raw];
    const arr = chunkBySubject.get(raw.subject) || qs;
    return arr.filter(q => q.subject === raw.subject && q.sharedGroupId === raw.sharedGroupId).sort((a,b)=>(a.sharedGroupIndex||0)-(b.sharedGroupIndex||0));
  };
  const groupedRepresentatives = rows => {
    const out=[],seen=new Set();
    rows.forEach(q=>{ const gid=shouldGroup(q) ? q.sharedGroupId : q.id; if(seen.has(gid))return; seen.add(gid); out.push(q); });
    return out;
  };
  const chooseList = (baseRows) => {
    const base = baseRows || filtered();
    // A4/B1 are always represented by one card. The optional switch only
    // extends grouping to older, less certain shared-group metadata.
    const candidates = groupedRepresentatives(base);
    list = groupIds && groupIds.length ? candidates.filter(q => groupIds.includes(q.id) || (q.sharedGroupId && groupIds.includes(q.sharedGroupId))) : candidates;
    if (groupIds && !list.length) { groupIds = null; groupLabel = ''; list = candidates; }
    if (index >= list.length) index = Math.max(0,list.length-1);
  };
  const sourcePath = q => q.sourcePath || ('D:/临床一类题库    人卫题库/' + q.source);
  const renderSharedGroup = (raw, members) => {
    const card=$('questionCard');
    card.classList.add('is-shared');
    const first=current(members[0]);
    const answerGroup = typeOf(first)==='B1' || first.sharedGroupKind==='answerOptions';
    const uniqueStems=[...new Set(members.map(q=>String(current(q).stem||'').trim()).filter(Boolean))];
    // A subquestion is not a common case. Only use explicit context, or a stem
    // that is genuinely identical across every member of a legacy group.
    const commonStem=first.sharedGroupStem || (uniqueStems.length===1 ? uniqueStems[0] : '');
    const inExam = exam.active && !exam.finished;
    // 进入新题组时定位到第一题未答小题；组内重渲染保持当前小题索引
    if (currentSgGroupId !== raw.sharedGroupId) {
      currentSgGroupId = raw.sharedGroupId;
      const firstUnanswered = members.findIndex(m => !(progress[m.id] && progress[m.id].answered));
      sgMemberIndex = firstUnanswered >= 0 ? firstUnanswered : 0;
    }
    sgMemberIndex = Math.max(0, Math.min(members.length - 1, sgMemberIndex));
    const item = members[sgMemberIndex];
    const q = current(item), p = progress[q.id] || {}, answered = Boolean(p.answered);
    const activeSel = inExam ? (exam.answers[q.id] || '') : (p.selected || groupSelections[q.id] || pendingSelections[q.id] || '');
    const has=Boolean(q.answer);
    const options=Object.entries(q.options||{}).map(([letter,text])=>{
      const picked=isMulti(q)?String(activeSel).includes(letter):activeSel===letter;
      const right=isMulti(q)?String(q.answer||'').includes(letter):q.answer===letter;
      let cls=picked?' selected':''; if(answered&&has&&right)cls+=' correct'; if(answered&&has&&picked&&!right)cls+=' incorrect';
      // 回看态不挂 HTML disabled（disabled 按钮会抑制冒泡，导致左右滑动/拖拽手势失效）；仅模拟考禁用，回看态用 is-disabled 类并由 handler 守卫
      const disabled = inExam;
      if (answerGroup) return '<button class="option-btn shared-answer-choice'+cls+(answered?' is-disabled':'')+'" data-group-option="'+esc(item.id)+'" data-option="'+esc(letter)+'" '+(disabled?'disabled':'')+' title="'+esc(text)+'"><span class="option-letter">'+esc(letter)+'</span></button>';
      return '<button class="option-btn'+cls+(answered?' is-disabled':'')+'" data-group-option="'+esc(item.id)+'" data-option="'+esc(letter)+'" '+(disabled?'disabled':'')+'><span class="option-letter">'+esc(letter)+'</span><span>'+esc(text)+'</span></button>';
    }).join('');
    let result='';
    if(answered){ if(!has) result='<div class="result neutral"><b>'+(q.answerStatus||'答案待核对')+'</b>'+esc(cleanRationaleDisplay(q.rationale)||'请根据来源文件核对。')+'</div>'; else result='<div class="result '+(p.correct?'ok':'no')+'"><b>'+(p.correct?'答对':'答错')+'</b> · <b>答案 '+esc(q.answer)+'</b> · '+esc(q.answerStatus||'答案解析')+'</div>'; if(q.rationale)result+='<div class="result neutral"><b>详细解析</b>'+esc(cleanRationaleDisplay(q.rationale))+'</div>'; }
    const context=q.caseContext?'<p class="case-context">'+esc(q.caseContext)+'</p>':'';
    const numberNote=q.sourceNumberNote?'<p class="file-source">'+esc(q.sourceNumberNote)+'</p>':'';
    const kpHtml = inExam ? '' : kpHintHtml(q);
    const needSubmit = !inExam && !answered && (isMulti(q) || manualSubmit.on);
    const submitHtml = needSubmit ? '<button class="edit-btn save submit-answer-btn" data-group-submit="'+esc(item.id)+'"'+(String(activeSel).trim()?'':' disabled')+'>提交答案</button>' : '';
    const skpHtml = answered && !inExam ? skpEntryHtml(q, false) : '';
    const dots = members.map((m,i)=>'<button type="button" class="sg-dot'+(i===sgMemberIndex?' active':'')+'" data-sg-dot="'+i+'" aria-label="第 '+(i+1)+' 小题"></button>').join('');
    const blockHtml = '<section class="shared-subquestion is-current'+(justAnsweredId===item.id?' just-answered':'')+'" data-member-id="'+esc(item.id)+'">'
      +'<div class="shared-subtitle"><span>第 '+(sgMemberIndex+1)+' / '+members.length+' 小题</span>'+(answered?'':'<em class="sg-current-tag">正在作答</em>')+'</div>'
      +numberNote+context+((String(q.stem||'').trim()!==commonStem)?'<p class="stem shared-stem">'+esc(q.stem)+'</p>':'')
      +renderQuestionImages(q)+supplementHtml(q)+kpHtml
      +'<div class="options'+(answerGroup?' b1-choices':'')+'">'+options+'</div>'
      +submitHtml+result+skpHtml
      +'<button class="text-btn subquestion-ask" data-ask-ai="'+esc(q.id)+'">✦ 问 AI · 这道小题</button></section>';
    const groupTitle = typeOf(first)==='A4' ? 'A4 · 共用题干（病例题组）' : typeOf(first)==='B1' ? 'B1 · 共用答案（备选项）' : '共用题组';
    let pinHtml='';
    if (answerGroup) {
      const optEntries=Object.entries(first.options||{});
      const optRows = optEntries.map(([letter,text])=>{
        let cls='b1-opt';
        const picked = isMulti(q) ? activeSel.includes(letter) : activeSel===letter;
        if (picked) cls += ' is-picked';
        return '<div class="'+cls+'" role="button" tabindex="0" data-b1-pick="'+esc(letter)+'"><span class="option-letter">'+esc(letter)+'</span><span class="b1-opt-text">'+esc(text)+'</span></div>';
      }).join('');
      const subText = answered ? '本组小题已全部作答' : '点备选字母作答当前小题';
      pinHtml = '<div class="sg-pin-card'+(b1Collapsed?' is-collapsed':'')+'"><div class="sg-pin-head"><span class="sg-pin-badge">共用备选答案</span><span class="sg-pin-sub">'+esc(subText)+'</span><button type="button" class="sg-pin-toggle" id="b1Toggle" aria-expanded="'+(!b1Collapsed)+'" aria-controls="b1Panel">'+(b1Collapsed?'展开':'收起')+'</button></div><div class="sg-pin-body'+(b1Collapsed?' is-collapsed':'')+'" id="b1Panel"><div class="b1-opts">'+optRows+'</div></div></div>';
    } else {
      const stemText = commonStem || '';
      const badge = first.sharedGroupKind==='answerOptions'?'共用备选答案':'共用题干';
      pinHtml = '<div class="sg-pin-card'+(a4Collapsed?' is-collapsed':'')+'"><div class="sg-pin-head"><span class="sg-pin-badge">'+esc(badge)+'</span><span class="sg-pin-sub">'+members.length+' 道小题共用病例材料</span>'+(stemText?'<button type="button" class="sg-pin-toggle" id="b1Toggle" aria-expanded="'+(!a4Collapsed)+'" aria-controls="b1Panel">'+(a4Collapsed?'展开':'收起')+'</button>':'')+'</div>'+(stemText?'<div class="sg-pin-body'+(a4Collapsed?' is-collapsed':'')+'" id="b1Panel"><p class="stem shared-stem">'+esc(stemText)+'</p></div>':'')+'</div>';
    }
    card.innerHTML='<div class="sg-layout"><div class="sg-pin">'+pinHtml+'</div><div class="sg-stage" id="sgStage"><div class="sg-nav"><button type="button" id="sgPrev" class="sg-nav-btn'+(sgMemberIndex<=0?' is-disabled':'')+'" aria-label="上一小题" aria-disabled="'+(sgMemberIndex<=0)+'">‹</button><span id="sgCounter">第 '+(sgMemberIndex+1)+' / '+members.length+' 小题</span><span id="sgDots" class="sg-dots">'+dots+'</span><button type="button" id="sgNext" class="sg-nav-btn'+(sgMemberIndex>=members.length-1?' is-disabled':'')+'" aria-label="下一小题" aria-disabled="'+(sgMemberIndex>=members.length-1)+'">›</button></div>'+blockHtml+'</div></div>';
    bindImageFallback(card);
    renderQInfoBar(raw, q, members);
    const gradeMember = (id, picked) => {
      const itemM=members.find(x=>x.id===id), mq=current(itemM); if(!mq) return;
      const answer=String(mq.answer||'').toUpperCase();
      const ok=isMulti(mq)?normalized(picked)===normalized(answer):picked===answer;
      progress[id]={answered:true,selected:isMulti(mq)?normalized(picked):picked,correct:answer?ok:null,at:Date.now()};
      delete pendingSelections[id];
      save();
      justAnsweredId=id;
      sfx(answer ? (ok?'correct':'wrong') : 'tap');
      if (autoNext.on && ok && !inExam) scheduleAutoNextInGroup(members.length);
      render();
      return ok;
    };
    const pickHandler = (id, letter) => {
      const itemM=members.find(x=>x.id===id), mq=current(itemM); if(!mq)return;
      if(inExam){
        if(isMulti(mq)){ const picked=new Set(String(exam.answers[id]||'')); picked.has(letter)?picked.delete(letter):picked.add(letter); exam.answers[id]=[...picked].sort().join(''); }
        else exam.answers[id]=letter;
        sfx('tap'); updateExamBar(); render(); return;
      }
      if(progress[id]&&progress[id].answered)return;
      if(isMulti(mq)){ const picked=new Set(String(groupSelections[id]||'')); picked.has(letter)?picked.delete(letter):picked.add(letter); groupSelections[id]=[...picked].sort().join(''); sfx('tap'); render(); return; }
      if(manualSubmit.on){ pendingSelections[id]=letter; sfx('tap'); render(); return; }
      gradeMember(id, letter);
    };
    card.querySelectorAll('[data-group-option]').forEach(b=>b.onclick=()=>pickHandler(b.dataset.groupOption, b.dataset.option));
    card.querySelectorAll('[data-b1-pick]').forEach(b=>b.onclick=()=>pickHandler(item.id, b.dataset.b1Pick));
    card.querySelectorAll('[data-group-submit]').forEach(b=>b.onclick=()=>{
      const id=b.dataset.groupSubmit, mq=current(members.find(x=>x.id===id)); if(!mq)return;
      const picked=normalized(groupSelections[id]||pendingSelections[id]||'');
      if(!picked){ window.alert('请先选择选项'); return; }
      gradeMember(id, picked);
    });
    const gotoSgMember = (i) => { sgMemberIndex = Math.max(0, Math.min(members.length-1, i)); render(); };
    $('sgPrev').onclick=()=>{ if(sgMemberIndex>0){ clearAutoNext(); gotoSgMember(sgMemberIndex-1); } };
    $('sgNext').onclick=()=>{ if(sgMemberIndex<members.length-1){ clearAutoNext(); gotoSgMember(sgMemberIndex+1); } };
    card.querySelectorAll('[data-sg-dot]').forEach(d=>d.onclick=()=>{ clearAutoNext(); gotoSgMember(Number(d.dataset.sgDot)); });
    const b1Toggle = $('b1Toggle');
    if (b1Toggle) b1Toggle.onclick = () => {
      const body = $('b1Panel'); if (!body) return;
      if (answerGroup) b1Collapsed = !b1Collapsed; else a4Collapsed = !a4Collapsed;
      const collapsed = answerGroup ? b1Collapsed : a4Collapsed;
      body.classList.toggle('is-collapsed', collapsed);
      if (!collapsed) {
        body.classList.remove('pin-pop');
        void body.offsetWidth;
        body.classList.add('pin-pop');
        window.setTimeout(() => body.classList.remove('pin-pop'), 340);
      }
      b1Toggle.setAttribute('aria-expanded', String(!collapsed));
      b1Toggle.textContent = collapsed ? '展开' : '收起';
    };
    // 共用题左右滑动手势（触摸 + 桌面鼠标拖拽）
    attachSgStageGestures(card, members.length);
    $('prevBtn').disabled=index<=0; $('nextBtn').disabled=index>=list.length-1;
  };
  const STEM_IMG_RE = /(如图|见图|下图|上图|图示|附图|图中|图片中|影像图|影像图像|结合影像图像|结合图像)/;
  const supplementHtml = (q) => {
    const sup = (window.IMAGE_SUPPLEMENTS || {})[q.id];
    // 原卷无图：作答前直接给出客观影像特征文字描述（不含诊断结论），阅读题干时即可看到。
    if (sup) return '<div class="stem-supplement" role="note"><b>影像特征</b><p>' + esc(sup) + '</p><span>原卷未附图像，以上为客观影像征象的文字描述，不含诊断结论；请结合征象与临床信息判断。</span></div>';
    if (STEM_IMG_RE.test(String(q.stem || '')) && !(Array.isArray(q.images) && q.images.length)) {
      return '<div class="stem-supplement missing"><b>原卷配图缺失</b><p>本题题干提到图像信息，但原卷未附配图；可先根据题干与选项作答，解析中会说明相关影像/形态特点。</p></div>';
    }
    return '';
  };
  const kpHintHtml = (q) => {
    if (exam.active && !exam.finished) return '';
    if (prefs.kpHint === false) return '';
    const kp = q && q.kpId ? kpById.get(q.kpId) : null;
    if (!kp) return '';
    return '<div class="kp-hint kp-hint-mini" role="note"><span class="kp-hint-label">考点</span><button type="button" class="kp-hint-link" data-open-kp="' + esc(kp.id) + '" title="查看考点：' + esc(kp.title) + '">本题考查：' + esc(kp.title) + '</button><span class="kp-hint-go" aria-hidden="true">→</span></div>';
  };
  const skpEntryHtml = (q, primary) => {
    if (exam.active && !exam.finished) return '';
    return '<button type="button" class="skp-entry"' + (primary ? ' id="openSkpBtn"' : '') + ' data-skp-qid="' + esc(q.id) + '"><span class="skp-entry-tag">本题知识点</span><span class="skp-entry-text">单题精析</span></button>';
  };
  // v2.5.0：考点行前置到选项上方；单题精析入口只在作答（回看）后出现在答案/解析之后，作答前不渲染占位提示
  const entryBlockHtml = (q, answered, inExam, primary) => {
    if (inExam) return '';
    if (answered) return skpEntryHtml(q, primary);
    return '';
  };
  const renderQInfoBar = (raw, q, members) => {
    const bar = $('qInfoBar'); if (!bar) return;
    const rep = members && members.length > 1 ? current(members[0]) : q;
    if (!rep) { bar.innerHTML = ''; return; }
    const chapter = rep.textbookSection || rep.topic || rep.bookChapter || rep.textbookPath || '';
    const typeLabel = typeOf(rep);
    const idxLabel = (sourceFilter === 'all' ? (index+1) : (rep.sourceNumber || rep.sourceOrder || index+1)) + '/' + list.length;
    const groupActive = members && members.length > 1 ? members.some(m=>favorites.has(m.id)) : favorites.has(rep.id);
    const fullPath = sourcePath(rep);
    const sourceFile = rep.sourceFile || rep.source.split('/').pop();
    const sourceNumber = rep.sourceNumber || rep.sourceOrder || '';
    const sourcePage = rep.sourcePage || '';
    const mainTitle = [rep.subject, typeLabel, idxLabel, chapter].filter(Boolean).join(' · ');
    bar.innerHTML =
      '<span class="qinfo-main" title="'+esc(mainTitle)+'">'
        +(rep.subject?'<span class="qinfo-tag qinfo-subject">'+esc(rep.subject)+'</span>':'')
        +(typeLabel?'<span class="qinfo-tag">'+esc(typeLabel)+'</span>':'')
        +'<span class="qinfo-idx">'+esc(idxLabel)+'</span>'
        +(chapter?'<span class="qinfo-chapter">'+esc(chapter)+'</span>':'')
      +'</span>'
      +'<button type="button" id="sourceInfoBtn" class="qinfo-src" aria-expanded="false" aria-controls="sourceInfoPop">来源</button>'
      +'<button type="button" id="bookmarkBtn" class="bookmark '+(groupActive?'active':'')+'" title="收藏">★</button>'
      +'<div id="sourceInfoPop" class="source-pop" hidden>'
      +'<div class="source-pop-row"><span class="source-pop-k">学科</span><span>'+esc(rep.subject||'')+'</span></div>'
      +'<div class="source-pop-row"><span class="source-pop-k">题型</span><span>'+esc(typeLabel)+'</span></div>'
      +(sourceNumber !== '' ? '<div class="source-pop-row"><span class="source-pop-k">题号</span><span>'+esc(String(sourceNumber))+'</span></div>' : '')
      +(sourcePage !== '' ? '<div class="source-pop-row"><span class="source-pop-k">页码</span><span>第 '+esc(String(sourcePage))+' 页</span></div>' : '')
      +'<div class="source-pop-row"><span class="source-pop-k">章节路径</span><span>'+esc(rep.textbookPathFull||rep.textbookPath||chapter||'')+'</span></div>'
      +'<div class="source-pop-row"><span class="source-pop-k">来源文件</span><span>'+esc(sourceFile||'')+'</span></div>'
      +'<div class="source-pop-row"><span class="source-pop-k">完整路径</span><span class="source-pop-full">'+esc(fullPath)+'</span></div>'
      +'<button type="button" id="copyPathBtn" class="text-btn">复制路径</button>'
      +'</div>';
    const srcBtn = $('sourceInfoBtn'), pop = $('sourceInfoPop');
    const setPop = open => {
      if (pop) pop.hidden = !open;
      if (srcBtn) srcBtn.setAttribute('aria-expanded', String(open));
      if (open) {
        const tm = $('toolsMenu'); if (tm) tm.hidden = true;
        const tb = $('toolsMenuBtn'); if (tb) tb.setAttribute('aria-expanded', 'false');
      }
    };
    srcBtn.onclick = e => { e.stopPropagation(); setPop(pop.hidden); };
    const copyBtn = $('copyPathBtn');
    if (copyBtn) copyBtn.onclick = async () => {
      try { await navigator.clipboard.writeText(fullPath); copyBtn.textContent='已复制'; }
      catch (_) { window.prompt('复制以下文件路径：', fullPath); }
    };
    $('bookmarkBtn').onclick = () => {
      if (members && members.length > 1) {
        const active = members.some(m=>favorites.has(m.id));
        members.forEach(m=>active?favorites.delete(m.id):favorites.add(m.id));
        sfx(active?'unbookmark':'bookmark');
      } else {
        const was=favorites.has(rep.id); was?favorites.delete(rep.id):favorites.add(rep.id); sfx(was?'unbookmark':'bookmark');
      }
      save(); renderLight();
    };
  };
  const renderQuestionContent = () => {
    const raw = list[index], card = $('questionCard');
    card.classList.remove('is-shared', 'just-answered');
    if (!raw) {
      card.innerHTML = '<div class="empty-state"><div class="empty-icon">⌁</div><h3>这里还没有题目</h3><p>换个科目、文件、练习范围或搜索词试试。</p></div>';
      renderQInfoBar(raw, null, null);
      $('progressText').textContent='0 / 0'; $('progressBar').style.width='0%'; $('prevBtn').disabled=true; $('nextBtn').disabled=true; return;
    }
    const members = shouldGroup(raw) ? groupMembers(raw) : [raw];
    if (shouldGroup(raw) && members.length > 1) { renderSharedGroup(raw, members); return; }
    const q = current(raw), p = progress[q.id] || {}, hasAnswer = Boolean(q.answer);
    const inExam = exam.active && !exam.finished;
    const examPicked = inExam ? exam.answers[q.id] : undefined;
    const pEff = inExam ? {answered:examPicked !== undefined && examPicked !== '', selected:examPicked || ''} : p;
    const pending = pendingSelections[q.id] || '';
    const show = inExam ? false : (revealed || Boolean(pEff.answered)), activeAnswer = inExam ? (examPicked || selected) : (pEff.selected || selected || pending);
    if (editing) { renderEditor(raw, q); return; }
    renderQInfoBar(raw, q, members);
    const optionHtml = Object.entries(q.options || {}).map(([letter,text]) => {
      let cls='';
      const selectedOption = isMulti(q) ? String(activeAnswer || '').includes(letter) : activeAnswer===letter;
      const correctOption = isMulti(q) ? String(q.answer || '').includes(letter) : q.answer===letter;
      if (selectedOption) cls += ' selected';
      if (show && hasAnswer && correctOption) cls += ' correct';
      if (show && hasAnswer && selectedOption && !correctOption) cls += ' incorrect';
      return '<button class="option-btn' + cls + '" data-option="' + esc(letter) + '" ' + (show?'disabled':'') + '><span class="option-letter">' + esc(letter) + '</span><span>' + esc(text) + '</span></button>';
    }).join('');
    const answerLabel = q.answerStatus || (hasAnswer ? '答案待核对' : '答案待补');
    let result = '';
    if (show) {
      if (!hasAnswer) result = '<div class="result neutral"><b>' + esc(answerLabel) + '</b>' + esc(cleanRationaleDisplay(q.rationale) || '请根据来源文件核对题干和选项。') + '</div>';
      else if (p.correct || (selected && selected===q.answer)) result = '<div class="result ok"><b>答对</b> · <b>本题答案</b>' + esc(q.answer) + ' · ' + esc(answerLabel) + '</div>';
      else result = '<div class="result no"><b>答错</b> · <b>本题答案</b>' + esc(q.answer) + ' · ' + esc(answerLabel) + '</div>';
      if (q.rationale) result += '<div class="result neutral"><b>详细解析 / 核对说明</b>' + esc(cleanRationaleDisplay(q.rationale)) + '</div>';
    }
    const repairCaution = needsRepair(q) ?
      '<div class="result warning"><b>' + (q.integrityStatus === '题目待补图' ? '本题缺少原文件配图' : (hasAnswer ? '题干或选项待修复 · 答案已导入' : '题干或选项待修复 · 答案待核对')) + '</b>' + esc(q.integrityNotes || (hasAnswer ? '本题已有答案和解析；请回看原文件修复题干、选项或图片。' : q.rationale || '请根据原文件补齐题干和选项。')) + '</div>' : '';
    const conflictCaution = q.answerConflict ?
      '<div class="result warning"><b>答案存在冲突</b>' + esc(q.answerConflict) + '</div>' : '';
    const caution = repairCaution + conflictCaution;
    const stemIsMerged = String(q.stem || '').length > 900 || (String(q.stem || '').match(/患者/g) || []).length > 2 || String(q.stem || '').includes('共用备选答案');
    const contextTitle = q.sharedGroupKind === 'answerOptions' ? '共用备选答案' : '病例背景';
    const contextHtml = (q.sharedGroupStem ? '<div class="shared-header"><b>'+contextTitle+'</b><p class="stem shared-stem">'+esc(q.sharedGroupStem)+'</p></div>' : '') + (q.caseContext ? '<p class="case-context">'+esc(q.caseContext)+'</p>' : '') + (q.sourceNumberNote ? '<p class="file-source">'+esc(q.sourceNumberNote)+'</p>' : '');
    const stemHtml = contextHtml + (stemIsMerged ? '<details class="long-stem"><summary>展开完整题干（内容较长或疑似包含多道题）</summary><div class="stem-body">' + esc(q.stem) + '</div></details>' : '<p class="stem">' + esc(q.stem) + '</p>');
    let submitBtnHtml = '';
    if (!inExam && !show) {
      if (manualSubmit.on) submitBtnHtml = '<button class="edit-btn save submit-answer-btn" id="submitAnswerBtn"'+(String(activeAnswer||'').trim()?'':' disabled')+'>提交答案</button>';
      else if (isMulti(q)) submitBtnHtml = '<button class="edit-btn save submit-answer-btn" id="submitMulti">提交答案</button>';
    }
    card.innerHTML =
      (isMulti(q) ? '<div class="pill multi-hint">多选题，可选择多个选项</div>' : '') +
      stemHtml + renderQuestionImages(q) + supplementHtml(q) + kpHintHtml(q) +
      '<div class="options">' + optionHtml + '</div>' +
      (inExam ? '<div class="exam-note">模拟考试中：本题' + (examPicked ? '已选 ' + esc(examPicked) : '尚未作答') + '，交卷后统一判分并显示解析。</div>' : '') +
      submitBtnHtml + caution + result + entryBlockHtml(q, show, inExam, true) +
      '<div class="edit-entry"><button class="text-btn" id="editQuestion">修订这道题</button><span>' + (edits[q.id] ? '已保存本机修订' : '修订只保存在当前浏览器') + '</span></div>';
    bindImageFallback(card);
    if (justAnsweredId === q.id) card.classList.add('just-answered');
    card.querySelectorAll('[data-option]').forEach(b => b.onclick = () => selectOption(b.dataset.option));
    const submitAnswerBtn = $('submitAnswerBtn');
    if (submitAnswerBtn) submitAnswerBtn.onclick = submitOrdinaryAnswer;
    const submitMulti = $('submitMulti');
    if (submitMulti) submitMulti.onclick = submitMultiAnswer;
    $('editQuestion').onclick = () => { editing=true; sfx('tab'); renderQuestion(); };
    $('prevBtn').disabled = index<=0; $('nextBtn').disabled = index>=list.length-1;
  };
  let renderedCardKey = null;
  const renderQuestion = () => {
    const card = $('questionCard');
    const raw = list[index];
    const key = raw ? (shouldGroup(raw) ? raw.sharedGroupId : raw.id) + (editing ? ':edit' : '') : null;
    const sameKey = renderedCardKey === key;
    const scroll = sameKey ? card.scrollTop : 0;
    renderQuestionContent();
    const content = document.createElement('div');
    content.className = 'question-content';
    while (card.firstChild) content.append(card.firstChild);
    card.append(content);
    card.classList.toggle('q-fresh', !sameKey && Boolean(raw));
    card.scrollTop = scroll;
    renderedCardKey = key;
  };
  const renderEditor = (raw, q) => {
    const card=$('questionCard');
    card.innerHTML = '<div class="question-meta"><span class="pill">修订题目</span><span class="source">' + esc(q.sourceFile) + '</span></div>' +
      '<div class="edit-form"><label>题干<textarea id="editStem">' + esc(q.stem) + '</textarea></label>' +
      Object.entries(q.options || {}).map(([l,v]) => '<label class="edit-option"><span>' + esc(l) + '</span><textarea data-edit-option="' + esc(l) + '">' + esc(v) + '</textarea></label>').join('') +
      '<label>答案' + (isMulti(q) ? '<input id="editAnswer" type="text" maxlength="5" value="' + esc(q.answer) + '" placeholder="多选，如 ABC">' : '<select id="editAnswer"><option value="">暂不设置答案</option>' + ['A','B','C','D','E'].map(l => '<option value="' + l + '" ' + (q.answer===l?'selected':'') + '>' + l + '</option>').join('') + '</select>') + '</label>' +
      '<label>解析或核对备注<textarea id="editRationale">' + esc(q.rationale || '') + '</textarea></label>' +
      '<div class="edit-actions"><button class="edit-btn danger" id="clearEdit">撤销本题修订</button><button class="edit-btn cancel" id="cancelEdit">取消</button><button class="edit-btn save" id="saveEdit">保存修订</button></div></div>';
    $('cancelEdit').onclick=()=>{editing=false;renderQuestion();};
    $('clearEdit').onclick=()=>{delete edits[raw.id];save();editing=false;revealed=false;selected=null;render();};
    $('saveEdit').onclick=()=>{
      const options={};
      card.querySelectorAll('[data-edit-option]').forEach(el=>options[el.dataset.editOption]=el.value.trim());
      const rawAnswer=$('editAnswer').value.trim().toUpperCase();
      const answer=isMulti(q) ? [...new Set(rawAnswer.replace(/[^ABCDE]/g,''))].sort().join('') : rawAnswer;
      edits[raw.id]={stem:$('editStem').value.trim(),options,answer:answer||null,rationale:$('editRationale').value.trim(),answerStatus:answer?'个人修订':'答案待补'};
      delete progress[raw.id]; save(); editing=false;revealed=false;selected=null;render();
    };
  };
  const answerSheetOpen = () => { const el = $('answerSheet'); return Boolean(el && !el.hidden); };
  const render = () => {
    const baseRows = filtered();
    chooseList(baseRows); persistCounts(); renderSubjects(); renderSourceSelect(); renderChapterSelect(baseRows.length); renderQuestionTypeSelect(baseRows.length); renderModes(); if (answerSheetOpen()) renderAnswerSheet(); renderAiConfig(); save();
    if ($('settingsSubjectLabel')) $('settingsSubjectLabel').textContent=subject;
    const modeName = mode==='all'?'全部题目':mode==='unanswered'?'未作答':mode==='missing'?'答案待补':mode==='review'?'待核对':mode==='repair'?'题干/配图待修复':mode==='wrong'?'错题本':mode==='correct'?'正确题':'我的收藏';
    const sourceName = (sourceFilter==='all' || kpFilter) ? '' : ' · ' + ((getSources().find(s=>s.key===sourceFilter)||{}).file || '');
    const kpName = kpFilter && kpById.get(kpFilter) ? ' · 考点：' + kpById.get(kpFilter).title : '';
    $('crumb').textContent = subject + ' · ' + modeName + (groupLabel ? ' · ' + groupLabel : '') + sourceName + kpName + (query?' · 搜索结果':'');
    $('progressText').textContent = list.length ? (index+1) + ' / ' + list.length : '0 / 0';
    $('progressBar').style.width = list.length ? ((index+1)/list.length*100) + '%' : '0%';
    renderQuestion();
    justAnsweredId = null;
    updateNoteUi();
    updateExamBar();
    renderTodayStrip();
    bindTodayStrip();
    questionAi.sync();
  };
  // 轻量刷新：作答/翻题/收藏时只更新题目卡、进度与今日条，避免重建整个页面造成卡顿。
  const renderLight = () => {
    persistCounts();
    $('progressText').textContent = list.length ? (index+1) + ' / ' + list.length : '0 / 0';
    $('progressBar').style.width = list.length ? ((index+1)/list.length*100) + '%' : '0%';
    renderQuestion();
    justAnsweredId = null;
    updateNoteUi();
    updateExamBar();
    renderTodayStrip();
    if (answerSheetOpen()) renderAnswerSheet();
    questionAi.sync();
    save();
  };
  // 仅重绘题卡（选项暂选/考试选答），不重算全科统计，避免每次点选项都卡一下。
  const renderCardOnly = () => {
    renderQuestion();
    justAnsweredId = null;
    updateExamBar();
    questionAi.sync();
  };
  // 翻题轻量刷新：只更新进度、题卡与当前题相关 UI，不重算全科统计和今日条。
  const renderNavOnly = () => {
    $('progressText').textContent = list.length ? (index+1) + ' / ' + list.length : '0 / 0';
    $('progressBar').style.width = list.length ? ((index+1)/list.length*100) + '%' : '0%';
    renderQuestion();
    justAnsweredId = null;
    updateNoteUi();
    updateExamBar();
    if (answerSheetOpen()) renderAnswerSheet();
    questionAi.sync();
    save();
  };
  const gradeOrdinary = (q, picked) => {
    const answer=String(q.answer||'').toUpperCase();
    const ok=isMulti(q)?normalized(picked)===normalized(answer):picked===answer;
    revealed=true;
    selected=isMulti(q)?normalized(picked):picked;
    progress[q.id]={answered:true,selected:isMulti(q)?normalized(picked):picked,correct:answer?ok:null,at:Date.now()};
    delete pendingSelections[q.id];
    justAnsweredId=q.id;
    sfx(answer ? (ok?'correct':'wrong') : 'tap');
    if (autoNext.on && ok) scheduleAutoNext();
    renderLight();
  };
  const submitOrdinaryAnswer = () => {
    const raw=list[index], q=current(raw); if (!q || revealed) return;
    const picked=normalized(pendingSelections[q.id]||selected||'');
    if (!picked) { window.alert('请先选择选项'); return; }
    gradeOrdinary(q, picked);
  };
  const submitMultiAnswer = () => {
    const raw=list[index], q=current(raw); if (!q || !isMulti(q) || revealed) return;
    const picked=normalized(pendingSelections[q.id]||selected||'');
    if (!picked) return;
    gradeOrdinary(q, picked);
  };
  const scheduleAutoNext = () => {
    if (!autoNext.on || (exam.active && !exam.finished)) return;
    clearAutoNext();
    autoNextTimer = setTimeout(() => {
      autoNextTimer = null;
      if (index >= list.length - 1) return;
      go(1);
    }, AUTO_NEXT_DELAY);
  };
  const scheduleAutoNextInGroup = (count) => {
    if (!autoNext.on || (exam.active && !exam.finished)) return;
    clearAutoNext();
    autoNextTimer = setTimeout(() => {
      autoNextTimer = null;
      if (sgMemberIndex < count - 1) { sgMemberIndex++; render(); }
      else go(1);
    }, AUTO_NEXT_DELAY);
  };
  const selectOption = letter => {
    const raw = list[index], q = current(raw); if (!q) return;
    if (exam.active && !exam.finished) {
      if (isMulti(q)) {
        const picked = new Set(String(exam.answers[q.id] || ''));
        picked.has(letter) ? picked.delete(letter) : picked.add(letter);
        exam.answers[q.id] = [...picked].sort().join('');
      } else {
        exam.answers[q.id] = letter;
      }
      sfx('tap'); renderCardOnly();
      return;
    }
    if (revealed) return;
    if (isMulti(q)) {
      const picked = new Set(String(pendingSelections[q.id]||selected||''));
      picked.has(letter) ? picked.delete(letter) : picked.add(letter);
      pendingSelections[q.id] = [...picked].sort().join('');
      selected = pendingSelections[q.id];
      sfx('tap'); renderCardOnly();
      return;
    }
    if (manualSubmit.on) { pendingSelections[q.id] = letter; sfx('tap'); renderCardOnly(); return; }
    gradeOrdinary(q, letter);
  };
  // v2.3.0 翻题：即时切换 + 轻量刷新，取消动画等待与输入锁，可连续快速翻题
  const go = delta => {
    if (!list.length) return;
    const next = Math.min(list.length - 1, Math.max(0, index + delta));
    if (next === index) return;
    clearAutoNext();
    sfx(delta > 0 ? 'flip' : 'flipBack');
    index = next; selected = null; revealed = false; editing = false;
    renderNavOnly();
  };
  const changeFilter = () => { chapterPanelOpen = false; qtypePanelOpen = false; syncPanelHosts(); groupIds=null; groupLabel=''; index=0; selected=null; groupSelections={}; clearPendingSelections(); revealed=false; editing=false; clearAutoNext(); render(); };
  const syncPanelHosts = () => {
    const open = chapterPanelOpen || qtypePanelOpen;
    ['chapterFilterBox','qtypeFilterBox'].forEach(id => { const host = $(id); if (host) { const card = host.closest('.settings-card'); if (card) card.classList.toggle('dropdown-open', open); } });
  };
  $('modeList').addEventListener('click', e => {const b=e.target.closest('[data-mode]');if(!b)return;modeBeforeQuick=null;mode=b.dataset.mode;sfx('tab');changeFilter();});
  $('sourceSelect').addEventListener('change', e => {sourceFilter=e.target.value;sfx('tab');changeFilter();});
  $('chapterTrigger').addEventListener('click', () => {
    chapterPanelOpen = !chapterPanelOpen;
    if (chapterPanelOpen) { qtypePanelOpen = false; $('qtypePanel').hidden = true; $('qtypeTrigger').setAttribute('aria-expanded', 'false'); }
    $('chapterPanel').hidden = !chapterPanelOpen;
    $('chapterTrigger').setAttribute('aria-expanded', String(chapterPanelOpen));
    syncPanelHosts(); sfx('toggle');
  });
  $('chapterList').addEventListener('change', e => {
    const box = e.target.closest('[data-chapter]'); if (!box) return;
    const label = box.dataset.chapter;
    if (box.checked) { if (!chapterFilters.includes(label)) chapterFilters.push(label); }
    else chapterFilters = chapterFilters.filter(x => x !== label);
    groupIds = null; groupLabel = ''; index = 0; selected = null; revealed = false; sfx('toggle');
    render();
  });
  $('chapterAll').addEventListener('change', e => {
    chapterFilters = e.target.checked ? chapterItems().map(x => x.label) : [];
    groupIds = null; groupLabel = ''; index = 0; selected = null; revealed = false; sfx('toggle');
    render();
  });
  $('qtypeTrigger').addEventListener('click', () => {
    if (!$('qtypeTrigger')) return;
    qtypePanelOpen = !qtypePanelOpen;
    if (qtypePanelOpen) { chapterPanelOpen = false; $('chapterPanel').hidden = true; $('chapterTrigger').setAttribute('aria-expanded', 'false'); }
    $('qtypePanel').hidden = !qtypePanelOpen;
    $('qtypeTrigger').setAttribute('aria-expanded', String(qtypePanelOpen));
    syncPanelHosts(); sfx('toggle');
  });
  $('qtypeList').addEventListener('change', e => {
    const box = e.target.closest('[data-qtype]'); if (!box) return;
    const t = box.dataset.qtype;
    if (box.checked) { if (!questionTypeFilters.includes(t)) questionTypeFilters.push(t); }
    else questionTypeFilters = questionTypeFilters.filter(x => x !== t);
    groupIds = null; groupLabel = ''; index = 0; selected = null; revealed = false; sfx('toggle');
    render();
  });
  $('qtypeAll').addEventListener('change', e => {
    questionTypeFilters = e.target.checked ? qtypeItems().types.slice() : [];
    groupIds = null; groupLabel = ''; index = 0; selected = null; revealed = false; sfx('toggle');
    render();
  });
  document.addEventListener('click', event => {
    if (b1PanelOpen) {
      const bpath = event.composedPath ? event.composedPath() : [];
      if (!bpath.some(el => el && (el.id === 'b1Toggle' || el.id === 'b1Panel'))) {
        b1PanelOpen = false;
        const bp = $('b1Panel'); if (bp) bp.hidden = true;
        const bt = $('b1Toggle'); if (bt) bt.setAttribute('aria-expanded', 'false');
      }
    }
    if (!chapterPanelOpen && !qtypePanelOpen) return;
    const path = event.composedPath ? event.composedPath() : [];
    let changed = false;
    if (chapterPanelOpen && !path.some(el => el && el.id === 'chapterFilterBox')) {
      chapterPanelOpen = false; changed = true;
      const panel = $('chapterPanel'); if (panel) panel.hidden = true;
      const trig = $('chapterTrigger'); if (trig) trig.setAttribute('aria-expanded', 'false');
    }
    if (qtypePanelOpen && !path.some(el => el && el.id === 'qtypeFilterBox')) {
      qtypePanelOpen = false; changed = true;
      const panel = $('qtypePanel'); if (panel) panel.hidden = true;
      const trig = $('qtypeTrigger'); if (trig) trig.setAttribute('aria-expanded', 'false');
    }
    if (changed) syncPanelHosts();
  });
  let searchTimer = null;
  $('searchInput').addEventListener('input', e => { clearTimeout(searchTimer); const value=e.target.value.trim(); searchTimer=setTimeout(()=>{query=value;changeFilter();},180); });
  $('prevBtn').onclick=()=>go(-1); $('nextBtn').onclick=()=>go(1);
  $('randomBtn').onclick=()=>{if(!list.length)return;index=Math.floor(Math.random()*list.length);selected=null;revealed=false;editing=false;render();};
  $('filterGroupBtn').onclick=()=>{const n=Math.max(1,Math.min(100,Number($('groupSize').value)||10));const base=groupMode?groupedRepresentatives(filtered()):filtered();groupIds=base.slice(0,n).map(q=>q.id);groupLabel='筛选题组（'+groupIds.length+'题）';index=0;selected=null;revealed=false;render();};
  $('randomGroupBtn').onclick=()=>{const n=Math.max(1,Math.min(100,Number($('groupSize').value)||10));const base=(groupMode?groupedRepresentatives(filtered()):filtered()).slice().sort(()=>Math.random()-.5);groupIds=base.slice(0,n).map(q=>q.id);groupLabel='随机题组（'+groupIds.length+'题）';index=0;selected=null;revealed=false;render();};
  $('clearGroupBtn').onclick=()=>{groupIds=null;groupLabel='';index=0;selected=null;revealed=false;render();};
  $('startExamBtn').onclick = startExam;
  $('examSubmit').onclick = () => finishExam(false);
  $('examQuit').onclick = () => {
    if (!confirm('退出模拟考试？未交卷的作答不会计入学习记录。')) return;
    exitExam(); groupIds = null; groupLabel = ''; index = 0; selected = null; revealed = false;
    $('examStatus').textContent = '已退出模拟考试';
    render();
  };
  $('closeExamResult').onclick = () => $('examResultDialog').close();
  $('examCloseBtn').onclick = () => $('examResultDialog').close();
  $('examResultDialog').addEventListener('click', event => { if (event.target === $('examResultDialog')) $('examResultDialog').close(); });
  $('examReviewWrong').onclick = () => {
    const wrongIds = exam.ids.filter(id => progress[id] && progress[id].correct === false);
    $('examResultDialog').close();
    exitExam();
    if (!wrongIds.length) { alert('本次考试没有错题。'); groupIds = null; groupLabel = ''; render(); return; }
    groupIds = wrongIds.slice(); groupLabel = '本次考试错题（' + wrongIds.length + ' 题）';
    mode = 'all'; index = 0; selected = null; revealed = false;
    render(); window.scrollTo(0, 0);
  };
  $('examReviewAll').onclick = () => {
    const ids = exam.ids.slice();
    $('examResultDialog').close();
    exitExam();
    groupIds = ids; groupLabel = '本次考试题目（' + ids.length + ' 题）';
    mode = 'all'; index = 0; selected = null; revealed = false;
    render(); window.scrollTo(0, 0);
  };
  $('themeSeg').addEventListener('click', event => {
    const b = event.target.closest('[data-theme]'); if (!b) return;
    prefs.theme = b.dataset.theme; applyPrefs(); save(); sfx('toggle');
  });
  $('fontSeg').addEventListener('click', event => {
    const b = event.target.closest('[data-font]'); if (!b) return;
    prefs.font = b.dataset.font; applyPrefs(); save(); sfx('toggle');
  });
  $('fontFamilySeg').addEventListener('click', event => {
    const b = event.target.closest('[data-font-family]'); if (!b) return;
    prefs.fontFamily = b.dataset.fontFamily === 'default' ? 'default' : 'system'; applyPrefs(); save(); sfx('toggle');
  });
  $('kpHintSeg').addEventListener('click', event => {
    const b = event.target.closest('[data-kphint]'); if (!b) return;
    prefs.kpHint = b.dataset.kphint !== 'off'; applyPrefs(); save(); sfx('toggle');
  });
  $('manualSubmitSeg').addEventListener('click', event => {
    const b = event.target.closest('[data-manual-submit]'); if (!b) return;
    manualSubmit.on = b.dataset.manualSubmit === 'on'; persistManual(); applyPrefs(); clearAutoNext(); render(); sfx('toggle');
  });
  $('autoNextSeg').addEventListener('click', event => {
    const b = event.target.closest('[data-auto-next]'); if (!b) return;
    autoNext.on = b.dataset.autoNext === 'on'; persistAutoNext(); applyPrefs(); if (!autoNext.on) clearAutoNext(); sfx('toggle');
  });
  if ($('orderSeg')) $('orderSeg').addEventListener('click', event => {
    const b = event.target.closest('[data-order]'); if (!b) return;
    if (exam.active && !exam.finished) return;
    const next = b.dataset.order === 'random' ? 'random' : 'chapter';
    if (prefs.order === next && next === 'random') orderEpoch++;
    else if (prefs.order !== next) { prefs.order = next; if (next === 'random') orderEpoch++; }
    else return;
    listCacheKey = '';
    index = 0; selected = null; revealed = false; editing = false;
    clearAutoNext(); applyPrefs(); save(); render(); sfx('toggle');
  });
  $('soundSeg').addEventListener('click', event => {
    const b = event.target.closest('[data-sound]'); if (!b) return;
    prefs.sound = b.dataset.sound !== 'off'; applyPrefs(); save(); sfx('toggle', false);
    if (prefs.sound) { try { window.ClinicalSFX && window.ClinicalSFX.unlock && window.ClinicalSFX.unlock(); } catch (_) {} sfx('toggle'); }
  });
  $('soundTestBtn').addEventListener('click', () => {
    if (prefs.sound === false) { prefs.sound = true; applyPrefs(); save(); }
    try { window.ClinicalSFX && window.ClinicalSFX.unlock && window.ClinicalSFX.unlock(); } catch (_) {}
    sfx('complete', false);
  });
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => { if (prefs.theme === 'auto') applyPrefs(); };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }

  $('resetQuestionBtn').onclick=()=>{const q=list[index];if(!q)return;const members=shouldGroup(q)?groupMembers(q):[q];members.forEach(item=>{delete progress[item.id];delete groupSelections[item.id];delete pendingSelections[item.id];});clearAutoNext();save();selected=null;revealed=false;render();};
  $('resetRangeBtn').onclick=()=>{if(!list.length)return;const raw=window.prompt('请输入要重置的当前列表题号范围，例如 1-10：','1-'+list.length);if(!raw)return;const m=raw.match(/^(\d+)\s*[-~]\s*(\d+)$/);if(!m){window.alert('范围格式应为 1-10');return;}const start=Math.max(1,Number(m[1])),end=Math.min(list.length,Number(m[2]));for(let i=start-1;i<end;i++)(shouldGroup(list[i])?groupMembers(list[i]):[list[i]]).forEach(item=>{delete progress[item.id];delete groupSelections[item.id];delete pendingSelections[item.id];});clearAutoNext();index=Math.min(start-1,list.length-1);selected=null;revealed=false;save();render();};
  $('saveAiConfig').onclick=()=>{const oldUrl=normalizeAiBaseUrl(aiSettings.url);const newUrl=normalizeAiBaseUrl($('deepseekUrl') ? $('deepseekUrl').value : aiSettings.url);const urlChanged=newUrl!==oldUrl;aiSettings.key=$('deepseekKey').value.trim();aiSettings.model=$('deepseekModel').value.trim()||'deepseek-chat';aiSettings.url=newUrl;if(urlChanged){aiSettings.models=[];aiSettings.modelsUrl='';renderAiModelOptions();}if($('deepseekUrl'))$('deepseekUrl').value=aiSettings.url;saveAll();$('aiStatus').textContent='设置已保存到当前浏览器'+(aiSettings.url!==DEFAULT_AI_URL?'（自定义 API 地址）':'');if(urlChanged&&aiSettings.key)fetchAiModels({silent:true});};
  if($('fetchAiModels'))$('fetchAiModels').onclick=()=>fetchAiModels();
  $('generateReportBtn').onclick=requestAiReport;
  $('sheetJumpBtn').onclick=()=>{const n=Number($('sheetJump').value);if(!Number.isFinite(n)||n<1||n>list.length){$('sheetHint').textContent='请输入1～'+list.length+'之间的题号';return;}index=n-1;selected=null;revealed=false;editing=false;save();render();};
  $('sheetJump').addEventListener('keydown',e=>{if(e.key==='Enter')$('sheetJumpBtn').click();});
  const overlayTimers = new WeakMap();
  const showOverlay = el => {
    if (!el) return;
    clearTimeout(overlayTimers.get(el));
    el.hidden = false;
    el.classList.remove('page-leave', 'page-enter');
    void el.offsetWidth;
    el.classList.add('page-enter');
  };
  const hideOverlay = (el, immediate) => {
    if (!el || el.hidden) return;
    clearTimeout(overlayTimers.get(el));
    el.classList.remove('page-enter');
    if (immediate) { el.classList.remove('page-leave'); el.hidden = true; return; }
    el.classList.add('page-leave');
    overlayTimers.set(el, setTimeout(() => { el.hidden = true; el.classList.remove('page-leave'); }, 185));
  };
  // ======================= 多级设置 =======================
  const SETTINGS_PANEL_TITLES = {home:'设置',practice:'练习范围与筛选',group:'组题与重置',exam:'模拟考试',knowledge:'考点显示与考点库',appearance:'外观、阅读与音效',notes:'学习笔记导出',backup:'学习数据备份',ai:'DeepSeek 学习助手',stats:'学习统计',about:'题库与教材说明'};
  let settingsPanel = 'home';
  const showSettingsPanel = (name) => {
    const panels = [...document.querySelectorAll('#settingsPage [data-settings-panel]')];
    const valid = panels.some(p => p.dataset.settingsPanel === name) ? name : 'home';
    settingsPanel = valid;
    panels.forEach(p => { p.hidden = p.dataset.settingsPanel !== valid; });
    const title = SETTINGS_PANEL_TITLES[valid] || '设置';
    if ($('settingsHeadingTitle')) $('settingsHeadingTitle').textContent = title;
    if ($('settingsSubjectLabel')) $('settingsSubjectLabel').textContent = valid === 'home' ? (subject + ' · ' + totalQuestionCount.toLocaleString('zh-CN') + ' 道题 · v2.6.11') : (subject + ' · ' + title);
    if ($('settingsVer')) $('settingsVer').hidden = valid !== 'home';
    if ($('settingsPage')) $('settingsPage').scrollTop = 0;
    if (valid === 'ai') {
      const savedBase = normalizeAiBaseUrl(aiSettings.url);
      const hasKey = !!((aiSettings.key || '').trim() || ($('deepseekKey') && ($('deepseekKey').value || '').trim()));
      if (hasKey && (!Array.isArray(aiSettings.models) || !aiSettings.models.length || normalizeAiBaseUrl(aiSettings.modelsUrl || '') !== savedBase)) {
        setTimeout(() => { if (settingsPanel === 'ai') fetchAiModels({silent:true}); }, 60);
      }
    }
  };
  const closeSettings = (immediate) => { hideOverlay($('settingsPage'), immediate === true); settingsPanel = 'home'; $('mainView').hidden=false; document.body.classList.remove('settings-open'); if(location.hash==='#settings')history.replaceState(null,'',location.pathname+location.search); };
  const openSettings = () => {
    clearAutoNext();
    closeNotesView(true);
    closeKnowledgeView(true);
    $('settingsSubjectLabel').textContent=subject; $('mainView').hidden=true; showOverlay($('settingsPage'));
    showSettingsPanel('home');
    document.body.classList.add('settings-open'); if(location.hash!=='#settings')history.pushState({settings:true},'','#settings');
    closeSubjectDrawer();
    const locked = exam.active && !exam.finished;
    ['sourceSelect','chapterTrigger','qtypeTrigger','chapterAll','qtypeAll','searchInput','sharedGroupMode','randomBtn','filterGroupBtn','randomGroupBtn','clearGroupBtn','resetRangeBtn','resetProgress'].forEach(id => { const el = $(id); if (el) el.disabled = locked; });
    document.querySelectorAll('#modeList [data-mode]').forEach(b => b.disabled = locked);
    document.querySelectorAll('#orderSeg [data-order]').forEach(b => b.disabled = locked);
    renderStudyStats();
    if (locked) $('examStatus').textContent = '考试进行中，交卷后才能修改筛选条件';
  };
  window.addEventListener('popstate',()=>{
    const skp = $('skpPanel');
    if (skp && !skp.hidden) { hideOverlay(skp, true); $('mainView').hidden=false; skpActiveQid=null; return; }
    const kpPage = $('knowledgePage');
    if (kpPage && !kpPage.hidden) { kpStack = []; kpTocSubject='all'; kpTocPart=null; kpTocChapter=null; kpTocPanel='toc'; hideOverlay(kpPage, true); $('mainView').hidden=false; document.body.classList.remove('knowledge-open'); return; }
    const sPage = $('settingsPage');
    if (sPage && !sPage.hidden) { hideOverlay(sPage, true); settingsPanel='home'; $('mainView').hidden=false; document.body.classList.remove('settings-open'); }
  });
  window.closeSubjectDrawer = () => { document.body.classList.remove('drawer-open'); $('drawerShade').hidden=true; };
  const closeSubjectDrawer = window.closeSubjectDrawer;

  // ======================= 知识点库 =======================
  const kpSubjectMap = () => {
    const map = new Map();
    kpPoints.forEach(p => map.set(p.subject, (map.get(p.subject) || 0) + 1));
    return map;
  };
  const kpStepText = s => typeof s === 'string' ? s : (s && (s.text || s.label || s.title)) ? (s.text || s.label || s.title) : (s == null ? '' : String(s));
  const kpSearchText = p => [
    p.title, p.subject, p.area, p.summary || p.brief, p.refChapter || p.chapter, p.book, p.mnemonic || '',
    (Array.isArray(p.keys) ? p.keys : (Array.isArray(p.mechanism) ? p.mechanism : [])).join(' '),
    (Array.isArray(p.pitfalls) ? p.pitfalls : []).join(' '),
    p.table ? [p.table.title || '', (p.table.cols || []).join(' '), (p.table.rows || []).map(r => Array.isArray(r) ? r.join(' ') : String(r)).join(' ')].join(' ') : '',
    p.flow ? [p.flow.title || '', (p.flow.steps || []).map(kpStepText).join(' ')].join(' ') : ''
  ].join(' ').toLowerCase();
  const kpTierRank = p => ({'核心考点':4, '高频考点':3, '常考考点':2, '基础考点':1}[p.tier] || (p.curated ? 3 : 1));
  const kpSorted = () => kpPoints.slice().sort((a, b) => num(a.seq) - num(b.seq) || String(a.subject || '').localeCompare(String(b.subject || ''), 'zh'));
  const kpHayCache = new Map(kpPoints.map(p => [p.id, kpSearchText(p)]));

  // ======================= v2.2.0 层级知识地图（学科→篇→章→节→亚组→叶考点） =======================
  const KP_GROUP_RULES = [
    { key: 'etiology', label: '病因与机制', re: /病因|发病机制|病理生理|诱因|危险因素|流行病学|发病机制|病因学/ },
    { key: 'manifest', label: '临床表现', re: /表现|症状|体征|综合征|临床特征|典型表现|临床要点/ },
    { key: 'exam', label: '辅助检查', re: /检查|辅助检查|检验|影像|实验室|诊断方法|辅助检查/ },
    { key: 'diag', label: '诊断与鉴别', re: /诊断|鉴别|分型|分期|分级/ },
    { key: 'treat', label: '治疗与并发症', re: /治疗|处理|手术|用药|药物|并发症|预后|护理|防治/ }
  ];
  const kpGroupOf = p => {
    const text = String((p.title || '') + ' ' + (p.brief || '') + ' ' + (p.area || ''));
    for (const rule of KP_GROUP_RULES) if (rule.re.test(text)) return rule.label;
    return '其他要点';
  };
  const kpGroupArray = (arr, keyFn) => {
    const m = new Map();
    arr.forEach(p => { const k = keyFn(p); if (!m.has(k)) m.set(k, []); m.get(k).push(p); });
    return [...m.entries()].map(([key, items]) => ({ key, items }));
  };
  let kpMapTree = null;
  const kpBuildTree = () => {
    if (kpMapTree) return kpMapTree;
    kpMapTree = kpGroupArray(kpPoints, p => p.subject || '其他').map(part => ({
      type: 'subject', key: part.key, label: part.key, count: part.items.length,
      children: kpGroupArray(part.items, p => p.part || '其他篇').map(ch => ({
        type: 'part', key: ch.key, label: ch.key, count: ch.items.length,
        children: kpGroupArray(ch.items, p => p.chapter || '其他章').map(sec => ({
          type: 'chapter', key: sec.key, label: sec.key, count: sec.items.length,
          children: kpGroupArray(sec.items, p => p.section || '其他节').map(grp => ({
            type: 'section', key: grp.key, label: grp.key, count: grp.items.length,
            children: kpGroupArray(grp.items, kpGroupOf).map(g => ({
              type: 'group', key: g.key, label: g.key, count: g.items.length,
              children: g.items.map(p => ({ type: 'leaf', key: p.id, label: p.title, kp: p }))
            }))
          }))
        }))
      }))
    }));
    return kpMapTree;
  };
  // 在树中按路径定位当前节点（path 为各层 key 数组）
  const kpMapLocate = path => {
    let nodes = kpBuildTree();
    let node = null;
    for (const key of path) {
      node = (nodes || []).find(n => n.key === key);
      if (!node) return { parent: null, node: null, nodes: [] };
      nodes = node.children || [];
    }
    return { parent: node, node, nodes };
  };
  const kpMapCollectLeaves = node => {
    const out = [];
    const walk = n => { if (!n) return; if (n.type === 'leaf') out.push(n); else (n.children || []).forEach(walk); };
    walk(node);
    return out;
  };
  const KP_MAP_LEVEL = { subject: '学科', part: '篇', chapter: '章', section: '节', group: '分组', leaf: '考点' };
  const KP_MAP_MAX_SUB = 12;
  const kpMapRelTag = n => {
    if (n.type === 'leaf') return { cls: 'rel-leaf', text: '考点' };
    if (n.type === 'group') return { cls: 'rel-group', text: n.label };
    return { cls: 'rel-class', text: '分类 · ' + (KP_MAP_LEVEL[n.type] || '分类') };
  };
  const kpMapCap = (arr, max) => ({ items: arr.slice(0, max), extra: Math.max(0, arr.length - max) });
  // 二级 / 三级胶囊节点：非叶节点可下钻，叶节点直接进详情
  const kpMapSubHtml = (n, depth) => {
    const kids = (n.children || []).length;
    if (n.type === 'leaf') {
      const lc = (n.kp && (Number(n.kp.count) || 0)) ? '<span class="map-node-count">' + n.kp.count + '</span>' : '';
      return '<div class="map-sub"><button type="button" class="map-sub-node map-leaf" data-open-kp="' + esc(n.key) + '">'
        + '<span class="map-sub-label">' + esc(n.label) + '</span>' + lc + '</button></div>';
    }
    const tag = kpMapRelTag(n);
    const payload = esc(JSON.stringify({ level: n.type, key: n.key }));
    const count = '<span class="map-node-count">' + n.count + '</span>';
    const tagHtml = tag.text !== n.label ? '<span class="map-rel ' + tag.cls + '">' + esc(tag.text) + '</span>' : '';
    let inner = '';
    if (kids && depth < 2) {
      const { items, extra } = kpMapCap(n.children, KP_MAP_MAX_SUB);
      inner = '<div class="map-sub-children">' + items.map(c => kpMapSubHtml(c, depth + 1)).join('')
        + (extra ? '<div class="map-more">+' + extra + ' 更多（点击进入查看）</div>' : '') + '</div>';
    }
    return '<div class="map-sub"><button type="button" class="map-sub-node map-' + n.type + '" data-kp-map="' + payload + '">'
      + tagHtml
      + '<span class="map-sub-label">' + esc(n.label) + '</span>' + count
      + (kids ? '<span class="map-node-go">→</span>' : '') + '</button>' + inner + '</div>';
  };
  // 一级分支卡片：中心主题的直接子节点
  const kpMapBranchHtml = n => {
    const kids = (n.children || []).length;
    if (n.type === 'leaf') {
      const lc = (n.kp && (Number(n.kp.count) || 0)) ? '<span class="map-node-count">' + n.kp.count + '</span>' : '';
      return '<div class="map-branch map-branch-leaf"><button type="button" class="map-branch-card map-leaf" data-open-kp="' + esc(n.key) + '">'
        + '<span class="map-rel rel-leaf">考点</span><span class="map-branch-label">' + esc(n.label) + '</span>' + lc + '</button></div>';
    }
    const tag = kpMapRelTag(n);
    const payload = esc(JSON.stringify({ level: n.type, key: n.key }));
    const tagHtml = tag.text !== n.label ? '<span class="map-rel ' + tag.cls + '">' + esc(tag.text) + '</span>' : '';
    let sub = '';
    if (kids) {
      const { items, extra } = kpMapCap(n.children, KP_MAP_MAX_SUB);
      sub = '<div class="map-subwrap">' + items.map(c => kpMapSubHtml(c, 1)).join('')
        + (extra ? '<div class="map-more">+' + extra + ' 更多（点击分支进入）</div>' : '') + '</div>';
    }
    return '<div class="map-branch"><button type="button" class="map-branch-card map-' + n.type + '" data-kp-map="' + payload + '">'
      + tagHtml
      + '<span class="map-branch-label">' + esc(n.label) + '</span>'
      + '<span class="map-node-count">' + n.count + '</span>'
      + (kids ? '<span class="map-node-go">→</span>' : '') + '</button>' + sub + '</div>';
  };
  const kpMapNodeHtml = (n, pathKey) => {
    if (n.type === 'leaf') {
      const lc = (n.kp && (Number(n.kp.count) || 0)) ? '<span class="map-node-count">' + n.kp.count + '</span>' : '';
      return '<button type="button" class="map-node map-leaf" data-open-kp="' + esc(n.key) + '">'
        + '<span class="map-node-label">' + esc(n.label) + '</span>' + lc + '</button>';
    }
    const payload = esc(JSON.stringify({ level: n.type, key: n.key }));
    return '<button type="button" class="map-node map-' + n.type + '" data-kp-map="' + payload + '">'
      + '<span class="map-node-label">' + esc(n.label) + '</span>'
      + '<span class="map-node-count">' + n.count + '</span>'
      + ((n.children || []).length ? '<span class="map-node-go">→</span>' : '') + '</button>';
  };
  const renderKpMap = () => {
    const body = $('kpMapBody'); const crumb = $('kpMapCrumb');
    if (!body) return;
    const tree = kpBuildTree();
    const path = (window.kpMapPath || []);
    const { parent } = kpMapLocate(path);
    // 面包屑：全部学科 + 各级路径
    const crumbs = [{ label: '全部学科', key: '' }].concat(path.map((key, i) => ({ label: key, key, idx: i + 1 })));
    if (crumb) {
      crumb.innerHTML = crumbs.map((c, i) => {
        const active = i === crumbs.length - 1;
        return '<button type="button" class="map-crumb' + (active ? ' active' : '') + '" data-kp-map-crumb="' + i + '">' + esc(c.label) + '</button>'
          + (active ? '' : '<span class="map-crumb-sep">›</span>');
      }).join('');
    }
    const scope = parent || { label: '全部学科', type: 'subject', count: tree.length, children: tree };
    const leaves = kpMapCollectLeaves(parent);
    const scopeTag = kpMapRelTag(scope);
    const scopeUnit = scope.type === 'subject' ? '个学科' : '个考点';
    const { items, extra } = kpMapCap(scope.children || [], KP_MAP_MAX_SUB);
    let html = '<div class="map-map"><div class="map-center">'
      + '<span class="map-rel ' + scopeTag.cls + '">' + esc(scopeTag.text) + '</span>'
      + '<span class="map-center-label">' + esc(scope.label || '考点地图') + '</span>'
      + '<span class="map-center-count">' + (scope.count || leaves.length) + ' ' + scopeUnit + '</span></div>';
    html += '<div class="map-branches">' + items.map(kpMapBranchHtml).join('')
      + (extra ? '<div class="map-more">+' + extra + ' 更多分支（点击分支标题查看）</div>' : '') + '</div></div>';
    // 兜底：可折叠、可搜索的考点清单
    const kw = (kpQuery || '').trim().toLowerCase();
    const listed = kw ? leaves.filter(l => kpSearchText(l.kp).includes(kw)) : leaves;
    html += '<details class="map-list-fallback"><summary>本范围考点清单（' + listed.length + ' 个，可折叠）</summary><div class="map-leaf-list">'
      + listed.map(l => kpMapNodeHtml(l, l.key)).join('') + '</div></details>';
    body.innerHTML = html;
  };
  const kpSetMapMode = mode => {
    window.kpMapMode = mode;
    if ($('kpViewListBtn')) $('kpViewListBtn').classList.toggle('active', mode === 'list');
    if ($('kpViewMapBtn')) $('kpViewMapBtn').classList.toggle('active', mode === 'map');
    if ($('kpListView')) $('kpListView').hidden = mode !== 'list';
    if ($('kpMapView')) $('kpMapView').hidden = mode !== 'map';
    if (mode === 'map') renderKpMap(); else renderKnowledge();
  };

  // ======================= v2.3.0 章节导航（默认视图） =======================
  const num = (v, d = 0) => (typeof v === 'number' && !isNaN(v)) ? v : d;
  const kpPartKey = p => p.part || '其他篇';
  const kpChapterKey = p => p.chapter || '其他章';
  const kpSectionKey = p => p.section || '其他节';
  const kpPathOf = p => [p.subject, p.part, p.chapter, p.section].filter(Boolean);

  const tocSubjectList = () => {
    const m = new Map();
    kpPoints.forEach(p => {
      const s = p.subject || '其他';
      const e = m.get(s) || { subject: s, count: 0, qCount: 0 };
      e.count += 1; e.qCount += Number(p.count) || 0;
      m.set(s, e);
    });
    return [...m.values()].sort((a, b) => b.count - a.count || a.subject.localeCompare(b.subject, 'zh'));
  };

  // 按 篇 > 章 聚合：返回 [{ part, chapters: [{ part, chapter, sections:Set, kps:[], qCount }] }]
  const tocChaptersOf = subject => {
    const scope = kpPoints.filter(p => subject === 'all' || p.subject === subject);
    const partMap = new Map();
    scope.forEach(p => {
      const part = kpPartKey(p);
      const ch = kpChapterKey(p);
      if (!partMap.has(part)) partMap.set(part, new Map());
      const cmap = partMap.get(part);
      if (!cmap.has(ch)) cmap.set(ch, { part, chapter: ch, po: num(p.po), co: num(p.co), seq: num(p.seq), sections: new Set(), kps: [], qCount: 0 });
      const c = cmap.get(ch);
      c.sections.add(kpSectionKey(p)); c.kps.push(p); c.qCount += Number(p.count) || 0;
    });
    return [...partMap.entries()].map(([part, cmap]) => {
      const chapters = [...cmap.values()].sort((a, b) =>
        num(a.co) - num(b.co) || num(a.po) - num(b.po) || num(a.seq) - num(b.seq));
      return { part, chapters };
    }).sort((a, b) => {
      const pa = Math.min(...a.chapters.map(c => num(c.po)));
      const pb = Math.min(...b.chapters.map(c => num(c.po)));
      return pa - pb || a.part.localeCompare(b.part, 'zh');
    });
  };

  // 某章下按 节 分组的叶考点
  const tocLeavesOf = (subject, part, chapter, query) => {
    const kw = (query || '').trim().toLowerCase();
    const scope = kpPoints.filter(p =>
      p.subject === subject && kpPartKey(p) === part && kpChapterKey(p) === chapter &&
      (!kw || (kpHayCache.get(p.id) || kpSearchText(p)).includes(kw)));
    const m = new Map();
    scope.forEach(p => { const s = kpSectionKey(p); if (!m.has(s)) m.set(s, []); m.get(s).push(p); });
    return [...m.entries()].map(([section, kps]) => ({ section, kps: kps.sort((a, b) => num(a.seq) - num(b.seq)) }))
      .sort((a, b) => num(a.kps[0].so) - num(b.kps[0].so) || a.section.localeCompare(b.section, 'zh'));
  };

  const tocLeafCardHtml = p => {
    const brief = p.brief || p.summary || '';
    return '<button type="button" class="toc-kp-card" data-open-kp="' + esc(p.id) + '">'
      + '<span class="toc-kp-title">' + esc(p.title) + '</span>'
      + (brief ? '<span class="toc-kp-brief">' + esc(String(brief).slice(0, 90)) + '</span>' : '')
      + '<span class="toc-kp-meta"><span class="toc-kp-qcount">关联 ' + (Number(p.count) || 0) + ' 题</span>' + (p.tier ? '<span class="kp-badge">' + esc(p.tier) + '</span>' : '') + '</span>'
      + '</button>';
  };

  const tocSubjectChipsHtml = () => {
    const list = tocSubjectList();
    const chip = (key, label, n) => '<button type="button" class="kp-chip' + (kpTocSubject === key ? ' active' : '') + '" data-toc-subject="' + esc(key) + '">' + esc(label) + '<em>' + n + '</em></button>';
    return chip('all', '全部学科', kpPoints.length) + list.map(s => chip(s.subject, s.subject, s.count)).join('');
  };

  // 学科总览：学科卡片
  const renderTocOverview = body => {
    const list = tocSubjectList();
    body.innerHTML = '<div class="toc-subject-grid">' + list.map(s =>
      '<button type="button" class="toc-subject-card" data-toc-subject="' + esc(s.subject) + '">'
      + '<span class="toc-subject-name">' + esc(s.subject) + '</span>'
      + '<span class="toc-subject-meta">' + s.count + ' 个考点 · ' + s.qCount.toLocaleString('zh-CN') + ' 题</span>'
      + '<span class="toc-subject-go">进入章节 ›</span></button>').join('') + '</div>';
  };

  // 章列表（按篇分组）
  const renderTocList = body => {
    const groups = tocChaptersOf(kpTocSubject);
    let html = '';
    groups.forEach(g => {
      const chCount = g.chapters.reduce((a, c) => a + c.kps.length, 0);
      html += '<div class="toc-part-group"><div class="toc-part-head">' + esc(g.part) + '<span class="toc-part-note">' + g.chapters.length + ' 章 · ' + chCount + ' 考点</span></div>';
      html += '<div class="toc-chapter-list">';
      g.chapters.forEach(c => {
        html += '<button type="button" class="toc-chapter-row" data-toc-part="' + esc(c.part) + '" data-toc-chapter="' + esc(c.chapter) + '">'
          + '<span class="toc-chapter-name">' + esc(c.chapter) + '</span>'
          + '<span class="toc-chapter-meta"><span>' + c.sections.size + ' 节</span><span>' + c.kps.length + ' 考点</span><span>关联 ' + c.qCount + ' 题</span></span>'
          + '<span class="toc-chapter-arrow" aria-hidden="true">›</span></button>';
      });
      html += '</div></div>';
    });
    body.innerHTML = html || '<div class="kp-empty">该学科暂未收录考点。</div>';
  };

  // 跨章节关键词搜索结果（带完整路径）
  const renderTocSearch = body => {
    const kw = kpTocQuery.trim().toLowerCase();
    const hits = kpPoints.filter(p => !kw || (kpHayCache.get(p.id) || kpSearchText(p)).includes(kw));
    if (!hits.length) { body.innerHTML = '<div class="kp-empty">没有找到匹配的考点，试试更换关键词。</div>'; return; }
    body.innerHTML = '<div class="toc-search-note">命中 ' + hits.length + ' 个考点：</div><div class="toc-search-list">' + hits.map(p =>
      '<button type="button" class="toc-kp-card toc-kp-card-path" data-open-kp="' + esc(p.id) + '">'
      + '<span class="toc-kp-title">' + esc(p.title) + '</span>'
      + '<span class="toc-kp-path">' + kpPathOf(p).join(' › ') + '</span>'
      + '<span class="toc-kp-meta"><span class="toc-kp-qcount">关联 ' + (Number(p.count) || 0) + ' 题</span></span></button>').join('') + '</div>';
  };

  // 本章知识关系简图：按章内边类型分组的轻量 HTML 链（非 SVG，节点均可点击进知识点；移动端即列表）
  const tocChapterRelMapHtml = (g, subject, part, chapter) => {
    if (!g || !Array.isArray(g.nodes)) return '';
    const mine = g.nodes.filter(n => n.part === part && n.chapter === chapter);
    const ids = new Set(mine.map(n => n.id));
    if (!mine.length) return '';
    const nodeById = new Map(g.nodes.map(n => [n.id, n]));
    const groups = new Map();
    const push = (label, row) => { if (!groups.has(label)) groups.set(label, []); groups.get(label).push(row); };
    (g.edges || []).forEach(e => {
      if (!ids.has(e.s) || !ids.has(e.t)) return;
      const s = nodeById.get(e.s), t = nodeById.get(e.t);
      push(KG_EDGE_LABEL[e.type] || '关联', { s: e.s, t: e.t, sTitle: (s && s.title) || e.s, tTitle: (t && t.title) || e.t });
    });
    (g.extEdges || []).forEach(e => {
      if (!ids.has(e.s)) return;
      push(KG_EDGE_LABEL[e.type] || '跨学科关联', { s: e.s, t: e.t, sTitle: (nodeById.get(e.s) && nodeById.get(e.s).title) || e.s, tTitle: e.tTitle || e.t, subjT: e.tSubject });
    });
    if (!groups.size) return '';
    let html = '';
    groups.forEach((rows, label) => {
      html += '<div class="toc-relmap-group"><h3>' + esc(label) + '</h3><div class="toc-relmap-rows">';
      rows.forEach(r => {
        html += '<div class="toc-relmap-row">'
          + '<button type="button" class="kp-graph-link" data-open-kp="' + esc(r.s) + '">' + esc(r.sTitle) + '</button>'
          + '<span class="toc-relmap-arrow">→</span>'
          + '<button type="button" class="kp-graph-link" data-open-kp="' + esc(r.t) + '">' + esc(r.tTitle) + (r.subjT ? '<span class="kp-graph-subj">' + esc(r.subjT) + '</span>' : '') + '</button>'
          + '</div>';
      });
      html += '</div></div>';
    });
    return html;
  };

  // 章页面：导学卡 + 节分组叶考点 + 可选关系简图
  const renderTocChapter = body => {
    const subject = kpTocSubject, part = kpTocPart, chapter = kpTocChapter;
    const leaves = tocLeavesOf(subject, part, chapter, kpTocChapterQuery);
    const totalKps = kpPoints.filter(p => p.subject === subject && kpPartKey(p) === part && kpChapterKey(p) === chapter);
    let html = '<div class="toc-breadcrumb">'
      + '<button type="button" class="map-crumb" data-toc-crumb="0">章节导航</button><span class="map-crumb-sep">›</span>'
      + '<button type="button" class="map-crumb" data-toc-crumb="1">' + esc(subject) + '</button><span class="map-crumb-sep">›</span>'
      + '<button type="button" class="map-crumb" data-toc-crumb="2">' + esc(part) + '</button><span class="map-crumb-sep">›</span>'
      + '<span class="map-crumb active">' + esc(chapter) + '</span></div>';
    html += '<div class="toc-chapter-head"><h2>' + esc(chapter) + '</h2><span>' + totalKps.length + ' 个考点 · ' + totalKps.reduce((a, p) => a + (Number(p.count) || 0), 0) + ' 题</span></div>';
    html += '<input id="kpTocChapterFilter" class="toc-filter" type="search" placeholder="在本章内按标题 / 简介过滤…" value="' + esc(kpTocChapterQuery) + '" autocomplete="off">';
    // 导学卡（异步填充，先占位）
    html += '<details class="toc-guide" id="kpTocGuide" hidden><summary>本章导学</summary><div id="kpTocGuideBody" class="toc-guide-body"></div></details>';
    // 本章关系简图（异步填充，可折叠；非首屏大 SVG）
    html += '<details class="toc-relmap" id="kpTocRelMap" hidden><summary>本章知识关系简图</summary><div id="kpTocRelMapBody" class="toc-relmap-body"></div></details>';
    html += '<div class="toc-section-list">';
    leaves.forEach(g => {
      html += '<div class="toc-section-group"><div class="toc-section-head">' + esc(g.section) + '<span>' + g.kps.length + ' 个考点</span></div><div class="toc-section-kps">' + g.kps.map(tocLeafCardHtml).join('') + '</div></div>';
    });
    html += '</div>';
    if (!leaves.length) html += '<div class="kp-empty">本章没有匹配的考点。</div>';
    body.innerHTML = html;
    // 异步填充导学与关系简图（懒加载，不阻塞首屏点击）
    ensureGraph(subject).then(g => {
      if (g && g.guides) {
        const guide = g.guides[[subject, part, chapter].join('||')] || null;
        const guideEl = $('kpTocGuide');
        if (guideEl && guide) {
          const bodyEl = $('kpTocGuideBody');
          guideEl.hidden = false;
          if (bodyEl) bodyEl.innerHTML = kpGuideHtml(guide);
        }
      }
      const relEl = $('kpTocRelMap');
      if (relEl) {
        const rel = tocChapterRelMapHtml(g, subject, part, chapter);
        if (rel) {
          relEl.hidden = false;
          const relBody = $('kpTocRelMapBody');
          if (relBody) relBody.innerHTML = rel;
        }
      }
    }).catch(() => {});
  };

  const renderToc = () => {
    const body = $('kpTocBody'); if (!body) return;
    if ($('kpTocSubjects')) $('kpTocSubjects').innerHTML = tocSubjectChipsHtml();
    if (kpTocQuery.trim()) { renderTocSearch(body); if ($('kpTocSearchCount')) $('kpTocSearchCount').textContent = '关键词结果'; return; }
    if (kpTocPanel === 'chapter' && kpTocChapter) renderTocChapter(body);
    else if (kpTocSubject !== 'all') renderTocList(body);
    else renderTocOverview(body);
    if ($('kpTocSearchCount')) $('kpTocSearchCount').textContent = kpTocSubject === 'all' ? '全部学科' : kpTocSubject;
  };

  // 显示/隐藏章节导航视图，统一控制三个知识库子视图
  const kpShowPanel = panel => {
    if ($('kpTocView')) $('kpTocView').hidden = panel !== 'toc';
    if ($('kpListView')) $('kpListView').hidden = panel !== 'list';
    if ($('kpMapView')) $('kpMapView').hidden = panel !== 'map';
    if ($('kpDetailView')) $('kpDetailView').hidden = panel !== 'detail';
  };

  // 从导航栈恢复某一层
  const kpRestoreEntry = entry => {
    if (!entry) { closeKnowledgeView(); return; }
    if (entry.type === 'detail') { openKnowledgeDetail(entry.id, false); return; }
    kpTocSubject = entry.subject || 'all';
    kpTocPart = entry.part || null;
    kpTocChapter = entry.chapter || null;
    kpTocChapterQuery = '';
    kpTocPanel = entry.type === 'chapter' ? 'chapter' : 'toc';
    kpShowPanel('toc');
    renderKnowledge();
    renderToc();
    if (entry.scroll != null && $('knowledgePage')) $('knowledgePage').scrollTop = entry.scroll;
  };

  // 返回上一层（逐级）
  const kpGoBack = () => {
    const page = $('knowledgePage');
    const top = kpStack[kpStack.length - 1];
    if (top && top.type === 'detail') {
      kpStack.pop();
      const prev = kpStack[kpStack.length - 1];
      if (prev) kpRestoreEntry(prev); else closeKnowledgeView(true);
      sfx('flipBack'); return;
    }
    if (top && top.type === 'chapter') {
      kpStack.pop();
      kpTocPanel = 'toc'; kpTocPart = null; kpTocChapter = null; kpTocChapterQuery = '';
      kpShowPanel('toc'); renderToc();
      if (page) page.scrollTop = top.scroll || 0;
      sfx('flipBack'); return;
    }
    // toc 层或栈空：关闭回题目页
    closeKnowledgeView(); sfx('close');
  };

  // 进入详情：先压栈（记录当前导航层与滚动位置）
  const kpEnterDetail = id => {
    const p = kpById.get(id); if (!p) return;
    const page = $('knowledgePage');
    // 进入详情前，把当前层（章/列表）的滚动位置回写到栈顶条目，便于返回时恢复
    if (kpStack.length) kpStack[kpStack.length - 1].scroll = page ? page.scrollTop : 0;
    kpStack.push({ type: 'detail', id, subject: p.subject, part: p.part || null, chapter: p.chapter || null, scroll: page ? page.scrollTop : 0 });
    openKnowledgeDetail(id, false);
  };
  const tocEnterDetail = kpEnterDetail;

  const kpCardHtml = (p, feature) => {
    const tier = p.tier || (p.curated ? '高频考点' : '基础考点');
    const badges = ['<span class="kp-badge ' + (kpTierRank(p) >= 3 ? 'teal' : '') + '">' + esc(tier) + '</span>'];
    const keysN = Array.isArray(p.keys) ? p.keys.length : (Array.isArray(p.mechanism) ? p.mechanism.length : 0);
    if (p.table) badges.push('<span class="kp-badge">题眼速查</span>');
    if (keysN >= 3) badges.push('<span class="kp-badge">核心结论</span>');
    return '<button type="button" class="kp-card' + (feature ? ' kp-feature' : '') + '" data-open-kp="' + esc(p.id) + '">'
      + '<div class="kp-card-top"><span class="kp-card-subject">' + esc(p.subject) + '</span>' + (p.area ? '<span class="kp-card-area">' + esc(p.area) + '</span>' : '') + '</div>'
      + '<h3 class="kp-card-title">' + esc(p.title) + '</h3>'
      + '<p class="kp-card-summary">' + esc(p.summary || p.brief || '') + '</p>'
      + '<div class="kp-card-foot">' + badges.join('') + '<span class="kp-qcount">关联 ' + (Number(p.count) || 0) + ' 题</span></div>'
      + '</button>';
  };
  // ======================= v2.2.0 详情渲染（新 schema） =======================
  const kpGraphNodeHtml = (node, sameSubject) => {
    if (!node || !node.id) return '';
    const subjTag = (!sameSubject && node.subject) ? '<span class="kp-graph-subj">' + esc(node.subject) + '</span>' : '';
    return '<button type="button" class="kp-graph-link" data-open-kp="' + esc(node.id) + '">' + esc(node.title || node.id) + subjTag + '</button>';
  };
  const kpGraphBlock = (title, nodes, sameSubject) => {
    if (!Array.isArray(nodes) || !nodes.length) return '';
    return '<div class="kp-graph-block"><h3 class="kp-graph-title">' + esc(title) + '</h3><div class="kp-graph-links">'
      + nodes.map(n => kpGraphNodeHtml(n, sameSubject)).join('') + '</div></div>';
  };
  // 导学卡渲染（overview / framework / coreLogic / confusions / connections）
  const kpGuideHtml = guide => {
    if (!guide || typeof guide !== 'object') return '';
    const keys = [
      ['overview', '概述'], ['framework', '知识框架'], ['coreLogic', '核心逻辑链'],
      ['confusions', '易混提示'], ['connections', '关联延伸']
    ];
    let html = '';
    keys.forEach(([k, label]) => {
      const v = guide[k];
      if (!v) return;
      if (Array.isArray(v)) {
        if (!v.length) return;
        html += '<div class="guide-block"><h3>' + esc(label) + '</h3><ul class="kp-keys">' + v.map(x => '<li>' + esc(typeof x === 'string' ? x : (x.text || x.label || x.title) || String(x)) + '</li>').join('') + '</ul></div>';
      } else if (typeof v === 'string' && v.trim()) {
        html += '<div class="guide-block"><h3>' + esc(label) + '</h3><p>' + esc(v) + '</p></div>';
      }
    });
    return html;
  };
  const KG_EDGE_LABEL = {
    prerequisite: '先修 · 为…打基础', supports: '为…打基础',
    cause: '病因来自…', caused_by: '由…导致',
    mechanism: '机制参与…', mechanism_of: '机制参与…',
    differential: '鉴别诊断', diagnosis: '用于诊断 / 评估…', diagnosed_by: '用于诊断 / 评估…',
    treatment: '用于治疗…', treated_by: '用于治疗…',
    complication: '是…的并发症', complication_of: '是…的并发症',
    progression: '由…进展', progressed_from: '由…进展而来',
    same_chapter: '同章相邻', cross_discipline: '跨学科关联'
  };
  // ---------- v2.4.0 考点详情折叠面板 ----------
  const KP_FOLD_CORE = new Set(['ref', 'definition', 'chain', 'conceptChain', 'keys']);
  const kpFoldState = new Map(); // kpId -> Map(sec -> open bool)
  const KP_CHIP_LABEL = { ref:'定位', definition:'定义', chain:'机制', conceptChain:'因果链', clinical:'表现', investigations:'检查', diagnosis:'诊断', differential:'鉴别', treatment:'治疗', pitfalls:'易错', mnemonic:'口诀', graph:'关联', samples:'典型题' };
  const kpFoldWrap = (sec, title, inner, count) => {
    const badge = count ? '<small>' + esc(count) + '</small>' : '';
    return '<details class="kp-fold" data-kp-sec="' + esc(sec) + '"' + (KP_FOLD_CORE.has(sec) ? ' open' : '') + '>'
      + '<summary class="kp-fold-summary"><span class="kp-fold-title">' + esc(title) + '</span>' + badge
      + '<span class="kp-fold-arrow" aria-hidden="true">▾</span></summary>'
      + '<div class="kp-fold-body">' + inner + '</div></details>';
  };
  const kpFoldTools = (secs) => {
    const chips = secs.filter(s => KP_CHIP_LABEL[s.sec])
      .map(s => '<button type="button" class="kp-chip" data-kp-sec-link="' + esc(s.sec) + '">' + KP_CHIP_LABEL[s.sec] + '</button>').join('');
    return '<div class="kp-detail-tools"><div class="kp-fold-chips" role="group" aria-label="分区快捷导航">' + chips + '</div>'
      + '<div class="kp-fold-btns"><button type="button" class="kp-fold-btn" data-kp-fold-all="open">展开全部</button>'
      + '<button type="button" class="kp-fold-btn" data-kp-fold-all="close">收起全部</button></div></div>';
  };
  const applyKpFoldState = (id, root) => {
    if (!root) return;
    const state = kpFoldState.get(id);
    root.querySelectorAll('details.kp-fold').forEach(det => {
      const sec = det.dataset.kpSec;
      det.open = state && state.has(sec) ? Boolean(state.get(sec)) : KP_FOLD_CORE.has(sec);
    });
  };
  const kpDetailHtmlV2 = (f, concept) => {
    const g = f.graph || {};
    const tier = f.tier || '基础考点';
    const book = f.book || '人卫版规划教材';
    const edition = f.edition || '';
    const breadcrumb = [f.part, f.chapter, f.section, f.subsection].filter(Boolean);
    const authors = f.authors ? f.authors + ' 主编' : '';
    let pageHtml;
    if (f.page_verified && f.page_start != null) {
      pageHtml = '<b>P.' + esc(String(f.page_start)) + '–' + esc(String(f.page_end)) + '</b>' + (f.subsection ? ' · 小节：' + esc(f.subsection) : '');
    } else {
      pageHtml = '<b>页码未核实</b>' + (f.page_note ? ' <span class="kp-page-note">' + esc(f.page_note) + '</span>' : '');
    }
    const heroHtml = '<section class="kp-detail-hero">'
      + '<div class="kp-detail-top"><button type="button" class="kp-back-list" data-kp-back-list="1">← 返回上一层</button><span class="kp-card-subject">' + esc(f.subject || '') + '</span>' + (f.area ? '<span class="kp-card-area">' + esc(f.area) + '</span>' : '') + '</div>'
      + '<h1>' + esc(f.title) + '</h1>'
      + '<p class="kp-detail-lede">' + esc(f.brief || f.definition || '') + '</p>'
      + '<div class="kp-detail-meta"><span class="kp-meta-pill">关联 <b>' + (Number(f.count) || 0) + '</b> 道题</span><span class="kp-meta-pill">' + esc(tier) + '</span><span class="kp-meta-pill">人卫《' + esc(book) + '》' + esc(edition) + '</span></div>'
      + '<div class="kp-detail-actions"><button type="button" class="kp-cta" data-kp-practice="' + esc(f.id) + '">练习本考点题目（' + (Number(f.count) || 0) + '）</button><button type="button" class="kp-ghost" data-kp-back-list="1">浏览其他考点</button></div>'
      + '</section>';
    const secs = [];
    const push = (sec, title, inner, count) => { if (inner) secs.push({ sec, title, inner, count }); };
    const arrVal = v => typeof v === 'string' ? v : (v && (v.text || v.name || v.label || v.title)) || String(v == null ? '' : v);
    // 教材定位（核心，默认展开）
    let refInner = '';
    if (breadcrumb.length) refInner += '<div class="kp-breadcrumb">' + breadcrumb.map(x => '<span class="kp-breadcrumb-item">' + esc(x) + '</span>').join('<span class="kp-breadcrumb-sep">›</span>') + '</div>';
    refInner += '<div class="kp-ref-grid">'
      + '<div class="kp-ref-item"><span>教材 / 版次</span><b>《' + esc(book) + '》' + esc(edition) + '</b></div>'
      + '<div class="kp-ref-item"><span>主编 / 年份</span><b>' + esc(authors) + (f.year ? ' · ' + esc(f.year) + ' 年' : '') + '</b></div>'
      + '<div class="kp-ref-item"><span>页码</span><b>' + pageHtml + '</b></div>'
      + '</div>';
    if (f.page_source) refInner += '<p class="kp-ref-note"><a target="_blank" rel="noopener" href="' + esc(f.page_source) + '">页码来源链接 ↗</a></p>';
    push('ref', '教材定位', refInner, '');
    if (f.definition) push('definition', '定义 / 概述', '<section class="kp-section" data-kp-sec="definition"><h2 class="kp-section-title">定义 / 概述</h2><p class="kp-definition">' + esc(f.definition) + '</p></section>', '');
    const arrSec = (title, arr, sec, cls) => {
      if (!Array.isArray(arr) || !arr.length) return;
      push(sec, title, '<section class="kp-section" data-kp-sec="' + sec + '"><h2 class="kp-section-title">' + esc(title) + '</h2><ul class="kp-keys' + (cls ? ' ' + cls : '') + '">' + arr.map(x => '<li>' + esc(arrVal(x)) + '</li>').join('') + '</ul></section>', arr.length + ' 条');
    };
    if (f.epidemiology) arrSec('流行病学 / 发病概况', Array.isArray(f.epidemiology) ? f.epidemiology : [f.epidemiology], 'epidemiology');
    arrSec('病因 / 危险因素', f.etiology, 'etiology');
    arrSec('诱因 / 触发因素', f.triggers, 'triggers');
    arrSec('分类 / 分型', f.classification, 'classification');
    arrSec('病理生理 / 机制', f.pathophysiology || f.mechanism, 'mechanism');
    if (Array.isArray(f.pathogenesisChain) && f.pathogenesisChain.length) {
      push('chain', '发病机制 / 进展链条', '<section class="kp-section" data-kp-sec="chain"><h2 class="kp-section-title">发病机制 / 进展链条</h2><ol class="kp-flow">' + f.pathogenesisChain.map((s, i) =>
        '<li><span class="kp-flow-num">' + (i + 1) + '</span><span class="kp-flow-text">' + esc(arrVal(s)) + '</span></li>').join('') + '</ol></section>', f.pathogenesisChain.length + ' 步');
    }
    // v2.6.4：章节已有“发病机制 / 进展链条”时不再重复显示泛化的“疾病发生逻辑链 · 病理生理因果链”（旧版只比较字符串，措辞不同仍会重复）；仅当章节缺链条时用它补位
    const hasChapterChain = Array.isArray(f.pathogenesisChain) && f.pathogenesisChain.length > 0;
    const broadChain = (!hasChapterChain && concept && Array.isArray(concept.pathogenesisChain)) ? concept.pathogenesisChain.filter(s => s && (s.text || typeof s === 'string')) : [];
    if (broadChain.length) {
      const broadInner = '<section class="kp-section" data-kp-sec="conceptChain"><h2 class="kp-section-title">疾病发生逻辑链 · 病理生理因果链</h2>'
        + (concept.logicFlow ? '<p class="kp-definition">' + esc(concept.logicFlow) + '</p>' : '')
        + '<ol class="kp-flow">' + broadChain.map((s, i) => '<li><span class="kp-flow-num">' + (i + 1) + '</span><span class="kp-flow-text">'
          + (s.stage ? '<strong>' + esc(s.stage) + '：</strong>' : '') + esc(s.text || s) + '</span></li>').join('') + '</ol></section>';
      push('conceptChain', '疾病发生逻辑链 · 病理生理因果链', broadInner, broadChain.length + ' 步');
    }
    arrSec('临床表现 / 诊疗要点', f.manifestations || f.clinical, 'clinical', 'kp-clinical');
    arrSec('并发症', f.complications, 'complications');
    arrSec('辅助检查 / 检验', f.investigations, 'investigations');
    arrSec('诊断要点', f.diagnosis, 'diagnosis');
    const diffRows = Array.isArray(f.differential) ? f.differential : [];
    if (diffRows.length) {
      push('differential', '鉴别诊断', '<section class="kp-section" data-kp-sec="differential"><h2 class="kp-section-title">鉴别诊断</h2><div class="kp-table-wrap"><table class="kp-table"><thead><tr><th>鉴别点</th><th>相似处</th><th>主要区别</th></tr></thead><tbody>'
        + diffRows.map(d => '<tr><td>' + esc(d && d.name || '') + '</td><td>' + esc(d && d.similarity || '') + '</td><td>' + esc(d && d.difference || '') + '</td></tr>').join('')
        + '</tbody></table></div></section>', diffRows.length + ' 项');
    }
    arrSec('治疗 / 处理', f.treatment, 'treatment');
    if (f.prognosis) push('prognosis', '预后', '<section class="kp-section" data-kp-sec="prognosis"><h2 class="kp-section-title">预后</h2><p class="kp-definition">' + esc(f.prognosis) + '</p></section>', '');
    arrSec('预防 / 宣教', f.prevention, 'prevention');
    arrSec('考点提示 / 高频要点', f.examPoints, 'examPoints');
    const tables = Array.isArray(f.tables) && f.tables.length ? f.tables : (f.table && Array.isArray(f.table.cols) && f.table.cols.length ? [f.table] : []);
    const tableInner = [];
    let tableN = 0;
    tables.forEach((t, ti) => {
      if (!Array.isArray(t.cols) || !t.cols.length || !Array.isArray(t.rows) || !t.rows.length) return;
      tableN++;
      tableInner.push('<section class="kp-section" data-kp-sec="table"><h2 class="kp-section-title">对比速查 <small>' + esc(t.title || ('表 ' + (ti + 1))) + '</small></h2><div class="kp-table-wrap"><table class="kp-table"><thead><tr>' + t.cols.map(c => '<th>' + esc(c) + '</th>').join('') + '</tr></thead><tbody>'
        + t.rows.map(row => '<tr>' + t.cols.map((_, i) => '<td>' + esc(Array.isArray(row) && row[i] != null ? row[i] : (row && row[i] != null ? row[i] : '')) + '</td>').join('') + '</tr>').join('')
        + '</tbody></table></div></section>');
    });
    if (tableInner.length) push('table', '对比速查', tableInner.join(''), tableN + ' 表');
    arrSec('易错点', f.pitfalls, 'pitfalls', 'kp-pitfalls');
    if (f.mnemonic) push('mnemonic', '口诀', '<section class="kp-section" data-kp-sec="mnemonic"><h2 class="kp-section-title">口诀</h2><div class="kp-mnemonic"><b>口诀</b><span>' + esc(f.mnemonic) + '</span></div></section>', '');

    const linkGroups = new Map();
    if (Array.isArray(g.links)) g.links.forEach(ln => {
      if (!ln || !ln.to) return;
      const type = ln.type || 'same_chapter';
      const label = ln.label || KG_EDGE_LABEL[type] || '关联';
      if (!linkGroups.has(label)) linkGroups.set(label, []);
      linkGroups.get(label).push(ln);
    });
    let graphHtml = '<div class="kp-graph">';
    linkGroups.forEach((links, label) => {
      graphHtml += '<div class="kp-graph-block"><h3 class="kp-graph-title">' + esc(label) + '</h3><div class="kp-graph-links">'
        + links.map(ln => '<button type="button" class="kp-graph-link" data-open-kp="' + esc(ln.to) + '">' + esc(ln.title || ln.to) + (ln.subject ? '<span class="kp-graph-subj">' + esc(ln.subject) + '</span>' : '') + '</button>').join('')
        + '</div></div>';
    });
    graphHtml += kpGraphBlock('教材顺序', [g.prev, g.nextLeaf].filter(Boolean), true);
    graphHtml += kpGraphBlock('前置考点', g.prereq, true);
    graphHtml += kpGraphBlock('后续考点', g.follow, true);
    graphHtml += kpGraphBlock('易混鉴别', g.diff, true);
    graphHtml += kpGraphBlock('跨学科关联', g.cross, false);
    graphHtml += kpGraphBlock('同章相邻', g.siblings, true);
    graphHtml += '</div>';
    if (graphHtml.replace(/<\/?div[^>]*>/g, '').trim()) push('graph', '关联知识网络', '<section class="kp-section" data-kp-sec="graph"><h2 class="kp-section-title">关联知识网络</h2>' + graphHtml + '</section>', '');

    if (Array.isArray(f.samples) && f.samples.length) {
      push('samples', '典型题', '<section class="kp-section" data-kp-sec="samples"><h2 class="kp-section-title">典型题 <small>点击直接跳转练习</small></h2><div class="kp-samples">'
        + f.samples.map((s, i) => '<button type="button" class="kp-sample" data-kp-jump-q="' + esc(s.id) + '" data-kp-jump-subject="' + esc(f.subject || '') + '"><em>' + (i + 1) + '</em><span>' + esc(String(s.stem || '').replace(/\s+/g, ' ').trim().slice(0, 66)) + '</span><i>去作答 →</i></button>').join('')
        + '</div></section>', f.samples.length + ' 题');
    }
    const footHtml = '<div class="kp-detail-foot"><span>内容供学习参考，请以最新版人卫教材与临床指南为准。</span><button type="button" class="text-btn" data-kp-back-list="1">返回上一层</button></div>';
    return heroHtml + kpFoldTools(secs) + secs.map(s => kpFoldWrap(s.sec, s.title, s.inner, s.count)).join('') + footHtml;
  };
  const kpDetailHtml = (p) => {
    const keys = Array.isArray(p.keys) ? p.keys : [];
    const pitfalls = Array.isArray(p.pitfalls) ? p.pitfalls : [];
    const steps = p.flow && Array.isArray(p.flow.steps) ? p.flow.steps.map(kpStepText).filter(Boolean) : [];
    const table = p.table && Array.isArray(p.table.cols) && Array.isArray(p.table.rows) && p.table.cols.length ? p.table : null;
    const pool = kpPoints.filter(x => x.id !== p.id && x.subject === p.subject);
    const sameArea = pool.filter(x => x.area === p.area).sort((a, b) => (Number(b.count) || 0) - (Number(a.count) || 0));
    const otherArea = pool.filter(x => x.area !== p.area).sort((a, b) => (kpTierRank(b) - kpTierRank(a)) || ((Number(b.count) || 0) - (Number(a.count) || 0)));
    const related = sameArea.concat(otherArea).slice(0, 6);
    const book = p.book || '人卫版规划教材';
    const edition = p.edition || '';
    const authors = p.authors ? p.authors + ' 主编' : '';
    const refChapter = p.refChapter || p.area || '对应章节';
    const pageText = p.page ? p.page : '按章节目录定位（该学科公开目录页码暂未核实）';
    const tier = p.tier || (p.curated ? '高频考点' : '基础考点');
    const sampleIds = Array.isArray(p.sampleIds) ? p.sampleIds : [];
    const heroHtml = '<section class="kp-detail-hero">'
      + '<div class="kp-detail-top"><button type="button" class="kp-back-list" data-kp-back-list="1">← 返回上一层</button><span class="kp-card-subject">' + esc(p.subject) + '</span>' + (p.area ? '<span class="kp-card-area">' + esc(p.area) + '</span>' : '') + '</div>'
      + '<h1>' + esc(p.title) + '</h1>'
      + '<p class="kp-detail-lede">' + esc(p.summary || p.hint || '') + '</p>'
      + '<div class="kp-detail-meta"><span class="kp-meta-pill">关联 <b>' + (Number(p.count) || 0) + '</b> 道题</span><span class="kp-meta-pill">' + esc(tier) + '</span><span class="kp-meta-pill">人卫《' + esc(book) + '》' + esc(edition) + '</span></div>'
      + '<div class="kp-detail-actions"><button type="button" class="kp-cta" data-kp-practice="' + esc(p.id) + '">练习本考点题目（' + (Number(p.count) || 0) + '）</button><button type="button" class="kp-ghost" data-kp-back-list="1">浏览其他考点</button></div>'
      + '</section>';
    const secs = [];
    const push = (sec, title, inner, count) => { if (inner) secs.push({ sec, title, inner, count }); };
    push('ref', '教材定位', '<section class="kp-section" id="kpRefSection"><h2 class="kp-section-title">教材定位 <small>人卫最新版</small></h2>'
      + '<div class="kp-ref-grid"><div class="kp-ref-item"><span>教材 / 版次</span><b>《' + esc(book) + '》' + esc(edition) + '</b></div><div class="kp-ref-item"><span>主编 / 年份</span><b>' + esc(authors) + (p.year ? ' · ' + esc(p.year) + ' 年' : '') + '</b></div><div class="kp-ref-item"><span>对应章节 / 页码</span><b>' + esc(refChapter) + ' · ' + esc(pageText) + '</b></div></div>'
      + '<p class="kp-ref-note">版次取自人民卫生出版社最新一轮规划教材（第十轮，2024 年版为主）。诊断学、内科学等已核实目录的章节直接标出起止页码；其余章节按教材目录定位，不编造页码。</p></section>', '');
    if (keys.length) {
      push('keys', '核心结论', '<section class="kp-section"><h2 class="kp-section-title">核心结论 <small>源自本考点典型题的解析要点</small></h2><ul class="kp-keys">' + keys.map(k => '<li>' + esc(k) + '</li>').join('') + '</ul></section>', keys.length + ' 条');
    }
    if (steps.length) {
      push('flow', '流程与思路', '<section class="kp-section"><h2 class="kp-section-title">流程与思路 <small>' + esc((p.flow && p.flow.title) || '') + '</small></h2><ol class="kp-flow">' + steps.map((s, i) => '<li><span class="kp-flow-num">' + (i + 1) + '</span><span class="kp-flow-text">' + esc(s) + '</span></li>').join('') + '</ol></section>', steps.length + ' 步');
    }
    if (table) {
      push('table', '题眼速查', '<section class="kp-section"><h2 class="kp-section-title">题眼速查 <small>' + esc(table.title || '') + '</small></h2><div class="kp-table-wrap"><table class="kp-table"><thead><tr>' + table.cols.map(c => '<th>' + esc(c) + '</th>').join('') + '</tr></thead><tbody>'
        + table.rows.map(row => '<tr>' + table.cols.map((_, i) => '<td>' + esc(Array.isArray(row) && row[i] != null ? row[i] : '') + '</td>').join('') + '</tr>').join('')
        + '</tbody></table></div><p class="kp-ref-note" style="margin-top:10px">表格由本考点典型题自动归纳，供快速对照记忆；建议先自测再核对答案。</p></section>', '');
    }
    if (p.mnemonic) push('mnemonic', '记忆口诀', '<section class="kp-section"><h2 class="kp-section-title">记忆口诀</h2><div class="kp-mnemonic"><b>口诀</b><span>' + esc(p.mnemonic) + '</span></div></section>', '');
    if (pitfalls.length) push('pitfalls', '易错提醒', '<section class="kp-section"><h2 class="kp-section-title">易错提醒</h2><ul class="kp-pitfalls">' + pitfalls.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul></section>', pitfalls.length + ' 条');
    if (sampleIds.length) {
      push('samples', '本考点典型题', '<section class="kp-section"><h2 class="kp-section-title">本考点典型题 <small>点击直接跳转练习</small></h2><div class="kp-samples">' + sampleIds.map((qid, i) => {
        const raw = byId.get(qid); if (!raw) return '';
        const q = current(raw);
        const stem = String(q.stem || '').replace(/\s+/g, ' ').trim();
        return '<button type="button" class="kp-sample" data-kp-jump-q="' + esc(qid) + '"><em>' + (i + 1) + '</em><span>' + esc(stem.length > 66 ? stem.slice(0, 64) + '…' : stem) + '</span><i>去作答 →</i></button>';
      }).join('') + '</div></section>', sampleIds.length + ' 题');
    }
    if (related.length) push('related', '关联考点', '<section class="kp-section"><h2 class="kp-section-title">关联考点 <small>' + esc(p.subject) + (p.area ? ' · ' + esc(p.area) : '') + '</small></h2><div class="kp-related">' + related.map(x => kpCardHtml(x, false)).join('') + '</div></section>', '');
    const footHtml = '<div class="kp-detail-foot"><span>内容供学习参考，请以最新版人卫教材与临床指南为准。</span><button type="button" class="text-btn" data-kp-back-list="1">返回上一层</button></div>';
    return heroHtml + kpFoldTools(secs) + secs.map(s => kpFoldWrap(s.sec, s.title, s.inner, s.count)).join('') + footHtml;
  };
  const renderKnowledge = () => {
    if (!$('kpList')) return;
    const total = kpPoints.length, core = kpPoints.filter(p => kpTierRank(p) >= 3).length, subjMap = kpSubjectMap(), subjN = subjMap.size;
    const qCount = kpPoints.reduce((a, p) => a + (Number(p.count) || 0), 0);
    if ($('kpHeroDesc')) $('kpHeroDesc').textContent = '收录 ' + total + ' 个具体考点，覆盖 ' + qCount.toLocaleString('zh-CN') + ' 道题、' + subjN + ' 个学科。每道题都标注了对应考点，点击题目页的“考点”即可进入本库，查看核心结论、题眼速查表、易错提醒、典型题跳转与人卫最新版教材定位。';
    if ($('kpHeroStats')) $('kpHeroStats').innerHTML = '<div class="kp-stat"><b>' + total + '</b><span>具体考点</span></div><div class="kp-stat"><b>' + core + '</b><span>核心 / 高频</span></div><div class="kp-stat"><b>' + qCount.toLocaleString('zh-CN') + '</b><span>覆盖题目</span></div>';
    const kw = kpQuery.trim().toLowerCase();
    const showFeatured = kpSubject === 'all' && !kw;
    const feat = showFeatured ? kpSorted().filter(p => kpTierRank(p) >= 3 && p.table).slice(0, 3) : [];
    const featIds = new Set(feat.map(p => p.id));
    const rows = kpSorted().filter(p => (kpSubject === 'all' || p.subject === kpSubject) && (!kw || (kpHayCache.get(p.id) || kpSearchText(p)).includes(kw)) && !featIds.has(p.id));
    if ($('kpCountLabel')) $('kpCountLabel').textContent = '共 ' + total + ' 个考点 · ' + subjN + ' 个学科' + ((kpSubject !== 'all' || kw) ? ' · 筛选出 ' + rows.length + ' 个' : '');
    if ($('kpSearchCount')) $('kpSearchCount').textContent = kw ? '匹配 ' + rows.length + ' / ' + total + ' 个' : '共 ' + total + ' 个考点';
    if ($('kpSubjects')) {
      $('kpSubjects').innerHTML = '<button type="button" class="kp-chip' + (kpSubject === 'all' ? ' active' : '') + '" data-kp-subject="all">全部<em>' + total + '</em></button>'
        + [...subjMap.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh')).map(([s, n]) => '<button type="button" class="kp-chip' + (kpSubject === s ? ' active' : '') + '" data-kp-subject="' + esc(s) + '">' + esc(s) + '<em>' + n + '</em></button>').join('');
    }
    if ($('kpFeatured')) {
      $('kpFeatured').innerHTML = feat.length ? '<div class="kp-featured-head">核心考点 · 高频关联</div><div class="kp-featured-row">' + feat.map(p => kpCardHtml(p, true)).join('') + '</div>' : '';
    }
    const shown = rows.slice(0, kpLimit);
    $('kpList').innerHTML = shown.length ? shown.map(p => kpCardHtml(p, false)).join('') : '<div class="kp-empty">没有找到匹配的考点。试试更换关键词，或切回“全部”学科。</div>';
    const more = $('kpMoreBtn');
    if (more) { more.hidden = rows.length <= kpLimit; more.textContent = '加载更多考点（还有 ' + Math.max(0, rows.length - kpLimit) + ' 个）'; }
  };
  const openKnowledgeDetail = async (id, push = true) => {
    const p = kpById.get(id); if (!p) return;
    kpView = 'detail'; kpActiveId = id;
    kpShowPanel('detail');
    const [detail] = await Promise.all([ensureKbDetail(p.subject), ensureSkpConcepts(p.subject)]);
    const full = detail[id];
    const concept = skpConceptOf(id);
    let html;
    try {
      const hasV23 = full && (full.definition || Array.isArray(full.mechanism) || Array.isArray(full.clinical)
        || Array.isArray(full.etiology) || Array.isArray(full.manifestations) || Array.isArray(full.treatment)
        || Array.isArray(full.tables) || Array.isArray(full.pathogenesisChain) || Array.isArray(full.differential));
      html = hasV23 ? kpDetailHtmlV2(full, concept) : kpDetailHtml(p);
    } catch (e) { return; }
    const d = $('kpDetailView');
    if (d) { d.hidden = false; d.innerHTML = html; applyKpFoldState(id, d); }
    if ($('kpRandomBtn')) $('kpRandomBtn').hidden = true;
    if ($('kpCountLabel')) $('kpCountLabel').textContent = '考点详情 · ' + p.subject;
    if ($('knowledgePage')) $('knowledgePage').scrollTop = 0;
    sfx('kp');
  };
  const showKnowledgeList = (quiet) => {
    kpGoBack();
    if (!quiet) sfx('flipBack');
  };
  const closeKnowledgeView = (immediate) => {
    const page = $('knowledgePage'); if (!page || page.hidden) return;
    hideOverlay(page, immediate === true);
    if ($('mainView')) $('mainView').hidden = false;
    document.body.classList.remove('knowledge-open');
    // 关闭时清空子视图与导航栈，避免下次进入残留详情/列表
    kpStack = []; kpView = 'list'; kpActiveId = null;
    kpTocSubject = 'all'; kpTocPart = null; kpTocChapter = null; kpTocQuery = ''; kpTocChapterQuery = ''; kpTocPanel = 'toc';
    if ($('kpDetailView')) { $('kpDetailView').hidden = true; $('kpDetailView').innerHTML = ''; }
    if ($('kpTocView')) $('kpTocView').hidden = true;
    if ($('kpListView')) $('kpListView').hidden = true;
    if ($('kpMapView')) $('kpMapView').hidden = true;
    if ($('kpRandomBtn')) $('kpRandomBtn').hidden = false;
    if ($('kpTocSearch')) $('kpTocSearch').value = '';
    if (location.hash === '#knowledge') history.replaceState(null, '', location.pathname + location.search);
  };

  // ---------- SKP 单题精析面板 ----------
  let skpActiveQid = null;
  const skpConceptList = (arr) => Array.isArray(arr) && arr.length
    ? '<ul class="skp-keys">' + arr.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '';
  const skpTableHtml = (t) => {
    if (!t || !Array.isArray(t.rows) || !t.rows.length) return '';
    let h = '<div class="skp-table-wrap"><table class="skp-table">';
    if (Array.isArray(t.cols) && t.cols.length) h += '<thead><tr>' + t.cols.map(x => '<th>' + esc(x) + '</th>').join('') + '</tr></thead>';
    h += '<tbody>' + t.rows.map(r => '<tr>' + (Array.isArray(r) ? r.map(x => '<td>' + esc(x) + '</td>').join('') : '<td>' + esc(r) + '</td>') + '</tr>').join('') + '</tbody></table></div>';
    return h;
  };
  const skpSourceHtml = (s) => {
    if (!s) return '';
    const parts = [s.book, s.edition, s.part, s.chapter, s.section, s.subsection].filter(Boolean);
    if (s.page_start != null) parts.push('P.' + s.page_start + (s.page_end != null ? '–' + s.page_end : ''));
    return parts.length ? '<div class="skp-source">教材定位：' + esc(parts.join(' · ')) + '</div>' : '';
  };
  const skpConceptHtml = (c, answered) => {
    if (!c) return '';
    let h = '<section class="skp-section">';
    if (c.title) h += '<h2 class="skp-section-title">' + esc(c.title) + '</h2>';
    if (c.definition) h += '<p class="skp-definition">' + esc(c.definition) + '</p>';
    h += '<details class="skp-fold" open><summary class="skp-fold-summary">要点分组<span class="skp-fold-arrow" aria-hidden="true">▾</span></summary><div class="skp-grid">';
    if (Array.isArray(c.etiology) && c.etiology.length) h += '<div class="skp-block"><h3>病因 / 危险因素</h3>' + skpConceptList(c.etiology) + '</div>';
    if (Array.isArray(c.triggers) && c.triggers.length) h += '<div class="skp-block"><h3>诱因</h3>' + skpConceptList(c.triggers) + '</div>';
    if (Array.isArray(c.pathophysiology) && c.pathophysiology.length) h += '<div class="skp-block"><h3>病理生理要点</h3>' + skpConceptList(c.pathophysiology) + '</div>';
    if (Array.isArray(c.manifestations) && c.manifestations.length) h += '<div class="skp-block"><h3>临床表现 / 检查要点</h3>' + skpConceptList(c.manifestations) + '</div>';
    if (Array.isArray(c.consequences) && c.consequences.length) h += '<div class="skp-block"><h3>后果 / 并发症</h3>' + skpConceptList(c.consequences) + '</div>';
    if (Array.isArray(c.diagnosis) && c.diagnosis.length) h += '<div class="skp-block"><h3>诊断要点</h3>' + skpConceptList(c.diagnosis) + '</div>';
    if (Array.isArray(c.treatment) && c.treatment.length) h += '<div class="skp-block"><h3>治疗原则</h3>' + skpConceptList(c.treatment) + '</div>';
    h += '</div></details>';
    // 速查表/易错点/口诀在未作答时属于可能提示答案的内容，作答后再展示
    if (answered && c.table && Array.isArray(c.table.rows) && c.table.rows.length) h += '<div class="skp-block"><h3>' + esc(c.table.title || '速查表') + '</h3>' + skpTableHtml(c.table) + '</div>';
    if (answered) {
      const pitfalls = c.pitfalls || c.examPoints;
      if (Array.isArray(pitfalls) && pitfalls.length) h += '<div class="skp-block"><h3>易错点</h3>' + skpConceptList(pitfalls) + '</div>';
      if (c.mnemonic) h += '<div class="skp-mnemonic">口诀：' + esc(c.mnemonic) + '</div>';
    }
    h += skpSourceHtml(c.source);
    h += '</section>';
    return h;
  };
  const skpAnswerEtiologyMap = window.ANSWER_ETIOLOGY || {};
  const skpAnswerText = (q, sq) => {
    if (sq && sq.answerText) return String(sq.answerText).trim();
    const letters = String((q && q.answer) || '').toUpperCase().replace(/[^A-Z]/g, '').split('');
    if (q && q.options && letters.length) {
      const picked = letters.map(l => q.options[l]).filter(Boolean);
      if (picked.length) return picked.join('、');
    }
    return String((q && q.answer) || '').trim();
  };
  const skpOptionMarks = s => {
    const str = String(s || '');
    const marks = [];
    const reGroup = /(?:^|[；;。\s])([A-E](?:\s*[、,，和与及]\s*[A-E])+)(?:\s*项|\s*(?=(?:均|都|为|是|常|可|不|也|仅|多|主|指|见|用|提|代|属|符|错|正)))?/g;
    let m;
    while ((m = reGroup.exec(str))) {
      const letters = m[1].match(/[A-E]/g) || [];
      if (letters.length < 2) continue;
      const start = m.index + Math.max(0, m[0].search(/[A-E]/));
      marks.push({ letters, start, bodyStart: reGroup.lastIndex });
    }
    const reSingle = /(?:^|[；;。\s])([A-E])(?:\s*(?:项|选项|[．.、：:]))/g;
    while ((m = reSingle.exec(str))) {
      const start = m.index + Math.max(0, m[0].search(/[A-E]/));
      if (marks.some(mk => start >= mk.start && start < mk.bodyStart)) continue;
      marks.push({ letters: [m[1]], start, bodyStart: reSingle.lastIndex });
    }
    marks.sort((a, b) => a.start - b.start);
    return marks;
  };
  const skpStripOptionAnalysis = txt => {
    let s = String(txt || '').trim();
    s = s.replace(/^答案[：:]\s*[A-Za-z]+[。.、：:\s]*/, '');
    const marks = skpOptionMarks(s).filter(mk => mk.start >= 6);
    if (marks.length) {
      const main = s.slice(0, marks[0].start).replace(/[；;，,\s]+$/, '').trim();
      if (main.length >= 6) s = main;
    }
    return s.replace(/\s+$/, '').replace(/\s+/g, ' ').trim();
  };
  const skpSplitSentences = s => String(s || '').replace(/([。！？!?；;])/g, '$1|').split('|').map(x => x.trim()).filter(x => x.length >= 6);
  const skpOptionRationaleMap = txt => {
    const s = String(txt || '');
    const marks = skpOptionMarks(s);
    const out = {};
    marks.forEach((mk, i) => {
      const end = i + 1 < marks.length ? marks[i + 1].start : s.length;
      const seg = s.slice(mk.bodyStart, end).replace(/^[“"]([^”"]*)[”"]\s*[：:]?\s*/, '').replace(/^[：:\s]+/, '').replace(/[；;。\s]+$/, '').trim();
      if (!seg) return;
      mk.letters.forEach(l => { if (!out[l]) out[l] = seg; });
    });
    return out;
  };
  const SKP_OPT_STOP = ['检查','试验','实验','患者','诊断','治疗','表现','出现','可以','可能','下列','正确','错误','不妥','需要','进行','以下','是否','有无','明显','主要','属于','常见','符合','情况','有关','关于'];
  const skpKeywordInRationale = (text, rat) => {
    const raw = String(rat || '');
    const t = String(text || '').replace(/[（）()\s“”"']/g, '').replace(/^[A-Ea-e][.．、：:]\s*/, '').trim();
    if (t.length < 2) return '';
    if (raw.includes(t)) return t;
    const cores = [t];
    const stripped = t.replace(/^(?:必要时行|应行|应选择|可进一步|进一步|下列|以下|此时|首选|关于|有关|应|行)/, '').replace(/(?:检查|检查前|试验|实验|治疗|方法|表现|标准|可能|正确|错误|为宜|不妥|均正确)$/, '');
    if (stripped && stripped !== t) cores.unshift(stripped);
    for (const core of cores) if (core.length >= 2 && raw.includes(core)) return core;
    let best = '';
    const c = stripped && stripped.length >= 2 ? stripped : t;
    for (let i = 0; i < c.length; i++) {
      for (let j = i + 2; j <= c.length; j++) {
        const sub = c.slice(i, j);
        if (sub.length <= best.length || SKP_OPT_STOP.includes(sub)) continue;
        if (raw.includes(sub)) best = sub;
      }
    }
    return best.length >= 2 ? best : '';
  };
  const skpClauseAround = (rat, needle) => {
    const s = String(rat || '');
    const idx = needle ? s.indexOf(needle) : -1;
    if (idx < 0) return '';
    let start = idx;
    while (start > 0 && !/[。；;，,、：:\n]/.test(s[start - 1])) start--;
    let end = idx + needle.length;
    while (end < s.length && !/[。；;，,、：:\n]/.test(s[end])) end++;
    let c = s.slice(start, end).trim();
    c = c.replace(/^答案[：:]\s*[A-Za-z]+[。.、：:\s]*/, '').replace(/^(?:选项)?[A-E]\s*(?:项|选项)?[、，,：:\s]*/, '').replace(/^其余选项[：:]?/, '').trim();
    if (c.length > 140) c = c.slice(0, 138) + '…';
    return c.length >= 4 ? c : '';
  };
  const skpAnalysisOf = q => (q && skpAnalysisMap[q.id]) || null;
  const skpNormText = s => String(s || '').replace(/[\s，。；;、,.:：!?！？（）()「」“”"']/g, '');
  const skpTextOverlap = (a, b) => {
    const na = skpNormText(a), nb = skpNormText(b);
    if (!na || !nb) return false;
    if (na.includes(nb) || nb.includes(na)) return true;
    if (na.length < 8 || nb.length < 8) return false;
    let hit = 0; const n = na.length - 1;
    for (let i = 0; i < n; i++) { if (nb.includes(na.slice(i, i + 2))) hit++; }
    return hit / n >= 0.62;
  };
  const skpIsNegativeStem = stem => /(不包括|不属于|不正确|错误的是|错误的一项|应除外|除外|不是|并非|不符合|最不可能|不妥|不必要|不需要|不宜|不应|不能|禁止|禁用|无必要|无关|不恰当|不合理)/.test(String(stem || ''));
  const skpDeriveAnswerEtiology = (q, sq) => {
    if (!q) return null;
    const plus = skpAnalysisOf(q);
    if (plus && (plus.summary || (plus.steps && plus.steps.length))) {
      return { label: plus.label || '答案病因', title: plus.title, summary: plus.summary, steps: plus.steps };
    }
    const curated = skpAnswerEtiologyMap[q.id];
    if (curated && (curated.summary || (curated.steps && curated.steps.length))) return curated;
    const packed = sq && sq.answerMech;
    if (packed && (packed.summary || (packed.steps && packed.steps.length))) return packed;
    const answerText = skpAnswerText(q, sq) || '本题答案';
    const stem = String(q.stem || '');
    const negative = skpIsNegativeStem(stem);
    const label = negative ? '答案辨析' : '答案依据';
    const rows = sq && Array.isArray(sq.optionTable) ? sq.optionTable : [];
    const ansLetters = String(q.answer || '').toUpperCase().replace(/[^A-Z]/g, '');
    const correctRows = rows.filter(r => r && ansLetters.includes(String(r.letter || '').toUpperCase()) && (!r.verdict || /对|正确|应选/.test(r.verdict)));
    const correctWhy = cleanRationaleDisplay(correctRows.map(r => String(r.why || '').trim()).filter(Boolean).join('；'));
    let exp = skpStripOptionAnalysis(cleanRationaleDisplay(q.rationale));
    if (!exp || exp.length < 10) exp = skpStripOptionAnalysis(correctWhy);
    if (!exp || exp.length < 10) exp = skpCleanQFocus((sq && sq.qFocus) || '');
    if (!exp) exp = correctWhy || ('本题答案为 ' + answerText + '，请结合对应章节知识点理解其依据。');
    let sents = skpSplitSentences(exp);
    if (!sents.length) sents = [exp];
    if (sents.length > 10) sents = sents.slice(0, 10);
    let summary = sents[0] || exp;
    if (answerText && answerText.length >= 2) {
      const hit = sents.find(s => s.includes(answerText) || (skpTextOverlap(s, answerText) && s.length >= 12));
      if (hit) summary = hit;
    }
    summary = summary.replace(/[；;、，,\s]+$/, '');
    if (!/[。！？!?]$/.test(summary)) summary += '。';
    if (summary.length > 240) summary = summary.slice(0, 238) + '…';
    const steps = [{ stage: '本题答案', text: answerText + (q.answer ? '（选项 ' + String(q.answer).toUpperCase().split('').join('、') + '）' : '') }];
    if (q.sharedGroupStem) {
      const sharedTxt = String(q.sharedGroupStem).replace(/\s+/g, ' ').trim();
      const sharedShort = sharedTxt.length > 160 ? sharedTxt.slice(0, 158) + '…' : sharedTxt;
      steps.push({ stage: '共用题干定位', text: '先回看共用题干的关键病史与检查：' + sharedShort + ' 本题问「' + stem + '」，应选 ' + answerText + '。' });
    }
    sents.slice(0, 1).forEach(s => steps.push({ stage: '答案依据', text: s.length > 360 ? s.slice(0, 358) + '…' : s }));
    sents.slice(1).forEach((s, i) => {
      const stage = i === 0 ? '答案机制 / 推理' : (i <= 3 ? '进一步理解' : '补充说明');
      steps.push({ stage, text: s.length > 360 ? s.slice(0, 358) + '…' : s });
    });
    if (correctWhy && correctWhy.length >= 12 && !skpTextOverlap(exp, correctWhy)) {
      steps.push({ stage: '对应题干', text: correctWhy.length > 360 ? correctWhy.slice(0, 358) + '…' : correctWhy });
    }
    const marks = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩', '⑪', '⑫'];
    steps.forEach((s, i) => { s.stage = (marks[i] || (i + 1) + '.') + ' ' + s.stage; });
    return { label, title: answerText, summary, steps };
  };
  const skpAnswerHtml = (a) => {
    if (!a) return '';
    const steps = Array.isArray(a.steps) ? a.steps.filter(x => x && x.text) : [];
    if (!a.summary && !steps.length) return '';
    let h = '<section class="skp-section skp-chain skp-answer-cause" data-skp-answer-cause="1"><h2 class="skp-section-title">' + esc(a.label || '答案病因') + (a.title ? ' · ' + esc(a.title) : '') + '</h2>';
    if (a.summary) h += '<p class="skp-chain-summary">' + esc(a.summary) + '</p>';
    if (steps.length) {
      h += '<ol class="skp-chain-list">';
      steps.forEach((node, i) => {
        h += '<li class="skp-chain-node"><div class="skp-chain-stage">' + esc(node.stage || ('第' + (i + 1) + ' 级')) + '</div><div class="skp-chain-text">' + esc(node.text) + '</div>'
          + (i < steps.length - 1 ? '<div class="skp-chain-arrow" aria-hidden="true">↓</div>' : '') + '</li>';
      });
      h += '</ol>';
    }
    h += '</section>';
    return h;
  };
  const skpCleanQFocus = s => cleanRationaleDisplay(String(s || ''))
    .replace(/^本题问「[^」]*」\s*(?:（[^）]*）)?\s*[。.]?\s*/, '')
    .replace(/故答案为\s*[A-Z]+（[^）]*）。?/g, '')
    .replace(/^解题要点[：:]\s*/, '')
    .trim();
  const skpSharedHtml = (q, plus) => {
    if (!q || !q.sharedGroupStem) return '';
    let h = '<section class="skp-section skp-shared"><h2 class="skp-section-title">共用题干 · 病例背景' + (q.sharedGroupLabel ? ' <span class="skp-shared-label">' + esc(q.sharedGroupLabel) + '</span>' : '') + '</h2>';
    h += '<p class="skp-shared-stem">' + esc(q.sharedGroupStem) + '</p>';
    if (plus && plus.sharedNote) h += '<div class="skp-shared-note"><b>与本题的关系</b>' + esc(plus.sharedNote) + '</div>';
    else {
      const ansText = skpAnswerText(q, null);
      h += '<div class="skp-shared-note"><b>与本题的关系</b>本题问「' + esc(q.stem || '') + '」，正确答案为「' + esc(ansText) + '」。先回看共用题干中的关键病史、体征和检查，再结合下方「答案病因 / 答案依据」与逐项选项解析，理解为什么选它、为什么不选其他选项。</div>';
    }
    h += '</section>';
    return h;
  };
  const skpParseOptions = (q, sq, plus) => {
    const letters = Object.keys((q && q.options) || {}).sort();
    const sqRows = Array.isArray(sq && sq.optionTable) ? sq.optionTable : [];
    const sqMap = {};
    sqRows.forEach(r => { if (r && r.letter) sqMap[String(r.letter).toUpperCase()] = r; });
    const ratRaw = cleanRationaleDisplay(q && q.rationale);
    const reasonMap = skpOptionRationaleMap(ratRaw);
    const curatedMap = {};
    if (plus && plus.table && Array.isArray(plus.table.rows)) plus.table.rows.forEach(r => { if (r && r.letter) curatedMap[String(r.letter).toUpperCase()] = r; });
    const ansLetters = String((q && q.answer) || '').toUpperCase().replace(/[^A-Z]/g, '');
    return letters.map(letter => {
      const text = String((q.options && q.options[letter]) || '');
      const sr = sqMap[letter] || {};
      const cr = curatedMap[letter];
      const ok = ansLetters.includes(letter) || Boolean(cr && cr.verdict === 'ok');
      if (cr && Array.isArray(cr.cells) && cr.cells.length) {
        const cells = cr.cells;
        const curatedFull = cells.join('；');
        return { letter, text, ok, verdict: ok ? '正确' : '错误', why: cells[cells.length - 1] || '', point: '', detail: cells.slice(0, cells.length - 1).join('；'), extra: '', full: curatedFull, curated: true };
      }
      let extra = String(sr.classCase || reasonMap[letter] || '').trim();
      if (!sr.classCase && !extra) {
        const kw = skpKeywordInRationale(text, ratRaw);
        if (kw) {
          extra = skpClauseAround(ratRaw, kw);
          if (ok && extra && extra.length < 36) {
            const sent = skpSplitSentences(ratRaw).find(s => s.includes(kw));
            if (sent && sent.length > extra.length) extra = sent.replace(/[，,；;]?\s*故(?:选|答案选?)[A-E].*$/, '').replace(/[。；;]+$/, '').trim();
          }
        }
      }
      let why = sr.classCase ? '' : String(sr.why || '').trim().replace(/^[“"]([^”"]*)[”"]\s*[:：]?\s*/, '');
      const negativeStem = skpIsNegativeStem(q && q.stem);
      let point = sr.classCase ? '' : String(sr.point || '').trim();
      if (point) {
        const afterDot = point.replace(/^[^·]*·\s*/, '');
        if (!afterDot || afterDot.length < 6 || afterDot === text || (afterDot.length >= Math.min(text.length - 2, 8) && text.includes(afterDot))) point = '';
      }
      let full = '';
      const addPiece = t => {
        const piece = String(t || '').trim();
        if (!piece) return;
        if (!full) { full = piece; return; }
        if (skpTextOverlap(full, piece)) { if (piece.length > full.length + 8) full = piece; return; }
        full = full.replace(/[；;。\s]+$/, '') + '；' + piece;
      };
      addPiece(extra);
      addPiece(why);
      if (point && !skpTextOverlap(point, text)) addPiece(point);
      const fallbackWhy = negativeStem
        ? (ok ? '本题为反向设问，该项正是「不必要 / 不正确 / 不属于」的一项，故为本题答案。' : '该项本身并非反向设问所指的「不必要 / 不正确」项，故不选。')
        : (ok ? '符合题干，为本题正确答案。' : '不符合题干或本例，为错误选项。');
      if (!why) why = extra || fallbackWhy;
      if (!full) full = fallbackWhy;
      return { letter, text, ok, verdict: sr.verdict || (ok ? '正确' : '错误'), why, point, detail: extra, extra: '', full, curated: false, classified: Boolean(sr.classCase) };
    });
  };
  const skpIsComboText = s => String(s || '').split(/[,，、;；]/).map(x => x.trim()).filter(x => x.length >= 2).length >= 2;
  const skpInferCombo = s => {
    const t = String(s || '');
    if (/叩诊/.test(t) && /空瓮呼吸音/.test(t)) return { disease: '厚壁大空洞 / 脓腔', point: '叩诊浊音 + 空瓮呼吸音：肺内大空腔与支气管相通，气流在空腔内共鸣产生空瓮呼吸音' };
    if (/语颤|语音震颤|触觉语颤/.test(t) && /叩诊/.test(t)) {
      const weak = /语颤(?:减弱|弱|消失|减低)/.test(t);
      const strong = /语颤(?:增强|强|亢进)/.test(t);
      if (/过清音/.test(t)) return { disease: '肺气肿', point: '语颤减弱 + 叩诊过清音 + 呼吸音弱：肺泡含气量增多、弹性减退，声音传导减弱' };
      if (/鼓音/.test(t)) return weak ? { disease: '气胸', point: '语颤减弱 + 叩诊鼓音 + 呼吸音弱：胸膜腔积气，气体阻隔声音传导' } : { disease: '肺内空洞（结核空洞 / 肺脓肿排空后）', point: '语颤增强 + 叩诊鼓音：含气空腔与周围实变/纤维化组织形成声学对比' };
      if (/空瓮呼吸音/.test(t)) return { disease: '巨大空洞 / 脓腔', point: '叩诊浊音 + 空瓮呼吸音：肺内大空腔' };
      if (/浊音|实音/.test(t)) {
        if ((strong || /增强|支气管呼吸音|支气管语音(?:增强|强)/.test(t)) && !weak) return { disease: '肺实变（大叶性肺炎实变期）', point: '语颤增强 + 叩诊浊音 + 呼吸音弱/支气管呼吸音：肺实变组织致密使声音传导增强，肺泡含气减少使叩诊浊音' };
        if (weak) return { disease: '胸腔积液 / 胸膜增厚', point: '语颤减弱 + 叩诊浊音 + 呼吸音弱：液体或胸膜增厚阻隔声音传导，支气管语音减弱' };
      }
    }
    if (/干啰音|干鸣音?/.test(t)) return { disease: '支气管痉挛 / 气道狭窄', point: '气道痉挛或狭窄产生干啰音，常见于哮喘、慢阻肺' };
    if (/湿啰音|水泡音/.test(t)) return { disease: '肺内渗出 / 肺水肿 / 肺炎', point: '气流通过含分泌物的小支气管或肺泡产生湿啰音' };
    if (/无明显异常体征|无异常体征/.test(t)) return { disease: '病变早期或范围小', point: '病灶范围小或处于早期渗出阶段，查体可无明显异常' };
    return null;
  };
  const skpExtractDisease = (a, b) => {
    const text = String(a || '') + '。' + String(b || '');
    const m = text.match(/(?:见于|提示|符合|典型为|考虑|诊断为|常见于)([^，。；;\s]{2,16})/);
    if (m && m[1] && !/^(本例|本题|题干|患者|其|该)$/.test(m[1])) return m[1];
    return '';
  };
  const skpAutoTable = (opts, q, sq) => {
    if (!Array.isArray(opts) || opts.length < 4) return null;
    if (skpIsNegativeStem(q && q.stem)) return null;
    const comboCount = opts.filter(r => skpIsComboText(r.text)).length;
    const stem = String((q && q.stem) || '');
    if (comboCount >= 3) {
      const rows = opts.map(r => {
        const inf = skpInferCombo(r.text) || {};
        const disease = inf.disease || skpExtractDisease(r.detail || r.point, r.why) || '需结合题干综合判别';
        const feature = (r.detail && r.detail.length > (inf.point || '').length + 8) ? r.detail : (inf.point || r.point || r.why || '按体征组合判断');
        let judge = r.why || (r.ok ? '符合题干' : '与题干不符');
        if (skpTextOverlap(feature, judge)) judge = r.ok ? '符合题干，为本题正确答案' : '与题干或本例不符';
        return { letter: r.letter, verdict: r.ok ? 'ok' : 'no', cells: [disease, feature, judge] };
      });
      return { title: '选项对比 · 各体征/表现组合对应疾病', cols: ['选项', '对应疾病 / 病理状态', '核心知识点 / 机制', '与本例关系'], rows };
    }
    const allShort = opts.every(r => String(r.text || '').length <= 22);
    const diseaseStem = /(最可能|诊断|见于|属于|考虑|引起|导致|疾病|病变|类型|性质|综合征|畸形|表现)/.test(stem);
    const knowledgeCount = opts.filter(r => String(r.detail || r.point || '').length >= 8).length;
    if (allShort && diseaseStem && knowledgeCount >= 3) {
      const rows = opts.map(r => {
        const know = r.detail || r.point || r.why || '—';
        let judge = r.why || (r.ok ? '符合题干' : '与题干不符');
        if (skpTextOverlap(know, judge)) judge = r.ok ? '符合题干，为本题正确答案' : '与题干或本例不符';
        return { letter: r.letter, verdict: r.ok ? 'ok' : 'no', cells: [know, judge] };
      });
      const allClassified = opts.every(r => r.classified);
      return { title: allClassified ? '分类逐项对应 · 每个分类的具体情况' : '选项对比 · 各选项对应疾病 / 概念', cols: allClassified ? ['选项', '该分类对应的具体情况', '与本例关系'] : ['选项', '核心特征 / 相关知识点', '与本例关系'], rows };
    }
    return null;
  };
  const skpUniversalOptionsTable = (opts, q) => {
    if (!Array.isArray(opts) || !opts.length) return null;
    const stem = String((q && q.stem) || '');
    const negative = skpIsNegativeStem(stem);
    const classified = opts.some(r => r.classified);
    const fallback = r => {
      if (negative) return r.ok ? '本题为反向设问，该项正是「不必要 / 不正确 / 不属于」的一项，故为本题答案。' : '该项本身并非反向设问所指的「不必要 / 不正确」项，故不选。';
      return r.ok ? '符合题干，为本题正确答案。' : '不符合题干或本例，为错误选项。';
    };
    return {
      title: classified ? '各分类对应情况 · 每个分类/选项的具体情况' : (negative ? '选项逐项精析 · 每个选项的相关知识点与「为何不选 / 应选」' : '选项逐项精析 · 每个选项的相关知识点与判断依据'),
      cols: classified ? ['选项', '该分类对应的具体情况'] : ['选项', '相关知识点 / 为什么选或不选'],
      rows: opts.map(r => {
        let content = String(r.full || '').trim();
        if (!content) {
          const parts = [];
          if (r.detail) parts.push(r.detail);
          if (r.why && !skpTextOverlap(r.detail, r.why)) parts.push(r.why);
          if (!parts.length && r.why) parts.push(r.why);
          content = parts.join('；');
        }
        if (!content) content = fallback(r);
        return { letter: r.letter, verdict: r.ok ? 'ok' : 'no', cells: [content] };
      })
    };
  };
  const skpCompareTableHtml = (table, q, opts) => {
    if (!table || !Array.isArray(table.rows) || !table.rows.length) return '';
    const optMap = {};
    (opts || []).forEach(r => { optMap[r.letter] = r; });
    let h = '<section class="skp-section skp-compare"><h2 class="skp-section-title">' + esc(table.title || '选项对比表') + '</h2>';
    h += '<div class="skp-table-wrap"><table class="skp-compare-table"><thead><tr>' + (table.cols || []).map(c => '<th>' + esc(c) + '</th>').join('') + '</tr></thead><tbody>';
    table.rows.forEach(row => {
      const letter = String(row.letter || '').toUpperCase();
      const opt = optMap[letter];
      const text = String((opt && opt.text) || row.text || '');
      const ok = row.verdict === 'ok';
      const bad = row.verdict === 'no';
      h += '<tr class="skp-compare-row' + (ok ? ' ok' : (bad ? ' no' : '')) + '">';
      h += '<td class="skp-compare-opt"><div class="skp-compare-opt-head"><span class="skp-letter ' + (ok ? 'ok' : (bad ? 'no' : '')) + '">' + esc(letter) + '</span>' + (row.verdict ? '<span class="skp-verdict ' + (ok ? 'ok' : 'no') + '">' + (ok ? '正确' : '错误') + '</span>' : '') + '</div><div class="skp-opt-text">' + esc(text) + '</div></td>';
      (Array.isArray(row.cells) ? row.cells : []).forEach(c => { h += '<td>' + esc(String(c == null ? '' : c)) + '</td>'; });
      h += '</tr>';
    });
    h += '</tbody></table></div></section>';
    return h;
  };
  const skpOptionCardsHtml = (opts, q, plus) => {
    if (!Array.isArray(opts) || !opts.length) return '';
    let h = '<section class="skp-section skp-option-analysis"><h2 class="skp-section-title">选项逐项辨析 · 每个选项的相关知识点</h2><div class="skp-opt-list">';
    opts.forEach(r => {
      const cls = r.ok ? 'ok' : 'no';
      const know = r.detail || r.point || '';
      const why = r.why && !skpTextOverlap(know, r.why) ? r.why : '';
      const merged = !know && !why ? (r.why || r.point || r.detail || '') : '';
      const knowLabel = (know && r.why && skpTextOverlap(know, r.why)) || (!why && know) ? '相关知识点 / 判断依据' : '对应疾病 / 相关知识点';
      h += '<article class="skp-opt-card ' + cls + '">'
        + '<div class="skp-opt-head"><span class="skp-letter ' + cls + '">' + esc(r.letter) + '</span><span class="skp-opt-text">' + esc(r.text || '') + '</span><span class="skp-verdict ' + cls + '">' + (r.ok ? '正确' : '错误') + '</span></div>'
        + (know ? '<div class="skp-opt-point"><b>' + knowLabel + '</b>' + esc(know) + '</div>' : '')
        + (why ? '<div class="skp-opt-why"><b>为什么' + (r.ok ? '选' : '不选') + '</b>' + esc(why) + '</div>' : '')
        + (merged ? '<div class="skp-opt-point"><b>相关知识点与判断</b>' + esc(merged) + '</div>' : '')
        + '</article>';
    });
    h += '</div></section>';
    return h;
  };
  const renderSkp = async (q) => {
    const body = $('skpBody');
    const subj = q.subject || subject;
    const [skpMap] = await Promise.all([ensureSkp(subj, q.id)]);
    const sq = skpMap[q.id] || null;
    const plus = skpAnalysisOf(q);
    const kpId = (sq && sq.kpId) || q.kpId;
    const concept = kpId && kpById.get(kpId) ? { title: kpById.get(kpId).title || '' } : null;
    const answered = revealed || Boolean(progress[q.id] && progress[q.id].answered);
    const opts = skpParseOptions(q, sq, plus);
    const etiology = skpDeriveAnswerEtiology(q, sq);
    let html = '<div class="skp-head-meta"><span class="pill">' + esc(q.subject || '') + '</span>' + (concept && concept.title ? '<span class="pill muted-pill">对应章节：' + esc(concept.title) + '</span>' : (q.topic ? '<span class="pill muted-pill">' + esc(q.topic) + '</span>' : '')) + '</div>';
    if (answered) {
      html += skpSharedHtml(q, plus);
      if (etiology) html += skpAnswerHtml(etiology);
      const qFocus = skpCleanQFocus(sq && sq.qFocus);
      const focusRedundant = qFocus && etiology && (skpTextOverlap(qFocus, etiology.summary) || (etiology.steps || []).some(st => skpTextOverlap(qFocus, st && st.text)));
      if (qFocus && !plus && !focusRedundant) html += '<section class="skp-section"><h2 class="skp-section-title">本题要点</h2><p class="skp-qfocus">' + esc(qFocus) + '</p></section>';
      const table = (plus && plus.table && Array.isArray(plus.table.rows) && plus.table.rows.length) ? plus.table : (skpAutoTable(opts, q, sq) || skpUniversalOptionsTable(opts, q));
      if (table) html += skpCompareTableHtml(table, q, opts);
      else if (opts.length) html += skpOptionCardsHtml(opts, q, plus);
      if (plus && plus.takeaway) html += '<section class="skp-section skp-takeaway"><h2 class="skp-section-title">一句话记住 · 本题总结</h2><p class="skp-qfocus">' + esc(plus.takeaway) + '</p></section>';
      if (sq && sq.caution) html += '<section class="skp-section"><div class="skp-locked-note skp-caution">' + esc(sq.caution) + '</div></section>';
    } else {
      html += '<section class="skp-section"><div class="skp-locked-note">作答后可查看本题答案病因、选项相关知识点与选项辨析；本章通用知识脉络请到对应章节知识点查看。</div></section>';
    }
    const kpTarget = (sq && sq.relatedKpId) || kpId;
    if (kpTarget) html += '<div class="skp-foot"><div class="skp-foot-note">单题精析只保留与本题直接相关的答案病因与选项辨析；整章通用病因和逻辑链已归入章节知识点。</div><button type="button" class="skp-cta" data-skp-open-kp="' + esc(kpTarget) + '">查看对应章节完整知识点与通用逻辑链 →</button></div>';
    body.innerHTML = html;
  };
  const openSkpPanel = async (qid) => {
    clearAutoNext();
    if (exam.active && !exam.finished) { alert('模拟考试进行中，请先交卷或退出考试。'); return; }
    const raw = byId.get(qid) || list.find(r => r.id === qid);
    if (!raw) return;
    const q = current(raw);
    skpActiveQid = qid;
    closeKnowledgeView(true); closeSettings(true); closeNotesView(true);
    $('mainView').hidden = true; showOverlay($('skpPanel'));
    const body = $('skpBody'); body.innerHTML = '<div class="skp-loading">正在加载本题知识点…</div>';
    if ($('skpCountLabel')) $('skpCountLabel').textContent = q.subject || '';
    try { await renderSkp(q); } catch (e) { body.innerHTML = '<div class="skp-empty">本题知识点暂未收录。</div>'; }
    if ($('skpPanel')) $('skpPanel').scrollTop = 0;
    sfx('kp');
  };
  const closeSkpPanel = (immediate) => {
    const p = $('skpPanel'); if (!p || p.hidden) return;
    hideOverlay(p, immediate === true);
    if ($('mainView')) $('mainView').hidden = false;
    skpActiveQid = null;
  };
  const openKnowledgeLibrary = (kpId, fromSettings, origin) => {
    clearAutoNext();
    if (exam.active && !exam.finished) { alert('模拟考试进行中，请先交卷或退出考试。'); return; }
    if (!fromSettings && $('settingsPage') && !$('settingsPage').hidden) closeSettings(true);
    closeNotesView(true);
    const page = $('knowledgePage'); if (!page) return;
    $('mainView').hidden = true;
    kpQuery = ''; kpSubject = 'all'; kpLimit = 60;
    kpTocSubject = 'all'; kpTocPart = null; kpTocChapter = null; kpTocQuery = ''; kpTocChapterQuery = ''; kpTocPanel = 'toc';
    kpStack = [];
    kpOrigin = kpId ? (origin || 'question') : (fromSettings ? 'settings' : 'library');
    window.kpMapPath = []; window.kpMapMode = 'toc';
    if ($('kpSearch')) $('kpSearch').value = '';
    if ($('kpTocSearch')) $('kpTocSearch').value = '';
    showOverlay(page);
    document.body.classList.add('knowledge-open');
    if (kpId && kpById.has(kpId)) {
      // 题目 / 单题精析直接进入详情：栈内只压一条 detail，返回一次即回题目页
      const p = kpById.get(kpId);
      kpStack.push({ type: 'detail', id: kpId, subject: p.subject, part: p.part || null, chapter: p.chapter || null, scroll: 0 });
      kpShowPanel('detail');
      openKnowledgeDetail(kpId, false);
    } else {
      kpStack.push({ type: 'toc', subject: 'all' });
      kpView = 'list'; kpActiveId = null;
      kpShowPanel('toc');
      if ($('kpDetailView')) { $('kpDetailView').hidden = true; $('kpDetailView').innerHTML = ''; }
      if ($('kpRandomBtn')) $('kpRandomBtn').hidden = false;
      renderKnowledge();
      renderToc();
      sfx('open');
    }
    if (location.hash !== '#knowledge') history.pushState({knowledge:true}, '', '#knowledge');
  };
  const practiceFromKp = async (id) => {
    const p = kpById.get(id); if (!p) return;
    if (exam.active && !exam.finished) { alert('模拟考试进行中，请先交卷或退出考试。'); return; }
    if (p.subject && subjects.includes(p.subject)) subject = p.subject;
    mode = 'all'; query = ''; sourceFilter = 'all'; chapterFilters = []; questionTypeFilters = [];
    groupIds = null; groupLabel = ''; kpFilter = id; index = 0; selected = null; revealed = false; editing = false;
    if ($('searchInput')) $('searchInput').value = '';
    try { await ensureSubject(subject); } catch (_) {}
    closeKnowledgeView(true);
    render(); window.scrollTo(0, 0); sfx('tab');
  };
  window.openSettingsPanel = showSettingsPanel;
  $('openSettings').onclick = () => { openSettings(); sfx('open'); };
  $('openSettingsInline').onclick = () => { openSettings(); sfx('open'); };
  $('settingsBack').onclick = () => { if (settingsPanel !== 'home') { showSettingsPanel('home'); sfx('flipBack'); } else { closeSettings(); sfx('close'); } };
  $('settingsPage').addEventListener('click', event => {
    const b = event.target.closest('[data-settings-open]'); if (!b) return;
    showSettingsPanel(b.dataset.settingsOpen); sfx('tab');
  });
  $('openKnowledgeBtn').onclick = () => openKnowledgeLibrary();
  // v2.5.0：顶部「工具」下拉（重置 / 问 AI / 笔记 / 笔记夹），原 id 与事件绑定保留
  const toolsMenuBtn = $('toolsMenuBtn'), toolsMenu = $('toolsMenu');
  const setToolsMenu = open => {
    if (!toolsMenuBtn || !toolsMenu) return;
    toolsMenu.hidden = !open; toolsMenuBtn.setAttribute('aria-expanded', String(open));
    if (open) {
      const p = $('sourceInfoPop'); if (p) p.hidden = true;
      const b = $('sourceInfoBtn'); if (b) b.setAttribute('aria-expanded', 'false');
    }
  };
  if (toolsMenuBtn) toolsMenuBtn.onclick = e => { e.stopPropagation(); setToolsMenu(toolsMenu.hidden); };
  if (toolsMenu) toolsMenu.addEventListener('click', e => { if (e.target.closest('.tools-menu-item')) setTimeout(() => setToolsMenu(false), 0); });
  document.addEventListener('click', e => {
    if (!toolsMenu || toolsMenu.hidden) return;
    const path = e.composedPath ? e.composedPath() : [];
    if (!path.some(el => el && (el.id === 'toolsMenu' || el.id === 'toolsMenuBtn'))) setToolsMenu(false);
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') setToolsMenu(false); });
  // 来源信息浮层：外部点击 / Esc 收起
  document.addEventListener('click', e => {
    const pop = $('sourceInfoPop'); if (!pop || pop.hidden) return;
    const path = e.composedPath ? e.composedPath() : [];
    if (!path.some(el => el && (el.id === 'sourceInfoPop' || el.id === 'sourceInfoBtn'))) { pop.hidden = true; const b = $('sourceInfoBtn'); if (b) b.setAttribute('aria-expanded', 'false'); }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { const pop = $('sourceInfoPop'); if (pop) pop.hidden = true; const b = $('sourceInfoBtn'); if (b) b.setAttribute('aria-expanded', 'false'); } });
  window.addEventListener('mouseup', finishSgDrag);
  $('openKnowledgeFromSettings').onclick = () => { closeSettings(); openKnowledgeLibrary(null, true); sfx('open'); };
  $('knowledgeBack').onclick = () => kpGoBack();
  $('kpRandomBtn').onclick = () => {
    const pool = kpPoints.filter(p => kpSubject === 'all' || p.subject === kpSubject);
    const src = pool.length ? pool : kpPoints;
    if (!src.length) return;
    kpEnterDetail(src[Math.floor(Math.random() * src.length)].id);
  };
  let kpSearchTimer = null;
  $('kpSearch').addEventListener('input', e => {
    clearTimeout(kpSearchTimer);
    const v = e.target.value;
    kpSearchTimer = setTimeout(() => {
      kpQuery = v; kpLimit = 60;
      if (kpView === 'list' || kpStack.length && kpStack[kpStack.length-1].type === 'toc') renderKnowledge();
    }, 120);
  });
  let kpTocSearchTimer = null;
  if ($('kpTocSearch')) $('kpTocSearch').addEventListener('input', e => {
    clearTimeout(kpTocSearchTimer);
    const v = e.target.value;
    kpTocSearchTimer = setTimeout(() => { kpTocQuery = v; renderToc(); }, 120);
  });
  let kpTocChapterTimer = null;
  $('knowledgePage').addEventListener('input', e => {
    const f = e.target && e.target.id === 'kpTocChapterFilter' ? e.target : null;
    if (!f) return;
    clearTimeout(kpTocChapterTimer);
    kpTocChapterTimer = setTimeout(() => {
      kpTocChapterQuery = f.value;
      renderTocChapter($('kpTocBody'));
      const nf = $('kpTocChapterFilter');
      if (nf) { nf.focus(); nf.setSelectionRange(nf.value.length, nf.value.length); }
    }, 120);
  });
  if ($('kpMoreBtn')) $('kpMoreBtn').onclick = () => { kpLimit += 60; renderKnowledge(); sfx('tap'); };
  if ($('kpViewTocBtn')) $('kpViewTocBtn').onclick = () => { kpShowPanel('toc'); renderToc(); sfx('tab'); };
  if ($('kpViewListBtn')) $('kpViewListBtn').onclick = () => { kpShowPanel('list'); renderKnowledge(); sfx('tab'); };
  $('knowledgePage').addEventListener('click', event => {
    // 章节导航：选择学科（学科总览 / 学科下章列表）
    const tocSubj = event.target.closest('[data-toc-subject]');
    if (tocSubj) {
      kpTocSubject = tocSubj.dataset.tocSubject || 'all';
      kpTocPart = null; kpTocChapter = null; kpTocChapterQuery = ''; kpTocPanel = 'toc';
      kpTocQuery = '';
      if ($('kpTocSearch')) $('kpTocSearch').value = '';
      kpStack = [{ type: 'toc', subject: kpTocSubject }];
      kpShowPanel('toc'); renderToc(); sfx('tab'); return;
    }
    // 章节导航：进入某一章
    const tocCh = event.target.closest('[data-toc-chapter]');
    if (tocCh) {
      const page = $('knowledgePage');
      kpTocPart = tocCh.dataset.tocPart; kpTocChapter = tocCh.dataset.tocChapter;
      kpTocChapterQuery = ''; kpTocPanel = 'chapter';
      kpStack.push({ type: 'chapter', subject: kpTocSubject, part: kpTocPart, chapter: kpTocChapter, scroll: page ? page.scrollTop : 0 });
      kpShowPanel('toc'); renderToc(); sfx('tab'); return;
    }
    // 章节导航：面包屑回退
    const tocCrumb = event.target.closest('[data-toc-crumb]');
    if (tocCrumb) {
      const idx = Number(tocCrumb.dataset.tocCrumb || 0);
      if (idx <= 1) { kpTocSubject = idx === 0 ? 'all' : kpTocSubject; kpTocPart = null; kpTocChapter = null; kpTocPanel = 'toc'; }
      else { kpTocPanel = 'toc'; kpTocChapter = null; }
      renderToc(); sfx('flipBack'); return;
    }
    const mapNode = event.target.closest('[data-kp-map]');
    if (mapNode) {
      try {
        const payload = JSON.parse(mapNode.dataset.kpMap);
        const path = window.kpMapPath || [];
        if (!path.includes(payload.key)) window.kpMapPath = path.concat(payload.key);
        renderKpMap(); sfx('tab');
      } catch (_) {}
      return;
    }
    const crumb = event.target.closest('[data-kp-map-crumb]');
    if (crumb) {
      const idx = Number(crumb.dataset.kpMapCrumb || 0);
      window.kpMapPath = (window.kpMapPath || []).slice(0, idx - 1);
      renderKpMap(); sfx('flipBack');
      return;
    }
    const subjBtn = event.target.closest('[data-kp-subject]');
    if (subjBtn) { kpSubject = subjBtn.dataset.kpSubject || 'all'; kpLimit = 60; renderKnowledge(); sfx('tab'); return; }
    const openBtn = event.target.closest('[data-open-kp]');
    if (openBtn) { if (exam.active && !exam.finished) { alert('模拟考试进行中，请先交卷或退出考试。'); return; } kpEnterDetail(openBtn.dataset.openKp); return; }
    if (event.target.closest('[data-kp-back-list]')) { kpGoBack(); return; }
    const jumpQ = event.target.closest('[data-kp-jump-q]');
    if (jumpQ) { jumpToQuestion(jumpQ.dataset.kpJumpQ, jumpQ.dataset.kpJumpSubject).then(() => sfx('tab')); return; }
    const prac = event.target.closest('[data-kp-practice]');
    if (prac) { practiceFromKp(prac.dataset.kpPractice); }
    // v2.4.0 详情折叠：分区锚点直达 + 展开/收起全部
    const secLink = event.target.closest('[data-kp-sec-link]');
    if (secLink) {
      const d = $('kpDetailView');
      const det = d && d.querySelector('details.kp-fold[data-kp-sec="' + secLink.dataset.kpSecLink + '"]');
      if (det) { det.open = true; det.scrollIntoView({ block: 'start', behavior: 'auto' }); }
      return;
    }
    const foldAll = event.target.closest('[data-kp-fold-all]');
    if (foldAll) {
      const d = $('kpDetailView');
      const open = foldAll.dataset.kpFoldAll === 'open';
      if (d) d.querySelectorAll('details.kp-fold').forEach(det => { det.open = open; });
      return;
    }
  });
  // 折叠状态按考点记忆：同一考点返回再进保持，切换考点用默认核心区展开。
  // click 在原生折叠切换后触发，details.open 已是最新态；同时兼容 toggle 事件。
  const persistKpFold = () => {
    if (!kpActiveId) return;
    let st = kpFoldState.get(kpActiveId);
    if (!st) { st = new Map(); kpFoldState.set(kpActiveId, st); }
    document.querySelectorAll('details.kp-fold').forEach(det => st.set(det.dataset.kpSec, det.open));
  };
  $('kpDetailView').addEventListener('click', persistKpFold);
  $('kpDetailView').addEventListener('toggle', persistKpFold);
  $('subjectToggle').onclick=()=>{
    if (window.matchMedia('(max-width: 760px)').matches) {
      const open=!document.body.classList.contains('drawer-open');
      document.body.classList.toggle('drawer-open',open); $('drawerShade').hidden=!open;
    } else document.body.classList.toggle('drawer-hidden');
  };
  $('drawerShade').onclick=closeSubjectDrawer;
  $('questionCard').addEventListener('click', event => {
    const skpEntry = event.target.closest('[data-skp-qid]');
    if (skpEntry) { event.preventDefault(); openSkpPanel(skpEntry.dataset.skpQid); return; }
    const kpLink = event.target.closest('[data-open-kp]');
    if (kpLink) { event.preventDefault(); openKnowledgeLibrary(kpLink.dataset.openKp); return; }
    const trigger = event.target.closest('[data-question-image]');
    if (!trigger) return;
    $('questionImageFull').src = trigger.dataset.questionImage;
    $('questionImageFull').alt = trigger.querySelector('img').alt;
    $('questionImageDialog').showModal();
  });
  $('closeQuestionImage').onclick = () => $('questionImageDialog').close();
  $('skpBack').onclick = () => { closeSkpPanel(); sfx('close'); };
  const skpFoldAllBtn = $('skpFoldAll');
  if (skpFoldAllBtn) skpFoldAllBtn.onclick = () => {
    const body = $('skpBody'); if (!body) return;
    const dets = body.querySelectorAll('details.skp-fold');
    const open = !dets.length ? true : !dets[0].open;
    dets.forEach(det => { det.open = open; });
    skpFoldAllBtn.dataset.skpFold = open ? 'open' : 'close';
    skpFoldAllBtn.textContent = open ? '收起全部' : '展开全部';
  };
  $('skpBody').addEventListener('click', event => {
    const jump = event.target.closest('[data-skp-open-kp]');
    if (!jump) return;
    const kpId = jump.dataset.skpOpenKp;
    closeSkpPanel(true);
    openKnowledgeLibrary(kpId);
  });
  $('questionImageDialog').addEventListener('click', event => {
    if (event.target === $('questionImageDialog')) $('questionImageDialog').close();
  });
  $('sheetToggle').onclick=()=>{const open=$('answerSheet').hidden;$('answerSheet').hidden=!open;$('sheetToggle').setAttribute('aria-expanded',String(open));if(open){renderAnswerSheet();sfx('open');}else sfx('close');};
  const noteQuestions = () => {
    const q = list[index];
    return q ? (shouldGroup(q) ? groupMembers(q) : [q]).map(current) : [];
  };
  const noteQuestion = () => {
    const members = noteQuestions();
    return members.find(q => q.id === noteTargetId) || members[0];
  };
  const updateNoteUi = () => {
    const members = noteQuestions(), q = noteQuestion();
    noteTargetId = q ? q.id : null;
    $('noteToggle').disabled = !q;
    $('noteButtonLabel').textContent = members.some(item => notes[item.id]) ? '笔记•' : '笔记';
    $('noteTargetLabel').hidden = members.length < 2;
    $('noteTarget').replaceChildren(...members.map((item, i) => {
      const option = document.createElement('option');
      option.value = item.id; option.textContent = '第' + (i + 1) + '小题 · ' + item.stem.slice(0, 40);
      return option;
    }));
    if (q) $('noteTarget').value = q.id;
    if (!$('questionNote').hidden) $('questionNoteText').value = q ? (notes[q.id] || '') : '';
    $('exportCurrentNote').disabled = !q || !String(notes[q.id] || '').trim();
    $('currentNoteExportStatus').textContent = '';
    refreshNotesBadge();
  };
  $('noteTarget').onchange = event => { noteTargetId = event.target.value; updateNoteUi(); };
  $('noteToggle').onclick = () => {
    const panel = $('questionNote'), open = panel.hidden;
    panel.hidden = !open;
    if (open) { updateNoteUi(); $('questionNoteText').focus(); }
  };
  $('closeNote').onclick = () => { $('questionNote').hidden = true; };
  $('questionNoteText').addEventListener('input', () => {
    const q = noteQuestion(); if (!q) return;
    const old = notes[q.id], value = $('questionNoteText').value;
    if (value.trim()) notes[q.id] = value; else delete notes[q.id];
    try {
      save();
      $('noteSaveState').textContent = '已自动保存到本机';
    } catch (_) {
      if (old === undefined) delete notes[q.id]; else notes[q.id] = old;
      $('noteSaveState').textContent = '本机空间不足，当前输入尚未保存，请先导出';
    }
    $('noteButtonLabel').textContent = noteQuestions().some(item => notes[item.id]) ? '笔记•' : '笔记';
    $('exportCurrentNote').disabled = !value.trim();
    refreshNotesBadge();
    if (!$('notesPage').hidden) renderNotesPage();
  });
  const notesEntries = () => {
    const out = [];
    Object.keys(notes).forEach(id => {
      const raw = byId.get(id); if (!raw) return;
      const text = String(notes[id] || '');
      if (!text.trim()) return;
      const q = current(raw);
      out.push({ id, text, q });
    });
    out.sort((a, b) => String(a.q.subject || '').localeCompare(String(b.q.subject || ''), 'zh')
      || String(chapterOf(a.q)).localeCompare(String(chapterOf(b.q)), 'zh')
      || String(a.q.id).localeCompare(String(b.q.id)));
    return out;
  };
  const refreshNotesBadge = () => {
    const badge = $('notesBookCount'); if (!badge) return;
    const n = notesEntries().length;
    badge.textContent = n;
    badge.classList.toggle('on', n > 0);
  };
  const closeNotesView = (immediate) => { const p = $('notesPage'); if (p) hideOverlay(p, immediate === true); };
  const renderNotesPage = () => {
    const entries = notesEntries();
    const kw = String($('notesSearch').value || '').trim().toLowerCase();
    const sel = $('notesSubject');
    const keep = sel.value || 'all';
    const subjects = [...new Set(entries.map(e => e.q.subject).filter(Boolean))];
    sel.innerHTML = '<option value="all">全部科目</option>' + subjects.map(x => '<option value="' + esc(x) + '">' + esc(x) + '</option>').join('');
    sel.value = subjects.includes(keep) ? keep : 'all';
    const rows = entries.filter(e => (sel.value === 'all' || e.q.subject === sel.value)
      && (!kw || (e.text + ' ' + String(e.q.stem || '')).toLowerCase().includes(kw)));
    $('notesCountLabel').textContent = rows.length + ' / ' + entries.length + ' 条';
    $('notesList').innerHTML = rows.length ? rows.map(e =>
      '<button type="button" class="note-item" data-note-id="' + esc(e.id) + '">'
      + '<div class="note-item-meta"><span>' + esc(e.q.subject || '未分类') + ' · ' + esc(chapterOf(e.q)) + '</span><em>' + e.text.trim().length + ' 字</em></div>'
      + '<p class="note-item-stem">' + esc(String(e.q.stem || '').slice(0, 100)) + '</p>'
      + '<p class="note-item-text">' + esc(e.text.trim().slice(0, 140)) + '</p>'
      + '</button>').join('')
      : '<p class="note-empty">' + (entries.length ? '没有匹配的笔记' : '还没有笔记。做题时点「笔记」记录易错点或知识补充，这里会集中展示，点一下就能跳回原题。') + '</p>';
  };
  const openNotesView = () => { clearAutoNext(); const s = $('settingsPage'); if (s && !s.hidden) { clearTimeout(overlayTimers.get(s)); s.hidden = true; s.classList.remove('page-enter', 'page-leave'); } showOverlay($('notesPage')); renderNotesPage(); };
  const jumpToQuestion = async (id, subjectHint) => {
    let raw = byId.get(id);
    if (!raw && subjectHint && subjects.includes(subjectHint)) {
      try { await ensureSubject(subjectHint); } catch (_) {}
      raw = byId.get(id);
    }
    if (!raw) return false;
    const q = current(raw);
    if (q.subject && q.subject !== subject) { subject = q.subject; try { await ensureSubject(subject); } catch (_) {} }
    mode = 'all'; query = ''; sourceFilter = 'all'; chapterFilters = []; questionTypeFilters = []; kpFilter = null;
    groupIds = null; groupLabel = ''; selected = null; revealed = false;
    if ($('searchInput')) $('searchInput').value = '';
    chooseList();
    const idx = list.findIndex(r => r.id === id || (shouldGroup(r) && groupMembers(r).some(m => m.id === id)));
    index = idx >= 0 ? idx : 0;
    closeNotesView();
    closeKnowledgeView(true);
    render();
    noteTargetId = id;
    updateNoteUi();
    return idx >= 0;
  };
  const exportNotes = (format, onlyCurrent = false) => {
    const scope = onlyCurrent ? 'current' : $('noteExportScope').value;
    const target = $(onlyCurrent ? 'currentNoteExportStatus' : 'noteExportStatus');
    const rows = scope === 'current' ? [noteQuestion()].filter(Boolean) : scope === 'subject' ? subjectQs().map(current) : scope === 'filtered' ? list.flatMap(raw => shouldGroup(raw) ? groupMembers(raw) : [raw]).map(current) : loadedAll().map(current);
    const seen = new Set();
    const entries = rows.filter(q => {
      if (seen.has(q.id)) return false;
      seen.add(q.id);
      return String(notes[q.id] || '').trim();
    }).map(q => ({questionId:q.id, subject:q.subject, chapter:chapterOf(q), type:typeOf(q), source:q.source, sourceNumber:q.sourceNumber || q.sourceOrder, sharedCase:q.sharedGroupStem || '', caseContext:q.caseContext || '', question:q.stem, options:q.options || {}, answer:q.answer || null, rationale:q.rationale || '', note:notes[q.id]}));
    if (!entries.length) { target.textContent = '这个范围还没有笔记。'; return; }
    const stamp = new Date(), date = stamp.toLocaleDateString('sv-SE');
    const label = scope === 'current' ? '本题' : scope === 'all' ? '全部科目' : scope === 'subject' ? subject : '当前筛选';
    let content;
    if (format === 'json') {
      content = JSON.stringify({format:'clinical-quiz-notes', version:1, exportedAt:stamp.toISOString(), scope:label, count:entries.length, notes:entries}, null, 2);
    } else {
      content = '# 医学学习笔记\n\n导出日期：' + date + '\n范围：' + label + '\n笔记数：' + entries.length + '\n\n' + entries.map((item, i) => {
        const context = (item.sharedCase ? '共用病例 / 材料：\n\n' + item.sharedCase + '\n\n' : '') + (item.caseContext ? '病例补充：' + item.caseContext + '\n\n' : '');
        return '## ' + (i + 1) + '. ' + item.subject + ' · ' + item.chapter + '\n\n来源：' + item.source + ' · 文件题号 ' + (item.sourceNumber || '未标明') + '\n\n' + context + '### 题目\n\n' + item.question + '\n\n' + Object.entries(item.options).map(([key, value]) => key + '. ' + value).join('\n\n') + (item.answer ? '\n\n题库答案：' + item.answer : '') + (item.rationale ? '\n\n题库解析：' + item.rationale : '') + '\n\n### 我的笔记\n\n' + item.note + '\n\n---';
      }).join('\n\n');
    }
    const filename = ('医学学习笔记_' + label + '_' + date).replace(/[<>:"/\\|?*]/g, '_') + '.' + (format === 'json' ? 'json' : 'md');
    if (window.ClinicalQuizExport && typeof window.ClinicalQuizExport.saveTextFile === 'function') {
      window.ClinicalQuizExport.saveTextFile(filename, '\ufeff' + content, format === 'json' ? 'application/json' : 'text/markdown');
      target.textContent = '请选择笔记文件的保存位置。';
      return;
    }
    const blob = new Blob(['\ufeff', content], {type:format === 'json' ? 'application/json;charset=utf-8' : 'text/markdown;charset=utf-8'});
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = filename;
    document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
    target.textContent = '已导出 ' + entries.length + ' 道题的笔记。';
  };
  $('exportCurrentNote').onclick = () => exportNotes('md', true);
  $('exportNotesMd').onclick = () => exportNotes('md');
  $('exportNotesJson').onclick = () => exportNotes('json');
  $('notesBookBtn').onclick = openNotesView;
  $('notesBack').onclick = closeNotesView;
  $('notesSearch').addEventListener('input', renderNotesPage);
  $('notesSubject').addEventListener('change', renderNotesPage);
  $('notesList').addEventListener('click', event => {
    const item = event.target.closest('[data-note-id]'); if (!item) return;
    jumpToQuestion(item.dataset.noteId);
  });
  window.addEventListener('clinical-export-result', event => {
    const message = String(event.detail || '');
    $('noteExportStatus').textContent = message;
    $('currentNoteExportStatus').textContent = message;
    if (backupSavePending) {
      backupSavePending = false;
      backupStatus(message);
    }
  });

  // Full local learning backup: no API key is included, and imports are checked by ID.
  const backupFormat = 'clinical-quiz-local-backup';
  let backupSavePending = false;
  const backupStatus = text => { if ($('backupStatus')) $('backupStatus').textContent = text; };
  const backupFilename = () => '临床题库学习备份_' + new Date().toLocaleDateString('sv-SE').replace(/-/g, '') + '.json';
  const knownQuestionIds = new Set();
  const canonQid = id => mergedAlias.get(id) || id;
  const keepKnown = record => Object.fromEntries(Object.entries(record || {}).filter(([id]) => typeof id === 'string'));
  const makeLearningBackup = () => ({
    app: '临床题库', format: backupFormat, version: 1,
    exportedAt: new Date().toISOString(), questionCount: totalQuestionCount,
    progress: keepKnown(progress), favorites: [...favorites].filter(id => typeof id === 'string'),
    edits: keepKnown(edits), notes: keepKnown(notes)
  });
  const saveLearningBackup = () => {
    let content;
    try { content = JSON.stringify(makeLearningBackup(), null, 2); }
    catch (_) { backupStatus('生成备份失败，请检查本机数据。'); return; }
    const filename = backupFilename();
    if (window.ClinicalQuizExport && typeof window.ClinicalQuizExport.saveTextFile === 'function') {
      backupSavePending = true;
      backupStatus('请选择学习备份文件的保存位置。');
      try { window.ClinicalQuizExport.saveTextFile(filename, '\ufeff' + content, 'application/json'); }
      catch (_) { backupSavePending = false; backupStatus('无法打开保存窗口，请稍后重试。'); }
      return;
    }
    const blob = new Blob(['\ufeff', content], {type:'application/json;charset=utf-8'});
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = filename; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    backupStatus('已导出学习备份，请妥善保存该 JSON 文件。');
  };
  const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  const cleanProgress = raw => {
    const out = {};
    if (!isRecord(raw)) return out;
    Object.keys(raw).forEach(id => {
      const cid = canonQid(id);
      if (!isRecord(raw[id])) return;
      const p = raw[id];
      const item = { answered: Boolean(p.answered), selected: typeof p.selected === 'string' ? p.selected.slice(0, 5) : '',
        correct: typeof p.correct === 'boolean' ? p.correct : null, at: Number.isFinite(p.at) ? p.at : Date.now() };
      if (!out[cid] || item.at > out[cid].at) out[cid] = item;
    });
    return out;
  };
  const cleanNotes = raw => {
    const out = {};
    if (!isRecord(raw)) return out;
    Object.keys(raw).forEach(id => {
      const cid = canonQid(id);
      if (typeof raw[id] === 'string' && raw[id].trim()) out[cid] = (out[cid] ? out[cid] + '\n\n' : '') + raw[id].slice(0, 200000);
    });
    return out;
  };
  const cleanEdits = raw => {
    const out = {};
    if (!isRecord(raw)) return out;
    Object.keys(raw).forEach(id => {
      const cid = canonQid(id);
      if (!isRecord(raw[id]) || out[cid]) return;
      const e = raw[id], edit = {};
      if (typeof e.stem === 'string') edit.stem = e.stem.slice(0, 20000);
      if (isRecord(e.options)) {
        edit.options = {};
        ['A','B','C','D','E'].forEach(letter => { if (typeof e.options[letter] === 'string') edit.options[letter] = e.options[letter].slice(0, 12000); });
      }
      edit.answer = typeof e.answer === 'string' ? e.answer.toUpperCase().replace(/[^ABCDE]/g, '').slice(0, 5) || null : null;
      if (typeof e.rationale === 'string') edit.rationale = e.rationale.slice(0, 50000);
      edit.answerStatus = typeof e.answerStatus === 'string' ? e.answerStatus.slice(0, 100) : (edit.answer ? '个人修订' : '答案待补');
      out[cid] = edit;
    });
    return out;
  };
  const restoreLearningBackup = raw => {
    if (typeof raw !== 'string' || raw.length > 25000000) { backupStatus('备份文件过大或内容为空，当前学习记录没有变化。'); return; }
    let payload;
    try { payload = JSON.parse(raw.replace(/^\ufeff/, '')); }
    catch (_) { backupStatus('无法识别这个备份文件，请选择由本应用导出的 JSON 备份。'); return; }
    if (!isRecord(payload) || payload.format !== backupFormat || payload.version !== 1) {
      backupStatus('备份格式或版本不受支持，当前学习记录没有变化。'); return;
    }
    const restoredProgress = cleanProgress(payload.progress), restoredNotes = cleanNotes(payload.notes), restoredEdits = cleanEdits(payload.edits);
    const restoredFavorites = new Set(Array.isArray(payload.favorites) ? payload.favorites.filter(id => typeof id === 'string').map(canonQid) : []);
    const progressCount = Object.values(restoredProgress).filter(p => p.answered).length;
    if (!confirm('将恢复 ' + progressCount + ' 条答题记录、' + Object.keys(restoredNotes).length + ' 条笔记、' + restoredFavorites.size + ' 个收藏和 ' + Object.keys(restoredEdits).length + ' 条修订。当前这些记录会被覆盖，DeepSeek 设置保持不变。继续恢复吗？')) return;
    const previous = {progress:{...progress}, notes:{...notes}, edits:{...edits}, favorites:new Set(favorites)};
    const replace = (target, source) => { Object.keys(target).forEach(k => delete target[k]); Object.assign(target, source); };
    replace(progress, restoredProgress); replace(notes, restoredNotes); replace(edits, restoredEdits);
    favorites.clear(); restoredFavorites.forEach(id => favorites.add(id));
    groupSelections = {}; groupIds = null; groupLabel = ''; selected = null; revealed = false; editing = false;
    try {
      save(); render();
      backupStatus('已恢复 ' + progressCount + ' 条答题记录和 ' + Object.keys(restoredNotes).length + ' 条笔记。');
    } catch (_) {
      replace(progress, previous.progress); replace(notes, previous.notes); replace(edits, previous.edits);
      favorites.clear(); previous.favorites.forEach(id => favorites.add(id));
      try { save(); render(); } catch (_) {}
      backupStatus('本机存储空间不足，恢复失败，原有记录已还原。');
    }
  };
  $('saveBackupBtn').onclick = saveLearningBackup;
  $('restoreBackupBtn').onclick = () => {
    if (window.ClinicalQuizExport && typeof window.ClinicalQuizExport.pickTextFile === 'function') {
      backupStatus('请选择之前导出的学习备份 JSON 文件。');
      try { window.ClinicalQuizExport.pickTextFile(); }
      catch (_) { backupStatus('无法打开文件选择窗口，请稍后重试。'); }
      return;
    }
    $('restoreBackupFile').click();
  };
  $('restoreBackupFile').addEventListener('change', async event => {
    const file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 25000000) { backupStatus('备份文件超过 25 MB，无法恢复。'); return; }
    try { restoreLearningBackup(await file.text()); }
    catch (_) { backupStatus('读取备份文件失败，请确认文件完整。'); }
  });
  window.addEventListener('clinical-backup-loaded', event => {
    restoreLearningBackup(event.detail && typeof event.detail.content === 'string' ? event.detail.content : '');
  });
  window.addEventListener('clinical-backup-error', event => backupStatus(String(event.detail || '无法读取备份文件。')));
  let touchStart = null, swipeEl = null, swipeActive = false;
  const clearSwipeInline = el => { if (!el) return; el.style.transition = ''; el.style.transform = ''; el.style.opacity = ''; };
  const snapBackSwipe = el => {
    if (!el) return;
    el.style.transition = 'transform .32s cubic-bezier(.22,1,.36,1), opacity .24s ease';
    el.style.transform = 'translate3d(0,0,0)';
    el.style.opacity = '1';
    window.setTimeout(() => { el.style.transition = ''; el.style.transform = ''; el.style.opacity = ''; }, 340);
  };
  $('questionCard').addEventListener('touchstart', e => {
    if (e.target.closest('#sgStage')) { touchStart = null; swipeActive = false; return; }
    const scroller = e.target.closest('.sg-scroll');
    touchStart = e.touches.length === 1 && !e.target.closest('textarea,input,select') ? { x: e.touches[0].clientX, y: e.touches[0].clientY, scroller } : null;
    swipeActive = false;
  }, { passive: true });
  $('questionCard').addEventListener('touchmove', e => {
    if (!touchStart || !e.touches.length) return;
    const dx = e.touches[0].clientX - touchStart.x, dy = e.touches[0].clientY - touchStart.y;
    if (!swipeActive) {
      if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.45) {
        const el = touchStart.scroller || $('questionCard').querySelector('.question-content');
        if (!el) return;
        swipeEl = el; swipeActive = true;
        el.style.transition = 'none';
        $('questionCard').classList.add('is-swiping');
      } else if (Math.abs(dy) > 12) { touchStart = null; return; }
      else return;
    }
    if (e.cancelable) e.preventDefault();
    const atEdge = (dx > 0 && index <= 0) || (dx < 0 && index >= list.length - 1);
    const shift = atEdge ? dx * 0.22 : dx * 0.62;
    swipeEl.style.transform = 'translate3d(' + shift.toFixed(1) + 'px,0,0)';
    swipeEl.style.opacity = String(Math.max(.55, 1 - Math.abs(dx) / 430));
  }, { passive: false });
  $('questionCard').addEventListener('touchend', e => {
    if (!touchStart || !e.changedTouches.length) { clearSwipeInline(swipeEl); $('questionCard').classList.remove('is-swiping'); touchStart = null; swipeEl = null; swipeActive = false; return; }
    const dx = e.changedTouches[0].clientX - touchStart.x, dy = e.changedTouches[0].clientY - touchStart.y;
    const wasSwipe = swipeActive, el = swipeEl;
    touchStart = null; swipeActive = false; swipeEl = null;
    $('questionCard').classList.remove('is-swiping');
    if (String(window.getSelection() || '').trim()) { snapBackSwipe(el); return; }
    if (wasSwipe) {
      if (Math.abs(dx) > 72 && Math.abs(dx) >= Math.abs(dy)) { clearSwipeInline(el); go(dx < 0 ? 1 : -1); }
      else snapBackSwipe(el);
      return;
    }
    if (Math.abs(dx) > 85 && Math.abs(dx) > Math.abs(dy) * 1.7) go(dx < 0 ? 1 : -1);
  }, { passive: true });
  $('questionCard').addEventListener('touchcancel', () => { clearSwipeInline(swipeEl); $('questionCard').classList.remove('is-swiping'); touchStart = null; swipeEl = null; swipeActive = false; }, { passive: true });
  $('exportBtn').onclick=()=>{
    const blob=new Blob([JSON.stringify({questions:edits},null,2)],{type:'application/json'});
    const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='医学题库修订.json';a.click();URL.revokeObjectURL(a.href);
  };
  $('resetProgress').onclick=()=>{
    if(!confirm('确定清空本机的答题、错题、收藏、修订、笔记和 AI 对话吗？建议先导出笔记。'))return;
    questionAi.clearAll();
    localStorage.removeItem(storeKey);Object.keys(progress).forEach(k=>delete progress[k]);Object.keys(edits).forEach(k=>delete edits[k]);Object.keys(notes).forEach(k=>delete notes[k]);favorites.clear();groupSelections={};clearPendingSelections();clearAutoNext();selected=null;revealed=false;editing=false;render();
  };
  document.addEventListener('keydown', e => {if($('questionAiDialog').open || $('questionImageDialog').open)return;if(['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName))return;if(/^[1-5]$/.test(e.key)){const q=list[index];if(q&&!revealed)selectOption('ABCDE'[Number(e.key)-1]);}if(e.key==='ArrowRight')go(1);if(e.key==='ArrowLeft')go(-1);});
  const questionAi = window.createQuestionAssistant({
    getQuestions:noteQuestions,
    getSettings:() => aiSettings,
    getProgress:id => progress[id] || {answered:false},
    openSettings,
    addNote:(id, content) => {
      const previous = notes[id];
      notes[id] = (previous ? previous.trimEnd() + '\n\n' : '') + content;
      try { save(); } catch (_) { if (previous === undefined) delete notes[id]; else notes[id] = previous; return false; }
      noteTargetId = id;
      $('questionNote').hidden = false;
      updateNoteUi();
      $('noteSaveState').textContent = 'AI 讲解已加入，可继续编辑';
      return true;
    }
  });
  // —— v2.1.0 启动开场动画：线条逐笔绘制（每版首次启动播放一次，可在设置中重播）——
  (() => {
    const introEl = $('introSplash'), introSkip = $('introSplashSkip'), replayIntro = $('replayIntroBtn');
    if (!introEl) return;
    const introSeenKey = 'clinical-quiz-intro-v210-seen';
    const reduceMotion = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const metaSpans = introEl.querySelectorAll('.intro-meta span');
    if (metaSpans.length >= 3) {
      metaSpans[0].textContent = totalQuestionCount.toLocaleString('zh-CN') + ' 道精析题';
      metaSpans[1].textContent = subjects.length + ' 个学科';
      metaSpans[2].textContent = kpPoints.length + ' 个考点';
    }
    let introTimer = null, introHideTimer = null;
    const finishIntro = () => {
      if (introEl.hidden || introEl.classList.contains('leaving')) return;
      clearTimeout(introTimer); clearTimeout(introHideTimer);
      introEl.classList.add('leaving');
      introHideTimer = setTimeout(() => {
        introEl.hidden = true;
        introEl.classList.remove('leaving', 'playing');
        introEl.setAttribute('aria-hidden', 'true');
      }, reduceMotion ? 120 : 480);
    };
    const playIntro = () => {
      clearTimeout(introTimer); clearTimeout(introHideTimer);
      introEl.hidden = false;
      introEl.classList.remove('leaving', 'playing');
      void introEl.offsetWidth;
      introEl.classList.add('playing');
      introEl.setAttribute('aria-hidden', 'false');
      sfx('intro');
      introTimer = setTimeout(finishIntro, reduceMotion ? 1500 : 4400);
    };
    let seen = false; try { seen = localStorage.getItem(introSeenKey) === '1'; } catch (_) {}
    if (introSkip) introSkip.onclick = event => { event.stopPropagation(); finishIntro(); };
    introEl.addEventListener('click', finishIntro);
    if (replayIntro) replayIntro.onclick = () => {
      try { closeSettings(true); } catch (_) {}
      setTimeout(() => { try { localStorage.setItem(introSeenKey, '1'); } catch (_) {} playIntro(); }, 240);
    };
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !introEl.hidden) { e.stopImmediatePropagation(); finishIntro(); } }, true);
    if (!seen) { try { localStorage.setItem(introSeenKey, '1'); } catch (_) {} playIntro(); }
  })();
  applyPrefs();
  refreshNotesBadge();
  (async () => {
    try {
      await ensureSubject(subject);
      if (legacyMode && !byId.size) registerChunk(legacyBank[0] && legacyBank[0].subject, legacyBank);
      render();
      syncNavDock();
      requestAnimationFrame(syncNavDock);
      const shellEl = document.querySelector('.shell');
      if (shellEl) shellEl.addEventListener('animationend', syncNavDock, {once:true});
      setTimeout(syncNavDock, 760);
      const gotoId = new URLSearchParams(location.search).get('goto');
      if (gotoId && !await jumpToQuestion(gotoId)) {
        for (const s of subjects) { try { await ensureSubject(s); } catch (_) {} }
        await jumpToQuestion(gotoId);
      }
    } catch (err) {
      console.error('题库初始化失败', err);
      const card = $('questionCard');
      if (card) card.innerHTML = '<div class="empty-state"><div class="empty-icon">✕</div><h3>题库加载失败</h3><p>' + esc(err && err.message || '请刷新页面重试') + '</p></div>';
    }
  })();
})();
