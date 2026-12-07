// ==========================================
// main.js — 胶水层:轮询/留言板/Toast/启动
// (由单文件重构拆出,代码未改动)
// ==========================================

        // ==========================================
        // 📡 API 数据雷达 (每 10 秒扫描一次全站数据)
        // ==========================================

        // D4: 轮询启动/停止统一封装 (P3: 间隔统一用 POLL_INTERVAL=10s)
        let songChangeTimer = null;        // T9: 换歌时刻预判定时器(歌词校准时钟计算)
        let lastScheduledSongId = null;    // T9: 已调度的歌曲 id(补拉计数按歌重置)

        function stopPolling() {
            clearInterval(apiInterval);
            apiInterval = null;
            clearTimeout(apiFirstTimer);
            apiFirstTimer = null;
        }

        // T9: 换歌预判调度 —— 到点立即拉 nowplaying,歌名/歌词/封面/进度环全部亚秒级刷新;
        // 重复拉取幂等(下游全部按 song.id 去重),拉早了/拉重了都无副作用
        function scheduleSongChangeFetch(np) {
            clearTimeout(songChangeTimer);
            songChangeTimer = null;
            if (!np || !np.duration) return;
            // 提前 0.5s 起拉;若时刻已过(该换未换 = API 缓存滞后),2s 退避重试而非 0ms 自旋
            const delayMs = Math.max(2000, ((np.played_at + np.duration) - lyricsNowSec()) * 1000 - 500);
            songChangeTimer = setTimeout(fetchOnSongChange, delayMs);
        }

        function fetchOnSongChange() {
            fetchRadioMetrics();
            // 补拉最多 2 次(间隔 2s):API 有秒级缓存,到点第一发可能还是旧歌
            fetchOnSongChange.retries = (fetchOnSongChange.retries || 0) + 1;
            if (fetchOnSongChange.retries <= 2) {
                songChangeTimer = setTimeout(fetchOnSongChange, 2000);
            }
        }
        function startPolling(firstDelay = 0) {
            stopPolling();
            if (firstDelay > 0) {
                apiFirstTimer = setTimeout(() => {
                    apiFirstTimer = null;
                    fetchRadioMetrics();
                }, firstDelay);
            } else {
                fetchRadioMetrics();
            }
            apiInterval = setInterval(fetchRadioMetrics, POLL_INTERVAL);
        }

        let latestRandomFMCount = 0;
        let randomFMCountsByStation = {};

        // 供随心漫游心跳返回时主动驱动 DOM 刷新 (起播/切歌即刻联动，0 秒无延迟，支持多漫游频道)
        window.updateMetricsWithRandomFM = function(payload) {
            if (typeof payload === 'number') {
                latestRandomFMCount = payload;
                if (currentStationId) randomFMCountsByStation[currentStationId] = payload;
            } else if (payload && typeof payload === 'object') {
                if (typeof payload.count === 'number') latestRandomFMCount = payload.count;
                if (payload.counts && typeof payload.counts === 'object') {
                    randomFMCountsByStation = payload.counts;
                }
            }
            stationList.forEach(s => {
                const c = randomFMCountsByStation[s.id] || 0;
                const badge = document.getElementById(`badge-${s.id}`);
                if (badge && badge.textContent !== String(c)) {
                    badge.textContent = String(c);
                }
            });
            const curSt = stationList.find(s => s.id === currentStationId);
            if (curSt) {
                const curCnt = randomFMCountsByStation[curSt.id] || 0;
                const metricCurrent = document.getElementById('metric-current');
                if (metricCurrent && metricCurrent.textContent !== String(curCnt)) {
                    metricCurrent.textContent = curCnt;
                }
            }
            // 立即叠加漫游总人数到全站总听众
            const metricTotal = document.getElementById('metric-total');
            if (metricTotal) {
                const newTotal = latestRandomFMCount;
                if (metricTotal.textContent !== String(newTotal)) {
                    metricTotal.textContent = newTotal;
                }
            }
            if (typeof refreshVSStatus === 'function') refreshVSStatus();
        };

        async function fetchRadioMetrics() {
            if (!currentStationId) return;
            const activeStationObj = stationList.find(s => s.id === currentStationId);

            try {
                const rawReqT0 = Date.now();
                const reqs = [fetch(`${radioBaseUrl}/api/random-heartbeat`, { cache: 'no-store' })];
                if (activeStationObj && activeStationObj.rawFolder) {
                    reqs.push(fetch(`${radioBaseUrl}/api/raw-nowplaying?id=${encodeURIComponent(activeStationObj.rawFolder)}&t=${Date.now()}`, { cache: 'no-store' }));
                }
                const [rfmRes, rawRes] = await Promise.allSettled(reqs);

                if (rfmRes && rfmRes.status === 'fulfilled') {
                    try {
                        const rfmData = await rfmRes.value.json();
                        if (rfmData && typeof rfmData.count === 'number') {
                            latestRandomFMCount = rfmData.count;
                        }
                        if (rfmData && rfmData.counts && typeof rfmData.counts === 'object') {
                            randomFMCountsByStation = rfmData.counts;
                        }
                    } catch (e) {}
                }

                stationList.forEach(s => {
                    const cnt = randomFMCountsByStation[s.id] || 0;
                    const badgeEl = document.getElementById(`badge-${s.id}`);
                    if (badgeEl && badgeEl.textContent !== String(cnt)) {
                        badgeEl.textContent = String(cnt);
                    }
                });

                const metricsBar = document.getElementById('metrics-bar');
                if (metricsBar) metricsBar.style.display = 'flex';
                const metricCurrent = document.getElementById('metric-current');
                const metricTotal = document.getElementById('metric-total');
                const curCnt = randomFMCountsByStation[currentStationId] || 0;
                if (metricCurrent && metricCurrent.textContent !== String(curCnt)) {
                    metricCurrent.textContent = curCnt;
                }
                if (metricTotal && metricTotal.textContent !== String(latestRandomFMCount)) {
                    metricTotal.textContent = latestRandomFMCount;
                }
                if (typeof refreshVSStatus === 'function') refreshVSStatus();

                if (rawRes && rawRes.status === 'fulfilled' && activeStationObj && activeStationObj.rawFolder) {
                    try {
                        const rawData = await rawRes.value.json();
                        const rawReqT1 = Date.now();
                        if (rawData && rawData.server_time && typeof lyricsUpdateClockFromServer === 'function') {
                            lyricsUpdateClockFromServer(rawData.server_time, rawReqT0, rawReqT1);
                        }
                        const np = rawData && rawData.now_playing;
                        if (np && np.song) {
                            if (typeof rawData.has_flac === 'boolean') activeStationObj.hasFlac = rawData.has_flac;
                            const hasActiveRawAudio = (typeof currentRawUrl !== 'undefined' && !!currentRawUrl);
                            if (hasActiveRawAudio) {
                                const curUrl = (typeof lastNowPlaying !== 'undefined' && lastNowPlaying && lastNowPlaying.url) ? lastNowPlaying.url : '';
                                const prevNextUrl = (typeof lastPlayingNext !== 'undefined' && lastPlayingNext && lastPlayingNext.url) ? lastPlayingNext.url : '';
                                const isServerFarAhead = (curUrl && np.url && np.url !== curUrl) && (
                                    (np.url !== prevNextUrl) || (Number(np.elapsed) > 30)
                                );
                                if (isServerFarAhead && typeof audio !== 'undefined' && audio && !audio.paused
                                    && typeof playRawStationTrack === 'function' && (typeof rawTrackLoading === 'undefined' || !rawTrackLoading)) {
                                    playRawStationTrack(true, activeStationObj.id, true);
                                    return;
                                }
                                if (curUrl && np.url && np.url !== curUrl) {
                                    lastPlayingNext = np;
                                } else {
                                    lastPlayingNext = rawData.playing_next || null;
                                }
                                return;
                            }
                            lastPlayingNext = rawData.playing_next || null;
                            lastNowPlaying = np;
                            const titleEl = document.getElementById('current-title');
                            const artistEl = document.getElementById('current-artist');
                            if (titleEl && titleEl.textContent !== np.song.title) {
                                titleEl.textContent = np.song.title;
                                titleEl.title = np.song.title;
                            }
                            const artistTxt = np.song.artist || activeStationObj.artist;
                            if (artistEl && artistEl.textContent !== artistTxt) {
                                artistEl.textContent = artistTxt;
                                artistEl.title = artistTxt;
                            }
                            updateMediaSession({ station: activeStationObj, song: np.song });
                            if (typeof rawData.has_flac === 'boolean') activeStationObj.hasFlac = rawData.has_flac;
                            const badge = document.getElementById('quality-badge');
                            if (badge && np.format) {
                                const fmt = String(np.format).toUpperCase();
                                badge.style.opacity = '1';
                                badge.style.pointerEvents = 'none';
                                badge.innerText = fmt;
                                badge.className = `quality-badge quality-${fmt === 'FLAC' ? 'flac' : ((fmt === 'M4A' || fmt === 'AAC') ? 'm4a' : 'mp3')}`;
                            }
                            if (typeof onNowPlayingForLyrics === 'function') {
                                onNowPlayingForLyrics(np);
                            }
                        }
                    } catch (e) {}
                }
            } catch (error) {
                console.log('Metrics polling error:', error);
            }
        }

        // (切台后的延迟拉取已并入 selectStation 本体,原猴子补丁 wrapper 已移除)
        // Artalk 留言板 (P4: 懒加载，首次打开弹窗才从本地同源 /comment-api/dist/ 加载，避免阻塞首页且前后端版本永久一致)
        let artalkInstance = null;
        let artalkLoading = false;
        function ensureArtalk(cb) {
            if (artalkInstance) return cb();
            if (artalkLoading) return;
            artalkLoading = true;

            const css = document.createElement('link');
            css.rel = 'stylesheet';
            css.href = `${commentBaseUrl}/dist/Artalk.css`;
            document.head.appendChild(css);

            const js = document.createElement('script');
            js.src = `${commentBaseUrl}/dist/Artalk.js`;
            js.onload = () => {
                artalkLoading = false;
                try {
                    artalkInstance = Artalk.init({
                        el: '#Comments',
                        pageKey: 'radio_main_page',
                        pageTitle: 'Hi-Res | 音乐电台留言板',
                        server: commentBaseUrl,
                        site: 'LHHD.SPACE',
                        darkMode: true
                    });
                } catch (e) {
                    console.error('Artalk 初始化失败:', e);
                }
                cb();
            };
            js.onerror = () => {
                artalkLoading = false;
                console.error('Artalk 加载失败 (仅留言板不可用，不影响播放)');
                cb();
            };
            document.head.appendChild(js);
        }

        // 2. 控制留言板弹窗的开关 
        function toggleCommentsModal(e) {
            if (e) e.preventDefault(); // 阻止 a 标签默认跳转
            const modal = document.getElementById('comments-modal');

            const isOpening = modal.classList.toggle('show');

            if (isOpening) {
                ensureArtalk(() => {
                    if (artalkInstance) artalkInstance.reload();
                });
            }
        }

        // 点击遮罩层也能关闭弹窗
        function closeModalOnBgClick(e) {
            const modal = document.getElementById('comments-modal');
            modal.classList.remove('show');
        }

        // ==========================================
        // 🔔 智能通知系统 (Toast)
        // ==========================================
        function showToast(message) {
            const container = document.getElementById('toast-container');
            if (!container) return;

            container.innerHTML = '';

            const toast = document.createElement('div');
            toast.className = 'toast';
            toast.innerHTML = `<span>${message}</span>`;
            container.appendChild(toast);

            // 5秒后自动滑出销毁
            setTimeout(() => {
                if (toast.parentElement) {
                    toast.classList.add('fade-out');
                    setTimeout(() => toast.remove(), 300);
                }
            }, 5000);
        }

        // T3: 页面隐藏(切走/锁屏)时全量休眠——频谱、歌词循环、黑胶旋转全停,
        // 回到前台立即恢复。省电降温,也在内核不彻底暂停 rAF 时兜底
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                stopSpectrum();
                spectrumDecaying = false;
                clearInterval(lyricsTickTimer);
                lyricsTickTimer = null;
                deck.classList.add('is-hidden');
            } else {
                deck.classList.remove('is-hidden');
                if (lyricsTickTimer === null) {
                    renderLyricsTick(); // 先补一帧(位置按墙上时钟算,不会错拍)
                    lyricsTickTimer = setInterval(renderLyricsTick, 250);
                }
                if (isAudioCtxInitialized) {
                    if (audio.paused) startSpectrumDecay();
                    else startSpectrum();
                }
            }
        });

        // 全局键盘快捷键 (输入框内自动屏蔽)
        document.addEventListener('keydown', (e) => {
            const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
            if (tag === 'input' || tag === 'textarea' || (e.target && e.target.isContentEditable)) return;
            if (e.ctrlKey || e.metaKey || e.altKey) return;

            if (e.code === 'Space') {
                e.preventDefault();
                if (typeof togglePlay === 'function') togglePlay();
            } else if (e.key === 'm' || e.key === 'M') {
                if (typeof toggleMute === 'function') toggleMute();
            } else if (e.key === 'l' || e.key === 'L') {
                if (typeof toggleLyricsModal === 'function') toggleLyricsModal();
            } else if (e.key === 'Escape') {
                const commentsModal = document.getElementById('comments-modal');
                const lyricsModal = document.getElementById('lyrics-modal');
                if (commentsModal && commentsModal.classList.contains('show')) {
                    commentsModal.classList.remove('show');
                }
                if (lyricsModal && lyricsModal.classList.contains('show')) {
                    lyricsModal.classList.remove('show');
                }
            } else if (e.code === 'ArrowLeft') {
                if (typeof switchStationRelative === 'function') switchStationRelative(-1);
            } else if (e.code === 'ArrowRight') {
                if (typeof switchStationRelative === 'function') switchStationRelative(1);
            }
        });

        // 启动！
        init();
