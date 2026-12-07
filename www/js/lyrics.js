// ==========================================
// lyrics.js — 同步歌词:多源获取/缓存/同步引擎/校准
// (由单文件重构拆出,代码未改动)
// ==========================================

        // ==========================================
        // 🎵 L1: 同步歌词引擎
        // 数据源: AzuraCast 曲库内嵌歌词(song.lyrics,支持 LRC 文本) → 网易云(经本站 NPM 反代,曲库元数据天然对齐) → LRCLIB 兜底
        // 时间基准: nowplaying 的 played_at(服务器时间) + /api/time 校准本机时钟偏移
        // 同步原理: 听到的本曲位置 = (服务器时钟 - played_at) - lag
        //           lag = 直播流端到端延迟(编码+分发+浏览器缓冲),客户端无法在线测量,
        //           给经验默认值 + 用户「快了/慢了」按钮校准,按音质分别持久化
        // ==========================================
        const LRCLIB_BASE = 'https://lrclib.net/api';
        // 网易云经本站 NPM 反代(/netease-lyric → music.163.com),同源免 CORS;两个入口域名都配了同款 location
        var NETEASE_BASE = `${getRouteBase()}/netease-lyric`;
        const LYRICS_CACHE_KEY = 'radioLyricsCache_v6'; // v6: 歌名归一化忽略撇号/标点差异，重查封面
        // v3: 优先级翻转为「网易云优先」后,旧缓存全部作废(v1/v2 时代的结果来源/顺序都不同,直接清掉重查)
        try {
            localStorage.removeItem('radioLyricsCache_v1');
            localStorage.removeItem('radioLyricsCache_v2');
            localStorage.removeItem('radioLyricsCache_v4');
            localStorage.removeItem('radioLyricsCache_v5');
        } catch (e) { /* 清理失败不影响功能 */ }
        const LYRICS_CACHE_MAX = 120;               // 缓存条数上限(LRU,歌词几 KB 一条,120 条远不到配额)
        const LYRICS_NEG_TTL = 24 * 3600 * 1000; // 「无歌词」负缓存 24 小时:LRCLIB 社区天天补录,隔天重查给新歌词机会
        const LYRICS_LAG_DEFAULT = 0;                // 秒:歌词偏移默认 0(实测本站链路延迟接近 0),负值 = 歌词提前,可校准

        let lyricsSong = null;      // { id, title, artist, playedAt, duration, isLive, embedded }
        let lyricsData = null;      // { kind: 'lrc'|'plain'|'none'|'loading'|'live', lines?, plain? }
        let lyricsActiveIdx = -1;   // 当前行索引(-1 = 前奏)
        let lyricsLineEls = null;   // 弹窗行元素缓存
        let lyricsFetchGen = 0;     // 慢请求代数:切歌/切台后丢弃迟到的旧响应
        let lyricsServerSkewMs = 0; // 本地时钟 - 服务器时钟

        // 用 /api/raw-nowplaying 自带的 server_time 校准本机时钟偏移，无需额外请求 /api/time
        function lyricsUpdateClockFromServer(serverTimeSec, t0, t1) {
            const s = Number(serverTimeSec);
            if (!isFinite(s) || s <= 0) return;
            const localMid = (t0 && t1) ? (t0 + t1) / 2 : Date.now();
            lyricsServerSkewMs = localMid - s * 1000;
        }
        function lyricsNowSec() { return (Date.now() - lyricsServerSkewMs) / 1000; }

        // ---- lag(直播延迟)管理:FLAC 与 MP3 的缓冲差异大,按音质分别记忆 ----
        function lyricsLagKey() { return 'radioLyricsLag_flac'; }
        function getLyricsLag() {
            const v = parseFloat(localStorage.getItem(lyricsLagKey()));
            return isNaN(v) ? LYRICS_LAG_DEFAULT : v;
        }
        function setLyricsLag(v) {
            localStorage.setItem(lyricsLagKey(), String(Math.round(v * 10) / 10));
        }
        // 歌词快了 → delta=+0.5(加大偏移让歌词晚点走);歌词慢了 → -0.5;允许负数(歌词提前)
        function nudgeLyricsLag(delta) {
            setLyricsLag(Math.max(-60, Math.min(60, getLyricsLag() + delta)));
            showOffsetPill();
            renderLyricsTick();
        }
        function resetLyricsLag() {
            setLyricsLag(LYRICS_LAG_DEFAULT);
            showOffsetPill();
            renderLyricsTick();
        }

        // L3: 调节偏移时,歌词区底部短暂浮现当前偏移量(人话表述,按错方向一眼可辨)
        let offsetPillTimer = null;
        function showOffsetPill() {
            const pill = document.getElementById('lyrics-offset-pill');
            if (!pill) return;
            const v = getLyricsLag();
            pill.textContent = v === 0 ? '已恢复同步'
                : (v > 0 ? `歌词延后 ${v.toFixed(1)}s` : `歌词提前 ${Math.abs(v).toFixed(1)}s`);
            pill.classList.add('show');
            clearTimeout(offsetPillTimer);
            offsetPillTimer = setTimeout(() => pill.classList.remove('show'), 1200);
        }

        // L3: 歌词弹窗打开时,↑/↓ 键微调偏移(↑=太快延后,↓=太慢提前,与右侧按钮一致)
        document.addEventListener('keydown', (e) => {
            if (!lyricsModalOpen()) return;
            if (e.key === 'ArrowUp') { nudgeLyricsLag(0.5); e.preventDefault(); }
            else if (e.key === 'ArrowDown') { nudgeLyricsLag(-0.5); e.preventDefault(); }
        });

        // ---- 歌词缓存:正结果永久,负结果(没歌词)7 天过期 ----
        function lyricsCacheGet(id) {
            try {
                const hit = (JSON.parse(localStorage.getItem(LYRICS_CACHE_KEY) || '{}'))[id];
                if (!hit) return null;
                if (hit.kind === 'none' && Date.now() - (hit.ts || 0) > LYRICS_NEG_TTL) return null;
                return hit;
            } catch (e) { return null; }
        }
        function lyricsCacheSet(id, data) {
            try {
                const cache = JSON.parse(localStorage.getItem(LYRICS_CACHE_KEY) || '{}');
                cache[id] = Object.assign({ ts: Date.now() }, data);
                const keys = Object.keys(cache);
                if (keys.length > LYRICS_CACHE_MAX) {
                    keys.sort((a, b) => cache[a].ts - cache[b].ts)
                        .slice(0, keys.length - LYRICS_CACHE_MAX)
                        .forEach(k => delete cache[k]);
                }
                localStorage.setItem(LYRICS_CACHE_KEY, JSON.stringify(cache));
            } catch (e) { /* 超配额等异常直接放弃缓存,不影响功能 */ }
        }

        // ---- LRC 解析:[mm:ss.xx]行文本,一行可带多个时间标签 ----
        function parseLRC(text) {
            const out = [];
            const tag = /\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
            for (const raw of text.split(/\r?\n/)) {
                const times = [];
                let m;
                tag.lastIndex = 0;
                while ((m = tag.exec(raw))) {
                    const frac = m[3] ? +(m[3].padEnd(3, '0')) / 1000 : 0;
                    times.push((+m[1]) * 60 + (+m[2]) + frac);
                }
                if (!times.length) continue;
                const content = raw.replace(tag, '').trim();
                if (!content) continue;
                for (const t of times) out.push({ t, text: content });
            }
            out.sort((a, b) => a.t - b.t);
            return out;
        }

        // ---- 歌词加载链:内嵌 → 缓存 → 网易云(歌词+封面) → LRCLIB ----
        async function loadLyricsForCurrentSong() {
            const gen = ++lyricsFetchGen;
            const song = lyricsSong;
            if (!song) return;

            // 0) DJ 直播没有固定曲目结构
            if (song.isLive) { applyLyricsData({ kind: 'live' }); return; }

            // 1) AzuraCast 曲库自带的内嵌歌词(若给曲库批量灌过 LRC 文本,这里直接就是同步歌词)
            if (song.embedded) {
                if (/\[\d{1,2}:\d{1,2}/.test(song.embedded)) {
                    const lines = parseLRC(song.embedded);
                    if (lines.length) { applyLyricsData({ kind: 'lrc', lines }); return; }
                } else if (song.embedded.length > 20) {
                    applyLyricsData({ kind: 'plain', plain: song.embedded });
                    return;
                }
            }

            // 2) 本地缓存(lrc 直接用;none/plain 过 7 天重查,给源端补录留机会)
            const cached = lyricsCacheGet(song.id);
            if (cached) {
                applyLyricsData(cached);
                if (cached.art) setSongArt(cached.art, song.id); // T7: 缓存的专辑图
                else if (typeof resetToStationCover === 'function') resetToStationCover();
                return;
            }

            // 3) 无缓存:网易云优先(曲库元数据天然对齐,命中率最高) → LRCLIB 兜底
            //    网易云只回滚动 LRC;LRCLIB 可能回滚动或纯文本
            if (!song.title || !song.artist) {
                applyLyricsData({ kind: 'none' });
                if (typeof resetToStationCover === 'function') resetToStationCover();
                return;
            }
            applyLyricsData({ kind: 'loading' });

            let data = await fetchLyricsFromNetease(song);
            if (gen !== lyricsFetchGen) return;
            const neteaseArt = data && data.art;
            if (neteaseArt) setSongArt(neteaseArt, song.id); // T7: 网易云专辑图即时上封面
            else if (typeof resetToStationCover === 'function') resetToStationCover();
            if (!data) {
                data = lrclibRecToData(await fetchLyricsFromLrclib(song));
                if (gen !== lyricsFetchGen) return;
            }
            if (neteaseArt) data.art = neteaseArt; // 封面随歌词条目缓存,命中后免请求
            lyricsCacheSet(song.id, data);
            applyLyricsData(data);
        }

        function lrclibRecToData(rec) {
            if (rec && rec.syncedLyrics) {
                const lines = parseLRC(rec.syncedLyrics);
                if (lines.length) return { kind: 'lrc', lines };
                if (rec.plainLyrics) return { kind: 'plain', plain: rec.plainLyrics };
                return { kind: 'none' };
            }
            if (rec && rec.plainLyrics) return { kind: 'plain', plain: rec.plainLyrics };
            return { kind: 'none' };
        }

        // L4: 歌词请求统一入口 —— 6s 超时/参数编码集中一处
        const lyricsQs = obj => Object.keys(obj).map(k => `${k}=${encodeURIComponent(obj[k])}`).join('&');
        function lyricsFetch(url) {
            return fetch(url, { signal: AbortSignal.timeout(6000) });
        }

        // ---- 网易云第一源(经本站 NPM 反代,同源) ----
        // 曲库标签多源自网易云下载,歌名(含 Live 等后缀)按原样精确匹配;
        // 多歌手标签是「周深/李维」式斜杠分隔,拆开做宽松匹配;命中多首时选时长最接近的
        async function fetchLyricsFromNetease(song) {
            const norm = s => String(s || '').toLowerCase().replace(/['’`′\-.,!?！？，。·\s]+/g, '');
            const wantTitle = norm(song.title);
            const wantArtists = norm(song.artist).split(/[/\/,、&+]/).map(s => s.trim()).filter(Boolean);

            async function searchCandidates(query) {
                let songs = [];
                try {
                    const res = await lyricsFetch(`${NETEASE_BASE}/api/cloudsearch/pc?${lyricsQs({ s: query, type: 1, limit: 10 })}`);
                    if (res.ok) {
                        const j = await res.json();
                        songs = (j.result && j.result.songs) || [];
                    }
                } catch (e) { return []; }
                return songs
                    .filter(s => norm(s.name) === wantTitle)
                    .map(s => ({
                        id: s.id,
                        artists: ((s.artists || s.ar) || []).map(a => norm(a.name)),
                        duration: s.duration || s.dt || 0,
                        picUrl: ((s.album || s.al || {}).picUrl || '').replace(/^http:/, 'https:') + '?param=500y500'
                    }))
                    .filter(c => !wantArtists.length || wantArtists.some(a =>
                        c.artists.includes(a) || c.artists.some(x => x.includes(a) || a.includes(x))));
            }

            const primaryQuery = song.artist ? `${song.title} ${song.artist}`.trim() : song.title;
            let candidates = await searchCandidates(primaryQuery);
            if (!candidates.length && song.artist) {
                candidates = await searchCandidates(song.title);
            }

            if (!candidates.length) return null;

            const wantDur = (song.duration || 0) * 1000;
            candidates.sort((a, b) => Math.abs(a.duration - wantDur) - Math.abs(b.duration - wantDur));

            // 前三首逐个取词,拿到带时间轴的 LRC 即返回(个别条目歌词缺失是常态)
            for (const c of candidates.slice(0, 3)) {
                try {
                    const res = await lyricsFetch(`${NETEASE_BASE}/api/song/lyric?${lyricsQs({ id: c.id, lv: 1, kv: 1, tv: -1 })}`);
                    if (!res.ok) continue;
                    const j = await res.json();
                    const lrc = (j.lrc && j.lrc.lyric) || '';
                    if (/\[\d{1,2}:\d{1,2}/.test(lrc)) {
                        const lines = parseLRC(lrc);
                        if (lines.length) return { kind: 'lrc', lines, art: c.picUrl };
                    }
                } catch (e) { break; }
            }
            return null;
        }

        async function fetchLyricsFromLrclib(song) {
            let rec = null;

            // 先精确 get(带歌曲时长,命中即最佳匹配)
            try {
                const params = { artist_name: song.artist, track_name: song.title };
                if (song.duration > 0) params.duration = Math.round(song.duration);
                const res = await lyricsFetch(`${LRCLIB_BASE}/get?${lyricsQs(params)}`);
                if (res.ok) rec = await res.json();
            } catch (e) { /* 走 search 兜底 */ }
            if (rec && (rec.syncedLyrics || rec.plainLyrics)) return rec;

            // get 未命中 → 模糊 search,优先有同步歌词的,再选时长最接近的
            try {
                const res = await lyricsFetch(`${LRCLIB_BASE}/search?${lyricsQs({ artist_name: song.artist, track_name: song.title })}`);
                if (!res.ok) return rec;
                const list = await res.json();
                if (!Array.isArray(list) || !list.length) return rec;
                const dur = song.duration || 0;
                const pool = list.filter(r => r.syncedLyrics);
                const usePool = pool.length ? pool : list.filter(r => r.plainLyrics);
                if (!usePool.length) return rec;
                usePool.sort((a, b) => Math.abs((a.duration || 0) - dur) - Math.abs((b.duration || 0) - dur));
                return usePool[0];
            } catch (e) {
                console.warn('LRCLIB 请求失败:', e);
                return rec;
            }
        }

        // ---- 数据落位 + 弹窗 UI ----
        function applyLyricsData(data) {
            lyricsData = data;
            lyricsActiveIdx = -1;
            lyricsLineEls = null;
            updateAmbientClickable();
            updateLyricsHeader(); // 标签跟着歌词形态走(同步/文本/无)
            if (lyricsModalOpen()) buildLyricsPanel();
        }

        // 只有逐行同步歌词(LRC)才让环境歌词行可点;纯文本/无歌词/直播不响应点击
        function updateAmbientClickable() {
            const el = document.getElementById('ambient-lyric');
            if (!el) return;
            const ok = !!(lyricsData && lyricsData.kind === 'lrc');
            el.classList.toggle('has-lyrics', ok);
        }

        function lyricsModalOpen() {
            return document.getElementById('lyrics-modal').classList.contains('show') ||
                (document.body.classList.contains('spatial-skin') && typeof spatialTab !== 'undefined' && spatialTab === 'lyrics');
        }

        function updateLyricsHeader() {
            document.getElementById('lyrics-song-title').textContent = lyricsSong ? lyricsSong.title : '歌词';
            // 形态(同步/纯文本/无)由内容自解释,标题旁不再标注
            document.getElementById('lyrics-song-artist').textContent =
                lyricsSong ? lyricsSong.artist : '选择频道开始收听';
        }

        function toggleLyricsModal(e) {
            if (e) e.preventDefault();
            if (document.body.classList.contains('spatial-skin') && typeof switchSpatialTab === 'function') {
                const nextTab = (typeof spatialTab !== 'undefined' && spatialTab === 'lyrics') ? 'channels' : 'lyrics';
                switchSpatialTab(nextTab);
                return;
            }
            if (document.getElementById('lyrics-modal').classList.toggle('show')) {
                updateLyricsBg();
                buildLyricsPanel();
                // 面板是刚重建的,立即补上当前行高亮,不用等下一句切换
                highlightLyricLine(lyricsActiveIdx);
            }
        }

        // ---- 歌词弹窗虚化背景:优先当前歌曲专辑图,回落频道封面 ----
        let lastLyricsBgUrl = null;
        function updateLyricsBg() {
            const bg = document.getElementById('lyrics-bg');
            if (!bg) return;
            const station = stationList.find(s => s.id === currentStationId);
            const url = currentDisplayArt || (station ? station.coverUrl : ''); // T7: 歌曲图优先
            if (url === lastLyricsBgUrl) return;
            lastLyricsBgUrl = url;
            // 先淡出再换图,模糊背景下切换不突兀
            bg.style.opacity = '0';
            setTimeout(() => {
                bg.style.backgroundImage = url ? `url('${url}')` : 'none';
                bg.style.opacity = '1';
                const mini = document.getElementById('lyrics-mini-cover');
                if (mini) mini.style.backgroundImage = url ? `url('${url}')` : 'none';
            }, 250);
        }
        function closeLyricsOnBgClick(e) {
            document.getElementById('lyrics-modal').classList.remove('show');
        }

        function buildLyricsPanel() {
            const body = document.getElementById('lyrics-body');
            body.innerHTML = '';
            body.style.paddingTop = body.style.paddingBottom = '';
            body.scrollTop = 0;
            lyricsLineEls = null;
            const d = lyricsData;

            if (!lyricsSong || !d) {
                body.innerHTML = '<div class="lyric-empty">📻 选中频道并开始播放后<br>这里会跟着歌声滚动歌词</div>';
                return;
            }
            if (d.kind === 'loading') { body.innerHTML = '<div class="lyric-empty">⏳ 歌词加载中...</div>'; return; }
            if (d.kind === 'live') { body.innerHTML = '<div class="lyric-empty">🎙️ DJ 直播中<br>暂无歌词</div>'; return; }
            if (d.kind === 'none') {
                body.innerHTML = '<div class="lyric-empty">🎶 没找到这首歌的歌词<br><small>或这是一首纯音乐</small></div>';
                return;
            }
            if (d.kind === 'plain') {
                body.innerHTML = `<div class="lyric-plain">${escapeHtml(d.plain)}<div class="lyric-plain-note">— 纯文本歌词(无时间轴) —</div></div>`;
                return;
            }

            // 首尾各留半屏空白,让第一句/最后一句也能滚动到正中央(Apple Music 同款手法)
            body.style.paddingTop = body.style.paddingBottom = Math.round(body.clientHeight * 0.5) + 'px';
            const els = [];
            d.lines.forEach(line => {
                const div = document.createElement('div');
                div.className = 'lyric-line';
                div.textContent = line.text;
                body.appendChild(div);
                els.push(div);
            });
            lyricsLineEls = els;
        }

        function escapeHtml(s) {
            return String(s).replace(/[&<>"']/g, c =>
                ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        }

        // ---- 渲染主循环(250ms):二分找当前行 → 高亮 + 环境歌词行 ----
        function renderLyricsTick() {
            if (!lyricsSong || !lyricsData || lyricsData.kind !== 'lrc' || !lyricsData.lines.length) {
                setAmbientDim(false);
                setAmbientLyric('');
                return;
            }
            // L2: 暂停/待机 → 冻结在暂停瞬间的当前句并调暗(直播歌词按墙上时钟推进,
            //     不冻结的话,暂停后词会继续走字,音停词动的观感是错的)
            if (audio.paused) {
                setAmbientDim(true);
                return;
            }
            setAmbientDim(false);
            const _curSt = (typeof stationList !== 'undefined' && typeof currentStationId !== 'undefined')
                ? stationList.find(s => s.id === currentStationId)
                : null;
            const pos = (_curSt && (_curSt.isRandomFM || _curSt.rawFolder))
                ? (audio.currentTime - getLyricsLag())
                : ((lyricsNowSec() - lyricsSong.playedAt) - getLyricsLag());
            const lines = lyricsData.lines;
            let lo = 0, hi = lines.length - 1, idx = -1;
            while (lo <= hi) {
                const mid = (lo + hi) >> 1;
                if (lines[mid].t <= pos) { idx = mid; lo = mid + 1; } else { hi = mid - 1; }
            }
            if (idx !== lyricsActiveIdx) {
                lyricsActiveIdx = idx;
                highlightLyricLine(idx);
            }
            setAmbientLyric(idx >= 0 ? lines[idx].text : '♪ ♪ ♪');

            // T5: 锁屏单行歌词 —— 仅在行文本变化时重建元数据(几秒一次,不刷屏)
            {
                const lockText = idx >= 0 ? lines[idx].text : '';
                if (lockText !== lockscreenLyric) {
                    lockscreenLyric = lockText;
                    if (msInputs.station) {
                        try { applyMediaMetadata(); } catch (e) { /* 忽略 */ }
                    }
                }
            }

            // L5: 自愈式居中检查(每 2s 一次)——不管之前因为什么原因偏了
            // (用户滚完宽限期已过、内核滚动怪癖、旋转屏幕等),发现偏移超阈值就拉回正中,
            // 保证"歌词卡住不动,刷新才恢复"这类问题自愈
            if (lyricsModalOpen() && idx >= 0 && Date.now() >= lyricsUserScrollUntil
                && Date.now() - lyricsLastRecenter > 2000 && lyricsLineEls && lyricsLineEls[idx]) {
                const lbody = document.getElementById('lyrics-body');
                const el = lyricsLineEls[idx];
                const ideal = el.offsetTop - (lbody.clientHeight - el.offsetHeight) / 2;
                if (Math.abs(lbody.scrollTop - ideal) > 40) {
                    lyricsLastRecenter = Date.now();
                    lbody.scrollTop = ideal;
                }
            }
        }

        // 用户手动滚动后的宽限期:4 秒内自动居中让位,之后下一句自动恢复
        let lyricsUserScrollUntil = 0;
        let lyricsLastRecenter = 0;

        function highlightLyricLine(idx) {
            if (!lyricsModalOpen() || !lyricsLineEls) return;
            const body = document.getElementById('lyrics-body');
            lyricsLineEls.forEach((el, i) => {
                el.classList.toggle('active', i === idx);
                el.classList.toggle('near', idx >= 0 && Math.abs(i - idx) === 1);
            });
            // L5: 当前行垂直居中。直接赋值 scrollTop,平滑动画交给 CSS
            // scroll-behavior(连续调 scrollTo smooth 在 WebKit 上会被中断且静默失败,
            // 这是移动端偶发"歌词不滚动了"的元凶)
            if (idx >= 0 && lyricsLineEls[idx] && Date.now() >= lyricsUserScrollUntil) {
                const el = lyricsLineEls[idx];
                body.scrollTop = el.offsetTop - (body.clientHeight - el.offsetHeight) / 2;
            }
        }

        function setAmbientLyric(text) {
            const el = document.getElementById('ambient-lyric');
            if (!el || el.textContent === text) return;
            el.textContent = text;
            el.title = text ? '点击展开完整歌词' : '';
        }

        // L2: 暂停时环境歌词行整体调暗(冻结态的视觉表达)
        function setAmbientDim(dim) {
            const el = document.getElementById('ambient-lyric');
            if (el) el.classList.toggle('lyric-dim', dim);
        }

        // ---- 轮询钩子:检测切歌,喂入新歌信息 ----
        function onNowPlayingForLyrics(np) {
            if (!np || !np.song || !np.played_at) return;
            const id = np.song.id || (`${np.song.artist}|${np.song.title}`);
            if (lyricsSong && lyricsSong.id === id) return; // 同一首歌,不动

            lyricsSong = {
                id: id,
                title: (np.song.title || '').trim() || '未知曲目',
                artist: (np.song.artist || '').trim() || '未知歌手',
                playedAt: np.played_at,
                duration: np.duration || 0,
                isLive: !!(np.is_live || np.streamer),
                embedded: (np.song.lyrics || '').trim()
            };
            lyricsActiveIdx = -1;
            setAmbientLyric('');
            updateLyricsHeader();
            if (lyricsModalOpen()) buildLyricsPanel();
            loadLyricsForCurrentSong();
        }

        // 切台时由 selectStation 调用:旧频道歌词全部作废
        function resetLyricsState() {
            lyricsSong = null;
            lyricsData = null;
            lyricsActiveIdx = -1;
            lyricsLineEls = null;
            lyricsFetchGen++;
            lockscreenLyric = '';
            setAmbientLyric('');
            updateAmbientClickable();
            updateLyricsHeader();
            updateLyricsBg(); // 弹窗开着时切台,背景同步换封面
            if (lyricsModalOpen()) buildLyricsPanel();
        }

        // L1 启动:常驻渲染循环(时钟由 /api/raw-nowplaying 的 server_time 自动校准)
        let lyricsTickTimer = setInterval(renderLyricsTick, 250);
        updateLyricsHeader();

        // L5: 用户手动滚动歌词 → 4 秒内暂停自动居中(滚轮 + 触屏都覆盖)
        {
            const lb = document.getElementById('lyrics-body');
            ['wheel', 'touchstart'].forEach(ev =>
                lb.addEventListener(ev, () => { lyricsUserScrollUntil = Date.now() + 4000; }, { passive: true }));
        }
