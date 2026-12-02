// ==========================================
// mediasession.js — 系统锁屏/媒体中心集成
// (由单文件重构拆出,代码未改动)
// ==========================================

        // ==========================================
        // 🎧 系统锁屏媒体集成 (Web Media Session API)
        // 让 Windows/macOS/Android/iOS 的锁屏与系统媒体中心
        // 显示当前频道/歌曲，并用频道封面作为锁屏卡片图标
        // ==========================================
        let lastMediaSessionKey = '';
        let msInputs = { station: null, song: null }; // T5: 最近一次元数据输入,歌词行变化时重建用
        let lockscreenLyric = '';                     // T5: 当前锁屏歌词行

        // 根据封面地址后缀猜测图片类型 (Media Session artwork 需要)
        function guessImageType(url) {
            const ext = (url.split('?')[0].split('.').pop() || '').toLowerCase();
            if (ext === 'png') return 'image/png';
            if (ext === 'webp') return 'image/webp';
            if (ext === 'gif') return 'image/gif';
            return 'image/jpeg';
        }

        // T5: 实际构建并应用锁屏元数据(歌词行变化时绕过防抖直接调用)
        function applyMediaMetadata() {
            if (!('mediaSession' in navigator)) return;
            const { station, song } = msInputs;
            const title = (song && song.title) ? song.title : (station ? station.name : 'Hi-Res | 音乐电台');
            const artist = (song && song.artist)
                ? `${station ? station.name + ' · ' : ''}${song.artist}`
                : (station ? station.artist : 'Hi-Res | 音乐电台');
            const coverUrl = currentDisplayArt || (station ? station.coverUrl : ''); // T7: 优先歌曲封面
            const artwork = [];
            if (coverUrl) {
                const type = guessImageType(coverUrl);
                // 同一 URL 声明一个尺寸即可,系统会自行缩放
                artwork.push({ src: coverUrl, sizes: '512x512', type });
            }
            try {
                const meta = { title, artist, artwork };
                // 专辑栏位借给锁屏歌词(Media Session 没有歌词槽位)——
                // 播放中显示当前句,没有歌词时不占行
                if (lockscreenLyric) meta.album = lockscreenLyric;
                navigator.mediaSession.metadata = new MediaMetadata(meta);
            } catch (e) {
                console.error('媒体会话元数据更新失败:', e);
            }
            if (typeof isNativeAudio !== 'undefined' && isNativeAudio && typeof nativeAudioPlugin !== 'undefined' && nativeAudioPlugin) {
                nativeAudioPlugin.setMetadata({
                    title,
                    artist: lockscreenLyric ? `${artist} · ${lockscreenLyric}` : artist,
                    artworkUrl: coverUrl
                }).catch(() => {});
            }
            syncMediaSessionState();
        }

        // 更新系统媒体元数据 (锁屏卡片: 歌名 / 频道 / 封面)
        // 兼容两种调用: updateMediaSession({station, song}) 与 updateMediaSession(station, song)
        function updateMediaSession(stationArg, songArg) {
            if (!('mediaSession' in navigator)) return;
            const input = (stationArg && stationArg.station !== undefined)
                ? stationArg : { station: stationArg, song: songArg };
            if (!input.station) return;

            const title = (input.song && input.song.title) ? input.song.title : input.station.name;
            const artist = (input.song && input.song.artist)
                ? `${input.station.name} · ${input.song.artist}`
                : input.station.artist;
            // 防抖：歌名没变就只同步播放状态，避免每 3 秒重复抓封面
            msInputs = { station: input.station, song: input.song };
            const key = `${title}|${artist}|${input.station.coverUrl}`;
            if (key === lastMediaSessionKey) {
                syncMediaSessionState();
                return;
            }
            lastMediaSessionKey = key;
            applyMediaMetadata();
        }

        // 同步播放/暂停状态到系统媒体中心
        function syncMediaSessionState() {
            if (!('mediaSession' in navigator)) return;
            try {
                navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
            } catch (e) { /* 某些内核不支持 playbackState，忽略 */ }
        }

        // 系统媒体控件回调 (锁屏 / 音量弹窗 / 耳机按键: 播放、暂停、下一台、上一台)
        if ('mediaSession' in navigator) {
            try {
                navigator.mediaSession.setActionHandler('play', () => {
                    if (audio.paused) togglePlay();
                });
                navigator.mediaSession.setActionHandler('pause', () => {
                    if (!audio.paused) togglePlay();
                });
                navigator.mediaSession.setActionHandler('nexttrack', () => {
                    const _curSt = (typeof stationList !== 'undefined' && typeof currentStationId !== 'undefined')
                        ? stationList.find(s => s.id === currentStationId)
                        : null;
                    if (_curSt && _curSt.isRandomFM && typeof skipRandomTrack === 'function') {
                        skipRandomTrack();
                    } else {
                        switchStationRelative(1);
                    }
                });
                navigator.mediaSession.setActionHandler('previoustrack', () => switchStationRelative(-1));
            } catch (e) {
                console.warn('媒体控制按钮注册失败 (不影响播放):', e);
            }
        }

        // 锁屏/媒体中心的“下一台 / 上一台”：循环切换频道
        function switchStationRelative(step) {
            if (!stationList.length) return;
            const idx = stationList.findIndex(s => s.id === currentStationId);
            if (idx < 0) {
                selectStation(stationList[0].id, true);
                return;
            }
            const next = stationList[(idx + step + stationList.length) % stationList.length];
            selectStation(next.id, true);
        }
