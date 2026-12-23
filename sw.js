/* 泰语学习面板 Service Worker
   策略（PWA 桌面图标 + 离线可用）：
   - 页面导航（index.html）：网络优先，4 秒超时或断网回退缓存 → 慢响应后台更新离线副本
   - 同源静态资源（core-audio.js / word-audio.js / art-audio.js / 图标 / manifest）：
     缓存优先；音频包每天至多检查一次更新，其他静态资源仍后台静默刷新
   - 跨域请求（Google 字体 / TTS）：不代理，直接放行
   改动缓存结构时升级 CACHE 版本号，activate 会自动清掉旧缓存
   2026-09-30：主音频包从 index.html 内嵌拆到 core-audio.js（index.html 8.3MB→290KB）。
   core-audio.js 必须进 CORE 预缓存——原先它内嵌在 index.html 里，只缓存页面就自动离线可发音；
   拆出后若不预缓存，离线打开页面会点不出声音。v1→v2 让 activate 清掉旧的 8MB 页面缓存。
   2026-10-21：词库扩展 126 新词（150→276），补音包 word-audio.js 193→299 键。
   word-audio.js 走缓存优先，不升版本用户首开会拿旧包（无新词音频）。v2→v3 强制清旧缓存。
   2026-10-21(2)：P0 口语骨架 120 词进库（276→396），补音包 299→406 键。v3→v4。
   2026-10-24：新增声调听辨（tone-audio.js · Google 音源 · 懒加载走静态资源缓存，不进 CORE 预缓存免拖慢首屏）
              + 今日新词会话 + 路线页时段任务/欠账/里程碑自动化改版。v4→v5 强制清旧缓存让新 index.html 生效。
   2026-10-26：词库 396 词换 Google 音源（deck-audio.js · 约 4MB · 同样懒加载走静态资源缓存）。
   2026-10-27：组字音节 Google 音源（build-audio.js）+ 复习入口/连胜护身符/盲听记录/跟读录音/组句练习五功能。
              新音频包均懒加载走静态资源缓存不进 CORE；index.html 变更由 v5 网络优先策略取最新，无需再升版本号。
   2026-10-28：鼠标跟随交互抽到全站共享 /fx.js（页面尾部 script 引用）。同源静态资源，走缓存优先+后台刷新，不进 CORE。
   2026-12-04：词库 396→546（新增 150 词，口语反应/日常动词/身体人物/食物购物/颜色天气/旅游应急）。
              补音包 word-audio.js 406→531 键；音频包是缓存优先，不升版本首开仍拿旧包，v6→v7 强制刷新。
   2026-12-04(2)：第一批扩展 546→718（日常动词 70 / 身体与人物 55 / 食物与购物 50，重复词面 3 个跳过）。
              补音包继续增量；v7→v8 强制刷新。
   2026-12-04(3)：第二批扩展 718→985（形容词/副词 92 / 情感心理 60 / 衣物日用品 47 / 家居物品 44 / 天气自然 40）。
              v8→v9 强制刷新。
   2026-12-04(4)：第三批扩展 985→1274（泰剧冲突人际 95 / 高频口语语块 96 / 俚语综艺网络 98）。
              v9→v10 强制刷新。
   2026-12-04(5)：补齐全库 871 条例句发音（ex-audio.js 390→1261 条），此前扩展词例句无离线音频。
              ex-audio.js 是缓存优先的懒加载包，v10→v11 强制刷新。 */
const CACHE = "thai-v12";
const CORE = ["./", "./index.html", "./core-audio.js", "./manifest.webmanifest", "./icons/icon-1024.png",
  "admin-uploads.js?v=20261220-local1", "theme.js?v=20261220-ui2", "theme.css?v=20261220-ui2"];
// 保留 v11 及已下载的音频，更新页面时无需重下整套离线包。
const AUDIO_TTL = 24 * 60 * 60 * 1000;
const AUDIO_STAMP = "X-Study-Audio-Cached-At";
const audioRefreshes = new Map();
function isAudioPack(url) { return /\/(?:[a-z0-9-]+-audio)\.js$/i.test(url.pathname); }
function stampedAudio(response) {
  const headers = new Headers(response.headers);
  headers.set(AUDIO_STAMP, String(Date.now()));
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
function refreshAudio(cache, request) {
  if (audioRefreshes.has(request.url)) return audioRefreshes.get(request.url);
  const task = fetch(request).then(async response => {
    // 写缓存失败（iOS 配额/存储紧张）绝不能连累本次响应：
    // 此前 cache.put 抛 QuotaExceededError 会让整个 fetch 失败，表现为「点发音完全没声且无提示」
    if (response && response.status === 200 && response.type === "basic") {
      await cache.put(request, stampedAudio(response.clone())).catch(() => {});
    }
    return response;
  }).finally(() => audioRefreshes.delete(request.url));
  audioRefreshes.set(request.url, task);
  return task;
}

self.addEventListener("install", e => {
  e.waitUntil(
    caches.open(CACHE).then(c => Promise.all(CORE.map(async path => {
      // 首次拿到新 worker 就刷新离线入口，避免离线重开时仍执行旧同步逻辑。
      if (path === "./index.html" || !await c.match(path)) await c.add(path);
    }))).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => /^thai-v/.test(k) && k !== CACHE).map(k => caches.delete(k))))
      // 音频已拆成 word1..6 / ex1..6 分块，旧的 24.5MB 词包、28MB 例句整包不再被页面引用，
      // 顺手清掉缓存里的整包副本，给 iOS 腾出配额（否则容易把后面的分块挤掉）
      .then(() => caches.open(CACHE).then(c => Promise.all(
        ["./word-audio.js", "./ex-audio.js"].map(u => c.delete(u).catch(() => {}))
      )))
      .then(() => self.clients.claim())
  );
});

let navigationId = 0, lastPageWrite = 0, pageWrite = Promise.resolve();
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  let url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== location.origin) return; // 跨域资源不走缓存代理

  if (isAudioPack(url)) {
    // 缓存命中直接发音，避免每次打开词库/组字页都后台重拉数 MB 音频。
    // 旧缓存首次加本地时间戳，24 小时后再检查；失败保留原音频。
    let maintenance = Promise.resolve();
    const response = (async () => {
      const cache = await caches.open(CACHE), hit = await cache.match(req);
      if (!hit) return refreshAudio(cache, req);
      const stamp = Number(hit.headers.get(AUDIO_STAMP));
      if (!stamp) maintenance = cache.put(req, stampedAudio(hit.clone()));
      else if (Date.now() - stamp >= AUDIO_TTL) maintenance = refreshAudio(cache, req).catch(() => {});
      return hit;
    })();
    e.respondWith(response);
    e.waitUntil(response.then(() => maintenance).catch(() => {}));
    return;
  }

if (req.mode === "navigate") {
    const isEntry = url.pathname === new URL("./", location.href).pathname ||
      url.pathname === new URL("./index.html", location.href).pathname;
    if (!isEntry) return;
    const seq = ++navigationId;
    async function cached() {
      try {
        const cache = await caches.open(CACHE);
        return await cache.match("./index.html") || await cache.match("./");
      } catch (_) { return undefined; }
    }
    // 先交付响应。网络慢时让已安装的页面先打开，联网结果即使迟到仍更新离线副本。
    const network = fetch(req);
    e.waitUntil(network.then(response => {
      if (response.status !== 200 || response.redirected || response.type !== "basic") return;
      const copy = response.clone();
      // 同时打开两页时，串行写入，防止早发晚到的旧响应覆盖新页。
      pageWrite = pageWrite.then(async () => {
        if (seq < lastPageWrite) return;
        const cache = await caches.open(CACHE);
        await cache.put("./index.html", copy);
        lastPageWrite = seq;
      }).catch(() => {});
      return pageWrite;
    }).catch(() => {}));
    e.respondWith((async () => {
      let timer;
      const timeout = new Promise(resolve => { timer = setTimeout(resolve, 4000); });
      try {
        const response = await Promise.race([network, timeout]);
        if (!response) return await cached() || await network;
        if (response.status === 402 || response.status === 429 || response.status >= 500) {
          return await cached() || response;
        }
        return response;
      } catch (_) {
        return await cached() || new Response("离线且无缓存，请联网后重试", {
          status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" }
        });
      } finally { clearTimeout(timer); }
    })());
    return;
  }

  // 静态资源：缓存优先 + 后台刷新
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(req);
    const refresh = fetch(req).then(r => {
      if (r && r.status === 200 && r.type === "basic") c.put(req, r.clone());
      return r;
    }).catch(() => hit);
    return hit || refresh;
  })());
});
