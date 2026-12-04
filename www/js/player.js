// ==========================================
// player.js — 播放内核:状态机/无声预热/卡顿重试/自动降级/频谱/音量
// (由单文件重构拆出,代码未改动)
// ==========================================

        // ==========================================
        // ⚙️ 核心运行逻辑
        // ==========================================

        var radioBaseUrl = getRouteBase();
        var commentBaseUrl = `${radioBaseUrl}/comment-api`;

        // ==========================================
        // 🎲 随心漫游 (GD Studio API 动态电台) 通用多频道引擎
        // 支持 stations.js 中任意 isRandomFM: true, playlistId: '...' 频道自动继承
        // ==========================================
        const randomFMCacheMap = {};     // { [playlistId]: { tracks: [], date: '' } }
        const randomFMPoolPromises = {}; // { [playlistId]: Promise }
        const randomFMHistoryMap = {};   // { [stationId]: [trackId, ...] }
        const RANDOM_FM_HISTORY_MAX = 30;
        let randomFMLoading = false;
        let randomFMConsecutiveErrors = 0;
        const MAX_RANDOM_ERRORS = 4;
        let currentRandomTrack = null;
        let currentRandomUrl = '';
        let currentRandomQuality = 'FLAC';

        function getTodayDateStr() {
            const d = new Date();
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        }

        async function fetchRandomFMPool(playlistId = '3778678') {
            const pid = String(playlistId || '3778678');
            const todayStr = getTodayDateStr();
            const hit = randomFMCacheMap[pid];
            if (hit && hit.tracks.length > 0 && hit.date === todayStr) return hit.tracks;
            if (randomFMPoolPromises[pid]) return randomFMPoolPromises[pid];
            
            randomFMPoolPromises[pid] = (async () => {
                try {
                    const res = await fetch(`${radioBaseUrl}/gd-api/?types=playlist&id=${encodeURIComponent(pid)}`, {
                        signal: AbortSignal.timeout(8000)
                    });
                    const data = await res.json();
                    const tracks = data?.playlist?.tracks || [];
                    if (tracks.length > 0) {
                        randomFMCacheMap[pid] = { tracks, date: todayStr };
                    }
                } catch (e) {
                    console.error(`获取漫游曲库 (${pid}) 失败:`, e);
                } finally {
                    delete randomFMPoolPromises[pid];
                }
                return (randomFMCacheMap[pid] && randomFMCacheMap[pid].tracks) || [];
            })();
            return randomFMPoolPromises[pid];
        }

        function pickNextRandomTrack(pool, stationId = 'random_fm') {
            if (!pool || pool.length === 0) return null;
            const hist = randomFMHistoryMap[stationId] || (randomFMHistoryMap[stationId] = []);
            const candidates = pool.length > hist.length
                ? pool.filter(t => !hist.includes(t.id))
                : pool;
            const pickPool = candidates.length > 0 ? candidates : pool;
            const track = pickPool[Math.floor(Math.random() * pickPool.length)];
            if (track && track.id !== undefined) {
                hist.push(track.id);
                if (hist.length > RANDOM_FM_HISTORY_MAX) {
                    hist.shift();
                }
            }
            return track;
        }

        async function playRandomFMTrack(autoPlay = true, targetStationId = null) {
            if (randomFMLoading) return;
            const reqStationId = targetStationId || currentStationId;
            const reqStation = stationList.find(s => s.id === reqStationId);
            if (!reqStation || !reqStation.isRandomFM) return;
            const playlistId = reqStation.playlistId || '3778678';

            randomFMLoading = true;
            setPlayerState('buffering');

            try {
                const pool = await fetchRandomFMPool(playlistId);
                if (currentStationId !== reqStationId) return; // 拉取期间用户已切走
                if (!pool || pool.length === 0) {
                    randomFMConsecutiveErrors = 0;
                    showToast('⚠️ 漫游曲库加载失败，请稍后重试');
                    setPlayerState('standby');
                    return;
                }

                // 随机抽取一首本台最近未播的歌
                const track = pickNextRandomTrack(pool, reqStationId);
                currentRandomTrack = track;
                const trackId = track.id;
                const songTitle = track.name || `${reqStation.name}曲目`;
                const artistName = (track.ar || []).map(a => a.name).join(' / ') || '未知歌手';
                const albumPic = track.al?.picUrl ? track.al.picUrl.replace(/^http:/, 'https:') + '?param=500y500' : '';

                // 并行拉取：音频直链 + 歌词
                const [urlRes, lyricRes] = await Promise.allSettled([
                    fetch(`${radioBaseUrl}/gd-api/?types=url&id=${trackId}&source=netease`, { signal: AbortSignal.timeout(8000) }),
                    fetch(`${radioBaseUrl}/gd-api/?types=lyric&id=${trackId}&source=netease`, { signal: AbortSignal.timeout(8000) })
                ]);
                if (currentStationId !== reqStationId) return; // 解析期间用户已切走

                let audioUrl = '';
                let trackBr = 0;
                if (urlRes.status === 'fulfilled') {
                    try {
                        const urlData = await urlRes.value.json();
                        audioUrl = urlData?.url;
                        trackBr = Number(urlData?.br || 0);
                    } catch (e) {}
                }

                if (!audioUrl) {
                    randomFMConsecutiveErrors++;
                    if (randomFMConsecutiveErrors > MAX_RANDOM_ERRORS) {
                        randomFMConsecutiveErrors = 0;
                        showToast('⚠️ 漫游曲库连接异常，请检查网络或稍后重试');
                        setPlayerState('standby');
                        stopRandomFMHeartbeat(true);
                        return;
                    }
                    console.warn(`[漫游] 歌曲 ${songTitle} 无法获取播放直链，${600 * randomFMConsecutiveErrors}ms 后自动换下一首 (${randomFMConsecutiveErrors}/${MAX_RANDOM_ERRORS})...`);
                    await new Promise(r => setTimeout(r, 600 * randomFMConsecutiveErrors));
                    if (currentStationId !== reqStationId) {
                        randomFMLoading = false;
                        return;
                    }
                    randomFMLoading = false;
                    return playRandomFMTrack(autoPlay, reqStationId);
                }

                // 根据实际返回码率/后缀真实渲染音质标签
                currentRandomQuality = (trackBr >= 500 || /\.flac(\?|$)/i.test(audioUrl)) ? 'FLAC' : 'MP3';
                updateQualityBadgeUI(reqStation);

                let lrcText = '';
                if (lyricRes.status === 'fulfilled') {
                    try {
                        const lrcData = await lyricRes.value.json();
                        lrcText = lrcData?.lyric || '';
                    } catch (e) {}
                }

                // 1. 更新主界面歌名、歌手、封面（由 setSongArt 预加载完成后平滑淡入，防闪白）
                const titleEl = document.getElementById('current-title');
                const artistEl = document.getElementById('current-artist');
                if (titleEl) { titleEl.textContent = songTitle; titleEl.title = songTitle; }
                if (artistEl) { artistEl.textContent = artistName; artistEl.title = artistName; }

                const cover = document.getElementById('current-cover');
                if (cover) {
                    cover.style.animation = 'none';
                    void cover.offsetWidth;
                    cover.style.animation = '';
                }
                if (albumPic) {
                    setSongArt(albumPic, trackId);
                }

                // 2. 联动系统锁屏 / 媒体中心 (Media Session)
                updateMediaSession({
                    station: { name: reqStation.name, artist: reqStation.artist || 'GD Studio', coverUrl: reqStation.coverUrl },
                    song: { title: songTitle, artist: artistName, art: albumPic }
                });

                // 3. 联动歌词引擎
                if (typeof onNowPlayingForLyrics === 'function') {
                    onNowPlayingForLyrics({
                        song: { title: songTitle, artist: artistName, id: trackId, lyrics: lrcText },
                        played_at: Math.floor(Date.now() / 1000),
                        duration: Math.floor(track.dt / 1000) || 240
                    });
                }

                // 4. 设置音频播放
                currentRandomUrl = audioUrl;
                clearRandomFMPauseDisconnect();
                beginAudioSourceSwap();
                audio.src = audioUrl;
                audio.load();

                if (autoPlay) {
                    initWebAudio();
                    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
                    audio.play().then(() => {
                        if (currentStationId !== reqStationId) return;
                        randomFMConsecutiveErrors = 0;
                        clearRandomFMPauseDisconnect();
                        setPlayerState('onair');
                        startSpectrum();
                        startRandomFMHeartbeat();
                    }).catch(e => {
                        console.log('漫游自动播放被拦截 (需用户手势交互):', e);
                        setPlayerState('standby');
                    });
                }
            } catch (err) {
                console.error('漫游播放异常:', err);
                setPlayerState('standby');
            } finally {
                randomFMLoading = false;
            }
        }

        function skipRandomTrack(fromError = false) {
            const station = stationList.find(s => s.id === currentStationId);
            if (!station || !station.isRandomFM) return;
            if (!fromError) randomFMConsecutiveErrors = 0;
            clearRandomFMPauseDisconnect();
            randomFMLoading = false; // 解除锁，允许听众连续切歌
            resetLyricsState();
            playRandomFMTrack(true, station.id);
        }

        // ==========================================
        // 💓 随心漫游 活跃听众心跳引擎（多频道隔离）
        // ==========================================
        let randomFMHeartbeatTimer = null;
        let randomFMHeartbeatActive = false;
        let activeHeartbeatStation = null;
        let randomFMPauseDisconnectTimer = null;
        let lastReportedRandomCount = 0;

        function clearRandomFMPauseDisconnect() {
            if (randomFMPauseDisconnectTimer) {
                clearTimeout(randomFMPauseDisconnectTimer);
                randomFMPauseDisconnectTimer = null;
            }
        }

        function scheduleRandomFMPauseDisconnect() {
            if (!randomFMHeartbeatActive || randomFMLoading || audio.ended) return;
            clearRandomFMPauseDisconnect();
            // 仅非切歌导致的真实意外暂停（如拔耳机/蓝牙断开/来电打断）才在 4s 后平滑结单
            randomFMPauseDisconnectTimer = setTimeout(() => {
                randomFMPauseDisconnectTimer = null;
                if (audio.paused && !audio.ended && !randomFMLoading && randomFMHeartbeatActive) {
                    stopRandomFMHeartbeat(true);
                }
            }, 4000);
        }

        function getRandomClientId() {
            let cid = localStorage.getItem('random_fm_client_id');
            if (!cid) {
                cid = 'rfm_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
                localStorage.setItem('random_fm_client_id', cid);
            }
            return cid;
        }

        function sendRandomFMHeartbeat(action = 'heartbeat', overrideStation = null) {
            const curSt = overrideStation || stationList.find(s => s.id === currentStationId);
            if (action === 'heartbeat' && (!curSt || (!curSt.isRandomFM && !curSt.rawFolder) || audio.paused)) {
                return;
            }
            const cid = getRandomClientId();
            const stId = (curSt && curSt.id) || 'random_fm';
            const stName = (curSt && curSt.name) || '随心漫游';
            const rawSong = (typeof lastNowPlaying !== 'undefined' && lastNowPlaying && lastNowPlaying.song) ? lastNowPlaying.song : null;
            const songName = (curSt && curSt.isRandomFM)
                ? ((currentRandomTrack && currentRandomTrack.name) || `${stName}曲目`)
                : ((rawSong && rawSong.title) || `${stName}曲目`);
            const artistName = (curSt && curSt.isRandomFM)
                ? ((currentRandomTrack && currentRandomTrack.ar ? currentRandomTrack.ar.map(a => a.name).join(' / ') : '') || '未知歌手')
                : ((rawSong && rawSong.artist) || (curSt && curSt.artist) || '未知歌手');

            const payload = {
                client_id: cid,
                station_id: stId,
                station_name: stName,
                action: action,
                source: location.pathname.startsWith('/dev') ? 'dev' : 'pro',
                song: songName,
                artist: artistName,
                referer: (typeof getRouteBase === 'function' ? getRouteBase() : window.radioBaseUrl) || window.location.href
            };

            if (action === 'disconnect') {
                if (navigator.sendBeacon) {
                    navigator.sendBeacon(`${radioBaseUrl}/api/random-heartbeat`, JSON.stringify(payload));
                    return;
                }
            }

            fetch(`${radioBaseUrl}/api/random-heartbeat`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            }).then(r => r.json()).then(data => {
                if (data && typeof data.count === 'number') {
                    lastReportedRandomCount = data.count;
                    if (typeof updateMetricsWithRandomFM === 'function') {
                        updateMetricsWithRandomFM(data);
                    }
                }
            }).catch(() => {});
        }

        function startRandomFMHeartbeat() {
            const curSt = stationList.find(s => s.id === currentStationId);
            if (!curSt || (!curSt.isRandomFM && !curSt.rawFolder)) return;
            clearRandomFMPauseDisconnect();
            stopRandomFMHeartbeat(false);
            randomFMHeartbeatActive = true;
            activeHeartbeatStation = { id: curSt.id, name: curSt.name, isRandomFM: !!curSt.isRandomFM, rawFolder: curSt.rawFolder || '' };
            sendRandomFMHeartbeat('heartbeat', activeHeartbeatStation);
            randomFMHeartbeatTimer = setInterval(() => {
                sendRandomFMHeartbeat('heartbeat', activeHeartbeatStation);
            }, 25000); // 每 25 秒自动保活
        }

        function stopRandomFMHeartbeat(sendDisconnect = true) {
            clearRandomFMPauseDisconnect();
            if (randomFMHeartbeatTimer) {
                clearInterval(randomFMHeartbeatTimer);
                randomFMHeartbeatTimer = null;
            }
            const prevSt = activeHeartbeatStation;
            if (sendDisconnect && randomFMHeartbeatActive) {
                randomFMHeartbeatActive = false;
                activeHeartbeatStation = null;
                sendRandomFMHeartbeat('disconnect', prevSt);
            } else if (!sendDisconnect) {
                randomFMHeartbeatActive = false;
                activeHeartbeatStation = null;
            }
        }

        window.addEventListener('beforeunload', () => {
            if (randomFMHeartbeatActive) {
                stopRandomFMHeartbeat(true);
            }
        });

        // 可调参数
        const POLL_INTERVAL = 10000;  // P3: 全站数据轮询间隔 (毫秒)
        const BUFFER_DELAY = 2000;    // U4: 无声预缓冲时长 —— 起播后先静音播放 2 秒填满缓冲，再无缝出声（防首播/切台卡顿）
        const START_TIMEOUT = 8000;   // U3: 起播超时兜底：play() 8s 内没起播则回退 STANDBY
        const STALL_TIMEOUT = 2000;   // U3: 播放中卡顿兜底：waiting 后最多等 2 秒，超时则自动重试
        const MAX_STALL_RETRIES = 3;  // V2: 卡顿自动重试上限（超过后回退 STANDBY + 提示）
        const RETRY_DELAY = 600;      // V2: 每次自动重试前的短暂停顿 (毫秒)

        // 获取 DOM 元素 (统一缓存引用，避免热点路径反复 getElementById)
        const nativeAudioPlugin = (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.NativeAudio) || null;
        const isNativeAudio = !!nativeAudioPlugin;

        function createNativeAudioFacade(plugin) {
            const bus = document.createElement('div');
            const state = {
                src: '',
                preparedSrc: '',
                metaEmittedForSrc: '',
                paused: true,
                ended: false,
                currentTime: 0,
                pendingStartPos: 0,
                readyState: 0,
                duration: 0,
                volume: 0.5,
                muted: false
            };

            const emit = type => bus.dispatchEvent(new Event(type));

            if (typeof plugin.addListener === 'function') {
                plugin.addListener('stateChange', ev => {
                    if (!ev) return;
                    const s = ev.state;
                    if (s === 'playing') {
                        const wasPaused = state.paused;
                        state.paused = false;
                        state.ended = false;
                        state.readyState = 4;
                        if (wasPaused) emit('play');
                        emit('playing');
                        if (state.preparedSrc && state.metaEmittedForSrc !== state.preparedSrc) {
                            plugin.getState().then(st => {
                                if (st && st.duration > 0) state.duration = Number(st.duration) || 0;
                                if (state.metaEmittedForSrc !== state.preparedSrc) {
                                    state.metaEmittedForSrc = state.preparedSrc;
                                    emit('loadedmetadata');
                                }
                            }).catch(() => {});
                        }
                    } else if (s === 'waiting') {
                        state.readyState = 2;
                        emit('waiting');
                    } else if (s === 'paused') {
                        if (!state.paused) {
                            state.paused = true;
                            emit('pause');
                        }
                    } else if (s === 'ended') {
                        state.paused = true;
                        state.ended = true;
                        emit('ended');
                    }
                });

                plugin.addListener('timeUpdate', ev => {
                    if (!ev) return;
                    state.currentTime = Number(ev.currentTime) || 0;
                    state.duration = Number(ev.duration) || 0;
                    emit('timeupdate');
                });

                plugin.addListener('playbackError', () => {
                    state.paused = true;
                    emit('error');
                });

                plugin.addListener('remoteAction', ev => {
                    const act = ev && ev.action;
                    if (act === 'next') {
                        const cur = (typeof stationList !== 'undefined' && typeof currentStationId !== 'undefined')
                            ? stationList.find(s => s.id === currentStationId) : null;
                        if (cur && cur.isRandomFM && typeof skipRandomTrack === 'function') {
                            skipRandomTrack();
                        } else if (typeof switchStationRelative === 'function') {
                            switchStationRelative(1);
                        }
                    } else if (act === 'prev' && typeof switchStationRelative === 'function') {
                        switchStationRelative(-1);
                    }
                });

                plugin.addListener('trackTransition', ev => {
                    const nextUrl = (ev && ev.url) ? String(ev.url) : '';
                    if (nextUrl) {
                        state.src = nextUrl;
                        state.preparedSrc = nextUrl;
                        state.metaEmittedForSrc = nextUrl;
                        state.currentTime = 0;
                        state.duration = 0;
                        state.ended = false;
                        state.readyState = 4;
                    }
                    emit('tracktransition', { url: nextUrl });
                });
            }

            return {
                get src() { return state.src; },
                set src(v) {
                    state.src = v ? String(v) : '';
                    state.preparedSrc = '';
                    state.currentTime = 0;
                    state.pendingStartPos = 0;
                    state.readyState = 0;
                    state.duration = 0;
                    state.ended = false;
                },
                get paused() { return state.paused; },
                get ended() { return state.ended; },
                get pendingStartPos() { return state.pendingStartPos; },
                set pendingStartPos(v) { state.pendingStartPos = Math.max(0, Number(v) || 0); },
                get currentTime() { return state.currentTime; },
                set currentTime(v) {
                    const sec = Math.max(0, Number(v) || 0);
                    state.currentTime = sec;
                    plugin.seekTo({ position: sec }).catch(() => {});
                },
                get readyState() { return state.readyState; },
                get duration() { return state.duration; },
                get volume() { return state.volume; },
                set volume(v) {
                    state.volume = Math.max(0, Math.min(1, Number(v) || 0));
                    plugin.setVolume({ volume: state.muted ? 0 : state.volume }).catch(() => {});
                },
                get muted() { return state.muted; },
                set muted(v) {
                    state.muted = !!v;
                    plugin.setVolume({ volume: state.muted ? 0 : state.volume }).catch(() => {});
                },
                load() {},
                removeAttribute(attr) {
                    if (attr === 'src') {
                        state.src = '';
                        state.preparedSrc = '';
                        state.paused = true;
                        state.currentTime = 0;
                    state.pendingStartPos = 0;
                    state.readyState = 0;
                        state.duration = 0;
                        plugin.stop().catch(() => {});
                    }
                },
                play() {
                    if (!state.src) return Promise.reject(new Error('No audio src'));
                    state.paused = false;
                    state.ended = false;
                    emit('play');
                    if (state.preparedSrc === state.src) {
                        return plugin.resume();
                    }
                    state.preparedSrc = state.src;
                    const titleEl = document.getElementById('current-title');
                    const artistEl = document.getElementById('current-artist');
                    const cur = (typeof stationList !== 'undefined' && typeof currentStationId !== 'undefined')
                        ? stationList.find(s => s.id === currentStationId) : null;
                    const startPos = state.pendingStartPos || 0;
                    state.pendingStartPos = 0;
                    return plugin.playUrl({
                        url: state.src,
                        title: (titleEl && titleEl.innerText) || (cur && cur.name) || 'Hi-Res Radio',
                        artist: (artistEl && artistEl.innerText) || (cur && cur.artist) || '',
                        artworkUrl: (typeof currentDisplayArt !== 'undefined' && currentDisplayArt) || (cur && cur.coverUrl) || '',
                        autoPlay: true,
                        startPosition: startPos
                    });
                },
                pause() {
                    const wasPlaying = !state.paused;
                    state.paused = true;
                    if (wasPlaying) emit('pause');
                    return plugin.pause().catch(() => {});
                },
                addEventListener(type, fn, opts) {
                    bus.addEventListener(type, fn, opts);
                }
            };
        }

        const audio = isNativeAudio ? createNativeAudioFacade(nativeAudioPlugin) : document.getElementById('core-audio');
        const deck = document.getElementById('deck');
        const listContainer = document.getElementById('station-list-container');
        const iconPlay = document.getElementById('icon-play');
        const iconPause = document.getElementById('icon-pause');
        const statusText = document.getElementById('status-text');
        const volumeIcon = document.getElementById('volume-icon');
        const volumeSlider = document.getElementById('volume-slider');

        let currentStationId = null;
        let lastNowPlaying = null;    // T6: 当前曲目的进度数据(played_at/duration/streamer)
        let songArtSongId = null;     // T7: 已展示封面的歌曲 id(去重)
        let currentDisplayArt = '';   // T7: 当前主面板/锁屏正在展示的封面 URL
        let artReqGen = 0;            // T7: 换图请求代数(切歌后丢弃迟到的预载)

        // T7: 切歌时先回到频道默认封面，新歌图到达再替换
        function resetToStationCover() {
            const st = stationList.find(s => s.id === currentStationId);
            if (st && st.isRandomFM) return;
            songArtSongId = null;
            currentDisplayArt = '';
            artReqGen++;
            const cover = document.getElementById('current-cover');
            if (cover && st && st.coverUrl) {
                cover.style.backgroundImage = `url('${st.coverUrl}')`;
                cover.style.opacity = '1';
            }
            try { updateLyricsBg(); } catch (e) {}
        }

        // T7: 主面板/锁屏封面跟随歌曲(网易云专辑图,歌词链路顺带取得) —— 预载成功后淡入,失败保留频道封面
        function setSongArt(artUrl, songId) {
            if (!artUrl || songId === songArtSongId) return;
            songArtSongId = songId;
            const abs = artUrl.startsWith('http') ? artUrl : radioBaseUrl + artUrl;
            const gen = ++artReqGen;
            const img = new Image();
            img.onload = () => {
                if (gen !== artReqGen) return; // 已再次切歌,丢弃
                const cover = document.getElementById('current-cover');
                if (cover) {
                    cover.style.opacity = '0.35';
                    setTimeout(() => {
                        cover.style.backgroundImage = `url('${abs}')`;
                        cover.style.opacity = '1';
                    }, 180);
                }
                currentDisplayArt = abs;
                if (msInputs.station) { try { applyMediaMetadata(); } catch (e) { /* 忽略 */ } }
                try { updateLyricsBg(); } catch (e) { /* 弹窗背景联动,失败不影响 */ } // T7
            };
            img.onerror = () => { if (gen === artReqGen) resetToStationCover(); };
            img.src = abs;
        }
        let lastPlayingNext = null;   // T6: 下一首预告(playing_next)
        let playTimeoutTimer = null;   // U3: 起播超时定时器
        let stallTimeoutTimer = null;  // U3: 播放中卡顿兜底定时器
        let retryCount = 0;            // V2: 卡顿自动重试次数
        let retryTimer = null;         // V2: 自动重试延迟定时器
        let userPausedFlag = false;    // V2: 用户主动暂停意图（阻止自动重试抢跑）
        let volumeSaveTimer = null;    // P7: 音量 localStorage 写入防抖
        let spectrumRAF = null;        // P2: 频谱动画帧句柄
        let spectrumDecaying = false;  // P2.5: 频谱「回落动画」进行中
        let lastSpectrumData = null;   // P2.5: 上一帧频谱快照（回落动画的起点）
        let apiInterval = null;        // 全站数据轮询定时器
        let apiFirstTimer = null;      // 切台后首次拉取的延迟定时器

        // U4: 无声预缓冲引擎状态
        let switchingStation = false;  // load() 会触发一次「中转 pause」，此标记用于区分用户主动暂停与换源引发的暂停
        let switchingResetTimer = null;
        function beginAudioSourceSwap() {
            clearTimeout(switchingResetTimer);
            if (!audio.paused) {
                switchingStation = true;
                switchingResetTimer = setTimeout(() => {
                    switchingStation = false;
                    switchingResetTimer = null;
                }, 500);
            } else {
                switchingStation = false;
            }
        }
        let warmupMute = false;        // 是否处于无声预缓冲阶段（正在静音起播）
        let savedUserMuted = false;    // 进入无声预缓冲前，用户真实的元素静音状态
        let warmupTimer = null;        // 无声阶段结束（恢复音量）的定时器
        let warmupGen = 0;             // 预缓冲代数：用于作废被切台打断的旧 play() 回调

        // (流配置统一用 streamPath 字段,历史双字段兼容垫片已随王菲频道数据归一而移除)

        // D2: 播放器 UI 状态机 —— 统一管理「图标显示 + 状态文字 + is-buffering」
        // 注意: is-playing class 仍由 play/pause 监听单独管理（waiting 缓冲时必须保留红点）
        function setPlayerState(state) { // 'buffering' | 'onair' | 'standby'
            deck.classList.toggle('is-buffering', state === 'buffering');
            const showPause = state !== 'standby'; // buffering/onair 都显示暂停图标
            iconPlay.style.display = showPause ? 'none' : 'block';
            iconPause.style.display = showPause ? 'block' : 'none';
            statusText.innerText = state === 'buffering' ? 'LOADING' : state === 'onair' ? 'ON AIR' : 'STANDBY';
        }

        // U3: 起播/卡顿超时兜底 —— play() 卡死不 resolve，或 waiting 卡顿超时，都回退 STANDBY，避免永远 BUFFERING
        function clearPlayTimeout() {
            if (playTimeoutTimer) {
                clearTimeout(playTimeoutTimer);
                playTimeoutTimer = null;
            }
            // 统一清理：任何新的起播流程开始时，卡顿兜底定时器一并作废
            clearStallTimeout();
        }
        function schedulePlayTimeout() {
            clearPlayTimeout();
            playTimeoutTimer = setTimeout(() => {
                playTimeoutTimer = null;
                setPlayerState('standby');
                showToast('⚠️ 频道连接超时，请重试');
            }, START_TIMEOUT);
        }
        // 播放中卡顿兜底：waiting 后最多等 STALL_TIMEOUT，未恢复则自动重试
        function clearStallTimeout() {
            if (stallTimeoutTimer) {
                clearTimeout(stallTimeoutTimer);
                stallTimeoutTimer = null;
            }
        }
        function scheduleStallTimeout() {
            clearStallTimeout();
            const curSt = stationList.find(s => s.id === currentStationId);
            // 静态直链文件（数十 MB 的 Hi-Res FLAC/M4A）给予 15s 缓冲宽容窗口，避免 Range 定位超过 2s 被误杀重试
            const waitMs = (curSt && (curSt.isRandomFM || curSt.rawFolder)) ? 15000 : STALL_TIMEOUT;
            stallTimeoutTimer = setTimeout(() => {
                stallTimeoutTimer = null;
                // 兜底防护：此刻若实际已恢复（readyState 有足够数据），则不打扰
                if (audio.readyState >= 3) return;
                // V2: 卡顿不再直接停止播放 —— 先自动重试，重试耗尽才回退 STANDBY
                scheduleRetry('stall');
            }, waitMs);
        }

        // ==========================================
        // 🔁 V2: 卡顿自动重试引擎
        // 网络抖动导致 waiting 超时后，自动重新加载当前流地址并续播，
        // 保持 BUFFERING 状态（红点不灭、不弹窗、不打断），
        // 连续重试 MAX_STALL_RETRIES 次仍失败才回退 STANDBY + 提示。
        // ==========================================
        function clearRetryTimer() {
            if (retryTimer) {
                clearTimeout(retryTimer);
                retryTimer = null;
            }
        }
        function cancelRetries() {
            clearRetryTimer();
            retryCount = 0;
        }
        function scheduleRetry(reason) {
            if (userPausedFlag) return; // V2: 用户已暂停/切台，不自动重试
            stopSilentWarmup();         // V2: 若正处无声预缓冲中，先作废旧 play() 回调，避免双播放竞争
            if (retryCount >= MAX_STALL_RETRIES) {
                retryCount = 0;
                setPlayerState('standby');
                audio.pause(); // 触发 pause 监听，收尾卡住的流并让频谱回落
                showToast('⚠️ 网络不稳定，已停止播放，请稍后重试');
                return;
            }
            const station = stationList.find(s => s.id === currentStationId);
            if (!station) {
                retryCount = 0;
                return;
            }

            // 漫游频道专用续播重试：绝不调用 getStreamUrl()（会返回空导致跳歌），而是带进度重载当前歌
            if (station.rawFolder) {
                retryCount++;
                setPlayerState('buffering');
                clearRetryTimer();
                retryTimer = setTimeout(() => {
                    retryTimer = null;
                    switchingStation = false;
                    if (userPausedFlag) return;
                    playRawStationTrack(true, station.id);
                }, RETRY_DELAY);
                return;
            }

            if (station.isRandomFM) {
                if (!currentRandomUrl) {
                    retryCount = 0;
                    skipRandomTrack(true);
                    return;
                }
                const resumePos = (audio.currentTime && isFinite(audio.currentTime)) ? audio.currentTime : 0;
                retryCount++;
                console.log(`🔄 [漫游 ${reason}] 缓冲恢复重试 (${retryCount}/${MAX_STALL_RETRIES}) @ ${resumePos.toFixed(1)}s`);
                setPlayerState('buffering');

                clearRetryTimer();
                beginAudioSourceSwap();
                audio.src = currentRandomUrl;
                if (resumePos > 1) {
                    audio.addEventListener('loadedmetadata', () => {
                        try {
                            if (audio.duration > resumePos) audio.currentTime = resumePos;
                        } catch (e) {}
                    }, { once: true });
                }
                audio.load();

                retryTimer = setTimeout(() => {
                    retryTimer = null;
                    switchingStation = false;
                    if (userPausedFlag) return;
                    schedulePlayTimeout();
                    audio.play().catch(() => {});
                }, RETRY_DELAY);
                return;
            }

            // 非本地直出且非漫游的未知频道类型不再兜底
        }

        // ==========================================
        // 🔇 U4: 无声预缓冲引擎 —— 起播时先静音播放 2 秒，
        // 让流真正被消费、缓冲填满，再恢复声音无缝切入，
        // 避免首播/切台时缓冲未满导致的卡顿与破音
        // ==========================================
        function setWarmupMuted(muted) {
            // Web Audio 引擎就绪时用 GainNode 精准静音（不阻塞频谱数据通道）；
            // 引擎不可用时退化为元素级静音，双保险
            if (warmupGainNode) warmupGainNode.gain.value = muted ? 0 : 1;
            audio.muted = muted;
        }

        function clearWarmupTimer() {
            if (warmupTimer) {
                clearTimeout(warmupTimer);
                warmupTimer = null;
            }
        }

        // 结束无声预缓冲：恢复用户真实的静音状态，并作废旧 play() 回调
        function stopSilentWarmup() {
            if (!warmupMute && !warmupTimer) return;
            warmupGen++; // 作废旧预缓冲的 play() 回调，防止迟到回调误操作新状态
            warmupMute = false;
            clearWarmupTimer();
            setWarmupMuted(savedUserMuted);
        }

        // 启动无声预缓冲：立即静音起播让流真实流转，BUFFER_DELAY 后缓冲填满再恢复音量无缝出声
        function startSilentWarmup() {
            const gen = ++warmupGen;
            savedUserMuted = audio.muted;
            warmupMute = true;
            setWarmupMuted(true);

            // 起播超时兜底：play() 8s 内没真正出声则回退 STANDBY
            schedulePlayTimeout();

            audio.play()
                .then(() => {
                    if (gen !== warmupGen || !warmupMute) return; // 已被暂停/切台打断，忽略迟到回调
                    clearPlayTimeout();
                    // 无声预缓冲满 BUFFER_DELAY 后恢复音量，实现无缝出声
                    warmupTimer = setTimeout(() => {
                        warmupTimer = null;
                        warmupMute = false;
                        setWarmupMuted(savedUserMuted);
                        setPlayerState('onair');
                        startSpectrum();
                    }, BUFFER_DELAY);
                })
                .catch(e => {
                    if (gen !== warmupGen) return; // 旧流程的失败不再处理
                    console.log("无声预缓冲播放失败或被拦截:", e);
                    warmupMute = false;
                    clearWarmupTimer();
                    setWarmupMuted(savedUserMuted);
                    setPlayerState('standby');
                    clearPlayTimeout();
                });
        }


        // ==========================================
        // 🎛️ Web Audio API 频谱引擎
        // ==========================================
        let audioCtx, analyser, dataArray, canvasCtx, canvasEl;
        let warmupGainNode = null;  // U4: 无声预缓冲的静音闸门 (GainNode)
        let preampNode = null;
        let eqBandNodes = [];
        let widthLL = null, widthLR = null, widthRL = null, widthRR = null;
        let dspCompNode = null;
        let isAudioCtxInitialized = false;

        const EQ_BAND_FREQS = [100, 320, 1000, 3500, 9000];
        const EQ_PRESETS = {
            vinyl:  { gains: [5.5, -2.5, 0.5, 2.5, 4.0], width: 20 },
            harman: { gains: [4.5, -2.0, 0.0, 3.5, 3.0], width: 15 },
            vocal:  { gains: [-3.0, -2.0, 4.5, 5.0, 2.5], width: 10 },
            bass:   { gains: [8.0, -1.5, 0.0, 2.0, 3.0], width: 30 }
        };
        const EQ_STORAGE_KEY = 'radioEqStateV2';
        let eqState = (() => {
            try {
                const raw = localStorage.getItem(EQ_STORAGE_KEY);
                if (raw) {
                    const parsed = JSON.parse(raw);
                    if (parsed && Array.isArray(parsed.gains) && parsed.gains.length === 5) {
                        return {
                            enabled: !!parsed.enabled,
                            preset: parsed.preset || 'harman',
                            gains: parsed.gains.map(v => Math.max(-12, Math.min(12, Number(v) || 0))),
                            width: Math.max(0, Math.min(60, Number(parsed.width) || 0))
                        };
                    }
                }
            } catch (e) {}
            return { enabled: false, preset: 'harman', gains: [...EQ_PRESETS.harman.gains], width: EQ_PRESETS.harman.width };
        })();

        function saveEqState() {
            try { localStorage.setItem(EQ_STORAGE_KEY, JSON.stringify(eqState)); } catch (e) {}
        }

        function updateEqUI() {
            const btn = document.getElementById('eq-toggle-btn');
            if (btn) btn.classList.toggle('is-active', !!eqState.enabled);

            const sw = document.getElementById('eq-enable-switch');
            if (sw) sw.checked = !!eqState.enabled;

            const hint = document.getElementById('eq-status-hint');
            if (hint) {
                hint.textContent = eqState.enabled ? 'EQ 已开启' : '原声直通';
            }

            const bandsWrap = document.getElementById('eq-bands');
            if (bandsWrap) bandsWrap.classList.toggle('is-disabled', !eqState.enabled);

            document.querySelectorAll('.eq-preset-btn').forEach(b => {
                b.classList.toggle('active', b.dataset.preset === eqState.preset);
            });

            eqState.gains.forEach((g, idx) => {
                const slider = document.querySelector(`.eq-band-slider[data-band="${idx}"]`);
                const valEl = document.getElementById(`eq-val-${idx}`);
                if (slider) {
                    slider.value = g;
                    const pct = ((g + 12) / 24) * 100;
                    slider.style.background = `linear-gradient(to right, var(--accent) ${pct}%, rgba(255, 255, 255, 0.12) ${pct}%)`;
                }
                if (valEl) valEl.textContent = `${g > 0 ? '+' : ''}${g} dB`;
            });

            const wSlider = document.getElementById('eq-width-slider');
            const wVal = document.getElementById('eq-val-width');
            if (wSlider) {
                wSlider.value = eqState.width;
                const wpct = (eqState.width / 60) * 100;
                wSlider.style.background = `linear-gradient(to right, var(--accent) ${wpct}%, rgba(255, 255, 255, 0.12) ${wpct}%)`;
            }
            if (wVal) wVal.textContent = `${eqState.width}%`;
        }

        function applyEqSettings() {
            if (isNativeAudio && nativeAudioPlugin) {
                eqState.enabled = false;
                const eqBtn = document.getElementById('eq-toggle-btn');
                if (eqBtn) eqBtn.style.display = 'none';
                nativeAudioPlugin.setEq({
                    enabled: false,
                    gains: [0, 0, 0, 0, 0],
                    width: 0
                }).catch(() => {});
                return;
            }
            if (!isAudioCtxInitialized || !audioCtx || eqBandNodes.length !== 5) return;
            const now = audioCtx.currentTime;
            if (eqState.enabled) {
                const maxPos = Math.max(0, ...eqState.gains);
                const preampDb = -Math.min(5.5, maxPos * 0.55);
                if (preampNode) preampNode.gain.setTargetAtTime(Math.pow(10, preampDb / 20), now, 0.03);
                eqBandNodes.forEach((node, idx) => {
                    node.gain.setTargetAtTime(eqState.gains[idx] || 0, now, 0.03);
                });
                const w = (eqState.width || 0) / 100;
                const norm = 1 / (1 + 0.5 * w);
                if (widthLL) widthLL.gain.setTargetAtTime((1 + w) * norm, now, 0.03);
                if (widthRR) widthRR.gain.setTargetAtTime((1 + w) * norm, now, 0.03);
                if (widthLR) widthLR.gain.setTargetAtTime(-w * norm, now, 0.03);
                if (widthRL) widthRL.gain.setTargetAtTime(-w * norm, now, 0.03);
            } else {
                if (preampNode) preampNode.gain.setTargetAtTime(1, now, 0.03);
                eqBandNodes.forEach(node => node.gain.setTargetAtTime(0, now, 0.03));
                if (widthLL) widthLL.gain.setTargetAtTime(1, now, 0.03);
                if (widthRR) widthRR.gain.setTargetAtTime(1, now, 0.03);
                if (widthLR) widthLR.gain.setTargetAtTime(0, now, 0.03);
                if (widthRL) widthRL.gain.setTargetAtTime(0, now, 0.03);
            }
        }

        function toggleEqModal(e) {
            if (e) e.stopPropagation();
            updateEqUI();
            const modal = document.getElementById('eq-modal');
            if (modal) modal.classList.toggle('show');
        }

        function closeEqModal(e) {
            if (e && e.target !== e.currentTarget) return;
            const modal = document.getElementById('eq-modal');
            if (modal) modal.classList.remove('show');
        }

        function setEqEnabled(enabled) {
            eqState.enabled = !!enabled;
            saveEqState();
            updateEqUI();
            if (isNativeAudio) {
                applyEqSettings();
            } else if (eqState.enabled && !isAudioCtxInitialized && audio && !audio.paused) {
                initWebAudio();
            } else {
                applyEqSettings();
            }
        }

        function selectEqPreset(preset) {
            if (EQ_PRESETS[preset]) {
                eqState.preset = preset;
                eqState.gains = [...EQ_PRESETS[preset].gains];
                eqState.width = EQ_PRESETS[preset].width;
            } else {
                eqState.preset = 'custom';
            }
            if (!eqState.enabled) eqState.enabled = true;
            saveEqState();
            updateEqUI();
            if (isNativeAudio) {
                applyEqSettings();
            } else if (!isAudioCtxInitialized && audio && !audio.paused) {
                initWebAudio();
            } else {
                applyEqSettings();
            }
        }

        function onEqBandInput(idx, val) {
            const num = Math.max(-12, Math.min(12, parseFloat(val) || 0));
            eqState.gains[idx] = num;
            eqState.preset = 'custom';
            if (!eqState.enabled) eqState.enabled = true;
            saveEqState();
            updateEqUI();
            if (isNativeAudio) {
                applyEqSettings();
            } else if (!isAudioCtxInitialized && audio && !audio.paused) {
                initWebAudio();
            } else {
                applyEqSettings();
            }
        }

        function onEqWidthInput(val) {
            eqState.width = Math.max(0, Math.min(60, parseInt(val, 10) || 0));
            eqState.preset = 'custom';
            if (!eqState.enabled) eqState.enabled = true;
            saveEqState();
            updateEqUI();
            if (isNativeAudio) {
                applyEqSettings();
            } else if (!isAudioCtxInitialized && audio && !audio.paused) {
                initWebAudio();
            } else {
                applyEqSettings();
            }
        }

        function resetEqFlat() {
            eqState.preset = 'custom';
            eqState.gains = [0, 0, 0, 0, 0];
            eqState.width = 0;
            saveEqState();
            updateEqUI();
            applyEqSettings();
        }

        // T3: 画布 DPR —— 桌面封顶 2;触屏设备(手机)降到 1.5 省像素填充,
        // 频谱是 opacity 0.3 的氛围背景,肉眼无差,发热立竿见影
        // T3+: 窄屏判定(与 CSS 的 768px 断点一致) —— 手机不画频谱;
        // 不用触屏判定,避免误伤"带触屏的笔记本"
        const isNarrowScreen = window.matchMedia && window.matchMedia('(max-width: 768px)').matches;
        // T12: 伪装皮肤激活时,主界面的装饰循环(频谱/进度环)全部挂起,退出即恢复
        function vsSkinActive() {
            return document.body.classList.contains('vscode-skin');
        }

        // T12: 退出皮肤时恢复主界面装饰循环(频谱按播放态/进度环下一秒自然续上)
        function resumeMainLoops() {
            if (!isAudioCtxInitialized) return;
            // 关键:皮肤期间画布可能被 0×0 初始化(display:none 时 offsetWidth=0),
            // 或窗口缩放过——恢复前必须重算尺寸,否则频谱画进一张看不见的空画布
            syncCanvasSize();
            if (audio.paused) startSpectrumDecay();
            else startSpectrum();
        }
        const isTouchDevice = isNarrowScreen; // 兼容旧名:频谱/DPR 门控统一走窄屏标准
        function getCanvasDPR() {
            return Math.min(window.devicePixelRatio || 1, isNarrowScreen ? 1.5 : 2);
        }

        function initWebAudio() {
            if (isNativeAudio) return;
            // 仅在开启 EQ 或桌面端需要绘制频谱时才接入 AudioContext；否则保持 100% 原生直通
            const needSpectrum = !isTouchDevice && !vsSkinActive();
            if (!eqState.enabled && !needSpectrum) return;
            // 确保只初始化一次
            if (isAudioCtxInitialized) return;

            try {
                // 1. 启动引擎 (playback 模式增大音频缓冲，避免高码率 FLAC 微卡顿)
                const AudioContext = window.AudioContext || window.webkitAudioContext;
                audioCtx = new AudioContext({ latencyHint: 'playback' });
                analyser = audioCtx.createAnalyser();

                // 2. 管道连接：Audio -> Analyser -> Preamp -> 5段EQ -> M/S声场 -> 防削波限幅 -> 静音闸门 -> 喇叭
                const source = audioCtx.createMediaElementSource(audio);
                preampNode = audioCtx.createGain();
                preampNode.gain.value = 1;

                eqBandNodes = EQ_BAND_FREQS.map((freq, idx) => {
                    const f = audioCtx.createBiquadFilter();
                    f.type = idx === 0 ? 'lowshelf' : (idx === EQ_BAND_FREQS.length - 1 ? 'highshelf' : 'peaking');
                    f.frequency.value = freq;
                    if (f.type === 'peaking') f.Q.value = 0.75;
                    return f;
                });

                const splitter = audioCtx.createChannelSplitter(2);
                const merger = audioCtx.createChannelMerger(2);
                widthLL = audioCtx.createGain(); widthLL.gain.value = 1;
                widthLR = audioCtx.createGain(); widthLR.gain.value = 0;
                widthRL = audioCtx.createGain(); widthRL.gain.value = 0;
                widthRR = audioCtx.createGain(); widthRR.gain.value = 1;

                dspCompNode = audioCtx.createDynamicsCompressor();
                dspCompNode.threshold.value = -0.3;
                dspCompNode.knee.value = 0;
                dspCompNode.ratio.value = 12;
                dspCompNode.attack.value = 0.001;
                dspCompNode.release.value = 0.08;

                warmupGainNode = audioCtx.createGain();
                warmupGainNode.gain.value = 1;

                source.connect(analyser);
                analyser.connect(preampNode);
                let prevNode = preampNode;
                eqBandNodes.forEach(node => {
                    prevNode.connect(node);
                    prevNode = node;
                });

                prevNode.connect(splitter);
                splitter.connect(widthLL, 0);
                splitter.connect(widthRL, 0);
                splitter.connect(widthLR, 1);
                splitter.connect(widthRR, 1);
                widthLL.connect(merger, 0, 0);
                widthLR.connect(merger, 0, 0);
                widthRL.connect(merger, 0, 1);
                widthRR.connect(merger, 0, 1);

                merger.connect(dspCompNode);
                dspCompNode.connect(warmupGainNode);
                warmupGainNode.connect(audioCtx.destination);

                applyEqSettings();

                // 3. 配置引擎参数 (FFT: 256 是性能与视觉的黄金分割点)
                analyser.fftSize = 256;
                analyser.smoothingTimeConstant = 0.8; // 动画平滑度
                const bufferLength = analyser.frequencyBinCount;
                dataArray = new Uint8Array(bufferLength);

                // 4. 准备画笔
                canvasEl = document.getElementById('spectrum-canvas');
                // 解决 Canvas 高清屏模糊问题 (P1: DPR 封顶 2，避免 3x/4x 屏填充量爆炸)
                const dpr = getCanvasDPR();
                canvasEl.width = canvasEl.offsetWidth * dpr;
                canvasEl.height = canvasEl.offsetHeight * dpr;
                canvasCtx = canvasEl.getContext('2d');

                isAudioCtxInitialized = true;
                console.log("🎛️ 频谱引擎点火成功！");

                // 开始绘制循环
                startSpectrum();
            } catch (e) {
                console.error("🎛️ 频谱引擎启动失败 (可能是 CORS 跨域拦截):", e);
            }
        }

        // P2: 频谱动画帧循环 —— 暂停时彻底休眠，播放时由 play 事件重启
        // T3: 触屏设备默认不画频谱(纯装饰层,和播放/歌词零耦合)——省掉移动端最大的渲染热源;
        //     PC 全速 rAF,保持高刷屏上的顺滑流动感
        function startSpectrum() {
            if (isTouchDevice || vsSkinActive()) return;
            if (spectrumRAF !== null || !isAudioCtxInitialized) return;
            spectrumRAF = requestAnimationFrame(drawSpectrum);
        }

        function stopSpectrum() {
            if (spectrumRAF !== null) {
                cancelAnimationFrame(spectrumRAF);
                spectrumRAF = null;
            }
        }

        // P2.5: 暂停/换源时让频谱平滑「回落」而不是瞬间冻结
        // 先快照暂停瞬间的柱子高度，再开启回落循环（柱子逐帧衰减到基线后自动休眠清屏）
        function startSpectrumDecay() {
            if (isTouchDevice) return; // T3: 触屏设备不画频谱,回落动画同样跳过
            if (!isAudioCtxInitialized || !analyser) return;
            analyser.getByteFrequencyData(dataArray); // 快照暂停瞬间的数据
            if (!lastSpectrumData || lastSpectrumData.length !== dataArray.length) {
                lastSpectrumData = new Uint8Array(dataArray);
            } else {
                lastSpectrumData.set(dataArray);
            }
            spectrumDecaying = true;
            if (spectrumRAF === null) {
                spectrumRAF = requestAnimationFrame(drawSpectrum);
            }
        }

        function drawSpectrum() {
            spectrumRAF = null; // 本帧已消费

            // T12: 皮肤激活时彻底停摆——不取数据不画不续帧,退出由 toggleVSCodeSkin 重启
            if (vsSkinActive()) return;

            // 自愈:画布 0×0(display:none 期间初始化/缩放导致)→ 重算尺寸
            if (!canvasEl.width || !canvasEl.height) {
                syncCanvasSize();
                if (!canvasEl.width) { // 仍无效(理论上主界面可见时不会)则本帧放弃
                    spectrumRAF = requestAnimationFrame(drawSpectrum);
                    return;
                }
            }

            if (!canvasEl || !analyser) return;

            const width = canvasEl.width;
            const height = canvasEl.height;

            // P2.5: 没在播放 → 只做「回落动画」：柱子逐帧衰减到基线，
            // 落完后清屏并彻底休眠（不再瞬间冻结在当前高度）
            if (audio.paused) {
                if (!spectrumDecaying || !lastSpectrumData) return;
                let alive = 0;
                canvasCtx.clearRect(0, 0, width, height);
                canvasCtx.fillStyle = '#00ffcc';
                const decayCount = Math.min(115, lastSpectrumData.length);
                const decayWidth = (width / decayCount) - 1;
                let dx = 0;
                for (let i = 0; i < decayCount; i++) {
                    lastSpectrumData[i] = (lastSpectrumData[i] * 0.86) | 0; // 每帧按比例回落
                    if (lastSpectrumData[i] > 1) alive++;
                    const barHeight = (lastSpectrumData[i] / 255) * height;
                    canvasCtx.globalAlpha = 0.8 + (barHeight / height) * 0.2;
                    canvasCtx.fillRect(dx, height - barHeight, decayWidth, barHeight);
                    dx += decayWidth + 1;
                }
                if (alive > 0) {
                    spectrumRAF = requestAnimationFrame(drawSpectrum); // 继续回落
                } else {
                    spectrumDecaying = false;
                    canvasCtx.clearRect(0, 0, width, height); // 归零后清屏，彻底休眠
                }
                return;
            }

            // 播放中：取消回落状态，提取实时的音频频段数据
            spectrumDecaying = false;
            analyser.getByteFrequencyData(dataArray);

            // 保留一帧快照，供下次暂停时作回落动画起点
            if (!lastSpectrumData || lastSpectrumData.length !== dataArray.length) {
                lastSpectrumData = new Uint8Array(dataArray);
            } else {
                lastSpectrumData.set(dataArray);
            }

            // 清空画布
            canvasCtx.clearRect(0, 0, width, height);

            // 动态计算柱子的宽度 (保留原视觉: 115 根柱子)
            const barCount = 115;
            const barWidth = (width / barCount) - 1;
            let x = 0;

            // P1: fillStyle 是常量，移出循环只设置一次
            canvasCtx.fillStyle = '#00ffcc';

            for (let i = 0; i < barCount; i++) {
                // 将 0-255 的音频数据映射到画布高度
                const barHeight = (dataArray[i] / 255) * height;

                // 柱子越高越亮
                canvasCtx.globalAlpha = 0.8 + (barHeight / height) * 0.2;

                // 绘制 (x, y, 宽, 高)，Canvas 原点在左上，所以 Y 坐标要倒过来减
                canvasCtx.fillRect(x, height - barHeight, barWidth, barHeight);

                x += barWidth + 1; // 柱子间距 1px
            }

            // 续下一帧（仅播放中；暂停时走上面的回落分支，归零后不再续帧）
            spectrumRAF = requestAnimationFrame(drawSpectrum);
        }

        // P8: 窗口尺寸变化时同步频谱画布尺寸 (防抖到 rAF)
        let resizeRAF = null;
        function syncCanvasSize() {
            resizeRAF = null;
            if (!canvasEl) return;
            const dpr = getCanvasDPR();
            const w = Math.round(canvasEl.offsetWidth * dpr);
            const h = Math.round(canvasEl.offsetHeight * dpr);
            if (canvasEl.width !== w || canvasEl.height !== h) {
                canvasEl.width = w;
                canvasEl.height = h;
            }
        }
        window.addEventListener('resize', () => {
            if (resizeRAF !== null) return;
            resizeRAF = requestAnimationFrame(syncCanvasSize);
        });

        // 初始化
        function init() {
            // 恢复保存的音量
            audio.volume = savedVolume;
            updateEqUI();
            if (isNativeAudio) applyEqSettings();
            renderStationList();

            // 恢复上次收听的频道，若无则选中第一个
            const stationToLoad = savedStationId && stationList.find(s => s.id === savedStationId)
                ? savedStationId
                : stationList[0].id;
            selectStation(stationToLoad, false);

            // 恢复音量滑块位置和静音状态
            volumeSlider.value = savedVolume;
            changeVolume(savedVolume);

            // 如果之前是静音状态，恢复静音
            if (savedMuted) {
                toggleMute();
            }

            fetchRadioMetrics();
        }

        // 渲染右侧列表
        function renderStationList() {
            listContainer.innerHTML = stationList.map(station => {
                // 1. 智能侦测：检查这个频道有没有配置 flac 的水管
                const hasFlac = station.hasFlac !== undefined ? !!station.hasFlac : !['wow', 'jay', 'tyl', 'gta5', 'vc'].includes(station.id);

                // 2. 如果有，就生成发光徽章的 HTML；如果没有，就是空的
                const flacBadgeHtml = hasFlac ? `<span class="station-flac-badge">FLAC</span>` : '';

                // L6: 有效期内的新频道加 NEW 徽章
                const newBadgeHtml = isNewStation(station) ? `<span class="station-new-badge">NEW</span>` : '';

                return `
                <div class="station-item" id="item-${station.id}" onclick="selectStation('${station.id}', true)">
                    <div class="station-item-cover" style="background-image: url('${station.coverUrl}')"></div>
                    <div class="station-item-info" style="flex: 1;">
                        <h4>${station.name} ${flacBadgeHtml}${newBadgeHtml}</h4>
                        <p>${station.artist}</p>
                    </div>
                    <div style="display:inline-flex; align-items:center; gap:4px; background: rgba(0,0,0,0.3); padding: 4px 8px; border-radius: 12px; font-size: 11px; color: var(--accent);">
                        <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="opacity:0.8;" aria-hidden="true"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/></svg><span id="badge-${station.id}">0</span>
                    </div>
                </div>
            `}).join('');
        }

        function applyStationPlaceholderUI(station) {
            songArtSongId = null;
            currentDisplayArt = '';
            artReqGen++;
            const titleEl = document.getElementById('current-title');
            const artistEl = document.getElementById('current-artist');
            const cover = document.getElementById('current-cover');
            if (titleEl) { titleEl.innerText = station.name; titleEl.title = station.name; }
            if (artistEl) { artistEl.innerText = station.artist; artistEl.title = station.artist; }
            if (cover) {
                cover.style.opacity = '1';
                cover.style.backgroundImage = `url('${station.coverUrl}')`;
                // 换唱片仪式感:黑胶动画从 0° 重启,新封面正放落盘(暂停态即正向上)
                cover.style.animation = 'none';
                void cover.offsetWidth; // 强制 reflow,让旋转角度真正归零
                cover.style.animation = '';
            }
            updateMediaSession({ station });
        }

        // ==========================================
        // Raw FLAC Pseudo-Sync Engine
        // ==========================================
        let rawTrackLoading = false;
        let currentRawUrl = '';
        let preloadedNextRawUrl = '';
        let queuedNextRawData = null;
        let rawPreloadCtrl = null;
        let preloadedNextBlobUrl = '';
        let preloadedNextBlobFor = '';
        let activeRawBlobUrl = '';

        function revokeUnusedPreloadBlob() {
            if (preloadedNextBlobUrl) {
                try { URL.revokeObjectURL(preloadedNextBlobUrl); } catch (e) {}
                preloadedNextBlobUrl = '';
            }
            preloadedNextBlobFor = '';
        }

        function cancelRawPreload() {
            if (rawPreloadCtrl) {
                try { rawPreloadCtrl.abort(); } catch (e) {}
                rawPreloadCtrl = null;
            }
            preloadedNextRawUrl = '';
            revokeUnusedPreloadBlob();
            queuedNextRawData = null;
        }

        function revokeActiveRawBlob() {
            if (activeRawBlobUrl) {
                try { URL.revokeObjectURL(activeRawBlobUrl); } catch (e) {}
                activeRawBlobUrl = '';
            }
        }

        function applyRawTransitionUI(curSt, nx, nextFullUrl) {
            if (!curSt || !nx || !nx.song) return;
            const song = nx.song;
            const nowSec = (typeof lyricsNowSec === 'function') ? lyricsNowSec() : (Date.now() / 1000);
            const npObj = {
                played_at: nowSec,
                duration: Number(nx.duration) || 0,
                elapsed: 0,
                remaining: Number(nx.duration) || 0,
                url: nx.url,
                format: nx.format || (curSt.hasFlac ? 'FLAC' : 'MP3'),
                song: song
            };
            lastNowPlaying = npObj;
            lastPlayingNext = null;
            currentRawUrl = nextFullUrl;
            preloadedNextRawUrl = '';
            queuedNextRawData = null;

            const titleEl = document.getElementById('current-title');
            const artistEl = document.getElementById('current-artist');
            if (titleEl) { titleEl.innerText = song.title || curSt.name; titleEl.title = song.title || curSt.name; }
            if (artistEl) { artistEl.innerText = song.artist || curSt.artist; artistEl.title = song.artist || curSt.artist; }
            updateMediaSession(curSt, { title: song.title || curSt.name, artist: song.artist || curSt.artist });
            if (typeof onNowPlayingForLyrics === 'function') {
                onNowPlayingForLyrics(npObj);
            }
            sendRandomFMHeartbeat('heartbeat');
            if (typeof fetchRadioMetrics === 'function') {
                setTimeout(() => { fetchRadioMetrics(); }, 1500);
            }
        }

        function maybePreloadNextRawTrack() {
            const curSt = stationList.find(s => s.id === currentStationId);
            if (!curSt || !curSt.rawFolder || !lastPlayingNext || !lastPlayingNext.url) return;
            if (!audio.duration || !isFinite(audio.duration) || audio.duration <= 15) return;
            const rem = audio.duration - audio.currentTime;
            if (rem > 0 && rem <= 15) {
                const nextFullUrl = `${radioBaseUrl}${lastPlayingNext.url}`;
                if (preloadedNextRawUrl !== nextFullUrl) {
                    cancelRawPreload();
                    preloadedNextRawUrl = nextFullUrl;
                    if (isNativeAudio && nativeAudioPlugin && typeof nativeAudioPlugin.queueNextUrl === 'function') {
                        const nxSong = lastPlayingNext.song || {};
                        queuedNextRawData = { url: nextFullUrl, nextObj: lastPlayingNext, stationId: curSt.id };
                        nativeAudioPlugin.queueNextUrl({
                            url: nextFullUrl,
                            title: nxSong.title || curSt.name,
                            artist: nxSong.artist || curSt.artist || '',
                            artworkUrl: curSt.coverUrl || ''
                        }).catch(() => {});
                    } else {
                        const ctrl = new AbortController();
                        rawPreloadCtrl = ctrl;
                        fetch(nextFullUrl, { signal: ctrl.signal }).then(res => {
                            if (!res.ok) throw new Error('Preload HTTP ' + res.status);
                            return res.blob();
                        }).then(blob => {
                            if (ctrl.signal.aborted || preloadedNextRawUrl !== nextFullUrl) return;
                            revokeUnusedPreloadBlob();
                            preloadedNextBlobUrl = URL.createObjectURL(blob);
                            preloadedNextBlobFor = nextFullUrl;
                            if (rawPreloadCtrl === ctrl) rawPreloadCtrl = null;
                        }).catch(() => {
                            if (rawPreloadCtrl === ctrl) rawPreloadCtrl = null;
                        });
                    }
                }
            }
        }

        async function playRawStationTrack(autoPlay = true, targetStationId = null) {
            const reqStationId = targetStationId || currentStationId;
            const reqStation = stationList.find(s => s.id === reqStationId);
            if (!reqStation || !reqStation.rawFolder || rawTrackLoading) return;

            rawTrackLoading = true;
            try {
                const reqT0 = Date.now();
                const res = await fetch(`${radioBaseUrl}/api/raw-nowplaying?id=${encodeURIComponent(reqStation.rawFolder)}&t=${Date.now()}`, {
                    cache: 'no-store',
                    signal: AbortSignal.timeout(8000)
                });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const data = await res.json();
                const reqT1 = Date.now();
                if (data && data.server_time && typeof lyricsUpdateClockFromServer === 'function') {
                    lyricsUpdateClockFromServer(data.server_time, reqT0, reqT1);
                }
                if (currentStationId !== reqStationId) return;

                const np = data && data.now_playing;
                if (!np || !np.url) throw new Error('Empty raw nowplaying');

                const song = np.song || {};
                const titleEl = document.getElementById('current-title');
                const artistEl = document.getElementById('current-artist');
                if (titleEl) titleEl.innerText = song.title || reqStation.name;
                if (artistEl) artistEl.innerText = song.artist || reqStation.artist;

                lastNowPlaying = np;
                lastPlayingNext = data.playing_next || null;
                updateMediaSession(reqStation, { title: song.title || reqStation.name, artist: song.artist || reqStation.artist });

                const badge = document.getElementById('quality-badge');
                if (badge) {
                    const fmt = (np.format || 'FLAC').toUpperCase();
                    badge.style.opacity = '1';
                    badge.style.pointerEvents = 'none';
                    badge.innerText = fmt;
                    badge.className = `quality-badge quality-${fmt === 'FLAC' ? 'flac' : 'mp3'}`;
                }

                if (typeof onNowPlayingForLyrics === 'function') {
                    onNowPlayingForLyrics(np);
                }

                const fullUrl = `${radioBaseUrl}${np.url}`;
                const srvNow = Number(data && data.server_time) || (Date.now() / 1000);
                const seekOffset = Math.max(0, srvNow - (Number(np.played_at) || srvNow));
                currentRawUrl = fullUrl;
                preloadedNextRawUrl = '';
                queuedNextRawData = null;

                cancelRawPreload();
                revokeActiveRawBlob();
                beginAudioSourceSwap();
                audio.src = fullUrl;
                const initDur = Number(np.duration) || 0;
                const validSeek = (seekOffset > 4 && (!initDur || seekOffset < initDur - 3)) ? seekOffset : 0;
                if (isNativeAudio) {
                    audio.pendingStartPos = validSeek;
                } else {
                    audio.addEventListener('loadedmetadata', () => {
                        try {
                            const dur = audio.duration || initDur;
                            if (validSeek > 4 && dur && validSeek < dur - 3) {
                                audio.currentTime = validSeek;
                            }
                        } catch (e) {}
                    }, { once: true });
                }
                audio.load();

                if (autoPlay) {
                    initWebAudio();
                    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
                    audio.play().then(() => {
                        setPlayerState('onair');
                        startSpectrum();
                        startRandomFMHeartbeat();
                    }).catch(() => {
                        setPlayerState('standby');
                    });
                } else {
                    setPlayerState('standby');
                }
            } catch (err) {
                console.warn('[RawRadio] load error:', err);
                setPlayerState('standby');
            } finally {
                rawTrackLoading = false;
            }
        }

        // 选择频道
        function selectStation(id, autoPlay = true, forceReload = false) {
            const station = stationList.find(s => s.id === id);
            if (!station) return;
            if (!forceReload && currentStationId === id && autoPlay && !audio.paused) return;

            const toastContainer = document.getElementById('toast-container');
            if (toastContainer) {
                toastContainer.innerHTML = '';
            }

            // 控制随心漫游切歌按钮显隐
            const skipBtn = document.getElementById('skip-btn');
            if (skipBtn) skipBtn.style.display = station.isRandomFM ? 'inline-flex' : 'none';

            updateQualityBadgeUI(station);

            // 漫游电台专用切台分支
            if (station.isRandomFM) {
                const isSameStation = currentStationId === id;
                if (!isSameStation) {
                    stopRandomFMHeartbeat(true);
                    currentRandomUrl = '';
                    randomFMLoading = false;
                    beginAudioSourceSwap();
                    audio.pause();
                }
                currentStationId = id;
                localStorage.setItem('radioStationId', id);
                document.querySelectorAll('.station-item').forEach(el => el.classList.remove('active'));
                const el = document.getElementById(`item-${id}`);
                if (el) el.classList.add('active');

                stopSilentWarmup();
                clearPlayTimeout();
                cancelRetries();
                randomFMConsecutiveErrors = 0;
                userPausedFlag = false;
                lastNowPlaying = lastPlayingNext = null;

                if (!isSameStation) {
                    applyStationPlaceholderUI(station);
                    resetLyricsState();
                    updateCoverProgress();
                }
                applyStationTheme(station);

                if (!autoPlay) {
                    // 页面刷新或首次加载：仅初始化电台 UI 与停止/待机状态，同时保持 10s 全站人数轮询
                    if (isSameStation) applyStationPlaceholderUI(station);
                    setPlayerState('standby');
                    beginAudioSourceSwap();
                    audio.pause();
                    stopRandomFMHeartbeat(true);
                    startPolling(POLL_INTERVAL);
                    return;
                }

                startPolling(1000);
                if (!isSameStation || audio.paused) {
                    resetLyricsState();
                    setPlayerState('buffering');
                    playRandomFMTrack(true, station.id);
                }
                return;
            } else if (currentStationId !== id) {
                // 切到其他电台时，才停止旧电台心跳并清理当前漫游直链
                currentRandomUrl = '';
                stopRandomFMHeartbeat(true);
            }

            if (station.rawFolder) {
                const isSameStation = currentStationId === id;
                currentStationId = id;
                localStorage.setItem('radioStationId', id);
                document.querySelectorAll('.station-item').forEach(el => el.classList.remove('active'));
                const el = document.getElementById(`item-${id}`);
                if (el) el.classList.add('active');

                stopSilentWarmup();
                clearPlayTimeout();
                cancelRetries();
                userPausedFlag = false;
                if (!isSameStation) {
                    currentRawUrl = '';
                    cancelRawPreload();
                    applyStationPlaceholderUI(station);
                    resetLyricsState();
                    updateCoverProgress();
                }
                applyStationTheme(station);
                if (!autoPlay) {
                    currentRawUrl = '';
                    cancelRawPreload();
                    setPlayerState('standby');
                    beginAudioSourceSwap();
                    audio.pause();
                    startPolling(POLL_INTERVAL);
                    return;
                }
                startPolling(1000);
                if (forceReload || !isSameStation || audio.paused) {
                    resetLyricsState();
                    setPlayerState('buffering');
                    playRawStationTrack(true, station.id);
                }
                return;
            }

            // 频道级信息(歌名位/歌手位/封面/锁屏)只在真正切台时才写 ——
            // 点击当前正在听的频道,不应把轮询写入的真实歌名冲掉成频道名
            const isSameStation = currentStationId === id;
            if (!isSameStation) {
                applyStationPlaceholderUI(station);
            }

            // 更新列表选中状态
            document.querySelectorAll('.station-item').forEach(el => el.classList.remove('active'));
            document.getElementById(`item-${id}`).classList.add('active');

            // 4. 核心切台与播放逻辑 (D3: 合并原两个起播分支)
            if (!isSameStation) {
                currentStationId = id;
                localStorage.setItem('radioStationId', id); // 保存当前频道
                applyStationTheme(station); // T1: 环境光跟随频道封面主色
                // 不要立刻去请求！延迟 3 秒，等音频流连上服务器，且服务器更新了缓存后，再去拉取数据
                // (D4: 首次延迟拉取 + 每 10s 轮询统一由 startPolling 管理)
                startPolling(3000);
                // U4: load() 会在播放中触发一次「中转 pause」，先标记忽略它，避免打断随后的无声预缓冲
                beginAudioSourceSwap();
                cancelRetries(); // V2: 切台即作废旧频道的自动重试
                resetLyricsState(); // L1: 切台作废旧频道的歌词状态(新歌由下一次轮询喂入)
                lastNowPlaying = lastPlayingNext = null; // T6: 进度数据一并作废,防止空窗期拿旧台进度走表
                songArtSongId = null; currentDisplayArt = ''; // T7: 旧台歌图作废,封面/锁屏回到频道封面,新歌图到达再换
                updateCoverProgress(); // 立即清空旧频道的进度环与下一首提示 DOM，防止残留
                audio.load();
            }

            if (autoPlay) {
                initWebAudio();
                if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();

                // 点了当前正在播的频道 → 直接返回，避免重进 BUFFERING 卡死
                if (isSameStation && !audio.paused) return;

                // 清除旧定时器，防止快速连点/切台时旧定时器乱插队
                stopSilentWarmup(); // U4: 收尾进行中的无声预缓冲
                clearPlayTimeout();
                cancelRetries();        // V2: 新起播，清空旧的重试状态
                userPausedFlag = false; // V2: 用户要求播放

                // UI 瞬间进入缓冲状态
                setPlayerState('buffering');

                // U4: 无声预缓冲 —— 立即静音起播让流真实流转，2 秒后无缝出声（替代旧的「干等 2 秒再起播」）
                startSilentWarmup();
            } else if (!isSameStation) {
                // 新频道且不自动播放 → 暂停（等价原 else 分支）
                audio.pause();
            }
        }

        // 播放/暂停切换
        function togglePlay() {
            if (!currentStationId) selectStation(stationList[0].id, true);

            const station = stationList.find(s => s.id === currentStationId);
            if (station && station.isRandomFM) {
                if (audio.paused) {
                    randomFMConsecutiveErrors = 0;
                    initWebAudio();
                    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
                    startPolling(0);
                    if (!audio.src || audio.src === window.location.href) {
                        playRandomFMTrack(true);
                    } else {
                        audio.play().then(() => {
                            setPlayerState('onair');
                            startSpectrum();
                            startRandomFMHeartbeat();
                        }).catch(e => {
                            console.log('漫游播放被拦截:', e);
                            setPlayerState('standby');
                        });
                    }
                } else {
                    stopRandomFMHeartbeat(true);
                    audio.pause();
                    stopPolling();
                    setPlayerState('standby');
                }
                return;
            }

            if (audio.paused) {
                const station = stationList.find(s => s.id === currentStationId);
                if (station && station.rawFolder) {
                    initWebAudio();
                    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
                    setPlayerState('buffering');
                    playRawStationTrack(true, station.id);
                    return;
                }
                initWebAudio();
                if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();

                // 清除旧起播定时器，防止重复点击导致 play() 堆积
                stopSilentWarmup(); // U4: 收尾进行中的无声预缓冲
                clearPlayTimeout();
                cancelRetries();        // V2: 用户手动起播，作废旧重试
                userPausedFlag = false;

                // 👇 核心 UX 优化：点下播放的瞬间，立即给出视觉反馈
                setPlayerState('buffering');

                // U4: 无声预缓冲 —— 立即静音起播让流真实流转，2 秒后无缝出声
                startSilentWarmup();

                // 立即拉取数据并重启定时器 (D4: 统一封装)
                startPolling(0);
            } else {
                stopSilentWarmup(); // U4: 收尾进行中的无声预缓冲
                clearPlayTimeout();
                cancelRetries();       // V2: 用户暂停，取消自动重试
                stopRandomFMHeartbeat(true);
                userPausedFlag = true; // V2: 记录暂停意图
                audio.pause();
                // 暂停时立刻清除缓冲状态，恢复待机
                stopPolling();
                setPlayerState('standby');
            }
        }

        // 音量控制
        let previousVolume = 0.5; // 记忆静音前的音量
        let isMuted = false;

        // 正常拖动音量条 (P7: 使用顶部缓存的元素引用)
        function changeVolume(val) {
            val = parseFloat(val);
            audio.volume = val;
            volumeSlider.value = String(val); // T11: 任何来源的音量变化都同步主滑块位置(状态栏滑块/锁屏等)
            const icon = volumeIcon;

            // 👇 动态计算百分比并更新背景渐变
            const slider = volumeSlider;
            if (slider) {
                const percent = val * 100;
                slider.style.background = `linear-gradient(to right, var(--accent) ${percent}%, #333 ${percent}%)`;
            }

            // 如果在静音状态下拖动了音量条且大于0，自动解除静音
            if (val > 0 && isMuted) {
                isMuted = false;
                localStorage.setItem('radioMuted', 'false');
                icon.innerHTML = '<path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/>';
                icon.style.fill = '#8892b0';
            } else if (val === 0 && !isMuted) {
                // 如果手动把音量拖到了0，触发静音 UI
                isMuted = true;
                localStorage.setItem('radioMuted', 'true');
                icon.innerHTML = '<path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/>';
                icon.style.fill = 'var(--danger)';
            }

            // 只要不是被静音的状态，就时刻记录当前的音量 (P7: 200ms 防抖落盘)
            if (!isMuted) {
                previousVolume = val;
                clearTimeout(volumeSaveTimer);
                volumeSaveTimer = setTimeout(() => {
                    localStorage.setItem('radioVolume', previousVolume.toString());
                }, 200);
            }
        }

        // 点击喇叭一键静音/恢复
        function toggleMute() {
            const slider = volumeSlider;

            if (isMuted) {
                // 恢复音量 (使用 changeVolume 统一处理 UI)
                slider.value = previousVolume;
                changeVolume(previousVolume);
            } else {
                // 执行静音
                slider.value = 0;
                changeVolume(0);
            }
        }

        // 监听播放器状态更新 UI
        audio.addEventListener('play', () => {
            switchingStation = false;
            clearTimeout(switchingResetTimer);
            switchingResetTimer = null;
            clearRandomFMPauseDisconnect();
            deck.classList.add('is-playing'); // is-playing 专属管理：唱片转动 + 红点
            // U4: 无声预缓冲期间仍显示 BUFFERING，真正出声后才算 ON AIR
            setPlayerState(warmupMute ? 'buffering' : 'onair');
            if (!warmupMute) startSpectrum(); // U4: 无声阶段不点亮频谱，出声后再亮
            clearPlayTimeout();              // U3: 起播成功，撤掉超时兜底
            syncMediaSessionState();
        });

        audio.addEventListener('pause', () => {
            // U4: load() 触发的中转 pause（切台/换源/自动重试），不打断刚启动的无声预缓冲
            if (switchingStation) {
                switchingStation = false;
                clearTimeout(switchingResetTimer);
                switchingResetTimer = null;
                startSpectrumDecay();        // 换源/重试引发的中转暂停，先让频谱平滑回落
                return;
            }
            // 漫游歌曲自然播完（audio.ended）或切歌异步拉取中（randomFMLoading）不触发断开与待机，保持无缝连播会话
            const curStPause = stationList.find(s => s.id === currentStationId);
            if (curStPause && curStPause.isRandomFM && (audio.ended || randomFMLoading)) {
                startSpectrumDecay();
                return;
            }
            deck.classList.remove('is-playing');
            stopSilentWarmup();              // U4: 用户主动暂停：结束无声预缓冲并恢复静音状态
            scheduleRandomFMPauseDisconnect(); // 硬件/系统级打断暂停时 4s 后平滑结束漫游心跳（切歌连播不断）
            setPlayerState('standby');
            startSpectrumDecay();            // P2.5: 暂停时频谱平滑回落，而不是瞬间冻结
            cancelRetries();                 // V2: 用户主动暂停，取消进行中的自动重试
            userPausedFlag = true;           // V2: 记录暂停意图，阻止自动重试抢跑
            clearPlayTimeout();
            syncMediaSessionState();
        });

        // ==========================================
        // 🎛️ 狀態持久化系統 (音量、频道、音质)
        // ==========================================
        // 从浏览器缓存读取用户偏好
        let savedVolume = parseFloat(localStorage.getItem('radioVolume')) || 0.5;
        let savedMuted = localStorage.getItem('radioMuted') === 'true';
        let savedStationId = localStorage.getItem('radioStationId') || null;

        function toggleQuality() {}

        // T4: 音质徽章 UI(按频道水管与当前生效音质渲染;双水管才可点)
        function updateQualityBadgeUI(station) {
            const badge = document.getElementById('quality-badge');
            if (!badge) return;
            badge.style.opacity = '1';
            badge.style.pointerEvents = 'none';
            badge.style.cursor = 'default';
            if (station && station.isRandomFM) {
                badge.innerText = currentRandomQuality || 'FLAC';
                badge.className = `quality-badge quality-${(currentRandomQuality || 'FLAC').toLowerCase()}`;
                return;
            }
            const hasFlac = station && (station.hasFlac !== undefined ? !!station.hasFlac : !['wow', 'jay', 'tyl', 'gta5', 'vc'].includes(station.id));
            badge.innerText = hasFlac ? 'FLAC' : 'MP3';
            badge.className = `quality-badge quality-${hasFlac ? 'flac' : 'mp3'}`;
        }

        // T6: 封面进度环 + 下一首悬浮条(每秒一次,与歌词共用同一套延迟补偿时钟)
        function fmtTimecode(sec) {
            const s = Math.max(0, Math.floor(sec || 0));
            return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
        }

        function setTimecodePill(show, curSec, totalSec) {
            const el = document.getElementById('timecode-pill');
            const lp = document.getElementById('linear-progress');
            const lpCur = document.getElementById('lp-cur');
            const lpDur = document.getElementById('lp-dur');
            const lpFill = document.getElementById('lp-fill');

            if (!show || !totalSec || totalSec <= 0) {
                if (el) el.style.display = 'none';
                if (lp) lp.classList.remove('on');
                if (lpCur) lpCur.textContent = '00:00';
                if (lpDur) lpDur.textContent = '00:00';
                if (lpFill) lpFill.style.width = '0%';
                return;
            }
            const cur = Math.max(0, Math.min(curSec, totalSec));
            const curStr = fmtTimecode(cur);
            const durStr = fmtTimecode(totalSec);
            const text = `${curStr} / ${durStr}`;
            if (el) {
                if (el.textContent !== text) el.textContent = text;
                if (el.style.display === 'none') el.style.display = 'inline-block';
            }
            if (lp) lp.classList.add('on');
            if (lpCur && lpCur.textContent !== curStr) lpCur.textContent = curStr;
            if (lpDur && lpDur.textContent !== durStr) lpDur.textContent = durStr;
            if (lpFill) lpFill.style.width = `${((cur / totalSec) * 100).toFixed(2)}%`;
        }

        function updateCoverProgress() {
            if (vsSkinActive()) return; // 皮肤激活:主界面不可见,挂起进度环更新
            const svg = document.getElementById('cover-progress');
            const tip = document.getElementById('cover-tip');
            if (!svg) return;

            // 漫游电台专用进度计算
            const curSt = stationList.find(s => s.id === currentStationId);
            if (curSt && curSt.isRandomFM) {
                const show = !audio.paused && audio.duration > 0;
                svg.classList.toggle('on', !!show);
                setTimecodePill(show, audio.currentTime, audio.duration);
                if (show) {
                    const frac = Math.max(0, Math.min(1, audio.currentTime / audio.duration));
                    const C = 2 * Math.PI * 48;
                    const arc = svg.querySelector('.cp-arc');
                    if (arc) arc.style.strokeDashoffset = String(C * (1 - frac));
                }
                if (tip) {
                    if (show) {
                        const remSecs = Math.max(0, Math.round(audio.duration - audio.currentTime));
                        const mm = Math.floor(remSecs / 60), ss = String(remSecs % 60).padStart(2, '0');
                        const safeName = String(curSt.name || '随心漫游').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
                        tip.innerHTML = `<div class="tip-song"><b>${safeName}</b>点击下一首换歌</div><div class="tip-in">剩余约 ${mm}:${ss}</div>`;
                        tip.classList.add('has-next');
                    } else {
                        tip.innerHTML = '';
                        tip.classList.remove('has-next');
                    }
                }
                return;
            }

            const np = lastNowPlaying;
            const curPos = (audio && isFinite(audio.currentTime)) ? audio.currentTime : 0;
            const totalDur = (audio && audio.duration > 0 && isFinite(audio.duration)) ? audio.duration : (np ? Number(np.duration) || 0 : 0);
            // 加载中/暂停/无声预热/DJ 直播一律隐藏:停在半路的弧线不传达信息,反而像卡了
            const show = !!(np && totalDur > 0 && !np.streamer && !audio.paused && !warmupMute);
            svg.classList.toggle('on', !!show);
            setTimecodePill(show, show ? curPos : 0, totalDur);

            if (show) {
                const frac = Math.max(0, Math.min(1, curPos / totalDur));
                const C = 2 * Math.PI * 48;
                svg.querySelector('.cp-arc').style.strokeDashoffset = String(C * (1 - frac));
            }

            // 下一首悬浮条内容(显示与否由 CSS hover 控制,这里只负责数据)
            if (!tip) return;
            const nx = lastPlayingNext;
            if (show && nx && nx.song) {
                const secs = Math.max(0, Math.round(totalDur - curPos));
                const mm = Math.floor(secs / 60), ss = String(secs % 60).padStart(2, '0');
                const safeStr = s => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
                tip.innerHTML = `<div class="tip-song"><b>接下来</b>${safeStr(nx.song.title)} - ${safeStr(nx.song.artist)}</div>`
                    + `<div class="tip-in">约 ${mm}:${ss} 后开始</div>`;
                tip.classList.add('has-next');
            } else {
                tip.innerHTML = '';
                tip.classList.remove('has-next');
            }
        }
        setInterval(updateCoverProgress, 1000);

        // 遇到网络卡顿，缓冲区空了，正在拼命拉取数据
        audio.addEventListener('waiting', () => {
            setPlayerState('buffering'); // is-playing 保持原状，状态灯仍为红色脉冲
            // 起播前的无声预缓冲期内不叠加卡顿兜底（由 BUFFER_DELAY + START_TIMEOUT 负责）
            if (warmupMute) return;
            scheduleStallTimeout(); // 播放中卡顿：最多等 STALL_TIMEOUT，超时则中断回 STANDBY
        });

        // 缓冲区够了，恢复播放
        audio.addEventListener('playing', () => {
            // U4: 无声预缓冲期间仍显示 BUFFERING，真正出声后才算 ON AIR
            setPlayerState(warmupMute ? 'buffering' : 'onair');
            if (!warmupMute) startSpectrum();
            clearPlayTimeout(); // 同时清理起播与卡顿超时
            cancelRetries();    // V2: 卡顿恢复，清空自动重试计数
            randomFMConsecutiveErrors = 0;
            userPausedFlag = false;
        });

        // 随心漫游播放结束自动切下一首
        audio.addEventListener('timeupdate', () => {
            maybePreloadNextRawTrack();
        });

        audio.addEventListener('tracktransition', ev => {
            const curSt = stationList.find(s => s.id === currentStationId);
            const url = (ev && ev.detail && ev.detail.url) || '';
            if (curSt && curSt.rawFolder && queuedNextRawData && queuedNextRawData.stationId === curSt.id && (!url || queuedNextRawData.url === url)) {
                applyRawTransitionUI(curSt, queuedNextRawData.nextObj, queuedNextRawData.url);
            }
        });

        audio.addEventListener('ended', () => {
            const curSt = stationList.find(s => s.id === currentStationId);
            if (curSt && curSt.isRandomFM) {
                console.log('🎵 漫游当前曲目播放完毕，正在切下一首...');
                skipRandomTrack();
            } else if (curSt && curSt.rawFolder) {
                const expectedUrl = (lastPlayingNext && lastPlayingNext.url) ? `${radioBaseUrl}${lastPlayingNext.url}` : '';
                if (!isNativeAudio && expectedUrl && preloadedNextBlobUrl && preloadedNextBlobFor === expectedUrl && !rawTrackLoading) {
                    const nx = lastPlayingNext;
                    const blobToPlay = preloadedNextBlobUrl;
                    preloadedNextBlobUrl = '';
                    preloadedNextBlobFor = '';
                    preloadedNextRawUrl = '';
                    revokeActiveRawBlob();
                    activeRawBlobUrl = blobToPlay;
                    beginAudioSourceSwap();
                    audio.src = blobToPlay;
                    audio.load();
                    setPlayerState('buffering');
                    audio.play().then(() => {
                        applyRawTransitionUI(curSt, nx, expectedUrl);
                        setPlayerState('onair');
                        startSpectrum();
                    }).catch(() => {
                        revokeActiveRawBlob();
                        playRawStationTrack(true, curSt.id);
                    });
                } else {
                    cancelRawPreload();
                    playRawStationTrack(true, curSt.id);
                }
            }
        });

        // V2: 流加载失败（URL 失效/网络断开）同样走自动重试，而不是直接停止+弹窗
        audio.addEventListener('error', () => {
            const curSt = stationList.find(s => s.id === currentStationId);
            if (curSt && curSt.isRandomFM) {
                randomFMConsecutiveErrors++;
                if (randomFMConsecutiveErrors > MAX_RANDOM_ERRORS) {
                    randomFMConsecutiveErrors = 0;
                    setPlayerState('standby');
                    stopRandomFMHeartbeat(true);
                    showToast('⚠️ 漫游音频连续加载失败，已暂停，请检查网络');
                    return;
                }
                console.warn(`漫游音频加载出错 (${randomFMConsecutiveErrors}/${MAX_RANDOM_ERRORS})，自动跳过到下一首...`);
                skipRandomTrack(true);
                return;
            }
            if (retryCount >= MAX_STALL_RETRIES) {
                retryCount = 0;
                setPlayerState('standby');
                showToast('⚠️ 无法连接频道，请稍后重试');
                return;
            }
            scheduleRetry('error');
        });
