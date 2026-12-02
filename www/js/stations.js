// ==========================================
// stations.js — 频道数据 + 排序
// (由单文件重构拆出,代码未改动)
// ==========================================

// 统一由 route.js 提供当前线路域名
const IMAGE_BASE_URL = `${getRouteBase()}/file/headicon/`;
const stationList = [
    {
        id: 'random_fm',
        name: '随心漫游',
        artist: 'Roam Freely',
        isRandomFM: true,
        playlistId: '3778678',
        coverUrl: `${IMAGE_BASE_URL}music.png`,
        newUntil: '2126-12-31'
    },
    {
        id: 'western_fm',
        name: '海外流行',
        artist: 'Western Pop',
        isRandomFM: true,
        playlistId: '2809513713',
        coverUrl: `${IMAGE_BASE_URL}west.png`,
        newUntil: '2126-12-31'
    },
    {
        id: 'hot_fm',
        name: '爆款热歌',
        artist: 'Viral Hits',
        isRandomFM: true,
        playlistId: '5338990334',
        coverUrl: `${IMAGE_BASE_URL}RnR.jpg`,
        newUntil: '2126-12-31'
    },
    {
        id: 'xhd',
        rawFolder: '小虎队',
        name: '小虎队',
        artist: 'Little Tiger',
        streamPath: {
            flac: '/listen/小虎队/radio.flac',
            mp3: '/listen/小虎队/radio.mp3'
        },
        coverUrl: `${IMAGE_BASE_URL}1792836980359_1789529255713_xhd.jpg`,
        newUntil: '2026-09-22'
    },
    {
        id: 'mww',
        rawFolder: '莫文蔚',
        name: '莫文蔚',
        artist: 'Karen Mok',
        streamPath: {
            flac: '/listen/莫文蔚/radio.flac',
            mp3: '/listen/莫文蔚/radio.mp3'
        },
        coverUrl: `${IMAGE_BASE_URL}1792836978225_1789441999550_R-C.jpg`,
        newUntil: '2026-09-21'
    },
    {
        id: 'wj',
        rawFolder: '王杰',
        name: '王杰',
        artist: 'Dave Wang',
        streamPath: {
            flac: '/listen/王杰/radio.flac',
            mp3: '/listen/王杰/radio.mp3'
        },
        coverUrl: `${IMAGE_BASE_URL}1792836978122_1789179669690_wj.jpg`,
        newUntil: '2026-09-18'
    },
    {
        id: 'ts',
        rawFolder: 'taylor_swift',
        name: 'Taylor Swift',
        artist: 'Taylor Alison Swift',
        streamPath: {
            flac: '/listen/taylor_swift/radio.flac',
            mp3: '/listen/taylor_swift/radio.mp3'
        },
        coverUrl: `${IMAGE_BASE_URL}1792836977817_1786000767429_109951164260234943.jpg`
    },
    {
        id: 'aa',
        rawFolder: 'adele_adkins',
        name: 'Adele Adkins',
        artist: 'Adele Adkins',
        streamPath: {
            flac: '/listen/adele_adkins/radio.flac',
            mp3: '/listen/adele_adkins/radio.mp3'
        },
        coverUrl: `${IMAGE_BASE_URL}1792836980117_1787899129832_109951168981902999.jpg`
    },
    {
        id: 'beyond',
        rawFolder: 'beyond',
        name: 'Beyond',
        artist: 'Beyond',
        streamPath: {
            flac: '/listen/beyond/radio.flac',
            mp3: '/listen/beyond/radio.mp3'
        },
        coverUrl: `${IMAGE_BASE_URL}1792836983044_tCHxHCgb.jpeg`
    },
    {
        id: 'zs',
        rawFolder: '周深',
        name: '周深',
        artist: 'Charlie',
        streamPath: {
            flac: '/listen/周深/radio.flac',
            mp3: '/listen/周深/radio.mp3'
        },
        coverUrl: `${IMAGE_BASE_URL}1792836981717_1780484936956_20210106155024_h4sAE.jpeg`
    },
    {
        id: 'lzs',
        rawFolder: '李宗盛',
        name: '李宗盛',
        artist: 'Jonathan Lee',
        streamPath: {
            flac: '/listen/李宗盛/radio.flac',
            mp3: '/listen/李宗盛/radio.mp3'
        },
        coverUrl: `${IMAGE_BASE_URL}1792836985625_1787820255341_R-C.jpg`
    },
    {
        id: 'ps',
        rawFolder: '朴树',
        name: '朴树',
        artist: '濮树',
        streamPath: {
            flac: '/listen/朴树/radio.flac',
            mp3: '/listen/朴树/radio.mp3'
        },
        coverUrl: `${IMAGE_BASE_URL}1792836984180_1780485868741_R-C.jpg`
    },
    {
        id: 'wow',
        rawFolder: '魔兽世界',
        name: '魔兽世界',
        artist: 'World of Warcraft',
        streamPath: { mp3: '/listen/魔兽世界/radio.mp3' },
        coverUrl: `${IMAGE_BASE_URL}1792836987068_1777440060527_1920_1200_201106240952341317873.jpg`
    },
    {
        id: 'ow',
        rawFolder: '守望先锋',
        name: '守望先锋',
        artist: 'Overwatch',
        streamPath: {
            flac: '/listen/守望先锋/radio.flac',
            mp3: '/listen/守望先锋/radio.mp3'
        },
        coverUrl: `${IMAGE_BASE_URL}1792836990507_1777441958390_Overwatch-heroes_1680x1050.jpg`
    },
    {
        id: 'yryscmq',
        rawFolder: '一人一首成名曲',
        name: '一人一首成名曲',
        artist: '群星',
        streamPath: {
            flac: '/listen/一人一首成名曲/radio.flac',
            mp3: '/listen/一人一首成名曲/radio.mp3'
        },
        coverUrl: `${IMAGE_BASE_URL}1792836990665_1785989826074_default.jpg`
    },
    {
        id: 'wf',
        rawFolder: '王菲',
        name: '王菲',
        artist: 'Faye Wong',
        streamPath: {
            flac: '/listen/王菲/radio.flac',
            mp3: '/listen/王菲/radio.mp3'
        },
        coverUrl: `${IMAGE_BASE_URL}1792836989089_6Lv1oH0A.jpg`
    },
    {
        id: 'dzq',
        rawFolder: '邓紫棋',
        name: '邓紫棋',
        artist: 'G.E.M.',
        streamPath: {
            flac: '/listen/邓紫棋/radio.flac',
            mp3: '/listen/邓紫棋/radio.mp3'
        },
        coverUrl: `${IMAGE_BASE_URL}1792836998327_1776492332714_Dz3BS2xa3i_.jpg`
    },
    {
        id: 'jay',
        rawFolder: 'jay_chou',
        name: '周杰伦',
        artist: 'Jay Chou',
        streamPath: { mp3: '/listen/jay_chou/radio.mp3' },
        coverUrl: `${IMAGE_BASE_URL}1792836991140_6JlVrydY.jpg`
    },
    {
        id: 'cyx',
        rawFolder: '陈奕迅',
        name: '陈奕迅',
        artist: 'Eason Chan',
        streamPath: {
            flac: '/listen/陈奕迅/radio.flac',
            mp3: '/listen/陈奕迅/radio.mp3'
        },
        coverUrl: `${IMAGE_BASE_URL}1792837000028_1776235835218_20190529142104_YiaWM.jpeg`
    },
    {
        id: 'tz',
        rawFolder: '陶喆',
        name: '陶喆',
        artist: 'David Zee Tao',
        streamPath: {
            flac: '/listen/陶喆/radio.flac',
            mp3: '/listen/陶喆/radio.mp3'
        },
        coverUrl: `${IMAGE_BASE_URL}1792836993957_1777362029101_t01408cbbf5b1ed8597.jpg`
    },
    {
        id: 'wlh',
        rawFolder: '王力宏',
        name: '王力宏',
        artist: 'Wang Leehom',
        streamPath: {
            flac: '/listen/王力宏/radio.flac',
            mp3: '/listen/王力宏/radio.mp3'
        },
        coverUrl: `${IMAGE_BASE_URL}1792836993478_1777363302514_20181105110335661.png`
    },
    {
        id: 'zgr',
        rawFolder: '张国荣',
        name: '张国荣',
        artist: 'Leslie Cheung',
        streamPath: {
            flac: '/listen/张国荣/radio.flac',
            mp3: '/listen/张国荣/radio.mp3'
        },
        coverUrl: `${IMAGE_BASE_URL}1792836999624_uTjTgTLj.jpg`
    },
    {
        id: 'lj',
        rawFolder: '李健',
        name: '李健',
        artist: 'Li Jian',
        streamPath: {
            flac: '/listen/李健/radio.flac',
            mp3: '/listen/李健/radio.mp3'
        },
        coverUrl: `${IMAGE_BASE_URL}1792836999708_Rjf04UCe.jpg`
    },
    {
        id: 'syz',
        rawFolder: '孙燕姿',
        name: '孙燕姿',
        artist: 'Stefanie Sun',
        streamPath: {
            flac: '/listen/孙燕姿/radio.flac',
            mp3: '/listen/孙燕姿/radio.mp3'
        },
        coverUrl: `${IMAGE_BASE_URL}1792836998894_1776234015421_Img248925992.jpg`
    },
    {
        id: 'ljj',
        rawFolder: '林俊杰',
        name: '林俊杰',
        artist: 'JJ Lin',
        streamPath: {
            flac: '/listen/林俊杰/radio.flac',
            mp3: '/listen/林俊杰/radio.mp3'
        },
        coverUrl: `${IMAGE_BASE_URL}1792836998479_n4O5gxqT.jpg`
    },
    {
        id: 'ldh',
        rawFolder: '刘德华',
        name: '刘德华',
        artist: 'Andy Lau',
        streamPath: {
            flac: '/listen/刘德华/radio.flac',
            mp3: '/listen/刘德华/radio.mp3'
        },
        coverUrl: `${IMAGE_BASE_URL}1792837001394_uvCLXTuI.jpg`
    },
    {
        id: 'zxy',
        rawFolder: '张学友',
        name: '张学友',
        artist: 'Jacky Cheung',
        streamPath: {
            flac: '/listen/张学友/radio.flac',
            mp3: '/listen/张学友/radio.mp3'
        },
        coverUrl: `${IMAGE_BASE_URL}1792837003656_y4K4qmjJ.jpg`
    },
    {
        id: 'tyl',
        rawFolder: '谭咏麟',
        name: '谭咏麟',
        artist: 'Alan Tam',
        streamPath: { mp3: '/listen/谭咏麟/radio.mp3' },
        coverUrl: `${IMAGE_BASE_URL}1792837005085_TSaIlfyj.jpg`
    },
    {
        id: 'lb',
        rawFolder: '梁博',
        name: '梁博',
        artist: 'Bruce Liang',
        streamPath: {
            flac: '/listen/梁博/radio.flac',
            mp3: '/listen/梁博/radio.mp3'
        },
        coverUrl: `${IMAGE_BASE_URL}1792837011284_1776307310621_20190629113135_jLfx2.jpeg`
    },
    {
        id: 'lvda',
        rawFolder: '纯音乐',
        name: 'La Voix Des Anges',
        artist: 'Dominica',
        streamPath: {
            flac: '/listen/纯音乐/radio.flac',
            mp3: '/listen/纯音乐/radio.mp3'
        },
        coverUrl: `${IMAGE_BASE_URL}1792837007626_1789220147775_1.jpg`
    },
    {
        id: 'gta5',
        rawFolder: 'gta_5',
        name: '洛圣都广播 (GTA 5)',
        artist: 'Los Santos FM',
        streamPath: { mp3: '/listen/gta_5/radio.mp3' },
        coverUrl: `${IMAGE_BASE_URL}1792837006599_1hbUr1zi.jpg`
    },
    {
        id: 'vc',
        rawFolder: 'vice_city',
        name: '罪恶都市 (Vice City)',
        artist: 'Vice City FM',
        streamPath: { mp3: '/listen/vice_city/radio.mp3' },
        coverUrl: `${IMAGE_BASE_URL}1792837006214_1776329925343_20140606114648-183324739.jpg`
    }
];

// ==========================================
// 🆕 L6: 频道列表排序
// 有效期内的新频道(newUntil 字段)置顶,其余按 拼音/字母 混合序;
// 列表渲染与「上一台/下一台」切台共用此顺序,所见即所得
// ==========================================
const stationCollator = new Intl.Collator('zh-Hans-CN');
function isNewStation(s) {
    return !!(s.newUntil && Date.now() < new Date(`${s.newUntil}T23:59:59+08:00`).getTime());
}
function sortStationList(list) {
    const base = `${getRouteBase()}/file/headicon/`;
    list.forEach(s => {
        if (s.coverUrl && s.coverUrl.includes('/file/headicon/')) {
            s.coverUrl = `${base}${s.coverUrl.split('/file/headicon/').pop()}`;
        }
    });
    list.sort((a, b) => {
        const na = isNewStation(a) ? 0 : 1, nb = isNewStation(b) ? 0 : 1;
        if (na !== nb) return na - nb; // 新频道永远在前
        // 英文名一组(字母序)在前,中文名一组(拼音序)在后;
        // zh collation 原生会把拉丁字母排到汉字之后,这里显式纠正
        const la = /^[a-zA-Z]/.test(a.name) ? 0 : 1;
        const lb = /^[a-zA-Z]/.test(b.name) ? 0 : 1;
        if (la !== lb) return la - lb;
        return stationCollator.compare(a.name, b.name);
    });
}
try {
    const cachedRaw = localStorage.getItem('radioCachedStations');
    if (cachedRaw) {
        const cached = JSON.parse(cachedRaw);
        if (Array.isArray(cached) && cached.length > 0 && cached[0] && cached[0].id) {
            stationList.splice(0, stationList.length, ...cached);
        }
    }
} catch (e) {}
sortStationList(stationList);
