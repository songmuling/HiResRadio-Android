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
    document.querySelectorAll('.route-opt').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.route === cur);
    });
    const statusLink = document.getElementById('status-dock-link');
    if (statusLink) statusLink.href = `${getRouteBase()}/status`;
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
        selectStation(currentStationId, wasPlaying);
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
});
