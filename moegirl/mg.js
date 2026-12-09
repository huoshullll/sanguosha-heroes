/* 萌娘 WIKI 面板渲染器 —— 纯原生，无依赖，不改动现有 app.js
 *
 * 用法（测试版接进来时）：
 *   MG.mount(document.getElementById('mgPanel'), {hero:'刘备', base:'moegirl/'})
 * 数据来自 tools/mg_fetch.py 产出的 data/<武将>.json
 */
(function (root) {
  'use strict';

  var MODE_ORDER = ['身份模式', '国战模式', '其他PVP模式', 'PVE模式'];

  /* ★ 2026-11-27 抓 wiki 时把 BilibiliVideo / TemplateAsyncLoad 两个组件的
     <style> / <script> 源码一起抓进了正文，详情页会显示成整屏代码（曹髦的
     「武将主题曲」就是这么坏掉的）。数据侧已清理 30 处，这里再兜一层：
     命中这些特征的段落一律不渲染，以后重新抓数据混进来也不会露到界面上。 */
  var MG_JUNK = /\.bilibili-video-container|window\.RLQ|mw\.hook|TemplateAsyncLoad|bilibili-toggle/;


  /* 只放行解析器产出的几种标记，其余标签一律拆掉 */
  function safe(html) {
    if (!html) return '';
    return String(html)
      .replace(/<\s*(script|style|iframe|object|embed|link|meta)\b[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
      .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/javascript:/gi, '');
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function repeat(s, n) { var o = ''; for (var i = 0; i < n; i++) o += s; return o; }

  /* 立绘三级降级：本地变体图 → 萌娘原图 → 标将图。
     萌娘图床偶发 404 / 防盗链失败（尤其带 /watermark/ 的动态路径），
     一级挂了就换下一级，绝不能留给用户一个空白框。 */
  window.__mgArtFB = function (img) {
    var fb = img.getAttribute('data-fb') || '';
    var i = fb.indexOf('|');
    var next = i < 0 ? fb : fb.slice(0, i);
    img.setAttribute('data-fb', i < 0 ? '' : fb.slice(i + 1));
    if (next) { img.src = next; return; }
    img.classList.add('bad');
    img.removeAttribute('src');
  };

  /* 把 tabs 归成三桶：牌面 / 简略 / 规则集。
     同一个版本块里可能同时有「简略描述（OL）」「简略描述（移动版）」「简略描述（线上）」
     —— 那是不同服的判定不一样，不能只取一个，得让用户自己切。 */
  function bucket(tabs) {
    var out = { face: '', brief: [], rules: [] };
    Object.keys(tabs || {}).forEach(function (k) {
      var v = tabs[k];
      if (!v || !k) return;
      var sub = (k.match(/[（(]([^）)]+)[）)]/) || [, ''])[1];
      if (/^牌面描述/.test(k)) { if (!out.face) out.face = v; }
      else if (/^简略描述/.test(k)) out.brief.push({ k: sub || '默认', html: v });
      else if (/^规则集/.test(k)) out.rules.push({ k: sub || '默认', html: v });
    });
    return out;
  }

  /* ── 技能拆块 ──
     简略/规则集的原文都是「〖技名〗（变体）：正文<BR>〖技名〗…」，
     传统做法是整段渲染，读起来是一堵墙。这里按 〖〗 切成一块一块，
     由排版层给「技名 / 变体 / 正文」各自的层级。

     ★ 边界只能是「行首 / <br> 之后」，不能是任意位置的 〖：
       规则集正文里大量内嵌引用（"…发动〖激将〗且…"、"获得〖马术〗和〖怒斩〗"），
       按任意 〖 切会把一句话劈成 5 个「技能」，还会把后半句当成规则集内容（空块）。
       刘备 2008 版的激将就踩过这个坑。

     变体指 〖武圣〗（2008版）—— 同一个技能在不同卡包里的不同版本，
     它是配对规则集的关键（不加变体时，同名技能会串味）。 */
  var SK_RE = /(?:^|<br\s*\/?>|\n)[ \t]*〖([^〗]{1,24})〗[ \t]*(?:（([^）]{1,20})）)?/g;

  function parseSkills(html) {
    var out = [];
    if (!html) return out;
    var s = String(html), marks = [], m;
    SK_RE.lastIndex = 0;
    while ((m = SK_RE.exec(s))) {
      marks.push({ n: m[1], va: m[2] || '', start: m.index, end: SK_RE.lastIndex });
    }
    if (!marks.length) {
      if (s.trim()) out.push({ n: '', va: '', body: s.trim() });
      return out;
    }
    /* 第一块之前若有总述，挂到第一块正文前面，不丢 */
    var pre = s.slice(0, marks[0].start).replace(/^(?:\s|<br\s*\/?>)+/i, '').trim();
    for (var i = 0; i < marks.length; i++) {
      var seg = s.slice(marks[i].end, i + 1 < marks.length ? marks[i + 1].start : s.length);
      var body = seg
        .replace(/^(?:\s|<br\s*\/?>|[：:，,、．.·])+/i, '')
        .replace(/(?:\s|<br\s*\/?>)+$/i, '');
      out.push({
        n: marks[i].n, va: marks[i].va,
        body: (i === 0 && pre ? pre : '') + body
      });
    }
    return out;
  }

  function lineCount(v) {
    return (v.lines || []).reduce(function (a, b) { return a + (b.rows ? b.rows.length : 0); }, 0);
  }

  /* 「该武将已在三国杀OL、三国杀十周年、三国杀移动版（海外服）上线。」
     「该武将曾在三国杀OL、移动版上线，现已替换为其他版本。」
     → { tags:["OL","十周年","移动版","海外服"], extra:"现已替换为其他版本" }
     平台名统一去掉「三国杀」前缀，一行放得下，不再单独占一排小标签。 */
  function onlineInfo(txt) {
    var s = String(txt || ''), out = { tags: [], extra: '' };
    var m = s.match(/(?:已在|曾在)([^。；;]+?)(?:上线|$)/);
    if (!m) return out;
    out.tags = m[1].split(/[、,，]/).map(function (x) {
      var t = x.trim().replace(/^三国杀/, '');
      /* 「移动版（海外服）」→「海外服」：保留括号会把「移动版」写两遍，
         而这里要区分的是服，不是端 */
      return /[（(]海外服[）)]/.test(t) ? '海外服' : t;
    }).filter(Boolean);
    var rest = s.slice(s.indexOf(m[0]) + m[0].length).replace(/^[，,]\s*/, '').replace(/[。.]$/, '');
    if (rest && rest.length < 30) out.extra = rest;
    return out;
  }

  /* 体力：≤8 画勾玉（与本体 .pip 同一形状），超过就用数字，别把一行撑成两行 */
  function hpPips(txt) {
    var n = parseInt(String(txt == null ? '' : txt).replace(/[^\d]/g, ''), 10);
    if (!n) return '';
    if (n > 8) return '<b class="mg-hpn">' + n + '</b>';
    return '<span class="mg-pips">' + repeat('<i class="mg-pip"></i>', n) + '</span>';
  }

  /* ── 横向行「按住拖动」 ──
     与本体 app.js 里的 bindDragPan() 同一套交互（用户要求保持一致，别另造一种）：
       · 单击           → 原样切换 chip
       · 按住横拖 >5px  → 滚动，并在拖完吞掉那一下 click（否则一拖就误切版本）
       · 触摸 / 触控笔  → 不接管，交给系统原生滚动（自带惯性，比手写更顺）
     5px 死区是为了手抖不把点击变成拖拽。 */
  function bindPan(el) {
    if (!el || el.__panBound) return;
    el.__panBound = true;
    var justPanned = false;
    // 捕获阶段先拦一眼：刚拖完的那次 click 直接吞掉，不让它落到 chip 的切换逻辑上
    el.addEventListener('click', function (e) {
      if (!justPanned) return;
      e.stopPropagation(); e.preventDefault();
    }, true);

    el.addEventListener('pointerdown', function (e) {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      if (el.scrollWidth <= el.clientWidth + 2) return;       // 没溢出就不接管
      var startX = e.clientX, startSL = el.scrollLeft, moved = false;
      var onMove = function (ev) {
        var dx = ev.clientX - startX;
        if (!moved) {
          if (Math.abs(dx) < 5) return;
          moved = true;
          el.classList.add('is-panning');
        }
        el.scrollLeft = startSL - dx;
        ev.preventDefault();
      };
      var onUp = function () {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        if (!moved) return;
        el.classList.remove('is-panning');
        justPanned = true;
        setTimeout(function () { justPanned = false; }, 0);
      };
      window.addEventListener('pointermove', onMove, { passive: false });
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
  }

  /* 行尾渐隐：右边还有没露出来的 chip 时挂 .can-x（CSS 做 18px 淡出）
     —— 与本体 markRowScroll() 同一套判定 */
  function markRowScroll(row) {
    if (!row || !row.clientWidth) return;                     // 面板还没显示，尺寸是 0
    var more = row.scrollWidth - row.clientWidth - row.scrollLeft > 2;
    row.classList.toggle('can-x', more);
  }

  /* 技能块：技名 + 变体小标 + 简略正文 + 规则集 */
  function skBlock(r) {
    return '<div class="mg-skill' + (r.plain ? ' plain' : '') + '">' +
      '<div class="mg-skt">' +
        '<span class="mg-skn">' + esc(r.n || '—') + '</span>' +
        (r.va ? '<span class="mg-skv">' + esc(r.va) + '</span>' : '') +
      '</div>' +
      (r.body ? '<div class="mg-skd">' + hi(r.body) + '</div>' : '') +
      (r.rule ? '<div class="mg-skr"><b>规则集</b><div>' + ruleHTML(r.rule) + '</div></div>' : '') +
    '</div>';
  }

  /* 规则集正文常常有 700+ 字（主公技那类整段是 ◆ 细则）。
     全塞成一段就是一堵灰墙，把 ◆/①② 开头的条目单独成段，长文才扫得动。
     只在这些行首断段，行内 <br> 原样保留 —— 不动原文的语义。 */
  function ruleHTML(html) {
    var s = hi(html);
    var parts = s.split(/(?:<br\s*\/?>\s*)+(?=[◆①-⑩])/i);
    if (parts.length < 2) return s;
    return '<p>' + parts[0] + '</p>' + parts.slice(1).map(function (p) {
      return '<p>' + p + '</p>';
    }).join('');
  }

  function MG(el, opt) {
    this.el = el;
    this.opt = opt || {};
    this.data = null;
    this.st = { m: 0, p: 0, v: 0, vk: 0, open: {} };
    /* 立绘前缀：数据里的 art 现在优先是本地图（images/sgsol/il/std_xxx.webp，
       相对 sgs-heroes-ui 根），而本文件的调用方可能在根（app.js），
       也可能在 moegirl/ 目录里（preview.html）。相对路径按文档 URL 解析，
       两者差一层，所以由调用方给前缀：app 传 ''，preview 传 '../'。 */
    this.imgBase = this.opt.imgBase || '';
    this._bindShell();
  }

  /* 只有「既不带协议、也不以 / 或 .. 开头」的才算本地相对图，其余原样放行。
     artWiki 里存的萌娘 http 链接、data: 内联图都不会被动。 */
  MG.prototype.artURL = function (u) {
    if (!u) return '';
    return /^(?:[a-z][\w+.-]*:|\/|\.\.?\/)/i.test(u) ? u : this.imgBase + u;
  };

  MG.prototype._bindShell = function () {
    var self = this;
    this.el.classList.add('mg');
    /* embed 模式：面板嵌进本体详情弹窗（.sheet）里用。
       .sheet 自己就是滚动容器，面板不能再造一层滚动，否则滚轮/触摸会打架；
       所以这里只加一个标记类，由 mg.css 把 .mg-scroll 的滚动关掉、head 从 sticky 改成静态。 */
    if (this.opt.embed) this.el.classList.add('mg-embed');
    this.el.innerHTML =
      /* mg-head 是磨砂吸顶区：标题 + 三行 chips 合成一层半透明玻璃，
         正文从它下面滚过去时能看见模糊透出——磨砂要在滚动中才看得出来，
         挂在静态面板上等于没有。 */
      /* ★ 2026-11-26 磨砂失效的根因修在这里：
         backdrop-filter 采样的是「元素背后已经画好的那一层」，而 .mg-head 与 .mg-body
         原本是兄弟节点——正文根本不在吸顶区背后，只是被它的半透明底遮住而已，所以
         永远糊不出东西（同一坑在 3.0.49 的 .sheet 上踩过一次）。
         现在把两者放进同一个滚动容器，head 用 position:sticky 浮在正文之上，
         正文滚过去时才真正从它背后穿过，磨砂才成立。 */
      '<div class="mg-scroll" data-r="scroll">' +
        '<div class="mg-head" data-r="head">' +
          '<div class="mg-top">' +
            '<span class="mg-name" data-r="name">—</span>' +
            '<div class="mg-top-r">' +
              '<button class="mg-ibtn" data-r="toc">目录</button>' +
              '<button class="mg-ibtn" data-r="src">来源</button>' +
            '</div>' +
          '</div>' +
          '<div class="mg-modes" data-r="modes"></div>' +
          '<div class="mg-packs" data-r="packs"></div>' +
          '<div class="mg-vers" data-r="vers"></div>' +
        '</div>' +
        '<div class="mg-body" data-r="body"></div>' +
      '</div>' +
      '<div class="mg-sheet-mask" data-r="smask"></div>' +
      '<div class="mg-sheet" data-r="sheet">' +
        '<div class="mg-sheet-h"><b>版本目录</b>' +
          '<button class="mg-ibtn" data-r="toc-x" style="margin-left:auto">关闭</button></div>' +
        '<div class="mg-sheet-b" data-r="toc-b"></div>' +
      '</div>';

    this.$ = {};
    var nodes = this.el.querySelectorAll('[data-r]');
    for (var i = 0; i < nodes.length; i++) this.$[nodes[i].getAttribute('data-r')] = nodes[i];

    this.el.addEventListener('click', function (e) { self._onClick(e); });

    /* 三行 chips 的横向交互：按住拖动（鼠标）+ 原生滑动（触摸）+ 行尾渐隐提示。
       没有箭头按钮，也没有可见滚动条 —— 与本体版本条 / 势力行完全一致。 */
    ['modes', 'packs', 'vers'].forEach(function (k) {
      var rail = self.$[k];
      if (!rail) return;
      bindPan(rail);
      rail.addEventListener('scroll', function () {
        if (self._edgeRaf) return;
        self._edgeRaf = requestAnimationFrame(function () {
          self._edgeRaf = 0;
          markRowScroll(rail);
        });
      }, { passive: true });
    });
    if (typeof ResizeObserver === 'function') {
      var ro = new ResizeObserver(function () {
        ['modes', 'packs', 'vers'].forEach(function (k) { markRowScroll(self.$[k]); });
      });
      ['modes', 'packs', 'vers'].forEach(function (k) { if (self.$[k]) ro.observe(self.$[k]); });
      this._ro = ro;
    }
  };

  MG.prototype.load = function (hero) {
    var self = this;
    this.$['body'].innerHTML = '<div class="mg-skel"><i></i><i style="width:70%"></i><i></i><i style="width:88%"></i><i style="width:55%"></i></div>';
    this.$['name'].textContent = hero;
    var base = this.opt.base || '';
    return fetch(base + 'data/' + encodeURIComponent(hero) + '.json', { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (d) { self.setData(d); })
      .catch(function (e) {
        self.$['body'].innerHTML = '<div class="mg-empty">萌娘百科没有收录这位武将<br><small>' +
          esc(e.message) + '</small></div>';
      });
  };

  MG.prototype.setData = function (d) {
    this.data = d;
    // 模式按固定顺序排，缺的跳过
    this.data.modes.sort(function (a, b) {
      return MODE_ORDER.indexOf(a.m) - MODE_ORDER.indexOf(b.m);
    });
    this.st = { m: 0, p: 0, v: 0, vk: 0, open: {} };
    this.$['name'].textContent = d.n || '';
    this._pickDefault();
    /* 记下「基础落点」：列表卡墙用的是标将图（index.json 的 art），
       详情页一进来必须落在同一张图上，否则同一武将在墙上是 A、点开是 B。 */
    this._def = { m: this.st.m, p: this.st.p, v: this.st.v };
    this._renderNav();
    this._renderBody();
  };

  /* 默认落在哪个版本 —— 以「标准版 · 第一原画」为基准
     萌娘的 pack 顺序是编年史（龙版、线下推广版、标准版…），第一项往往是最老的一版；
     上一版这里按「台词 + 规则集 + 上线平台」打分，会落到资料最全的那一版（常是某服修改版），
     于是卡墙的标将图和详情的立绘对不上，看不出这是同一位武将。
     现在：有「标准版」包就落它第一版；没有（SP / 一将成名 / 神话再临 这些 752 位）
     就落第一模式第一包第一版，也就是这位武将的基础第一皮肤。
     只在第一模式里找 —— 有 26 位（典韦、周泰、小乔…）身份模式没标包、只有「国战标准版」，
     跨模式去搜会把默认入口直接拉到国战，点开武将先看到国战卡面，反而是错的。 */
  MG.prototype._pickDefault = function () {
    /* 落点固定在 身份模式（萌娘给 91 位武将是把「国战模式」排在第一栏的：丁奉 / 乐进 /
       何太后 / 华歆…，按 modes[0] 落点会让这些人点开先进国战、立绘还是国战那张）。
       没有身份模式的（纯 PVE / 斗地主限定武将）才退回第一栏。
       身份模式里：有「标准版」包 → 它第一版；没有 → 第一包第一版（基础第一皮肤）。 */
    var modes = this.data.modes || [];
    var mi = 0;
    for (var i = 0; i < modes.length; i++) {
      if (modes[i].m === '身份模式' && (modes[i].packs || []).length) { mi = i; break; }
    }
    var packs = (modes[mi] && modes[mi].packs) || [];
    this.st.m = mi; this.st.p = 0; this.st.v = 0;
    for (var pi = 0; pi < packs.length; pi++) {
      if (/标准/.test(packs[pi].p || '')) {
        this.st.p = pi;
        return;
      }
    }
  };

  /* ── 三级选择 ──
     层级靠「视觉重量」而不是靠再加一排胶囊：
       模式  纯文字、最小、选中只换色（12px）
       扩展包 文字 + 下划线（13px）
       版本  胶囊（选中朱砂实底，12px）
     三排边框胶囊是上一版的观感问题：到处是框，反而看不出哪一级才是当前选择。 */
  MG.prototype._renderNav = function () {
    var d = this.data, st = this.st, self = this;

    this.$['modes'].innerHTML = d.modes.map(function (m, i) {
      return '<button class="mg-mode" data-m="' + i + '" aria-selected="' + (i === st.m) + '">' +
        esc(m.m.replace(/模式$/, '')) + '</button>';
    }).join('');

    var packs = d.modes[st.m] ? d.modes[st.m].packs : [];
    this.$['packs'].innerHTML = packs.map(function (p, i) {
      return '<button class="mg-pack" data-p="' + i + '" aria-selected="' + (i === st.p) + '">' +
        esc(p.p) + '</button>';
    }).join('');

    var vs = (packs[st.p] && packs[st.p].vs) || [];
    this.$['vers'].innerHTML = vs.map(function (v, i) {
      return '<button class="mg-chip" data-v="' + i + '" aria-selected="' + (i === st.v) + '">' +
        esc(v.v) + '</button>';
    }).join('');

    // 让当前项自己滚进可视区
    setTimeout(function () {
      ['modes', 'packs', 'vers'].forEach(function (k) {
        var rail = self.$[k];
        if (!rail) return;
        var cur = rail.querySelector('[aria-selected="true"]');
        if (cur && cur.scrollIntoView && rail.scrollWidth > rail.clientWidth + 2) {
          cur.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'auto' });
        }
        markRowScroll(rail);
      });
    }, 0);
  };

  MG.prototype.cur = function () {
    var d = this.data, st = this.st;
    var m = d.modes[st.m]; if (!m) return null;
    var p = m.packs[st.p]; if (!p) return null;
    var v = p.vs[st.v]; if (!v) return null;
    return { m: m, p: p, v: v };
  };

  /* ── 版本详情 ── */
  MG.prototype._renderBody = function () {
    var c = this.cur();
    var body = this.$['body'];
    if (!c) { body.innerHTML = '<div class="mg-empty">这个模式下没有版本数据</div>'; return; }

    var v = c.v, card = v.card || {}, open = this.st.open;
    var srv = onlineInfo(v.online);
    var force = card['势力'] || '';

    var meta = [];
    if (card['性别']) meta.push(esc(card['性别']));
    if (card['编号']) meta.push('编号 <b>' + esc(card['编号']) + '</b>');

    /* ── 1. 身份卡：立绘 + 名字 + 势力 + 勾玉 + 编号 + 上线平台 ──
       上一版把「体力 4 男 编号 SHU 002」挤成一行、右边留一大片空白，
       是因为卡里除了立绘没有任何竖向内容。现在名字、势力、编号、平台分四级下来，
       立绘高度刚好被撑满，名字也不在吸顶条里重复一遍。 */
    /* 立绘：一个武将有 30~60 个版本块，全用标将图会「切版本看不出变化」。
       三级图源（由 tools/mg_variant_art.py 预计算好）：
         artLocal 本地六服里该版本对应的同名变体（神关羽 / 界关羽 / 谋关羽 / SP关羽…）
         artWiki  萌娘原图 —— 只在本页这张本地图已经被别的版本用过时补位，保证每块都不一样
         art      标将图，最终兜底
       「基础落点用标将图」这条**只对标准版包成立**：标准版的 art 就是这一版的图
       （artLocal 指向的也是同一张），两处一致，点开还是卡墙上那张脸。
       没有标准版包的 770 位，落点是「第一包第一版」＝这一版自己的图（小乔 → 神话再临·风
       2009版 → sgsol feng_xiaoqiao）。此时若也套 art，就会出现「2009版挂着 2020 年
       欢乐杀重绘」——2026-11-25 用户报的就是这个（小乔 2009版立绘不对）。
       art 是 mg_fill_art.py 按服务器优先级给武将挑的基准图，不代表任何具体版本。 */
    var baseStd = false;
    if (this._def) {
      var bm = this.data.modes[this._def.m];
      var bpp = bm && bm.packs && bm.packs[this._def.p];
      baseStd = !!(bpp && /标准/.test(bpp.p || ''));
    }
    var atBase = baseStd && this._def.m === this.st.m &&
      this._def.p === this.st.p && this._def.v === this.st.v;
    var chain = (atBase ? [v.art, v.artWiki, v.artLocal] : [v.artLocal, v.artWiki, v.art])
      .filter(function (x) { return !!x; })
      .map(this.artURL, this);
    var art = chain[0] || '';
    var fb = chain.slice(1).join('|');
    var h = '<div class="mg-hero">' +
      (art
        ? '<img class="mg-art" src="' + esc(art) + '" data-fb="' + esc(fb) + '"' +
          ' alt="" loading="lazy" referrerpolicy="no-referrer" onerror="window.__mgArtFB(this)">'
        : '<div class="mg-art no">无卡图</div>') +
      '<div class="mg-hb">' +
        '<h2 class="mg-hn">' + esc(this.data.n) +
          (v.v ? '<span class="mg-hv">' + esc(v.v) + '</span>' : '') + '</h2>' +
        '<div class="mg-hf">' +
          (force ? '<span class="mg-force" data-f="' + esc(force) + '">' + esc(force) + '</span>' : '') +
          hpPips(card['体力']) +
        '</div>' +
        (meta.length ? '<div class="mg-hm">' + meta.join('<i>·</i>') + '</div>' : '') +
        (srv.tags.length
          ? '<div class="mg-hm mg-hs">' + srv.tags.join('<i>·</i>') +
            (srv.extra ? '<i>·</i><span class="mg-hx">' + esc(srv.extra) + '</span>' : '') + '</div>'
          : '') +
      '</div></div>';

    /* 版本注：萌娘在这一版下面的一段考据（有时两三段）。
       原来几段用 <br> 连成一整块灰字，段与段之间没有停顿，读起来像糊在一起。 */
    var notes = (v.text || []).filter(function (x) { return x && String(x).trim() && !MG_JUNK.test(String(x)); });
    if (notes.length) {
      h += '<div class="mg-note">' + notes.map(function (x) {
        return '<p>' + safe(x) + '</p>';
      }).join('') + '</div>';
    }

    /* ── 2. 技能：简略 / 规则集 按 〖技名〗 配对 ──
       规则集描述是这一页的重点，不再折叠；同一技能的两套话术合成一块，
       上「怎么说」下「规则怎么写」，左边一条细线区分层级。 */
    var bk = bucket(v.tabs);

    /* 多服并行（OL / 移动版 / 线上 / 线下）合成一个切换器：
       简略与规则集通常成对出现，一个切换同时管两边，不再上下各挂一排。 */
    var keys = [];
    bk.brief.concat(bk.rules).forEach(function (x) {
      if (keys.indexOf(x.k) < 0) keys.push(x.k);
    });
    var sv = Math.min(this.st.vk || 0, Math.max(0, keys.length - 1));
    var ck = keys[sv];
    function pick(arr) {
      if (!arr || !arr.length) return null;
      for (var i = 0; i < arr.length; i++) if (arr[i].k === ck) return arr[i];
      return arr[Math.min(sv, arr.length - 1)];
    }
    var brief = pick(bk.brief), rules = pick(bk.rules);

    var B = brief ? parseSkills(brief.html) : [];
    var R = rules ? parseSkills(rules.html) : [];
    if (!B.length && bk.face) B = parseSkills(bk.face);      // 只有牌面描述的老版本

    var rows = [], orphan = [];
    if (B.length && R.length) {
      var pool = {};
      R.forEach(function (x, i) {
        var k = x.n + '\u0001' + x.va;
        (pool[k] = pool[k] || []).push(i);
      });
      var used = {};
      rows = B.map(function (b) {
        var arr = pool[b.n + '\u0001' + b.va];
        var i = arr && arr.length ? arr.shift() : -1;
        if (i >= 0) used[i] = 1;
        return { n: b.n, va: b.va, body: b.body, rule: i >= 0 ? R[i].body : '' };
      });
      /* 一条规则都对不上（萌娘个别版本的规则集换了一套技名）→ 两边分开列，
         宁可重复技名，也不能把张冠李戴的规则塞到别的技能下面 */
      var anyPair = rows.some(function (r) { return r.rule; });
      if (!anyPair) {
        rows.forEach(function (r) { r.rule = ''; });
        R.forEach(function (x) { orphan.push(x); });
      } else {
        R.forEach(function (x, i) { if (!used[i]) orphan.push(x); });
      }
    } else {
      rows = B.map(function (b) { return { n: b.n, va: b.va, body: b.body, rule: '' }; });
      if (R.length) orphan = R.slice();
    }

    var vrow = keys.length > 1
      ? '<div class="mg-vrow">' + keys.map(function (k, i) {
          return '<button class="mg-vchip" data-vk="' + i + '" aria-selected="' + (i === sv) + '">' +
            esc(k) + '</button>';
        }).join('') + '</div>'
      : '';

    if (rows.length || orphan.length) {
      h += '<div class="mg-sect"><h3>' + (rows.length ? '技能' : '规则集') + '</h3></div>';
      h += vrow;
      rows.forEach(function (r) { h += skBlock(r); });
      if (orphan.length) {
        if (rows.length) h += '<div class="mg-sect sub"><h3>规则集</h3></div>';
        orphan.forEach(function (r) {
          h += skBlock({ n: r.n, va: r.va, body: r.body, plain: true });
        });
      }
    }

    /* ── 3. 台词（默认收起：一屏放不下，但不是重点内容） ──
       原来是 table-layout:fixed 的三列表：技能 / 台词1 / 台词2。
       448 宽里三列各 ~130px，一句台词被折断成三四行，首列还吃到省略号
       （「胜利（O…」「华佗对关羽发动〖青…」）。改成「左侧标签 + 右侧竖排」的列表：
       第一列固定 72px 按需换行，台词占满剩余宽度，两句就上下排，不再截断。 */
    var lc = lineCount(v);
    if (lc) {
      var inner = '';
      (v.lines || []).forEach(function (blk) {
        if (!blk.rows || !blk.rows.length) return;
        inner += '<div class="mg-lblk"><div class="mg-lname">' + esc(blk.k) + '</div>' +
          blk.rows.map(function (r) {
            var vs = r.slice(1).filter(function (x) { return x != null && String(x).trim(); });
            return '<div class="mg-lrow">' +
              '<span class="k">' + esc(r[0] || '') + '</span>' +
              '<span class="v">' + (vs.length
                ? vs.map(function (x) { return '<span>' + esc(x) + '</span>'; }).join('')
                : '<span class="dash">—</span>') + '</span>' +
            '</div>';
          }).join('') + '</div>';
      });
      h += fold('lines', '台词', lc + ' 条', inner, open.lines);
    }

    /* ── 4. 武将生平：萌娘的正文条目，默认收起，需要时再展开 ── */
    var intro = String(this.data.intro || '').trim();
    if (intro) {
      var ps = intro.split(/\n+/).filter(function (x) { return x.trim() && !MG_JUNK.test(x); })
        .map(function (p) { return '<p class="mg-p">' + safe(p) + '</p>'; }).join('');
      h += fold('bio', '武将生平', '', '<div class="mg-bio">' + ps + '</div>', open.bio);
    }

    // 署名（CC BY-NC-SA 要求保留署名与链接）
    h += '<div class="mg-src">内容来自萌娘百科「' + esc(this.data.title) + '」，' +
      '依 CC BY-NC-SA 3.0 CN 授权使用，<a href="' + esc(this.data.url) +
      '" target="_blank" rel="noopener">查看原文</a></div>';

    body.innerHTML = '<div class="mg-body-in">' + h + '</div>';
    this.$['scroll'].scrollTop = 0;      // 滚动层是 .mg-scroll（head 与 body 的共同父级）

    function fold(key, title, meta2, inner2, on) {
      return '<div class="mg-fold">' +
        '<button class="mg-fbtn" data-f="' + key + '" aria-expanded="' + (!!on) + '">' +
          '<span class="t">' + esc(title) + '</span>' +
          (meta2 ? '<span class="m">' + esc(meta2) + '</span>' : '') +
          '<span class="arw">▾</span>' +
        '</button>' +
        '<div class="mg-fwrap' + (on ? ' open' : '') + '"><div class="mg-fin"><div class="mg-fbody">' + inner2 + '</div></div></div>' +
      '</div>';
    }
  };

  /* 残留的 〖技名〗 引用（"获得〖马术〗和〖怒斩〗"）上色，帮人扫读 */
  function hi(html) {
    return safe(html).replace(/〖([^〗]{1,14})〗/g, '<span class="sk">〖$1〗</span>');
  }

  /* ── 事件 ── */
  MG.prototype._onClick = function (e) {
    var t = e.target;

    // 黑幕
    if (t.tagName === 'EM' && t.classList.contains('h')) {
      t.classList.toggle('on');
      return;
    }
    // 内链（暂不跳转，留给后面接武将互跳）
    var a = t.closest && t.closest('a[data-t]');
    if (a) {
      if (this.opt.onHero) { e.preventDefault(); this.opt.onHero(a.getAttribute('data-t')); }
      return;
    }
    // 折叠
    var fb = t.closest && t.closest('.mg-fbtn');
    if (fb) {
      var on = fb.getAttribute('aria-expanded') === 'true';
      fb.setAttribute('aria-expanded', String(!on));
      var wrap = fb.nextElementSibling;
      if (wrap) wrap.classList.toggle('open', !on);
      var key = fb.getAttribute('data-f');
      if (key) this.st.open[key] = !on;
      return;
    }
    // 三级 chips
    var m = t.closest('[data-m]');
    if (m) { this.st.m = +m.getAttribute('data-m'); this.st.p = 0; this.st.v = 0; this.st.vk = 0; this._renderNav(); this._renderBody(); return; }
    var p = t.closest('[data-p]');
    if (p) { this.st.p = +p.getAttribute('data-p'); this.st.v = 0; this.st.vk = 0; this._renderNav(); this._renderBody(); return; }
    var v = t.closest('[data-v]');
    if (v) { this.st.v = +v.getAttribute('data-v'); this.st.vk = 0; this.st.open = {}; this._renderNav(); this._renderBody(); return; }

    // 多服描述切换
    var vk = t.closest('[data-vk]');
    if (vk) {
      var y = this.$['scroll'].scrollTop;
      this.st.vk = +vk.getAttribute('data-vk');
      this._renderBody();
      this.$['scroll'].scrollTop = y;    // 切服不该把页面弹回顶部
      return;
    }

    // 目录
    var r = t.getAttribute && t.getAttribute('data-r');
    if (r === 'toc') { this._openToc(); return; }
    if (r === 'toc-x') { this._closeToc(); return; }
    if (r === 'smask') { this._closeToc(); return; }
    if (r === 'src') {
      window.open(this.data && this.data.url, '_blank');
      return;
    }
    var tv = t.closest('[data-tv]');
    if (tv) {
      var pv = tv.getAttribute('data-tv').split(',');
      this.st.m = +pv[0]; this.st.p = +pv[1]; this.st.v = +pv[2]; this.st.vk = 0;
      this._closeToc(); this._renderNav(); this._renderBody();
    }
  };

  MG.prototype._openToc = function () {
    var _this = this;
    if (!this.data) return;
    var h = '';
    this.data.modes.forEach(function (m, mi) {
      h += '<div class="mg-toc-g"><div class="mg-toc-m">' + esc(m.no) + '　' + esc(m.m) + '</div>';
      m.packs.forEach(function (p, pi) {
        h += '<div class="mg-toc-p">' + esc(m.no + '.' + (pi + 1)) + '　' + esc(p.p) + '</div>';
        p.vs.forEach(function (v, vi) {
          var cur = (_this.st.m === mi && _this.st.p === pi && _this.st.v === vi);
          h += '<button class="mg-toc-v" data-tv="' + mi + ',' + pi + ',' + vi + '" aria-current="' + cur + '">' +
            '<span class="mg-toc-n">' + m.no + '.' + (pi + 1) + '.' + (vi + 1) + '</span>' + esc(v.v) + '</button>';
        });
      });
      h += '</div>';
    });
    this.$['toc-b'].innerHTML = h;
    this.$['smask'].classList.add('on');
    this.$['sheet'].classList.add('on');
  };

  MG.prototype._closeToc = function () {
    this.$['smask'].classList.remove('on');
    this.$['sheet'].classList.remove('on');
  };

  root.MG = MG;
})(window);
