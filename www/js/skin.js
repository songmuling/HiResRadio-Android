// ==========================================
// skin.js — T10: VS Code 伪装皮肤(神似版,仅桌面)
// 数据联动:频道→文件树 / 歌名→tab/面包屑 / 歌词→代码区+小地图 / 播放控制→状态栏
// 皮肤是纯叠加层,所有播放逻辑走原全局函数,退出零残留
// ==========================================

        const VS_SKIN_KEY = 'radioVSCodeSkin';
        // T10+: 浏览器标签伪装 —— code-server 的图标与命名
        const VS_FAVICON = "data:image/svg+xml,%3Csvg%20width='100%'%20height='100%'%20viewBox='0%200%20147%20147'%20xmlns='http://www.w3.org/2000/svg'%3E%20%20%3Cstyle%3E%40media%20%28prefers-color-scheme:%20dark%29%20%7B%2A%20%7B%20fill:%20white%3B%20%7D%7D%3C/style%3E%20%20%3Cpath%20d='m42.4214,39.655c-24.4057,0%20-42.1554,13.1721%20-42.1554,33.845c0,20.5814%2018.4892,33.845%2042.1554,33.845c23.6662,0%2038.1803,-11.6171%2038.7349,-28.7225l-21.0777,-0.4574c-0.9244,9.3303%20-9.1059,15.1845%20-17.6572,15.1845c-11.7406,0%20-20.4306,-7.5922%20-20.4306,-19.8496c0,-12.2574%208.69,-19.9868%2020.4306,-20.2155c8.5513,-0.183%2016.9177,5.9457%2017.4723,15.276l21.0777,-0.6403c-0.4622,-16.8311%20-14.1442,-28.2652%20-38.55,-28.2652zm48.8446,2l55.468,0l0,64.0311l-55.468,0l0,-64.0311z'%20clip-rule='evenodd'%20fill-rule='evenodd'/%3E%3C/svg%3E";
        const VS_ORIGINAL_TITLE = document.title;
        let vsOriginalFavicon = null; // 首次换装前快照,退出时恢复 Hi-Res 金标

        function setVSBrowserTab(on) {
            let link = document.querySelector("link[rel='icon']");
            if (!link) {
                link = document.createElement('link');
                link.rel = 'icon';
                document.head.appendChild(link);
            }
            if (on) {
                if (!vsOriginalFavicon) vsOriginalFavicon = link.href;
                link.href = VS_FAVICON;
                document.title = 'coder - code-server';
            } else {
                if (vsOriginalFavicon) link.href = vsOriginalFavicon;
                document.title = VS_ORIGINAL_TITLE;
            }
        }

        function toggleVSCodeSkin() {
            const on = !document.body.classList.contains('vscode-skin');
            if (on) {
                setSkinMode('vscode');
            } else {
                const prev = localStorage.getItem('radioPrevSkinMode') || 'spatial';
                setSkinMode(prev === 'obsidian' ? 'obsidian' : 'spatial');
            }
        }

        // ---- 文件树:频道伪装成文件(类型图标 + hover 操作) ----
        // 扩展名/图标映射:游戏/纯音乐频道 → .json(黄),英文歌手 → .ts(蓝),中文歌手 → .md(青)
        function vsExtOf(st) {
            if (['wow', 'ow', 'gta5', 'vc', 'cyy'].includes(st.id)) return { ext: 'json', cls: 'fico-json' };
            if (/^[a-zA-Z]/.test(st.name)) return { ext: 'ts', cls: 'fico-ts' };
            return { ext: 'md', cls: 'fico-md' };
        }

        // 装饰文件:点击弹受保护(player.ts 例外 → 打开代码页)
        function makeVSFile(name, icoCls, icoLabel, onclick) {
            const div = document.createElement('div');
            div.className = 'vs-file';
            if (onclick) div.onclick = onclick;
            div.innerHTML =
                `<span class="vs-fico ${icoCls}">${icoLabel}</span>` +
                `<span class="vs-fname">${escapeHtmlVS(name)}</span>` +
                `<span class="vs-file-act"><span title="重命名">✎</span><span title="删除">🗑</span></span>`;
            div.querySelectorAll('.vs-file-act span').forEach(b => {
                b.onclick = e => { e.stopPropagation(); showToast('🔒 电台文件受保护,无法修改'); };
            });
            return div;
        }

        function makeVSFolder(label, indent) {
            const div = document.createElement('div');
            div.className = 'vs-folder' + (indent ? ' sub' : '');
            div.innerHTML = `<span class="vs-caret">▾</span> 📁 ${label}`;
            return div;
        }

        let vsTreeBuilt = false;

        function buildVSTree() {
            if (vsTreeBuilt) return; // 已构建
            vsTreeBuilt = true;
            const tree = document.getElementById('vs-tree');

            const root = makeVSFolder('RADIO-PLAYER', false);
            root.onclick = () => toggleTreeSection('vs-root-files', root);
            const rootFiles = document.createElement('div');
            rootFiles.id = 'vs-root-files';

            // src/:伪装源码(player.ts 联动代码页,其余装饰)
            const src = makeVSFolder('src', true);
            src.onclick = () => toggleTreeSection('vs-src-files', src);
            const srcFiles = document.createElement('div');
            srcFiles.id = 'vs-src-files';
            srcFiles.className = 'vs-tree-indent';
            const playerTs = makeVSFile('player.ts', 'fico-ts', 'TS', () => vsSwitchTab('code'));
            playerTs.id = 'vs-src-player-ts';
            srcFiles.appendChild(playerTs);
            srcFiles.appendChild(makeVSFile('engine.ts', 'fico-ts', 'TS'));
            srcFiles.appendChild(makeVSFile('radio.ts', 'fico-ts', 'TS'));
            rootFiles.appendChild(src);
            rootFiles.appendChild(srcFiles);

            // lyrics/:真频道文件,点击切台
            const lyr = makeVSFolder('lyrics', true);
            lyr.onclick = () => toggleTreeSection('vs-lyr-files', lyr);
            const lyrFiles = document.createElement('div');
            lyrFiles.id = 'vs-lyr-files';
            lyrFiles.className = 'vs-tree-indent';
            stationList.forEach(st => {
                const info = vsExtOf(st);
                const div = makeVSFile(`${st.name}.${info.ext}`, info.cls,
                    info.cls === 'fico-json' ? '{}' : info.ext.toUpperCase(),
                    () => selectStation(st.id, true));
                div.id = `vsfile-${st.id}`;
                lyrFiles.appendChild(div);
            });
            rootFiles.appendChild(lyr);
            rootFiles.appendChild(lyrFiles);

            // 根目录装饰文件
            rootFiles.appendChild(makeVSFile('package.json', 'fico-json', '{}'));
            rootFiles.appendChild(makeVSFile('tsconfig.json', 'fico-json', '{}'));
            rootFiles.appendChild(makeVSFile('README.md', 'fico-md', 'M'));

            tree.appendChild(root);
            tree.appendChild(rootFiles);
        }

        function toggleTreeSection(containerId, folderEl) {
            const box = document.getElementById(containerId);
            const collapsed = box.style.display === 'none';
            box.style.display = collapsed ? '' : 'none';
            folderEl.querySelector('.vs-caret').textContent = collapsed ? '▾' : '▸';
        }

        function refreshVSFileTree() {
            // active 跟随当前 tab:歌词页 → 当前频道文件;代码页 → player.ts
            const inCodeTab = vsActiveTab === 'code';
            document.querySelectorAll('.vs-file').forEach(el => {
                let on = false;
                if (inCodeTab) on = el.id === 'vs-src-player-ts';
                else on = el.id === `vsfile-${currentStationId}`;
                el.classList.toggle('active', on);
                // playing:正在播放的频道,文件名染青,任何 tab 下都可见
                el.classList.toggle('playing', el.id === `vsfile-${currentStationId}`);
            });
        }

        // 音质切换守卫:双水管才放行(单流如实展示,不可切换)
        function vsQualityClick() {
            const st = stationList.find(s => s.id === currentStationId);
            const dual = !!(st && st.streamPath && st.streamPath.flac && st.streamPath.mp3);
            if (!dual) { showToast('📺 该频道只有一种音质'); return; }
            setTimeout(refreshVSSkin, 80);
            toggleQuality();
        }

        // 菜单/搜索框假交互:有回应但不可用,维持"真应用"错觉
        function vsMenuStub(e) {
            if (e.target.tagName === 'SPAN' || e.target.classList.contains('vs-winsearch')) {
                showToast('🔒 电台模式下该功能不可用');
            }
        }

        // ---- tab + 面包屑:当前歌名当文件名 ----
        function refreshVSTab() {
            const name = (lyricsSong && lyricsSong.title) ||
                (stationList.find(s => s.id === currentStationId) || {}).name || 'playlist';
            const safe = name.replace(/[\\/:*?"<>|]/g, '_');
            document.getElementById('vs-tab-filename').textContent = safe + '.lyric';
            document.getElementById('vs-tab-filename').title = safe + '.lyric'; // 截断后悬停见全名
            if (document.body.classList.contains('vscode-skin')) {
                document.title = 'coder - code-server'; // 真 code-server 的标签名恒定,不跟文件变
            }
            const bc = document.getElementById('vs-breadcrumb');
            if (bc) {
                const st = stationList.find(s => s.id === currentStationId);
                // 路径按当前 tab:代码页 → src/player.ts;歌词页 → lyrics/歌手/歌名.lrc
                bc.innerHTML = vsActiveTab === 'code'
                    ? `<span>radio-player</span><span class="vs-sep">›</span>` +
                      `<span>src</span><span class="vs-sep">›</span>` +
                      `<span>player.ts</span>`
                    : `<span>radio-player</span><span class="vs-sep">›</span>` +
                      `<span>lyrics</span><span class="vs-sep">›</span>` +
                      `<span>${st ? escapeHtmlVS(st.name) : '—'}</span><span class="vs-sep">›</span>` +
                      `<span>${safe}.lrc</span>`;
            }
        }

        // ---- 编辑器区:行号逐行联动 + 当前整行高亮 + 小地图 ----
        let vsLyricBuilt = '';
        let vsUserScrollUntil = 0;
        let vsVolDragging = false; // 音量滑块拖动中标志(比焦点判断可靠) // 用户手动滚动后的宽限期:期间不自动居中,过后自然恢复
        let vsCodeLineCount = 0;   // 代码页行数(行号列按 tab 切换内容)
        let vsLyricLineCount = 0;  // 歌词页行数

        // ---- 双 tab:歌词页 ↔ 伪装源码页(默认打开 player.ts) ----
        let vsActiveTab = 'code';
        function applyVSTab(t) {
            vsActiveTab = t;
            refreshVSTab();      // 面包屑随 tab 即时切换
            refreshVSFileTree(); // 文件树高亮随 tab 即时切换
            document.getElementById('vs-tab-lyric').classList.toggle('inactive', t !== 'lyric');
            document.getElementById('vs-tab-code').classList.toggle('inactive', t !== 'code');
            const showLyric = t === 'lyric';
            document.getElementById('vs-codelyric').style.display = showLyric ? 'block' : 'none';
            document.getElementById('vs-codesrc').style.display = showLyric ? 'none' : 'block';
            buildVSSource();
            // 行号列按当前 tab 的内容重建(代码页/歌词页行数不同),
            // 并清掉另一页残留的 scrollTop —— 否则行号被裁到只剩末尾一两行
            const noEl = document.getElementById('vs-lineno');
            const count = showLyric ? vsLyricLineCount : vsCodeLineCount;
            noEl.innerHTML = Array.from({ length: Math.max(count, 1) }, (_, i) => `<div class="vs-no">${i + 1}</div>`).join('');
            noEl.scrollTop = 0;
        }
        function vsSwitchTab(t) {
            if (vsActiveTab === t) return;
            applyVSTab(t);
        }

        // 伪装源码:一段"像那么回事"的播放器 TS 代码,静态内容,含语法高亮
        function buildVSSource() {
            const el = document.getElementById('vs-codesrc');
            if (!el || el.childElementCount) return; // 只构建一次
            const K = 'vs-k', S = 'vs-s', C = 'vs-c', F = 'vs-f', N = 'vs-n', P = 'vs-p';
            // 每行 = [ [类,文本], ... ] 的 token 列表
            const rows = [
                [[K, 'import'], [P, ' { AudioEngine, Station, Quality } '], [K, 'from '], [S, "'../core/engine'"], [P, ';']],
                [[K, 'import'], [P, ' { fetchNowPlaying, prefetchOnChange } '], [K, 'from '], [S, "'../api/radio'"], [P, ';']],
                [],
                [[C, '/** 无损优先,网络抖动自动降级到省流模式 */']],
                [[K, 'export class '], [F, 'RadioPlayer'], [P, ' {']],
                [[P, '  '], [K, 'private '], [P, 'engine = '], [K, 'new '], [F, 'AudioEngine'], [P, '('], [N, '44100'], [P, ');']],
                [[P, '  '], [K, 'private '], [P, 'quality: Quality = '], [S, "'flac'"], [P, ';']],
                [],
                [[P, '  '], [F, 'play'], [P, '(station: Station): '], [N, 'Promise'], [P, '<'], [N, 'void'], [P, '> {']],
                [[P, '    '], [K, 'await '], [K, 'this'], [P, '.engine.warmup('], [N, '2000'], [P, '); '], [C, '// 无声预缓冲']],
                [[P, '    '], [K, 'return '], [K, 'this'], [P, '.engine.play(station.streamUrl('], [K, 'this'], [P, '.quality));']],
                [[P, '  }']],
                [],
                [[P, '  '], [C, '// 卡顿 → 重试 1 次 → 仍卡 → 降级 MP3(会话级)']],
                [[P, '  '], [K, 'private '], [F, 'onStall'], [P, '(retry: '], [N, 'number'], [P, '): '], [N, 'void'], [P, ' {']],
                [[P, '    '], [K, 'if '], [P, '(retry >= '], [N, '1'], [P, ' && '], [K, 'this'], [P, '.quality === '], [S, "'flac'"], [P, ') {']],
                [[P, '      '], [K, 'this'], [P, '.quality = '], [S, "'mp3'"], [P, ';']],
                [[P, '      '], [K, 'this'], [P, '.engine.switchStream('], [S, "'/listen/'"], [P, ' + station.slug);']],
                [[P, '    }']],
                [[P, '  }']],
                [[P, '}']],
            ];
            vsCodeLineCount = rows.length;
            el.innerHTML = rows.map(tokens =>
                `<div class="vs-ln">${tokens.length ? tokens.map(([cls, txt]) => `<span class="${cls}">${txt}</span>`).join('') : ' '}</div>`).join('');
        }

        function refreshVSCodeArea() {
            const codeEl = document.getElementById('vs-codelyric');
            const noEl = document.getElementById('vs-lineno');
            if (!codeEl) return;
            const d = lyricsData;
            let lines = [];

            if (d && d.kind === 'lrc' && d.lines.length) {
                lines = d.lines.map(l => l.text || ' ');
            } else if (d && d.kind === 'plain') {
                lines = d.plain.split('\n');
            } else {
                lines = ['// 暂无可解析的歌词', '// 切换频道或等待加载...'];
            }
            // 歌词数据变了才重建 DOM(每句只切 class)
            const key = (lyricsSong && lyricsSong.id) + '|' + (d ? d.kind : '');
            if (key !== vsLyricBuilt) {
                vsLyricBuilt = key;
                codeEl.innerHTML = lines.map((t, i) =>
                    `<div class="vs-ln ${i === 0 ? 'meta' : 'normal'}" data-i="${i}">${escapeHtmlVS(t)}</div>`).join('');
                vsLyricLineCount = lines.length;
                rebuildVSMinimap(lines);
                // 行号 DOM 只在歌词 tab 直接重建;code tab 时由 applyVSTab 负责(否则每秒覆盖代码页行号)
                if (vsActiveTab === 'lyric') {
                    noEl.innerHTML = lines.map((_, i) => `<div class="vs-no">${i + 1}</div>`).join('');
                }
            }
            // 当前行:代码 + 行号 + 小地图三处同步(仅歌词 tab —— 代码页行号静止)
            if (d && d.kind === 'lrc' && vsActiveTab === 'lyric') {
                codeEl.querySelectorAll('.vs-ln').forEach(el => {
                    el.classList.toggle('active', +el.dataset.i === lyricsActiveIdx);
                });
                noEl.querySelectorAll('.vs-no').forEach((el, i) => {
                    el.classList.toggle('active', i === lyricsActiveIdx);
                });
                const mm = document.getElementById('vs-minimap');
                if (mm) mm.querySelectorAll('.vs-mml').forEach((el, i) => {
                    el.classList.toggle('act', i === lyricsActiveIdx);
                });
                const act = codeEl.querySelector('.vs-ln.active');
                // 用户刚滚动过 → 宽限 4s 不打扰;过后温和拉回当前行
                if (act && Date.now() >= vsUserScrollUntil) {
                    // 只滚歌词容器本身 —— scrollIntoView 会连带滚动 body,把状态栏推出视口
                    codeEl.scrollTop = act.offsetTop - codeEl.clientHeight / 2 + act.offsetHeight / 2;
                }
            }
            updateVSMinimapView();
        }

        // ---- 小地图:右侧迷你缩略条 + 取景框 ----
        function rebuildVSMinimap(lines) {
            const mm = document.getElementById('vs-minimap');
            if (!mm) return;
            const h = Math.max(1, Math.min(3, Math.floor(150 / Math.max(1, lines.length))));
            const maxLen = Math.max(8, ...lines.map(l => l.length));
            mm.innerHTML = lines.slice(0, 170).map(l =>
                `<div class="vs-mml" style="height:${h}px;width:${Math.max(6, Math.min(100, l.length / maxLen * 100))}%"></div>`).join('');
        }

        function updateVSMinimapView() {
            const codeEl = document.getElementById('vs-codelyric');
            const mm = document.getElementById('vs-minimap');
            if (!codeEl || !mm || !codeEl.scrollHeight) return;
            let vp = mm.querySelector('.vs-mmv');
            if (!vp) {
                vp = document.createElement('div');
                vp.className = 'vs-mmv';
                mm.appendChild(vp);
            }
            vp.style.top = (codeEl.scrollTop / codeEl.scrollHeight * 100) + '%';
            vp.style.height = (codeEl.clientHeight / codeEl.scrollHeight * 100) + '%';
        }

        // ---- 状态栏:歌名/进度/播放按钮/音量 ----
        function refreshVSStatus() {
            const info = document.getElementById('vs-songinfo');
            const prog = document.getElementById('vs-prog');
            const btn = document.getElementById('vs-playbtn');
            const vol = document.getElementById('vs-vol');
            if (!info) return;
            const st = stationList.find(s => s.id === currentStationId);
            const song = lyricsSong;
            if (audio.paused) {
                info.textContent = '⏸ 已暂停 — ' + (st ? st.name : '');
                if (btn) btn.textContent = '▶';
            } else {
                info.textContent = '🎧 ' + (song ? `${song.title} — ${song.artist}` : (st ? st.name : ''));
                if (btn) btn.textContent = '❚❚';
            }
            if (vol) vol.textContent = (isMuted || audio.volume === 0) ? '🔇' : '🔊 ' + Math.round(audio.volume * 100) + '%';
            const vslider = document.getElementById('vs-volslider');
            // 拖动中(pointer 按住)不反抢,其余时刻无条件与实际音量同步
            if (vslider && !vsVolDragging) {
                vslider.value = String(isMuted ? 0 : audio.volume);
                vsUpdateVolGradient();
            }
            const q = document.getElementById('vs-quality');
            if (q) {
                // T11: 按频道实际水管显示 —— 单流如实显示且不可点,双流才允许切换
                const st = stationList.find(s => s.id === currentStationId);
                if (st && st.isRandomFM) {
                    q.textContent = (typeof currentRandomQuality !== 'undefined' && currentRandomQuality) ? currentRandomQuality : 'FLAC';
                    q.style.opacity = '1';
                    q.style.cursor = 'default';
                } else {
                    const hasF = !!(st && st.streamPath && st.streamPath.flac);
                    const hasM = !!(st && st.streamPath && st.streamPath.mp3);
                    const dual = hasF && hasM;
                    if (dual) {
                        q.textContent = effectiveQuality().toUpperCase() + (sessionDowngraded ? ' 📶' : '');
                    } else if (hasF) {
                        q.textContent = 'FLAC';
                    } else if (hasM) {
                        q.textContent = 'MP3';
                    } else {
                        q.textContent = '—';
                    }
                    q.style.opacity = dual ? '1' : '0.45';
                    q.style.cursor = dual ? 'pointer' : 'default';
                }
            }
            const lis = document.getElementById('vs-listeners');
            if (lis) {
                // 听众数由轮询写进隐藏的 metrics 条,皮肤直接读(同源数据,零新请求)
                const cur = document.getElementById('metric-current').textContent || '0';
                if (lis.textContent !== '👥 ' + cur) lis.textContent = '👥 ' + cur;
                lis.title = `当前频道听众 ${cur} 人`;
            }
            const total = document.getElementById('vs-errors');
            if (total) {
                // 全站听众:轮询写进隐藏 metrics 条的 metric-total,同源直读
                const n = document.getElementById('metric-total').textContent || '0';
                const want = '🎧 ' + n + ' ⚠ 0';
                if (total.textContent !== want) total.textContent = want;
                total.title = `全站听众 ${n} 人`;
            }
            if (prog) {
                if (st && st.isRandomFM) {
                    if (!audio.paused && audio.duration > 0) {
                        prog.textContent = fmtVS(audio.currentTime) + ' / ' + fmtVS(audio.duration);
                    } else {
                        prog.textContent = '';
                    }
                } else if (lastNowPlaying && lastNowPlaying.duration > 0 && !audio.paused) {
                    // 已播时长封顶在曲长 —— 歌曲播完到新歌数据到达前的间隙,墙上时钟仍在走,
                    // 不封顶会出现"分子大于分母"(如 5:02 / 4:56)
                    const el = Math.min(lastNowPlaying.duration,
                        Math.max(0, lyricsNowSec() - lastNowPlaying.played_at));
                    prog.textContent = fmtVS(el) + ' / ' + fmtVS(lastNowPlaying.duration);
                } else {
                    prog.textContent = '';
                }
            }
        }

        function fmtVS(sec) {
            sec = Math.max(0, Math.floor(sec));
            return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
        }

        function escapeHtmlVS(s) {
            return String(s).replace(/[&<>"']/g, c =>
                ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        }

        // 汇总刷新(1s 循环驱动,皮肤未激活时直接短路)
        function refreshVSSkin() {
            if (!document.body.classList.contains('vscode-skin')) return;
            refreshVSFileTree();
            refreshVSTab();
            refreshVSCodeArea();
            refreshVSStatus();
        }
        setInterval(refreshVSSkin, 1000);

        // 状态栏音量条的填充渐变(与主界面音量条同一手法,拖动即时更新)
        function vsUpdateVolGradient() {
            const vs_ = document.getElementById('vs-volslider');
            if (!vs_) return;
            const pct = (isMuted ? 0 : audio.volume) * 100;
            vs_.style.background = `linear-gradient(to right, #ffffff ${pct}%, rgba(255,255,255,0.25) ${pct}%)`;
        }

        // 音量滑块拖动标志(按住期间 1s 循环不反抢)
        {
            const vs_ = document.getElementById('vs-volslider');
            if (vs_) {
                vs_.addEventListener('input', vsUpdateVolGradient);
                vs_.addEventListener('pointerdown', () => { vsVolDragging = true; });
                window.addEventListener('pointerup', () => { vsVolDragging = false; });
            }
        }

        // 状态事件即时刷新(不等 1s)
        audio.addEventListener('play', () => setTimeout(refreshVSSkin, 100));
        audio.addEventListener('pause', () => setTimeout(refreshVSSkin, 100));

        // 一次性绑定:歌词区滚动 → 行号/小地图取景框联动
        {
            const codeEl = document.getElementById('vs-codelyric');
            const noEl = document.getElementById('vs-lineno');
            if (codeEl && noEl) {
                codeEl.addEventListener('scroll', () => {
                    vsUserScrollUntil = Date.now() + 4000; // 用户滚动 → 4s 宽限,期间不自动居中
                    if (vsActiveTab === 'lyric') {
                        noEl.scrollTop = codeEl.scrollTop;   // 行号列纵向跟随(仅歌词页)
                        updateVSMinimapView();
                    }
                });
            }
        }

        // ==========================================
        // 💿 统一皮肤切换引擎 (默认: spatial 沉浸黑胶)
        // ==========================================
        const SKIN_MODE_KEY = 'radioSkinMode';
        const PREV_SKIN_KEY = 'radioPrevSkinMode';
        let spatialTab = 'channels';
        let lastSpatialBgUrl = null;
        let spatialBgTimer = null;

        function syncSpatialCover() {
            const cover = document.getElementById('current-cover');
            const bg = document.getElementById('spatial-bg-cover');
            if (!cover || !bg) return;
            const url = cover.style.backgroundImage || '';
            if (!url || url === 'none' || url === 'url("")' || url === "url('')") return;
            if (url === lastSpatialBgUrl) return;
            lastSpatialBgUrl = url;
            const rawMatch = url.match(/url\(["']?([^"')]+)["']?\)/i);
            const rawUrl = rawMatch ? rawMatch[1] : '';
            if (!rawUrl || !bg.style.backgroundImage || bg.style.backgroundImage === 'none') {
                bg.style.backgroundImage = url;
                bg.style.opacity = '1';
                return;
            }
            const pre = new Image();
            pre.onload = () => {
                if (lastSpatialBgUrl === url) {
                    bg.style.backgroundImage = url;
                    bg.style.opacity = '1';
                }
            };
            pre.onerror = () => {
                if (lastSpatialBgUrl === url) {
                    bg.style.backgroundImage = url;
                    bg.style.opacity = '1';
                }
            };
            pre.src = rawUrl;
        }

        function getCurrentSkinMode() {
            if (document.body.classList.contains('vscode-skin')) return 'vscode';
            if (document.body.classList.contains('spatial-skin')) return 'spatial';
            return 'obsidian';
        }

        function updateSkinMenuUI(mode) {
            const activeMode = mode || getCurrentSkinMode();
            document.querySelectorAll('.skin-opt').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.skin === activeMode);
            });
            const menu = document.getElementById('skin-menu');
            if (menu) menu.classList.remove('open');
        }

        function setSkinMode(mode) {
            mode = 'spatial';

            if (mode === 'vscode') {
                const currentNonVS = document.body.classList.contains('spatial-skin') ? 'spatial'
                    : (localStorage.getItem(SKIN_MODE_KEY) === 'obsidian' ? 'obsidian' : 'spatial');
                localStorage.setItem(PREV_SKIN_KEY, currentNonVS);

                document.body.classList.remove('spatial-skin');
                switchSpatialTab('channels', true);
                document.body.classList.add('vscode-skin');
                localStorage.setItem(VS_SKIN_KEY, '1');
                localStorage.setItem(SKIN_MODE_KEY, 'vscode');
                setVSBrowserTab(true);
                buildVSTree();
                applyVSTab('code');
                refreshVSSkin();
                updateSkinMenuUI('vscode');
                return;
            }

            if (document.body.classList.contains('vscode-skin')) {
                document.body.classList.remove('vscode-skin');
                localStorage.setItem(VS_SKIN_KEY, '0');
                setVSBrowserTab(false);
                if (typeof resumeMainLoops === 'function') resumeMainLoops();
            }

            const isSpatial = (mode === 'spatial');
            document.body.classList.toggle('spatial-skin', isSpatial);
            updateSkinMenuUI(mode);
            localStorage.setItem(SKIN_MODE_KEY, mode);
            localStorage.setItem(PREV_SKIN_KEY, mode);
            if (isSpatial) {
                try {
                    syncSpatialCover();
                    switchSpatialTab(spatialTab);
                    if (typeof startSpatialHalo === 'function') startSpatialHalo();
                } catch (e) { console.error(e); }
            } else {
                try { switchSpatialTab('channels', true); } catch (e) {}
            }
        }

        function toggleSkinMenu(e) {
            if (e) e.stopPropagation();
            const activeMode = getCurrentSkinMode();
            document.querySelectorAll('.skin-opt').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.skin === activeMode);
            });
            const menu = document.getElementById('skin-menu');
            if (menu) menu.classList.toggle('open');
        }

        document.addEventListener('click', () => {
            const menu = document.getElementById('skin-menu');
            if (menu) menu.classList.remove('open');
        });

        function switchSpatialTab(tab, forceRestoreOnly = false) {
            const list = document.getElementById('station-list-container');
            const slot = document.getElementById('spatial-lyrics-slot');
            const lyricsBody = document.getElementById('lyrics-body');
            const calibRail = document.querySelector('#lyrics-modal .lyrics-calib-rail') || document.querySelector('.lyrics-calib-rail');
            const offsetPill = document.getElementById('lyrics-offset-pill');
            const lyricsStage = document.querySelector('#lyrics-modal .lyrics-stage');
            const tabCh = document.getElementById('spatial-tab-channels');
            const tabLy = document.getElementById('spatial-tab-lyrics');
            const dockBtn = document.getElementById('lyrics-dock-btn');

            if (forceRestoreOnly || tab === 'channels') {
                if (!forceRestoreOnly) spatialTab = 'channels';
                if (lyricsStage) {
                    if (lyricsBody && lyricsBody.parentElement !== lyricsStage) lyricsStage.prepend(lyricsBody);
                    if (calibRail && calibRail.parentElement !== lyricsStage) lyricsStage.appendChild(calibRail);
                    if (offsetPill && offsetPill.parentElement !== lyricsStage) lyricsStage.appendChild(offsetPill);
                }
                if (list) list.style.display = 'flex';
                if (slot) slot.style.display = 'none';
                if (tabCh) tabCh.classList.add('active');
                if (tabLy) tabLy.classList.remove('active');
                return;
            }

            spatialTab = 'lyrics';
            if (list) list.style.display = 'none';
            if (slot) {
                slot.style.display = 'flex';
                if (lyricsBody && lyricsBody.parentElement !== slot) slot.appendChild(lyricsBody);
                if (calibRail && calibRail.parentElement !== slot) slot.appendChild(calibRail);
                if (offsetPill && offsetPill.parentElement !== slot) slot.appendChild(offsetPill);
            }
            if (tabCh) tabCh.classList.remove('active');
            if (tabLy) tabLy.classList.add('active');
            if (typeof buildLyricsPanel === 'function') buildLyricsPanel();
            if (typeof highlightLyricLine === 'function' && typeof lyricsActiveIdx !== 'undefined') highlightLyricLine(lyricsActiveIdx);
            if (typeof renderLyricsTick === 'function') renderLyricsTick();
        }

        {
            const coverEl = document.getElementById('current-cover');
            if (coverEl && typeof MutationObserver !== 'undefined') {
                new MutationObserver(syncSpatialCover).observe(coverEl, {
                    attributes: true,
                    attributeFilter: ['style']
                });
            }
            // Android App 固定使用沉浸黑胶 (Spatial Vinyl)
            setSkinMode('spatial');
        }

        // ---- 黑胶低频呼吸光环 (Audio-Reactive Halo) ----
        var haloRafId = null;
        var haloSmoothBass = 0;
        function tickSpatialHalo() {
            haloRafId = null;
            if (!document.body.classList.contains('spatial-skin') || document.hidden) return;
            const halo = document.getElementById('spatial-halo');
            if (halo) {
                let targetBass = 0;
                if (typeof audio !== 'undefined' && audio && !audio.paused &&
                    typeof analyser !== 'undefined' && analyser &&
                    typeof dataArray !== 'undefined' && dataArray) {
                    analyser.getByteFrequencyData(dataArray);
                    let sum = 0;
                    const bins = Math.min(6, dataArray.length);
                    for (let i = 0; i < bins; i++) sum += dataArray[i];
                    targetBass = (sum / (bins * 255));
                }
                haloSmoothBass = haloSmoothBass * 0.72 + targetBass * 0.28;
                const scale = 1 + haloSmoothBass * 0.18;
                const opacity = 0.28 + haloSmoothBass * 0.68;
                halo.style.setProperty('--halo-scale', scale.toFixed(3));
                halo.style.setProperty('--halo-opacity', Math.min(0.96, opacity).toFixed(3));
            }
            if (typeof audio !== 'undefined' && audio && !audio.paused) {
                haloRafId = requestAnimationFrame(tickSpatialHalo);
            } else if (haloSmoothBass > 0.01) {
                haloRafId = requestAnimationFrame(tickSpatialHalo);
            }
        }

        function startSpatialHalo() {
            if (!haloRafId && document.body.classList.contains('spatial-skin') && !document.hidden) {
                haloRafId = requestAnimationFrame(tickSpatialHalo);
            }
        }

        if (typeof audio !== 'undefined' && audio) {
            audio.addEventListener('play', startSpatialHalo);
            audio.addEventListener('playing', startSpatialHalo);
            audio.addEventListener('pause', startSpatialHalo);
        }
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) startSpatialHalo();
        });
        startSpatialHalo();
