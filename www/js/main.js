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
            if (!np || !np.duration || np.streamer) return; // DJ 直播无固定时长,退回纯轮询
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
        let lastKnownAzuraCastTotal = 0;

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
                if (!s.isRandomFM) return;
                const c = randomFMCountsByStation[s.id] || 0;
                const badge = document.getElementById(`badge-${s.id}`);
                if (badge && badge.textContent !== String(c)) {
                    badge.textContent = String(c);
                }
            });
            const curSt = stationList.find(s => s.id === currentStationId);
            if (curSt && curSt.isRandomFM) {
                const curCnt = randomFMCountsByStation[curSt.id] || 0;
                const metricCurrent = document.getElementById('metric-current');
                if (metricCurrent && metricCurrent.textContent !== String(curCnt)) {
                    metricCurrent.textContent = curCnt;
                }
            }
            // 立即叠加漫游总人数到全站总听众
            const metricTotal = document.getElementById('metric-total');
            if (metricTotal) {
                const newTotal = lastKnownAzuraCastTotal + latestRandomFMCount;
                if (metricTotal.textContent !== String(newTotal)) {
                    metricTotal.textContent = newTotal;
                }
            }
            if (typeof refreshVSStatus === 'function') refreshVSStatus();
        };

        async function fetchRadioMetrics() {
            if (!currentStationId) return;

            try {
                // 并行拉取 AzuraCast 状态 与 随心漫游活跃听众池
                const [npRes, rfmRes] = await Promise.allSettled([
                    fetch(`${radioBaseUrl}/api/nowplaying`),
                    fetch(`${radioBaseUrl}/api/random-heartbeat`)
                ]);

                if (rfmRes.status === 'fulfilled') {
                    try {
                        const rfmData = await rfmRes.value.json();
                        if (rfmData && typeof rfmData.count === 'number') {
                            latestRandomFMCount = rfmData.count;
                        }
                        if (rfmData && rfmData.counts && typeof rfmData.counts === 'object') {
                            randomFMCountsByStation = rfmData.counts;
                        } else if (rfmData && typeof rfmData.count === 'number') {
                            randomFMCountsByStation = { random_fm: rfmData.count };
                        }
                    } catch (e) {}
                }

                if (npRes.status !== 'fulfilled') return;
                const data = await npRes.value.json();

                const activeStationObj = stationList.find(s => s.id === currentStationId);
                const isCurRandom = !!(activeStationObj && activeStationObj.isRandomFM);
                let currentChannelListeners = isCurRandom ? (randomFMCountsByStation[currentStationId] || 0) : 0;
                let azuraTotal = 0;

                data.forEach(apiStation => {
                    const listenersCount = apiStation.listeners.total;
                    azuraTotal += listenersCount;
                    const matchedStation = stationList.find(s => {
                        if (s.isRandomFM) return false; // 漫游电台不参与 AzuraCast 频道匹配
                        const apiListenUrl = apiStation.station.listen_url ? decodeURIComponent(apiStation.station.listen_url) : '';

                        // 兼容获取该频道所有的水管地址
                        const streamObj = s.streamPath || {};
                        const paths = Object.values(streamObj).filter(p => !!p);

                        // 只要 API 傳來的地址包含其中任何一個，就認定是這個頻道
                        return paths.some(path => {
                            const localPath = decodeURIComponent(path);
                            return (localPath && apiListenUrl.includes(localPath)) || (path && path.includes(apiStation.station.shortcode));
                        });
                    });

                    if (matchedStation) {
                        // 1. 成功连线！给右侧列表徽章赋值 (P6: 值没变就不碰 DOM)
                        const badgeEl = document.getElementById(`badge-${matchedStation.id}`);
                        if (badgeEl && badgeEl.textContent !== String(listenersCount)) {
                            badgeEl.textContent = listenersCount;
                        }

                        // 2. 如果这恰好是当前正在听的频道 (排除漫游电台)
                        if (matchedStation.id === currentStationId && !isCurRandom) {
                            currentChannelListeners = listenersCount;
                            // T6: 喂给封面进度环与下一首悬浮条
                            lastNowPlaying = apiStation.now_playing;
                            lastPlayingNext = apiStation.playing_next || null;

                            // 更新主屏幕的歌名和歌手 (P6: 歌没变就不重复写 DOM)
                            const titleEl = document.getElementById('current-title');
                            const artistEl = document.getElementById('current-artist');
                            const songTitle = apiStation.now_playing.song.title;
                            const songArtist = apiStation.now_playing.song.artist;

                            if (titleEl.textContent !== songTitle) {
                                titleEl.textContent = songTitle;
                                // 鼠标悬停显示原生黑底白字气泡
                                titleEl.title = songTitle;
                            }

                            if (artistEl.textContent !== songArtist) {
                                artistEl.textContent = songArtist;
                                artistEl.title = songArtist;
                            }

                            // 同步到系统锁屏 / 媒体中心 (Media Session)
                            updateMediaSession({
                                station: matchedStation,
                                song: apiStation.now_playing.song
                            });

                            // T9: 换歌预判调度 —— 新歌出现时重置补拉计数,并按精确换歌时刻挂定时器;
                            // 拉早/拉重由下游 song.id 去重兜底,零副作用
                            const npSid = apiStation.now_playing.song.id;
                            if (npSid !== lastScheduledSongId) {
                                lastScheduledSongId = npSid;
                                fetchOnSongChange.retries = 0;
                            }
                            scheduleSongChangeFetch(apiStation.now_playing);

                            // L1: 喂给同步歌词引擎 (切歌检测 + played_at 时间基准)
                            onNowPlayingForLyrics(apiStation.now_playing);

                        }
                    }
                });

                lastKnownAzuraCastTotal = azuraTotal;
                const globalTotalListeners = lastKnownAzuraCastTotal + latestRandomFMCount;

                // 3. 点亮左上角的数据仪表盘 (P6: 值没变就不重复写)
                document.getElementById('metrics-bar').style.display = 'flex';
                const metricCurrent = document.getElementById('metric-current');
                const metricTotal = document.getElementById('metric-total');
                if (metricCurrent.textContent !== String(currentChannelListeners)) {
                    metricCurrent.textContent = currentChannelListeners;
                }
                if (metricTotal.textContent !== String(globalTotalListeners)) {
                    metricTotal.textContent = globalTotalListeners;
                }

                // 4. 所有漫游类电台徽章状态 (与其他电台完全一致显示各自人数)
                stationList.forEach(s => {
                    if (!s.isRandomFM) return;
                    const badge = document.getElementById(`badge-${s.id}`);
                    if (badge) {
                        const badgeText = String(randomFMCountsByStation[s.id] || 0);
                        if (badge.textContent !== badgeText) {
                            badge.textContent = badgeText;
                        }
                    }
                });

                // 5. 联动 VS Code 伪装皮肤底部状态栏
                if (typeof refreshVSStatus === 'function') {
                    refreshVSStatus();
                }

            } catch (error) {
                console.error("雷达连接失败，无法获取实时数据:", error);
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
