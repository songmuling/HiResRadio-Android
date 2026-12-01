// ==========================================
// theme.js — 动态环境光:封面取色/主题应用
// (由单文件重构拆出,代码未改动)
// ==========================================

        // ==========================================
        // 🎨 T1: 动态环境光主题
        // 从当前频道封面提取主色(24px 缩样 + 色相分桶按鲜艳度加权),
        // 驱动页面环境光晕 / deck 辉光 / 封面外圈辉光;
        // 灰度封面或图片加载失败时回退到按频道 id 稳定哈希的预设色板。
        // 控制件保持赛博青品牌色不变,只有"灯光"跟随频道。
        // ==========================================
        const stationThemeCache = new Map();

        function rgbToHsl(r, g, b) {
            const max = Math.max(r, g, b), min = Math.min(r, g, b);
            let h = 0, s = 0;
            const l = (max + min) / 2;
            if (max !== min) {
                const d = max - min;
                s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
                if (max === r) h = ((g - b) / d + (g < b ? 6 : 0));
                else if (max === g) h = (b - r) / d + 2;
                else h = (r - g) / d + 4;
                h *= 60;
            }
            return [h, s, l];
        }

        function hslToRgb(h, s, l) {
            h = ((h % 360) + 360) % 360;
            const c = (1 - Math.abs(2 * l - 1)) * s;
            const x = c * (1 - Math.abs((h / 60) % 2 - 1));
            const m = l - c / 2;
            let r, g, b;
            if (h < 60) [r, g, b] = [c, x, 0];
            else if (h < 120) [r, g, b] = [x, c, 0];
            else if (h < 180) [r, g, b] = [0, c, x];
            else if (h < 240) [r, g, b] = [0, x, c];
            else if (h < 300) [r, g, b] = [x, 0, c];
            else [r, g, b] = [c, 0, x];
            return [(r + m) * 255 | 0, (g + m) * 255 | 0, (b + m) * 255 | 0];
        }

        // 提取封面两个主题色:最鲜艳色相桶为主色,次鲜艳为辅色;保证亮度/饱和度适合做辉光
        function extractCoverColors(img) {
            const c = document.createElement('canvas');
            c.width = c.height = 24;
            const ctx = c.getContext('2d');
            ctx.drawImage(img, 0, 0, 24, 24);
            const d = ctx.getImageData(0, 0, 24, 24).data;
            const buckets = Array.from({ length: 12 }, () => ({ r: 0, g: 0, b: 0, w: 0 }));
            for (let i = 0; i < d.length; i += 4) {
                const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
                const [h, s, l] = rgbToHsl(r, g, b);
                if (s < 0.18 || l < 0.1 || l > 0.92) continue; // 跳过灰/黑/白像素
                const w = s * (1 - Math.abs(l - 0.5) * 2);    // 越鲜艳越有话语权
                const bk = buckets[Math.floor(h / 30) % 12];
                bk.r += r * w; bk.g += g * w; bk.b += b * w; bk.w += w;
            }
            const ranked = buckets.filter(bk => bk.w > 0)
                .sort((a, b) => b.w - a.w);
            if (!ranked.length) return null; // 灰度封面
            const pick = bk => {
                let [h, s, l] = rgbToHsl(bk.r / bk.w, bk.g / bk.w, bk.b / bk.w);
                s = Math.max(0.55, Math.min(0.9, s));
                l = Math.max(0.45, Math.min(0.62, l));
                return hslToRgb(h, s, l);
            };
            const c1 = pick(ranked[0]);
            // 辅色:取色相差足够远的次鲜艳桶,没有就把主色转 40°
            const h1 = rgbToHsl(c1[0] / 255, c1[1] / 255, c1[2] / 255)[0];
            const far = ranked.find(bk => {
                const h2 = rgbToHsl(bk.r / bk.w, bk.g / bk.w, bk.b / bk.w)[0];
                const dh = Math.abs(h2 - h1);
                return Math.min(dh, 360 - dh) > 50;
            });
            const c2 = far ? pick(far) : hslToRgb(h1 + 40, 0.6, 0.55);
            return { c1, c2 };
        }

        function extractStationColors(station, cb) {
            if (stationThemeCache.has(station.id)) {
                cb(stationThemeCache.get(station.id));
                return;
            }
            let done = false;
            const finish = colors => {
                if (done) return;
                done = true;
                stationThemeCache.set(station.id, colors);
                cb(colors);
            };
            const img = new Image();
            img.crossOrigin = 'anonymous'; // 图床已带 ACAO:*,允许读像素
            img.onload = () => {
                let colors = null;
                try { colors = extractCoverColors(img); } catch (e) { /* CORS 或解码失败 */ }
                finish(colors || fallbackThemeColors(station.id));
            };
            img.onerror = () => finish(fallbackThemeColors(station.id));
            // 兜底:图片请求悬挂时 4s 后直接用回退色板,不让灯光停在熄灭状态
            setTimeout(() => finish(fallbackThemeColors(station.id)), 4000);
            img.src = station.coverUrl;
        }

        // 回退色板:按频道 id 稳定哈希到一组调校好的暗夜霓虹色,每次进来颜色一致
        function fallbackThemeColors(id) {
            let hash = 0;
            for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
            const hues = [165, 330, 45, 265, 205, 15];
            const h1 = hues[Math.abs(hash) % hues.length];
            return { c1: hslToRgb(h1, 0.7, 0.55), c2: hslToRgb(h1 + 45, 0.65, 0.5) };
        }

        let themeFadeTimer = null;
        function applyStationTheme(station) {
            const bg = document.getElementById('ambient-bg');
            // 先把光晕淡出,换好颜色再淡入,避免颜色跳变
            if (bg) bg.style.opacity = '0';
            clearTimeout(themeFadeTimer);
            themeFadeTimer = setTimeout(() => {
                extractStationColors(station, ({ c1, c2 }) => {
                    const root = document.documentElement.style;
                    root.setProperty('--amb-a', `rgba(${c1[0]},${c1[1]},${c1[2]},0.15)`);
                    root.setProperty('--amb-b', `rgba(${c2[0]},${c2[1]},${c2[2]},0.10)`);
                    root.setProperty('--amb-glow', `rgba(${c1[0]},${c1[1]},${c1[2]},0.13)`);
                    if (bg) bg.style.opacity = '1';
                });
            }, bg ? 400 : 0);
        }
