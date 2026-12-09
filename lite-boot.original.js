/* ============================================================================
   轻量子体 · 数据还原层（lite-boot）
   ----------------------------------------------------------------------------
   这是装配时由 v2/sync_lite_assets.py 自动生成的，**不要手改**：改了下一次
   装配就被覆盖。要改逻辑请改 v2/lite_boot.js 模板。

   它做什么
   --------
   子体里的 data/<库>/characters.json 不是 JSON，而是「zlib 压缩 → 异或加扰 →
   base64」之后的一串字符。整个站只有本文件知道怎么还原：
     hostname 在白名单内 → 用正确密钥 → 解出正常数据
     不在白名单（被整站搬到别的域名）→ 密钥错 → 解压失败 → 武将列表为空

   为什么这么做
   ------------
   app.js 里所有数据都走 fetchJSON(url) → fetch(url).then(r => r.json())，
   所以只要在这里拦一层 fetch 就能还原，app.js 一行都不用改（本体零改动）。

   源码自校验（2026-11-09 加）
   ---------------------------
   装配时会把整份源码的 FNV-1a 指纹写进 SELF_ID。运行时把自己读回来重算一遍，
   指纹不符就判定「本文件被改过」，密钥降级 —— 于是改白名单也没用，数据照样解不开。
   顺带还能挡住「改了一半就发布」：指纹对不上会体现在 v2/lite_status.py 里。

   已知边界（别自欺）
   -----------------
   这段代码会跟着整站一起被复制走。会读代码的人把校验和密钥派生一起重写，仍然能解开；
   它能挡住的是「改一行正则加个域名」「wget 拉一遍挂出去」和各类自动化镜像脚本。
   真正的资产是持续更新，不是这几行防护。
   ========================================================================== */
(function () {
  'use strict';

  var SALT = 'xhsgs-lite-v1';
  var HOSTPAT = /^(localhost|127\.0\.0\.1|\[::1\]|::1|appassets\.androidplatform\.net|([a-z0-9-]+\.)*workbuddy\.(host|cn)|(\d{1,3}\.){3}\d{1,3})$/i;      // 白名单正则，装配时注入
  var KEY_LEN = 32;

  /* ---------- 源码指纹 ----------
     装配时把下面的占位符换成「整份源码（占位符原样保留时）的 FNV-1a」，
     8 位十六进制。运行时把自己读回来、把指纹字段还原成占位符、再算一遍比对。
     对不上 = 这份文件被改过 → 密钥降级 → 数据解不开。

     占位符在全文里必须恰好出现一次，所以校验用的掩码是拼接出来的，别改成字面量。 */
  var SELF_ID = 'c383cc5d';
  var SELF_MASK = '__LITE' + '_SELF__';

  var origFetch = window.fetch;

  /* ---------- 密钥：FNV-1a 种子 + xorshift32 展开 ----------
     与 v2/sync_lite_assets.py 的 _key_bytes() 必须逐位一致，改一边就得改另一边。 */
  function fnv1a(s) {
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i) & 0xff;
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return h >>> 0;
  }

  function hex8(n) {
    var s = (n >>> 0).toString(16);
    return s.length >= 8 ? s : ('00000000' + s).slice(-8);
  }

  /* 本文件自己的 URL —— currentScript 只在脚本执行期拿得到，所以立刻抓下来 */
  var SELF_SRC = (function () {
    try {
      var s = document.currentScript;
      if (s && s.src) return s.src;
      var ls = document.getElementsByTagName('script');
      for (var i = 0; i < ls.length; i++) {
        if (/lite-boot\.js(\?|$)/.test(ls[i].src || '')) return ls[i].src;
      }
    } catch (e) { /* 拿不到就交给失败分支 */ }
    return '';
  })();

  var SELF_OK = false, SELF_P = null;

  /* 把指纹字段换回占位符 = 还原成装配时被哈希的那份原文，再算一次 */
  function selfCheck(text) {
    var canon = String(text || '').replace("'" + SELF_ID + "'", "'" + SELF_MASK + "'");
    return hex8(fnv1a(canon)) === SELF_ID;
  }

  function readSelf() {
    if (!SELF_SRC || typeof origFetch !== 'function') return Promise.reject(new Error('no-src'));
    var u = SELF_SRC + (SELF_SRC.indexOf('?') < 0 ? '?' : '&') + 't=' + (+new Date());
    return origFetch(u, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('http-' + r.status);
      return r.text();
    });
  }

  /* 一次不成就重试一次（缓存串不同），两次都失败按「不可信」处理：宁可空，不放行 */
  function ensureSelf() {
    if (SELF_P) return SELF_P;
    SELF_P = readSelf().then(selfCheck).catch(function () {
      return readSelf().then(selfCheck).catch(function () { return false; });
    }).then(function (ok) {
      SELF_OK = !!ok;
      return SELF_OK;
    });
    return SELF_P;
  }

  function hostTag() {
    // file:// 打开（本地双击）没有 hostname，按通过处理，方便离线调试
    if (location.protocol === 'file:') return 'live';
    var h = (location.hostname || '').toLowerCase();
    if (!h) return 'live';
    return HOSTPAT.test(h) ? 'live' : 'x';
  }

  var HOST_TAG = hostTag();

  var KEY_CACHE = {};

  function keyOf(tag) {
    if (KEY_CACHE[tag]) return KEY_CACHE[tag];
    var s = (fnv1a(SALT + '|' + tag) >>> 0) || 0x9e3779b9;
    var k = new Uint8Array(KEY_LEN);
    for (var i = 0; i < KEY_LEN; i++) {
      s = (s ^ ((s << 13) >>> 0)) >>> 0;
      s = (s ^ (s >>> 17)) >>> 0;
      s = (s ^ ((s << 5) >>> 0)) >>> 0;
      k[i] = s & 0xff;
    }
    KEY_CACHE[tag] = k;
    return k;
  }

  /* 域名在白名单内、并且本文件没被改过，才用真密钥 */
  function activeTag() {
    return (HOST_TAG === 'live' && SELF_OK) ? 'live' : 'x';
  }

  function unxor(buf, k) {
    var n = buf.length, m = k.length;
    for (var i = 0, j = 0; i < n; i++) {
      buf[i] ^= k[j];
      if (++j >= m) j = 0;
    }
    return buf;
  }

  function b64bytes(b64) {
    var bin = atob(b64), n = bin.length, out = new Uint8Array(n);
    for (var i = 0; i < n; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  /* ---------- 解压 ---------- */
  var CAN_INFLATE = (typeof DecompressionStream === 'function');

  function inflate(bytes) {
    var ds = new DecompressionStream('deflate');
    /* 顺序很关键：必须先把 readable 挂上读者（new Response().text() 会立刻开始读），
       再往 writable 写。反过来的话 writable 会等背压缓解，而背压只有读者消费才缓解，
       两边互等 —— 表现为 fetch 永不 resolve、页面一直停在「正在载入」。 */
    var out = new Response(ds.readable).text();
    var w = ds.writable.getWriter();
    w.write(bytes).then(function () { return w.close(); }).catch(function () { /* 交给 out 去 reject */ });
    return out;
  }

  function jsonResponse(text) {
    return new Response(text, {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }

  /* 只拦「加密包」：data/ 下所有 json（武将表 / 版本清单 / 搜索索引 / 技能沿革 /
     卡牌 / 玩法规则 …）以及根目录的 cards_data.json、cards_index.json。
     这份规则必须与 sync_lite_assets.py 的 is_enc_json() 逐条对齐 ——
     那边腌了、这边没拦到，页面就是空的（fetchJSON 解不出一律回落空数组）。
     注意 app.js 用的是相对路径（DATA_DIR = 'data/'），拼接出来是
     "data/sgs/characters.json?v=xxx"，**开头没有斜杠** —— 别把正则写成 /\/data\//。
     ★ 2026-11-30：moegirl/data/*.json 是明文（is_enc_json 只认开头就是 data/ 的），
       必须在拦截前直接放行，否则萌娘索引被当加密包去解，页面报「索引载入失败」。
       这里用显式判断而不是写进正则 —— "moegirl/data/x.json" 里也含 "/data/"，
       负向前瞻放在哪个位置都会被中间的斜杠绕过。 */
  var GUARD_RE = /(^|\/)(data\/[^?#]*\.json|cards_data\.json|cards_index\.json)(\?|$)/i;

  if (typeof origFetch === 'function') {
    window.fetch = function (input, init) {
      var url = '';
      try {
        url = (typeof input === 'string') ? input : (input && input.url) || String(input);
      } catch (e) { /* 拿不到 URL 就当普通请求 */ }

      var p = origFetch.apply(this, arguments);
      if (url.indexOf('moegirl/') >= 0) return p;      // 萌娘数据是明文，见上方说明
      if (!GUARD_RE.test(url)) return p;

      return p.then(function (r) {
        if (!r.ok) return r;
        return r.text().then(function (t) {
          /* 先确认本文件没被改过，再决定用哪把钥匙 */
          return ensureSelf().then(function () {
            var b64 = (t || '').trim();
            if (b64.charAt(0) === '"') b64 = b64.slice(1, -1);
            if (!CAN_INFLATE) return jsonResponse('{"generals":[]}');
            try {
              return inflate(unxor(b64bytes(b64), keyOf(activeTag())))
                .then(function (txt) { return jsonResponse(txt); })
                .catch(function () { return jsonResponse('{"generals":[]}'); });
            } catch (e) {
              return jsonResponse('{"generals":[]}');
            }
          });
        });
      });
    };
    ensureSelf();   // 提前跑，别等第一次请求才去读自己
  }

  /* ---------- 旧浏览器兜底提示：别让人以为是产品坏了 ---------- */
  if (!CAN_INFLATE) {
    var bar = document.createElement('div');
    bar.setAttribute('role', 'alert');
    bar.style.cssText = 'position:fixed;left:0;right:0;top:0;z-index:99999;padding:10px 14px;' +
      'background:#8a3b2e;color:#fff;font:13px/1.5 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;text-align:center';
    bar.textContent = '当前浏览器版本过低，武将数据无法读取。请用系统自带浏览器或更新微信/Chrome 后重试。';
    (document.body || document.documentElement).appendChild(bar);
  }
})();
