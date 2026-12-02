// ==========================================
// route.js — App 三线路切换与实时测速 + Capacitor 原生桥接
// ==========================================
const ROUTE_STORAGE_KEY = 'radioAppRoute';
const RADIO_ROUTES = {
    esa: { id: 'esa', label: '阿里 ESA', base: 'https://am.vvipe.com' },
    direct: { id: 'direct', label: '韩国直连', base: 'https://vvipe.com' },
    cf: { id: 'cf', label: 'CF CDN', base: 'https://fm.vvipe.com' }
};

function getRouteId() {
    const saved = localStorage.getItem(ROUTE_STORAGE_KEY);
    return RADIO_ROUTES[saved] ? saved : 'esa';
}

function getRouteBase() {
    return RADIO_ROUTES[getRouteId()].base;
}

function updateRouteMenuUI() {
    const cur = getRouteId();
    document.querySelectorAll('.route-opt[data-route]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.route === cur);
    });
    const labelEl = document.getElementById('route-current-label');
    if (labelEl && RADIO_ROUTES[cur]) labelEl.textContent = RADIO_ROUTES[cur].label;
}

function toggleRouteMenu(e) {
    if (e) e.stopPropagation();
    updateRouteMenuUI();
    const menu = document.getElementById('route-menu');
    if (!menu) return;
    const isOpen = menu.classList.toggle('open');
    if (isOpen) pingAllRoutes();
}

async function pingAllRoutes() {
    Object.values(RADIO_ROUTES).forEach(async route => {
        const msEl = document.getElementById(`route-ms-${route.id}`);
        if (msEl) msEl.textContent = '...';
        const t0 = performance.now();
        try {
            const res = await fetch(`${route.base}/api/random-heartbeat`, {
                cache: 'no-store',
                signal: AbortSignal.timeout(4000)
            });
            const ms = Math.round(performance.now() - t0);
            if (msEl) msEl.textContent = res.ok ? `${ms}ms` : `HTTP ${res.status}`;
        } catch (err) {
            if (msEl) msEl.textContent = '超时';
        }
    });
}

function setRouteMode(routeId) {
    if (!RADIO_ROUTES[routeId]) return;
    const prev = getRouteId();
    localStorage.setItem(ROUTE_STORAGE_KEY, routeId);
    const base = RADIO_ROUTES[routeId].base;

    window.radioBaseUrl = base;
    window.commentBaseUrl = `${base}/comment-api`;
    window.NETEASE_BASE = `${base}/netease-lyric`;

    if (typeof stationList !== 'undefined' && Array.isArray(stationList)) {
        stationList.forEach(s => {
            if (s.coverUrl && s.coverUrl.includes('/file/headicon/')) {
                const filePart = s.coverUrl.split('/file/headicon/').pop();
                s.coverUrl = `${base}/file/headicon/${filePart}`;
                const itemCover = document.querySelector(`#item-${s.id} .station-item-cover`);
                if (itemCover) itemCover.style.backgroundImage = `url('${s.coverUrl}')`;
            }
        });
    }

    updateRouteMenuUI();
    const menu = document.getElementById('route-menu');
    if (menu) menu.classList.remove('open');

    if (prev !== routeId && typeof showToast === 'function') {
        showToast(`🌐 已切换至 ${RADIO_ROUTES[routeId].label}`);
    }
    if (prev !== routeId && typeof currentStationId !== 'undefined' && currentStationId && typeof selectStation === 'function') {
        const wasPlaying = typeof audio !== 'undefined' && audio && !audio.paused;
        selectStation(currentStationId, wasPlaying, true);
        if (typeof fetchRadioMetrics === 'function') fetchRadioMetrics();
    }
}

document.addEventListener('click', () => {
    const menu = document.getElementById('route-menu');
    if (menu) menu.classList.remove('open');
});

// Capacitor 原生状态栏与物理返回键适配
document.addEventListener('DOMContentLoaded', () => {
    updateRouteMenuUI();
    const cap = window.Capacitor;
    if (!cap || !cap.Plugins) return;

    if (cap.Plugins.StatusBar) {
        cap.Plugins.StatusBar.setStyle({ style: 'DARK' }).catch(() => {});
        cap.Plugins.StatusBar.setBackgroundColor({ color: '#0b0d11' }).catch(() => {});
    }

    if (cap.Plugins.App) {
        cap.Plugins.App.addListener('backButton', ({ canGoBack }) => {
            const eqModal = document.getElementById('eq-modal');
            if (eqModal && eqModal.classList.contains('show')) {
                eqModal.classList.remove('show');
                return;
            }
            const comments = document.getElementById('comments-modal');
            if (comments && comments.classList.contains('show')) {
                comments.classList.remove('show');
                return;
            }
            const routeMenu = document.getElementById('route-menu');
            if (routeMenu && routeMenu.classList.contains('open')) {
                routeMenu.classList.remove('open');
                return;
            }
            if (typeof spatialTab !== 'undefined' && spatialTab === 'lyrics' && typeof switchSpatialTab === 'function') {
                switchSpatialTab('channels');
                return;
            }
            if (canGoBack) {
                window.history.back();
            } else {
                cap.Plugins.App.minimizeApp().catch(() => {});
            }
        });
    }

    initAppVersionAndUpdater();
    setTimeout(syncRemoteStations, 1200);
});

// ==========================================
// 频道列表云端热更新 (免重新打包 APK)
// ==========================================
async function syncRemoteStations() {
    if (typeof stationList === 'undefined' || !Array.isArray(stationList)) return;
    const base = getRouteBase();
    try {
        const res = await fetch(`${base}/js/stations.js?t=${Date.now()}`, {
            cache: 'no-store',
            signal: AbortSignal.timeout(6000)
        });
        if (!res.ok) return;
        const text = await res.text();
        const match = text.match(/const\s+stationList\s*=\s*(\[[\s\S]*?\n\]);/);
        if (!match) return;

        const remoteList = new Function('IMAGE_BASE_URL', `return ${match[1]};`)(`${base}/file/headicon/`);
        if (!Array.isArray(remoteList) || remoteList.length === 0 || !remoteList[0].id) return;

        if (typeof sortStationList === 'function') sortStationList(remoteList);

        const norm = list => JSON.stringify(list.map(s => ({
            id: s.id,
            name: s.name,
            artist: s.artist,
            isRandomFM: !!s.isRandomFM,
            playlistId: s.playlistId || '',
            rawFolder: s.rawFolder || '',
            newUntil: s.newUntil || '',
            cover: s.coverUrl ? s.coverUrl.split('/file/headicon/').pop() : ''
        })));

        if (norm(remoteList) === norm(stationList)) return;

        localStorage.setItem('radioCachedStations', JSON.stringify(remoteList));
        stationList.splice(0, stationList.length, ...remoteList);
        if (typeof sortStationList === 'function') sortStationList(stationList);

        if (typeof renderStationList === 'function') renderStationList();
        if (typeof currentStationId !== 'undefined' && currentStationId) {
            const activeItem = document.getElementById(`item-${currentStationId}`);
            if (activeItem) activeItem.classList.add('active');
        }
        if (typeof fetchRadioMetrics === 'function') fetchRadioMetrics();
        if (typeof showToast === 'function') showToast('📡 频道列表已自动同步至最新');
    } catch (e) {}
}

// ==========================================
// App 版本检测与一键下载安装 (自有域名反代加速)
// ==========================================
let currentAppVersion = '1.0.0';
let pendingUpdateInfo = null;

function compareSemver(a, b) {
    const pa = String(a || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
    const pb = String(b || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
        const na = pa[i] || 0;
        const nb = pb[i] || 0;
        if (na > nb) return 1;
        if (na < nb) return -1;
    }
    return 0;
}

async function initAppVersionAndUpdater() {
    const updater = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.AppUpdater;
    if (updater && typeof updater.getVersion === 'function') {
        try {
            const info = await updater.getVersion();
            if (info && info.versionName) currentAppVersion = info.versionName;
        } catch (e) {}
    }
    const verEl = document.getElementById('app-version-label');
    if (verEl) verEl.textContent = `v${currentAppVersion}`;

    setTimeout(() => checkAppUpdate(false), 4500);
}

async function checkAppUpdate(manual = false) {
    const menu = document.getElementById('route-menu');
    if (manual && menu) menu.classList.remove('open');
    if (manual && typeof showToast === 'function') showToast('🔍 正在检查更新...');

    try {
        const base = getRouteBase();
        const res = await fetch(`${base}/app/latest.json?t=${Date.now()}`, {
            headers: { Accept: 'application/json' },
            cache: 'no-store',
            signal: AbortSignal.timeout(8000)
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const release = await res.json();
        const latestVer = String(release.tag_name || '').replace(/^v/i, '');

        if (!latestVer || compareSemver(latestVer, currentAppVersion) <= 0) {
            if (manual && typeof showToast === 'function') {
                showToast(`✅ 当前已是最新版本 v${currentAppVersion}`);
            }
            return;
        }

        pendingUpdateInfo = {
            version: latestVer,
            notes: release.body || `优化播放稳定性与体验（v${latestVer}）`,
            apkUrl: `${base}/app/HiResRadio-latest.apk?v=${encodeURIComponent(latestVer)}`
        };
        openUpdateModal(pendingUpdateInfo);
    } catch (err) {
        if (manual && typeof showToast === 'function') {
            showToast('⚠️ 检查更新失败，请稍后重试');
        }
    }
}

function openUpdateModal(info) {
    const modal = document.getElementById('update-modal');
    if (!modal) return;
    const verBadge = document.getElementById('update-new-version');
    const notesEl = document.getElementById('update-release-notes');
    const progWrap = document.getElementById('update-progress-wrap');
    const installBtn = document.getElementById('update-install-btn');
    if (verBadge) verBadge.textContent = `v${info.version}`;
    if (notesEl) notesEl.textContent = info.notes;
    if (progWrap) progWrap.style.display = 'none';
    if (installBtn) {
        installBtn.disabled = false;
        installBtn.textContent = '立即下载安装';
    }
    modal.classList.add('show');
}

function closeUpdateModal(e) {
    if (e && e.target !== e.currentTarget) return;
    const modal = document.getElementById('update-modal');
    if (modal) modal.classList.remove('show');
}

async function startAppUpdate() {
    if (!pendingUpdateInfo || !pendingUpdateInfo.apkUrl) return;
    const updater = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.AppUpdater;
    if (!updater || typeof updater.downloadAndInstall !== 'function') {
        window.open(pendingUpdateInfo.apkUrl, '_blank', 'noopener');
        return;
    }

    const installBtn = document.getElementById('update-install-btn');
    const progWrap = document.getElementById('update-progress-wrap');
    const progBar = document.getElementById('update-progress-bar');
    const progText = document.getElementById('update-progress-text');

    if (installBtn) {
        installBtn.disabled = true;
        installBtn.textContent = '准备下载...';
    }
    if (progWrap) progWrap.style.display = 'block';
    if (progBar) progBar.style.width = '0%';
    if (progText) progText.textContent = '正在连接服务器...';

    let progressListener = null;
    if (typeof updater.addListener === 'function') {
        progressListener = await updater.addListener('downloadProgress', ev => {
            const pct = ev && typeof ev.progress === 'number' ? ev.progress : 0;
            if (progBar) progBar.style.width = `${pct}%`;
            if (progText) progText.textContent = `正在下载更新包... ${pct}%`;
            if (installBtn) installBtn.textContent = `下载中 ${pct}%`;
        });
    }

    try {
        const result = await updater.downloadAndInstall({ url: pendingUpdateInfo.apkUrl });
        if (result && result.status === 'permission_required') {
            if (typeof showToast === 'function') {
                showToast('请开启「允许安装未知应用」权限后再次点击更新');
            }
            if (installBtn) {
                installBtn.disabled = false;
                installBtn.textContent = '已开启权限，继续更新';
            }
            return;
        }
        if (progBar) progBar.style.width = '100%';
        if (progText) progText.textContent = '下载完成，正在调起安装器...';
        if (installBtn) installBtn.textContent = '安装中...';
    } catch (err) {
        if (typeof showToast === 'function') showToast('❌ 更新包下载失败，请检查网络');
        if (installBtn) {
            installBtn.disabled = false;
            installBtn.textContent = '重试下载';
        }
    } finally {
        if (progressListener && typeof progressListener.remove === 'function') {
            progressListener.remove().catch(() => {});
        }
    }
}
