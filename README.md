# 三分归晋 · 武将速查（本地副本）

从 `https://sgs-heroes-lite.app.workbuddy.host/`（sharecode U6QZAAJ74L）完整拷贝的轻量版站点，
版本 **3.0.63**（2026-12-08）。纯静态，无构建步骤，改完文件刷新即可。

## 怎么跑

静态站点必须走 http，直接双击 `index.html`（file://）浏览器会拦 JSON 读取。

```bash
# macOS / Linux
./启动本地预览.command
# 或
python3 -m http.server 8099 --bind 127.0.0.1
```

然后打开 http://127.0.0.1:8099/ 。Windows 双击 `启动本地预览.bat`。

## 目录

```
index.html            单页骨架（splash / 首页 / 武将 / 百科 / 新月集 / 我的）
app.js                主逻辑：列表、筛选、详情、皮肤、搜索、主题（340 KB）
style.css             主样式（含宣纸 / 夜墨两套主题变量）
history.js / .css     史料学习模块（轻量版里被隐藏，见下方说明）
lite-boot.js          本地已改为空壳（原加密引导见 lite-boot.original.js）
services/localAuth.js 本地身份
services/cloudAuth.js 云端账号（指向远端 api/，本地不可用，不影响浏览）
moegirl/              萌娘百科数据（mg.js / mg.css / data/*.json，明文）
fonts/                自托管字体（思源黑体 + Inter，5 个 woff2）
images/               武将立绘 il / 头像 av / 皮肤 sk，按版本分目录
audio/                大厅 BGM
data/                 全部数据（见下）
cards_data.json       卡牌数据
cards_index.json      卡牌索引
```

## data 结构

| 文件 | 内容 |
| --- | --- |
| `data/index.json` | 版本清单（7 个版本）、`lite.hide` 隐藏项 |
| `data/<版本>/characters.json` | 该版本全部武将 |
| `data/<版本>/pack_icons.json` | 卡包图标（多数版本为空对象） |
| `data/changelog.json` | 更新日志，首屏弹窗读这里 |
| `data/search_index.json` | 全局搜索索引 |
| `data/skill_evolution.json` | 技能沿革对照 |
| `data/kepu_stats.json` | 科普统计 |
| `data/recent.json` | 「新上线」 |
| `data/sgs/female_skins.json` | 十周年女将皮肤表 |

版本：`sgsol` OL 708 / `msgs` 移动版 613 / `sgs` 十周年 676 / `hlsgs` 欢乐杀 676 /
`gjf` 国际服 700 / `wxmini` 小程序 353 / `fks` 新月集 3680。

### 一个武将长什么样

```jsonc
{
  "id": "std_guanyu",          // 唯一 id，同时是图片文件名主键
  "n": "关羽", "t": "美髯公",   // 名 / 称号
  "k": "shu", "g": "male",     // 势力 / 性别
  "p": "std",                  // 所属卡包
  "hp": 4, "hp0": 4,           // 体力 / 初始体力
  "s": [{ "name": "武圣", "type": "active",
          "description": "...", "oneSentenceDesc": "..." }],
  "tg": { "roles": ["菜刀"], "pros": ["定向印牌"], "cons": ["无防御白板"] },
  "img": "images/sgsol/il/std_guanyu.webp",   // 立绘
  "av":  "images/sgsol/av/std_guanyu.webp",   // 头像
  "sk":  ["images/sgsol/sk/std_guanyu_ol0.webp", ...]  // 皮肤
}
```

## 做自己的更新时要知道的

1. **版本号在两处**：`index.html` 里 `window.__SGS_APP_V`，和 `data/changelog.json` 的 `app` 字段，改的时候一起改。
2. **加更新说明**：往 `data/changelog.json` 的 `updates` 数组最前面插一条，首屏弹窗立刻生效。
3. **加武将**：往对应 `data/<版本>/characters.json` 的 `generals` 里加条目，同时更新同文件顶层的 `count`；
   图片放到 `images/<版本>/{il,av,sk}/`，路径写进 `img`/`av`/`sk`。缺图会落占位剪影，不会报错。
4. **改样式**：`style.css` 开头是主题变量，`[data-theme="paper"]` / `[data-theme="ink"]` 两套，别写死颜色。
5. **缓存串**：线上版靠 `?v=` 做缓存刷新，本地改文件后浏览器若仍读旧的，强制刷新或改一下 `index.html` 里的 `__SGS_ASSET_V`。

## 和线上版的差异（只改了这一处）

线上 `data/` 下的 JSON 是「zlib 压缩 → XOR 加扰 → base64」的加密包，由原版 `lite-boot.js`
拦截 `fetch` 后在浏览器里解密，并绑定了域名白名单 + 源码指纹校验（搬到别的域名或改了文件，密钥就降级，数据解不开）。

本地副本已把全部数据解成**明文 JSON**，`lite-boot.js` 换成空壳说明文件，因此不依赖任何域名校验，
可离线、可部署到任意静态托管。原加密引导保留为 `lite-boot.original.js`，仅作参考。

轻量版本身不收录的内容（`data/index.json` 的 `lite.hide`）：资讯快照 `olnews`/`x10news`、
史料正文 `history`、卡牌图、未实装库。史料模块代码在，但 `data/history/` 没有正文，模块入口已被隐藏。

`services/cloudAuth.js` 指向线上 `api/v1` 账号接口，本地没有后端，账号相关功能会失败，浏览与筛选不受影响。
## 访问速度（2026-12-09 实测记录）

站点部署在 `https://huoshullll.github.io/sanguosha-heroes/`，从国内访问偏慢，实测过几种改法：

- **GitHub Pages**：单个 58KB 首页 1.2~2.9 秒，10 次里 2 次 30 秒超时；33KB 的 `data/index.json` 偶发 27 秒。
- **jsDelivr 镜像**：未缓存的文件会被 301 到 `raw.githubusercontent.com`，国内直连不通，首屏会卡在「正在载入版本清单」，已回滚。
- **ghfast 等 GitHub 代理**：能通但更慢，3MB 数据 32 秒，不适合当图源。
- **Tiana**：Web 归档上限 16 MiB / 4096 个文件，装不下 366MB；文件存储的 URL 需要登录态（公开访问 403），不能当图源。

结论：这站要快，只能上国内对象存储 + CDN（腾讯云 COS / 阿里云 OSS 之类），把 `images/`、`fonts/`、`data/` 挂到自己的域名下。
GitHub 仓库继续当源码与版本管理用。

已做的瘦身：中文 500 字重字体下线，中文 700 字重保留，首屏字体从 3.8MB 降到 2.5MB。
