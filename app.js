/* 三国杀武将速查 —— 新国风三段式 TabBar 版
 *
 * 结构：首页（每日武将/快捷入口/功能宫格） | 英雄速查（多版本） | 我的（收藏/攻略/设置）
 * 复用既有英雄页逻辑（搜索/筛选/版本切换/详情/语音），新增：
 *   1. Tab 路由（body[data-tab]）
 *   2. 每日武将：按日期从当前版本武将池确定性选取
 *   3. 收藏：localStorage，跨版本记录 {v,id}，详情底部操作栏写入
 *   4. 主题：日间宣纸 / 夜间水墨（html[data-theme]）
 */
(function () {
  'use strict';

  /* ============ 常量与路径 ============ */
  const DEFAULT_VERSION = 'sgsol';
  const VERSION_KEY = 'sgs.ver';
  const THEME_KEY = 'sgs.theme';
  const FAV_KEY = 'sgs.favs';
  const FILTERS_OPEN_KEY = 'sgs.filtersOpen';
  const NAME_KEY = 'sgs.name';
  const HIST_KEY = 'sgs.hist';
  /* 历史 / 收藏的本地保留上限。原先是硬编码 60（2026-10-17 用户报障「历史查阅一直是 60」）：
     写盘前 slice(0,60) 导致计数涨到 60 就停住，收藏超 60 位时云同步还会静默截断。
     2000 条约 180KB，远低于 localStorage 单域 5MB，正常使用到不了顶。 */
  const HIST_MAX = 2000;
  const FAV_MAX = 2000;
  const WIFI_KEY = 'sgs.wifiOnly';
  const SEC_OPEN_KEY = 'sgs.secOpen';
  /* 详情页板块「默认是否展开」偏好（2026-11-24）：
     形如 {"sk":1,"q":0}，只记与默认不同的项，缺省按 SEC_DEFAULT 走（技能展开、其余收起）。
     走 sk() 作用域 → 与收藏 / 历史一样按本机账号隔离；登录态再经 syncSoon() 写进账号档案。 */
  const SEC_PREF_KEY = 'sgs.secUnfold';
  const USER_KEY = 'sgs.user';      // 登录会话镜像（权威来源：sgs_current_session）
  /* 资源镜像（2026-12-09）：线上把大文件放到 jsDelivr，HTML/JS/CSS 留在 GitHub Pages。
     由 index.html 注入 window.__SGS_CDN；本地离线用时把它置空串即可回落到同源相对路径。 */
  const CDN = (typeof window.__SGS_CDN === 'string') ? window.__SGS_CDN : '';
  const DATA_DIR = CDN + 'data/';
  /* 资产版本串：由 index.html 注入（v2/bump_asset_version.py 维护）。
     平台 CDN 的边缘缓存会按内容编码分层，不带版本串的 URL 可能长时间拿到旧文件
     （实测：发新版后 Chrome 协商 br 拿到的仍是上一次发布的 app.js），故数据 JSON 一并挂上。
     图片默认不带版本串 —— 文件名与武将 id 绑定，避免整库重新下载。
     但「换过图」的版本要在这里登记内容版本 iv，否则旧缓存 / 旧的坏响应会一直命中：
     踩坑（2026-09-25）：构建正逐张覆盖 webp 时页面恰好请求某张图，读到「半写文件」→
     onerror → 卡片被换成首字占位，且这个状态会一直留在那张卡上。换图后记得 bump。 */
  const ASSET_V = String(window.__SGS_ASSET_V || '');
  const vq = (u) => (ASSET_V ? u + (u.indexOf('?') < 0 ? '?' : '&') + 'v=' + ASSET_V : u);
  const INDEX_URL = vq(DATA_DIR + 'index.json');
  const SEARCH_URL = vq(DATA_DIR + 'search_index.json');  // 跨版本搜索索引（v2/gen_search_index.py 生成）
  /* 「最新更新」数据：v2/gen_recent.py 从 changelog.json 的「新增武将」记录生成，
     只含最近 10 位（跨版本）的卡片字段。缺文件时整条筛选行自动隐藏，不影响其它功能。 */
  const RECENT_URL = vq(DATA_DIR + 'recent.json');

  /* 官方拆包数据偶尔夹带富文本（国际服 FitRole 的 <font color=#ff782e>…</font>、
     技能描述里的 <a target_type=…>）。图鉴这些小字统一是素色，直接塞进 innerHTML 会
     整行串色；「幻曹植」那三位源数据还漏了 `<`，写成 `…农民/font>`，页面上真的印出「/font>」。
     数据侧已由 tools/fix_gjf_fields.py 清过一遍，这里再兜一层：去标签 → 补转义，纯文本输出。 */
  const plain = (s) => String(s == null ? '' : s)
    .replace(/<\/?[a-zA-Z][^>]*>/g, '')
    .replace(/\/font>/gi, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
    .trim();
  const dataUrl = (version) => vq(`${DATA_DIR}${version}/characters.json`);
  const IMG_V = { hlsgs: '9', sgs: '4', gjf: '1', sgsol: '3', msgs: '2', wxmini: '1', fks: '1' };
  // msgs 1 / wxmini 1：2026-10-15 图片瘦身，sk/il/av 由 jpg/png 统一转 webp（msgs 皮肤、
  // 小程序立绘/头像/皮肤），URL 后缀变了但同源目录可能仍命中旧缓存，故登记破缓存。
  // 换图后 +1。gjf 1：2026-10-14 22:30 修正IF篇·霸王问鼎 4 张立绘
  //（幻孙策/幻大乔/幻周瑜/幻小乔），旧图被浏览器强缓存，必须靠iv 破缓存。
  // sgsol 2：2026-10-24 皮肤按「v 同源链并集」全量补齐（2784→4479 条，新增 1696 张），
  //           `_ol{n}` 编号大量新增，必须 +1 破缓存。
  // sgsol 1：2026-10-14 22:47 修正 au 串号 4 张原画（标关羽/标华雄/风曹仁/林董卓）
  // sgs 3：2026-10-24 皮肤按官方 RelationGeneralID 全量补齐（3374→4153 条，新增 780 张），
  //         并修掉孙尚香那张 0 字节空壳（后续编号已前移，必须 +1 破缓存）。
  // sgs 2：2026-10-23 23:5x 谋杨奉 il/av/sk 由官方剪影换成秋华活动页正式立绘，
  //         必须 +1 让所有客户端丢掉旧的剪影缓存。
  const imgV = (u, version) => {
    if (!u) return u;
    const p = (CDN && u.indexOf('images/') === 0) ? CDN + u : u;   // 图片走镜像
    return IMG_V[version]
      ? p + (p.indexOf('?') < 0 ? '?' : '&') + 'iv=' + IMG_V[version] : p;
  };
  const rawAsset = (version, kind, name) => `images/${version}/${kind}/${name}.webp`;
  const assetPath = (version, kind, name) => imgV(rawAsset(version, kind, name), version);

  /* ============ 宿主桥（Android 壳 2.0 · 纯本地版）============
     壳通过 addJavascriptInterface 注入 window.SGSHost（见 android-apk MainActivity）：
       · isOffline()     -> "1" / "0"   资源是否全部内置（离线可用）
       · isSystemDark()  -> "1" / "0"   系统当前是否深色（壳是权威来源，不依赖 WebView 的媒体查询）
       · setTheme(t)                    把当前实际主题回报给壳 → 壳染系统栏底色 + 切换状态栏/导航栏图标明暗
     纯浏览器打开时 SGSHost 不存在，下面一律降级为空操作。 */
  const HOST = (function () {
    try {
      if (window.SGSHost && typeof window.SGSHost.setTheme === 'function') return window.SGSHost;
    } catch (e) { /* 老 WebView 访问未注入的接口会抛错，忽略 */ }
    return null;
  })();
  const IS_APP = !!HOST;
  const hostCall = (fn, def) => {
    if (!HOST) return def;
    try { const r = HOST[fn](); return (r === null || r === undefined) ? def : String(r); }
    catch (e) { return def; }
  };
  /* 桥的返回值一律当字符串看，但别只认 "1" —— 原生若返回 boolean（String(true) === "true"），
     只比对 "1" 会静默失效（这个坑在自测里真踩到过）。 */
  const isTrue = (v) => v === '1' || v === 'true' || v === 'yes';
  const IS_OFFLINE = IS_APP && isTrue(hostCall('isOffline', '0'));

  /* 壳把系统栏高度（CSS px）告知网页 —— env(safe-area-inset-*) 在部分 WebView / 老系统上取不到值时兜底。
     用 --sb-top/--sb-bottom 取「env() 与壳上报值」的较大者，两侧都不会漏安全区。 */
  window.__sgsSetInsets = function (top, bottom) {
    const r = document.documentElement;
    r.style.setProperty('--host-inset-top', (Number(top) || 0) + 'px');
    r.style.setProperty('--host-inset-bottom', (Number(bottom) || 0) + 'px');
  };
  /* 壳在系统深/浅色切换后回调（manifest 声明了 configChanges=uiMode，Activity 不重建，
     需要显式通知网页重新取色）。 */
  window.__sgsSysTheme = function () { if (themeMode() === 'auto') applyTheme('auto'); };

  /* ============ 词表 ============ */
  const KINGDOMS = [
    { k: 'all', label: '全部' },
    { k: 'wei', label: '魏' }, { k: 'shu', label: '蜀' }, { k: 'wu', label: '吴' },
    { k: 'qun', label: '群' }, { k: 'jin', label: '晋' }, { k: 'god', label: '神' }, { k: 'ming', label: '冥' }, { k: 'mo', label: '魔' },
    /* 性别筛选（2026-10-17 用户要求）：挂在势力行末尾，**不配势力色**（渲染时不出圆点）。
       数据来源 characters.json 的 g='male'|'female'，搜索索引里压成 'm'|'f'。 */
    { k: 'male', label: '男' }, { k: 'female', label: '女' }
  ];
  const SEX_KEYS = { male: 1, female: 1 };
  /* 势力/性别统一判定：characters 用 male/female，索引压成 m/f，两边都要认 */
  function isFemale(it) { return it.g === 'female' || it.g === 'f'; }
  function kingMatch(it, k) {
    if (k === 'all') return true;
    if (SEX_KEYS[k]) return k === 'female' ? isFemale(it) : !isFemale(it);
    /* 「魔」要认两套口径（2026-12-08 用户报 OL 点魔是 0 人）：
       · 移动版魔曹植这类，k 本身就是 mo（官方势力）
       · OL 的魔系列 7 位（魔司马懿/魔吕布/…）k 仍是魏/蜀/吴/群，
         「魔」只是扩展包 p='mo' —— 不认 p 的话点魔必然空。
       两套都算命中，原势力归属不丢（点魏仍能看见魔司马懿）。 */
    if (k === 'mo') return it.k === 'mo' || it.p === 'mo';
    return it.k === k;
  }
  /* 势力配色（2026-10-14 用户按官方卡面定，色值直接从参考图取样）：
     魏 #3d599b / 蜀 #ad362d / 吴 #42752b / 群 #88857e / 晋 #6d4f9d / 神 #a4803b（神为用户指定）。
     卡面势力条、占位立绘、筛选项圆点、详情页势力字都吃这套值，改一处即全局一致。 */
  const KC = { wei: '#3d599b', shu: '#ad362d', wu: '#42752b', qun: '#88857e', jin: '#6d4f9d', god: '#a4803b', ming: '#5e2b4a', mo: '#7a2f6b' };
  /* 同一组色的 rgb 三段：势力条要做「深色磨砂玻璃」需要 rgba() 调透明度，
     而 --fk 是 hex，CSS 里没法直接拆。手写一份比每张卡跑解析函数省事（2600+ 张卡）。 */
  const KC_RGB = { wei: '61,89,155', shu: '173,54,45', wu: '66,117,43', qun: '136,133,126', jin: '109,79,157', god: '164,128,59', ming: '94,43,74', mo: '122,47,107' };
  const KN = { wei: '魏', shu: '蜀', wu: '吴', qun: '群', jin: '晋', god: '神', ming: '冥', mo: '魔' };
  const ROLES = ['菜刀', '强命', '多刀', '过牌', '卖血', '辅助', '控场', '直伤', '防御', '爆发'];
  const LEVEL_ORDER = ['B', 'A', '普通', '稀有', '精良', '精品', '史诗', '传说', '限定', '神话', 'S', 'SS', 'SSS', '神'];
  const KIND = {
    lock: ['锁定技', 'k-lock'], limited: ['限定技', 'k-limited'], awakening: ['觉醒技', 'k-awakening'],
    transform: ['转换技', 'k-transform'], active: ['主动技', 'k-active'], passive: ['触发技', 'k-passive']
  };
  /* 版本简称：与 data/index.json 的 short 保持一致（同一版本不能两套名字 ——
     「移动版」在 index.json 里叫移动版，这里原先写「手杀」，导致计数栏与卡片角标各叫各的）。 */
  /* unreleased = 第 5 个版本「未实装」（OL/移动版/十周年 官方配置里尚未上线的条目）：
     数据独立成篇、不并入任何正式版，也刻意不进跨版本搜索索引（搜索四版时不搜它）。 */
  const VN = { sgsol: 'OL', msgs: '移动版', sgs: '十周年', hlsgs: '欢乐杀', gjf: '国际服', wxmini: '小程序', fks: '新月集', unreleased: '未实装' };
  const UNRELEASED_ID = 'unreleased';
  /* 「未实装」入口从版本条上隐藏（2026-11-19 用户要求：它出现在里面，需要隐藏掉）。
     只藏入口，不删数据 —— data/index.json 里的 unreleased 那一份照旧存在、
     科普页的版本对照也照旧引用它，改这一个开关就能恢复显示。 */
  const HIDE_UNRELEASED = true;
  /* 角色（功能性：菜刀/卖血/控场…）与品质（等级：普通/精品/稀有…）筛选下线
     （2026-11-23 用户要求：筛选区只保留武将分类包）。改回 false 即原样恢复，
     两行的渲染分支、filtered() 里的判断、点击处理都还在。 */
  const HIDE_ROLE_LEVEL_FILTERS = true;
  /* 新月集（fks）已独立成底栏的第三面板（2026-11-25），不再出现在武将页的版本条上：
     3636 位混在 6 个官方服里，版本条要排 7 个 chip、点开就是三千多张卡。
     只藏入口，数据照旧在 data/fks/characters.json，独立面板与详情页都还用它。 */
  const HIDE_FKS_IN_VER = true;
  const isFksHidden = (id) => HIDE_FKS_IN_VER && id === 'fks';
  /* 某版本能否作为「当前浏览的库」被选中：存在 + 没被隐藏。 */
  const canPickVer = (id) => INDEX.some((v) => v.id === id) &&
    (!HIDE_UNRELEASED || id !== UNRELEASED_ID) && !isFksHidden(id);
  /* 有 olv（按皮肤分组的台词）且台词量大到需要默认折叠的服务器。
     其他服台词少，保持平铺。新增服务器时改这一处即可。
     2026-11-19：小程序补齐台词（352/353 位、876 组 4251 句）后一并纳入折叠。 */
  const OLV_FOLD_VERS = ['msgs', 'sgsol', 'sgs', 'hlsgs', 'gjf', 'wxmini'];

  /* 详情页默认折叠的板块（2026-11-24 用户要求）：
     「武将技能 / 武将攻略 / 武将台词 / 武将典故 / 武将生平」五个板块，
     凡是在这 6 个服务器里打开，一律**默认收起**，点标题行展开。
     ★ 新月集（fks）刻意不在名单里 —— 它的详情页保持平铺，不做折叠。
     想把某个服改回平铺：把 id 从这个数组里去掉即可，其余代码不用动。 */
  const SECT_FOLD_VERS = ['msgs', 'sgsol', 'sgs', 'hlsgs', 'gjf', 'wxmini'];
  const isSectFold = (v) => SECT_FOLD_VERS.indexOf(v) >= 0;
  /* 折叠外壳：fc=true 时把正文包进 .fold-b（.sect-fold 没 .on 就是收起态）。
     正文本身照旧全量渲染，折叠只控制显隐，不影响任何取数/搜索。 */
  const foldWrap = (fc, body) => (fc ? `<div class="fold-b">${body}</div>` : body);

  /* ============ 详情页板块默认开合（「我的 → 偏好与设置」里逐项开关） ============
     开关语义（2026-11-24 用户明确）：
       打开 = 进详情页这个板块直接展开（不折叠）
       关闭 = 进详情页先收起，点标题行再看
     默认：只有「武将技能」打开（常看），其余五项收起。
     键与 detailHTML 的渲染分支一一对应：
       sk 武将技能 / gd 武将攻略 / q 武将台词 / gw 武将战功 / dg 武将典故 / bio 武将生平 / ab 能力三维
     存档只记「与默认不同的那些」，以后新增板块不必迁移旧存档。 */
  const SEC_SECTS = [['sk', '武将技能'], ['gd', '武将攻略'], ['q', '武将台词'],
    ['gw', '武将战功'], ['dg', '武将典故'], ['bio', '武将生平'], ['ab', '能力三维']];
  const SEC_DEFAULT = { sk: 1, gd: 0, q: 0, gw: 0, dg: 0, bio: 0, ab: 0 };
  let SEC_PREF = {};
  function loadSecPref() {
    try { SEC_PREF = JSON.parse(safeGet(sk(SEC_PREF_KEY)) || '{}') || {}; } catch (e) { SEC_PREF = {}; }
  }
  /* 该板块进详情页时是否默认展开 */
  const secOpenByDefault = (k) => (k in SEC_PREF ? !!SEC_PREF[k] : !!SEC_DEFAULT[k]);
  /* 板块容器 class：可折叠服才加 sect-fold，再按开关决定是不是 .on（展开态）。
     非折叠服（新月集）原样 'sect'，与加这套开关之前逐字一致。 */
  const secCls = (v, k) => (isSectFold(v) ? 'sect sect-fold' + (secOpenByDefault(k) ? ' on' : '') : 'sect');
  function setSecPref(k, on) {
    SEC_PREF[k] = on ? 1 : 0;
    safeSet(sk(SEC_PREF_KEY), JSON.stringify(SEC_PREF));
    syncSoon();   // 登录态：写进本机账号档案，换设备登录能拉回来
  }

  /* ============ 状态 ============ */
  let INDEX = [];
  /* 轻量版（子体）配置：由 data/index.json 顶层的 lite 字段提供。
     本体（全量版）的 index.json 没有这个字段 → LITE 恒为 null，下面所有分支都不生效，
     行为与加入这段代码之前逐字一致。
     lite 形如：{ hide: ['olnews','x10news','history','cards','battle','fk'] }
       olnews/x10news → 首页轮播不再显示资讯屏
       history        → 首页「三国史料学习」入口
       cards          → 「游戏牌种类」入口
       battle / fk    → 「轻量对战」「新月杀」入口
     皮肤图（各库 sk 目录）不随子体分发时，装配期会把每条武将的 sk 置空、保留 skn 的名称，
     详情页自动降级成「只有皮肤名、没有图」的列表。 */
  let LITE = null;
  let V = { id: DEFAULT_VERSION, short: 'OL', label: '三国杀OL', source: '' };
  let G = [], GLIST = [], PACKS = [], LEVELS = [], __NW_SET = null;
  /* newOnly：「最新更新」视图（2026-11-10）。**按当前服务器（库）**取最近入库的 10 位武将，
     它是势力行里「全部」之后的第一项（层级排在魏之前），与势力/包/品质互斥 —— 见 filtered()。 */
  const state = { kingdom: 'all', pack: null, sub: null, role: null, level: null, fut: false, q: '', scope: 'all', newOnly: false };
  /* 搜索范围：'all' = 四版一起搜（默认），否则只搜指定版本（复用顶部版本 tab 表达）。
     同名跨版折叠：默认只出一张代表卡，其余版本折成「另有 N 版」，GRP_OPEN 记录已点开的名字。 */
  const GRP_OPEN = new Set();
  let SS = null;             // 上一次搜索的统计 {raw, byVer, weak}，供计数栏说明用
  let daily = null;          // {v,id,n,t}
  let currentDetail = null;  // 当前详情 {v,id}
  let sheetTab = null;       // 详情页「归属 Tab」：在这个 Tab 里点开的武将；离开它先挂起、回来原样恢复
  let sheetScroll = 0;       // 挂起前的滚动位置，恢复时还原
  const $ = (id) => document.getElementById(id);

  /* ============ 工具 ============ */
  function fetchJSON(url) {
    return fetch(url, { cache: 'no-cache' }).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
      return r.json();
    });
  }
  function setStatus(text) {
    const el = $('status');
    if (!text) { el.hidden = true; return; }
    $('statusText').textContent = text;
    el.hidden = false;
  }
  let toastTimer = null;
  function toast(text) {
    const el = $('toast');
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 1900);
  }
  function safeGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function safeSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 忽略 */ } }

  /* ============ 本地账号服务接入（services/localAuth.js） ============
   * 账号数据隔离：登录后收藏/历史/心得落到 "<键>@<userId>" 命名空间，
   * 游客态用原键，切换账号时仅需换作用域即可，互不串号。 */
  const LAS = () => window.LocalAuthService;                 // 服务实例（可能未加载）
  const sk = (base) => (LAS() ? LAS().scopeKey(base) : base); // 作用域键名解析

  /* ============ 触觉反馈（支持的设备静默震动，up/003 二.1） ============ */
  function tapFeel(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* 忽略 */ } }

  /* ============ 手势监听 Hook（up/003 四.1）
   * 封装 TouchStart/Move/End 判定拖拽位移：内置轴锁定（先滑出 lockPx 即锁定 x/y 轴），
   * onMove 里可按 axis 与业务条件 preventDefault；onEnd 返回位移/时长/是否快扫。
   * 返回解绑函数。对应 React 生态 useGesture Hook 的原生实现。 ============ */
  function onGesture(el, { onMove, onEnd, lockPx = 12 } = {}) {
    let sx = 0, sy = 0, st = 0, axis = null, id = null;
    const find = (e) => [...e.changedTouches].find((x) => x.identifier === id);
    function ts(e) {
      if (id !== null) return;
      const t = e.changedTouches[0];
      sx = t.clientX; sy = t.clientY; st = Date.now(); axis = null; id = t.identifier;
    }
    function tm(e) {
      if (id === null) return;
      const t = find(e);
      if (!t) return;
      const dx = t.clientX - sx, dy = t.clientY - sy;
      if (!axis) {
        if (Math.abs(dx) < lockPx && Math.abs(dy) < lockPx) return;
        axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      }
      if (onMove) onMove({ dx, dy, axis, ev: e });
    }
    function te(e) {
      if (id === null) return;
      const t = find(e);
      if (!t) return;
      const dx = t.clientX - sx, dy = t.clientY - sy, dt = Date.now() - st;
      const ax = axis; axis = null; id = null;
      if (onEnd) onEnd({ dx, dy, dt, axis: ax, fast: dt < 240 });
    }
    el.addEventListener('touchstart', ts, { passive: true });
    el.addEventListener('touchmove', tm, { passive: false });
    el.addEventListener('touchend', te, { passive: true });
    el.addEventListener('touchcancel', te, { passive: true });
    return () => {
      el.removeEventListener('touchstart', ts);
      el.removeEventListener('touchmove', tm);
      el.removeEventListener('touchend', te);
      el.removeEventListener('touchcancel', te);
    };
  }

  /* ============ 拼音工具：从武将 id 尾段取全拼（yj_caozhi→caozhi / SPguanyu→guanyu） ============ */
  function pyTail(id) {
    // 同名武将第二版 id 形如 sgs_zhangyi_2，需先剥掉尾部数字段，否则索引条会多出一个 "2" 组排最前
    const segs = String(id).replace(/_\d+$/, '').split('_');
    let tail = (segs.pop() || '').replace(/^sp/i, '').toLowerCase();
    if ((!tail || !/^[a-z]/.test(tail)) && segs.length) tail = segs.pop() || tail;  // 兜底：尾段为空/非字母则回退上一段
    return tail;
  }
  function isSubseq(q, s) {  // 缩写子序列匹配：'yx' ⊂ 'yangxiu'
    let i = 0;
    for (let j = 0; j < s.length && i < q.length; j++) if (s[j] === q[i]) i++;
    return i === q.length;
  }

  /* ============ 虚拟列表状态（vgrid：仅视口内卡片挂 DOM，up/003 一.1） ============ */
  const VG = { gap: 11, cols: 3, colW: 0, rowH: 0, pt: 0, pb: 0, items: [], raf: 0, lastKey: '',
    nodes: null, itemsRef: null, ldT: 0, lastColW: 0 };   // nodes: 复用中的卡片 DOM；ldT: 兜底显影定时器；lastColW: 上一次列宽（变了要重建）
  let PYINI = new Map();  // id → 首字母（大写）
  let AZ = [];            // 数据中出现的首字母（有序）
  let HAS_ORD = false;    // 数据是否带游戏内序号 ord（带 = 按游戏顺序排 + 右侧条走分组跳转）
  let pyTipT = null, favBT = null;
  let SIDX = null, SIDX_P = null;  // 跨版本搜索索引（懒加载，gzip 约 78KB）
  /* 「最新更新」：RECENT 是按库分组的条目表 { sgsol:[…], msgs:[…], … }，每库最多 10 位。
     加载一次即常驻；失败留在 null，那一行筛选不出现，下次进英雄页再试。 */
  let RECENT = null, RECENT_META = null, RECENT_P = null;

  /* 条目所属版本：搜索索引条目带 v，浏览态完整数据没有 → 回落到当前版本 */
  const itemVer = (g) => g._v || g.v || V.id;

  /* 立绘 / 头像 URL。**数据里写了 img/av 字段时优先用它**：
     同一张图被别的库复用时（国际服 535 位复用现有四库立绘，文件仍在源库目录下），
     按「同版目录 + 同 id」的约定拼会得到 images/gjf/il/gjf_xxx.webp → 404。
     没写字段才按约定拼（四版内置数据都符合该约定，行为不变）。 */
  const picUrl = (rec, ver, id, kind, field) => {
    const v = ver || itemVer(rec);
    const i = id || (rec && rec.id);
    return (rec && rec[field]) ? imgV(rec[field], v) : assetPath(v, kind, i);
  };
  const recIl = (rec, ver, id) => picUrl(rec, ver, id, 'il', 'img');
  const recAv = (rec, ver, id) => picUrl(rec, ver, id, 'av', 'av');

  /* ============ 跨版本详情数据（点开他版武将时按需拉取并缓存） ============
     搜索结果点卡不再切换版本 Tab，而是直接把那位武将的详情读出来，
     所以这里单独存一份「版本 → generals」，与当前浏览版本 G 互不干扰。 */
  const VER_DATA = {};       // 版本 → generals（只缓存被点开过的版本）
  function generalsOf(v) { return v === V.id ? G : (VER_DATA[v] || null); }
  async function ensureVersionData(v) {
    if (v === V.id) return G;
    if (VER_DATA[v]) return VER_DATA[v];
    const r = await fetch(vq(dataUrl(v)));
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const gs = ((await r.json()).generals) || [];
    gs.forEach((g) => { g._v = v; });   // 标记来源版本：立绘 / 头像 / 包圆标按它取
    VER_DATA[v] = gs;
    return gs;
  }
  /* 当前详情条目：跟随 currentDetail.v，不再假定它属于当前浏览版本 */
  function detailHero() {
    if (!currentDetail) return null;
    const gs = generalsOf(currentDetail.v);
    return gs ? (gs.find((x) => x.id === currentDetail.id) || null) : null;
  }

  /* ============ 弱网判断（仅 Wi-Fi 加载高清资源用） ============ */
  function netWeak() {
    if (safeGet(WIFI_KEY) !== '1') return false;
    const c = navigator.connection || {};
    if (c.saveData) return true;
    const t = String(c.effectiveType || '').toLowerCase();
    return t.includes('2g') || t.includes('3g');
  }
  /* ============ 历史查阅（按账号隔离：sk(HIST_KEY)） ============ */
  function history() {
    try { return JSON.parse(safeGet(sk(HIST_KEY)) || '[]'); } catch (e) { return []; }
  }
  function pushHistory(g, v) {
    if (!g) return;
    const ver = v || V.id;
    let list = history().filter((h) => !(h.v === ver && h.id === g.id));
    list.unshift({ v: ver, id: g.id, n: g.n, t: g.t || '' });
    safeSet(sk(HIST_KEY), JSON.stringify(list.slice(0, HIST_MAX)));
  }

  /* ============ 轻量版（子体）功能裁剪 ============
     只在 data/index.json 顶层带 lite 字段时执行；本体（全量版）不带这个字段，
     applyLiteProfile 一次都不会被调用，界面与裁剪前逐字一致。
     判据统一用 index.json 的 lite.hide 列表，避免前端散落一堆版本判断。 */
  function applyLiteProfile(cfg) {
    const hide = new Set(cfg.hide || []);
    const $id = (x) => document.getElementById(x);

    /* cards / battle / fk 三档裁剪自 2026-11-24 起不再需要：三块内容已从本体彻底移除，
       任何版本都没有这些卡片了（旧 index.json 的 hide 列表里若还留着，直接忽略即可）。 */
    /* 用 remove() 而不是 hidden=true：这张卡是 .mods 栅格的最后一个子节点，
       留着它（display:none）会让「最后一张可见卡」不算 last-child，
       CSS 的「奇数张时最后一张拉满整行」就失效，右下角会空出一格。 */
    if (hide.has('history') && $id('modHistory')) $id('modHistory').remove();

    /* 资讯屏：data/ol_news 与 data/x10_news 不随子体分发 → 轮播只剩「每日武将」一屏。
       只支持整组一起砍（只砍其中一个会让圆点索引与 slide 顺序错位）。 */
    if (hide.has('olnews') || hide.has('x10news')) {
      ['newsCard', 'news10Card'].forEach((id) => {
        const n = $id(id);
        if (n) n.remove();
      });
      BX.n = 1;
      BX.i = 0;
      const box = $id('bannerBox');
      if (box) box.style.setProperty('--bx-n', '1');
      const tr = $id('bxTrack');
      if (tr) tr.style.transform = 'translateX(0)';
      const dots = $id('bxDots');
      if (dots) dots.hidden = true;          // 单屏不需要圆点
    }
  }

  /* ============ 萌娘百科（WIKI 桥接 · 2026-11-26） ============
     形态与武将图鉴同构：外面是卡面墙（.card：势力条 + 立绘 + 竖排名 + 体力勾玉），
     点卡片才进详情弹窗。
     ★ 2026-11-25 用户定稿：弹窗里**不再放**「图鉴 / 百科」分段。
       两边的入口就是底栏那两个 Tab：图鉴(武将) 是我对游戏的展示，百科叠在它后面，
       各自点各自的卡、开各自的详情，一个弹窗只服务这一侧。
     数据：moegirl/tools/mg_fetch.py 抓 mzh.moegirl.org.cn → moegirl/data/<武将>.json
           列表只读 moegirl/data/index.json（轻量索引），单个武将的完整数据点开才拉。
     渲染：moegirl/mg.js（window.MG，embed 模式）  样式：moegirl/mg.css
     范围：只接测试版；app / 轻量版 / 线上不含这段代码。
     版权：萌娘百科 CC BY-NC-SA 3.0 CN —— 面板必须保留署名与原文链接，且不得商用。 */
  const MG_BASE = CDN + 'moegirl/';
  let wikiList = null;          // index.json 缓存（已抓下来的武将，列表只拉这一份）
  let wikiCat = null;           // catalog.json 缓存（萌娘导航表：13 个系列 → 势力 → 武将）
  let wikiInited = false;
  let wikiName = '';            // 当前详情打开的百科武将
  /* 百科页的筛选态：与武将页同一个 state 形态，但只有「势力」和「男/女」两组。
     性别挂在势力行末尾（同武将页 KINGDOMS 的 male/female 约定），不另开一行 ——
     百科一共就两三个势力，再分两行会把卡墙挤下去半屏。 */
  let wikiStat = { k: 'all', q: '' };
  let wikiSig = '';             // 上次画出来的「筛选态签名」，用来跳过无意义的重建
  let wikiOpen = {};            // 展开了哪几个系列（索引 → 1）；搜索态不用
  let wikiOpenInit = false;     // 是否已经做过「默认展开第一组」

  /* 导航表里的势力字 → 色板键。晋/神/冥/魔 有专色，群晋/君/野/西/双势力/特殊 归到群色。 */
  const WKC = {
    '魏': 'wei', '蜀': 'shu', '吴': 'wu', '群': 'qun',
    '神': 'god', '晋': 'jin', '冥': 'ming', '魔': 'mo'
  };
  /* 导航表的武将 → data/<武将>.json 的对应键：页面名去掉命名空间前缀 */
  const catKey = (x) => String((x && (x.t || x.n)) || '').replace(/^三国杀[:：]/, '').trim();
  /* 已抓下来的武将，按 catKey 建索引 */
  function wikiMap() {
    const m = {};
    (wikiList || []).forEach((w) => { m[String(w.n || '').trim()] = w; });
    return m;
  }

  function initWiki() {
    const box = $('wgrid');
    if (!wikiInited) {
      wikiInited = true;
      pageHeader({
        mount: 'wikiHead', title: '萌娘百科',
        subtitle: '社区考据 · 补官方未收录',
        actionLabel: LITE ? null : '获取武将表',   // 子体无 serve.py，见 initFks 注释
        onAction: importWiki
      });
      box.addEventListener('click', (e) => {
        const h = e.target.closest('.wcat-h');
        if (h) { toggleWikiCat(+h.dataset.gi); return; }
        const c = e.target.closest('.card[data-w]');
        if (c) openWiki(c.dataset.w);
      });
      box.addEventListener('keydown', (e) => {
        const c = e.target.closest('.card[data-w]');
        if (c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openWiki(c.dataset.w); }
      });
      initWikiPanelBind();        // 面板内链委托（只绑一次）

      /* 势力 / 性别筛选（一级分类，单选，与武将页同一套 .kg 玻璃样式） */
      $('wkingdoms').addEventListener('click', (e) => {
        const b = e.target.closest('[data-k]');
        if (!b) return;
        wikiStat.k = b.dataset.k;
        paintWikiList();
      });
      /* 搜索：只搜得到名字与页面标题（技能名在各自的 JSON 里，列表阶段不下载）。
         120ms 防抖 —— 卡墙重绘会重建 img，打一个字重建一次会闪。 */
      let qT = 0;
      $('wq').addEventListener('input', (e) => {
        const v = e.target.value;
        clearTimeout(qT);
        qT = setTimeout(() => { wikiStat.q = v; paintWikiList(); }, 120);
      });
      $('wclearBtn').addEventListener('click', () => {
        wikiStat = { k: 'all', q: '' };
        $('wq').value = '';
        paintWikiList();
      });
    }
    if (wikiList) { paintWikiList(); return; }
    box.innerHTML = '<div class="empty">正在载入…</div>';
    /* 两份数据并行拉：index.json = 已经抓下来的武将，catalog.json = 萌娘导航表的
       13 个系列分组（由 tools/mg_catalog.py 产出）。catalog 挂了就退回平铺，不影响看图。 */
    Promise.all([
      fetch(MG_BASE + 'data/index.json', { cache: 'no-cache' })
        .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }),
      fetch(MG_BASE + 'data/catalog.json', { cache: 'no-cache' })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)
    ]).then(([list, cat]) => {
      wikiList = list || [];
      wikiCat = cat && cat.groups && cat.groups.length ? cat : null;
      paintWikiList();
    }).catch(() => {
      box.innerHTML = '<div class="empty">百科索引载入失败<br><small>检查 moegirl/data/index.json 是否存在</small></div>';
    });
  }

  /* 过滤：势力 / 性别 / 关键字，三者是「与」关系 */
  function wikiFiltered() {
    const k = wikiStat.k;
    const q = (wikiStat.q || '').trim().toLowerCase();
    return (wikiList || []).filter((w) => {
      /* 「男&女」这种双性别武将两边都要出（有 3 位），所以用包含判断而不是相等 */
      if (k === 'male' && String(w.sex || '').indexOf('男') < 0) return false;
      if (k === 'female' && String(w.sex || '').indexOf('女') < 0) return false;
      if (k !== 'all' && k !== 'male' && k !== 'female' && w.kk !== k) return false;
      if (!q) return true;
      return (w.n + ' ' + (w.title || '')).toLowerCase().indexOf(q) >= 0;
    });
  }

  /* 势力行：全部 → 有数据的势力（按 KINGDOMS 顺序）→ 男 / 女。
     势力只渲染「这一版真的有人」的，避免出现点了必定空的死键；
     男 / 女 恒定出现（现在四位都是男，女将以后才抓），点了没结果就给明确空态。 */
  function paintWikiKg() {
    const list = wikiList || [];
    const have = {};
    list.forEach((w) => { have[w.kk] = (have[w.kk] || 0) + 1; });
    const sexN = { male: 0, female: 0 };
    list.forEach((w) => {
      const sx = String(w.sex || '');
      if (sx.indexOf('男') >= 0) sexN.male++;
      if (sx.indexOf('女') >= 0) sexN.female++;
    });
    const kgHTML = (k, label) => {
      const on = wikiStat.k === k;
      const dot = KC[k] ? '<i class="dot" style="background:' + KC[k] + '"></i>' : '';
      return '<button class="kg k-' + k + (on ? ' active' : '') + '" data-k="' + k +
        '" aria-pressed="' + on + '">' + dot + label + '</button>';
    };
    let html = kgHTML('all', '全部');
    KINGDOMS.forEach((x) => {
      if (SEX_KEYS[x.k] || !have[x.k]) return;
      html += kgHTML(x.k, x.label);
    });
    html += kgHTML('male', '男') + kgHTML('female', '女');
    const row = $('wkingdoms');
    row.innerHTML = html;
    markRowScroll(row);          // 行尾渐隐：还有没露出来的分类时给提示
  }

  /* 某个系列里「已收录」了几位（按页面名去重 —— 同一人可能同时出现在标准版和火包）。
     传 kf 时按当前筛选收窄：势力看 navbox 的势力行，性别看数据里的 sex。 */
  function wikiCatHave(g, kf) {
    const map = wikiMap();
    const f = kf === undefined ? wikiStat.k : kf;
    const sexF = SEX_KEYS[f] ? f : '';
    const seen = {};
    let n = 0;
    /* ★ 势力判定用**武将数据自己的 kk**，不用导航表的行势力。
       两套口径本来就会不一致：神关羽在导航表的「神」行，但数据里势力仍是「蜀」；
       SP 关羽在「魏」行，势力也还是「蜀」。
       按行判 → 筛「吴」时吴行里的孙尚香（数据是蜀）会混进来，而真正在「神」行里的
       神吕蒙（数据是吴）反而被整行跳掉。按 w.kk 判，筛选结果才和顶部计数一致。 */
    (g.rows || []).forEach((r) => {
      (r.segs || []).forEach((s) => (s.ns || []).forEach((x) => {
        const k = catKey(x), w = map[k];
        if (!w || seen[k]) return;
        if (!sexF && f !== 'all' && w.kk !== f) return;
        if (sexF && String(w.sex || '').indexOf(sexF === 'female' ? '女' : '男') < 0) return;
        seen[k] = 1;
        n++;
      }));
    });
    return n;
  }

  /* 分母（这个系列一共几位，**按页面名去重**）。
     不能用 catalog 的 g.n —— 那是「记录数」，同一人会在标准版和火包里各算一次
     （诸葛亮同时属于标准版和火包），拿它当分母会出现「82 / 96」这种像没抓完的错觉。
     势力筛选能算准；性别筛选算不准 —— catalog 是导航表，没有性别字段。 */
  function wikiCatTotal(g, kf) {
    const f = kf === undefined ? wikiStat.k : kf;
    if (SEX_KEYS[f]) return g.n || 0;          // 性别筛选：分母退回记录数，只作参考
    const map = wikiMap();
    const seen = {};
    let n = 0;
    (g.rows || []).forEach((r) => (r.segs || []).forEach((s) => (s.ns || []).forEach((x) => {
      const k = catKey(x);
      if (!k || seen[k]) return;
      // 势力：看数据里的 kk（与 wikiCatHave / wikiFiltered 同一口径）
      /* eslint-disable no-unused-expressions */
      if (f !== 'all') {
        const w = map[k];
        if (!w || w.kk !== f) return;
      }
      seen[k] = 1;
      n++;
    })));
    return n;
  }

  /* 展开后的一组：势力 → 段（标准版 / 神话再临·风 …）→ 卡片。
     段名只在「这一段里有已收录武将」时才出，否则满屏空标题。 */
  function wikiCatBody(gi) {
    const g = (wikiCat.groups || [])[gi];
    if (!g) return '';
    const map = wikiMap();
    const kf = wikiStat.k;
    const sexF = SEX_KEYS[kf] ? kf : '';
    let html = '';
    (g.rows || []).forEach((r) => {
      const kk = WKC[r.k] || 'qun';
      const rows = [];
      (r.segs || []).forEach((s) => {
        const items = [];
        (s.ns || []).forEach((x) => {
          const w = map[catKey(x)];
          if (!w) return;
          // 势力按武将数据判（见 wikiCatHave 里的说明），不按导航表的行
          if (!sexF && kf !== 'all' && w.kk !== kf) return;
          if (sexF && String(w.sex || '').indexOf(sexF === 'female' ? '女' : '男') < 0) return;
          if (items.indexOf(w) < 0) items.push(w);
        });
        if (items.length) rows.push({ t: s.t || '', items: items });
      });
      if (!rows.length) return;
      html += '<h4 class="wcat-k k-' + kk + '"><i></i>' + esc(r.k || '') + '</h4>';
      rows.forEach((s) => {
        if (s.t) html += '<div class="wcat-s">' + esc(s.t) + '</div>';
        html += '<div class="wcat-g">' + s.items.map(wikiCard).join('') + '</div>';
      });
    });
    return html || '<div class="empty">这个系列还没有收录武将' +
      '<br><small>跑 moegirl/tools/mg_fetch.py 抓下来就会出现在这里</small></div>';
  }

  /* 展开 / 收起：只改这一组的 DOM，不重建整面墙（重建会让别组的立绘重新解码、闪一下） */
  function toggleWikiCat(i) {
    const g = (wikiCat.groups || [])[i];
    if (!g || wikiCatTotal(g) <= 0) return;   // 当前筛选下这组本来就是 0 人，不给展开
    const sec = $('wgrid').querySelector('.wcat[data-i="' + i + '"]');
    if (!sec) return;
    const btn = sec.querySelector('.wcat-h');
    const bx = sec.querySelector('.wcat-b');
    const open = !wikiOpen[i];
    if (open) wikiOpen[i] = 1; else delete wikiOpen[i];
    btn.setAttribute('aria-expanded', String(open));
    bx.hidden = !open;
    bx.innerHTML = open ? wikiCatBody(i) : '';
    wikiSig = '';            // 下次筛选 / 切页时按新状态重建
  }

  /* 全站口径（去重）：catalog 一共列了多少位、我们抓到了多少位。
     分组头用的是「本组记录数」，同一人会在标准版和火包里各出现一次，所以两边数字不同。 */
  function wikiCatUniq() {
    const map = wikiMap();
    const all = {}, have = {};
    (wikiCat.groups || []).forEach((g) => (g.rows || []).forEach((r) => (r.segs || []).forEach((s) => (s.ns || []).forEach((x) => {
      const k = catKey(x);
      if (!k) return;
      all[k] = 1;
      if (map[k]) have[k] = 1;
    }))));
    return { have: Object.keys(have).length, total: Object.keys(all).length };
  }

  function paintWikiList() {
    if (!wikiList) return;
    paintWikiKg();
    const q = (wikiStat.q || '').trim();
    const dirty = wikiStat.k !== 'all' || q;
    const box = $('wgrid');
    $('wclearBtn').hidden = !dirty;

    /* 搜索态 / 没有 catalog → 平铺。搜出来的东西跨系列，分组反而更难找。 */
    if (q || !wikiCat) {
      const hit = wikiFiltered();
      $('wcount').textContent = dirty ? (hit.length + ' / ' + wikiList.length + ' 位') : ('共 ' + wikiList.length + ' 位');
      const sig = 'flat|' + wikiStat.k + '|' + q + '|' + wikiList.length;
      if (sig === wikiSig && box.childElementCount) return;
      wikiSig = sig;
      box.className = 'wgrid is-flat';
      box.innerHTML = hit.length
        ? hit.map(wikiCard).join('')
        : '<div class="empty">没有符合条件的武将' +
          (wikiStat.k === 'female' ? '<br><small>目前接入的百科里还没有女将</small>' : '') + '</div>';
      return;
    }

    /* 分组态：照萌娘「武将牌」导航表的 13 个系列，顺序、势力、段名全都照抄。
       默认只展开「第一个有内容」的那组，其余收着 —— 820 多位全铺开既卡又找不到人。 */
    const groups = wikiCat.groups || [];
    if (!wikiOpenInit) {
      wikiOpenInit = true;
      for (let i = 0; i < groups.length; i++) {
        if (wikiCatHave(groups[i])) { wikiOpen[i] = 1; break; }
      }
    }
    let haveAll = 0, total = 0;
    groups.forEach((g) => { haveAll += wikiCatHave(g); total += wikiCatTotal(g); });
    const kLabel = (KINGDOMS.filter((x) => x.k === wikiStat.k)[0] || {}).label || '';
    if (wikiStat.k === 'all') {
      const u = wikiCatUniq();
      $('wcount').textContent = '已收录 ' + u.have + ' / ' + u.total + ' 位 · ' + groups.length + ' 个系列';
    } else {
      $('wcount').textContent = kLabel + ' · 已收录 ' + haveAll + ' / ' + total + ' 位 · ' + groups.length + ' 个系列';
    }

    const sig = 'cat|' + wikiStat.k + '|' + wikiList.length + '|' + Object.keys(wikiOpen).sort().join(',');
    if (sig === wikiSig && box.childElementCount) return;
    wikiSig = sig;
    box.className = 'wgrid';

    let html = '';
    groups.forEach((g, i) => {
      const have = wikiCatHave(g), tot = wikiCatTotal(g);
      const open = !!wikiOpen[i] && tot > 0;
      html += '<section class="wcat' + (have ? '' : (tot ? ' is-empty' : ' is-none')) + '" data-i="' + i + '">' +
        '<button class="wcat-h" type="button" data-gi="' + i + '" aria-expanded="' + open + '">' +
          '<i class="wcat-ar" aria-hidden="true"></i>' +
          '<span class="wcat-n">' + esc(g.g) + '</span>' +
          '<span class="wcat-c' + (have ? ' has' : '') + '">' +
            (tot ? ((have || '—') + ' / ' + tot) : '—') + '</span>' +
        '</button>' +
        '<div class="wcat-b"' + (open ? '' : ' hidden') + '>' +
          (open ? wikiCatBody(i) : '') + '</div>' +
      '</section>';
    });
    box.innerHTML = html;
  }

  /* 卡面：结构与 cardInner 一致（势力条 / 立绘 / 竖排名 / 体力勾玉）。
     萌娘页没有扩展包、品质、新武将标记，所以不挂 .vtag / .newdot。 */
  function wikiCard(w) {
    const nm = String(w.n || '');
    /* 折列规则必须与 fnameFit 一致：**一列是一个 <b>**，靠 writing-mode 竖排。
       之前把每个字拆成独立 <b>，在 .fn 的 flex 主轴下顺序会反过来（关羽显示成「羽关」），
       而且条宽被撑成两列。这里 4 字以内一律单列，超了才折两列。 */
    const cols = (() => {
      if (nm.length <= 4) return [nm];
      const per = Math.ceil(nm.length / 2);
      const out = [];
      for (let i = 0; i < nm.length; i += per) out.push(nm.slice(i, i + per));
      return out;
    })();
    const hp = Number(w.hp) || 0;
    const hpHTML = !hp ? '' : (hp <= 8
      ? '<span class="fhp">' + '<i></i>'.repeat(hp) + '</span>'
      : '<span class="fhp fhp-num">' + hp + '</span>');
    /* 卡图统一用本地标将立绘（moegirl/tools/mg_fill_art.py 回填的 images/…），
       和武将图鉴的卡面同一套图，风格不再一边是整张卡牌、一边是纯立绘。
       数据里若还是萌娘外链（还没回填的武将），照旧加 no-referrer 绕过防盗链。 */
    const art = w.art
      ? '<img src="' + esc(w.art) + '" alt="' + esc(nm) + '" referrerpolicy="no-referrer"' +
        ' onload="this.closest(\'.card\').classList.add(\'imgld\')"' +
        ' onerror="this.replaceWith(Object.assign(document.createElement(\'span\'),' +
        '{className:\'ph-empty\',textContent:\'' + esc(nm.slice(0, 1)) + '\'}))">'
      : '<span class="ph-empty">' + esc(nm.slice(0, 1)) + '</span>';
    return '<article class="card" data-w="' + esc(nm) + '" role="button" tabindex="0">' +
      '<div class="ph" style="--fk:' + (KC[w.kk] || KC.qun) + ';--fk-rgb:' + (KC_RGB[w.kk] || KC_RGB.qun) + '">' +
        '<div class="fbar">' +
          '<span class="fk">' + esc(w.k || '') + '</span>' +
          '<span class="fn">' + cols.map((c) => '<b class="fc">' + esc(c) + '</b>').join('') + '</span>' +
          hpHTML +
        '</div>' +
        '<div class="pimg">' + art + '</div>' +
      '</div></article>';
  }

  /* 点卡片 → 复用弹窗（.sheet 自己带 blur(26px) 磨砂）。
     弹窗里只有百科这一侧：切到图鉴请用底栏的「武将」Tab。 */
  function openWiki(name) {
    if (!(wikiList || []).some((x) => x.n === name)) return;
    wikiName = name;
    currentDetail = null;                       // 百科侧没有「当前武将」，收藏/分享不参与
    sheetTab = 'wiki';
    sheetScroll = 0;
    $('sheetBody').innerHTML = '<div id="wikiBody"></div>';
    $('sheet').hidden = false;
    $('mask').hidden = false;
    document.body.classList.add('sheet-open');
    $('sheet').scrollTop = 0;
    document.body.style.overflow = 'hidden';
    document.querySelector('.d-actions').hidden = true;
    mountWikiPanel();
  }

  function mountWikiPanel() {
    const host = $('wikiBody');
    if (!host) return;
    if (typeof MG !== 'function') { host.innerHTML = '<div class="empty">百科模块未加载</div>'; return; }
    /* 每次新开一个实例：MG 的 DOM 是整体重建的，复用旧实例反而要处理 $ 缓存与事件重绑，
       这里数据量很小，重建更稳。 */
    const mg = new MG(host, {
      base: MG_BASE,
      embed: true,
      onHero(n) { if ((wikiList || []).some((x) => x.n === n)) switchWiki(n); }
    });
    mg.load(wikiName);
  }

  /* 面板内点武将名 → 换成那位武将的百科（不再跨去图鉴侧） */
  function switchWiki(name) {
    if (!(wikiList || []).some((x) => x.n === name)) return;
    wikiName = name;
    const box = $('wikiBody');
    if (!box) return;
    box.innerHTML = '';
    mountWikiPanel();
    $('sheet').scrollTop = 0;
  }

  /* 面板正文里的内链：委托在 sheetBody 上（只绑一次） */
  function initWikiPanelBind() {
    $('sheetBody').addEventListener('click', (e) => {
      const a = e.target.closest('#wikiBody a[data-t]');
      if (!a) return;
      const n = a.getAttribute('data-t');
      if ((wikiList || []).some((x) => x.n === n)) { e.preventDefault(); switchWiki(n); }
    });
  }

  /* ============ 一键导入（测试版专用 · 2026-11-30） ============
     用户诉求：别每次都找 AI 跑脚本，「我自己点一下就导进来，导了什么给我弹窗说清楚」。
     两个入口，都靠本地服务（serve.py）跑脚本，页面只负责点、等、看结果：
       新月集头「导入武将表」→ POST api/fks/import
            跑 v2/build_fks_data.py --target ui（读 FreeKill-数据包/武将数据表 的 17 个 xlsx）
            → v2/build_fks_images.py --target ui（补新将立绘、给缺图标占位）
       萌娘百科头「获取武将表」→ POST api/mg/import
            抓 moegirl「三国杀」页底部的武将牌导航表 → 与 data/index.json 比对
            → 只抓这次新出现的武将页面（一次最多 30 位，源站限流）→ 重建索引
     file:// 打开时没有服务，按钮直接提示「先启动图鉴」。 */
  const IMPORTING = { fks: false, mg: false };
  let impBound = false;

  function closeImport() {
    $('imask').hidden = true;
    $('imodal').hidden = true;
    document.body.style.overflow = '';
  }
  function openImport(title, html) {
    if (!impBound) {
      impBound = true;
      ['imask', 'iclose', 'iok'].forEach((id) => {
        const el = $(id);
        if (el) el.addEventListener('click', closeImport);
      });
    }
    $('ititle').textContent = title;
    $('ibody').innerHTML = html;
    $('imask').hidden = false;
    $('imodal').hidden = false;
    document.body.style.overflow = 'hidden';
  }
  function impChips(names, cls, max) {
    const list = names || [];
    const cap = max || 80;
    const shown = list.slice(0, cap);
    return '<div class="im-chips">' +
      shown.map((n) => '<span' + (cls ? ' class="' + cls + '"' : '') + '>' + esc(n) + '</span>').join('') +
      (list.length > shown.length ? '<span>…还有 ' + (list.length - shown.length) + ' 位</span>' : '') +
      '</div>';
  }
  function impKv(pairs) {
    return '<div class="im-kv">' + pairs.map((p) =>
      '<i>' + esc(p[0]) + ' <b>' + esc(String(p[1])) + '</b></i>').join('') + '</div>';
  }

  function fksResultHtml(d) {
    const r = d.report || {};
    const added = (r.added || []).map((x) => x.n);
    const gone = (r.removed || []).map((x) => x.n);
    let h = '<div class="im-num"><b>' + esc(r.before) + ' → ' + esc(r.after) + '</b><span>位武将</span></div>';
    h += impKv([
      ['新增', added.length], ['删除', gone.length],
      ['内容更新', (r.changed || []).length],
      ['位置重排', (r.moved || []).length],
      ['源包无立绘', r.noart == null ? '—' : r.noart],
      ['耗时', (d.seconds != null ? d.seconds : '?') + ' 秒']
    ]);
    h += '<div class="im-sec">新增武将（' + added.length + '）</div>' +
      (added.length ? impChips(added) : '<p class="im-note">这一版没有新增武将，只是把表里的字段更新同步了。</p>');
    if (gone.length) h += '<div class="im-sec">表里已删除（' + gone.length + '）</div>' + impChips(gone, null, 40);
    h += '<p class="im-note">数据源：<b>FreeKill-数据包/武将数据表</b> 的 17 个分类表 · 写入 sgs-heroes-ui' +
      (r.at ? ' · ' + esc(r.at) : '') + '<br>「位置重排」只是新将插进包里后，后面武将的包内序号顺延，技能与台词没有变。</p>';
    return h;
  }

  function mgResultHtml(d) {
    let h = '<div class="im-num"><b>' + esc(d.catalog) + '</b><span>页 · 萌娘武将表目录</span></div>';
    h += impKv([
      ['目录新增', (d.catalog_added || []).length],
      ['已收录', esc(d.have_before) + ' → ' + esc(d.have_after)],
      ['本次抓取', (d.fetched || []).length],
      ['抓取失败', (d.failed || []).length],
      ['仍待收录', d.pending == null ? '—' : d.pending],
      ['耗时', (d.seconds != null ? d.seconds : '?') + ' 秒']
    ]);
    if ((d.catalog_added || []).length) {
      h += '<div class="im-sec">武将表这次新出现（' + d.catalog_added.length + '）</div>' + impChips(d.catalog_added);
    }
    h += '<div class="im-sec">本次写入（' + (d.fetched || []).length + '）</div>' +
      ((d.fetched || []).length ? impChips(d.fetched) : '<p class="im-note">目录里没有新页面，无需抓取。</p>');
    if ((d.failed || []).length) {
      h += '<div class="im-sec">抓取失败（' + d.failed.length + '）</div>' + impChips(d.failed, 'im-fail');
    }
    if ((d.manual || []).length) {
      h += '<div class="im-sec">需手工处理（' + d.manual.length + '）</div>' + impChips(d.manual, 'im-fail') +
        '<p class="im-note">这类武将的百科页面名和名字不同（如「吕布/虎牢关」），要单独加一条别名映射。</p>';
    }
    h += '<p class="im-note">按「页面」计数：一张武将牌里常有界 / 谋 / 星几个版本，同属一页。' +
      '源站 mzh.moegirl.org.cn 限流，每位约 1~2 秒，一次最多 30 位' +
      (d.pending ? '，还剩 <b>' + d.pending + '</b> 位，再点一次继续' : '') + '。</p>';
    return h;
  }

  async function importFks() {
    if (IMPORTING.fks) return;
    if (location.protocol === 'file:') { toast('本地文件模式无法导入，请用「启动图鉴.bat」打开'); return; }
    const btn = document.querySelector('#fksHead .phead-btn');
    IMPORTING.fks = true;
    if (btn) { btn.disabled = true; btn.textContent = '导入中…'; }
    toast('正在读 17 个武将数据表，约半分钟…');
    try {
      const r = await fetch('api/fks/import', { method: 'POST' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.ok === false) throw new Error(d.error || ('HTTP ' + r.status));
      openImport('新月集 · 导入武将表', fksResultHtml(d));
      reloadFks();
    } catch (e) {
      toast('导入失败：' + e.message);
    } finally {
      IMPORTING.fks = false;
      if (btn) { btn.disabled = false; btn.textContent = '导入武将表'; }
    }
  }

  async function importWiki() {
    if (IMPORTING.mg) return;
    if (location.protocol === 'file:') { toast('本地文件模式无法获取，请用「启动图鉴.bat」打开'); return; }
    const btn = document.querySelector('#wikiHead .phead-btn');
    IMPORTING.mg = true;
    if (btn) { btn.disabled = true; btn.textContent = '获取中…'; }
    toast('正在抓萌娘武将表，并补抓新出现的武将…');
    try {
      const r = await fetch('api/mg/import', { method: 'POST' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.ok === false) throw new Error(d.error || ('HTTP ' + r.status));
      openImport('萌娘百科 · 获取武将表', mgResultHtml(d));
      reloadWiki();
    } catch (e) {
      toast('获取失败：' + e.message);
    } finally {
      IMPORTING.mg = false;
      if (btn) { btn.disabled = false; btn.textContent = '获取武将表'; }
    }
  }

  /* 导入后重建列表：把缓存全部作废，重新拉 characters.json / index.json，
     否则刷不刷新都还是导入前的 3636 位。 */
  function reloadFks() {
    FK.data = null; FK.p = null; FK.gens = []; FK.packs = [];
    FK.byId = null; FK.byPack = null; FK.sIdx = null;
    FK.open = {}; FK.page = {}; FK.err = '';
    VER_DATA.fks = null;
    initFks();
  }
  function reloadWiki() {
    wikiList = null; wikiCat = null; wikiSig = ''; wikiOpenInit = false; wikiOpen = {};
    initWiki();
  }

  /* ============ 新月集（fks · 独立第三面板 · 2026-11-25） ============
     它是 FreeKill（新月杀）的开源社区合集：3636 位 / 17 个分类包 / 3.8MB，
     数量是任何一个官方服的 5 倍。放在版本条里有两个后果：
       ① 版本条要排 7 个 chip，「新月集」常年被挤出可视区；
       ② 一切过去就是三千多张卡的墙，找一个人要滑很久 —— 用户说「看着比较累」。
     所以拆成独立页：列表按分类包折叠（只展开当前要看的那个包），包内分页 60 张。
     数据仍是 data/fks/characters.json，第一次进这页才拉；拉完写进 VER_DATA.fks，
     详情页 open(id,'fks') 直接复用同一份，不再下载第二遍。 */
  const FK = {
    inited: false, bound: false, data: null, p: null, gens: [], packs: [],
    pack: 'all', q: '', open: {}, page: {}, err: '',
    byId: null, byPack: null, sIdx: null      // 索引：id→条目 / 包→条目 / 搜索用扁平串
  };
  const FK_PAGE = 60;          // 包内 / 平铺一次铺多少张
  const FK_SEARCH_MAX = 120;   // 搜索结果最多画多少张，多的用「还有 N 位」提示

  function ensureFks() {
    if (FK.data) return Promise.resolve(FK.data);
    if (FK.p) return FK.p;
    FK.p = fetch(vq(dataUrl('fks')))
      .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then((d) => {
        const gs = d.generals || [];
        gs.forEach((g) => { g._v = 'fks'; });
        VER_DATA.fks = gs;                 // 详情页复用，避免二次拉 3.8MB
        FK.data = d; FK.gens = gs; FK.packs = d.packs || [];
        FK.byId = new Map(); FK.byPack = new Map(); FK.sIdx = [];
        FK.packs.forEach((p) => FK.byPack.set(p.id, []));
        gs.forEach((g) => {
          FK.byId.set(g.id, g);
          const arr = FK.byPack.get(g.p); if (arr) arr.push(g);
          /* 搜索串：名字 + 称号 + 技能名。技能描述太长（3000 多位全拼上去约 2MB），
             只搜技能名 —— 用户找的是「会奸雄的那个人」，不是某句描述。 */
          FK.sIdx.push({ g: g, s: ((g.n || '') + ' ' + (g.t || '') + ' ' +
            ((g.s || []).map((x) => x.name).join(' '))).toLowerCase() });
        });
        FK.sIdx.forEach((x) => { x.g._s = x.s; });   // 挂回条目，过滤时不必再建串
        return d;
      })
      .catch((e) => { FK.p = null; throw e; });
    return FK.p;
  }

  function initFks() {
    const box = $('fksGrid');
    if (!FK.inited) {
      FK.inited = true;
      pageHeader({
        mount: 'fksHead', title: '新月集',
        subtitle: 'FreeKill 社区合集 · 与官方服无关',
        // 轻量子体（线上 / 分享版）没有 serve.py，点这个按钮只会报「请先启动服务」——
        // 在子体里直接不渲染，避免线上出现点了没反应的低级体验。
        actionLabel: LITE ? null : '导入武将表',
        onAction: importFks
      });
      bindFks();
    }
    if (FK.data) { paintFks(); return; }
    box.innerHTML = '<div class="empty">正在载入新月集…<br><small>3636 位武将，首次进入需要下载约 3.8MB</small></div>';
    $('fksCount').textContent = '—';
    ensureFks().then(paintFks).catch((e) => {
      FK.err = e.message || '载入失败';
      box.innerHTML = '<div class="empty">新月集数据载入失败<br><small>' + esc(FK.err) + '</small></div>';
    });
  }

  /* 一次性事件绑定：包筛选 / 搜索 / 展开折叠 / 加载更多 / 点卡进详情 */
  function bindFks() {
    if (FK.bound) return;
    FK.bound = true;
    const grid = $('fksGrid');

    grid.addEventListener('click', (e) => {
      const h = e.target.closest('.wcat-h');
      if (h) {
        const id = h.closest('.wcat').dataset.p;
        if (FK.open[id]) delete FK.open[id]; else FK.open[id] = 1;
        paintFks();
        return;
      }
      const more = e.target.closest('[data-fkmore]');
      if (more) {
        const k = more.dataset.fkmore;                 // 'flat' 或包 id
        FK.page[k] = (FK.page[k] || 1) + 1;
        paintFks();
        return;
      }
      const c = e.target.closest('.card[data-fk]');
      if (c) fksOpen(c.dataset.fk);
    });
    grid.addEventListener('keydown', (e) => {
      const c = e.target.closest('.card[data-fk]');
      if (c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); fksOpen(c.dataset.fk); }
    });

    $('fksPacks').addEventListener('click', (e) => {
      const b = e.target.closest('[data-fkp]');
      if (!b) return;
      FK.pack = b.dataset.fkp;
      FK.open = {};            // 换包 = 收掉旧展开态
      FK.page = {};
      paintFks();
    });

    $('fksPacks').addEventListener('scroll', () => markRowScroll($('fksPacks')), { passive: true });

    let qT = 0;
    $('fksq').addEventListener('input', (e) => {
      const v = e.target.value;
      clearTimeout(qT);
      qT = setTimeout(() => { FK.q = v; FK.page = {}; paintFks(); }, 140);
    });
    $('fksClear').addEventListener('click', () => {
      FK.pack = 'all'; FK.q = ''; FK.page = {}; FK.open = {};
      $('fksq').value = '';
      paintFks();
    });
  }

  function fksOpen(id) {
    const g = FK.byId && FK.byId.get(id);
    if (!g) return;
    /* 直接给 VER_DATA 备好，open() 就不会再去 fetch 一次 */
    if (!VER_DATA.fks) VER_DATA.fks = FK.gens;
    open(id, 'fks');
  }

  /* 过滤：包 + 关键字（与关系）。关键字走预先拍平的搜索串。 */
  function fksFiltered() {
    const q = FK.q.trim().toLowerCase();
    if (q) {
      const out = [];
      for (const g of FK.gens) {
        if (FK.pack !== 'all' && g.p !== FK.pack) continue;
        if (String(g._s || g.n || '').indexOf(q) >= 0) out.push(g);
      }
      return out;
    }
    if (FK.pack !== 'all') return (FK.byPack.get(FK.pack) || []).slice();
    return FK.gens;
  }

  function paintFks() {
    if (!FK.data) return;
    const box = $('fksGrid');
    const q = FK.q.trim();
    const dirty = FK.pack !== 'all' || !!q;
    $('fksClear').hidden = !dirty;

    /* —— 17 个分类包 chip —— */
    const packs = FK.packs;
    $('fksPacks').innerHTML =
      '<button class="vtab vtab-all' + (FK.pack === 'all' ? ' active' : '') + '" role="tab"' +
        ' aria-selected="' + (FK.pack === 'all') + '" data-fkp="all"><b>全部</b></button>' +
      packs.map((p) => {
        const act = FK.pack === p.id;
        return '<button class="vtab' + (act ? ' active' : '') + '" role="tab"' +
          ' aria-selected="' + act + '" data-fkp="' + esc(p.id) + '">' +
          '<b>' + esc(p.label || p.id) + '</b></button>';
      }).join('');

    /* —— 搜索 / 选包：平铺 —— */
    if (q || FK.pack !== 'all') {
      const list = fksFiltered();
      const n = FK.page.flat ? FK.page.flat * FK_PAGE : (q ? FK_SEARCH_MAX : FK_PAGE);
      const cap = q ? Math.min(n, FK_SEARCH_MAX) : n;
      const show = list.slice(0, cap);
      $('fksCount').textContent = q
        ? ('命中 ' + list.length + ' 位' + (list.length > show.length ? ' · 只显示前 ' + show.length + ' 位' : ''))
        : ((packs.find((p) => p.id === FK.pack) || {}).label || FK.pack) + ' · ' + list.length + ' 位';
      box.className = 'wgrid is-flat';
      box.innerHTML = show.length
        ? show.map(fksCard).join('') +
          (list.length > show.length
            ? '<button class="fmore" type="button" data-fkmore="flat">加载更多（还有 ' + (list.length - show.length) + ' 位）</button>'
            : '')
        : '<div class="empty">没有符合条件的武将' + (q ? '<br><small>换一个名字或技能名试试</small>' : '') + '</div>';
      return;
    }

    /* —— 分组态：17 个包，默认展开「标准包」（25 人，最轻） —— */
    if (!FK.openInit) {
      FK.openInit = true;
      const first = packs.find((p) => (FK.byPack.get(p.id) || []).length > 0);
      if (first) FK.open[first.id] = 1;
    }
    $('fksCount').textContent = '共 ' + FK.gens.length + ' 位 · ' + packs.length + ' 个分类包';
    box.className = 'wgrid';
    let html = '';
    packs.forEach((p) => {
      const arr = FK.byPack.get(p.id) || [];
      const isOpen = !!FK.open[p.id] && arr.length > 0;
      const n = FK.page[p.id] ? FK.page[p.id] * FK_PAGE : FK_PAGE;
      const show = arr.slice(0, n);
      html += '<section class="wcat' + (arr.length ? '' : ' is-none') + '" data-p="' + esc(p.id) + '">' +
        '<button class="wcat-h" type="button" aria-expanded="' + isOpen + '"' +
          (arr.length ? '' : ' disabled') + '>' +
          '<i class="wcat-ar" aria-hidden="true"></i>' +
          '<span class="wcat-n">' + esc(p.label || p.id) + '</span>' +
          '<span class="wcat-c' + (arr.length ? ' has' : '') + '">' + (arr.length || '—') + '</span>' +
        '</button>' +
        '<div class="wcat-b"' + (isOpen ? '' : ' hidden') + '>' +
          (isOpen
            ? '<div class="wcat-g">' + show.map(fksCard).join('') + '</div>' +
              (arr.length > show.length
                ? '<button class="fmore" type="button" data-fkmore="' + esc(p.id) + '">加载更多（还有 ' +
                  (arr.length - show.length) + ' 位）</button>'
                : '')
            : '') +
        '</div></section>';
    });
    box.innerHTML = html;
    markRowScroll($('fksPacks'));    // 17 个包横向溢出，末端渐隐跟着渲染刷新
  }

  /* 卡面：与百科墙同一套（势力条 + 立绘 + 竖排名 + 勾玉），只是这里走武将图鉴的取图逻辑 */
  function fksCard(g) {
    const nm = String(g.n || '');
    const cols = (() => {
      if (nm.length <= 4) return [nm];
      const per = Math.ceil(nm.length / 2);
      const out = [];
      for (let i = 0; i < nm.length; i += per) out.push(nm.slice(i, i + per));
      return out;
    })();
    const hp = Number(g.hp) || 0;
    const hpHTML = !hp ? '' : (Number.isInteger(hp) && hp <= 8
      ? '<span class="fhp">' + '<i></i>'.repeat(hp) + '</span>'
      : '<span class="fhp fhp-num">' + (Number.isInteger(hp) ? hp : hp.toFixed(1)) + '</span>');
    return '<article class="card" data-fk="' + esc(g.id) + '" role="button" tabindex="0">' +
      '<div class="ph" style="--fk:' + (KC[g.k] || KC.qun) + ';--fk-rgb:' + (KC_RGB[g.k] || KC_RGB.qun) + '">' +
        '<div class="fbar">' +
          '<span class="fk">' + esc(KN[g.k] || '') + '</span>' +
          '<span class="fn">' + cols.map((c) => '<b class="fc">' + esc(c) + '</b>').join('') + '</span>' +
          hpHTML +
        '</div>' +
        '<div class="pimg">' + imgTag(g) + '</div>' +
      '</div></article>';
  }

  /* ============ Tab 路由 ============ */
  /* 底栏中间是「武将 / 百科 / 新月集」的叠放槽：一个格子、三个身份，图标旁一枚互换键轮换。
     slotTab = 这一格现在露的是谁；go() 到任一层都会同步它（所以从详情/内链跳过去也对得上）。
     三层内容互不相干：武将 = 我这几个官方服的图鉴，百科 = 叠在后面的社区考据，
     新月集 = FreeKill 社区合集（3636 位，独立成页，见上面的 FK 段）。
     ★ 名字区只放得下两行（底栏 68px，图标占 29px）：主位是当前层，副位是「下一层」，
       第三层的名字保持隐藏 —— 三行会挤成 6px 的小字，读不出来。
       三层的关系靠图标（人物 / 书 / 叠卡）+ 互换键循环来表达。 */
  const SLOT_ORDER = ['heroes', 'wiki', 'fks'];
  let slotTab = 'heroes';
  const slotNext = (t) => {
    const i = SLOT_ORDER.indexOf(t);
    return SLOT_ORDER[(i < 0 ? 0 : i + 1) % SLOT_ORDER.length];
  };
  function paintTabSlot() {
    document.querySelectorAll('.tab-slot .tab').forEach((b) => {
      const on = b.dataset.tab === slotTab;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-hidden', String(!on));
      b.tabIndex = on ? 0 : -1;
    });
    /* 名字发不发红看**当前页**，不看 slotTab：在「首页 / 我的」时槽里几行都该是灰的，
       否则会出现两个高亮（首页有墨点，槽里「武将」也红），分不清现在到底在哪。 */
    /* is-on = 占主位（上、大字），按 slotTab 分；is-cur = 当前页真的在这一层（才上朱砂）；
       is-next = 副位（下行小字），固定显示「下一层」，让互换键去哪有个预告。 */
    const cur = document.body.dataset.tab;
    const nxt = slotNext(slotTab);
    document.querySelectorAll('.tab-slot .slot-nm').forEach((n) => {
      const t = n.dataset.tab;
      n.classList.toggle('is-on', t === slotTab);
      n.classList.toggle('is-cur', t === cur);
      n.classList.toggle('is-next', t !== slotTab && t === nxt);
    });
  }

  function go(tab) {
    document.body.dataset.tab = tab;
    for (const p of ['home', 'heroes', 'olnews', 'x10news', 'wiki', 'fks', 'profile']) {
      $('page-' + p).hidden = p !== tab;
    }
    for (const b of document.querySelectorAll('.tabbar .tab')) {
      b.classList.toggle('active', b.dataset.tab === tab);
    }
    /* 进的是叠放槽里的任一层 → 槽翻到那一面（互换键下一次就切去下一层）；
       进首页/我的也要重刷一遍，把槽里名字的红色熄灭。 */
    if (SLOT_ORDER.indexOf(tab) >= 0) slotTab = tab;
    paintTabSlot();
    if (tab === 'heroes') {
      /* ★ 2026-11-23 修「切到武将页错乱」：先让纵向滚动条归位，再量宽度。
         冷启动第一次点武将时 #grid 还是空的，整页高度不足一屏 → 纵向滚动条不存在 →
         clientWidth 读到 430 而不是 415（多出 15px 滚动条宽）。虚拟列表按这个宽度算
         列宽会偏大 3.8%：第三列卡片溢出容器、行高偏大、670 张卡总高多出 1479px，
         滚到底还有一段空白 —— 这就是「错乱」的全部来源。
         这里在测量前先垫一屏高度（同帧内就会被 vgLayout 算出的真实高度覆盖，看不见），
         滚动条随之出现，一次就量对，不必先按错尺寸建卡再重建。 */
      const g = $('grid');
      if (!g.style.height && VG.items.length) g.style.height = '100dvh';
      vgMeasure(); vgSchedule(); loadSearchIndexSoon(); loadRecentSoon(); centerVtab();  // 页面可见后重新度量虚拟列表，并静默预取全库索引与最新更新
      /* 兜底：个别 WebView / 机型的 overlay 滚动条不占宽（垫高也换不来 15px），
         下一帧布局稳定后复量一次；列宽真变了就清 key 强制整表重排，没变则一个字节都不动。 */
      requestAnimationFrame(() => {
        const before = VG.colW;
        if (!vgMeasure()) return;
        if (Math.abs(VG.colW - before) > 0.5) { VG.lastKey = ''; vgLayout(); }
      });
    }
    if (tab === 'olnews') { loadOlNews(); markOlNewsSeen(); }                    // OL 资讯页：按需加载本地 JSON
    if (tab === 'x10news') { loadX10News(); markX10NewsSeen(); }                 // 一将成名资讯页：按需加载本地 JSON
    if (tab === 'wiki') initWiki();                                              // 萌娘百科页：首次进入时建面板并使用当前武将
    if (tab === 'fks') initFks();                                                // 新月集：首次进入才拉 3.8MB 数据
    syncSheetTab(tab);                                                           // 详情页随归属 Tab 挂起/恢复
    renderPybar();
    placeTabDot();
    window.scrollTo(0, 0);
  }

  /* ============ 主题（跟随系统 / 日间宣纸 / 夜间水墨）============
     存储的是「用户的选择」（auto/paper/ink）；实际生效的配色由 systemTheme() 解析。
     —— 壳内：系统深浅色以壳的 Configuration 为准（SGSHost.isSystemDark），
        因为 manifest 声明了 configChanges=uiMode，Activity 不重建，
        WebView 的媒体查询不保证会重新求值；
     —— 浏览器内：用 matchMedia，并监听其变化。 */
  const DARK_MQ = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function systemTheme() {
    if (IS_APP) return isTrue(hostCall('isSystemDark', '0')) ? 'ink' : 'paper';
    return (DARK_MQ && DARK_MQ.matches) ? 'ink' : 'paper';
  }
  function themeMode() {
    const m = safeGet(THEME_KEY);
    return (m === 'paper' || m === 'ink') ? m : 'auto';
  }
  /* 把实际配色同步到「网页之外」的地方：① 页内 <meta theme-color>（浏览器地址栏 / 部分机型状态栏底）
     ② Android 壳（setTheme → 系统栏底色 + 图标明暗）。这是「系统栏与页面不断层」的关键一环。 */
  function applyThemeChrome(actual) {
    const dark = actual === 'ink';
    const bg = dark ? '#191612' : '#f7f3ec';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', bg);
    if (HOST) { try { HOST.setTheme(dark ? 'ink' : 'paper'); } catch (e) { /* 忽略 */ } }
  }
  function applyTheme(mode) {
    const m = (mode === 'paper' || mode === 'ink') ? mode : 'auto';
    const actual = (m === 'auto') ? systemTheme() : m;
    const root = document.documentElement;
    root.dataset.theme = actual;      // 只驱动配色
    root.dataset.themeMode = m;       // 记录选择（auto/paper/ink），供调试与壳读取
    for (const b of document.querySelectorAll('#themeSeg button')) {
      b.classList.toggle('active', b.dataset.theme === m);
    }
    safeSet(THEME_KEY, m);
    applyThemeChrome(actual);
    syncSoon();  // 登录态：主题偏好写入本机账号档案
  }
  if (DARK_MQ) {
    const onSys = () => { if (themeMode() === 'auto') applyTheme('auto'); };
    if (DARK_MQ.addEventListener) DARK_MQ.addEventListener('change', onSys);
    else if (DARK_MQ.addListener) DARK_MQ.addListener(onSys);   // 老 WebView 回退
  }

  /* ============ 离线模式适配（Android 壳 · 纯本地版）============
     App 版把整站资源打进包内，没有 serve.py 可调：两个「同步最新」按钮
     无处可 POST；「仅 Wi-Fi 加载高清立绘与语音」也无意义（本地直读 + 语音未打包）。
     统一降级成说明态，而不是留着按钮让用户点了报错。 */
  function applyOfflineMode() {
    if (!IS_OFFLINE) return;
    document.documentElement.dataset.offline = '1';
    for (const id of ['olSyncBtn', 'x10SyncBtn']) {
      const b = $(id);
      if (!b) continue;
      b.textContent = '离线版';
      b.disabled = true;
      b.setAttribute('aria-disabled', 'true');
      b.classList.add('off');
    }
    const wifiRow = $('wifiSwitch') && $('wifiSwitch').closest('.setrow');
    if (wifiRow) wifiRow.hidden = true;
  }

  /* ============ 收藏（按账号隔离：sk(FAV_KEY)） ============ */
  function favs() {
    try { return JSON.parse(safeGet(sk(FAV_KEY)) || '[]'); } catch (e) { return []; }
  }
  function isFav(v, id) { return favs().some((f) => f.v === v && f.id === id); }
  function toggleFav() {
    if (!currentDetail) return;
    const { v, id } = currentDetail;
    let list = favs();
    if (isFav(v, id)) {
      list = list.filter((f) => !(f.v === v && f.id === id));
      toast('已取消收藏');
    } else {
      const g = detailHero();
      list.unshift({ v, id, n: g ? g.n : id, t: g ? (g.t || '') : '' });
      toast(UserStore.isLogin()
        ? '已加入我喜爱的武将 · 已存入本机账号'
        : '已保存至本机 · 登录后可按账号分区管理');
      // 朱砂印记按压 + 宣纸横幅 + 触觉反馈（up/003 二.1/二.3）
      const fb = $('favBtn');
      fb.classList.remove('pop'); void fb.offsetWidth; fb.classList.add('pop');
      showFavBanner('已收入偏爱武将');
      tapFeel(12);
    }
    safeSet(sk(FAV_KEY), JSON.stringify(list.slice(0, FAV_MAX)));
    renderFavs();
    renderFavBtn();
    renderPstats();
    if (UserStore.isLogin()) {
      syncSoon();
      const badge = $('rankBadge');
      if (badge && !badge.hidden) badge.textContent = rankName(list.length);  // 称号随收藏数实时进阶
    }
  }
  function renderFavBtn() {
    const b = $('favBtn');
    if (!currentDetail) return;
    const on = isFav(currentDetail.v, currentDetail.id);
    b.textContent = on ? '♥ 已收藏' : '☆ 收藏';
    b.classList.toggle('on', on);
  }

  /* ============ 版本切换 ============ */
  /* 版本 tab：浏览态 = 切版本；搜索态 = 收窄「搜索范围」（多一枚「全部」）。
     同一行两套语义是刻意的 —— 搜索态的结果本来就是四版混排，此时切版本没有意义，
     而用户想「只看 OL」时最自然的手势就是点那一格。 */
  /* 版本条满 7 个库后（新月集 3636），末尾的当前版本会滚到视野外 ——
     手机上看到的是「OL 702 移动版 609…」，高亮那格反而看不见。
     只动容器自身的 scrollLeft，不用 scrollIntoView：后者会连带滚整个页面。
     注意要留一份「切回武将页时再调一次」—— 首次渲染时这一页还 hidden，
     宽度是 0，量不出溢出，等页面显示出来已经不会再渲染了。 */
  function centerVtab() {
    const vw = $('vtabs');
    if (!vw || vw.scrollWidth <= vw.clientWidth + 1) return;
    const act = vw.querySelector('.vtab.active');
    if (!act) return;
    const left = act.getBoundingClientRect().left - vw.getBoundingClientRect().left + vw.scrollLeft;
    vw.scrollLeft = Math.max(0, Math.min(
      left - (vw.clientWidth - act.offsetWidth) / 2,
      vw.scrollWidth - vw.clientWidth));
  }

  function renderTabs() {
    const searching = isSearching();
    const allChip = searching
      ? `<button class="vtab vtab-all${state.scope === 'all' ? ' active' : ''}" role="tab"
           aria-selected="${state.scope === 'all'}" data-v=""><b>全部</b></button>`
      : '';
    /* 「未实装」不出现在版本条上（HIDE_UNRELEASED，见 UNRELEASED_ID 旁注释）；
       搜索态本来也不列它 —— 它不在跨版本搜索索引里，点了只会是空结果。 */
    $('vtabs').innerHTML = allChip + INDEX.filter((v) => canPickVer(v.id)).map((v) => {
      const act = searching ? state.scope === v.id : v.id === V.id;
      return `<button class="vtab${act ? ' active' : ''}" role="tab"
         aria-selected="${act}" data-v="${v.id}">
         <b>${v.short}</b></button>`;
    }).join('');
    centerVtab();
    // 搜索框提示随范围变，让「现在搜的是哪一版」在输入前就看得见
    // 措辞不写死版本数（原为「四版」，加国际服后每加一库就要改一次）
    const q = $('q');
    if (q) q.placeholder = searching && state.scope !== 'all'
      ? `搜索${scopeLabel()}武将 / 称号 / 技能名`
      : '搜索全部武将 / 称号 / 技能名';
  }

  async function switchVersion(id) {
    if (!canPickVer(id)) id = (INDEX.find((v) => canPickVer(v.id)) || {}).id || DEFAULT_VERSION;
    setStatus(`正在载入「${(INDEX.find((v) => v.id === id) || {}).label || id}」…`);
    try {
      const data = await fetchJSON(dataUrl(id));
      V = { id, short: data.short || id, label: data.label || id, source: data.source || '', roles: data.roles || null };
      G = data.generals || [];
      __NW_SET = null;   // 切库后重建新武将缓存
      /* 游戏内「格子」口径（2026-10-12）：标/界在游戏图鉴里是同一格子的形态切换，
         所以列表 / 计数 / 随机只认非界条目；界仍留在 G 里，靠详情页
         「标 | 界」跳转（jump 用 cp 找条目，open() 也从完整 G 取）照常可达。 */
      GLIST = G.filter((g) => g.jv !== 'jie');
      PACKS = data.packs || [];
      const present = new Set(GLIST.map((g) => g.lv).filter(Boolean));
      LEVELS = LEVEL_ORDER.filter((l) => present.has(l));
      // 拼音索引（up/003 一.3）：id 尾段全拼 → 首字母分组 + 缩写检索
      PYINI = new Map();
      for (const g of G) { g._py = pyTail(g.id); PYINI.set(g.id, (g._py[0] || 'a').toUpperCase()); }
      AZ = [...new Set([...PYINI.values()])].sort();
      // 游戏内序号：十周年等版本带 ord（官方灯序 + GeneralID），带则浏览态按游戏顺序排
      HAS_ORD = G.some((g) => g.jv !== 'jie' && typeof g.ord === 'number');
      state.kingdom = 'all'; state.pack = state.sub = state.role = state.level = null; state.fut = false; state.q = '';
      state.scope = 'all'; GRP_OPEN.clear();   // 换版本 = 退出搜索态，范围与折叠一起归零
      // 注意：state.newOnly 故意不清 —— 每个服务器都有自己的「最新 10 位」，换库就该换一份给他看
      $('q').value = '';
      safeSet(VERSION_KEY, id);
      PACK_ICONS_ALL[V.id] = undefined;  // 版本切换后重新校验该版图标（跨版本缓存其余版本保留）
      delete VER_DATA[V.id];             // 切走后该版成为「他版」，缓存作废，下次点开重新拉
      // 2026-10-14 起卡面不再显示卡包圆标 → 不再预取 pack_icons.json（函数保留备用）
      renderTabs();
      renderFilters();
      render();
      renderPstats();
      syncSoon();  // 登录态：版本偏好写入本机账号档案
      const vl = $('verLabel');
      if (vl) vl.textContent = `版本数据（${V.label || id}）`;
      setStatus(null);
    } catch (err) {
      setStatus(null);
      $('grid').innerHTML = '';
      $('empty').textContent = '数据载入失败：' + err.message +
        (location.protocol === 'file:' ? '（请通过 http 访问，file:// 下浏览器禁止读取本地 JSON）' : '');
      $('empty').hidden = false;
    }
  }

  async function openInVersion(v, id) {
    /* 新月集不属于任何「当前浏览的库」，它有自己的面板：直接把详情弹出来 */
    if (isFksHidden(v)) {
      try { await ensureFks(); } catch (e) { toast('新月集数据载入失败'); return; }
      fksOpen(id);
      return;
    }
    if (V.id !== v) {
      await switchVersion(v);
    }
    if (!G.some((g) => g.id === id)) { toast('该版本未收录此武将'); return; }
    open(id);
  }

  /* ============ 体力 ============ */
  function hpPips(v) {
    const n = Number(v) || 0;
    if (n > 8) return '';
    let out = '';
    const full = Math.floor(n);
    for (let i = 0; i < full; i++) out += '<i class="pip"></i>';
    if (n - full >= 0.5) out += '<i class="pip half"></i>';
    return '<span class="pips">' + out + '</span>';
  }
  /* 新武将：characters.json 里带 nw=<版本号> 的条目；只在当前版本亮红点 */
  function isNewG(g) {
    if (!g) return false;
    if (g.nw && g.nw === window.__SGS_APP_V) return true;
    if (__NW_SET === null) {
      __NW_SET = new Set((G || []).filter((x) => x && x.nw && x.nw === window.__SGS_APP_V).map((x) => x.id));
    }
    return !!(g.id && __NW_SET.has(g.id));
  }

  function hpText(g) {
    const max = Number(g.hp) || 0;
    const init = g.hp0 === undefined ? max : Number(g.hp0);
    const fmt = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(1));
    return init !== max ? `${fmt(init)} / ${fmt(max)}` : fmt(max);
  }

  /* ============ 筛选条 ============ */
  function renderFilters() {
    /* 「最新 10」：势力行里夹在「全部」之后、魏之前（2026-11-10 用户定）。
       当前库在 recent.json 里没有条目时不出现，势力行跟没加过这个功能一样。 */
    const rc = recentOf();
    // 「新上线」是独占筛选态：它亮着的时候阵营键一律不亮（否则「全部」会同时亮两个）
    const kgActive = (k) => !state.newOnly && state.kingdom === k.k;
    const kgHTML = (k) =>
      `<button class="kg k-${k.k}${kgActive(k) ? ' active' : ''}" data-k="${k.k}" aria-pressed="${kgActive(k)}">
        ${KC[k.k] ? `<i class="dot" style="background:${KC[k.k]}"></i>` : ''}${k.label}</button>`;
    const firstKg = KINGDOMS[0];   // 「全部」固定是第一项，新上线插在它后面
    $('kingdoms').innerHTML =
      (firstKg ? kgHTML(firstKg) : '')
      + (rc.length
        ? `<button class="kg kg-new${state.newOnly ? ' active' : ''}" data-new="1" type="button"
             aria-pressed="${state.newOnly}">新上线</button>`
        : '')
      + KINGDOMS.slice(1).map(kgHTML).join('');
    // 分类上的红点：该分类里只要有一位新武将就点亮（含 px 附加分类）
    const __newPack = {};
    G.forEach((g) => {
      if (!isNewG(g)) return;
      if (g.p) __newPack[g.p] = 1;
      (g.px || []).forEach((x) => { __newPack[x] = 1; });
    });
    $('packRow').innerHTML = PACKS.map((p) =>
      `<button class="chip${state.pack === p.id ? ' active' : ''}" data-p="${p.id}">${p.label}${p.count ? `<i class="cnt">${p.count}</i>` : ''}${__newPack[p.id] ? '<i class="newdot" aria-label="有新武将"></i>' : ''}</button>`).join('');
    // 窄屏下分类行默认收起（点「筛选」才展开），chip 上的红点会被藏住 →
    // 让「筛选」键同点位亮一个（CSS ::after），面板展开后自动熄灭，不重复。
    const fbtn = $('filterBtn');
    if (fbtn) fbtn.classList.toggle('has-new', Object.keys(__newPack).length > 0);
    /* 二级扩展包（欢乐杀）：packs[].children 存在时才出现，其余版本行为完全不变 */
    const curPack = PACKS.find((p) => p.id === state.pack);
    const subs = (curPack && curPack.children) || [];
    const subRow = $('packSubRow');
    if (subRow) {
      subRow.hidden = subs.length === 0;
      subRow.innerHTML = subs.length
        ? `<button class="chip sub${state.sub ? '' : ' active'}" data-s="">全部<i class="cnt">${curPack.count || 0}</i></button>`
          + subs.map((c) => `<button class="chip sub${state.sub === c.id ? ' active' : ''}" data-s="${c.id}">${c.label}<i class="cnt">${c.count || 0}</i></button>`).join('')
        : '';
    }
    if (HIDE_ROLE_LEVEL_FILTERS) {
      /* 角色（菜刀/卖血/控场…）与品质（普通/精品/稀有…）两行整体下线
         （2026-11-23 用户要求：只保留武将分类包，等级与功能性筛选取消）。
         不渲染、不占高度；下面 filtered() 里对应的判断仍然保留，
         状态也一并清空，免得旧状态残留导致「列表莫名变少」。 */
      state.role = null; state.level = null;
      $('roleRow').hidden = true; $('roleRow').innerHTML = '';
      $('levelRow').hidden = true; $('levelRow').innerHTML = '';
    } else {
      const roleSet = new Set(G.flatMap((g) => (g.tg && g.tg.roles) || []));
      const roleList = (V.roles && V.roles.length) ? V.roles : ROLES;
      $('roleRow').innerHTML = roleList.filter((r) => roleSet.has(r)).map((r) =>
        `<button class="chip role${state.role === r ? ' active' : ''}" data-r="${r}">${r}</button>`).join('');
      $('roleRow').hidden = false;
      $('levelRow').innerHTML = LEVELS.map((l) =>
        `<button class="chip${state.level === l ? ' active' : ''}" data-l="${l}">${l}</button>`).join('');
      $('levelRow').hidden = LEVELS.length < 2;
    }
    // 未实装/前瞻专区（up/004 任务3）：仅当版本内存在非 released 武将时出现，零数据零 UI
    const futN = G.filter((g) => g.rel && g.rel !== 'released').length;
    $('futRow').hidden = futN === 0;
    $('futRow').innerHTML = futN ? `<button class="chip${state.fut ? ' active' : ''}" data-fut="1">前瞻 ${futN}</button>` : '';
    const dirty = state.newOnly || state.kingdom !== 'all' || state.pack || state.sub || state.role || state.level || state.fut || state.q;
    $('clearBtn').hidden = !dirty;
    renderFilterBadge();
    fitFrowRows();   // 决定每一行是单排还是两排（先定行数，再定面板高度）
    syncFpanelH();   // 行数变了（如切包后出现二级包行）→ 面板高度跟着重算，别把新行裁掉
  }
  /* 分类行一律「单排 + 横滑」（2026-11-23 用户定：一级分类也还原成一行）。
     ★ 曾经的「一排放不下就折两排」已撤：两排下每次点 chip 都可能重排（宽度 1~2px 之差），
       而且 column 流向会把有序集合读乱（将2 将4 将6 / 将1 将3 将5、B S SSS / A SS 神）。
       单排高度恒定、顺序恒定，右侧还有内容时靠行尾渐隐提示。 */
  /* 行尾渐隐提示：还有没露出来的分类时挂 .can-x（CSS 里做 18px mask 淡出） */
  function markRowScroll(row) {
    const more = row.scrollWidth - row.clientWidth - row.scrollLeft > 2;
    row.classList.toggle('can-x', more);
  }
  function fitFrowRows() {
    document.querySelectorAll('.filters .frow').forEach((row) => {
      row.classList.remove('two');        // 兜底：旧版可能留下 .two，一律清掉
      if (row.hidden || !row.children.length) { row.classList.remove('can-x'); return; }
      markRowScroll(row);
    });
  }

  /* ============ 筛选面板折叠 ============ */
  const isSearching = () => !!state.q.trim();
  function activeFilterCount() {
    // 搜索态下包/品质/角色/前瞻不参与检索，角标只算阵营 —— 否则会显示一个点了也不生效的数字
    if (isSearching()) return state.kingdom !== 'all' ? 1 : 0;
    if (state.newOnly) return 1;   // 最新更新 = 一个独占的筛选态，角标记 1
    return (state.kingdom !== 'all' ? 1 : 0) + (state.pack ? 1 : 0) + (state.sub ? 1 : 0) + (state.role ? 1 : 0) + (state.level ? 1 : 0) + (state.fut ? 1 : 0);
  }
  function renderFilterBadge() {
    const n = activeFilterCount();
    const b = $('filterBadge');
    b.hidden = n === 0;
    b.textContent = String(n);
    $('filterBtn').classList.toggle('has', n > 0);
  }
  /* 面板高度跟随内容（2026-11-23）：分类行改成自动折行后内容高度不再固定，
     CSS 里只留 900px 上限兜底。真正的开合动画靠这里写内联 max-height ——
     否则收起时 max-height 从 900 一路掉到 142 才碰到内容，视觉上是「啪」地消失。
     打开时按 scrollHeight 精确给值；内容变化（切包后出现二级包行）后再补一次。 */
  function syncFpanelH() {
    const p = $('fpanel');
    if (!p || !p.classList.contains('open')) return;
    p.style.maxHeight = p.scrollHeight + 'px';
  }
  function setFiltersOpen(open, persist) {
    if (isSearching()) open = false;  // 搜索态：版本内筛选不参与检索，面板一律收起
    const p = $('fpanel');
    const was = p.classList.contains('open');
    if (open && !was) {
      p.classList.add('open');
      p.style.maxHeight = p.scrollHeight + 'px';
    } else if (!open && was) {
      p.style.maxHeight = p.getBoundingClientRect().height + 'px';
      void p.offsetHeight;                 // 先把起点定成实际高度，再收到 0，过渡才连续
      p.classList.remove('open');
      p.style.maxHeight = '0px';
    }
    $('filterBtn').classList.toggle('on', !!open);
    $('filterBtn').setAttribute('aria-expanded', String(!!open));
    if (persist) safeSet(FILTERS_OPEN_KEY, open ? '1' : '0');
  }
  /* 搜索态样式开关（.htop.searching）：版本内筛选（包/品质/角色/前瞻）整块隐去，只留阵营行。
     与滚动折叠（.htop.folded）是两套独立状态，互不干扰。 */
  function setSearchMode(on) {
    const htop = $('htop');
    if (!htop) return;
    const is = htop.classList.contains('searching');
    if (is === !!on) return;
    htop.classList.toggle('searching', !!on);
    renderTabs();             // 版本行换语义：搜索态多一枚「全部」+ 高亮当前搜索范围
    if (on) setFiltersOpen(false, false);
    else initFiltersOpen();   // 退出搜索：按用户原偏好 / 活跃筛选恢复折叠状态
    renderFilterBadge();
  }
  function initFiltersOpen() {
    // 默认收起（首访）；记住用户上次选择；有活跃筛选时强制展开避免“列表变少却找不到原因”
    let open = safeGet(FILTERS_OPEN_KEY) !== null ? safeGet(FILTERS_OPEN_KEY) === '1' : false;
    if (activeFilterCount() > 0) open = true;
    setFiltersOpen(open, false);
  }

  /* ============ 跨版本搜索（一个搜索框搜四版） ============
   * 原来搜索只扫当前版本的内存数据，切版本还会清空输入框，用起来像「三个搜索框」。
   * 现在有搜索词就改走全库索引 data/search_index.json（由 v2/gen_search_index.py 预生成，
   * 2216 条 / 原始 336KB / gzip 78KB），绝不能为了搜索去拉四版完整 JSON（3.84MB）。
   * 索引条目字段：v 版本 / id / n 名 / t 称号 / gr 包 / lv 品质 / py 拼音 / sk 技能名 /
   *              jv 标界 / rel 上线状态 / ni,na 缺图标记。
   * ★ jv 与 rel 必须带上：搜索结果直接进 cardInner()，缺了列表卡片就不出徽章
   *   （详情页读完整 JSON 所以正常，只有列表会漏 —— 曾经真的漏过）。
   */
  function ensureSearchIndex() {
    if (SIDX) return Promise.resolve(SIDX);
    if (SIDX_P) return SIDX_P;
    SIDX_P = fetchJSON(SEARCH_URL)
      .then((d) => { SIDX = (d && d.items) || []; return SIDX; })
      .catch(() => { SIDX_P = null; return null; });  // 失败置空以便下次重试
    return SIDX_P;
  }
  function loadSearchIndexSoon() {
    if (SIDX || SIDX_P) return;
    const run = () => ensureSearchIndex().then((list) => { if (list && state.q.trim()) render(); });
    if (window.requestIdleCallback) requestIdleCallback(run, { timeout: 2000 });
    else setTimeout(run, 400);
  }
  /* ============ 「最新更新」筛选（2026-11-10）
   * 数据来自 data/recent.json（v2/gen_recent.py 生成）：**每个库各自**最近入库的 10 位武将，
   * 按更新声明 + 立绘入库时间排。它是势力行里「全部」之后的第一项，与势力/包/品质互斥。
   * 文件缺失 / 当前库没数据 → 这个 chip 不出现，其余筛选完全不受影响。 */
  function ensureRecent() {
    if (RECENT) return Promise.resolve(RECENT);
    if (RECENT_P) return RECENT_P;
    RECENT_P = fetchJSON(RECENT_URL)
      .then((d) => {
        RECENT = (d && d.libs) || {};
        RECENT_META = { app: (d && d.app) || '', generated: (d && d.generated) || '', limit: (d && d.limit) || 10 };
        return RECENT;
      })
      .catch(() => { RECENT_P = null; return null; });   // 失败置空：下次进英雄页再试
    return RECENT_P;
  }
  /* 当前库的「新上线」条目；没有就返回空数组（chip 一并隐藏） */
  function recentOf(ver) { return (RECENT && RECENT[ver || V.id]) || []; }
  /* ★ 2026-11-30 修「新上线（原最近更新）按钮时有时无」：
     老写法把请求塞进 requestIdleCallback(timeout:2000)，而且**失败一次就不再重试**
     （RECENT_P 被 catch 置回 null，但已经没有下一次调用它的时机了）。服务刚重启 /
     弱网 / 切换版本时偶发一次 fetch 失败，按钮就整条消失，只能重开页面才回来 ——
     看起来就是「最近更新武将不见了」。
     现在：立即请求（17KB，不需要等 idle），失败自动重试 2 次（0.8s / 1.6s），
     成功后一定重画筛选行。 */
  function loadRecentSoon() {
    if (RECENT || RECENT_P) return;
    const run = (tryNo) => ensureRecent().then((map) => {
      if (map) {
        // 数据到位但当前库没有条目 → 别让「新上线」停在选中却看不见按钮的空态
        if (state.newOnly && !recentOf().length) state.newOnly = false;
        renderFilters();
        if (state.newOnly) render();
        return;
      }
      if (tryNo < 2) setTimeout(() => run(tryNo + 1), 800 * (tryNo + 1));
    });
    run(0);
  }
  /* 点「最新 10」：进入该库的更新视图并清掉版本内筛选（包/品质/角色/前瞻都是单库细分，
     留着会让 10 位里只剩两三位，看着像功能坏了）；再点一次退出。
     切版本时**不清**这个态 —— 每个服务器的「最近 10 位」是同一件东西，换库就该换一份给他看。 */
  function toggleRecent() {
    state.newOnly = !state.newOnly;
    if (state.newOnly) {
      state.kingdom = 'all';
      state.pack = state.sub = state.role = state.level = null;
      state.fut = false;
      if (state.q) { state.q = ''; $('q').value = ''; }   // 搜索态下点它 = 退出搜索看更新
      state.scope = 'all';
      GRP_OPEN.clear();
      if (!RECENT) loadRecentSoon();
    }
    renderFilters();
    render();
    tapFeel(10);
  }

  /* 全库命中：只保留阵营筛选（四版通用），包/品质/角色/前瞻是版本内概念，跨版混排会打架。
     搜索范围（state.scope）='all' 时四版一起搜，否则只搜指定版本。 */
  function vShort(id) { const v = INDEX.find((x) => x.id === id); return (v && v.short) || VN[id] || id; }
  function scopeLabel() { return state.scope === 'all' ? '全部版本' : vShort(state.scope); }

  function searchAll(q) {
    const scoped = state.scope !== 'all';
    const out = [], byVer = {};
    const pass = (fn) => {
      for (const it of SIDX) {
        if (scoped && it.v !== state.scope) continue;
        if (isFksHidden(it.v)) continue;      // 新月集有自己的面板，不参与武将页跨版搜索
        if (state.kingdom !== 'all' && !kingMatch(it, state.kingdom)) continue;
        const h = fn(it, q);
        if (h.s > 0) { out.push([h.s, it, h]); byVer[it.v] = (byVer[it.v] || 0) + 1; }
      }
    };
    pass(hitInfo);
    /* 兜底：主字段（名字/拼音/称号/技能名）一条都没命中，才拿包名/阵营再捞一遍，
       并在计数栏写明「兜底」—— 否则「蜀」会天天命中 594 条、把真结果淹掉。 */
    let weak = false;
    if (!out.length) { pass(weakInfo); weak = out.length > 0; }
    out.sort((a, b) => b[0] - a[0]);
    const list = out.map((x) => { x[1]._hit = x[2]; return x[1]; });
    SS = { raw: list.length, byVer, weak };
    return collapseByName(list);
  }
  /* 同名跨版聚合：四版同名武将默认只出一张代表卡（优先「当前搜索范围 >> 当前版本」那一版），
     其余版本折成卡片上的一行「另有 N 版」，点开才铺开。
     数据仍是四版各自独立的卡（技能/称号/品质都不同），所以是「折叠」不是「合并」。 */
  function collapseByName(list) {
    for (const g of list) { g._others = null; g._inGrp = null; }
    const groups = new Map();
    for (const g of list) { let a = groups.get(g.n); if (!a) groups.set(g.n, (a = [])); a.push(g); }
    const pref = state.scope !== 'all' ? state.scope : V.id;
    const done = new Set(), out = [];
    for (const g of list) {
      if (done.has(g.n)) continue;
      done.add(g.n);
      const a = groups.get(g.n);
      if (a.length === 1) { out.push(g); continue; }
      if (GRP_OPEN.has(g.n)) { a.forEach((x) => { x._inGrp = g.n; out.push(x); }); continue; }
      const rep = a.find((x) => x.v === pref) || a[0];
      rep._others = a.filter((x) => x !== rep);
      out.push(rep);
    }
    return out;
  }

  /* ============ 搜索与筛选 ============
   * 字段分层（up/005）：默认只搜搜索框承诺的三项 —— 名字（含拼音）/ 称号 / 技能名；
   * 包名·阵营·技能描述降为兜底（见 searchAll），避免「蜀」594 条、「其他」277 条这类噪声。
   * hitInfo 同时回报「命中原因 + 命中的原词」，卡片上直接写清为什么它在这儿。 */
  function hitInfo(g, q) {
    const name = (g.n || '').toLowerCase();
    if (name === q) return { s: 5, why: 'name', w: g.n };
    if (name.includes(q)) return { s: 4, why: 'name', w: g.n };
    if ((g.id || '').toLowerCase().includes(q)) return { s: 3.5, why: 'name', w: g.n };
    // 拼音检索（up/003 一.3）：纯字母 query 匹配 id 尾段全拼 —— 前缀 > 缩写子序列（'yx'→yangxiu）
    if (/^[a-z]{1,8}$/.test(q)) {
      const py = g._py || g.py || pyTail(g.id);  // 完整数据用 _py，搜索索引自带 py
      if (py.startsWith(q)) return { s: 3.2, why: 'pinyin', w: py };
      if (isSubseq(q, py)) return { s: 2.8, why: 'pinyin', w: py };
    }
    if ((g.t || '').toLowerCase().includes(q)) return { s: 2.4, why: 'title', w: g.t };
    // 搜索只走轻量索引（只有技能名 sk）；浏览态的完整数据带 description，这里一并兼容
    const skl = (g.s && g.s.length ? g.s.map((s) => s.name || '') : (g.sk || []));
    const hitSk = skl.find((n) => (n || '').toLowerCase().includes(q));
    if (hitSk) return { s: 2, why: 'skill', w: hitSk };
    return { s: 0, why: '', w: '' };
  }
  /* 兜底命中：包名 / 阵营 / 技能描述全文 */
  function weakInfo(g, q) {
    if ((g.gr || '').toLowerCase().includes(q)) return { s: 1.5, why: 'pack', w: g.gr };
    if ((KN[g.k] || '').includes(q)) return { s: 1.4, why: 'kingdom', w: KN[g.k] };
    const desc = (g.s && g.s.length ? g.s.map((s) => s.description || '') : []).join(' ').toLowerCase();
    if (desc.includes(q)) return { s: 1, why: 'desc', w: '' };
    return { s: 0, why: '', w: '' };
  }
  /* 命中原因 → 卡片上的长/短两种写法：长版进 title 提示，短版做左上角小章 */
  const HIT_TX = {
    title: (w) => '称号「' + w + '」',
    skill: (w) => '技能「' + w + '」',
    pinyin: (w) => '拼音 ' + w,
    pack: (w) => '所属包「' + w + '」',
    kingdom: (w) => '阵营 ' + w,
    desc: () => '技能描述命中'
  };
  const HIT_SHORT = { title: '称号', skill: '技能', pinyin: '拼音', pack: '卡包', kingdom: '阵营', desc: '描述' };
  function hitLabel(g) {
    const h = g._hit;
    if (!h || !h.why || h.why === 'name') return '';
    const f = HIT_TX[h.why];
    return f ? f(h.w || '') : '';
  }
  function filtered() {
    const q = state.q.trim().toLowerCase();
    // 搜索态：走全库索引（按 state.scope 收窄）；包/品质/角色/前瞻等版本内筛选不参与
    if (q) return SIDX ? searchAll(q) : [];
    // 「最新 10」：当前库最近入库的 10 位，顺序就是数据里的顺序（新的在前），不参与单库条件
    if (state.newOnly) return recentOf();
    const out = [];
    for (const g of GLIST) {
      if (state.kingdom !== 'all' && !kingMatch(g, state.kingdom)) continue;
      // 聚合型分类（移动版国战/稀有专属/1V1）：px 为附加分类，命中即显示；其余版本无 px，行为不变
      if (state.pack && g.p !== state.pack && !(g.px && g.px.indexOf(state.pack) >= 0)) continue;
      if (state.sub && !inSub(g, state.sub)) continue;
      if (state.level && g.lv !== state.level) continue;
      if (state.role && !((g.tg && g.tg.roles) || []).includes(state.role)) continue;
      // 前瞻开关（up/004 任务3）：开=只看未实装/测试/活动限定；rel 缺省视为 released，旧数据零影响
      if (state.fut && !(g.rel && g.rel !== 'released')) continue;
      out.push([1, g]);
    }
    return out.map((x) => x[1]);
  }

  /* ============ 列表 ============ */
  /* 名字首字：先去掉「（守卫剑阁2026）（夙志）」这类括号后缀，
     再剥掉 势/谋/界/神/起/疑 这些版本前缀 —— 否则「势臧洪」会取到无意义的「势」 */
  function nameInitial(n) {
    const s = (n || '?').replace(/（[^）]*）/g, '');
    const t = s.replace(/^(势|谋|界|神|起|疑|族包)/, '');
    return (t || s || '?').slice(0, 1);
  }
  /* 国风占位立绘卡（v2/mark_ph_images.py 打的 ni 标记）：
     BWIKI 对没图的武将返回一张 4.5KB 的「点击上传」灰图，直接铺在卡面上很穿帮，
     这里改为本地绘制的「空白画心」：宣纸底 + 内嵌古铜画框 + 淡云纹 + 武将剪影。
     无立绘武将的版本形态（守卫剑阁2026 / 英魂 / 疑包…）官方还没放图，先体面地空着。 */
  function phHeroHTML(g) {
    return `<span class="ph-hero" style="--k:${KC[g.k] || '#948a78'}" role="img" aria-label="${esc(g.n)} 暂无立绘">
        <svg class="phh-cloud" viewBox="0 0 100 44" preserveAspectRatio="none" aria-hidden="true">
          <path d="M-2 33c9-2 13-8 21-7s10 6 18 5 11-8 20-7 12 7 20 5 15-7 25-5"/>
          <path d="M-2 42c10-2 14-7 22-6s10 5 18 4 11-7 20-6 12 6 20 4 16-6 24-4"/>
        </svg>
        <svg class="phh-sil" viewBox="0 0 100 112" aria-hidden="true">
          <path d="M40 5h20l-2.5 7.5h-15z"/>
          <circle cx="50" cy="27" r="12.5"/>
          <path d="M50 40c-17 2-27.5 10.5-30.5 27L12 112h76l-7.5-45C77.5 50.5 67 42 50 40z"/>
          <path class="phh-collar" d="M32 108c4-23 8.5-35 18-45 9.5 10 14 22 18 45"/>
        </svg>
      </span>`;
  }
  /* 头像首字占位：na 标记（占位图 / 文件缺失）与图片 404 兜底共用 */
  function avInitHTML(g) {
    return `<span class="ph-av-init" style="--k:${KC[g.k] || '#948a78'}">${nameInitial(g.n)}</span>`;
  }
  function imgTag(g, cls) {
    const ver = itemVer(g);
    // 占位立绘 / 立绘缺失 → 本地国风占位卡，不再向 CDN 要那张「点击上传」图
    if (g.ni) return phHeroHTML(g);
    // g.img 是数据里写死的路径（不带版本串）→ 统一过一遍 imgV，换图后旧缓存才真正失效
    let src = imgV(g.img || rawAsset(ver, 'il', g.id), ver);
    // 弱网 + 「仅 Wi-Fi 加载高清图」开启：立绘降级为小头像
    if (src && !g.img && netWeak()) src = recAv(g, ver);
    if (!src) return phHeroHTML(g);
    // onload 渐现（up/003 一.2）：加载完成给所在卡片加 imgld，骨架让位、图片 300ms 淡入
    /* ★ 不再给卡片立绘加 loading="lazy"（2026-11-19 · iOS 修复）：
       虚拟列表本身只挂视口 ±1 行的卡片，等于已经懒加载过了；再叠一层浏览器原生 lazy，
       iOS Safari 上会出现「元素已进视口但 complete 仍是 false」的窗口期 —— 图片被
       opacity:0 按着，用户看到的就是一片空立绘。这里改成即时请求，配合下面的 imgld 判定。 */
    /* ★ 2026-11-27 · decoding="async"：立绘解码放到别的线程。
       虚拟列表换行时一次要解 6~9 张图，同步解码会把主线程按住 —— 表现就是
       快速滑动时手指跟得上、画面跟不上（掉帧）。它不是 loading="lazy"，
       不会推迟请求，所以下面那条 iOS「空立绘」的教训依然成立、不受影响。 */
    return `<img src="${src}" alt="${g.n}" decoding="async"
             onload="if(this.closest('.card'))this.closest('.card').classList.add('imgld')"
             onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'ph-empty',textContent:'${(g.n || '?').slice(0, 1)}'}))">`;
  }
  /* 卡片的「归属版本」：搜索态用条目自身的版本（跨版本结果各归各版）；
     非搜索态用当前版本 —— 「未实装」的条目 _v 是 OL/移动版/十周年，
     若 data-v 跟着 _v 走，点进详情会去源版本里找，而它早已从源版本移除 → 查不到。 */
  const cardVer = (g) => (state.q.trim() ? itemVer(g) : V.id);
  function card(g) {
    return `<article class="card" data-id="${g.id}" data-v="${cardVer(g)}">${cardInner(g)}</article>`;
  }
  /* 手杀/十周年升级：包圆标懒加载（gr → 图标路径，fetch_msgs_icons.py 按版本产出）
     跨版本搜索时结果来自各个版本，每个版本各有一份 pack_icons.json，故按版本缓存。 */
  const PACK_ICONS_ALL = {};
  function loadPackIconsFor(ver) {
    if (PACK_ICONS_ALL[ver] !== undefined) return;
    PACK_ICONS_ALL[ver] = {};  // 先占位，避免并发重复请求
    fetch(vq(`${DATA_DIR}${ver}/pack_icons.json`)).then((r) => (r.ok ? r.json() : {}))
      .then((m) => { PACK_ICONS_ALL[ver] = m || {}; vgSchedule(); })
      .catch(() => { PACK_ICONS_ALL[ver] = {}; });
  }
  function loadPackIcons() { loadPackIconsFor(V.id); }
  function ensureAllIcons() { for (const v of INDEX) loadPackIconsFor(v.id); }
  function packIconFor(g) {
    const m = PACK_ICONS_ALL[itemVer(g)];
    return (m && g.gr) ? m[g.gr] : null;
  }
  const RARITY_CLS = {
    '史诗': 'shishi', '精品': 'jingpin', '普通': 'putong', '传说': 'ss', '稀有': 'a',
    'SSS': 'sss', 'SS': 'ss', 'S': 's', 'A': 'a', 'B': 'b', '神': 'shen'
  };
  /* 竖排名字的折列与字号：**按每张卡的实际可用高算**，不固定每列几个字。
     为什么必须算：势力条宽度是「按列数撑出来的」（.fbar 是 flex:0 0 auto，宽度取
     max-content = 列数 × 行高），而列数只能等于 <b class="fc"> 的块数。只要某块在列内
     二次折行，真实列数就多于块数 → 名字横向溢出条宽压到立绘上（2026-10-14 踩过）。
     所以硬约束是：percol ≤ floor(可用高 / 字号)。
       可用高 = 卡高 − 上下 padding − 势力字 − 间距 − 体力区（常量与 style.css 逐条对齐）
     ⚠ 另一坑：--kai 字体栈里的 "STKaiti"（华文楷体）在**竖排**下每字 advance = 1.3em
     （横排是 1em），12.5px 的字实际占 16.26px —— 6 字一列直接放不下。已从字体栈移除；
     下面一律按每字 1em 算，FNAME_SAFE 再留 1px 兜住字体差异。
     列数上限 3（用户 2026-10-14 定：超长名折 2~3 列、条子自适应变宽）；3 列都放不下的
     极长名（未实装的「XX（守卫剑阁2026）（XX）」16 字）靠缩字号达标，缩到下限仍不够才加列。 */
  const FNAME_FS = 12.5;      // 名字基准字号（= style.css .fn 的 --ffs 默认值）
  const FNAME_FS_MIN = 10.5;  // 名字最小字号，再小不可读
  const FNAME_SAFE = 1;       // 每列留 1px 余量，防亚像素/字体差异触发列内折行
  const FBAR_PADY = 9 + 8;    // .fbar 上下 padding
  const FBAR_FK = 10;         // .fbar .fk 势力字行高
  const FBAR_GAP = 3 * 2;     // .fbar gap 3px，共两个间隙
  const FHP_DOT = 5, FHP_GAP = 3;   // .fhp i 边长 / 间距（勾玉：square 旋转 45°，与 CSS 一致）
  function fnameFit(nm, hp) {
    const len = nm.length;
    const phW = VG.phW || Math.max(70, (VG.colW || 110) - 2);
    const dots = hp && Number.isInteger(hp) && hp <= 8 ? hp * FHP_DOT + (hp - 1) * FHP_GAP
      : (hp ? FNAME_FS : 0);   // 数字形态占一行字高；无体力则 0
    const availH = phW * 1.32 - FBAR_PADY - FBAR_FK - FBAR_GAP - dots;
    const per1 = Math.max(1, Math.floor((availH - FNAME_SAFE) / FNAME_FS));
    let ncols = Math.max(1, Math.ceil(len / per1));
    let ffs = FNAME_FS;
    if (ncols > 3) {
      ncols = 3;
      const per = Math.max(1, Math.ceil(len / ncols));
      ffs = Math.floor(Math.max(FNAME_FS_MIN, Math.min(FNAME_FS, (availH - FNAME_SAFE) / per)) * 10) / 10;
      const perN = Math.max(1, Math.floor((availH - FNAME_SAFE) / ffs));
      if (per > perN) ncols = Math.max(1, Math.ceil(len / perN));   // 压到下限仍不够 → 加列，绝不折行
    }
    const percol = Math.max(1, Math.ceil(len / ncols));
    const cols = [];
    for (let i = 0; i < len; i += percol) cols.push(nm.slice(i, i + percol));
    return { cols, ffs };
  }
  /* 卡面版式（2026-10-14 用户要求，四版 + 未实装统一）：
     **只显示 势力 / 名称 / 体力 / 立绘** —— 左侧一条势力色竖条，条内自上而下是
     「势力字 / 竖排武将名 / 体力点」，右侧立绘占满余下宽度。
     已去掉：卡包圆标、稀有度、称号、首个技能、命中原因章、标·界徽章、待上线徽章、底部信息层。
     保留的两处是**功能件**（不是装饰，去掉会丢功能）：
       ① .vtag  「哪一版」小标 —— 跨版本搜索与未实装页里四版同名武将各成一张卡，没有它就分不清；
       ② .grp-x 「另有 N 版 / 收起」—— 同名跨版折叠的展开开关，去掉就展不开。
     体力规则：整数且 ≤8 出点（1 点 = 1 体力），其余（1.5 / 12 / 15…）直接出数字。 */
  function cardInner(g) {
    const needVtag = state.q.trim() || V.id === UNRELEASED_ID;
    const vtag = needVtag ? `<span class="vtag">${VN[itemVer(g)] || itemVer(g)}</span>` : '';
    const bits = [];
    if (g._others && g._others.length) {
      bits.push(`<button class="grp-x" data-grp="${esc(g.n)}" type="button" title="另有 ${g._others.length} 个版本，点开展开">另有 ${g._others.length} 版</button>`);
    } else if (g._inGrp) {
      bits.push(`<button class="grp-x on" data-grp="${esc(g.n)}" type="button" title="收起同名各版">收起</button>`);
    }
    const hitLine = bits.length ? `<div class="hit">${bits.join('')}</div>` : '';
    const nm = String(g.n || '');
    const hp = Number(g.hp) || 0;
    const fit = fnameFit(nm, hp);          // 折列 / 字号按本卡可用高算，见 fnameFit
    const cols = fit.cols;
    const hpHTML = !hp ? ''
      : (Number.isInteger(hp) && hp <= 8)
        ? `<span class="fhp">${'<i></i>'.repeat(hp)}</span>`
        : `<span class="fhp fhp-num">${Number.isInteger(hp) ? String(hp) : hp.toFixed(1)}</span>`;
    // --ffs 只在缩过字号时输出，别给 2600+ 张卡都挂冗余内联变量
    const ffsVar = fit.ffs !== FNAME_FS ? `;--ffs:${fit.ffs}px` : '';
    return `<div class="ph${g.ni ? ' no-il' : ''}" style="--fk:${KC[g.k] || KC.qun};--fk-rgb:${KC_RGB[g.k] || KC_RGB.qun}${ffsVar}">
        <div class="fbar">
          <span class="fk">${KN[g.k] || ''}</span>
          <span class="fn">${cols.map((c) => `<b class="fc">${esc(c)}</b>`).join('')}</span>
          ${hpHTML}
        </div>
        <div class="pimg">${imgTag(g)}</div>
        ${isNewG(g) ? '<i class="newdot" aria-label="新武将"></i>' : ''}
        ${vtag}
        ${hitLine}
      </div>`;
  }
  /* ============ 虚拟网格（up/003 一.1，对应虚拟滚动组件范例）
   * 度量：vgMeasure 按容器宽算列宽/行高（3 列，≥560px 4 列）；
   * 布局：vgLayout 只把视口 ±1 行的卡片挂进 DOM（absolute 定位），
   *      范围未变化时跳过（lastKey），滚动经 rAF 节流（vgSchedule）；
   * 性能调优类：.vcard{will-change:transform;contain:layout style}，
   *            图片 lazy + 骨架渐现，innerHTML 批量重建仅在跨行时发生。 */
  function vgMeasure() {
    const el = $('grid');
    const cs = getComputedStyle(el);
    VG.pt = parseFloat(cs.paddingTop) || 0;
    VG.pb = parseFloat(cs.paddingBottom) || 0;
    VG.cols = window.matchMedia('(min-width:560px)').matches ? 4 : 3;
    const w = el.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    if (w <= 0) return false;  // 页面隐藏（display:none）时跳过
    VG.colW = (w - VG.gap * (VG.cols - 1)) / VG.cols;
    // .ph（卡面本体）实宽：卡片左右各 1px 边框 → colW - 2。fnameFit 按它算名字可用高
    VG.phW = Math.max(70, VG.colW - 2);
    VG.rowH = VG.colW * 1.32 + 2 + VG.gap;  // 立绘比例 1:1.32 + 上下边框 + 行距
    return true;
  }
  /* 卡片的复用键：跨版本搜索时同名不同版各是一张卡，所以 id 之外还要带版本 */
  const vgKey = (g) => cardVer(g) + '|' + g.id;
  /* ★ 增量挂载（2026-11-19 · iOS 滚动立绘空白 / 闪屏修复）
     老实现每次跨行就 el.innerHTML = 全部卡片，等于把视口里那几十张卡连同 <img> 全部销毁重造。
     桌面浏览器有内存缓存兜着看不出来；iOS Safari 上代价是：
       ① 新 <img> 要重新解码，快速滑动时上一帧还没解码完就被下一帧换掉 → 立绘一帧一帧地空；
       ② 每张新卡都回到「未加载」态（骨架 + inkbreath 呼吸光同时跑几十个动画）→ 整屏闪；
       ③ 重建瞬间所有卡片从 0 高度重新布局 → 视觉上抖一下。
     现在按 vgKey 做差集：滚出范围的 remove，滚进来的 new，留下的只改 left/top（位置没变就一个字节都不碰），
     图片元素全程复用 → 不再重新解码、骨架不再重播。 */
  function vgLayout() {
    const el = $('grid');
    const items = VG.items;
    if (!items.length) { el.innerHTML = ''; el.style.height = ''; VG.lastKey = ''; VG.nodes = null; VG.itemsRef = null; return; }
    if (!vgMeasure()) return;
    // 数据换过一批（切版本 / 搜索 / 筛选）：旧节点全部作废，按新列表重建
    /* ★ 2026-11-23 · 数据换了就必须重排：这里原来只把 nodes 置空、没清 lastKey。
       如果新列表的「挂载行范围 + 条数 + 列数」跟上一批恰好一样（切排序 / 换一个
       数量相同的版本 / 筛选后数量没变），下面 key 比较会直接 return —— 旧卡片
       留在 DOM 里、新卡片又按新顺序挂上去，看着就是「武将叠在一起」。
       清掉 lastKey 保证数据一变必定走完整重建。 */
    if (VG.itemsRef !== items) { VG.itemsRef = items; VG.nodes = null; VG.lastKey = ''; }
    /* ★ 2026-11-23 列宽变了也要整批作废：卡片 width 与卡内名字的字号/折列（fnameFit
       全程按 VG.phW 算）都是建节点那一刻定死的。复用节点只改 left/top 的话，
       列宽从 125.33 校正成 120.33 之后卡片还留着 125px 宽 → 第三列溢出容器 5px，
       而且名字字号仍是旧值。列宽变动很少（改窗口尺寸 / 首帧滚动条归位后的校正），
       重建这十几张卡的开销可以忽略。 */
    if (VG.colW !== VG.lastColW) { VG.lastColW = VG.colW; VG.nodes = null; VG.lastKey = ''; }
    const rows = Math.ceil(items.length / VG.cols);
    el.style.height = (VG.pt + rows * VG.rowH - VG.gap + VG.pb) + 'px';
    const rect = el.getBoundingClientRect();
    const vh = window.innerHeight || document.documentElement.clientHeight;
    const viewTop = Math.max(0, -rect.top);
    const viewBottom = Math.min(rect.height, vh - rect.top);
    // 视口上下各多挂 2 行（原 1 行）：立绘单张 150~400ms，只挂 ±1 行时，卡片「刚进视口
    // 才开始请求」，快速滑动就是一屏骨架闪过去。±2 行让下一屏的图提前在后台加载完，
    // 滑到时已经是 imgld 状态。代价是同时挂载多 6~12 张卡，仍远低于整库。
    let r0 = Math.max(0, Math.floor((viewTop - VG.pt) / VG.rowH) - 2);
    let r1 = Math.min(rows - 1, Math.ceil((viewBottom - VG.pt) / VG.rowH) + 2);
    const key = r0 + ':' + r1 + ':' + items.length + ':' + VG.cols;
    if (key === VG.lastKey) return;
    VG.lastKey = key;
    if (!VG.nodes) { el.innerHTML = ''; VG.nodes = new Map(); }
    const want = [];
    const keep = new Set();
    for (let r = r0; r <= r1; r++) {
      for (let c = 0; c < VG.cols; c++) {
        const i = r * VG.cols + c;
        if (i >= items.length) break;
        const g = items[i];
        const k = vgKey(g);
        keep.add(k);
        want.push({ k, g, x: (c * (VG.colW + VG.gap)).toFixed(1), y: (VG.pt + r * VG.rowH).toFixed(1) });
      }
    }
    for (const [k, node] of VG.nodes) {
      if (!keep.has(k)) { node.remove(); VG.nodes.delete(k); }
    }
    const frag = document.createDocumentFragment();
    for (const w of want) {
      let node = VG.nodes.get(w.k);
      if (!node) {
        node = document.createElement('article');
        node.className = 'card vcard';
        node.dataset.id = w.g.id;
        node.dataset.v = cardVer(w.g);
        node.style.width = VG.colW.toFixed(1) + 'px';
        /* ★ 2026-11-23 · iOS「武将卡片互相压在一起」修复。
           卡片高度原来完全由内容撑（.ph 的 aspect-ratio:1/1.32）。
           安卓/桌面按比例算得准，但 iOS Safari 对竖排文字（.fbar 里那个
           writing-mode:vertical-rl 的武将名）的行高度量偏大 —— 名字越长撑得越高，
          小程序版「志朱士行」这类 4 字辈直接把卡片顶出行距 VG.rowH，
           于是下一行卡片压上来，看着就是一堆卡叠着。
           虚拟网格本来就是等高网格，高度由 JS 直接写死（colW×1.32 + 上下边框），
           内容再多也只会在卡内被 overflow:hidden 裁掉，绝不会撑破行距。 */
        node.style.height = (VG.colW * 1.32 + 2).toFixed(1) + 'px';
        node.innerHTML = cardInner(w.g);
        VG.nodes.set(w.k, node);
      }
      if (node._x !== w.x) { node.style.left = w.x + 'px'; node._x = w.x; }
      if (node._y !== w.y) { node.style.top = w.y + 'px'; node._y = w.y; }
      /* ★ 2026-11-23 · 安卓「立绘闪动」修复（核心）。
         原来这里无条件 frag.appendChild(node)：fragment.appendChild 对**已经在文档里**
         的节点等于「先从 grid 上摘下、再重新插入」。于是每次滚动重排（rAF 每帧最多一次）
         都会把当场挂载的 15~21 张卡全部脱离文档再插回：
           · <img> 被移出文档 → 合成器丢掉这一层，重新插入时要重建纹理 → 一帧旧帧/空白
           · .pimg::after 的 inkbreath 无限动画随节点脱离被重置，插回后从头播 → 骨架闪一下
           · 安卓 Chromium 对这个最敏感（iOS 的合成策略更宽容），所以只有安卓肉眼可见
         虚拟列表的卡片是绝对定位 + 显式 left/top，DOM 顺序不影响视觉（层级另由 z-index 定），
         所以**只有还没挂在 grid 里的节点**才需要进 fragment。已在的不动 = 零重排、零重解码。 */
      if (node.parentNode !== el) frag.appendChild(node);
    }
    el.appendChild(frag);
    /* ★ 2026-11-23 · 只扫「还没显影」的卡。
       原来无条件 el.querySelectorAll('img') 全量遍历 + 对每张卡 classList.add('imgld')。
       滚动重排每次都会对当场挂载的 33 张卡各做一次「加一个已经存在的 class」——
       Chromium 会照旧走一遍属性写入（实测每次滚动产生 500+ 条 MutationRecord，
       oldValue 与 newValue 完全相同），Android 上这部分开销直接叠在滚动帧里。
       加 :not(.imgld) 之后，只有真正需要显影的卡才进循环，稳态时循环体一次都不跑。 */
    for (const im of el.querySelectorAll('.card:not(.imgld) img')) {  // 缓存命中直接显影，避免闪骨架
      if (im.complete && im.naturalWidth) { const c = im.closest('.card'); if (c) c.classList.add('imgld'); }
    }
    /* 兜底显影：iOS 上偶发 onload 不回调（图已从缓存解出、但事件早于监听），
       卡片就永远停在 opacity:0 的「空立绘」状态。这里隔一帧+300ms 各补扫一次，
       只查还没 imgld 的卡片，开销可忽略；图真到了就立刻显形。 */
    clearTimeout(VG.ldT);
    VG.ldT = setTimeout(() => {
      for (const im of el.querySelectorAll('.card:not(.imgld) img')) {
        if (im.complete && im.naturalWidth) im.closest('.card').classList.add('imgld');
      }
    }, 300);
    // 往下 3 行预取立绘（见 prefetchArt）：不挂 DOM，只把图塞进浏览器缓存
    for (let r = r1 + 1; r <= Math.min(rows - 1, r1 + 3); r++) {
      for (let c = 0; c < VG.cols; c++) {
        const i = r * VG.cols + c;
        if (i >= items.length) break;
        prefetchArt(items[i]);
      }
    }
  }
  function vgSchedule() { if (!VG.raf) VG.raf = requestAnimationFrame(() => { VG.raf = 0; vgLayout(); updatePyHighlight(); }); }
  /* 立绘预取：把「视口下方还没挂载的那几行」的图先拉进内存缓存。
     增量复用解决的是「已加载的卡不再重建」，但快速滑动时新行的图仍要现拉（线上 150~400ms），
     这段时间就是骨架块。提前 3 行预取，滑到时就命中缓存、几乎瞬时显示。
     去重集合封顶 600 条（滚动很久也不会无限涨），满了整体清空重来。 */
  const PREFETCHED = new Set();
  function prefetchArt(g) {
    if (!g || g.ni) return;
    const ver = itemVer(g);
    const src = imgV(g.img || rawAsset(ver, 'il', g.id), ver);
    if (!src || PREFETCHED.has(src)) return;
    if (PREFETCHED.size > 600) PREFETCHED.clear();
    PREFETCHED.add(src);
    const im = new Image();
    im.decoding = 'async';
    im.src = src;
  }
  function render() {
    const q = state.q.trim();
    const searching = !!q;
    setSearchMode(searching);   // 搜索态：版本内筛选（包/品质/角色/前瞻）收起置灰，只留阵营
    // 2026-10-14 起卡面不再显示卡包圆标 → 搜索态不必再预取各版 pack_icons.json

    // 索引还在路上：别急着显示「未找到」误导用户，就绪后 loadSearchIndexSoon 会自动重绘
    if (searching && !SIDX) {
      VG.items = [];
      VG.lastKey = '';
      $('grid').innerHTML = '';
      $('grid').style.height = '';
      $('count').textContent = '正在载入全库索引…';
      $('empty').hidden = true;
      $('empty').textContent = '';
      renderPybar();
      return;
    }

    const list = filtered();
    // 浏览态排序：带游戏内序号（ord）的版本 = 官方灯序 + GeneralID，即游戏图鉴里的顺序；
    // 其余版本保持 A-Z 拼音分组。搜索态按相关度排、最新更新按收录顺序，两者都不参与。
    if (!searching && !state.newOnly) {
      if (HAS_ORD) {
        // 选中包时按该包内序（pk[包].o），未选包时按全局游戏内序号 ord
        list.sort((a, b) => ordKey(a) - ordKey(b));
      } else {
        list.sort((a, b) => {
          const ia = PYINI.get(a.id) || 'Z', ib = PYINI.get(b.id) || 'Z';
          return ia === ib ? 0 : (ia < ib ? -1 : 1);
        });
      }
    }
    VG.items = list;
    if (searching) {
      const raw = SS ? SS.raw : list.length;
      const foldTx = raw > list.length ? `（${raw} 条同名已折叠）` : '';
      const weakTx = (SS && SS.weak) ? ' · 主字段无命中，已按包名/阵营兜底' : '';
      if (state.scope === 'all') {
        // 计数栏不再重复「全库检索「词」」（搜索框里就有），省下的宽度给四版分布
        const parts = INDEX.filter((v) => SS && SS.byVer[v.id]).map((v) => `${v.short} ${SS.byVer[v.id]}`);
        $('count').textContent = `命中 ${list.length} 名` + foldTx +
          (parts.length > 1 ? ` · ${parts.join(' / ')}` : '') + weakTx;
      } else {
        $('count').textContent = `范围 ${scopeLabel()} · 命中 ${list.length} 名` + foldTx + weakTx;
      }
      $('empty').textContent = `范围「${scopeLabel()}」没找到「${q}」`;
    } else if (state.newOnly) {
      // 只有一个库，所以不再报「来自哪几版」，改写这批的时间跨度（最新那条的日期）
      const d0 = list.length ? (list[0].date || '') : '';
      $('count').textContent = `新上线 · ${list.length} 名` + (d0 ? ` · ${d0}` : '') + ` · ${V.short || V.id}`;
      $('empty').textContent = '暂无更新记录';
    } else {
      $('count').textContent = `共 ${list.length} 名武将` + (list.length !== GLIST.length ? ` / 全部 ${GLIST.length}` : '');
      $('empty').textContent = '未找到符合条件的武将';
    }
    VG.lastKey = '';
    vgLayout();
    $('empty').hidden = list.length > 0;
    renderPybar();
  }

  /* ============ 首页 ============ */
  function renderPicks() {
    const row = $('pickRow');
    if (!row || !GLIST.length) return;
    const day = Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / 86400000);
    const step = Math.max(7, Math.floor(GLIST.length / 40)); // 稀疏取样，保证覆盖不同武将
    const seen = new Set(); const picks = [];
    for (let i = 0; picks.length < 8 && i < GLIST.length; i++) {
      const g = GLIST[(day * step + i * step) % GLIST.length];
      if (!g || seen.has(g.id)) continue;
      seen.add(g.id); picks.push(g);
    }
    row.innerHTML = picks.map((g) => {
      const inner = g.na ? avInitHTML(g)
        : `<img loading="lazy" src="${recAv(g)}" alt="${g.n}"
          onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'ph-av-init',textContent:'${nameInitial(g.n)}'}))">`;
      return `<button class="pick" data-pv="${V.id}" data-pid="${g.id}" type="button">
        <span class="pp" style="--k:${KC[g.k] || '#948a78'}">${inner}</span>
        <span class="pn">${g.n}<i>${VN[itemVer(g)] || ''}</i></span>
        <span class="pt">${g.t || g.gr || ''}</span>
      </button>`;
    }).join('');
  }

  /* ---------- 首页轮播（每日武将 / OL 资讯 / 一将成名资讯） ---------- */
  // 三屏：0 = 每日武将，1 = OL 资讯，2 = 一将成名（十周年）资讯。自动轮播 + 圆点 + 左右滑动。
  // 屏数由 BX.n 决定，CSS 侧配合 --bx-n（见 index.html 的 #bannerBox 内联样式）。
  const BX = { i: 0, n: 3, timer: 0, pause: false, drag: null, AUTO: 5200 };
  function bxGoto(i, anim) {
    BX.i = Math.max(0, Math.min(BX.n - 1, i));
    const tr = $('bxTrack');
    if (!tr) return;
    if (anim === false) tr.classList.add('no-anim');
    tr.style.transform = `translateX(${-BX.i * (100 / BX.n)}%)`;   // 每屏占 1/n（track 宽 n×100%）
    if (anim === false) requestAnimationFrame(() => tr.classList.remove('no-anim'));
    document.querySelectorAll('#bxDots .bx-dot').forEach((d) =>
      d.classList.toggle('active', Number(d.dataset.i) === BX.i));
  }
  function bxNext() { bxGoto(BX.i + 1 >= BX.n ? 0 : BX.i + 1); }
  function bxStart() {
    clearInterval(BX.timer);
    BX.timer = setInterval(() => { if (!BX.pause && !document.hidden) bxNext(); }, BX.AUTO);
  }
  function bxBind() {
    const dots = $('bxDots'), tr = $('bxTrack'), box = $('bannerBox');
    if (!box || box.dataset.bound) return;
    box.dataset.bound = '1';
    if (dots) dots.addEventListener('click', (e) => {
      const b = e.target.closest('.bx-dot');
      if (!b) return;
      bxGoto(Number(b.dataset.i)); bxStart();
    });
    if (tr) {
      // 触摸/鼠标拖动切换（移动 > 40px 才认，避免误触）
      const down = (x) => { BX.drag = { x0: x, dx: 0, on: true }; BX.pause = true; tr.classList.add('no-anim'); };
      const move = (x) => {
        if (!BX.drag || !BX.drag.on) return;
        BX.drag.dx = x - BX.drag.x0;
        tr.style.transform = `translateX(calc(${-BX.i * (100 / BX.n)}% + ${BX.drag.dx}px))`;
      };
      const up = () => {
        if (!BX.drag || !BX.drag.on) return;
        const dx = BX.drag.dx;
        BX.drag.on = false; BX.pause = false;
        tr.classList.remove('no-anim');
        if (Math.abs(dx) > 40) bxGoto(dx < 0 ? BX.i + 1 : BX.i - 1);
        else bxGoto(BX.i);
        setTimeout(bxStart, 600);
      };
      tr.addEventListener('touchstart', (e) => down(e.touches[0].clientX), { passive: true });
      tr.addEventListener('touchmove', (e) => move(e.touches[0].clientX), { passive: true });
      tr.addEventListener('touchend', up);
      tr.addEventListener('mousedown', (e) => { down(e.clientX); e.preventDefault(); });
      window.addEventListener('mousemove', (e) => { if (BX.drag && BX.drag.on) move(e.clientX); });
      window.addEventListener('mouseup', up);
    }
    bxStart();
  }
  // 资讯屏：封面整图铺满 + 底部压暗条上放「分类/条数/日期 + 最新公告标题」
  function renderNewsSlide() {
    const it = (OL && OL.items && OL.items.length) ? OL.items[0] : null;
    const sub = $('newsSub'), tt = $('newsTitle'), mt = $('newsMeta'), wrap = $('newsImgWrap');
    const card = $('newsCard');
    if (!it) {
      if (sub) sub.textContent = '暂无资讯';
      if (tt) tt.textContent = '（等待同步）';
      if (mt) mt.textContent = '';
      if (card) card.classList.add('no-cover');
      return;
    }
    const n = (OL.items || []).length;
    // 只取日期，不要时分（副标题一行放不下完整时间戳）
    const dt = String(it.pub || it.date || '').slice(0, 10);
    // 副标题行：分类 · 条数 · 日期（日期从药丸里挪出来，避免和长标题挤）
    if (sub) sub.textContent = `${it.cat || '资讯'} · 共 ${n} 条` + (dt ? ` · ${dt}` : '');
    // 标题去掉开头的日期段（「9.25-9.30 xxx」→「xxx」），否则药丸里放不下
    const t = String(it.title || '—').trim();
    const stripped = t.replace(/^\s*\d{1,2}[.\-月]\d{1,2}(?:\s*[-~～]\s*\d{1,2}[.\-月]\d{1,2})?\s*/, '');
    if (tt) tt.textContent = stripped || t;
    if (mt) mt.textContent = '';   // 已并入副标题
    // 无封面时退回暖金纸面（压暗条会显得突兀，用 no-cover 关掉）
    if (card) card.classList.toggle('no-cover', !it.cover);
    if (wrap) {
      wrap.innerHTML = '';
      if (it.cover) {
        const im = document.createElement('img');
        im.src = vq(DATA_DIR + 'ol_news/' + it.cover);
        im.alt = '';
        im.onerror = () => { im.remove(); if (card) card.classList.add('no-cover'); };
        wrap.appendChild(im);
      }
    }
  }

  // 轮播第 3 屏：最新一将成名（十周年）公告（与 OL 屏同构，只是换数据源）
  function renderNews10Slide() {
    const it = (X10 && X10.items && X10.items.length) ? X10.items[0] : null;
    const sub = $('news10Sub'), tt = $('news10Title'), mt = $('news10Meta'), wrap = $('news10ImgWrap');
    const card = $('news10Card');
    if (!it) {
      if (sub) sub.textContent = '暂无资讯';
      if (tt) tt.textContent = '（等待同步）';
      if (mt) mt.textContent = '';
      if (card) card.classList.add('no-cover');
      return;
    }
    const n = (X10.items || []).length;
    const dt = String(it.pub || it.date || '').slice(0, 10);
    if (sub) sub.textContent = `一将成名 · 共 ${n} 条` + (dt ? ` · ${dt}` : '');
    const t = String(it.title || '—').trim();
    const stripped = t.replace(/^\s*\d{1,2}[.\-月]\d{1,2}(?:\s*[-~～]\s*\d{1,2}[.\-月]\d{1,2})?\s*/, '');
    if (tt) tt.textContent = stripped || t;
    if (mt) mt.textContent = '';
    if (card) card.classList.toggle('no-cover', !it.cover);
    if (wrap) {
      wrap.innerHTML = '';
      if (it.cover) {
        const im = document.createElement('img');
        im.src = vq(DATA_DIR + 'x10_news/' + it.cover);
        im.alt = '';
        im.onerror = () => { im.remove(); if (card) card.classList.add('no-cover'); };
        wrap.appendChild(im);
      }
    }
  }

  /* ============ 首页「每日武将」= 十周年服务器的女武将横版皮肤 ============
     数据来自 data/sgs/female_skins.json（由 v2/build_sgs_female_skins.py 生成，
     只收 150 位女武将里宽高比 >= 1.05 的横版皮肤，共 558 张）。
     为什么不塞进 characters.json：横竖版必须读图片真实尺寸才知道，前端在渲染前
     拿不到；而且这份清单只有首页用一次，没必要撑大 1.8MB 的主库。 */
  let FEM_SK = null, FEM_SK_P = null;
  function loadFemaleSkins() {
    if (FEM_SK_P) return FEM_SK_P;
    FEM_SK_P = fetch(vq(DATA_DIR + 'sgs/female_skins.json'))
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && d.items && d.items.length) { FEM_SK = d; renderHome(); }
      })
      .catch(() => {});
    return FEM_SK_P;
  }
  /* ===== 皮肤轮播：15 秒一张（2026-10-17 用户要求改掉「一天一张」） =====
     清单是「按武将分组、组内连续」排的（131 位 / 558 张，单人最多 13 张），
     要是按张顺序往后走，会连着十几次都是同一位武将，看着像卡住了。
     所以游标 k 不按「张」走，按「人」走：
         第 k 次 → 第 (k % 131) 位武将 → 该武将的第 (floor(k/131) + 散列) 张皮肤
     第一圈 131 位各亮一张，第二圈各亮第二张 —— 每 15 秒换人，也不漏皮肤。
     · 首帧落在「今天那张」的游标上；切后台不换，回前台立刻换一张
     · 换图不清空容器：新图淡入、旧图淡出后再移除（硬切会闪一下白）
     · 顺手预取下一张，15 秒的空档足够它进缓存 */
  const DSK_MS = 15000;
  let DSK_IDX = -1, DSK_T = 0, DSK_GS = null;

  function dskGroups() {
    if (DSK_GS) return DSK_GS;
    const pool = FEM_SK && FEM_SK.items;
    if (!pool || !pool.length) return null;
    const map = new Map(), out = [];
    pool.forEach((x) => {
      let g = map.get(x.id);
      if (!g) { g = { id: x.id, n: x.n, f: [] }; map.set(x.id, g); out.push(g); }
      g.f.push(x);
    });
    DSK_GS = out;
    return out;
  }
  /* 稳定散列：让「第二圈」起每个人换个起点，不至于都从自己第 1 张开始 */
  function dskHash(s) {
    let h = 0;
    for (let i = 0; i < String(s).length; i++) h = (h * 31 + String(s).charCodeAt(i)) & 0x7fffffff;
    return h;
  }
  /* 游标 k → 具体一张皮肤 */
  function dskPick(k) {
    const gs = dskGroups();
    if (!gs) return null;
    const G = gs.length;
    const g = gs[((k % G) + G) % G];
    const round = Math.floor(k / G);
    const i = ((round + dskHash(g.id)) % g.f.length + g.f.length) % g.f.length;
    return g.f[i];
  }
  function dskPreload(k) {
    const nx = dskPick(k);
    if (!nx || !nx.f) return;
    const pi = new Image();
    pi.src = imgV(nx.f, 'sgs');
  }
  function dskPaint(instant) {
    const it = dskPick(DSK_IDX);
    if (!it) return false;
    daily = { v: 'sgs', id: it.id, n: it.n, t: it.t || '' };
    $('dailyName').textContent = it.n;
    $('dailyTitle').textContent = it.sn || it.t || '';   // 皮肤名优先（如「战场绝版」），缺名回退称号
    const wrap = $('dailyImgWrap');
    const olds = Array.prototype.slice.call(wrap.querySelectorAll('img'));
    const im = document.createElement('img');
    im.alt = '';
    im.className = 'dsk-in';         // 先透明挂着，插进 DOM 后再出 opacity 才有过渡
    im.onerror = () => { im.remove(); };
    im.src = imgV(it.f, 'sgs');      // 皮肤图直接走路径，不经过 il/av 的拼装
    const put = () => {
      wrap.appendChild(im);
      if (instant) {
        im.classList.remove('dsk-in');
        olds.forEach((o) => o.remove());
        return;
      }
      requestAnimationFrame(() => requestAnimationFrame(() => im.classList.remove('dsk-in')));
      olds.forEach((o) => {
        o.classList.add('dsk-out');
        setTimeout(() => o.remove(), 520);
      });
    };
    if (im.decode) im.decode().then(put).catch(put); else im.onload = put;
    dskPreload(DSK_IDX + 1);
    return true;
  }
  function dskTick() {
    if (!dskGroups()) return;
    if (document.hidden) return;                       // 后台不动
    DSK_IDX += 1;
    dskPaint(false);
  }
  /* 返回 true = 已用横版皮肤渲染；false = 清单还没到位，调用方走兜底
     renderHome 会被反复调用（切版本 / 清单拉回 / 换主题），所以这里：
     游标只在第一次确定，图没变就不重绘，只重置计时器 */
  function renderDailySkin(day) {
    const gs = dskGroups();
    if (!gs) return false;
    if (DSK_IDX < 0) DSK_IDX = day % gs.length;        // 起点仍是「今天那位」
    const it = dskPick(DSK_IDX);
    if (!daily || daily.v !== 'sgs' || daily.id !== it.id || !$('dailyTitle').textContent) dskPaint(true);
    if (DSK_T) clearInterval(DSK_T);
    DSK_T = setInterval(dskTick, DSK_MS);
    return true;
  }
  /* 从后台切回来：立刻换一张（定时器在后台被浏览器节流，不补发） */
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && DSK_IDX >= 0 && $('dailyImgWrap').querySelector('img')) dskTick();
  });

  function renderHome() {
    // 每日武将：按日期确定性选取（本地时区）
    const day = Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / 86400000);
    const d = new Date();
    $('dailyDate').textContent =
      `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 · 第 ${String(day).slice(-3)} 期`;
    if (!renderDailySkin(day)) {
      // 清单首次还没拉回来 → 先用当前版本武将占位，拉完 renderHome 会自动重渲染
      loadFemaleSkins();
      const g = GLIST.length ? GLIST[day % GLIST.length] : null;
      if (g) {
        daily = { v: V.id, id: g.id, n: g.n, t: g.t || '' };
        $('dailyName').textContent = g.n;
        $('dailyTitle').textContent = g.t || g.gr || '';
        const wrap = $('dailyImgWrap');
        wrap.innerHTML = '';
        if (!g.ni) {
          const im = document.createElement('img');
          im.src = recIl(g);
          im.alt = '';
          im.onerror = () => { im.remove(); };
          wrap.appendChild(im);
        }
      }
    }
    renderPicks();
    renderNewsSlide();   // 轮播第 2 屏：最新 OL 公告
    renderNews10Slide(); // 轮播第 3 屏：最新一将成名公告
    bxBind();            // 绑定圆点/拖动/自动轮播（幂等）
  }
  function goHeroesFilter(pack) {
    (async () => {
      if (pack && V.id !== 'sgsol') await switchVersion('sgsol');
      if (pack) { state.pack = pack; renderFilters(); render(); }
      go('heroes');
    })();
  }

  /* ============ 登录 / 注册与本地账号（services/localAuth.js） ============
   * 账号体系由 LocalAuthService 提供（localStorage 持久化，浏览器直接跑通）：
   *   sgs_local_users     账号表（用户名/密码摘要/昵称/注册时间/userData）
   *   sgs_current_session 登录会话
   * AuthAPI 退化为「档案读写适配层」：fetchProfile / saveProfile 直接落到
   * 对应账号的 userData（favorites/history/notes/settings），UI 层无需改动。
   * 数据隔离：收藏/历史/心得统一经 sk(...) 落到 "<键>@<userId>" 命名空间。 */
  const viaState = { mode: 'password' }; // 登入方式：password | code
  const NICK_POOL = ['汉寿亭侯', '常山赵子龙', '卧龙先生', '江东小霸王'];
  const AuthAPI = {
    _delay(ms) { return new Promise((r) => setTimeout(r, ms)); },
    async sendCode(account) { await this._delay(400); return { ok: true }; },
    /* 读取该账号档案：配了账号服务器就以云端为准，否则读本机镜像 */
    async fetchProfile(session) {
      const S = LAS();
      const local = (S && session && session.userId) ? S.getUserData(session.userId) : null;
      const CA = window.CloudAuth;
      if (CA && CA.available()) {
        const r = await CA.pull();
        if (r.ok) return r.data;       // 云端连得上：返回云端档案（顺带刷新本机镜像）
      }
      return local;                    // 断网 / 未配置服务器：用本机镜像
    },
    /* 写回该账号档案（退出登录、登出前落盘、防抖同步均走这里） */
    async saveProfile(session, profile) {
      const S = LAS();
      const CA = window.CloudAuth;
      // 云端失败不影响本地：手机弱网时收藏照样先存本机，联网后自动补推
      if (CA && CA.available()) CA.push(profile).catch(() => {});
      if (!S || !session || !session.userId) return { ok: false };
      return S.syncUserData(session.userId, profile);
    }
  };

  /* 登录：有服务器优先走云端；连不上退本机；本机老账号首次登录自动认领到云端 */
  async function authLogin(account, pwd, S) {
    const CA = window.CloudAuth;
    if (CA && CA.available()) {
      const r = await CA.login(account, pwd);
      if (r.code === 'offline') {
        // 连不上服务器：退回本机镜像。本机没登录过这个号就明说是离线，
        // 不能说「没有这个账号」—— 那会让用户以为账号丢了。
        const lr = S.login(account, pwd);
        if (lr.ok) return lr;
        return { ok: false, error: '连不上账号服务器（离线模式）：这台设备还没登录过该账号' };
      }
      if (r.ok || r.code !== 'notfound') return r;
      // 云端说没这个号：可能是升级前在本机注册的，本地校验通过就把它认领到云端
      const lr = S.login(account, pwd);
      if (lr.ok) {
        const cr = await CA.register(account, pwd, lr.user.nickname);
        if (cr.ok) return cr;
      }
      return r;
    }
    return S.login(account, pwd);
  }

  /* 注册：有服务器就注册到云端（用户名全局唯一）；断网才建本机账号 */
  async function authRegister(username, pwd, nick, S) {
    const CA = window.CloudAuth;
    if (CA && CA.available()) {
      const cr = await CA.register(username, pwd, nick);
      if (cr.ok || cr.code !== 'offline') return cr;
      const lr = S.register(username, pwd, nick);
      if (lr.ok) lr.localOnly = true;   // 断网时只建了本机账号，提示里要说清
      return lr;
    }
    return S.register(username, pwd, nick);
  }
  const UserStore = {
    user: null,                       // 当前会话 {userId,username,nickname,avatar,token,loginAt}
    isLogin() { return !!this.user; },
    async loginWith(session) {
      this.user = session;
      safeSet(USER_KEY, JSON.stringify(session));   // 兼容旧键（其余逻辑读取同一份会话）
      await mergeCloud();                            // 登录即合并：游客数据 ∪ 该账号档案
      renderAuth();
      refreshAccountUI();
    },
    logout() {
      const s = this.user;
      if (s) { try { AuthAPI.saveProfile(s, cloudProfile()); } catch (e) { /* 忽略 */ } }  // 退出前落盘
      // 注销服务端会话（内部会先等未完成的档案上传落地，避免刚写的收藏被 401 丢掉）
      if (window.CloudAuth) { try { window.CloudAuth.logout(); } catch (e) { /* 忽略 */ } }
      if (LAS()) LAS().logout();                     // 清 session（收藏保留在该账号命名空间里）
      this.user = null;
      try { localStorage.removeItem(USER_KEY); } catch (e) { /* 忽略 */ }
      renderAuth();
      refreshAccountUI();
    }
  };
  function notes() {
    try { return JSON.parse(safeGet(sk('sgs.notes')) || '{}') || {}; } catch (e) { return {}; }
  }
  /* 账号档案结构（与 LocalAuthService.userData 对齐） */
  function cloudProfile() {
    return {
      favorites: favs(),
      history: history(),
      settings: {
        currentVersion: V.id,
        theme: document.documentElement.dataset.theme,
        wifiOnly: safeGet(WIFI_KEY) === '1',
        nickname: UserStore.user ? UserStore.user.nickname : '',
        /* 详情页板块默认开合（2026-11-24）：跟着账号档案走，换设备登录能拉回来 */
        secUnfold: SEC_PREF
      },
      notes: notes()
    };
  }
  /* 合并策略：收藏/历史并集（本机在前视为最新）；心得本机优先 */
  async function mergeCloud() {
    const s = UserStore.user;
    if (!s) return;
    try {
      const cloud = await AuthAPI.fetchProfile(s);
      if (cloud) {
        const key = (f) => f.v + '|' + f.id;
        const seenF = new Set(favs().map(key));
        const mergedF = (cloud.favorites || []).filter((f) => f && !seenF.has(key(f))).concat(favs());
        safeSet(sk(FAV_KEY), JSON.stringify(mergedF.slice(0, FAV_MAX)));
        const seenH = new Set(history().map(key));
        const mergedH = history().concat((cloud.history || []).filter((h) => h && !seenH.has(key(h))));
        safeSet(sk(HIST_KEY), JSON.stringify(mergedH.slice(0, HIST_MAX)));
        // 心得也必须拉下来：只合收藏/历史的话，换台设备打开「心得」是空的，
        // 用户会以为自己写的战术笔记丢了。
        if (cloud.notes && typeof cloud.notes === 'object') {
          const mergedN = Object.assign({}, cloud.notes, notes() || {});  // 同键以本机为准
          safeSet(sk('sgs.notes'), JSON.stringify(mergedN));
        }
        /* 详情页板块开合：新设备登录时本机是空的，靠这一步把账号里的开关拉回来。
           同键仍以本机为准（本机刚改过的不要被云端旧值覆盖）。 */
        const cs = cloud.settings && cloud.settings.secUnfold;
        if (cs && typeof cs === 'object') {
          let localS = {};
          try { localS = JSON.parse(safeGet(sk(SEC_PREF_KEY)) || '{}') || {}; } catch (e) { localS = {}; }
          safeSet(sk(SEC_PREF_KEY), JSON.stringify(Object.assign({}, cs, localS)));
          loadSecPref();
        }
      }
      await AuthAPI.saveProfile(s, cloudProfile());  // 合并结果回写账号档案
    } catch (e) { /* 容错：读写异常时保持本地模式 */ }
  }
  let syncT = null;
  function syncSoon() {  // 登录态数据变更后防抖同步（收藏/历史/设置/昵称）
    if (!UserStore.isLogin()) return;
    clearTimeout(syncT);
    syncT = setTimeout(() => {
      const s = UserStore.user;
      if (s) AuthAPI.saveProfile(s, cloudProfile()).catch(() => {});
    }, 800);
  }
  /* 段位称号：按收藏数授予 */
  const RANKS = [[25, '国士无双'], [10, '博通经籍'], [3, '小有所成'], [0, '初出茅庐']];
  function rankName(n) { for (const [min, t] of RANKS) if (n >= min) return t; return '初出茅庐'; }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  /* 登录态渲染联动：我的页头部 + 设置卡账号区 */
  function renderAuth() {
    const u = UserStore.user;
    document.body.dataset.auth = u ? 'user' : 'guest';
    applyName();
    const b = $('pname');
    if (b) b.title = u ? '点击修改昵称' : '点击登录 / 注册';
    const badge = $('rankBadge'), seal = $('loginSeal'), pav = $('pav');
    if (badge) { badge.hidden = !u; if (u) badge.textContent = rankName(favs().length); }
    if (seal) seal.hidden = !!u;
    if (pav) pav.classList.toggle('authed', !!u);
    const lb = $('acctBtn'), ll = $('acctLabel'), lr = $('logoutRow');
    if (lb) lb.textContent = u ? '切换账号' : '登录 / 注册';
    if (ll) ll.innerHTML = u
      ? `本地账号<span class="acct-sub">${esc(u.nickname)} · 数据已存本机</span>`
      : '本地账号<span class="acct-sub">游客数据仅存本机</span>';
    if (lr) lr.hidden = !u;
    renderPstats();
  }

  /* ============ 账号数据隔离联动 ============
   * 登录 / 切换 / 登出后：收藏、历史、统计、详情收藏按钮全部按新作用域重绘；
   * 检视面板打开时同步刷新。 */
  function refreshAccountUI() {
    renderFavs();
    renderPstats();
    renderFavBtn();
    updateLocalDataSub();
    /* 每个账号的板块开关各自一份，切号 / 登出后要按新作用域重读 */
    loadSecPref();
    renderSecPref();
    if (GLIST.length) renderHome();                        // 首页收藏快捷入口随账号变化
    const ad = $('admodal');
    if (ad && !ad.hidden) renderAccountPanel();
  }
  /* 设置卡入口副标题：实时显示本机账号数 */
  function updateLocalDataSub() {
    const el = $('localDataSub');
    if (!el) return;
    const S = LAS();
    const n = S ? S.getAllUsers().length : 0;
    const cur = UserStore.user;
    el.innerHTML = `本机 ${n} 个账号${cur ? ' · 当前 ' + esc(cur.nickname) : ' · 游客态'} <i class="darr" aria-hidden="true">›</i>`;
  }
  /* 把当前作用域里的收藏/历史/心得落盘到账号档案（导出、检视、登出前调用） */
  function flushAccountData() {
    const s = UserStore.user;
    if (!s) return;
    try { AuthAPI.saveProfile(s, cloudProfile()); } catch (e) { /* 忽略 */ }
  }

  /* ============ 本地账号与数据管理（检视抽屉） ============ */
  function openAccountPanel() {
    renderAccountPanel();
    $('adm').hidden = false;
    $('admodal').hidden = false;
    document.body.style.overflow = 'hidden';
  }
  function closeAccountPanel() {
    const m = $('admodal'), k = $('adm');
    if (m.hidden) return;
    m.classList.add('closing'); k.classList.add('closing');
    setTimeout(() => {
      m.hidden = true; k.hidden = true;
      m.classList.remove('closing'); k.classList.remove('closing');
      document.body.style.overflow = '';
    }, 170);
  }
  function renderAccountPanel() {
    const S = LAS();
    if (!S) return;
    flushAccountData();                                    // 先落盘，保证收藏数是最新的
    const list = S.getAllUsers();
    const cur = UserStore.user;
    $('adStat').innerHTML =
      `<div class="ad-num"><b>${list.length}</b><span>本机已注册账号</span></div>
       <div class="ad-num"><b>${cur ? esc(cur.nickname) : '游客'}</b><span>当前登录</span></div>`;
    if (!list.length) {
      $('adList').innerHTML = '<p class="ad-empty">本机暂无注册账号 —— 登录弹窗切到【注册】即可新建。</p>';
      return;
    }
    $('adList').innerHTML = `<table class="ad-tb">
      <thead><tr><th>账号名</th><th>昵称</th><th>注册时间</th><th>收藏</th></tr></thead>
      <tbody>${list.map((u) => `<tr${u.isCurrent ? ' class="cur"' : ''}>
        <td class="ad-u">${esc(u.username)}${u.isCurrent ? '<i class="ad-cur">当前</i>' : ''}</td>
        <td>${esc(u.nickname)}</td>
        <td class="ad-t">${esc(u.createdAt)}</td>
        <td class="ad-n">${u.stats.favorites}</td>
      </tr>`).join('')}</tbody></table>`;
  }
  function exportAllData() {
    const S = LAS();
    if (!S) return;
    flushAccountData();
    const r = S.downloadData('sgs_backup.json');
    toast(r.count ? `已导出 ${r.count} 个账号 → sgs_backup.json` : '本机暂无账号，已导出空备份');
  }
  function importBackup(file) {
    const S = LAS();
    if (!S || !file) return;
    const fr = new FileReader();
    fr.onload = () => {
      const r = S.importData(String(fr.result), { mode: 'merge' });
      if (!r.ok) { toast('导入失败：' + r.error); return; }
      // 导入可能新增/更新了当前账号数据：重新合并并刷新界面
      if (UserStore.isLogin()) mergeCloud();
      renderAuth(); refreshAccountUI();
      toast(`导入完成：新增 ${r.added} 个，合并 ${r.updated} 个`);
    };
    fr.onerror = () => toast('读取文件失败');
    fr.readAsText(file, 'utf-8');
  }
  function clearAllAccounts() {
    const S = LAS();
    if (!S) return;
    const n = S.getAllUsers().length;
    if (!n) { toast('本机暂无账号可清空'); return; }
    if (!window.confirm(`确定清空本机 ${n} 个账号吗？\n账号、收藏、历史、心得将一并删除，此操作不可撤销。\n（建议先导出备份）`)) return;
    S.clearAll();
    UserStore.user = null;
    try { localStorage.removeItem(USER_KEY); } catch (e) { /* 忽略 */ }
    renderAuth(); refreshAccountUI();
    toast('已清空本机全部账号，已回到游客态');
  }

  /* ============ 我的页 ============ */
  function renderFavs() {
    const list = favs();
    const row = $('favRow');
    $('favEmpty').hidden = list.length > 0;
    row.innerHTML = list.map((f) => {
      // 完整条目优先（当前版或已缓存的跨版本数据），拿不到再退回中性色
      const arr = generalsOf(f.v);
      const gg = arr ? (arr.find((x) => x.id === f.id) || null) : null;
      const inner = gg && gg.na ? avInitHTML(gg)
        : `<img loading="lazy" src="${recAv(gg, f.v, f.id)}" alt="${f.n}"
          onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'ph-av-init',textContent:'${nameInitial(f.n)}'}))">`;
      return `<div class="favcard" data-v="${f.v}" data-id="${f.id}" tabindex="0" role="button" aria-label="查看${f.n}">
        <span class="fph" style="--k:${(gg && KC[gg.k]) || '#948a78'}">${inner}</span>
        <span class="fnm">${f.n}<i class="fv">${VN[f.v] || ''}</i></span>
        <button class="fav-x" type="button" data-rm="${f.v}|${f.id}" aria-label="移除收藏${f.n}">✕</button>
      </div>`;
    }).join('');
  }
  function renderPstats() {
    const n = favs().length;
    const h = history().length;
    $('pstats').textContent = `收藏 ${n} 名武将 · 当前浏览 ${V.label} ${GLIST.length} 名`;
    const sf = $('stFav'), sh = $('stHist'), sv = $('stVer');
    if (sf) sf.textContent = String(n);
    if (sh) sh.textContent = String(h);
    if (sv) sv.textContent = V.short || '—';
  }
  /* 我的页分区折叠（分组容器版）：默认收起，点卡头开合，localStorage 记忆 */
  function initSecFolds() {
    let saved = {};
    try { saved = JSON.parse(safeGet(SEC_OPEN_KEY) || '{}') || {}; } catch (e) { saved = {}; }
    for (const sec of document.querySelectorAll('.fold-sec')) {
      const head = sec.querySelector('.ghead');
      const body = sec.querySelector('.sec-body');
      if (!head || !body) continue;
      const key = sec.dataset.sec;
      const setOpen = (on, persist) => {
        sec.classList.toggle('open', on);
        body.classList.toggle('open', on);
        head.setAttribute('aria-expanded', String(on));
        if (persist) { saved[key] = on; safeSet(SEC_OPEN_KEY, JSON.stringify(saved)); }
      };
      setOpen(saved[key] === true, false);
      head.addEventListener('click', (e) => {
        if (e.target.closest('.sccats')) return; // 分类胶囊点击不触发折叠
        setOpen(!body.classList.contains('open'), true);
      });
      head.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(!body.classList.contains('open'), true); }
      });
    }
  }

  /* ============ 头像（2026-10-17：用武将立绘当头像） ============
     · 存 localStorage.sgs.profile.avatar = {v:版本, id:武将id, n:武将名, sex}
     · 不设时回落到昵称首字（原行为不变）
     · 数据源 = 当前浏览版本的 GLIST，立绘走 images/<ver>/il/<id>.webp */
  const AV_KEY = 'sgs.profile.avatar';
  function loadAvatar() {
    try { return JSON.parse(safeGet(AV_KEY) || 'null'); } catch (e) { return null; }
  }
  function saveAvatar(o) {
    try { o ? localStorage.setItem(AV_KEY, JSON.stringify(o)) : localStorage.removeItem(AV_KEY); } catch (e) {}
  }

  /* 昵称：游客读 localStorage；登录读 user.nickname（本机账号档案），点击编辑 */
  function applyName() {
    const u = UserStore.user;
    const name = u ? (u.nickname || '无名访客') : ((safeGet(NAME_KEY) || '').trim() || '无名访客');
    const b = $('pname'), av = $('pav');
    if (b) b.textContent = name;
    if (!av) return;
    const a = loadAvatar();
    if (a && a.v && a.id) {
      const key = a.v + '|' + a.id;
      if (av.dataset.avKey !== key) {                 // 防重复重绘（图片会重新下载）
        av.dataset.avKey = key;
        const src = imgV(a.img || rawAsset(a.v, 'il', a.id), a.v);
        av.innerHTML = '<img src="' + src + '" alt="" decoding="async">';
        av.classList.add('has-img');
      }
      av.title = '头像：' + (a.n || '') + '（点击更换）';
    } else {
      av.dataset.avKey = '';
      av.classList.remove('has-img');
      av.textContent = (!u && name === '无名访客') ? '访' : name.slice(0, 1);
      av.title = '点击更换头像';
    }
  }

  /* ---------- 选择头像弹层 ---------- */
  const AV_STATE = { sex: 'female', q: '' };
  function renderAvGrid(sex) {
    const grid = $('avGrid'), tabs = $('avTabs');
    if (!grid) return;
    if (sex) AV_STATE.sex = sex;
    if (tabs) [].forEach.call(tabs.children, (b) => b.classList.toggle('active', b.dataset.sex === AV_STATE.sex));
    const cur = loadAvatar();
    const q = AV_STATE.q.trim();
    const list = (GLIST || []).filter((g) =>
      (AV_STATE.sex === 'female' ? isFemale(g) : !isFemale(g)) && (!q || g.n.indexOf(q) >= 0));
    if (!list.length) {
      grid.innerHTML = '<div class="av-empty">' + (q ? '没有匹配「' + esc(q) + '」的武将' : '这个版本还没有可用的立绘') + '</div>';
      return;
    }
    grid.innerHTML = list.map((g) => {
      const on = (cur && cur.v === V.id && cur.id === g.id) ? ' on' : '';
      const src = imgV(g.img || rawAsset(V.id, 'il', g.id), V.id);
      return '<button class="av-cell' + on + '" type="button" data-id="' + g.id + '">' +
        '<img src="' + src + '" alt="" loading="lazy" decoding="async"><span>' + esc(g.n) + '</span></button>';
    }).join('');
    grid.scrollTop = 0;
  }
  function openAvatar() {
    const mask = $('avmask'), modal = $('avmodal');
    if (!mask || !modal) return;
    const cur = loadAvatar();
    AV_STATE.sex = (cur && cur.sex) || 'female';
    AV_STATE.q = '';
    const qin = $('avQ');
    if (qin) qin.value = '';
    renderAvGrid(AV_STATE.sex);
    mask.hidden = false; modal.hidden = false;
  }
  function closeAvatar() {
    const mask = $('avmask'), modal = $('avmodal');
    if (mask) mask.hidden = true;
    if (modal) modal.hidden = true;
  }
  function initAvatar() {
    const av = $('pav');
    if (av) av.addEventListener('click', openAvatar);
    const mask = $('avmask'), close = $('avclose'), tabs = $('avTabs'), grid = $('avGrid'), qin = $('avQ');
    if (mask) mask.addEventListener('click', closeAvatar);
    if (close) close.addEventListener('click', closeAvatar);
    if (qin) qin.addEventListener('input', () => { AV_STATE.q = qin.value; renderAvGrid(); });
    if (tabs) tabs.addEventListener('click', (e) => {
      const b = e.target.closest('.av-tab');
      if (!b) return;
      const sex = b.dataset.sex;
      if (sex === 'none') {                            // 恢复默认（昵称首字）
        saveAvatar(null);
        applyName();
        closeAvatar();
        toast('已恢复默认头像');
        return;
      }
      renderAvGrid(sex);
    });
    if (grid) grid.addEventListener('click', (e) => {
      const c = e.target.closest('.av-cell');
      if (!c) return;
      const g = GLIST.find((x) => x.id === c.dataset.id);
      if (!g) return;
      saveAvatar({ v: V.id, id: g.id, n: g.n, img: g.img || '', sex: isFemale(g) ? 'female' : 'male' });
      applyName();
      closeAvatar();
      toast('头像已换成 ' + g.n);
    });
  }
  function initNameEdit() {
    applyName();
    initAvatar();
    const b = $('pname');
    if (!b) return;
    b.addEventListener('click', () => {
      if (!UserStore.isLogin()) { openLogin(); return; }  // 游客态：点击唤起登录弹窗（002.md）
      if (b.isContentEditable) return;
      b.contentEditable = 'plaintext-only';
      if (b.isContentEditable !== true) b.contentEditable = 'true';
      b.focus();
      document.execCommand && document.execCommand('selectAll', false, null);
    });
    const save = () => {
      if (!b.isContentEditable) return;
      b.contentEditable = 'false';
      const v = b.textContent.replace(/\s+/g, ' ').trim().slice(0, 12);
      if (UserStore.isLogin()) {  // 登录态：改名并写入本地账号档案
        if (v) UserStore.user.nickname = v;
        safeSet(USER_KEY, JSON.stringify(UserStore.user));
        if (LAS() && v) LAS().updateUser(UserStore.user.userId, { nickname: v });
        // 昵称同时写云端账号（收藏等业务数据由 syncSoon 推）
        if (v && window.CloudAuth && window.CloudAuth.available()) {
          window.CloudAuth.profile({ nickname: v }).catch(() => {});
        }
        applyName();
        renderAuth();
        syncSoon();
        toast(v ? '昵称已保存 · 已写入本机账号' : '昵称未修改');
      } else {
        safeSet(NAME_KEY, v);
        applyName();
        toast(v ? '昵称已保存' : '已恢复默认昵称');
      }
    };
    b.addEventListener('blur', save);
    b.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); b.blur(); }
    });
  }

  /* ============ 详情 ============ */
  /* 标/界 版本行：复刻游戏的「标 | 界」开关外观，但做成「当前高亮 + 另一版可点跳转」。
     游戏里是同一页内切技能，本 app 保持两条独立记录（用户指定），所以点击是跳转而非切换。 */
  function jvRowHTML(g) {
    if (!g.jv) return '';
    const cur = g.jv;
    const std = cur === 'biao';                    // 是否是标版
    const other = cur === 'jie' ? 'biao' : 'jie';
    const otherLabel = other === 'jie' ? '界' : '标';
    const hasOther = !!g.cp;
    const seg = (key, label) => {
      const on = key === cur;
      const cls = 'jv-seg' + (on ? ' on' : '') + (on ? '' : (hasOther ? ' link' : ' dim'));
      const attrs = on || !hasOther ? '' : ` role="button" tabindex="0" data-jump="${g.cp}"`;
      const tip = on ? '当前查看' : (hasOther ? `查看${label}版` : `本版无对应${label}版`);
      return `<span class="${cls}" title="${tip}"${attrs}>${label}</span>`;
    };
    const note = std
      ? '标准版技能'
      : '界限突破技能（与标准版不同）';
    return `<div class="d-jvrow">
      <span class="jv-switch">${seg('biao', '标')}${seg('jie', '界')}</span>
      <span class="jv-note">${note}${hasOther ? '' : '　·　无对应版本'}</span>
    </div>`;
  }
  function detailHTML(g) {
    const pips = hpPips(g.hp);
    /* 跨版本打开时标一下数据出处：同名武将各版技能文本不同，不标会误读成当前版本 */
    const dv = itemVer(g);
    const verChip = dv !== V.id ? `<span class="d-ver">${VN[dv] || dv}</span>` : '';
    /* 未上线标记：加强/前瞻内容尚未实装，详情页标题旁也标一下（与卡片徽章同源） */
    const relChip = (g.rel && g.rel !== 'released') ? `<span class="d-rel">待上线</span>` : '';
    let h = `<div class="d-head">
      ${imgTag(g)}
      <div>
        <h2 class="d-name">${g.n}${verChip}${relChip}</h2>
        ${g.t ? `<div class="d-title">${g.t}</div>` : ''}
        ${jvRowHTML(g)}
        <div class="d-rows">
          <span class="d-pair">势力：<b style="color:${KC[g.k] || 'currentColor'}">${KN[g.k] || g.k || '—'}</b></span>${Number(g.hp) ? `<span class="d-pair">体力：${pips} ${hpText(g)}</span>` : ''}<br>
          <span class="d-pair">扩展包：<b>${g.gr}</b></span>${g.lv ? `<span class="d-pair">品质：<b>${g.lv}</b></span>` : ''}${g.g ? `<span class="d-pair">性别：<b>${g.g === 'male' ? '男' : '女'}</b></span>` : ''}
        </div>
        <div class="d-tags">
          ${((g.tg && g.tg.roles) || []).map((t) => `<span class="tag">${t}</span>`).join('')}
          ${((g.tg && g.tg.pros) || []).map((t) => `<span class="tag p">${t}</span>`).join('')}
          ${((g.tg && g.tg.cons) || []).map((t) => `<span class="tag c">${t}</span>`).join('')}
        </div>
      </div></div>`;

    /* 待上线说明：徽章只有 4 个字，手机上没有 title 悬浮，补一句正文说清含义 */
    if (g.rel && g.rel !== 'released') {
      h += `<div class="note rel-note">本页包含尚未在游戏内上线的改动，最终数值以官方实装为准。</div>`;
    }

    /* OL 版武将特点并入下方「武将攻略」区块，顶部不再重复一行小字；
       移动版 / 国际服同样并入下方「武将攻略」（身份适性/强力指数/武将特点/关键卡牌/简要打法） */
    if (g.ft && dv !== 'sgsol' && dv !== 'msgs' && dv !== 'gjf') h += `<div class="note">武将特点：${plain(g.ft)}</div>`;
    /* 小程序（官方拆包数据）：没有 fit/pi 结构，维持原来的两行小字。
       ★ 小程序 wr 是自带 % 的复合串（"5人场 38% ｜ 主公 1% ｜ 农民 39%"）。 */
    if (dv === 'wxmini' && (g.fit || g.wr)) {
      if (!g.fit) h += `<div class="note">官方胜率：${g.wr}</div>`;
      else h += `<div class="note">适配身份：${plain(g.fit) || '—'}${g.wr ? `　官方胜率：${g.wr}%` : ''}</div>`;
    }

    /* 能力三维（欢乐杀 670 位全有）：2026-11-24 起同样进折叠体系，默认收起。
       其他服没有 ab 字段，这一块不出现 → 开关在那边开不开都没影响。 */
    if (g.ab && g.ab.some((v) => v !== null && v !== undefined)) {
      const ABL = ['攻击', '防御', '辅助'];
      const fcAb = isSectFold(dv);
      h += `<div class="${secCls(dv, 'ab')}"><h3>能力三维</h3>` +
        foldWrap(fcAb, g.ab.map((v, i) => {
          const n = Math.max(0, Math.min(100, Number(v) || 0));
          return `<div class="abar"><span class="an">${ABL[i]}</span>` +
            `<span class="at"><i style="width:${n}%"></i></span><span class="av">${n}</span></div>`;
        }).join('')) + '</div>';
    }

    if (g.s && g.s.length) {
      /* 技能区：默认唯一展开的一块（可在「我的」里改成收起），点标题行可临时收起 */
      const fcSk = isSectFold(dv);
      h += `<div class="${secCls(dv, 'sk')}"><h3>武将技能<small>共 ${g.s.length} 个</small></h3>` +
        foldWrap(fcSk, g.s.map((s) => {
          const k = KIND[s.type] || ['技能', 'k-passive'];
          return `<div class="skill">
            <div class="s-top"><span class="s-nm">${s.name}</span><span class="kind ${k[1]}">${k[0]}</span></div>
            ${s.oneSentenceDesc ? `<div class="s-one">${s.oneSentenceDesc}</div>` : ''}
            <div class="s-org">${s.description || '（原文缺失）'}</div>
          </div>`;
        }).join('')) + '</div>';
    }

    /* 移动版 / 国际服武将攻略：5 项固定字段，全部取自客户端本体配置
         移动版 tools/extract_msgs_guide.py｜国际服 tools/sync_gjf_guide.py
         FitRole    → 身份适性（+ winrate 官方胜率，与游戏「攻略」页同一行）
         character_intensity → 强力指数 1-10
         Strategy   → 武将特点
         KeyCard    → 关键卡牌
         SpellUsage → 简要打法（原文带 1./2./3. 分行，按行渲染）
       与「武将台词」同级：同一个 .sect-fold，点标题行可折叠。
       ★ 2026-11-24 用户要求：详情页五个板块统一默认收起，这里不再带 .on。 */
    if ((dv === 'msgs' || dv === 'gjf') && (g.ft || g.kc || g.fit || g.su || g.pi)) {
      const pi = Math.max(0, Math.min(10, Number(g.pi) || 0));
      let rows = '';
      if (g.fit || g.wr) {
        rows += `<div class="gg-row"><span class="gg-k">身份适性</span><span class="gg-v">` +
          `${plain(g.fit) || '—'}${g.wr ? `<em>· 官方胜率 ${g.wr}%</em>` : ''}</span></div>`;
      }
      /* 适应模式：国际服攻略页有这一栏（身份场 / 斗地主 / 排位赛…），移动版没有 → 有值才出 */
      if (g.mode) {
        rows += `<div class="gg-row"><span class="gg-k">适应模式</span><span class="gg-v">${plain(g.mode)}</span></div>`;
      }
      if (pi) {
        rows += `<div class="gg-row"><span class="gg-k">强力指数</span><span class="gg-v">` +
          `<span class="gg-meter"><i style="width:${pi * 10}%"></i></span>` +
          `<b class="gg-num">${pi}</b><em>/ 10</em></span></div>`;
      }
      if (g.ft) rows += `<div class="gg-row"><span class="gg-k">武将特点</span><span class="gg-v">${plain(g.ft)}</span></div>`;
      if (g.kc) rows += `<div class="gg-row"><span class="gg-k">关键卡牌</span><span class="gg-v">${plain(g.kc)}</span></div>`;
      if (g.su) rows += `<div class="gg-row"><span class="gg-k">简要打法</span><span class="gg-v gg-play">${plain(g.su)}</span></div>`;
      h += `<div class="${secCls(dv, 'gd')}"><h3>武将攻略<small>${pi ? `强力指数 ${pi}/10` : '官方攻略'}</small></h3>` +
        `<div class="fold-b"><div class="gg-list">${rows}</div></div></div>`;
    }

    /* 武将攻略：官方评分星级 + 定位 + 技能 FAQ（07 武将资料拆包产出，仅十周年有） */
    if (g.gd && (g.gd.pos || g.gd.score || (g.gd.faq || []).length)) {
      const gd = g.gd;
      const faq = gd.faq || [];
      const star = Math.max(0, Math.min(5, Number(gd.star) || 0));
      const fcGd = isSectFold(dv);      // 2026-11-24：攻略区默认折叠
      h += `<div class="${secCls(dv, 'gd')}"><h3>武将攻略</h3>` + (fcGd ? '<div class="fold-b">' : '');
      if (gd.score || star) {
        h += '<div class="gd-rate">' +
          (gd.score ? `<span class="gd-score">${gd.score}<small>/100</small></span>` : '') +
          (star ? `<span class="gd-star" aria-label="官方星级 ${star} 星">${'★'.repeat(star)}${'☆'.repeat(5 - star)}</span>` : '') +
          '</div>';
      }
      /* pos 与顶部「武将特点」同源，相同时不重复铺一遍 */
      if (gd.pos && gd.pos !== g.ft) h += `<div class="prose">${gd.pos}</div>`;
      if (faq.length) {
        h += `<details class="faq"><summary>技能 FAQ<small>${faq.length} 条</small></summary>` +
          faq.map((it) => `<div class="faq-item"><div class="fq">${it.q}</div>` +
            (it.a ? `<div class="fa">${it.a}</div>` : '') + '</div>').join('') +
          '</details>';
      }
      h += (fcGd ? '</div>' : '') + '</div>';
    }

    /* OL 版武将攻略：官方 RolePoint 文本 + 官方人物关系（无评分/FAQ，OL 官方数据只有这些） */
    if (dv === 'sgsol' && (g.ft || ((g.fr || []).length))) {
      const fcOl = isSectFold(dv);       // 2026-11-24：攻略区默认折叠
      h += `<div class="${secCls(dv, 'gd')}"><h3>武将攻略</h3>`;
      if (fcOl) h += '<div class="fold-b">';
      if (g.ft) h += `<div class="prose">${g.ft}</div>`;
      if ((g.fr || []).length) h += `<div class="note">人物关系：${g.fr.join('、')}</div>`;
      h += (fcOl ? '</div>' : '') + '</div>';
    }

    /* 台词区的语音播放已于 2026-11-18 关闭（皮肤语音各服覆盖不全，缺的皮肤没按钮更乱）。
       语音资源仍在本地：images/{sgsol|msgs}/voice/ 下（889M，未打进 App / 线上站）。
       将来要恢复播放：把下面 olv 分支重新接上 data-voices 按钮，并按运行环境判定
       （本地 localhost / 局域网 IP / file:// 才播；App 内 WebView 与线上站不播）。 */
    const qk = Object.keys(g.q || {});
    const olv = (OLV_FOLD_VERS.indexOf(dv) >= 0 && (g.olv || []).length) ? g.olv : null;
    if (olv) {
      /* OL/移动版 官方台词：按「经典形象 + 各皮肤」分组，条目标题是技能名/阵亡/胜利。
         2026-11-18 起台词区不再提供 ▶ 播放（皮肤语音在各服覆盖不全，缺的皮肤没按钮反而更乱），
         au 数据仍留在库里以备将来恢复。 */
      const olvBody = olv.map((grp) => {
        const body = (grp.items || []).map((it) => {
          return `<div class="quote"><div class="qn">${it.k}</div><div class="qt">` +
            (it.lines || []).map((l) => `「${l}」`).join('') + '</div></div>';
        }).join('');
        return `<div class="olv-g">${grp.grp}</div>` + body;
      }).join('');
      /* 台词量大（移动版平均 4.7 组 / 17 条，OL 3.2 组 / 18 条，十周年 4.9 组 / 24 条，
         欢乐杀 1.4 组 / 7.6 条，多的 60+ 条），会把生平和皮肤挤到很下面，
         所以默认折叠，点标题展开。凡是带 olv 的服务器都折叠。 */
      {
        const nLine = olv.reduce((s, gr) => s + (gr.items || []).reduce((t, it) => t + (it.lines || []).length, 0), 0);
        h += `<div class="${secCls(dv, 'q')}"><h3>武将台词<small>共 ${olv.length} 组 · ${nLine} 条</small></h3>` +
          `<div class="fold-b">` + olvBody + '</div></div>';
      }
    } else if (qk.length) {
      /* 台词来源（g.qs）不在页面平铺（硬规则）：统一归入免责声明弹窗。
         同上，2026-11-18 起不再出 ▶。 */
      const fcQ = isSectFold(dv);        // 2026-11-24：台词汇总同样默认折叠
      h += `<div class="${secCls(dv, 'q')}"><h3>武将台词</h3>` +
        foldWrap(fcQ, qk.map((k) => {
          return `<div class="quote"><div class="qn">${k}</div><div class="qt">` +
            g.q[k].split('/').filter(Boolean).map((l) => `「${l}」`).join('') + '</div></div>';
        }).join('')) + '</div>';
    } else {
      h += `<div class="${secCls(dv, 'q')}"><h3>武将台词</h3>` +
        foldWrap(isSectFold(dv), '<div class="note">该武将暂未收录台词</div>') + '</div>';
    }

    /* OL 官方战功诗（x 字段，#### 拆两句）—— 2026-11-24 同进折叠体系，默认收起 */
    if (dv === 'sgsol' && (g.gw || []).length) {
      const fcGw = isSectFold(dv);
      h += `<div class="${secCls(dv, 'gw')}"><h3>武将战功</h3>` +
        foldWrap(fcGw, `<div class="quote"><div class="qn">战功诗</div><div class="qt">` +
          g.gw.map((l) => `「${l}」`).join('') + '</div></div>') + '</div>';
    }

    /* 移动版：官方「武将典故」——游戏内「简介」页原文（tools/fetch_msgs_dg.py
       抓 sgs 官网 hero-detail 的 hero-intro，已与游戏截图逐字核对）。
       它与「武将生平」常同源，重合时只出典故，不重复铺两段。 */
    const _flatTxt = (s) => (s || '').replace(/\[[^\]]*\]/g, '')
      .replace(/[\s\u3000，。；：、！？,.!?:;"'“”‘’（）()《》〈〉·—…]/g, '');
    const _sameTxt = (a, b) => {
      const A = _flatTxt(a), B = _flatTxt(b);
      if (!A || !B) return false;
      if (A === B) return true;
      const n = Math.min(A.length, B.length);
      let i = 0;
      while (i < n && A[i] === B[i]) i += 1;
      return i >= Math.min(24, n * 0.6);
    };
    const dgTxt = (dv === 'msgs' && g.dg) ? g.dg : '';
    /* 典故被用户关掉时，等价于「没有典故」：下面生平的「同源去重」不再拿它比对，
       否则两段本来就重复的武将，关掉典故会把生平也一起吃掉。 */
    if (dgTxt) {
      const fcDg = isSectFold(dv);       // 2026-11-24：典故默认折叠
      h += `<div class="${secCls(dv, 'dg')}"><h3>武将典故</h3>` +
        foldWrap(fcDg, `<div class="prose">${dgTxt}</div>`) + '</div>';
    }
    /* 生平只在「比典故明显更长」时补一段：同源重复或更短的一句话简介就不铺了 */
    if (g.bio && (!dgTxt
      ? true
      : (!_sameTxt(dgTxt, g.bio) && _flatTxt(g.bio).length >= _flatTxt(dgTxt).length * 1.1))) {
      const fcBio = isSectFold(dv);      // 2026-11-24：生平默认折叠
      h += `<div class="${secCls(dv, 'bio')}"><h3>武将生平</h3>` +
        foldWrap(fcBio, `<div class="prose">${g.bio}</div>`) + '</div>';
    }

    /* OL/移动版/国际服 皮肤带官方名称 + 画师（skn 与 sk 一一对应，索引不破坏大图查看器）
       国际服的皮肤来自拆包 skin.lua（chrList 展开：一张皮肤挂在它的所有武将版本上），
       结构与 OL 完全同构 → 共用同一套渲染与大图查看器 */
    const sknList = g.skn || [];
    const skImgList = g.sk || [];
    if ((dv === 'sgsol' || dv === 'msgs' || dv === 'gjf') && sknList.length) {
      /* 有名称就当皮肤区存在：全量版 skImgList 有图，照旧出图；
         轻量版装配期清空了 sk 只剩 skn → 出「只有名字」的文字格，点开进查看器翻名字。 */
      h += `<div class="sect"><div class="sk-head"><h3>武将皮肤<small>共 ${sknList.length} 张</small></h3>` +
        `<span class="sk-hint">${skImgList.length ? '左右滑动 · 点击看大图' : '轻量版仅列皮肤名'}</span></div><div class="skins">` +
        sknList.map((s, i) => skImgList.length
          ? `<figure class="skfig"><img loading="lazy" src="${imgV(s.img, dv)}" alt="${g.n}·${s.n}" data-ski="${i}" onerror="this.closest('figure').remove()">` +
            `<figcaption>${s.n || ''}${s.painter ? `<small>${s.painter}</small>` : ''}</figcaption></figure>`
          : `<figure class="skfig no-img" data-ski="${i}"><figcaption>${s.n || ''}</figcaption></figure>`
        ).join('') +
        '</div></div>';
    } else if (skImgList.length) {
      h += `<div class="sect"><div class="sk-head"><h3>武将皮肤<small>共 ${skImgList.length} 张</small></h3>` +
        `<span class="sk-hint">左右滑动 · 点击看大图</span></div><div class="skins">` +
        skImgList.map((u, i) => `<img loading="lazy" src="${imgV(u, dv)}" alt="${g.n}皮肤${i + 1}" data-ski="${i}"
          onerror="this.remove()">`).join('') +
        '</div></div>';
    }
    if ((g.ot || []).length) h += `<div class="note">官方定位标签：${g.ot.join('、')}</div>`;
    return h;
  }

  /* open(id, ver)：ver 缺省=当前浏览版本（原路径完全同步，行为不变）；
     指定他版时按需拉取那版数据后原地打开详情 —— 不切版本 Tab，页面停在搜索结果上。 */
  function open(id, ver) {
    const v = ver || V.id;
    const gs = generalsOf(v);
    if (!gs) {
      ensureVersionData(v)
        .then(() => open(id, v))
        .catch(() => toast('该版本数据载入失败，请检查网络'));
      return;
    }
    const g = gs.find((x) => x.id === id);
    if (!g) { toast('该版本未收录此武将'); return; }
    currentDetail = { v, id };
    pushHistory(g, v);
    document.querySelector('.d-actions').hidden = false;
    $('sheetBody').innerHTML = detailHTML(g);
    renderFavBtn();
    sheetTab = document.body.dataset.tab || 'heroes';   // 记住从哪个 Tab 点开的（底部切换后回来能原样恢复）
    sheetScroll = 0;
    $('sheet').hidden = false;
    $('mask').hidden = false;
    document.body.classList.add('sheet-open');
    $('sheet').scrollTop = 0;
    document.body.style.overflow = 'hidden';
    renderPstats();
  }
  function close() {
    $('sheet').hidden = true;
    $('mask').hidden = true;
    document.querySelector('.d-actions').hidden = false;   // 百科侧会隐藏，关闭时一律还原
    document.body.classList.remove('sheet-open');
    currentDetail = null;
    sheetTab = null;                                    // 真正关闭：归属关系一并清掉
    sheetScroll = 0;
    document.body.style.overflow = '';
  }
  /* 详情页与底部 Tab 的关系（2026-10-14 用户报的「详情页压住我的/首页」）：
     底栏 z-index(50) 高于详情遮罩(30)，所以详情开着时底栏照样可点 —— 点了会切页面，
     但详情浮层一直盖在上面。这里改为：切走的 Tab ≠ 详情归属 Tab 时「挂起」（只隐藏，
     不销毁内容/不丢滚动位置），回到归属 Tab 再原样恢复；真正关闭仍只由 ✕/遮罩/下滑/Esc 触发。 */
  function syncSheetTab(tab) {
    if (!sheetTab) return;
    if (tab === sheetTab) {
      if ($('sheet').hidden) {                          // 回到归属 Tab：恢复
        $('sheet').hidden = false;
        $('mask').hidden = false;
        document.body.classList.add('sheet-open');
        $('sheet').scrollTop = sheetScroll;
        document.body.style.overflow = 'hidden';
      }
    } else if (!$('sheet').hidden) {                    // 切到别的 Tab：挂起（保留 currentDetail 与内容）
      sheetScroll = $('sheet').scrollTop;
      $('sheet').hidden = true;
      $('mask').hidden = true;
      document.body.classList.remove('sheet-open');
      document.body.style.overflow = '';
    }
  }
  /* ============ 皮肤全屏查看器 ============ */
  let skList = [], skIdx = 0, skHero = '', skNames = [];
  function renderSkin() {
    const im = $('skImg');
    /* 说明条只输出「武将名 · 序号 / 总数 · 《皮肤名》」。
       刻意不再渲染 skn[].tn：该字段在移动版里装的是「武将生平」（332/1402 张），
       渲染出来就是皮肤查看器里冒出武将生平（2026-10-14 用户报的 bug）。
       OL 侧它本是皮肤台词/插图说明（仅 14/2116 张），样式 .skview .sk-tn 仍保留备用。 */
    const g = detailHero();
    const skn = (g && (g.skn || [])[skIdx]) || null;
    /* 轻量版分支：没有皮肤图（装配期已剔除各库 sk 目录），只翻名字。
       隐藏 <img>，把说明条换成「第 n / 共 m 张 · 《皮肤名》」，并提示未内置图。 */
    if (!skList.length) {
      const total = skNames.length;
      im.onerror = null;
      im.removeAttribute('src');
      im.alt = '';
      $('skview').classList.add('no-img');
      /* 排成一张居中的「皮肤名片」：大号皮肤名 + 武将/序号 + 一行说明。
         不直接丢一行小字，否则满屏深色里只有一句话，看着像加载失败。 */
      $('skCap').innerHTML =
        (skn && skn.n ? `<b class="sk-lite-name">《${skn.n}》</b>` : '') +
        `<span class="sk-lite-sub">${skHero} · ${skIdx + 1} / ${total}</span>` +
        '<span class="sk-lite-tag">轻量版未内置皮肤图</span>';
      $('skPrev').disabled = total < 2;
      $('skNext').disabled = total < 2;
      return;
    }
    $('skview').classList.remove('no-img');
    im.onerror = () => { $('skCap').textContent = '该皮肤图片暂缺'; im.removeAttribute('src'); };
    im.src = skList[skIdx];
    im.alt = `${skHero}皮肤 ${skIdx + 1}${skn && skn.n ? `·${skn.n}` : ''}`;
    $('skCap').innerHTML = `${skHero} · ${skIdx + 1} / ${skList.length}${skn && skn.n ? ` · 《${skn.n}》` : ''}`;
    $('skPrev').disabled = skList.length < 2;
    $('skNext').disabled = skList.length < 2;
  }
  function openSkins(startIdx) {
    const g = detailHero();
    /* 全量版：g.sk 有图，行为与原先完全一致。
       轻量版：装配期把 g.sk 清空、保留 g.skn 的名称 → 这里允许「只有名字没有图」也能打开，
       查看器降级成翻皮肤名（见 renderSkin 里 skList 为空的分支）。 */
    const hasImg = !!(g && g.sk && g.sk.length);
    const hasName = !!(g && g.skn && g.skn.length);
    if (!g || (!hasImg && !hasName)) return;
    skList = hasImg ? g.sk.map((u) => imgV(u, itemVer(g))) : [];
    skNames = hasName ? g.skn.map((x) => x.n || '') : [];
    const total = skList.length || skNames.length;
    skIdx = Math.min(Math.max(0, startIdx || 0), total - 1);
    skHero = g.n;
    renderSkin();
    $('skview').hidden = false;
  }
  function closeSkins() { $('skview').hidden = true; }
  function skinStep(d) {
    if (skList.length < 2) return;
    skIdx = (skIdx + d + skList.length) % skList.length;
    renderSkin();
  }

  function shareCard() {
    if (!currentDetail) return;
    const g = detailHero();
    if (!g) return;
    const skills = (g.s || []).map((s) => s.name).join('、');
    // 「三分归晋·武将速查」是应用自己的旧名，对外分享沿用；
    // 新月集不是官方服，分享时把来源写成它自己的分类，免得被当成某个服务器
    const dv = (currentDetail && currentDetail.v) || V.id;   // 详情可能来自他版/新月集，不能看 V.id
    const src = dv === 'fks' ? '新月集·玩家整理合集' : '三分归晋·武将速查';
    const text = `【${g.n} · ${g.t || ''}】${KN[g.k] || ''}势力 · ${g.gr} · 技能：${skills}（来自 ${src}）`;
    const done = () => toast('武将卡已复制到剪贴板');
    if (navigator.share) {
      navigator.share({ title: g.n, text }).catch(() => {});
    } else if (navigator.clipboard) {
      navigator.clipboard.writeText(text).then(done, () => toast('复制失败'));
    } else { toast('当前环境不支持分享'); }
  }

  /* ============ 右侧索引条（up/003 一.3；up/010 起带游戏序号的版本改成分组跳转） ============ */
  /* 分组跳转条的短标签：≤2 字照用；「SP1/国1/袖余/君主/其他」这类 3-4 字且以数字收尾的短名照用；
     「一将成名2011」取年份后两位；其余取前 2 字 */
  function shortLamp(s) {
    s = String(s || '');
    if (s.length <= 2) return s;
    if (s.length <= 4 && /\d$/.test(s)) return s;
    const m = s.match(/(\d{4})$/);
    if (m) return m[1].slice(2);
    return s.slice(0, 2);
  }
  /* 条目在「指定包」里是否属于小灯 sub：聚合型包（移动版国战/稀有专属/1V1）同一条目在不同包里
     属于不同小灯，数据里 pk[包] = {o:包内序, s:主小灯, sl?:[多灯]（如 824 同时在老友季与稀有）}；
     没有 pk 的旧版本数据回退到全局 sp —— 行为完全不变 */
  function inSub(g, sub, packId) {
    const p = packId || state.pack;
    const e = (g.pk && p && g.pk[p]) || null;
    if (e) return e.sl ? e.sl.indexOf(sub) >= 0 : e.s === sub;
    return g.sp === sub;
  }
  /* 排序键：选中包时按「该包内序」，否则按全局游戏内序号（未选包/其它版本行为不变） */
  function ordKey(g) {
    const p = state.pack;
    if (p && g.pk && g.pk[p]) return g.pk[p].o;
    // 无游戏内序号的条目（未入收集树）排末尾：ord 缺省或为 null 都按 1e9 算
    // （写 null 不兜底会被 `null - n` 当 0 排到最前，2026-10-14 国际服踩过）
    return (g.ord === undefined || g.ord === null) ? 1e9 : g.ord;
  }
  /* 游戏顺序下的跳转分组：未选包 → 9 个大包；选中包且有二级小灯 → 该包的小灯。
     小灯过多（群英荟萃 37 个）就不出条，交给二级标签行。 */
  /* 返回：null = 用 A-Z（非游戏顺序版本）；[] = 不出条；非空 = 分组跳转 */
  function jumpGroups() {
    if (!HAS_ORD) return null;
    if (state.sub) return [];             // 已选小灯：当前视图里没有可跳的其它小灯
    const out = [];
    if (state.pack) {
      const p = PACKS.find((x) => x.id === state.pack);
      const kids = (p && p.children) || [];
      if (!kids.length || kids.length > 16) return null;   // 小灯过多（群英荟萃 37）→ 退回 A-Z
      for (const c of kids) {
        const i = VG.items.findIndex((g) => inSub(g, c.id, state.pack));
        if (i >= 0) out.push({ label: shortLamp(c.label), i });
      }
    } else {
      for (const p of PACKS) {
        const i = VG.items.findIndex((g) => g.p === p.id);
        if (i >= 0) out.push({ label: shortLamp(p.label), i });
      }
    }
    // 条目太少没有跳转价值。
    // 一级包超过 16 个时（新月集 17 个）这条两字标签导航会顶满整个侧边、还挡卡片，
    // 不如不显示 —— 上方包 chip 行本身可以横向滚。≤16 的库（OL 15 / 移动版 14 …）行为不变。
    return out.length > 1 && out.length <= 16 ? out : [];
  }
  function renderPybar() {
    const bar = $('pybar');
    // 搜索态不出索引条：结果按相关度排，跨版本条目也没有分组
    // 「最新更新」同理：10 位来自不同库，首字母/包分组都只对当前版本成立，出来就是错的
    const show = document.body.dataset.tab === 'heroes' && !state.q.trim() && !state.newOnly && VG.items.length > 8;
    const grp = show ? jumpGroups() : null;
    if (!show || (grp && !grp.length)) {
      bar.hidden = true; bar._grp = null; return;   // 隐藏时清掉分组，避免残留下标被误用
    }
    bar.hidden = false;
    bar._grp = (grp && grp.length) ? grp : null;
    bar.classList.toggle('group', !!bar._grp);
    bar.innerHTML = bar._grp
      ? bar._grp.map((x, i) => `<b data-jd="${i}">${esc(x.label)}</b>`).join('')
      : AZ.map((L) => `<b data-l="${L}">${L}</b>`).join('');
  }
  function scrollToItem(idx, tip) {
    if (idx < 0) return;
    const row = Math.floor(idx / VG.cols);
    const y = window.scrollY + $('grid').getBoundingClientRect().top + VG.pt + row * VG.rowH - 130;
    window.scrollTo(0, Math.max(0, y));
    showPyTip(tip);
  }
  function pyJumpIdx(i) {
    const bar = $('pybar'), g = bar._grp && bar._grp[i];
    if (g) scrollToItem(g.i, g.label);
  }
  function pyJump(L) {
    scrollToItem(VG.items.findIndex((g) => (PYINI.get(g.id) || 'Z') === L), L);
  }
  function showPyTip(L) {
    const t = $('pyTip');
    t.textContent = L;
    t.classList.add('show');
    clearTimeout(pyTipT);
    pyTipT = setTimeout(() => t.classList.remove('show'), 620);
  }
  function updatePyHighlight() {
    const bar = $('pybar');
    if (bar.hidden || !VG.items.length) return;
    const rect = $('grid').getBoundingClientRect();
    const top = Math.max(0, Math.floor((Math.max(0, -rect.top + 140) - VG.pt) / VG.rowH)) * VG.cols;
    if (bar._grp) {
      let cur = -1;
      bar._grp.forEach((x, i) => { if (x.i <= top) cur = i; });
      for (const b of bar.children) b.classList.toggle('on', Number(b.dataset.jd) === cur);
      return;
    }
    const g = VG.items[top];
    const L = g ? (PYINI.get(g.id) || '') : '';
    for (const b of bar.children) b.classList.toggle('on', b.dataset.l === L);
  }
  function initPybar() {
    const bar = $('pybar');
    const hitAt = (x, y) => {
      const el = document.elementFromPoint(x, y);
      return (el && el.dataset) ? { l: el.dataset.l, jd: el.dataset.jd } : null;
    };
    const move = (e) => {
      const t = e.touches[0], h = hitAt(t.clientX, t.clientY);
      if (!h) return;
      if (h.jd !== undefined) pyJumpIdx(Number(h.jd));
      else if (h.l) pyJump(h.l);
      else return;
      e.preventDefault();
    };
    bar.addEventListener('touchstart', move, { passive: false });
    bar.addEventListener('touchmove', move, { passive: false });
    bar.addEventListener('click', (e) => {
      const j = e.target.closest('[data-jd]');
      if (j) { pyJumpIdx(Number(j.dataset.jd)); return; }
      const b = e.target.closest('[data-l]');
      if (b) pyJump(b.dataset.l);
    });
  }

  /* ============ TabBar 朱砂墨点吸附（up/003 三.2） ============ */
  function placeTabDot() {
    const dot = $('tabDot'), act = document.querySelector('.tabbar .tab.active');
    if (!dot) return;
    if (!act) { dot.style.opacity = '0'; return; }   // 牌库/资讯等无 Tab 页：墨点隐藏，避免残留在旧位置
    /* ★ 2026-11-25 叠放槽里不出墨点：那一格里「武将 / 百科」两行名字已经用朱砂标了当前，
       墨点（bottom:6px 的一条 3px 短线）会正好压在下行「百科」的字脚上，看起来像条下划线。 */
    if (act.closest('.tab-slot')) { dot.style.opacity = '0'; return; }
    dot.style.opacity = '';
    const tb = document.querySelector('.tabbar').getBoundingClientRect();
    const ab = act.getBoundingClientRect();
    const w = Math.min(26, ab.width * 0.32);
    dot.style.width = w + 'px';
    dot.style.transform = `translateX(${(ab.left + ab.width / 2 - tb.left - w / 2).toFixed(1)}px)`;
  }

  /* ============ 收藏 · 宣纸横幅（up/003 二.3） ============ */
  function showFavBanner(text) {
    const b = $('favBanner');
    $('favBannerText').textContent = text;
    b.classList.add('show');
    clearTimeout(favBT);
    favBT = setTimeout(() => b.classList.remove('show'), 1500);
  }

  /* ============ 详情弹窗手势（up/003 二.2）
   * 纵轴：顶部向下拖拽 → 跟手位移（阻尼递减）+ 遮罩透明度联动，超阈值甩下关闭，否则回弹。
   * 与内容滚动共存：仅 scrollTop≤0 时进入拖拽。
   * 横轴：左右轻滑切换相邻武将已按用户要求取消（2026-10-12）。 ============ */
  function initSheetGestures() {
    const sheet = $('sheet'), mask = $('mask');
    let dragging = false;
    onGesture(sheet, {
      onMove({ dy, axis, ev }) {
        if (!currentDetail) return;
        if (axis === 'y' && sheet.scrollTop <= 0 && dy > 0) {
          dragging = true;
          ev.preventDefault();
          sheet.classList.add('gdrag');
          const damp = 1 - Math.min(dy / 640, 0.55);  // 越拉越涩的回弹阻尼
          sheet.style.transform = `translate(-50%, calc(-50% + ${(dy * damp).toFixed(1)}px))`;
          mask.style.opacity = String(Math.max(0.12, 0.52 - dy / 520));
        }
      },
      onEnd({ dy, fast }) {
        if (dragging) {
          sheet.classList.remove('gdrag');
          sheet.classList.add('gspring');
          sheet.style.transform = '';
          mask.style.opacity = '';
          setTimeout(() => sheet.classList.remove('gspring'), 280);
          if (dy > 110 || (fast && dy > 60)) close();
        }
        dragging = false;
      }
    });
  }

  /* ============ 版本百科（科普面板「全版本区分」的唯一版本数据源） ============
     ★ 加新版本只改这一张表 —— 往 KEPU_VERS 加一条，面板里的版本枚举、名单、
       计数、入坑建议、以及最后的「本图鉴收录对账」全部自动跟上，不用再翻改文案。
     字段：
       id        与 data/index.json 的 versions[].id 对齐（对账用，必须一致）
       name      全称             aka      别名
       blurb     四字卖点（拼副标题用）
       plat      平台与互通       platNote 互通的补充（可空）
       play      玩法与定位       pay      氪金 / 平民友好度
       art       画风与 UI        advice   入坑建议
       adviceTip 建议的补充提醒（可空）
     ⚠ 文案里**不要写死版本个数**（别出现「四／五大」这类计数），一律用 KEPU_VERS.length 现算；
       也不要用相对说法（如「另外 N 款」），改成「各版本 / 其余版本」，加版本才不用回改。
     图鉴里存在但不属于「独立游戏版本」的条目（未实装等）由 KEPU_NONVER 排除。 */
  /* fks「新月集」不是官方服务器，是玩家整理的开源武将合集，故与未实装一样排除在
     「独立游戏版本」科普与对账之外（它有自己的免责说明，见 index.html 数据来源声明）。 */
  const KEPU_NONVER = ['unreleased', 'fks'];
  const KEPU_VERS = [
    { id: 'sgsol', name: '三国杀OL', aka: '老杀 / 经典服', blurb: 'OL复古休闲',
      plat: 'PC 网页端 + OL 互通版 App，<b>双端数据互通</b>',
      platNote: '各版本中唯一官方互通的',
      play: '氛围平和，主打<b>国战休闲</b>；武将多为"进回合才发挥"的传统节奏，经典味最浓',
      pay: '主打国战休闲、传统节奏，属于"慢热但稳"的那类',
      art: '画风复古经典 + 传统 UI，<b>立绘未和谐</b>——老玩家的"白月光"',
      advice: '想找经典味 / 常驻 PC 端 / 爱打国战休闲' },
    { id: 'msgs', name: '手机三国杀', aka: '手杀 / 移动版', blurb: '手杀快节奏',
      plat: '纯手机端（App / 渠道服），<b>独立服务器</b>',
      platNote: '渠道服与官服之间也不互通',
      play: '<b>移动端主力</b>，主打<b>斗地主与军八</b>，追求<b>快节奏对抗</b>',
      pay: '<b>氪金点密集，白嫖体验艰难</b>——各版本里对平民最"劝退"的一档',
      art: '界面与 OL 互通版（重制版）同源风格，为移动端快节奏对抗优化',
      advice: '主力用手机玩 / 就爱斗地主、军八的快节奏 PVP',
      adviceTip: '做好氪金心理准备，或接受白嫖慢节奏' },
    { id: 'sgs', name: '三国杀：一将成名', aka: '新杀 / 十周年', blurb: '新杀玩法多',
      plat: '网页、Android、iOS 三端，<b>独立服务器</b>',
      platNote: '',
      play: '<b>玩法最丰富</b>，主打大量 <b>PVE</b>、<b>自走棋</b>、<b>肉鸽闯关</b>等内容',
      pay: '<b>对新手友好，低氪即可获取大量武将</b>，入坑门槛最低；代价是<b>强度膨胀快</b>——今天的新武将，可能就是明天的"时代眼泪"',
      art: '<b>新国风美术</b>，视觉表现最"新"，立绘与整体包装最贴近当下审美',
      advice: '纯新手入坑 / 喜欢 PVE、自走棋、肉鸽闯关 / 想低氪攒武将',
      adviceTip: '接受强度膨胀快的现实' },
    { id: 'hlsgs', name: '欢乐三国杀', aka: '欢杀 / 宝宝杀', blurb: '欢杀Q版养猫',
      plat: '纯手机端（App / 小程序），<b>独立服务器</b>',
      platNote: '',
      play: '<b>轻量化休闲</b>，特色是<b>模拟经营</b>（<b>家园养猫</b>等）；武将强度整体偏高，更偏"收集与养成的爽感"',
      pay: '走休闲养成路线，乐趣在<b>家园模拟经营</b>；注意其<b>武将数值天花板是各版本里最高的</b>',
      art: '<b>Q 版可爱画风</b>，萌系休闲路线，和其余版本"一眼就能区分"',
      advice: '只想轻松挂机休闲 / 爱模拟经营、家园养猫 / 吃 Q 版画风',
      adviceTip: '接受玩家群体较小的现状' },
    { id: 'gjf', name: '三国杀国际服', aka: '繁中版 / 台服', blurb: '国际服繁中独占',
      plat: '纯手机端（面向港澳台及海外），<b>独立服务器</b>',
      platNote: '由台湾代理商<b>独立运营</b>（官网 sanguosha.com.tw），<b>与国服数据完全不互通</b>；界面为繁体中文，客户端可切英文 / 日文',
      play: '身份局 + <b>2V2 排位</b>（月赛季）为主；独占<b>「萌鬼敲门」</b>（塔防 + 非对称竞技）、<b>「太虚幻境」</b>（PVE 闯关）、1V1 龙争虎斗；<b>支持单机模式</b>（不联网也能打）',
      pay: '独立运营，活动与卡池节奏自成一套，不与国服同步',
      art: '<b>国风写实</b>立绘 + 繁体界面，支持<b>动态造型</b>与皮肤切换；有独占卡面（如全新插画的 <b>SP 袁术</b>）与专属武将（<b>侠刘备、侠夏侯惇、侠徐庶</b>等「武侠篇」）',
      advice: '港澳台 / 海外玩家 / 想要繁体界面 / 喜欢收藏独占 SP 卡与专属武将',
      adviceTip: '国服玩家需另装客户端、跨区登录' },
    { id: 'wxmini', name: '三国杀小程序', aka: '微信小程序版', blurb: '微信点开即玩',
      plat: '微信小程序（微信内直接搜索即玩），<b>独立服务器</b>',
      platNote: '无需下载 App，微信里点开就玩；数据与各版本完全不互通',
      play: '主<b>身份场 / 斗地主 / 2v2 / PVE</b>（年兽、活动关卡）；<b>没有传统主公技</b>——主公技是它自己的一套机制（每轮开始时选一名角色生效）',
      pay: '按 <b>8 个系列</b>（志 / 极 / 万象 / 界限 / 限定 / 神话 / 一将 / 标准）收集武将，招募 / 活动 / 将魂合成并行',
      art: '立绘与各版本同源但走<b>轻量压缩</b>，界面为小程序原生风格，点开即玩、几乎不占存储',
      advice: '想微信里点开就玩 / 拉朋友开黑最省事 / 设备跑不动 App',
      adviceTip: '技能措辞是官方精简改写版，与其它版本不一致；对账以本库收录的原文为准' }
  ];

  /* 版本名单渲染：每个版本生成一句 <li>，各节共用 */
  const verLis = (fn) => KEPU_VERS.map((v) => `<li>${fn(v)}</li>`).join('');
  const VER_N = KEPU_VERS.length;

  /* ============ 历史科普弹窗（KepuModal · 数据驱动，加选题往 KEPU_TOPICS 加一项即可） ============
     ★ 每个选题在首页「功能特色」都有一张**独立入口卡**（见 index.html 的 .mods），
       弹窗一次只渲染被点开的那一节，**不再有选题 Tab 条**。所以新增选题时：
       ① KEPU_TOPICS 加一条（id / seal / nav / short / title / sub / sections）；
       ② 首页 .mods 加一张 <button class="mod" id="modXxx">；
       ③ 下面绑定 $('modXxx').addEventListener('click', () => openKepu('id'))。
     nav  = 弹窗顶部标题（＝用户点进来的那张卡的名称） */
  const KEPU_TOPICS = [
    {
      id: 'versions2026',
      seal: '科',
      nav: '三国杀科普',
      short: '全版本区分',
      title: '2026 三国杀全版本区分',
      sub: `${KEPU_VERS.map((v) => v.blurb).join(' · ')} —— ${VER_N} 个平行世界互不互通，选对版本不踩坑`,
      sections: [
        { h: '一、平台与数据互通：选版本前必看', html: `
          <p>先说结论：<b>${VER_N} 个版本 = ${VER_N} 款独立游戏</b>，账号、武将、充值<b>完全不互通</b>。</p>
          <ul>
            ${verLis((v) => `<b>${v.name}（${v.aka}）</b>：${v.plat}${v.platNote ? `——${v.platNote}` : ''}。`)}
          </ul>
          <p class="kp-note">一句话：在任何一款里氪的金、攒的将，都<b>带不进另外 ${VER_N - 1} 款</b>；换版本 = 重新开始。</p>` },
        { h: '二、官网各入口的真相：OL经典版、重制版与一将成名', html: `
          <p>OL 官网看着有三个入口，实际只对应<b>两款独立游戏</b>：</p>
          <ul>
            <li><b>「三国杀OL-经典版」</b>：面向<b>PC端老玩家</b>，保留<b>传统UI</b>，<b>立绘未和谐</b>——原汁原味的老杀。</li>
            <li><b>「三国杀OL-重制版」</b>：本质是面向移动端的<b>《三国杀OL互通版》入口</b>，UI与手机端一致，<b>数据与PC端互通</b>；但<b>部分立绘做了"和谐"处理</b>。</li>
            <li><b>「三国杀：一将成名」</b>：<b>完全独立的另一款游戏</b>（即十周年/新杀），<b>独立服务器，与OL不互通</b>——挂在OL官网下，只是"一家人名字像"。</li>
          </ul>
          <p>那为什么在这个官网上<b>找不到手杀、欢杀和国际服</b>？因为它们<b>都是完全独立的游戏</b>，各自另有官网——手杀 <b>m.sanguosha.com</b>、国际服（繁中版）<b>sanguosha.com.tw</b>，自然不会出现在 OL 官网里。</p>` },
        { h: `三、${VER_N} 个版本的核心玩法与定位`, html: `
          <ul>
            ${verLis((v) => `<b>${v.aka}</b>：${v.play}。`)}
          </ul>` },
        { h: '四、画风与UI：视觉的第一印象', html: `
          <ul>
            ${verLis((v) => `<b>${v.aka.split(' / ')[0]}</b>：${v.art}。`)}
          </ul>` },
        { h: '五、本图鉴收录对账', html: `
          <p>下面把<b>本图鉴实际收录的全部版本</b>逐一列出来，与本文自动对账。若本文还没介绍到某个版本，这里会直接标出来：</p>
          <div id="kpVerAudit"><p class="kp-note">正在对账…</p></div>` }
      ]
    },
    {
      id: 'series',
      seal: '系',
      nav: '武将系列类型',
      short: '武将类型',
      title: '武将类型科普：名字前面那个字是什么意思',
      sub: '界 · 谋 · 势 · 极 · 志 · 神 · SP · 星 · 威 · 族 · 魔 · 喵 —— 前缀 = 系列标记，也是同一个武将有好几个版本的根本原因',
      sections: [
        { h: '一、先立规矩：前缀 = 系列标记，不是名字', html: `
          <p>武将名前面那个字（<b>界</b>、<b>谋</b>、<b>势</b>…），是<b>系列（扩展包）标记</b>——它回答"这张牌出自哪个系列"，跟人物叫什么没关系。</p>
          <ul>
            <li><b>「曹植」和「界曹植」是两张不同的武将牌</b>：同一个人，两套技能、两种强度。本库里搜「曹植」会命中各版本各自的原版 + 界 + 御 + 乐 等一堆，这<b>不是重复数据，是"同名不同系列"</b>（搜索默认折成一张，点底部的「另有 N 版」展开）。</li>
            <li><b>前缀只在本版本内有效</b>：同一个「谋」字，手杀叫《<b>谋攻篇</b>》、十周年叫《<b>谋定天下</b>》、OL 干脆只叫《<b>谋</b>》——三版系列名不同、成员不同、强度也不同，<b>不能跨版本套用</b>。</li>
            <li><b>前缀还透露"新设计还是老将加强"</b>：看「界」就知道是老将强化版，「谋」「势」「威」这类基本是新设计，这是判断强度的第一手信息。</li>
          </ul>
          <table class="kp-table">
            <thead><tr><th>前缀</th><th>系列正式名</th><th>出现版本</th><th>本库收录</th></tr></thead>
            <tbody id="kpSeriesBody"><tr><td colspan="4" class="kp-note">统计载入中…</td></tr></tbody>
          </table>
          <p class="kp-note"><span id="kpSeriesDetail">统计载入中…</span><br>怎么归类：<b>看名字前缀</b>，同一个字在不同版本可能是不同系列；「乐进 / 乐綝 / 乐就」是曹魏人物、「武安国」是《演义》人物，不计入系列。另有 110 名 OL 国战专用版本写作「<b>国战</b>曹操」「<b>国战</b>司马懿」，见下文。</p>` },

        { h: '二、「界」——界限突破：所有系列的起点', html: `
          <p>官方全称《<b>三国杀标准版·界限突破</b>》，<b>2014 年 4 月由游卡桌游推出</b>（百度百科/官方产品资料）。</p>
          <ul>
            <li><b>它不是新武将，是把老标准将"加强"</b>：首批修改 18 张武将牌、新增 3 张，共 <b>21 名</b>，另附一张新装备牌【木牛流马】。</li>
            <li><b>为什么要有它</b>：扩展包越出越多、军争局节奏加快，标准版的曹操、关羽、张飞、司马懿等一批名将沦为"废柴"。官方用"界武将"回应玩家对名将强度的期待——所以界武将<b>技能名大多和老版一样，效果被改写得更强</b>（如界司马懿【反馈】改为每受 1 点伤害就拿一张牌、【鬼才】可用装备牌改判）。</li>
            <li><b>后来不止标准将</b>：各端把「一将成名」也做了界限突破，手杀专有包名「<b>界一将成名</b>」——界徐盛、界于禁、界李儒、界朱然、界钟会、界左慈、界步练师都出自这里。</li>
            <li><b>本库：界武将是数量最多的系列</b><span id="kpSeriesJie"></span>。</li>
          </ul>
          <p class="kp-note">一句话：<b>界 = 老熟人的加强版</b>。看到「界」先别当成新武将，它一定有一位"原版"存在。</p>` },

        { h: '三、「谋」——兵法里的第一条主线，也是最强的一批', html: `
          <p>「谋」来自《<b>孙子兵法·谋攻篇</b>》。它是各版本共同的主线，但各版做法完全不同：</p>
          <ul>
            <li><b>手杀《谋攻篇》</b>：官方"谋"系列，<b>引入了护甲值机制</b>，整体强度明显高于「界」。分 <b>5 个子包</b>，每个子包带来一种至今没在别处复用的"绝版机制"（见下表）。</li>
            <li><b>十周年《谋定天下》</b>：按人物典故分子组，共 11 组——冢虎狼顾（司马懿）、子敬邀刀（鲁肃）、毒士鸩计（贾诩）、周郎将计（周瑜）、奇佐论胜（郭嘉）、幼麟绝战（姜维）、武侯定南（诸葛亮南征）…</li>
            <li><b>OL 只叫《谋》</b>：谋姜维、谋关羽、谋太史慈、谋董卓、谋孙坚、谋袁绍。</li>
          </ul>
          <p>手杀《谋攻篇》五个子包的机制（据游卡官方社区《谋攻篇引入的相关机制及定义》）：</p>
          <table class="kp-table">
            <thead><tr><th>子包</th><th>机制</th><th>官方定义</th></tr></thead>
            <tbody>
              <tr><td class="kt-k">知</td><td class="kt-nw">标记</td><td>达成技能设定的条件后获得标记，累积到一定数量即触发收益／觉醒／使命成功／技能升级</td></tr>
              <tr><td class="kt-k">识</td><td class="kt-nw">谋弈</td><td>发动人与目标各从多个选项中选一项；目标若没选到与发动人对应的选项，发动人"攻城成功"，执行所选效果</td></tr>
              <tr><td class="kt-k">同</td><td class="kt-nw">协力</td><td>从"同仇／并进／疏财／勠力"中选一项，与一名角色共同完成，达成即执行后续效果</td></tr>
              <tr><td class="kt-k">虞</td><td class="kt-nw">护甲</td><td>护甲上限 5。<b>受到伤害时优先扣护甲</b>，护甲不足才扣体力；<b>失去体力无视护甲</b>（伤害结算照旧存在，只是扣在护甲上）</td></tr>
              <tr><td class="kt-k">能</td><td class="kt-nw">蓄力</td><td>蓄力技(X/Y)：X 为开局获得的蓄力标记数、Y 为上限，发动按条件消耗标记；一名角色有多个蓄力技时<b>共用同一批标记</b>，X、Y 分别相加</td></tr>
            </tbody>
          </table>
          <p>「协力」四项的具体门槛：</p>
          <div class="kp-row"><span class="kl">同仇</span>双方造成的伤害之和不小于 4 点</div>
          <div class="kp-row"><span class="kl">并进</span>双方摸牌数之和不小于 8 张</div>
          <div class="kp-row"><span class="kl">疏财</span>双方弃置的牌包含 4 种花色</div>
          <div class="kp-row"><span class="kl">勠力</span>双方使用或打出的牌包含 4 种花色</div>` },

        { h: '四、「势」——兵势篇：手杀起家，国际服也有', html: `
          <p>「势」= 手杀《<b>兵势篇</b>》（取《孙子兵法·兵势篇》）。本库 43 名：<b>移动版 29 · 国际服 14</b>——原本是手杀独占，国际服后来也同步收录了这批，跨版本对账时别只盯一个库。</p>
          <ul>
            <li><b>4 个子包</b>：势包 / 正包 / 奇包 / 节包。代表：势周瑜、势魏延、势于吉、势曹真、势太史慈、势陆郁生。</li>
            <li><b>系列机制「乘势」</b>：一种附加效果——在多分支效果的技能里，<b>如果每个分支的触发条件都被满足了，就额外触发"乘势"</b>。乘势是<b>强制触发</b>：锁定技不可自选是否触发，非锁定技只要满足了条件，执行完分支后必定触发。首发于势魏延，后续界严颜、势孙綝、谋陈泰等也有。</li>
          </ul>
          <p class="kp-note"><b>千万别把它和"势力"混淆</b>：「势」是系列（前缀）；魏、蜀、吴、群、晋、神才是<b>势力</b>。游戏术语里的"势力"写在武将牌左上角，决定国战的胜负条件；而"势"只是系列名。</p>` },

        { h: '五、「神」与「SP」——最容易被误解的两个', html: `
          <div class="kp-role"><h4 class="kai"><span class="kd"></span>神 · 神话再临的神将</h4>
            <div class="kp-row"><span class="kl">性质</span>出自《<b>神话再临</b>》系列（风／火／林／山／阴／雷 六个子包），牌面上的势力就是独立的「<b>神</b>」——不属于魏蜀吴群晋。</div>
            <div class="kp-row"><span class="kl">势力规则</span>使用神武将的玩家，<b>在游戏开始时自行选定一个势力</b>（用于响应主公技、国战判定等）。</div>
            <div class="kp-row"><span class="kl">代表</span><span class="kp-hero">神关羽</span><span class="kp-hero">神吕布</span><span class="kp-hero">神诸葛亮</span><span class="kp-hero">神吕蒙</span><span class="kp-hero">神周瑜</span><span class="kp-hero">神曹操</span></div>
            <div class="kp-row"><span class="kl">手杀专属神将</span>神郭嘉、神荀彧（配《始计篇》智包）、神太史慈、神孙策（信包）</div>
            <div class="kp-row"><span class="kl">十周年另有</span>「限定-神·武」：神张飞、神张角、神邓艾、神许褚、神华佗、神黄忠、神庞统、神钟会</div>
            <div class="kp-row"><span class="kl">本库</span>126 名（欢乐杀 34 / 十周年 25 / 国际服 20 / 移动版 20 / OL 16 / 小程序 11）</div>
          </div>
          <div class="kp-role"><h4 class="kai"><span class="kd"></span>SP · 没有统一标准的"补位包"</h4>
            <div class="kp-row"><span class="kl">性质</span>官方收纳零散补充武将的扩展包。<b>成员之间没有统一标准</b>：势力各异、机制各异，很多 SP 武将名字里甚至不带 SP 二字。</div>
            <div class="kp-row"><span class="kl">手杀分法</span>按「<b>SP 武将组 1 ~ 15</b>」收纳，每组约 10 名：SP关羽、SP赵云、SP貂蝉、SP马超、SP姜维、SP庞德、SP贾诩…</div>
            <div class="kp-row"><span class="kl">OL 后续</span>官方把 OL 的 SP 与"原创设计"武将<b>重新分类进《星火燎原》</b>（设计师韩旭访谈：为解决"武将分类杂乱"问题）</div>
            <div class="kp-row"><span class="kl">本库</span>108 名（欢乐杀 26 / 移动版 19 / OL 18 / 国际服 17 / 十周年 16 / 小程序 12）</div>
          </div>
          <p class="kp-note">顺带一提：如今最常见的技能标签，源头也在《神话再临》——<b>锁定技</b>（风）、<b>限定技</b>（火）、<b>觉醒技</b>（山）、<b>转换技</b>（阴）、<b>废除区域</b>（雷）。</p>` },

        { h: '六、「星」——其实是三个不同系列', html: `
          <p>光看名字都带"星"，但它们是三套独立的东西，别当成一个：</p>
          <div class="kp-role"><h4 class="kai"><span class="kd"></span>星火燎原（十周年，48 名）</h4>
            <div class="kp-row">官方把原有的 SP 与原创设计武将<b>重新分类</b>而来。子组用<b>南斗六星</b>命名：<span class="kp-hero">天府</span><span class="kp-hero">天梁</span><span class="kp-hero">天机</span><span class="kp-hero">天同</span><span class="kp-hero">天相</span><span class="kp-hero">七杀</span>。</div>
            <div class="kp-row">官方设计说明（韩旭访谈）：取自《三国演义》第六十九回，依"<b>南斗主生</b>"取星寓意匹配人物——<b>天机</b>是善星、主智慧长寿，代表人物诸葛亮；<b>七杀</b>象征坚毅勇敢，对应白起、廉颇这类大将。</div>
          </div>
          <div class="kp-role"><h4 class="kai"><span class="kd"></span>星河璀璨（十周年，21 名）</h4>
            <div class="kp-row">赛季战令系列，靠"星河璀璨宝箱"产出（官方公告：每 100 次必得一名）。子组改用<b>北斗星宿</b>命名：<span class="kp-hero">天枢</span><span class="kp-hero">天璇</span><span class="kp-hero">玉衡</span><span class="kp-hero">开阳</span><span class="kp-hero">瑶光</span>。代表：星董卓、星袁术、星张春华、星张郃。</div>
          </div>
          <div class="kp-role"><h4 class="kai"><span class="kd"></span>将星独具（手杀，9 名）</h4>
            <div class="kp-row">手杀自己的"星"：星周不疑、星张辽、星张郃、星徐晃、星法正。手杀另有「<b>稀有专属</b>」系列（祢衡、庞德公、郑玄、南华老仙、杨彪等）与之相邻。</div>
          </div>
          <p class="kp-note"><b>本库「星」共 57 名</b>：十周年 20 · 欢乐杀 13 · 移动版 10 · 国际服 9 · 小程序 5。</p>` },

        { h: '七、「威」「族」「魔」「武」「喵」——版本专属的五张花活', html: `
          <div class="kp-role"><h4 class="kai"><span class="kd"></span>威 · 威震天下（十周年，15 名 / 欢乐杀 4 名）</h4>
            <div class="kp-row"><span class="kl">子组</span>威震天下 · 君威盖世 · 片羽威凤</div>
            <div class="kp-row"><span class="kl">机制</span><b>连招技</b>——按指定牌序"连招"以触发额外效果。官方公告里威董卓【据陲】标的就是"连招技（装备牌 + 锦囊牌）"。</div>
            <div class="kp-row"><span class="kl">代表</span><span class="kp-hero">威吕布</span><span class="kp-hero">威孙权</span><span class="kp-hero">威公孙瓒</span><span class="kp-hero">威关银屏</span></div>
          </div>
          <div class="kp-role"><h4 class="kai"><span class="kd"></span>族 · 门阀士族（<b>OL 专属</b>，34 名全在 OL）</h4>
            <div class="kp-row">以<b>家族</b>为单位成组：颍川荀氏（族荀淑、族荀谌、族荀采、族荀粲、族荀彧）、颍川钟氏（族钟会、族钟繇）、吴郡吴氏（族吴苋、族吴班）。</div>
            <div class="kp-row"><span class="kl">特色</span>强调<b>同族／同势力协同</b>——族将之间往往互为彼此技能的"接口"。</div>
          </div>
          <div class="kp-role"><h4 class="kai"><span class="kd"></span>魔 · 魔系列（OL 专属，6 名；另 1 名在手杀）</h4>
            <div class="kp-row">魔司马懿、魔吕布、魔貂蝉、魔曹操、魔孙权、魔张飞。官方 PV 里的招牌立意是"无天无界"，并围绕<b>勾玉（体力条）的颜色</b>做新机制。</div>
            <div class="kp-row"><span class="kl">注意</span>手杀那 1 名是<b>魔曹操</b>，出自《<b>蚀心入魔</b>》限时包（子组：限时武将-蚀心入魔-疑包），和 OL 的「魔」不是同一个系列。</div>
          </div>
          <div class="kp-role"><h4 class="kai"><span class="kd"></span>武 · 限定·武庙（<b>仅十周年</b>，6 名）</h4>
            <div class="kp-row">武关羽、武张飞、武诸葛亮、武皇甫嵩、武陆逊、武陆抗。全部 <b>SSS 品质</b>，属「限定专属」包下的"武庙"子组。</div>
            <div class="kp-row"><span class="kl">命名由来</span>"武庙"是历代官方祭祀名将的庙宇，能入武庙即被视为"武圣"级待遇——这大概也是这一批一律给到最高品质的原因。</div>
          </div>
          <div class="kp-role"><h4 class="kai"><span class="kd"></span>喵 · 喵喵杀（十周年 11 名 / 欢乐杀 专·喵）</h4>
            <div class="kp-row">十周年的整活系列，名字直接叫「体重之神」「变幻之神」「可爱之神」「委屈之神」「宫百万」；欢乐杀侧是喵步练师、喵关银屏、喵马云騄、喵曹婴、喵蔡文姬。</div>
          </div>` },

        { h: '八、有些系列根本没有前缀：始计篇 · 神话再临 · 一将成名', html: `
          <p>别以为"系列一定带前缀"。<b>手杀《始计篇》、神话再临、一将成名这几套，成员名字前面什么都不加</b>——所以光看名字认不出来，得靠图鉴的「<b>筛选</b>」面板按包去看。</p>
          <p>手杀《始计篇》的名字取自《孙子兵法·始计篇》原文："<b>将者，智、信、仁、勇、严也</b>"，五个子包也正因此得名，各带一种机制：</p>
          <table class="kp-table">
            <thead><tr><th>子包</th><th>机制</th><th>官方定义</th></tr></thead>
            <tbody>
              <tr><td class="kt-k">智</td><td class="kt-nw">智囊</td><td>一种锦囊分类，特指【无中生有】【过河拆桥】【无懈可击】三种；部分武将的技能可获取或联动"智囊"</td></tr>
              <tr><td class="kt-k">信</td><td class="kt-nw">使命技</td><td>拥有"成功／失败"条件与对应效果的技能类型，<b>成功或失败后该技能永久失效</b>——可以粗略理解为"有分支的觉醒技"</td></tr>
              <tr><td class="kt-k">仁</td><td class="kt-nw">仁区</td><td>场上一个独立于所有角色的<b>公共区域</b>，至多置入 6 张"仁"牌；溢出时最先置入的那张被顶入弃牌堆</td></tr>
              <tr><td class="kt-k">勇</td><td class="kt-nw">背水</td><td>技能中带"背水："字样的选项，可<b>依次执行该技能的其余选项</b>并支付背水所述代价；付不起代价就不能选背水</td></tr>
              <tr><td class="kt-k">严</td><td class="kt-nw">整肃</td><td>从"擂进／变阵／鸣止"中选一项令目标执行，其弃牌阶段结束时未失败，即获得整肃奖励（摸 2 张牌 或 回复 1 点体力）</td></tr>
            </tbody>
          </table>
          <p>整肃三选一的具体条件：</p>
          <div class="kp-row"><span class="kl">擂进</span>出牌阶段内使用的牌点数严格递增，且至少 3 张</div>
          <div class="kp-row"><span class="kl">变阵</span>出牌阶段内使用的牌花色全部相同，且至少 2 张</div>
          <div class="kp-row"><span class="kl">鸣止</span>弃牌阶段内弃置的牌花色两两不同，且至少 2 张</div>
          <p class="kp-note">另有《神话再临》按"风／火／林／山／阴／雷"分包、《一将成名》按年份分包（2011—2025 各期），同样不带前缀。<b>手杀《兵势篇》</b>与<b>十周年《江山如故》</b>（限时武将，机制"议事"）也属这一类，只是兵势篇的成员统一加了"势"字。</p>` },

        { h: '九、欢乐杀的两套独有分法', html: `
          <p>欢乐杀端的系列分组和另外三版都不一样，它的「界」和「专」是按自己的规则切的：</p>
          <div class="kp-role"><h4 class="kai"><span class="kd"></span>界 · 按颜色再分 5 档（74 名）</h4>
            <div class="kp-row"><span class="kp-hero">橙</span>27 名<span class="kp-hero">紫</span>19 名<span class="kp-hero">蓝</span>12 名<span class="kp-hero">绿</span>8 名<span class="kp-hero">白</span>8 名</div>
            <div class="kp-row">同一批界武将，在欢乐杀里再按品质色分档，和另外三版的"界"组织方式不同。</div>
          </div>
          <div class="kp-role"><h4 class="kai"><span class="kd"></span>专 · 专系列（34 名）</h4>
            <div class="kp-row">子组：<span class="kp-hero">念</span>5<span class="kp-hero">战</span>8<span class="kp-hero">隐</span>2<span class="kp-hero">特</span>2<span class="kp-hero">喵</span>17</div>
          </div>
          <div class="kp-role"><h4 class="kai"><span class="kd"></span>限 · 限时系列（136 名）</h4>
            <div class="kp-row">子组：<span class="kp-hero">谋</span>42<span class="kp-hero">SP</span>26<span class="kp-hero">锦</span>22<span class="kp-hero">绣</span>23<span class="kp-hero">星</span>13<span class="kp-hero">乐</span>6<span class="kp-hero">威</span>4</div>
            <div class="kp-row">欢乐杀的「谋」「星」「乐」「威」都收在「限」包下——这也是为什么同一名武将的"谋"版本，各版本之间强度不能横向比较。</div>
          </div>` },

        { h: '十、小程序独有的两个系列：极 与 志', html: `
          <p>小程序把武将按 <b>8 个系列</b>（志 / 极 / 万象 / 界限 / 限定 / 神话 / 一将 / 标准）分组收录。其中<b>「极」「志」这两个系列，名字前缀就是系列名，而且只在小程序里有</b>——另外五个版本一个都搜不到：</p>
          <div class="kp-role"><h4 class="kai"><span class="kd"></span>极 · 登峰造极（38 名，全在小程序）</h4>
            <div class="kp-row">按<b>才 / 智 / 权 / 武</b>四个子包收录：<span class="kp-hero">才</span>10 名（极貂蝉、极甄姬、极黄月英、极曹植）· <span class="kp-hero">智</span>9 名（极诸葛亮、极郭嘉、极周瑜、极荀彧）· <span class="kp-hero">权</span>8 名（极曹操、极刘备、极孙权、极司马懿）· <span class="kp-hero">武</span>11 名（极吕布、极关羽、极赵云、极张飞）。</div>
            <div class="kp-row"><span class="kl">定位</span>同一批人气名将的再进阶版本，普遍在「界」之后又做了一档强化——具体强化成什么样，<b>以本库收录的技能原文为准</b>。</div>
          </div>
          <div class="kp-role"><h4 class="kai"><span class="kd"></span>志 · 志系列（7 名，全在小程序）</h4>
            <div class="kp-row">按人物生平的三种「志」分三组：<span class="kp-hero">遂志</span>（志孙权、志徐氏、志朱士行）· <span class="kp-hero">悖志</span>（志曹操、志曹节）· <span class="kp-hero">憾志</span>（志张角、志伏皇后）。</div>
            <div class="kp-row"><span class="kl">注意</span>「志」是小程序自有的系列，不是势力也不是称号——同名武将在其它版本没有对应卡。</div>
          </div>
          <p class="kp-note">小程序的其余六个系列（万象 / 界限 / 限定 / 神话 / 一将 / 标准）沿用通行的划分方式，名字不带新前缀，在图鉴的「筛选」面板里直接选即可。</p>` },

        { h: '十一、速记口诀', html: `
          <div class="kp-quote"><span class="kq">界</span>老将加强版，2014 起，各版本均有，数量最多。</div>
          <div class="kp-quote"><span class="kq">谋</span>兵法谋攻，各版本最强主线；手杀 5 子包、十周年 11 组、OL 一个包。</div>
          <div class="kp-quote"><span class="kq">势</span>手杀《兵势篇》独有——是系列名，不是势力。</div>
          <div class="kp-quote"><span class="kq">神</span>《神话再临》的独立势力；SP 是没统一标准的补位包。</div>
          <div class="kp-quote"><span class="kq">星</span>三套：南斗六星（星火燎原）、北斗（星河璀璨）、将星独具。</div>
          <div class="kp-quote"><span class="kq">极</span>登峰造极——小程序独有，才 / 智 / 权 / 武 四包 38 名。</div>
          <div class="kp-quote"><span class="kq">志</span>志系列（悖志 / 憾志 / 遂志）——小程序独有 7 名。</div>
          <div class="kp-quote"><span class="kq">威族魔武喵</span>各版本专属花活：连招技 / 家族协同 / 勾玉色 / 武庙 / 整活。</div>
          <p class="kp-note">最后提醒：<b>前缀只是"系列标记"，强度还得看具体技能</b>。同名不同系列的卡，技能和品质往往完全不一样——用本库搜索时点开卡片看技能，比只看前缀靠谱。<br><br>资料出处：游卡官方社区《谋攻篇／始计篇引入的相关机制及定义》、三国杀 OL／十周年／移动版官网公告与产品资料、三国杀设计师韩旭访谈（星火燎原命名）、游戏术语词条（技能标签来源）、萌娘百科系列板块。本页系列与收录数由本库各版本图鉴实时统计。</p>` }
      ]
    },
    {
      id: 'evolve',
      seal: '演',
      nav: '技能改革对照',
      short: '技能沿革',
      title: '技能沿革：同一个武将，几套写法',
      sub: 'OL / 移动版 / 十周年 / 欢乐杀 / 国际服 / 小程序各自维护，同一个人被改成不同版本；这里把同名技能的各版原文并排摆出来，只标差异、不下结论',
      sections: [
        { h: '一、为什么同一个武将，能有几套技能', html: `
          <p>先把前提说清：<b>${VER_N} 个版本是 ${VER_N} 款独立游戏</b>，武将数值与技能文本各自维护、互不同步。同一个武将因此在各端被改成了不同写法 —— 这不是"谁抄谁"，而是各端按自己的平衡节奏<b>各改各的</b>。</p>
          <p class="kp-note" id="kpEvScope">本章对照图鉴收录的<b>全部版本</b>：OL / 移动版 / 十周年 / 欢乐杀 / 国际服 / 小程序（未实装库也一并列出）。其中<b>国际服、小程序</b>的技能描述直接取自官方客户端配置表、未做人工润色，这两版的资料会带「原文」小标 —— 看到这两版与其它版本"有出入"，请注意其中一部分只是官方的另一种写法，不等于规则不同。</p>
          <p>看技能改动，按这三个地方依次找，基本不会漏：</p>
          <table class="kp-table">
            <thead><tr><th>看哪儿</th><th>说的是什么</th><th>典型改动</th></tr></thead>
            <tbody>
              <tr><td class="kt-k">时点</td><td>什么时候能发动、一回合几次</td><td>「出牌阶段」→「出牌阶段限一次」</td></tr>
              <tr><td class="kt-k">代价</td><td>发动要付什么（弃牌 / 给牌 / 掉血）</td><td>「弃置一张牌」→「弃置所有手牌」</td></tr>
              <tr><td class="kt-k">结果</td><td>换来什么、怎么结算</td><td>「回复1点体力」→「视为使用一张基本牌」</td></tr>
            </tbody>
          </table>
          <p>除此之外，有两件事必须先分清，不然很容易把"换个写法"当成"改了规则"：</p>
          <ul>
            <li><b>标 / 界是两套写法</b>：同一款游戏里，老武将的<b>界限突破</b>版会重做技能，标版与界版<b>并存</b>。本库把两条记录都留着，页面里用「标」「界」标出。</li>
            <li><b>有些差异只是措辞</b>：例如 OL 写「锁定技，你使用【杀】无次数限制。」、欢乐杀写「锁定技你使用【杀】无次数限制。」—— 只差一个逗号，规则上没有任何区别。</li>
          </ul>
          <p class="kp-note">所以本页把差异分成三档：<b>完全一致</b> / <b>仅措辞</b>（去掉标点与空格后完全相同）/ <b>有出入</b>（去掉标点后仍不一样，需要逐字看）。差异只做<b>标注</b>，不做"哪版更强、哪版才算正统"的判断 —— 那是官方说了算的事，不该由工具来定。</p>` },
        { h: '二、本库的跨版本底账', html: `
          <p>下面这组数字是打开本页时按本库已收录的各版本武将资料<b>自动统计</b>出来的，不是手写的：</p>
          <div id="kpEvStat"><p class="kp-note">正在统计…</p></div>` },
        { h: '三、查一个武将：它的技能在各版本长什么样', html: `
          <p>输入<b>武将名</b>或<b>技能名</b>（一两个字就够）。命中的武将，会把它在不同版本里的<b>同名技能</b>原文并排摆出来，并把有出入的地方标出来。</p>
          <div class="kp-ev-search">
            <input id="kpEvQ" type="search" placeholder="输入武将名 / 技能名…" autocomplete="off" enterkeyhint="search" aria-label="搜索武将或技能">
            <span id="kpEvCnt" class="kp-ev-cnt"></span>
          </div>
          <div id="kpEvChips" class="kp-ev-chips"></div>
          <div id="kpEvBody" class="kp-ev-body"></div>` }
      ]
    }
  ];
  function renderKepu(topicId) {
    const t = KEPU_TOPICS.find((x) => x.id === topicId) || KEPU_TOPICS[0];
    /* 弹窗只展示被点开的那一节：顶部标题跟着选题走（每张入口卡 = 一个选题） */
    const kt = $('kTitle');
    if (kt) kt.textContent = t.nav || t.short;
    const km = $('kmodal');
    if (km) km.setAttribute('aria-label', t.nav || t.short);
    $('kbody').innerHTML = `
      <div class="kp-head">
        <div class="kp-head-txt">
          <h2>${t.title}</h2>
          <p class="kp-sub">${t.sub}</p>
        </div>
      </div>
      ${t.sections.map(s => `<section class="kp-sec"><h3 class="kai">${s.h}</h3>${s.html}</section>`).join('')}`;
    $('kbody').scrollTop = 0;
    if (t.id === 'evolve') initKepuEvolve();      // 技能沿革：统计 + 交互对照（数据异步加载）
    if (t.id === 'versions2026') initKepuVers();  // 全版本区分：与 data/index.json 对账
    if (t.id === 'series') initKepuSeries();      // 武将类型：系列计数现算（kepu_stats.json）
  }
  function openKepu(topicId) {
    renderKepu(topicId);
    $('kmask').hidden = false;
    $('kmodal').hidden = false;
    document.body.style.overflow = 'hidden';
  }
  function closeKepu() {
    const m = $('kmodal'), k = $('kmask');
    if (m.hidden) return;
    m.classList.add('closing'); k.classList.add('closing');
    setTimeout(() => {
      m.hidden = true; k.hidden = true;
      m.classList.remove('closing'); k.classList.remove('closing');
      document.body.style.overflow = '';
    }, 170);
  }
  $('kmask').addEventListener('click', closeKepu);
  $('kclose').addEventListener('click', closeKepu);
  $('kbody').addEventListener('click', (e) => {          // 技能沿革：武将对照（选题 Tab 已取消，每个选题走首页独立入口）
    const pick = e.target.closest('[data-kpev-hero]');
    if (pick) { kpEvPick(pick.dataset.kpevHero); }
  });
  $('kbody').addEventListener('input', (e) => {          // 技能沿革：搜索框（委托，选项重建也不丢绑定）
    if (e.target && e.target.id === 'kpEvQ') kpEvSearch(e.target.value);
  });

  /* ============ 三国史料学习（内嵌模块 · 逻辑全在 history.js 的 HISTORY_MODULE） ============
     模块自成一体：只读 data/history/，与游戏库数据完全隔离（模块内已写明免责声明）。
     挂载到 #hpageBody（.dm-body，天然可滚动），关闭时 unmount 解绑事件、清空容器。 */
  async function openHistory() {
    $('hmask').hidden = false;
    $('hmodal').hidden = false;
    document.body.style.overflow = 'hidden';
    if (window.HISTORY_MODULE) {
      try { await window.HISTORY_MODULE.mount($('hpageBody')); }
      catch (e) { $('hpageBody').innerHTML =
        '<p style="color:var(--ink3);text-align:center;padding:40px 0">史料模块加载失败：' + (e && e.message) + '</p>'; }
    } else {
      $('hpageBody').innerHTML =
        '<p style="color:var(--ink3);text-align:center;padding:40px 0">史料模块未就绪（history.js 未加载）</p>';
    }
  }
  function closeHistory() {
    const m = $('hmodal'), k = $('hmask');
    if (m.hidden) return;
    m.classList.add('closing'); k.classList.add('closing');
    setTimeout(() => {
      m.hidden = true; k.hidden = true;
      m.classList.remove('closing'); k.classList.remove('closing');
      if (window.HISTORY_MODULE) window.HISTORY_MODULE.unmount();
      $('hpageBody').innerHTML = '';
      document.body.style.overflow = '';
    }, 170);
  }
  $('hmask').addEventListener('click', closeHistory);
  $('hclose').addEventListener('click', closeHistory);

  /* ============ 技能沿革（科普第 6 选题 · 跨版本技能对照） ============
     数据 data/skill_evolution.json（v2/build_skill_evolution.py 生成；跨 >=2 版的武将，数量见 meta.heroes）。
     口径：按【武将基础名】聚合（去掉「界」前缀），同一版本内的标 / 界两条记录都保留。
     差异三档：same 完全一致 / wording 仅措辞（去标点空白后相同）/ real 有出入。
     real 的做字符级 LCS 高亮 —— 以收录顺序里第一个版本为基准，标出其余版本相对它增改的片段。
     只呈现原文与差异，不判断"哪版才算正统"。 */
  const KP_EV_ORDER = ['sgsol', 'msgs', 'sgs', 'hlsgs', 'gjf', 'wxmini', 'unreleased'];
  const KP_EV_HOT = ['刘备', '关羽', '张飞', '赵云', '马超', '曹操', '诸葛亮', '孙权', '司马懿', '吕布', '貂蝉', '华佗'];
  const KP_EV_BADGE = {
    same: ['各版一致', 'ev-same'], wording: ['仅措辞不同', 'ev-word'],
    real: ['有出入', 'ev-real'], single: ['仅 1 版收录', 'ev-single']
  };
  const KP_EV = { data: null, loading: false, hero: null, q: '', idx: null, official: [] };

  /* 归一化：去空白 + 去全部标点 —— 只用于判断「是不是只换了写法」，不用于展示 */
  function kpEvNorm(s) {
    return String(s || '')
      .replace(/[\s\u3000]+/g, '')
      .replace(/[，。、；：！？…—～·,.;:!?"'「」『』【】（）()《》〈〉\[\]{}<>+\-*\/|]/g, '');
  }

  /* 字符级 LCS diff：返回 [[type, text]…]，type 0=两边都有 1=仅基准 2=仅对比项 */
  function kpEvDiff(a, b) {
    const A = Array.from(a || ''), B = Array.from(b || '');
    const n = A.length, m = B.length;
    if (!n || !m || n * m > 200000) return [[2, b || '']];   // 超长整段标出，避免卡顿
    const W = m + 1;
    const dp = new Uint8Array((n + 1) * W);
    for (let i = n - 1; i >= 0; i--) {
      const cur = i * W, nxt = cur + W;
      for (let j = m - 1; j >= 0; j--) {
        dp[cur + j] = A[i] === B[j] ? 3 : (dp[nxt + j] >= dp[cur + j + 1] ? 1 : 2);
      }
    }
    const out = [];
    const push = (t, ch) => {
      const last = out[out.length - 1];
      if (last && last[0] === t) last[1] += ch; else out.push([t, ch]);
    };
    let i = 0, j = 0;
    while (i < n && j < m) {
      const d = dp[i * W + j];
      if (d === 3) { push(0, A[i]); i++; j++; }
      else if (d === 1) { push(1, A[i]); i++; }
      else { push(2, B[j]); j++; }
    }
    while (i < n) push(1, A[i++]);
    while (j < m) push(2, B[j++]);
    return out;
  }

  /* 某武将跨版技能按【技能名】归拢：技能名 -> [{v, jie, t, d}…]（版本顺序，标在界前） */
  function kpEvGroups(h) {
    const map = new Map();
    KP_EV_ORDER.forEach((v) => {
      const recs = (h.v && h.v[v]) || [];
      recs.slice().sort((a, b) => a.j - b.j).forEach((r) => {
        (r.s || []).forEach((s) => {
          if (!map.has(s.n)) map.set(s.n, []);
          map.get(s.n).push({ v: v, jie: r.j ? 1 : 0, t: s.t, d: s.d });
        });
      });
    });
    return map;
  }
  function kpEvLevel(list) {
    if (list.length < 2) return 'single';
    if (new Set(list.map((x) => x.d)).size === 1) return 'same';
    return new Set(list.map((x) => kpEvNorm(x.d))).size === 1 ? 'wording' : 'real';
  }

  /* 单个武将的对照视图 */
  function kpEvHeroCard(h) {
    if (!h) return '<p class="kp-note">没找到这个武将 —— 它可能只在一个版本里收录（单版本没有"沿革"可对比）。</p>';
    const groups = kpEvGroups(h);
    const nv = Object.keys(h.v).length;
    let realN = 0, sameN = 0;
    const rows = [];
    groups.forEach((list, name) => {
      const lv = kpEvLevel(list);
      if (lv === 'real') realN++; else if (lv !== 'single') sameN++;
      const badge = KP_EV_BADGE[lv];
      const dup = {};
      list.forEach((x) => { dup[x.v] = (dup[x.v] || 0) + 1; });
      const base = list[0];
      const k0 = KIND[list[0].t];
      const line = list.map((x) => {
        let body, rw = false;
        if (lv === 'real' && x !== base) {
          /* 字符级高亮只保留「两边都有」与「本版新增/改动」两段 ——
             基准版独有的片段必须丢掉，否则两版文字会交错成读不通的乱文。
             另外：若丢掉后剩下的字不足本版原文的 70%，说明这句基本是重写的，
             逐字高亮只会更乱，此时整段标注、原文照登。 */
          const segs = kpEvDiff(base.d, x.d);
          const kept = segs.reduce((n, s) => n + (s[0] === 1 ? 0 : s[1].length), 0);
          const ratio = x.d && x.d.length ? kept / x.d.length : 1;
          if (ratio >= 0.7) {
            body = segs.filter((s) => s[0] !== 1).map((seg) =>
              seg[0] === 2 ? '<mark class="kp-ev-hl">' + esc(seg[1]) + '</mark>' : esc(seg[1])).join('');
          } else {
            body = esc(x.d || '');
            rw = true;
          }
        } else {
          body = esc(x.d || '（原文缺失）');
        }
        const tag = dup[x.v] > 1
          ? '<b class="kp-ev-jie' + (x.jie ? '' : ' ev-biao') + '">' + (x.jie ? '界' : '标') + '</b>' : '';
        /* 官方客户端直出的版本（国际服 / 小程序）加「原文」小标：这两版的措辞与其余四版的
           "库内人工润色版"不同源，标出来才不会把"官方另一种写法"读成"规则出入"。 */
        const off = KP_EV.official.indexOf(x.v) >= 0 ? '<b class="kp-ev-off">原文</b>' : '';
        return '<div class="kp-ev-row' + (x === base ? ' is-base' : '') + (rw ? ' is-rewrite' : '') + '">' +
          '<span class="kp-ev-vt">' + esc(VN[x.v] || x.v) + tag + off + '</span>' +
          '<span class="kp-ev-vd">' + body + '</span></div>';
      }).join('');
      rows.push('<div class="kp-ev-sk">' +
        '<div class="kp-ev-skhead"><b class="kai">' + esc(name) + '</b>' +
        (k0 ? '<span class="kind ' + k0[1] + '">' + k0[0] + '</span>' : '') +
        '<span class="kp-ev-badge ' + badge[1] + '">' + badge[0] + '</span></div>' +
        '<div class="kp-ev-rows">' + line + '</div></div>');
    });
    const head = '<div class="kp-ev-hero"><b class="kai">' + esc(h.n) + '</b>' +
      (KN[h.k] ? '<span class="kp-ev-k">' + KN[h.k] + '</span>' : '') +
      '<span class="kp-ev-vn">收录于 ' + nv + ' 个版本</span>' +
      (realN ? '<span class="kp-ev-badge ev-real">' + realN + ' 个技能有出入</span>'
             : '<span class="kp-ev-badge ev-same">技能全一致</span>') +
      '</div>';
    const tip = '<p class="kp-ev-tip">同一技能名并排。<mark class="kp-ev-hl">高亮</mark> = 该版本相对<b>基准版</b>' +
      '（每个技能取收录顺序最靠前的版本）多出或改动的那几个字；未高亮的文字各版相同。<b class="kp-ev-rw">版本名标红</b>' +
      '= 这一句与基准版差得太多、逐字对照反而读不通，原文照登。原文里的换行照原样保留。</p>' +
      (KP_EV.official.length
        ? '<p class="kp-note">带 <b class="kp-ev-off">原文</b> 小标的版本（' +
          KP_EV.official.map((v) => esc(VN[v] || v)).join(' / ') +
          '）直接取自官方客户端配置表、未做人工润色，措辞与其它版本本就不同源 —— 它的"出入"里有一部分只是官方另一种写法。</p>'
        : '');
    return head + tip + rows.join('');
  }

  /* 底账统计（全部读自数据文件，非手写） */
  function kpEvStatHtml(d) {
    const m = d.meta;
    const cnt = {};
    d.heroes.forEach((h) => { const k = Object.keys(h.v).length; cnt[k] = (cnt[k] || 0) + 1; });
    const dist = Object.keys(cnt).sort().map((k) => k + ' 版 ' + cnt[k] + ' 名').join(' · ');
    const pct = (100.0 * m.diffPairs / Math.max(1, m.pairs)).toFixed(1);
    return '<table class="kp-table"><tbody>' +
      '<tr><td class="kt-k">收录版本</td><td>' + m.versions.map((v) =>
        esc(VN[v] || v) + ((m.official || []).indexOf(v) >= 0 ? '<b class="kp-ev-off">原文</b>' : '')).join(' / ') + '</td></tr>' +
      '<tr><td class="kt-k">跨 ≥2 版的武将</td><td><b>' + m.heroes + '</b> 名（' + esc(dist) + '）</td></tr>' +
      '<tr><td class="kt-k">可对照的同名技能</td><td><b>' + m.pairs + '</b> 对</td></tr>' +
      '<tr><td class="kt-k">其中描述有出入</td><td><b>' + m.diffPairs + '</b> 对（' + pct + '%）· 涉及 <b>' + m.heroesWithDiff + '</b> 名武将</td></tr>' +
      '</tbody></table>' +
      '<p class="kp-note">数据更新至 <b>' + esc(m.generated) + '</b>，来源 <b>' + esc(m.source) + '</b>（同名的标 / 界算同一个人）。' +
      '只统计<b>同名技能</b> —— 改过名字的技能无法配对；只在一个版本收录的武将自己没有"沿革"，不计入。</p>';
  }

  function kpEvIndex() {
    if (KP_EV.idx) return KP_EV.idx;
    KP_EV.idx = KP_EV.data.heroes.map((h) => {
      let s = h.n;
      Object.keys(h.v).forEach((v) => (h.v[v] || []).forEach((r) => (r.s || []).forEach((x) => { s += '|' + x.n; })));
      return { h: h, s: s.toLowerCase() };
    });
    return KP_EV.idx;
  }
  function kpEvMatch(kw) {
    const q = (kw || '').trim().toLowerCase();
    if (!q) return [];
    return kpEvIndex().filter((x) => x.s.indexOf(q) >= 0).map((x) => x.h);
  }
  function kpEvChips(kw) {
    const box = $('kpEvChips');
    if (!box) return;
    const names = kw
      ? kpEvMatch(kw).slice(0, 24).map((h) => h.n)
      : KP_EV_HOT.filter((n) => KP_EV.data.heroes.some((h) => h.n === n));
    if (!names.length) {
      box.innerHTML = '<span class="kp-ev-none">没有匹配的武将 —— 试试只输一个字，或改输技能名（如「仁德」）</span>';
      return;
    }
    box.innerHTML = names.map((n) =>
      '<button class="kp-ev-chip' + (KP_EV.hero && KP_EV.hero.n === n ? ' active' : '') +
      '" data-kpev-hero="' + esc(n) + '" type="button">' + esc(n) + '</button>').join('');
  }
  function kpEvBody() {
    const el = $('kpEvBody');
    if (el) el.innerHTML = kpEvHeroCard(KP_EV.hero);
  }
  function kpEvSearch(kw) {
    KP_EV.q = kw || '';
    const q = KP_EV.q.trim();
    if ($('kpEvCnt')) $('kpEvCnt').textContent = q ? '命中 ' + kpEvMatch(q).length + ' 名' : '';
    kpEvChips(q);
    if (q) {                                   // 唯一命中就直接切过去，省一次点击
      const hit = kpEvMatch(q);
      if (hit.length === 1 && KP_EV.hero !== hit[0]) { KP_EV.hero = hit[0]; kpEvBody(); }
    }
  }
  function kpEvPick(name) {
    if (!KP_EV.data) return;
    const h = KP_EV.data.heroes.find((x) => x.n === name);
    if (!h) return;
    KP_EV.hero = h;
    kpEvChips(KP_EV.q.trim());
    kpEvBody();
  }
  function kpEvPaint() {
    const d = KP_EV.data;
    if (!d) return;
    if ($('kpEvStat')) $('kpEvStat').innerHTML = kpEvStatHtml(d);
    if (!KP_EV.hero) KP_EV.hero = d.heroes.find((h) => h.n === '刘备') || d.heroes[0];
    KP_EV.idx = null;
    kpEvChips(KP_EV.q.trim());
    kpEvBody();
  }
  /* 本图鉴收录对账（「全版本区分」第七节）：拿 data/index.json 实际收录的版本
     与 KEPU_VERS 比 —— 图鉴里有、本文没写 → 标「待补充」；本文写了、图鉴没有 → 单独列。
     这样以后接入新版本库时，打开这页就能立刻看到"哪一节还没补"，不会漏。 */
  function initKepuVers() {
    const box = $('kpVerAudit');
    if (!box) return;
    if (!INDEX.length) { box.innerHTML = '<p class="kp-note">版本清单尚未载入完成，关掉重开本页即可。</p>'; return; }
    const books = KEPU_VERS.map((v) => v.id);
    const libs = INDEX.filter((v) => !KEPU_NONVER.includes(v.id));
    const rows = libs.map((v) => {
      const ok = books.includes(v.id);
      return `<tr><td class="kt-k">${v.label}</td><td class="kt-nw">${v.short}</td>`
        + `<td class="kt-nw">${v.count}</td>`
        + `<td>${ok ? '已介绍' : '<span class="kp-warn">⚠ 本文待补充</span>'}</td></tr>`;
    }).join('');
    const notInLib = KEPU_VERS.filter((v) => !INDEX.some((x) => x.id === v.id));
    box.innerHTML = `<table class="kp-table">
        <thead><tr><th>图鉴中的版本</th><th>简称</th><th>武将数</th><th>本文状态</th></tr></thead>
        <tbody>${rows}</tbody></table>`
      + (notInLib.length
        ? `<p class="kp-note">另：本文已介绍、但本图鉴暂未收录 —— ${notInLib.map((v) => v.name).join('、')}。</p>`
        : '')
      + '<p class="kp-note">本表由图鉴数据自动生成，收录数与图鉴完全一致。若某版本出现「待补充」，说明对应的版本介绍还没写完。</p>';
  }

  function initKepuEvolve() {
    if (KP_EV.data) { kpEvPaint(); return; }
    if (KP_EV.loading) return;
    KP_EV.loading = true;
    fetchJSON(vq(DATA_DIR + 'skill_evolution.json'))
      .then((d) => { KP_EV.data = d; KP_EV.official = (d.meta && d.meta.official) || []; KP_EV.loading = false; kpEvPaint(); })
      .catch((e) => {
        KP_EV.loading = false;
        const s = $('kpEvStat');
        if (s) s.innerHTML = '<p class="kp-note">跨版本数据加载失败：' + esc(e && e.message ? e.message : '未知错误') + '</p>';
      });
  }

  /* ---- 科普统计（「武将类型」与「线下速查」两节共用）----
     数据来自 data/kepu_stats.json，由 v2/build_kepu_stats.py 从各版本 characters.json 现算。
     以前这里写的是手抄的四版计数（还带着某个日期），每加一个版本库就得回来手改一遍；
     改成现算 + 异步渲染后，加库只需重跑脚本。加载失败时只提示、不留空白表。 */
  const KP_ST = { data: null, loading: false, q: [] };
  function kepuStats(cb, fail) {
    if (KP_ST.data) { cb(KP_ST.data); return; }
    KP_ST.q.push([cb, fail]);
    if (KP_ST.loading) return;
    KP_ST.loading = true;
    fetchJSON(vq(DATA_DIR + 'kepu_stats.json'))
      .then((d) => {
        KP_ST.data = d; KP_ST.loading = false;
        KP_ST.q.splice(0).forEach((p) => p[0](d));
      })
      .catch((e) => {
        KP_ST.loading = false;
        KP_ST.q.splice(0).forEach((p) => p[1] && p[1](e));
      });
  }
  /* 系列「出现版本」文案：全都有 → 各版本均有；只有一个 → 仅 XX；否则简称并列 */
  function kpVerText(r, nAll) {
    if (r.libs.length === nAll) return '各版本均有';
    if (r.libs.length === 1) return '<b>仅 ' + esc(r.libs[0].short) + '</b>';
    return r.libs.map((x) => esc(x.short)).join(' · ');
  }
  const kpFailRow = (cols, e) =>
    `<tr><td colspan="${cols}" class="kp-note">统计数据加载失败：${esc(e && e.message ? e.message : '未知错误')}</td></tr>`;
  /* 「武将类型」第一节的系列表 + 各版本数量（原来是手写数字） */
  function initKepuSeries() {
    const fail = (e) => { const b = $('kpSeriesBody'); if (b) b.innerHTML = kpFailRow(4, e); };
    kepuStats((d) => {
      const b = $('kpSeriesBody');
      if (!b) return;
      b.innerHTML = d.series.map((r) =>
        `<tr><td class="kt-k">${esc(r.key)}</td><td>${esc(r.official)}</td>`
        + `<td>${kpVerText(r, d.libs.length)}</td><td class="kt-nw">${r.total}</td></tr>`).join('');
      const dt = $('kpSeriesDetail');
      if (dt) {
        dt.innerHTML = `数字按 <b>${d.libs.length}</b> 个版本的实际武将统计，会随版本更新而变动。<b>各版本数量</b>（`
          + d.libs.map((l) => esc(l.short)).join(' / ') + '）：'
          + d.series.map((r) => esc(r.key) + ' '
            + d.libs.map((l) => r.byLib[l.id] || '—').join(' / ')).join(' · ') + '。';
      }
      const jie = $('kpSeriesJie');
      const jr = d.series.find((r) => r.key === '界');
      if (jie && jr) {
        jie.innerHTML = `（共 ${jr.total} 名：`
          + jr.libs.map((x) => `${esc(x.short)} ${x.n}`).join(' / ') + '）';
      }
    }, fail);
  }
  /* ============ 事件 ============ */
  // TabBar
  document.querySelector('.tabbar').addEventListener('click', (e) => {
    /* 互换键：三层轮换（武将 → 百科 → 新月集 → 武将），切过去就进那个页面 */
    if (e.target.closest('#tabSwap')) {
      go(slotNext(slotTab));
      return;
    }
    const t = e.target.closest('[data-tab]'); if (!t) return;
    go(t.dataset.tab);
  });

  // 首页
  // 轮播第 1 屏：每日武将 → 开武将详情（拖动过就不算点击，避免误触）
  $('dailyCard').addEventListener('click', () => {
    if (BX.drag && Math.abs(BX.drag.dx) > 10) return;
    if (daily) openInVersion(daily.v, daily.id);
  });
  // 轮播第 2 屏：OL 资讯 → 打开 OL 资讯页（原底部 Tab 入口移到此处）
  $('newsCard').addEventListener('click', () => {
    if (BX.drag && Math.abs(BX.drag.dx) > 10) return;
    go('olnews');
  });
  // 轮播第 3 屏：一将成名（十周年）资讯 → 打开一将成名资讯页
  $('news10Card').addEventListener('click', () => {
    if (BX.drag && Math.abs(BX.drag.dx) > 10) return;
    go('x10news');
  });
  /* 原「快捷双入口」（随机选将 / 武将图谱）已删除（2026-10-14）：
     随机选将与本页「今日精选」轮播重复；武将图谱入口由底部「武将」Tab 承担。
     对应 randomHero() 一并移除。 */
  /* 首页「功能」4 张卡 → 各自打开对应内容；科普家族的选题各自独立入口，
     弹窗只渲染被点开的那一节（见 renderKepu），不再出现选题 Tab 条。 */
  $('modRank').addEventListener('click', () => openKepu('versions2026'));      // 三国杀科普（只查版本）
  $('modSeries').addEventListener('click', () => openKepu('series'));          // 武将系列类型
  $('modEvolve').addEventListener('click', () => openKepu('evolve'));          // 技能改革对照
  $('modHistory').addEventListener('click', openHistory);        // 三国史料学习（内嵌模块，逻辑见 history.js）

  // 版本行：浏览态 = 切版本；搜索态 = 收窄搜索范围（不再清空搜索词，也不再拉整版 JSON）
  $('vtabs').addEventListener('click', (e) => {
    const t = e.target.closest('[data-v]'); if (!t) return;
    if (isSearching()) {
      const id = t.dataset.v || 'all';
      if (id === state.scope) return;
      state.scope = id;
      GRP_OPEN.clear();          // 换范围 → 同名分组整体变了，折叠状态一并归零
      renderTabs(); render();
      tapFeel(10);
      return;
    }
    if (t.dataset.v === V.id) return;
    close();
    switchVersion(t.dataset.v).then(renderHome);
  });

  // 筛选面板折叠
  $('filterBtn').addEventListener('click', () => {
    if (isSearching()) return;   // 搜索态已置灰（disabled 也会拦住 click），这里双保险
    const opening = !$('fpanel').classList.contains('open');
    setFiltersOpen(opening, true);
  });

  /* ★ 2026-11-23：桌面端「按住拖动横滑」
     版本条 / 阵营行 / 筛选面板每一行都是 overflow-x:auto 且隐藏了滚动条 ——
     触屏可以用手指横滑，但鼠标既拖不动内容、滚轮也只滚竖向，超出的 chip 永远看不到。
     之前补了一条 6px 滑条，用户的要求是「不要滑条，直接在势力上按住拖」。
     现在的行为：
       · 单击  → 原样筛选（完全不拦 click）
       · 按住拖 >5px → 横滑，并在拖完吞掉这一下 click（否则一拖就误切势力）
       · 触摸/触控笔不接管，交给系统原生滚动（自带惯性，比手写更顺） */
  function bindDragPan(el){
    if (!el || el.__panBound) return;
    el.__panBound = true;
    let justPanned = false;
    // 捕获阶段先看一眼：刚拖完的那次 click 直接吞掉，不让它落到势力/包/身份的处理器上
    el.addEventListener('click', (e) => {
      if (!justPanned) return;
      e.stopPropagation(); e.preventDefault();
    }, true);

    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;   // 触摸走原生
      if (el.scrollWidth <= el.clientWidth + 2) return;          // 没溢出就不接管
      const startX = e.clientX, startSL = el.scrollLeft;
      let moved = false;
      const onMove = (ev) => {
        const dx = ev.clientX - startX;
        if (!moved) {
          if (Math.abs(dx) < 5) return;   // 5px 死区：手抖不会把点击变成拖拽
          moved = true;
          el.classList.add('is-panning');
        }
        el.scrollLeft = startSL - dx;
        ev.preventDefault();
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        if (!moved) return;
        el.classList.remove('is-panning');
        justPanned = true;
        // click 在 pointerup 之后同步派发，锁到下一轮再解开，正好吞掉这一下
        setTimeout(() => { justPanned = false; }, 0);
      };
      window.addEventListener('pointermove', onMove, { passive: false });
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
  }
  ['vtabs', 'kingdoms', 'fksPacks'].forEach((id) => bindDragPan(document.getElementById(id)));
  /* 分类行（包/子包）2026-11-23 改「两排 + 横滑」后有横向溢出，
     鼠标环境要靠按住拖动才能看到右边的分类，重新纳入拖拽。 */
  document.querySelectorAll('.frow').forEach(bindDragPan);
  /* 行尾渐隐跟随滚动位置（scroll 不冒泡，只能逐行挂） */
  document.querySelectorAll('.frow').forEach((r) => r.addEventListener('scroll', () => markRowScroll(r), { passive: true }));

  // 筛选
  $('kingdoms').addEventListener('click', (e) => {
    if (e.target.closest('[data-new]')) { toggleRecent(); return; }   // 「最新 10」：势力行第一项
    const t = e.target.closest('[data-k]'); if (!t) return;
    state.newOnly = false;   // 点任一势力 = 主动离开「最近更新」，否则筛选看着没反应
    state.kingdom = t.dataset.k; renderFilters(); render();
    tapFeel(10);  // 切换阵营触觉反馈（up/003 二.1）
  });
  $('packRow').addEventListener('click', (e) => {
    const t = e.target.closest('[data-p]'); if (!t) return;
    state.pack = state.pack === t.dataset.p ? null : t.dataset.p;
    state.sub = null;   // 换一级包时二级归零，避免残留一个不属于该包的子灯
    renderFilters(); render();
  });
  const subRowEl = $('packSubRow');
  if (subRowEl) subRowEl.addEventListener('click', (e) => {
    const t = e.target.closest('[data-s]'); if (!t) return;
    const v = t.dataset.s || null;
    state.sub = state.sub === v ? null : v; renderFilters(); render();
  });
  $('roleRow').addEventListener('click', (e) => {
    const t = e.target.closest('[data-r]'); if (!t) return;
    state.role = state.role === t.dataset.r ? null : t.dataset.r; renderFilters(); render();
  });
  $('levelRow').addEventListener('click', (e) => {
    const t = e.target.closest('[data-l]'); if (!t) return;
    state.level = state.level === t.dataset.l ? null : t.dataset.l; renderFilters(); render();
  });
  $('futRow').addEventListener('click', () => {
    state.fut = !state.fut; renderFilters(); render();
  });
  let timer = null;
  $('q').addEventListener('input', (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      state.q = e.target.value;
      if (!state.q.trim()) { state.scope = 'all'; GRP_OPEN.clear(); }   // 清空搜索 = 范围回「全部」
      renderFilters();
      render();
      // 首次搜索时索引可能还在预取路上：render 会先显示「正在载入」，就绪后再重绘一次出结果
      if (isSearching()) ensureSearchIndex().then(() => { if (isSearching()) render(); });
    }, 150);  // 即时搜索 150ms 防抖（up/003 一.3）
  });
  $('clearBtn').addEventListener('click', () => {
    state.kingdom = 'all'; state.pack = state.sub = state.role = state.level = null; state.fut = false; state.q = '';
    state.scope = 'all'; GRP_OPEN.clear();
    state.newOnly = false;
    $('q').value = ''; renderFilters(); render();
  });
  $('grid').addEventListener('click', (e) => {
    const grp = e.target.closest('[data-grp]');      // 同名跨版：原地展开/收起，不进详情
    if (grp) {
      const n = grp.dataset.grp;
      if (GRP_OPEN.has(n)) GRP_OPEN.delete(n); else GRP_OPEN.add(n);
      render();
      return;
    }
    const c = e.target.closest('[data-id]');
    if (!c) return;
    // 跨版本命中：原地打开那位武将的详情，不切版本 Tab（页面停在搜索结果上继续翻看）
    open(c.dataset.id, c.dataset.v || V.id);
  });

  // 今日精选（首页横滑）
  $('pickRow').addEventListener('click', (e) => {
    const c = e.target.closest('.pick'); if (!c) return;
    openInVersion(c.dataset.pv, c.dataset.pid);
  });

  // 收藏行（含右上角快捷移除）
  $('favRow').addEventListener('click', (e) => {
    const rm = e.target.closest('.fav-x');
    if (rm) {
      const [v, id] = (rm.dataset.rm || '').split('|');
      safeSet(sk(FAV_KEY), JSON.stringify(favs().filter((f) => !(f.v === v && f.id === id))));
      renderFavs(); renderFavBtn(); renderPstats();
      syncSoon();  // 登录态：移除收藏写入本机账号档案
      toast('已移除收藏');
      return;
    }
    const c = e.target.closest('.favcard'); if (!c) return;
    close();
    /* ★ 先切页再开详情（2026-11-25）：open() 会用「当前所在 Tab」写 sheetTab，
       若在「我的」页先 open 再 go，等下 go 到目标页时 syncSheetTab 发现对不上，
       反而把刚打开的详情挂起（实测就是这么丢的）。
       收藏里也可能有新月集的武将 —— 那要落在第三面板，不是武将页。 */
    go(isFksHidden(c.dataset.v) ? 'fks' : 'heroes');
    openInVersion(c.dataset.v, c.dataset.id);
  });
  // 空态引导按钮
  $('goExplore').addEventListener('click', () => go('heroes'));

  // 战术心法：分类筛选 + 手风琴开合
  $('sccats').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]'); if (!b) return;
    const cat = b.dataset.cat;
    for (const x of document.querySelectorAll('#sccats .chip')) {
      x.classList.toggle('active', x === b);
    }
    for (const art of document.querySelectorAll('#scrolls .scroll')) {
      art.hidden = cat !== 'all' && art.dataset.cat !== cat;
    }
  });
  $('scrolls').addEventListener('click', (e) => {
    const head = e.target.closest('.sc-head'); if (!head) return;
    head.parentElement.classList.toggle('open');
  });

  // 仅 Wi-Fi 加载高清资源
  function renderWifi() {
    $('wifiSwitch').setAttribute('aria-pressed', safeGet(WIFI_KEY) === '1' ? 'true' : 'false');
  }
  $('wifiSwitch').addEventListener('click', () => {
    const on = safeGet(WIFI_KEY) === '1';
    safeSet(WIFI_KEY, on ? '0' : '1');
    renderWifi();
    syncSoon();  // 登录态：流量偏好写入本机账号档案
    toast(on ? '已关闭 · 任何时候加载高清资源' : '已开启 · 弱网时立绘降级、语音暂停');
  });
  renderWifi();

  /* ============ 详情页板块开关（「我的 → 偏好与设置」） ============
     一个板块一个 switch，关掉 = 该类内容在武将详情页整块不出现（不影响搜索 / 收藏 / 数据）。
     存档走 sk() 作用域，游客与登录账号各存一份；登录态另经 syncSoon() 写进账号档案。 */
  function renderSecPref() {
    for (const b of document.querySelectorAll('.secsw')) {
      b.setAttribute('aria-pressed', secOpenByDefault(b.dataset.sec) ? 'true' : 'false');
    }
  }
  for (const b of document.querySelectorAll('.secsw')) {
    b.addEventListener('click', () => {
      const k = b.dataset.sec;
      const on = !secOpenByDefault(k);
      setSecPref(k, on);
      renderSecPref();
      /* 详情页此刻若正开着（改完立刻返回就是新状态），直接收起，避免看到旧排版 */
      if (currentDetail && !$('sheet').hidden) close();
      const nm = SEC_SECTS.filter((s) => s[0] === k)[0];
      const label = nm ? nm[1] : k;
      toast(on ? `「${label}」进详情页直接展开` : `「${label}」进详情页先收起`);
    });
  }
  loadSecPref();
  renderSecPref();

  // 本地缓存估算与清理
  function fmtMB(bytes) { return (bytes / 1048576).toFixed(1) + ' MB'; }
  async function renderStorage() {
    const label = $('cacheLabel');
    try {
      if (navigator.storage && navigator.storage.estimate) {
        const { usage } = await navigator.storage.estimate();
        label.textContent = `本地缓存（约 ${fmtMB(usage || 0)}）`;
      } else {
        label.textContent = '本地缓存（由浏览器管理）';
      }
    } catch (e) { label.textContent = '本地缓存（由浏览器管理）'; }
  }
  $('cacheBtn').addEventListener('click', async () => {
    const btn = $('cacheBtn');
    btn.classList.add('loading'); btn.disabled = true;
    let cleared = 0;
    try {
      if (window.caches && caches.keys) {
        const keys = await caches.keys();
        for (const k of keys) { await caches.delete(k); cleared++; }
      }
    } catch (e) { /* 忽略 */ }
    btn.classList.remove('loading'); btn.disabled = false;
    renderStorage();
    toast(cleared ? `已清理 ${cleared} 项缓存存储` : '缓存存储已清空 · 图片 HTTP 缓存由浏览器管理');
  });

  // 主题 / 数据检测
  $('themeSeg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-theme]'); if (b) applyTheme(b.dataset.theme);
  });
  $('checkBtn').addEventListener('click', async () => {
    $('checkBtn').disabled = true;
    $('checkBtn').classList.add('loading');
    $('checkNote').textContent = '正在检测版本清单…';
    try {
      const idx = await fetchJSON(INDEX_URL);
      const vs = idx.versions || [];
      $('checkNote').textContent = `检测完成 · ${vs.map((v) => `${v.label} ${v.count} 名`).join(' · ')}`;
    } catch (err) {
      $('checkNote').textContent = '检测失败：' + err.message;
    }
    $('checkBtn').disabled = false;
    $('checkBtn').classList.remove('loading');
  });

  // 详情
  $('favBtn').addEventListener('click', toggleFav);
  $('shareBtn').addEventListener('click', shareCard);
  $('mask').addEventListener('click', close);
  $('closeBtn').addEventListener('click', close);
  document.addEventListener('keydown', (e) => {
    if (!$('lmodal').hidden) {           // 登录弹窗最上层
      if (e.key === 'Escape') closeLogin();
      return;
    }
    if (!$('kmodal').hidden) {           // 三国杀科普弹窗
      if (e.key === 'Escape') closeKepu();
      return;
    }
    if (!$('hmodal').hidden) {           // 三国史料学习（内嵌模块；内部的卡片弹层自行处理 Esc）
      if (e.key === 'Escape') {
        const inner = $('hpageBody').querySelector('#hModal');
        if (inner && !inner.hidden) { inner.hidden = true; }
        else closeHistory();
      }
      return;
    }
    if (!$('admodal').hidden) {          // 本地账号与数据管理抽屉
      if (e.key === 'Escape') closeAccountPanel();
      return;
    }
    if (!$('dmodal').hidden) {           // 免责声明弹窗
      if (e.key === 'Escape') closeDisclaimer();
      return;
    }
    if (!$('olmodal').hidden) {           // OL 资讯详情弹窗
      if (e.key === 'Escape') closeOlNews();
      return;
    }
    if (!$('skview').hidden) {
      if (e.key === 'Escape') closeSkins();
      if (e.key === 'ArrowLeft') skinStep(-1);
      if (e.key === 'ArrowRight') skinStep(1);
      return;
    }
    if (e.key === 'Escape') close();
    if (e.key === 'Enter' && document.activeElement === $('dailyCard') && daily) openInVersion(daily.v, daily.id);
  });

  // 皮肤查看器
  $('skClose').addEventListener('click', closeSkins);
  $('skview').addEventListener('click', (e) => { if (e.target === $('skview')) closeSkins(); });
  $('skPrev').addEventListener('click', () => skinStep(-1));
  $('skNext').addEventListener('click', () => skinStep(1));

  /* 吸顶头块 · 状态栏避让（沉浸式全屏下 sticky top:0 会顶到屏幕最上沿、被状态栏压住）。
     用 1px 哨兵探知「头块是否已吸顶」：哨兵滚出视口 = 头块粘住 → 加 .stuck
     （CSS 侧补足状态栏高度的 padding，并用等量负 margin 抵消高度增量，滚动不跳动）；
     滚回页顶、哨兵重新可见即撤掉，避免页头与头块之间凭空多出空白。 */
  (function initHtopStuck() {
    if (typeof IntersectionObserver !== 'function') return;
    /* 每页各有一个 .htop（武将页 #htop、百科页 #whtop）：逐个挂哨兵，不能只取第一个，
       否则第二个页面的头块永远不吸顶、滚起来会盖住卡片。 */
    document.querySelectorAll('.htop').forEach((htop) => {
      const sen = document.createElement('i');
      sen.setAttribute('aria-hidden', 'true');
      sen.style.cssText = 'display:block;height:1px;margin-bottom:-1px;pointer-events:none';
      htop.parentNode.insertBefore(sen, htop);
      new IntersectionObserver((entries) => {
        htop.classList.toggle('stuck', !entries[0].isIntersecting);
      }, { threshold: 0 }).observe(sen);
    });
  })();

  // 全局滚动：虚拟列表布局 + htop 沉浸式折叠（up/003 三.1）
  // 锚点累计判定 + 折叠冷却期：移动端 Chrome 滚动锚定会产生 ±30px 以上的抖动，
  // 单帧方向判定会反复横跳；折叠建立后 600ms 内忽略反向信号，真反向累计 -40px 才还原
  let foldAnchor = 0, foldedAt = 0, scrollIdleT = 0;
  window.addEventListener('scroll', () => {
    vgSchedule();
    /* 滚动期间给 body 打 is-scrolling：骨架呼吸动画暂停（见 style.css）。
       手指停下 180ms 后自动摘掉，静止时动画照常，不影响观感。 */
    const b = document.body;
    if (!b.classList.contains('is-scrolling')) b.classList.add('is-scrolling');
    clearTimeout(scrollIdleT);
    scrollIdleT = setTimeout(() => {
      b.classList.remove('is-scrolling');
      /* ★ 2026-11-23 · iOS 兜底：Safari 惯性滚动期间滚动回调会被合并，
         停手那一帧算出的挂载范围可能比实际视口差出一整屏 —— 正下方就是一片
         没有任何卡片的空白，非得再动一下手指才补上。这里手指一停就强制重排一次，
         代价只有一帧 rAF，已经排好时 vgLayout 会在 key 比较处直接返回。 */
      vgSchedule();
    }, 180);
    const sy = window.scrollY;
    if (document.body.dataset.tab === 'heroes') {
      const htop = document.querySelector('.htop');
      if (htop) {
        const isFolded = htop.classList.contains('folded');
        const dy = sy - foldAnchor;
        if (sy <= 4) { htop.classList.remove('folded'); foldAnchor = sy; }
        else if (!isFolded && dy > 40) { htop.classList.add('folded'); foldAnchor = sy; foldedAt = Date.now(); }
        else if (isFolded && dy < -40 && Date.now() - foldedAt > 600) { htop.classList.remove('folded'); foldAnchor = sy; }
      }
    }
  }, { passive: true });
  /* ★ 2026-11-23 · 滚动真正结束的那一刻再对一次账。
     移动端（尤以 iOS 为甚）惯性滚动中的滚动事件是抽稀的，最后一帧的 scrollY
     未必等于真正停下来的位置；scrollend 是浏览器判定的"确实停了"，在这里补一次
     整批重排，能把"滑到底部出现空白"兜住。老浏览器没有这个事件，上面的 180ms 空闲兜底照旧。 */
  if ('onscrollend' in window) {
    window.addEventListener('scrollend', () => { VG.lastKey = ''; vgSchedule(); }, { passive: true });
  }
  /* ★ 2026-11-23 · iOS 地址栏收起/展开会改 window.innerHeight（可视高度差 60~100px），
     但 window 的 resize 在 Safari 上不一定每次都会发；visualViewport 的变化更可靠。
     高度一变，viewBottom 就算小了 → 视口底部少挂一整行卡片，看着就是空白。 */
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', () => { vgMeasure(); VG.lastKey = ''; vgSchedule(); });
  }
  // 视口变化：重新度量虚拟列表 + 墨点位置 + 分类行行列数/面板高度（折行会随宽度变）
  window.addEventListener('resize', () => { vgMeasure(); VG.lastKey = ''; vgSchedule(); placeTabDot(); fitFrowRows(); syncFpanelH(); });
  /* 字体晚到会把 chip 宽度量偏（中文回退字形宽窄不同）→ 字备好后按真实宽度重排一次 */
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { fitFrowRows(); syncFpanelH(); });
  // 详情弹窗手势（仅下拉关闭；左右滑动切换相邻武将已取消）
  initSheetGestures();
  // A-Z 索引条
  initPybar();

  /* ============ 背景音乐（大厅曲 · 循环播放） ============
     音源 audio/bgm-outgame.v1.mp3 —— 小程序「大厅音乐」的 outgame 曲，
     32 秒短循环，已做首尾 1.5 秒交叉淡化（听感无缝）。
     默认开启；「我的 → 偏好与设置 → 背景音乐」可长期关闭（存档 sgs.bgm=0，
     之后每次启动都不播）。与台词语音互斥，切后台自动暂停、回前台续播。 */
  const BGM_KEY = 'sgs.bgm';
  const BGM_URL = CDN + 'audio/bgm-outgame.v1.mp3';
  const BGM_VOL = 0.32;                       // 背景乐压低，不抢台词
  const BGM_FADE_IN = 1400, BGM_FADE_OUT = 700;
  const BGM = { el: null, tick: 0, ducked: false, started: false };

  function bgmOn() { return safeGet(BGM_KEY) !== '0'; }

  /* 音量渐变：stop=true 时渐到 0 后暂停（避免硬切爆音） */
  function bgmFadeTo(target, ms, stop) {
    const el = BGM.el;
    if (!el) return;
    clearInterval(BGM.tick); BGM.tick = 0;
    const from = el.volume;
    if (!ms) { el.volume = target; if (stop) el.pause(); return; }
    const steps = Math.max(1, Math.round(ms / 40));
    let i = 0;
    BGM.tick = setInterval(() => {
      i++;
      el.volume = Math.max(0, Math.min(1, from + (target - from) * (i / steps)));
      if (i >= steps) {
        clearInterval(BGM.tick); BGM.tick = 0;
        el.volume = target;
        if (stop) el.pause();
      }
    }, 40);
  }

  function bgmPlay() {
    if (!bgmOn() || BGM.ducked || document.hidden) return;
    if (!BGM.el) {
      BGM.el = new Audio(BGM_URL);
      BGM.el.loop = true;                     // 单曲循环
      BGM.el.preload = 'auto';
      BGM.el.volume = 0;
    }
    const el = BGM.el;
    if (!el.paused && el.volume > 0) return;  // 已在播就不重入
    el.play().then(() => {
      bgmFadeTo(BGM_VOL, BGM_FADE_IN);
    }).catch(() => {
      bgmArmGesture();                        // 浏览器自动播放被拦 → 等第一次点触
    });
  }

  function bgmPause(ms) {
    if (!BGM.el || BGM.el.paused) return;
    bgmFadeTo(0, ms == null ? BGM_FADE_OUT : ms, true);
  }

  let bgmGestureArmed = false;
  function bgmArmGesture() {
    if (bgmGestureArmed) return;
    bgmGestureArmed = true;
    const kick = () => {
      bgmGestureArmed = false;
      document.removeEventListener('pointerdown', kick, true);
      document.removeEventListener('touchstart', kick, true);
      bgmPlay();
    };
    document.addEventListener('pointerdown', kick, true);
    document.addEventListener('touchstart', kick, true);
  }

  function bgmStart() {                       // 开屏退场后调用一次
    if (BGM.started) return;
    BGM.started = true;
    bgmPlay();
  }

  function bgmDuck(on) {                      // 台词 / 语音抢占音频时让位
    BGM.ducked = !!on;
    if (on) bgmPause(400); else bgmPlay();
  }

  function renderBgm() {
    const b = $('bgmSwitch');
    if (b) b.setAttribute('aria-pressed', bgmOn() ? 'true' : 'false');
  }

  if ($('bgmSwitch')) {
    $('bgmSwitch').addEventListener('click', () => {
      if (bgmOn()) {
        safeSet(BGM_KEY, '0');
        bgmPause(500);
        toast('已关闭背景音乐 · 以后打开也不会播放');
      } else {
        safeSet(BGM_KEY, '1');
        bgmPlay();
        toast('已开启背景音乐');
      }
      renderBgm();
    });
    renderBgm();
  }

  // 切后台主动停（安卓后台本就会掐音频，主动停更省电），回前台续播
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) bgmPause(250);
    else if (BGM.started) bgmPlay();
  });

  // 台词语音播放（单例，点击切换）
  let audio = null, playingBtn = null;
  $('sheetBody').addEventListener('click', (e) => {
    /* 选择器从 '.skins img' 放宽到 '.skins [data-ski]'：
       全量版缩略图是 <img data-ski>，命中自己；轻量版是 <figure data-ski> 文字胶囊，
       里面没有 img，用旧选择器点不动（2026-11-09 接入子体时发现）。 */
    const sk = e.target.closest('.skins [data-ski]');
    if (sk) { openSkins(Number(sk.dataset.ski) || 0); return; }
    /* 标/界 切换：本 app 保持两条独立记录，点击是跳到配对那一条（cp 字段） */
    const jp = e.target.closest('[data-jump]');
    if (jp) {
      const target = jp.dataset.jump;
      if (target && currentDetail) {
        open(target, currentDetail.v);
        const body = $('sheetBody');
        body.classList.remove('sheet-body-swap');
        void body.offsetWidth;
        body.classList.add('sheet-body-swap');
        tapFeel(8);
      }
      return;
    }
    /* 台词区折叠（移动版默认折叠）：点标题行切换 */
    const fh = e.target.closest('.sect-fold>h3');
    if (fh) { fh.parentElement.classList.toggle('on'); tapFeel(6); return; }
    const b = e.target.closest('.vbtn');
    if (!b) return;
    if (audio && playingBtn === b) {
      audio.pause(); audio.currentTime = 0;
      b.textContent = '▶'; b.classList.remove('on');
      audio = playingBtn = null;
      bgmDuck(false);                         // 台词停下，背景乐续播
      return;
    }
    if (audio) { audio.pause(); if (playingBtn) { playingBtn.textContent = '▶'; playingBtn.classList.remove('on'); } }
    bgmDuck(true);                            // 台词优先，背景乐让位
    const urls = (b.dataset.voices || '').split('|').filter(Boolean);
    if (!urls.length) return;
    if (netWeak()) { toast('当前网络较弱 · 已开启「仅 Wi-Fi 加载」，语音暂缓'); return; }
    audio = new Audio(urls[0]);
    playingBtn = b;
    audio.addEventListener('ended', () => {
      const i = urls.indexOf(audio.src) + 1;
      if (i > 0 && i < urls.length) { audio.src = urls[i]; audio.play().catch(() => {}); }
      else { b.textContent = '▶'; b.classList.remove('on'); audio = playingBtn = null; bgmDuck(false); }
    });
    audio.play().catch(() => {});
    b.textContent = '⏸'; b.classList.add('on');
  });

  /* ============ 登录弹窗（LoginModal · 登入 / 注册 双模式） ============ */
  const modalState = { mode: 'login' };   // login | register
  function openLogin() {
    setModalMode('login');
    for (const id of ['laccount', 'lpwd', 'lcode', 'rusername', 'rpwd', 'rpwd2', 'rnick']) {
      const el = $(id); if (el) el.value = '';
    }
    $('lerr').hidden = true;
    $('lmask').hidden = false;
    $('lmodal').hidden = false;
    document.body.style.overflow = 'hidden';
    setTimeout(() => { try { $('laccount').focus(); } catch (e) { /* 忽略 */ } }, 150);
  }
  function closeLogin() {
    $('lmask').hidden = true;
    $('lmodal').hidden = true;
    document.body.style.overflow = '';
  }
  /* 顶部主分段：【登入】/【注册】——注册隐藏验证码/微信通道，显示注册表单 */
  function setModalMode(m) {
    modalState.mode = (m === 'register') ? 'register' : 'login';
    const isReg = modalState.mode === 'register';
    for (const b of document.querySelectorAll('#lmode button')) {
      b.classList.toggle('active', b.dataset.mode === modalState.mode);
    }
    $('ltabs').hidden = isReg;
    $('accountField').hidden = isReg;          // 注册用独立字段，隐藏登入用的账号框
    $('regFields').hidden = !isReg;
    $('ldiv').hidden = isReg;
    $('lwechat').hidden = isReg;
    $('pwdField').hidden = isReg || viaState.mode !== 'password';
    $('codeField').hidden = isReg || viaState.mode !== 'code';
    $('lsubmit').textContent = isReg ? '立即注册' : '一键登入';
    $('ltitle').textContent = isReg ? '注册 · 开户' : '登入 · 归位';
    $('lsub').textContent = isReg
      ? '账号与收藏均存本机 · 可随时导出备份'
      : '账号密码本地校验 · 收藏 / 历史 / 心得按账号隔离';
    $('lerr').hidden = true;
  }
  function setVia(v) {
    viaState.mode = v;
    for (const b of document.querySelectorAll('#ltabs button')) {
      b.classList.toggle('active', b.dataset.via === v);
    }
    $('pwdField').hidden = modalState.mode === 'register' || v !== 'password';
    $('codeField').hidden = modalState.mode === 'register' || v !== 'code';
    $('lerr').hidden = true;
  }
  function startCodeCountdown() {
    let n = 60;
    const btn = $('sendCodeBtn');
    btn.disabled = true;
    const tick = () => {
      if (n <= 0) { btn.disabled = false; btn.textContent = '获取验证码'; return; }
      btn.textContent = `${n}s 后重发`;
      n -= 1;
      setTimeout(tick, 1000);
    };
    tick();
  }
  /* 登入：密码走本地账号严格校验；验证码 / 微信为快捷通道（无账号自动建号，仍按账号隔离） */
  async function doLogin(how) {
    const err = $('lerr');
    const show = (t) => { err.textContent = t; err.hidden = false; };
    const S = LAS();
    if (!S) { show('本地账号服务未加载，请刷新页面重试'); return; }
    const btn = $('lsubmit');
    const quick = (how === 'wechat' || how === 'code');

    if (quick) {
      const account = $('laccount').value.trim();
      if (how === 'code') {
        if (!account) { show('请输入手机号 / 账号名'); return; }
        const code = $('lcode').value.trim();
        if (!/^\d{6}$/.test(code)) { show('请输入 6 位数字验证码（演示环境任意 6 位数字）'); return; }
      }
      btn.disabled = true; btn.classList.add('loading');
      try {
        const r = S.loginOrCreate(account, { nickname: NICK_POOL[Math.floor(Math.random() * NICK_POOL.length)] });
        closeLogin();
        await UserStore.loginWith(r.session);
        toast(`欢迎，「${r.user.nickname}」· 收藏与历史已按账号隔离`);
      } catch (e) {
        show('登入失败：' + ((e && e.message) || '未知错误'));
      } finally {
        btn.disabled = false; btn.classList.remove('loading');
      }
      return;
    }

    const account = $('laccount').value.trim();
    const pwd = $('lpwd').value;
    if (!account) { show('请输入用户名'); return; }
    if (!pwd) { show('请输入密码'); return; }
    btn.disabled = true; btn.classList.add('loading');
    try {
      const r = await authLogin(account, pwd, S);
      if (!r.ok) {
        show(r.error);
        if (/没有这个账号/.test(r.error)) {            // 没账号→引导去注册
          setTimeout(() => { setModalMode('register'); $('rusername').value = account; }, 900);
        }
        return;
      }
      closeLogin();
      await UserStore.loginWith(r.session);
      toast(`欢迎归来，「${r.user.nickname}」· 已加载该账号的收藏`);
    } catch (e) {
      show('登入失败：' + ((e && e.message) || '未知错误'));
    } finally {
      btn.disabled = false; btn.classList.remove('loading');
    }
  }

  /* 注册：校验（用户名非空/不重复、密码 ≥6 位、两次一致）→ 落盘 → 自动登入 */
  async function doRegister() {
    const err = $('lerr');
    const show = (t) => { err.textContent = t; err.hidden = false; };
    const S = LAS();
    if (!S) { show('本地账号服务未加载，请刷新页面重试'); return; }
    const username = $('rusername').value.trim();
    const pwd = $('rpwd').value;
    const pwd2 = $('rpwd2').value;
    const nick = $('rnick').value.trim();
    if (!username) { show('请输入用户名（登录唯一标识）'); return; }
    if (pwd.length < S.PWD_MIN) { show(`密码不少于 ${S.PWD_MIN} 位`); return; }
    if (pwd !== pwd2) { show('两次输入的密码不一致'); return; }
    const btn = $('lsubmit');
    btn.disabled = true; btn.classList.add('loading');
    try {
      const r = await authRegister(username, pwd, nick, S);
      if (!r.ok) { show(r.error); return; }
      const lr = S.login(username, pwd);               // 注册成功即自动登入
      if (!lr.ok) { show('注册成功，但自动登入失败：' + lr.error); return; }
      closeLogin();
      await UserStore.loginWith(lr.session);
      toast(`注册成功，已自动登入 · 「${r.user.nickname}」${r.localOnly ? '（离线注册，仅本机）' : ''}`);
    } catch (e) {
      show('注册失败：' + ((e && e.message) || '未知错误'));
    } finally {
      btn.disabled = false; btn.classList.remove('loading');
    }
  }
  function initAuth() {
    // 恢复上次会话（刷新不掉线）：以 LocalAuthService 的会话为准
    const S = LAS();
    const s = S ? S.current() : null;
    if (s) { UserStore.user = s; safeSet(USER_KEY, JSON.stringify(s)); }
    else { try { localStorage.removeItem(USER_KEY); } catch (e) { /* 旧版 mock 会话作废 */ } }
    setModalMode('login');
    renderAuth();
    updateLocalDataSub();
    // 注册表单底部说明：配了账号服务器就改成「服务器同步」，
    // 不能让用户以为账号还只存在本机（这句话是承诺，必须跟着实现走）。
    const regNote = document.querySelector('#regFields .lnote');
    if (regNote && window.CloudAuth && window.CloudAuth.available()) {
      regNote.textContent = '账号由服务器校验 · 收藏 / 历史 / 心得可跨设备同步；'
        + '断网时先存本机，联网后自动补传。';
    }
    // 登录态开屏：静默拉一次云端，把别的设备改过的收藏/历史合并过来（断网直接跳过）
    if (s && window.CloudAuth && window.CloudAuth.available()) {
      setTimeout(() => {
        mergeCloud()
          .then(() => { renderAuth(); refreshAccountUI(); })
          .catch(() => {});
      }, 400);
    }
    // 唤起入口：头部朱印 / 设置卡账号行（游客=登录，登录态=切换账号）
    $('loginSeal').addEventListener('click', openLogin);
    $('acctBtn').addEventListener('click', openLogin);
    $('logoutBtn').addEventListener('click', async () => {
      if (!UserStore.isLogin()) return;
      UserStore.logout();
      toast('已退出登录 · 收藏仍保留在该账号中');
    });
    // 弹窗本体
    $('lmask').addEventListener('click', closeLogin);
    $('lclose').addEventListener('click', closeLogin);
    $('lguest').addEventListener('click', closeLogin);
    $('lmode').addEventListener('click', (e) => {
      const b = e.target.closest('[data-mode]');
      if (b) setModalMode(b.dataset.mode);
    });
    $('ltabs').addEventListener('click', (e) => {
      const b = e.target.closest('[data-via]');
      if (b) setVia(b.dataset.via);
    });
    $('sendCodeBtn').addEventListener('click', async () => {
      const account = $('laccount').value.trim();
      if (!account) {
        $('lerr').textContent = '请先填写手机号 / 账号名';
        $('lerr').hidden = false;
        return;
      }
      $('sendCodeBtn').disabled = true;
      try { await AuthAPI.sendCode(account); } catch (e) { /* 忽略 */ }
      $('lerr').hidden = true;
      toast('验证码已发送（演示环境：任意 6 位数字可登入）');
      startCodeCountdown();
    });
    $('lform').addEventListener('submit', (e) => {
      e.preventDefault();
      if (modalState.mode === 'register') doRegister();
      else doLogin(viaState.mode);
    });
    $('lwechat').addEventListener('click', () => doLogin('wechat'));

    /* —— 本地账号与数据管理（检视抽屉） —— */
    $('localDataRow').addEventListener('click', openAccountPanel);
    $('adm').addEventListener('click', closeAccountPanel);
    $('adClose').addEventListener('click', closeAccountPanel);
    $('adExport').addEventListener('click', exportAllData);
    $('adImport').addEventListener('click', () => $('adFile').click());
    $('adFile').addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      importBackup(f);
      e.target.value = '';
    });
    $('adClear').addEventListener('click', clearAllAccounts);
    // 账号表被外部改动（导入 / 删除 / 清空）时同步界面
    if (S && S.on) S.on(() => { updateLocalDataSub(); });
  }

  /* ============ 免责声明弹窗（DisclaimerModal · 原生等价组件） ============
     等价于 <DisclaimerModal :visible="dmOpen" @close="dmOpen = false" />：
     openDisclaimer()/closeDisclaimer() 即 visible 开关；
     遮罩 / 右上角× / 底部【我已悉知并同意】均为 close 触发器。
     入口：设置卡 disclaimRow + 页脚 ftDisclaim（全局唯一实例，复用组件）。 */
  function openDisclaimer() {
    $('dmask').hidden = false;
    $('dmodal').hidden = false;
    document.body.style.overflow = 'hidden';
  }
  function closeDisclaimer() {
    const m = $('dmodal'), k = $('dmask');
    if (m.hidden) return;                      // 已关闭（防连点重播退场动画）
    m.classList.add('closing'); k.classList.add('closing');
    setTimeout(() => {
      m.hidden = true; k.hidden = true;
      m.classList.remove('closing'); k.classList.remove('closing');
      document.body.style.overflow = '';
    }, 170);                                   // 与 dmout/fadeout .18s 对齐
  }
  function initDisclaimer() {
    $('disclaimRow').addEventListener('click', openDisclaimer);
    $('ftDisclaim').addEventListener('click', openDisclaimer);
    $('dmask').addEventListener('click', closeDisclaimer);
    $('dclose').addEventListener('click', closeDisclaimer);
    $('dagree').addEventListener('click', closeDisclaimer);
  }

  /* ============ 更新优化说明（UpdateModal · 数据驱动 data/changelog.json） ============
     触发一：启动时 window.__SGS_APP_V 与上次看过的版本（localStorage: sgs.seenUpdateV）不同
             → 开屏退场后自动弹一次，同一个版本只弹一次；
     触发二：我的 → 偏好与设置 → 更新优化说明（updateRow），随时手动打开，看得到全部历史。
     说明内容全部来自 data/changelog.json 的 updates 数组（加一条即多一次说明，不用改代码）；
     取不到数据时不弹空窗（自动触发静默跳过；手动打开则给提示文案）。
     版本号来源优先级：window.__SGS_APP_V（index.html，权威） > changelog.json 的 app 字段。 */
  const UPDATE_SEEN_KEY = 'sgs.seenUpdateV';
  const CHANGELOG_URL = 'data/changelog.json';
  let CHANGELOG = null, changelogTask = null;

  function appVersion() {
    return String(window.__SGS_APP_V || (CHANGELOG && CHANGELOG.app) || '').trim();
  }
  function loadChangelog() {
    if (changelogTask) return changelogTask;
    const url = CHANGELOG_URL + (window.__SGS_ASSET_V ? '?v=' + window.__SGS_ASSET_V : '');
    changelogTask = fetchJSON(url)
      .catch(() => ({ updates: [] }))                  // 拿不到就当没有（绝不弹空窗）
      .then((d) => { CHANGELOG = (d && Array.isArray(d.updates)) ? d : { updates: [] }; return CHANGELOG; });
    return changelogTask;
  }
  function updItemsHtml(items) {
    const list = (items || []).filter((it) => it && (it.d || it.t));
    if (!list.length) return '<p class="up-empty">本版暂无更细的分类。</p>';
    return '<ul class="up-list">' + list.map((it) => {
      const k = String(it.t || '更新').trim() || '更新';
      return '<li><span class="up-t" data-k="' + esc(k) + '">' + esc(k) + '</span>' +
             '<span class="up-d">' + esc(it.d || '') + '</span></li>';
    }).join('') + '</ul>';
  }
  function updBodyHtml(updates, expandFirst) {
    const list = (updates || []).filter((u) => u && u.v);
    if (!list.length) return '<p class="up-empty">暂无更新记录。</p>';
    return list.map((u, i) => {
      // 只有「版本变了 → 开屏退场后自动弹一次」时展开最新一版（i === 0）；
      // 从「我的 → 更新优化说明」手动进来自查历史，一律折叠，方便一眼扫版本列表。
      const open = expandFirst === true && i === 0;
      const ver = '<button class="up-ver" type="button" aria-expanded="' + (open ? 'true' : 'false') + '">' +
        '<b class="up-vno">' + esc(u.v) + '</b>' +
        (u.date ? '<span class="up-date">' + esc(u.date) + '</span>' : '') +
        (u.tag ? '<span class="up-tag">' + esc(u.tag) + '</span>' : '') +
        '<i class="up-chev" aria-hidden="true"></i></button>';
      return '<section class="up-sec' + (open ? ' is-open' : '') + '" data-v="' + esc(u.v) + '">' +
        ver + '<div class="up-body">' + updItemsHtml(u.items) + '</div></section>';
    }).join('');
  }
  function openUpdates(auto) {
    const m = $('umodal');
    $('umask').hidden = false;
    m.hidden = false;
    document.body.style.overflow = 'hidden';
    // auto === true 只发生在「版本变了 → 开屏退场后自动弹一次」，此时展开最新一版；
    // 手动进来（我的 → 更新优化说明）全部折叠。
    const expandFirst = auto === true;
    if (CHANGELOG) $('ubody').innerHTML = updBodyHtml(CHANGELOG.updates, expandFirst);
    else {
      $('ubody').innerHTML = '<p class="up-empty">正在载入更新说明…</p>';
      loadChangelog().then((cl) => { if (!m.hidden) $('ubody').innerHTML = updBodyHtml(cl.updates, expandFirst); });
    }
  }
  function closeUpdates() {
    const m = $('umodal'), k = $('umask');
    if (m.hidden) return;                              // 已关闭（防连点重播退场动画）
    m.classList.add('closing'); k.classList.add('closing');
    setTimeout(() => {
      m.hidden = true; k.hidden = true;
      m.classList.remove('closing'); k.classList.remove('closing');
      document.body.style.overflow = '';
    }, 170);                                           // 与 dmout/fadeout .18s 对齐
  }
  function syncUpdateRow() {                           // 入口行的副标题：v版本号 · 共 N 次
    const el = $('updateSub');
    if (!el) return;
    const v = appVersion();
    const n = (CHANGELOG && CHANGELOG.updates) ? CHANGELOG.updates.length : 0;
    el.innerHTML = (v ? 'v' + esc(v) : '查看历次更新') +
      (n > 1 ? ' · 共 ' + n + ' 次' : '') + ' <i class="darr" aria-hidden="true">›</i>';
  }
  function initUpdates() {
    $('updateRow').addEventListener('click', () => openUpdates(false));  // 手动：全部折叠
    $('umask').addEventListener('click', closeUpdates);
    $('uclose').addEventListener('click', closeUpdates);
    $('uok').addEventListener('click', closeUpdates);
    // 折叠交互：点版本头展开/收起（事件委托，ubody 内容整体换过也不用重绑）
    $('ubody').addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('.up-ver') : null;
      if (!btn) return;
      const sec = btn.closest('.up-sec');
      if (!sec) return;
      const on = sec.classList.toggle('is-open');
      btn.setAttribute('aria-expanded', on ? 'true' : 'false');
    });
    syncUpdateRow();                                   // 先用静态版本号占位
    loadChangelog().then(syncUpdateRow);               // 数据到位后补「共 N 次」
  }
  function maybeShowUpdate() {                         // 开屏退场后的自动弹（版本变了才弹）
    const v = appVersion();
    if (!v || safeGet(UPDATE_SEEN_KEY) === v) return;  // 本版已看过 → 不再打扰
    loadChangelog().then((cl) => {
      if (!cl.updates.length) return;                  // 没有条目：不弹空窗
      safeSet(UPDATE_SEEN_KEY, v);
      openUpdates(true);                             // 自动首弹：展开最新一版
    }).catch(() => { /* 静默 */ });
  }

  /* ============ SplashScreen 开屏加载页（原生等价 <SplashScreen onFinish/>） ============
     进度来自真实预加载步骤（索引清单 45% / 版本数据 85% / 首屏渲染 100%），不做假进度；
     最小展示 3.5s → 600ms 淡出微放大 → 卸载；【跳过】或出错路径即时结束。 */
  const SPLASH_MIN = 3500;
  const SPLASH_QUOTES = [
    '山不厌高，海不厌深。周公吐哺，天下归心。',
    '运筹帷幄之中，决胜千里之外。',
    '一人一口，何足挂齿？',
    '鞠躬尽瘁，死而后已。',
    '老骥伏枥，志在千里；烈士暮年，壮心不已。',
    '既生瑜，何生亮。',
    '万事俱备，只欠东风。',
    '淡泊以明志，宁静以致远。'
  ];
  const SPLASH = { t0: 0, cdTimer: 0, qTimer: 0, finTimer: 0, done: false, out: false, onOut: 0 };
  function splashStart() {
    SPLASH.t0 = Date.now();
    let qi = Math.floor(Math.random() * SPLASH_QUOTES.length);
    const showQuote = () => {
      const el = $('spQuote');
      el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';  // 重播 ink-fade
      el.textContent = SPLASH_QUOTES[qi % SPLASH_QUOTES.length]; qi++;
    };
    showQuote();
    SPLASH.qTimer = setInterval(showQuote, 2000);
    SPLASH.cdTimer = setInterval(() => {
      const left = Math.ceil((SPLASH_MIN - (Date.now() - SPLASH.t0)) / 1000);
      $('splashSkip').textContent = left > 0 ? '跳过 ' + left + 's' : '进入';
    }, 250);
    $('splashSkip').addEventListener('click', splashSkipNow);
  }
  function splashProgress(p) {
    $('spFill').style.width = p + '%';
    $('spPct').textContent = p + '%';
  }
  function splashFinish() {
    if (SPLASH.done) return;
    SPLASH.done = true;
    splashProgress(100);
    SPLASH.finTimer = setTimeout(splashOut,              // 补足最小展示 3.5s 再退场
      Math.max(0, SPLASH_MIN - (Date.now() - SPLASH.t0)));
  }
  function splashSkipNow() {                             // 跳过：打断补足等待，立即退场
    if (SPLASH.out) return;
    SPLASH.done = true;                                  // 之后 boot 的 finish 直接 return
    if (SPLASH.finTimer) { clearTimeout(SPLASH.finTimer); SPLASH.finTimer = 0; }
    splashOut();
  }
  function splashOut() {
    if (SPLASH.out) return;
    SPLASH.out = true;
    clearInterval(SPLASH.cdTimer); clearInterval(SPLASH.qTimer);   // 退场时才停轮播/倒计时
    const el = $('splash');
    el.classList.add('out');                             // 600ms 淡出 + scale(1.04)
    setTimeout(() => {                                   // 随后从渲染树卸载，并交棒给开屏后的提示（更新优化说明）
      el.hidden = true;
      const cb = SPLASH.onOut; SPLASH.onOut = 0;         // 只触发一次（跳过路径也是同一条出口）
      if (cb) { try { cb(); } catch (e) { /* 静默 */ } }
    }, 620);
  }
  function precacheAvatars() {                           // 预缓存前 10 位高频武将缩略图（后台，不阻塞）
    // na（无头像，如「未实装」版本条目）跳过 —— 否则会为必然不存在的文件发一串 404
    try { G.slice(0, 10).forEach(g => { if (g.na) return; const im = new Image(); im.src = recAv(g); }); }
    catch (e) { /* 静默 */ }
  }

  /* ============ PageHeader 大抬头通用组件（原生等价） ============
     等价于 <PageHeader title="..." subtitle="..." badge="..." action={{label,onClick}} />：
     pageHeader(cfg) 渲染进挂载点并绑定右侧功能按键，两页复用同一工厂。 */
  function pageHeader(cfg) {
    const el = $(cfg.mount);
    el.innerHTML =
      '<div class="ph-left">' +
      '<div class="ph-titlerow">' +
      '<b class="ph-title kai">' + esc(cfg.title) + '</b></div>' +
      '<p class="ph-sub">' + esc(cfg.subtitle) + '</p></div>' +
      (cfg.actionLabel ? '<button class="phead-btn kai" type="button">' + esc(cfg.actionLabel) + '</button>' : '');
    if (cfg.actionLabel) el.querySelector('.phead-btn').addEventListener('click', cfg.onAction);
    return el;
  }
  function initHeroHeader() {
    pageHeader({
      mount: 'heroHead', seal: '将', title: '群英图谱',
      subtitle: '典藏全势力武将 · 技能台词全面收录',
      actionLabel: '随机',
      onAction: () => {
        if (!GLIST.length) { toast('武将数据加载中，请稍候'); return; }
        open(GLIST[Math.floor(Math.random() * GLIST.length)].id);   // 当前版本随机一位武将详情
        tapFeel(8);
      }
    });
  }
  /* ============ OL 资讯模块（第六 Tab · 官方游戏资讯桥接） ============
     数据链路：官网 news/715 → v2/fetch_ol_news.py（构建期抓取）
               → data/ol_news/news.json（静态文件）+ data/ol_news/covers/*.webp
     ★ app 运行时不请求官网：官网有防盗链（Tengine ACL 校验 Referer）、会改版、有限流。
       构建期抓取 + 静态落地 = 离线可用、零跨域、官网页脚改版不影响。
     同步：本地服务运行时点「同步最新」→ POST /api/olnews/sync（serve.py 负责跑脚本）；
           双击 html 打开（file://）时该按钮不可用，需重跑 python v2/fetch_ol_news.py。
     「新品武将」：公告正文的固定模板块由 v2/parse_new_heroes.py 抽出，挂在条目的
               newHeroes 字段；详情页展示，并与当前武将库比对提示未收录。 */
  const OL_URL = vq(DATA_DIR + 'ol_news/news.json');
  const OL_SEEN_KEY = 'ol.seenIds';        // 已读资讯 id（用于 New 标签）
  let OL = null;                           // {updatedAt, since, count, items[]}
  const OLS = { cat: 'all', heroOnly: false };

  function olSeen() {
    try { return JSON.parse(safeGet(OL_SEEN_KEY) || '[]'); } catch (e) { return []; }
  }
  function olIsNew(it) {
    // 发布时间在 7 天内且未读过 = 新
    const seen = olSeen();
    if (seen.indexOf(it.id) >= 0) return false;
    const d = Date.parse((it.pub || it.date || '').replace(/-/g, '/'));
    if (!d) return false;
    return (Date.now() - d) <= 7 * 864e5;
  }
  function olUnseenCount() {
    if (!OL) return 0;
    return OL.items.filter(olIsNew).length;
  }
  function markOlNewsSeen() {
    if (!OL) return;
    const ids = OL.items.map((x) => x.id);
    safeSet(OL_SEEN_KEY, JSON.stringify(ids));
    renderOlNewDot();
  }
  function renderOlNewDot() {
    // 底部 Tab 的资讯入口已移除，未读角标改挂到轮播第 2 个圆点上（入口在此）
    const dot = $('bxDots') && $('bxDots').querySelector('.bx-dot[data-i="1"]');
    if (!dot) return;
    dot.classList.toggle('has-new', olUnseenCount() > 0);
  }

  function renderOlHeader() {
    pageHeader({
      mount: 'olNewsHead', seal: '讯', title: 'OL资讯',
      subtitle: '三国杀OL官网 · 活动公告与版本动态',
      // 底部 TabBar 的资讯入口已移除，入口在首页轮播第 2 屏 —— 故这里给「返回」
      // 而不是「刷新」（页内同步条已有一键同步按钮）
      actionLabel: '返回',
      onAction: () => go('home'),
    });
  }

  function renderOlSyncBar() {
    const bar = $('olSync'), tx = $('olSyncTx');
    if (!bar || !tx) return;
    bar.classList.remove('loading', 'stale');
    if (!OL) { tx.textContent = '数据加载中…'; bar.classList.add('loading'); return; }
    const when = OL.updatedAt || '未知';
    const stale = (Date.now() - Date.parse(when.replace(/-/g, '/'))) > 3 * 864e5;
    if (stale) bar.classList.add('stale');
    tx.textContent = (stale ? '数据已超过 3 天未同步 · ' : '数据更新于 ') + when +
      '　共 ' + (OL.count || 0) + ' 条';
  }

  // 分类筛选（含 New 标签）
  function renderOlCats() {
    const el = $('olCats');
    if (!el || !OL) return;
    const counts = {};
    OL.items.forEach((i) => { counts[i.cat] = (counts[i.cat] || 0) + 1; });
    const order = ['活动', '公告', '赛事', '资讯'];
    const cats = order.filter((c) => counts[c]);
    Object.keys(counts).forEach((c) => { if (cats.indexOf(c) < 0) cats.push(c); });

    const nNew = olUnseenCount();
    let html = '<button class="chip' + (OLS.cat === 'all' ? ' active' : '') +
      '" data-ocat="all" type="button">全部 ' + OL.items.length +
      (nNew ? '<i class="chip-new">NEW</i>' : '') + '</button>';
    html += cats.map((c) => {
      const cn = OL.items.filter((i) => i.cat === c && olIsNew(i)).length;
      return '<button class="chip' + (OLS.cat === c ? ' active' : '') +
        '" data-ocat="' + esc(c) + '" type="button">' + esc(c) + ' ' + counts[c] +
        (cn ? '<i class="chip-new">NEW</i>' : '') + '</button>';
    }).join('');
    el.innerHTML = html;
  }

  function olVisible() {
    if (!OL) return [];
    return OL.items.filter((i) => {
      if (OLS.cat !== 'all' && i.cat !== OLS.cat) return false;
      if (OLS.heroOnly && !(i.newHeroes && i.newHeroes.length)) return false;
      return true;
    });
  }

  function renderOlGrid() {
    const grid = $('olGrid'), emp = $('olEmpty'), cnt = $('olCount');
    if (!grid || !OL) return;
    const list = olVisible();
    if (cnt) cnt.textContent = list.length + ' / ' + OL.items.length + ' 条';
    const hb = $('olHeroOnly');
    if (hb) {
      const n = OL.items.filter((i) => i.newHeroes && i.newHeroes.length).length;
      hb.textContent = (OLS.heroOnly ? '✓ 只看有新武将' : '只看有新武将') +
        (n ? '（' + n + '）' : '');
      hb.style.fontWeight = OLS.heroOnly ? '600' : '';
    }
    if (!list.length) { grid.innerHTML = ''; if (emp) emp.hidden = false; return; }
    if (emp) emp.hidden = true;

    grid.innerHTML = list.map((i) => {
      const cover = i.cover ? vq(DATA_DIR + 'ol_news/' + i.cover) : '';
      const body = (i.body || '').replace(/\s+/g, ' ').trim();
      const sum = body ? body.slice(0, 150) : '（本条公告为图片形式，无文字正文）';
      const hs = i.newHeroes || [];
      const heroLine = hs.length
        ? '<div class="ol-heroline"><b>新武将</b>' + hs.map((h) =>
            esc(h.name) + '<span class="ol-hp">' + esc(h.countryName + '·' + (h.hp || '?') + '体力') + '</span>'
          ).join('　') + '</div>'
        : '';
      return '<article class="ol-card" data-oid="' + esc(i.id) + '">' +
        '<div class="ol-thumb">' +
        (cover ? '<img loading="lazy" src="' + esc(cover) + '" alt="">'
               : '<div class="ol-noimg">原文为图片公告</div>') +
        '<span class="ol-badge" data-cat="' + esc(i.cat) + '">' + esc(i.cat) + '</span>' +
        (hs.length ? '<span class="ol-newhero-tag">新武将 ' + hs.length + '</span>' : '') +
        (olIsNew(i) ? '' : '') +
        '</div>' +
        '<div class="ol-cbody">' +
        '<div class="ol-ct">' + esc(i.title) + '</div>' +
        '<div class="ol-cmeta"><span>' + esc(i.date) + '</span>' +
        '<span class="ol-cdot">·</span><span>' + (i.body || '').length + ' 字</span>' +
        (olIsNew(i) ? '<span class="ol-cdot">·</span><span style="color:var(--zhu);font-weight:600">NEW</span>' : '') +
        '</div>' +
        '<div class="ol-csum">' + esc(sum) + '</div>' +
        heroLine +
        '</div></article>';
    }).join('');
  }

  async function loadOlNews(force) {
    /* 轻量子体不装 data/ol_news，这里直接短路，省掉一次必然 404 的请求。 */
    if (LITE && (LITE.hide || []).includes('olnews')) return;
    const bar = $('olSync');
    if (!OL || force) {
      if (bar) { bar.classList.add('loading'); }
      try {
        OL = await fetchJSON(OL_URL + (force ? '?t=' + Date.now() : ''));
      } catch (e) {
        if (bar) { bar.classList.remove('loading'); bar.classList.add('stale'); }
        const tx = $('olSyncTx');
        if (tx) tx.textContent = '资讯数据读取失败：' + e.message;
        if (!OL) { const emp = $('olEmpty'); if (emp) { emp.textContent = '资讯数据未就绪，请先运行抓取脚本'; emp.hidden = false; } }
        return;
      }
    }
    renderOlSyncBar(); renderOlCats(); renderOlGrid(); renderOlNewDot();
  }

  /* ---------- 资讯详情弹窗 ---------- */
  let OL_GUARD = 0;
  function olHeroInLib(name) {
    // 在当前版本武将库里按名称模糊匹配（去掉「谋/界/SP/族/星/威」等前缀再比）
    const strip = (s) => String(s || '').replace(/^(谋|界|SP|sp|族|星|威|神|标)/, '');
    const target = strip(name);
    if (!target) return null;
    return G.find((g) => strip(g.n) === target) || G.find((g) => String(g.n) === String(name)) || null;
  }

  // ============ OL 资讯：正文 blocks 渲染（结构化排版） ============
  // 官网正文原是表格/分栏，剥成纯文本后散列严重。抓取期已把它结构化成
  // blocks（section/hero/table/kvline/kvlist/note/list/p/skills/ttl），
  // 这里按类型渲染，避免「一行一个词、留白巨大」。
  const OLC = { wei: '魏', shu: '蜀', wu: '吴', qun: '群', shen: '神', jin: '晋' };

  function olHeroCard(h) {
    const ck = h.countryKey || '';
    const stats = [
      h.hp ? h.hp + ' 体力' : '',
      h.gender === 'male' ? '男' : (h.gender === 'female' ? '女' : ''),
    ].filter(Boolean);
    return '<div class="olb-hero">' +
      '<div class="olb-hero-top">' +
      '<b class="olb-hero-name">' + esc(h.name || '') + '</b>' +
      (ck ? '<span class="olb-cty c-' + esc(ck) + '">' + esc(h.country || OLC[ck] || '') + '</span>' : '') +
      stats.map((s) => '<span class="olb-stat">' + esc(s) + '</span>').join('') +
      '</div>' +
      (h.feature ? '<div class="olb-feat">' + esc(h.feature) + '</div>' : '') +
      ((h.skills || []).length
        ? '<ul class="olb-skills">' + h.skills.map((s) =>
            '<li><b>【' + esc(s.name) + '】</b><span>' + esc(s.desc) + '</span></li>').join('') + '</ul>'
        : '') +
      (h.obtain ? '<div class="olb-obtain"><i>获取</i>' + esc(h.obtain) + '</div>' : '') +
      '</div>';
  }

  function olTable(t) {
    const head = t.head || [], rows = t.rows || [];
    const w = head.length;
    const LONG = 24;                       // 超过则默认折叠
    const long = rows.length > LONG;
    let html = '<div class="olb-tablewrap' + (long ? ' is-long' : '') + '">' +
      '<table class="olb-table">';
    if (t.title) html += '<caption>' + esc(t.title) + '</caption>';
    if (w >= 2) {
      html += '<thead><tr>' + head.map((h) => '<th>' + esc(h) + '</th>').join('') + '</tr></thead>';
    }
    html += '<tbody>';
    for (let ri = 0; ri < rows.length; ri++) {
      const r = rows[ri];
      const hide = long && ri >= LONG ? ' class="olb-hidden"' : '';
      html += '<tr' + hide + '>';
      for (let i = 0; i < w; i++) {
        const cell = r[i] == null ? '' : String(r[i]);
        html += '<td' + (i === 0 ? ' class="olb-td-k"' : '') + '>' + esc(cell) + '</td>';
      }
      html += '</tr>';
    }
    html += '</tbody></table>';
    if (long) {
      const label = '展开全部 ' + rows.length + ' 行 ↓';
      html += '<button class="olb-more" type="button" data-more="1" data-label="' +
        esc(label) + '">' + esc(label) + '</button>';
    }
    html += '</div>';
    return html;
  }

  function olBlocks(list) {
    if (!list || !list.length) return '';
    let out = '', i = 0;
    while (i < list.length) {
      const b = list[i];
      switch (b.type) {
        case 'section':
          out += '<h3 class="olb-sec">' + esc(b.text) + '</h3>'; i++; break;
        case 'ttl':
          out += '<h4 class="olb-ttl">' + esc(b.text) + '</h4>'; i++; break;
        case 'hero':
          out += olHeroCard(b); i++; break;
        case 'table':
          out += olTable(b); i++; break;
        case 'kvline':
          out += '<div class="olb-kv"><span class="olb-k">' + esc(b.k) + '</span>' +
                 '<span class="olb-v">' + esc(b.v) + '</span></div>'; i++; break;
        case 'kvlist': {
          out += '<div class="olb-kvlist">' + (b.items || []).map((p) =>
            '<div class="olb-kvrow"><span>' + esc(p.k) + '</span><b>' + esc(p.v) + '</b></div>').join('') +
            '</div>'; i++; break;
        }
        case 'note':
          out += '<p class="olb-note">' + esc(b.text) + '</p>'; i++; break;
        case 'list':
          out += '<ul class="olb-list' + (b.style === 'plain' ? ' plain' : '') + '">' +
            (b.items || []).map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>'; i++; break;
        case 'skills':
          out += '<ul class="olb-skills">' + (b.items || []).map((s) =>
            '<li><b>【' + esc(s.name) + '】</b><span>' + esc(s.desc) + '</span></li>').join('') + '</ul>';
          i++; break;
        default: {
          // 连续短 p 合并成一组，避免逐行撑开巨大的垂直留白
          const run = [];
          let j = i;
          while (j < list.length && list[j].type === 'p') {
            run.push(list[j].text); j++;
          }
          out += '<p class="olb-p">' + run.map(esc).join('<br>') + '</p>';
          i = j;
        }
      }
    }
    return out;
  }

  function openOlNews(id) {
    if (!OL) return;
    const it = OL.items.find((x) => x.id === id);
    if (!it) return;
    OL_GUARD = Date.now();

    const cover = it.cover ? vq(DATA_DIR + 'ol_news/' + it.cover) : '';
    const hs = it.newHeroes || [];

    const heroBlock = hs.length ? (
      '<div class="ol-newheros">' +
      '<div class="ol-nh-head">新品武将<i>共 ' + hs.length + ' 位 · 摘自公告原文</i></div>' +
      hs.map((h) => {
        const inLib = olHeroInLib(h.name);
        const stats = [h.countryName, h.hp ? h.hp + '体力' : '', h.gender === 'male' ? '男' : (h.gender === 'female' ? '女' : '')]
          .filter(Boolean).join(' · ');
        return '<div class="ol-nh">' +
          '<div class="ol-nh-top"><b>' + esc(h.name) + '</b>' +
          (h.countryName ? '<span class="kt">' + esc(h.countryName) + '</span>' : '') +
          '<span class="ol-nh-stats">' + esc(stats) + '</span></div>' +
          (h.feature ? '<div class="ol-nh-feat">' + esc(h.feature) + '</div>' : '') +
          (h.skills && h.skills.length
            ? '<ul class="ol-nh-sk">' + h.skills.map((s) =>
                '<li><b>【' + esc(s.name) + '】</b>' + esc(s.desc) + '</li>').join('') + '</ul>'
            : '') +
          (inLib
            ? '<div class="ol-nh-miss">武将库已收录 → <b data-onh="' + esc(inLib.id) + '">查看 ' +
              esc(inLib.n) + '</b></div>'
            : '<div class="ol-nh-miss">武将库尚未收录，可作为下次补录候选</div>') +
          '</div>';
      }).join('') +
      '</div>'
    ) : '';

    $('olBody').innerHTML =
      '<div class="ol-dh">' +
      '<div class="ol-dtop">' +
      '<span class="ol-dcat" data-cat="' + esc(it.cat) + '">' + esc(it.cat) + '</span>' +
      '<span class="ol-ddate">' + esc(it.pub || it.date) + '</span>' +
      (olIsNew(it) ? '<span class="ol-ddate" style="color:var(--zhu);font-weight:600">NEW</span>' : '') +
      '</div>' +
      '<h2>' + esc(it.title) + '</h2>' +
      '</div>' +
      (cover ? '<div class="ol-dcover"><img src="' + esc(cover) + '" alt=""></div>' : '') +
      heroBlock +
      ((it.blocks && it.blocks.length)
        ? '<div class="ol-dbody olb">' + olBlocks(it.blocks) + '</div>'
        : '<div class="ol-dbody">' +
          esc(it.body || '（本条公告为图片形式，无文字正文，请前往官网查看原图）') + '</div>') +
      '<div class="ol-src">' +
      '<a href="' + esc(it.url) + '" target="_blank" rel="noopener">查看官网原文 ↗</a>' +
      '<span style="font-size:11px;color:var(--ink3)">来源：三国杀OL官网</span>' +
      '</div>';

    $('olmask').hidden = false;
    $('olmodal').hidden = false;
    document.body.style.overflow = 'hidden';
  }
  function closeOlNews() {
    if (Date.now() - OL_GUARD < 250) return;
    $('olmask').hidden = true;
    $('olmodal').hidden = true;
    document.body.style.overflow = '';
  }

  /* ---------- 「同步最新」：走本地服务（file:// 下不可用） ---------- */
  async function syncOlNews() {
    const btn = $('olSyncBtn'), tx = $('olSyncTx');
    if (IS_OFFLINE) { toast('离线版已内置全部资讯，无需同步'); return; }
    if (location.protocol === 'file:') {
      toast('本地文件模式无法自动同步，请运行：python v2/fetch_ol_news.py --pages 5');
      return;
    }
    if (btn.disabled) return;
    btn.disabled = true;
    const old = btn.textContent;
    btn.textContent = '同步中…';
    if (tx) tx.textContent = '正在抓取官网最新资讯…';
    try {
      const r = await fetch('api/olnews/sync', { method: 'POST' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.ok === false) throw new Error(d.error || ('HTTP ' + r.status));
      await loadOlNews(true);
      toast('同步完成，共 ' + (d.count != null ? d.count : (OL ? OL.count : '?')) + ' 条');
    } catch (e) {
      toast('同步失败：' + e.message);
      renderOlSyncBar();
    } finally {
      btn.disabled = false;
      btn.textContent = old;
    }
  }

  async function initOlNews() {
    renderOlHeader();
    if ($('olCats')) {
      $('olCats').addEventListener('click', (e) => {
        const t = e.target.closest('[data-ocat]'); if (!t) return;
        OLS.cat = t.dataset.ocat;
        renderOlCats(); renderOlGrid();
      });
    }
    if ($('olHeroOnly')) {
      $('olHeroOnly').addEventListener('click', () => {
        OLS.heroOnly = !OLS.heroOnly; renderOlGrid();
      });
    }
    if ($('olGrid')) {
      $('olGrid').addEventListener('click', (e) => {
        const t = e.target.closest('[data-oid]'); if (t) openOlNews(t.dataset.oid);
      });
    }
    if ($('olmask')) $('olmask').addEventListener('click', closeOlNews);
    if ($('olclose')) $('olclose').addEventListener('click', closeOlNews);
    if ($('olSyncBtn')) $('olSyncBtn').addEventListener('click', syncOlNews);
    // 详情页里「查看 X」跳到武将详情 + 长表格展开
    if ($('olBody')) {
      $('olBody').addEventListener('click', (e) => {
        const more = e.target.closest('[data-more]');
        if (more) {
          const wrap = more.closest('.olb-tablewrap');
          if (wrap) {
            const open = wrap.classList.toggle('expanded');
            wrap.querySelectorAll('.olb-hidden').forEach((tr) => {
              tr.classList.toggle('olb-hidden', !open);
            });
            more.textContent = open ? '收起 ↑' : more.dataset.label;
          }
          return;
        }
        const t = e.target.closest('[data-onh]'); if (!t) return;
        closeOlNews();
        setTimeout(() => { go('heroes'); open(t.dataset.onh); }, 120);
      });
    }
    // 预取数据以便 Tab 上有 NEW 角标（不阻塞首屏）
    loadOlNews(false);
  }

  /* ============ 一将成名资讯模块（轮播第 3 屏 · 三国杀十周年） ============
     数据链路：x.sanguosha.com/news/activity → v2/fetch_x10_news.py（构建期抓取）
               → data/x10_news/news.json + covers/*.png + heroes/*.png
     ★ 与 OL 资讯同构：列表/分类/详情弹窗复用 ol-* 样式与 olBlocks/olTable 纯函数。
     ★ 差异：一将成名公告的「新品武将上线」在抓取期已结构化（newHeroes[]），每项含
       name/quality/kingdom/kingdomKey/hp/gender/title/pack/modes/bio/skills/imgLocal，
       详情页据此渲染「立绘 + 设定 + 生平 + 技能」卡片。
     同步：本地服务运行时点「同步最新」→ POST /api/x10news/sync（serve.py 跑脚本并回拷）。 */
  const X10_URL = vq(DATA_DIR + 'x10_news/news.json');
  const X10_SEEN_KEY = 'x10.seenIds';
  let X10 = null;                          // {updatedAt, sourceName, count, items[]}
  const X10S = { cat: 'all', heroOnly: false };

  function x10Seen() {
    try { return JSON.parse(safeGet(X10_SEEN_KEY) || '[]'); } catch (e) { return []; }
  }
  function x10IsNew(it) {
    const seen = x10Seen();
    if (seen.indexOf(it.id) >= 0) return false;
    const d = Date.parse((it.pub || it.date || '').replace(/-/g, '/'));
    if (!d) return false;
    return (Date.now() - d) <= 7 * 864e5;
  }
  function x10UnseenCount() {
    if (!X10) return 0;
    return X10.items.filter(x10IsNew).length;
  }
  function markX10NewsSeen() {
    if (!X10) return;
    safeSet(X10_SEEN_KEY, JSON.stringify(X10.items.map((x) => x.id)));
    renderX10NewDot();
  }
  function renderX10NewDot() {
    // 未读角标挂在轮播第 3 个圆点上（入口在此）
    const dot = $('bxDots') && $('bxDots').querySelector('.bx-dot[data-i="2"]');
    if (!dot) return;
    dot.classList.toggle('has-new', x10UnseenCount() > 0);
  }

  function renderX10Header() {
    pageHeader({
      mount: 'x10NewsHead', seal: '成', title: '一将成名',
      subtitle: '三国杀十周年（一将成名）官网 · 活动资讯',
      actionLabel: '返回',
      onAction: () => go('home'),
    });
  }

  function renderX10SyncBar() {
    const bar = $('x10Sync'), tx = $('x10SyncTx');
    if (!bar || !tx) return;
    bar.classList.remove('loading', 'stale');
    if (!X10) { tx.textContent = '数据加载中…'; bar.classList.add('loading'); return; }
    const when = X10.updatedAt || '未知';
    const stale = (Date.now() - Date.parse(when.replace(/-/g, '/'))) > 3 * 864e5;
    if (stale) bar.classList.add('stale');
    tx.textContent = (stale ? '数据已超过 3 天未同步 · ' : '数据更新于 ') + when +
      '　共 ' + (X10.count || 0) + ' 条';
  }

  function renderX10Cats() {
    const el = $('x10Cats');
    if (!el || !X10) return;
    const counts = {};
    X10.items.forEach((i) => { counts[i.cat] = (counts[i.cat] || 0) + 1; });
    const order = ['活动', '公告', '赛事', '资讯'];
    const cats = order.filter((c) => counts[c]);
    Object.keys(counts).forEach((c) => { if (cats.indexOf(c) < 0) cats.push(c); });
    const nNew = x10UnseenCount();
    let html = '<button class="chip' + (X10S.cat === 'all' ? ' active' : '') +
      '" data-x10cat="all" type="button">全部 ' + X10.items.length +
      (nNew ? '<i class="chip-new">NEW</i>' : '') + '</button>';
    html += cats.map((c) => {
      const cn = X10.items.filter((i) => i.cat === c && x10IsNew(i)).length;
      return '<button class="chip' + (X10S.cat === c ? ' active' : '') +
        '" data-x10cat="' + esc(c) + '" type="button">' + esc(c) + ' ' + counts[c] +
        (cn ? '<i class="chip-new">NEW</i>' : '') + '</button>';
    }).join('');
    el.innerHTML = html;
  }

  function x10Visible() {
    if (!X10) return [];
    return X10.items.filter((i) => {
      if (X10S.cat !== 'all' && i.cat !== X10S.cat) return false;
      if (X10S.heroOnly && !(i.newHeroes && i.newHeroes.length)) return false;
      return true;
    });
  }

  function renderX10Grid() {
    const grid = $('x10Grid'), emp = $('x10Empty'), cnt = $('x10Count');
    if (!grid || !X10) return;
    const list = x10Visible();
    if (cnt) cnt.textContent = list.length + ' / ' + (X10.count || 0) + ' 条';
    const hb = $('x10HeroOnly');
    if (hb) {
      const n = X10.items.filter((i) => i.newHeroes && i.newHeroes.length).length;
      hb.textContent = (X10S.heroOnly ? '✓ 只看有新武将' : '只看有新武将') + (n ? '（' + n + '）' : '');
      hb.style.fontWeight = X10S.heroOnly ? '600' : '';
    }
    if (!list.length) { grid.innerHTML = ''; if (emp) emp.hidden = false; return; }
    if (emp) emp.hidden = true;

    grid.innerHTML = list.map((i) => {
      const cover = i.cover ? vq(DATA_DIR + 'x10_news/' + i.cover) : '';
      // 摘要：官网正文是把表格拍平的长文本，短词行（「武将名/品质/势力…」）读起来
      // 就是一串字段名，先剔除再截断，摘要才像人话。
      const clean = (i.body || '').split(/\r?\n/).map((s) => s.trim())
        .filter((s) => s.length > 8).join(' ');
      const sum = clean ? clean.slice(0, 150) : '（本条公告为图片形式，无文字正文）';
      const hs = i.newHeroes || [];
      const heroLine = hs.length
        ? '<div class="ol-heroline"><b>新武将</b>' + hs.map((h) =>
            esc(h.name) + '<span class="ol-hp">' + esc(h.kingdom + '·' + (h.hp || '?') + '体力') + '</span>'
          ).join('　') + '</div>'
        : '';
      return '<article class="ol-card" data-x10id="' + esc(i.id) + '">' +
        '<div class="ol-thumb">' +
        (cover ? '<img loading="lazy" src="' + esc(cover) + '" alt="">'
               : '<div class="ol-noimg">原文为图片公告</div>') +
        '<span class="ol-badge" data-cat="' + esc(i.cat) + '">' + esc(i.cat) + '</span>' +
        (hs.length ? '<span class="ol-newhero-tag">新武将 ' + hs.length + '</span>' : '') +
        '</div>' +
        '<div class="ol-cbody">' +
        '<div class="ol-ct">' + esc(i.title) + '</div>' +
        '<div class="ol-cmeta"><span>' + esc(i.date) + '</span>' +
        '<span class="ol-cdot">·</span><span>' + (i.body || '').length + ' 字</span>' +
        (x10IsNew(i) ? '<span class="ol-cdot">·</span><span style="color:var(--zhu);font-weight:600">NEW</span>' : '') +
        '</div>' +
        '<div class="ol-csum">' + esc(sum) + '</div>' +
        heroLine +
        '</div></article>';
    }).join('');
  }

  async function loadX10News(force) {
    /* 同上：轻量子体不装 data/x10_news。 */
    if (LITE && (LITE.hide || []).includes('x10news')) return;
    const bar = $('x10Sync');
    if (!X10 || force) {
      if (bar) bar.classList.add('loading');
      try {
        X10 = await fetchJSON(X10_URL + (force ? '?t=' + Date.now() : ''));
      } catch (e) {
        if (bar) { bar.classList.remove('loading'); bar.classList.add('stale'); }
        const tx = $('x10SyncTx');
        if (tx) tx.textContent = '资讯数据读取失败：' + e.message;
        if (!X10) { const emp = $('x10Empty'); if (emp) { emp.textContent = '资讯数据未就绪，请先运行抓取脚本'; emp.hidden = false; } }
        return;
      }
    }
    renderX10SyncBar(); renderX10Cats(); renderX10Grid(); renderX10NewDot();
  }

  /* ---------- 一将成名详情：正文分节（跳过已结构化的「新品武将」节） ---------- */
  function x10SectionHTML(body) {
    const raw = String(body || '');
    if (!raw.trim()) return '';
    // 按中文序号「一、」「二、」切节
    const secs = raw.split(/(?=^[一二三四五六七八九十]+、)/m).map((s) => s.trim()).filter(Boolean);
    return secs.map((sec) => {
      const lines = sec.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const title = lines[0] || '';
      if (/新品武将/.test(title)) return '';        // 新品武将已用结构化卡片展示，正文不重复
      const rest = lines.slice(1);
      const merged = [];
      let buf = [];
      const flush = () => { if (buf.length) { merged.push(buf.join(' ')); buf = []; } };
      for (const ln of rest) {
        if (ln.length <= 8) buf.push(ln);           // 表格碎片短行 → 合并成一行
        else { flush(); merged.push(ln); }
      }
      flush();
      return '<div class="x10-sec">' +
        (title ? '<h4 class="olb-ttl">' + esc(title) + '</h4>' : '') +
        merged.map((p) => '<p class="olb-p">' + esc(p) + '</p>').join('') +
        '</div>';
    }).join('');
  }

  let X10_GUARD = 0;
  function x10HeroCardHTML(h) {
    const inLib = olHeroInLib(h.name);
    const art = h.imgLocal ? vq(DATA_DIR + 'x10_news/' + h.imgLocal) : (h.img || '');
    const meta = [
      h.title ? '称号「' + h.title + '」' : '',
      h.pack || '',
      h.modes || '',
    ].filter(Boolean).join(' · ');
    return '<div class="x10-nh">' +
      '<div class="x10-nh-art">' +
      (art
        ? '<img loading="lazy" src="' + esc(art) + '" alt="' + esc(h.name) + '立绘">'
        : '<div class="x10-noart">暂无立绘</div>') +
      '</div>' +
      '<div class="x10-nh-main">' +
      '<div class="x10-nh-top"><b>' + esc(h.name) + '</b>' +
      (h.quality ? '<span class="x10-nh-q" data-q="' + esc(h.quality) + '">' + esc(h.quality) + '</span>' : '') +
      (h.kingdom ? '<span class="x10-nh-kt" data-k="' + esc(h.kingdomKey || '') + '">' + esc(h.kingdom) + '</span>' : '') +
      '</div>' +
      '<div class="x10-nh-meta">' +
      (h.hp ? '<i>' + esc(h.hp) + '</i> 体力' : '') +
      (h.gender ? ' · ' + esc(h.gender) : '') +
      (meta ? '<br>' + esc(meta) : '') + '</div>' +
      (h.bio ? '<div class="x10-nh-bio clamp">' + esc(h.bio) + '</div>' +
               '<button class="x10-nh-more" type="button" data-x10bio="1">展开生平 ↓</button>' : '') +
      ((h.skills || []).length
        ? '<ul class="ol-nh-sk">' + h.skills.map((s) =>
            '<li><b>【' + esc(s.name) + '】</b>' + esc(s.desc) + '</li>').join('') + '</ul>'
        : '') +
      (h.obtain ? '<div class="x10-nh-obtain"><i>获取</i>' + esc(h.obtain) + '</div>' : '') +
      (inLib
        ? '<div class="ol-nh-miss">武将库已收录 → <b data-x10onh="' + esc(inLib.id) + '">查看 ' + esc(inLib.n) + '</b></div>'
        : '<div class="ol-nh-miss">武将库尚未收录，可作为下次补录候选</div>') +
      '</div></div>';
  }

  function openX10News(id) {
    if (!X10) return;
    const it = X10.items.find((x) => x.id === id);
    if (!it) return;
    X10_GUARD = Date.now();

    const cover = it.cover ? vq(DATA_DIR + 'x10_news/' + it.cover) : '';
    const hs = it.newHeroes || [];
    const heroBlock = hs.length ? (
      '<div class="ol-newheros">' +
      '<div class="ol-nh-head">新品武将上线<i>共 ' + hs.length + ' 位 · 摘自官网原文</i></div>' +
      hs.map(x10HeroCardHTML).join('') +
      '</div>'
    ) : '';
    const bodyHTML = x10SectionHTML(it.body);

    $('x10Body').innerHTML =
      '<div class="ol-dh">' +
      '<div class="ol-dtop">' +
      '<span class="ol-dcat" data-cat="' + esc(it.cat) + '">' + esc(it.cat) + '</span>' +
      '<span class="ol-ddate">' + esc(it.pub || it.date) + '</span>' +
      (x10IsNew(it) ? '<span class="ol-ddate" style="color:var(--zhu);font-weight:600">NEW</span>' : '') +
      '</div>' +
      '<h2>' + esc(it.title) + '</h2>' +
      '</div>' +
      (cover ? '<div class="ol-dcover"><img src="' + esc(cover) + '" alt=""></div>' : '') +
      heroBlock +
      (bodyHTML ? '<div class="ol-dbody olb">' + bodyHTML + '</div>' : '') +
      '<div class="ol-src">' +
      '<a href="' + esc(it.url) + '" target="_blank" rel="noopener">查看官网原文 ↗</a>' +
      '<span style="font-size:11px;color:var(--ink3)">来源：三国杀一将成名官网（十周年）</span>' +
      '</div>';

    $('x10mask').hidden = false;
    $('x10modal').hidden = false;
    document.body.style.overflow = 'hidden';
  }
  function closeX10News() {
    if (Date.now() - X10_GUARD < 250) return;
    $('x10mask').hidden = true;
    $('x10modal').hidden = true;
    document.body.style.overflow = '';
  }

  /* ---------- 「同步最新」：走本地服务（file:// 下不可用） ---------- */
  async function syncX10News() {
    const btn = $('x10SyncBtn'), tx = $('x10SyncTx');
    if (IS_OFFLINE) { toast('离线版已内置全部资讯，无需同步'); return; }
    if (location.protocol === 'file:') {
      toast('本地文件模式无法自动同步，请运行：python v2/fetch_x10_news.py --pages 3');
      return;
    }
    if (btn.disabled) return;
    btn.disabled = true;
    const old = btn.textContent;
    btn.textContent = '同步中…';
    if (tx) tx.textContent = '正在抓取官网最新资讯…';
    try {
      const r = await fetch('api/x10news/sync', { method: 'POST' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.ok === false) throw new Error(d.error || ('HTTP ' + r.status));
      await loadX10News(true);
      renderNews10Slide();
      toast('同步完成，共 ' + (d.count != null ? d.count : (X10 ? X10.count : '?')) + ' 条');
    } catch (e) {
      toast('同步失败：' + e.message);
      renderX10SyncBar();
    } finally {
      btn.disabled = false;
      btn.textContent = old;
    }
  }

  async function initX10News() {
    renderX10Header();
    if ($('x10Cats')) {
      $('x10Cats').addEventListener('click', (e) => {
        const t = e.target.closest('[data-x10cat]'); if (!t) return;
        X10S.cat = t.dataset.x10cat;
        renderX10Cats(); renderX10Grid();
      });
    }
    if ($('x10HeroOnly')) {
      $('x10HeroOnly').addEventListener('click', () => {
        X10S.heroOnly = !X10S.heroOnly; renderX10Grid();
      });
    }
    if ($('x10Grid')) {
      $('x10Grid').addEventListener('click', (e) => {
        const t = e.target.closest('[data-x10id]'); if (t) openX10News(t.dataset.x10id);
      });
    }
    if ($('x10mask')) $('x10mask').addEventListener('click', closeX10News);
    if ($('x10close')) $('x10close').addEventListener('click', closeX10News);
    if ($('x10SyncBtn')) $('x10SyncBtn').addEventListener('click', syncX10News);
    // 详情页里「展开生平」+「查看 X」跳到武将详情
    if ($('x10Body')) {
      $('x10Body').addEventListener('click', (e) => {
        const bio = e.target.closest('[data-x10bio]');
        if (bio) {
          const card = bio.closest('.x10-nh');
          const box = card && card.querySelector('.x10-nh-bio');
          if (box) {
            const open = box.classList.toggle('clamp');
            bio.textContent = open ? '展开生平 ↓' : '收起生平 ↑';
          }
          return;
        }
        const t = e.target.closest('[data-x10onh]'); if (!t) return;
        closeX10News();
        setTimeout(() => { go('heroes'); open(t.dataset.x10onh); }, 120);
      });
    }
    // 预取数据以便轮播第 3 屏 / 圆点角标（不阻塞首屏）
    loadX10News(false);
  }

  /* ============ 启动 ============ */
  async function boot() {
    SPLASH.onOut = () => { bgmStart(); maybeShowUpdate(); };   // 退场后：起背景乐，再判断要不要弹「更新优化说明」
    splashStart();
    applyTheme(themeMode());
    applyOfflineMode();
    initFiltersOpen();
    initSecFolds();
    initNameEdit();
    initAuth();
    initDisclaimer();
    initUpdates();
    initHeroHeader();
    /* 资讯初始化挪到下面 LITE 判定之后：轻量子体要在发请求前就知道「这两块被裁了」，
       否则 loadOlNews 会先打出一次必然 404 的请求（2026-11-09）。 */
    placeTabDot();
    paintTabSlot();   // 冷启动在首页：把槽里两行名字的红色熄掉（index.html 里硬编码的是武将亮）
    renderStorage();
    renderFavs();
    setStatus('正在载入版本清单…');
    try {
      const idx = await fetchJSON(INDEX_URL);
      INDEX = idx.versions || [];
      LITE = idx.lite || null;
      if (LITE) applyLiteProfile(LITE);   // 子体裁剪；本体 idx 无 lite 字段 → 不执行
      initOlNews();                       // 本体照旧拉资讯；子体已在 loadOlNews 里短路
      initX10News();
      splashProgress(45);                            // 桩点：版本清单就绪
    } catch (err) {
      setStatus(null);
      $('empty').textContent = '无法读取 data/index.json：' + err.message +
        (location.protocol === 'file:' ? '（请通过 http 访问）' : '');
      $('empty').hidden = false;
      splashFinish();                                // 出错路径也收场，防开屏卡死
      return;
    }
    renderTabs();
    const saved = safeGet(VERSION_KEY);
    /* 上次停在「未实装」时不能原样恢复 —— 那个入口已经隐藏，
       恢复进去会变成「有内容、但版本条上没有一格高亮」的隐形状态。 */
    const target = canPickVer(saved) ? saved : (canPickVer(DEFAULT_VERSION) ? DEFAULT_VERSION : (INDEX[0] || {}).id);
    try {
      await switchVersion(target);
      splashProgress(85);                            // 桩点：版本数据就绪
    } catch (err) {
      setStatus(null);
      $('empty').textContent = '无法载入版本数据：' + err.message;
      $('empty').hidden = false;
      splashFinish();
      return;
    }
    renderHome();
    splashProgress(100);                             // 桩点：首屏渲染完成
    precacheAvatars();                               // 后台预缓存缩略图，不阻塞退出
    // 首页轮播第 2/3 屏要显示最新公告 —— 后台静默拉一次（不 await，不阻塞开屏）
    loadOlNews().then(() => renderNewsSlide()).catch(() => {});
    loadX10News().then(() => renderNews10Slide()).catch(() => {});
    splashFinish();
  }

  boot();

  /* ★ 2026-11-27 详情页开合 → 底栏收放。
     为什么用 MutationObserver 而不是在 open/close 各加一行：
     详情有 3 条打开路径（武将详情 / 百科详情 / Tab 挂起后恢复）和 2 条关闭路径，
     漏掉任何一条就会出现「底栏没了但详情已经关了」这种错位。直接盯 #sheet 的
     hidden 属性，所有入口自动覆盖。观察器只在属性变化时跑一次，零滚动开销。 */
  /* ============ 详情页「回到顶部」按钮（2026-11-27 晚） ============
     位置：和 ✕ 并排浮在卡片右上角（.sheet-top），滚动超过 120px 才出现。
     为什么用 rAF 节流：详情页是整页滚动容器，scroll 事件在手机上每帧都来，
     直接改 hidden 会强制样式重算 —— 用一帧一次合并掉，滚动不掉帧。
     smooth 用原生 scrollTo；老 WebView 不认就退化成直接跳。 */
  (function bindSheetToTop() {
    var sheet = document.getElementById('sheet');
    var tools = document.getElementById('sheetTools');
    var btn = document.getElementById('toTopBtn');
    if (!sheet || !btn || !tools) return;
    var pending = 0;
    function sync() {
      pending = 0;
      var show = sheet.scrollTop > 120;   // 120 而不是 200：详情页普遍只滚一两百像素，200 等于永远不出现
      if (show === btn.hidden) btn.hidden = !show;
    }
    sheet.addEventListener('scroll', function () {
      if (pending) return;
      pending = requestAnimationFrame(sync);
    }, { passive: true });
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      if ('scrollBehavior' in document.documentElement.style) {
        sheet.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        sheet.scrollTop = 0;
      }
    });
    /* 打开另一条详情时 sheet.scrollTop 会被归零，但「归零」不一定触发 scroll 事件
       （值本来就是 0），于是上一页留下的 ↑ 会挂在新页面上 —— 用户看到的是「我没滚动，
       怎么有个回顶键」。监听 hidden 变化，显示出来的下一帧再校一次就干净了。 */
    /* 工具条此刻在 #sheet 外面（要骑卡片上边框，留在滚动容器里会被裁成半个圆），
       所以它的显隐得手动跟着 #sheet 走。同样盯 hidden 属性：3 条打开路径 + 2 条关闭路径
       一次覆盖，漏一条就会出现「卡片关了、两个圆还浮在屏幕上」。 */
    new MutationObserver(function () {
      var open = !sheet.hidden;
      if (tools.hidden === open) tools.hidden = !open;
      if (open) requestAnimationFrame(sync);
    }).observe(sheet, { attributes: true, attributeFilter: ['hidden'] });
    tools.hidden = sheet.hidden;
    sync();
  })();

  (function syncTabbarWithSheet() {
    var sheet = document.getElementById('sheet');
    var bar = document.querySelector('.tabbar');
    if (!sheet || !bar) return;
    function sync() {
      var tucked = !sheet.hidden;
      if (tucked === bar.classList.contains('is-tucked')) return;
      bar.classList.toggle('is-tucked', tucked);
    }
    new MutationObserver(sync).observe(sheet, {
      attributes: true, attributeFilter: ['hidden']
    });
    sync();
  })();
})();
