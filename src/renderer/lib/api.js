// Renderer-side API facade.
//
// Inside Electron this proxies every call to the preload bridge (window.void).
// In a plain browser it falls back to a rich in-memory mock so the UI can be
// developed, previewed and screenshotted without launching Electron.

const bridge = typeof window !== 'undefined' ? window.void : null;

export const isElectron = Boolean(bridge);

// v1.0.13: tiny inline mirror of the theme contract for the browser
// preview (this facade is deliberately dependency-free; the Electron
// settings service and lib/theme.js normalize the same way).
function normalizeMockTheme(raw) {
  const theme = raw && typeof raw === 'object' ? raw : {};
  return {
    mode: theme.mode === 'light' ? 'light' : 'dark',
    accent: /^#[0-9a-f]{6}$/i.test(theme.accent || '')
      ? String(theme.accent).toLowerCase()
      : '#7c5cff'
  };
}

function createMock() {
  const listeners = {
    launcherProgress: new Set(),
    launcherLog: new Set(),
    launcherStatus: new Set(),
    modrinthProgress: new Set(),
    jdkProgress: new Set(),
    updateStatus: new Set(),
    modsProgress: new Set(),
    packsProgress: new Set()
  };
  const emit = (key, payload) => listeners[key].forEach((callback) => callback(payload));
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const now = Date.now();
  const iso = (daysAgo) => new Date(now - daysAgo * 86400000).toISOString();

  const MOD_HITS = [
    { projectId: 'mod-sodium', slug: 'sodium', title: 'Sodium', description: 'A modern rendering engine for Minecraft which greatly improves performance on a wide range of hardware.', author: 'jellysquid3', downloads: 4200000, follows: 22000, categories: ['optimization', 'fabric'], versions: ['1.21.4', '1.21.1', '1.20.6', '1.20.4', '1.20.1', '1.19.4'], latestVersion: '1.21.4' },
    { projectId: 'mod-lithium', slug: 'lithium', title: 'Lithium', description: 'Optimizes a number of systems in the game (physics, mob AI, block ticking) without changing vanilla behaviour.', author: 'CaffeineMC', downloads: 1900000, follows: 12000, categories: ['optimization', 'fabric'], versions: ['1.21.4', '1.21.1', '1.20.1', '1.19.2'], latestVersion: '1.21.4' },
    { projectId: 'mod-iris', slug: 'iris', title: 'Iris Shaders', description: 'A shaders mod designed to work alongside Sodium, bringing modern shader packs to a wide range of hardware.', author: 'coderbot', downloads: 3600000, follows: 18000, categories: ['optimization', 'utility', 'fabric'], versions: ['1.21.4', '1.20.1'], latestVersion: '1.21.4' },
    { projectId: 'mod-fabric-api', slug: 'fabric-api', title: 'Fabric API', description: 'Lightweight and modular API providing common hooks and intercompatibility measures utilized by mods.', author: 'FabricMC', downloads: 8100000, follows: 31000, categories: ['library', 'utility', 'fabric'], versions: ['1.21.4', '1.20.1', '1.19.4'], latestVersion: '1.21.4' },
    { projectId: 'mod-modmenu', slug: 'modmenu', title: 'Mod Menu', description: 'Adds a mod menu to view the list of mods you have installed, with metadata and configuration entrypoints.', author: 'Prospector', downloads: 5200000, follows: 16000, categories: ['utility', 'fabric'], versions: ['1.21.4', '1.20.1'], latestVersion: '1.21.4' },
    { projectId: 'mod-appleskin', slug: 'appleskin', title: 'AppleSkin', description: 'Food/hunger-related HUD improvements: saturation overlay and food value tooltips.', author: 'squeek502', downloads: 3000000, follows: 9000, categories: ['food', 'utility', 'fabric'], versions: ['1.21.4', '1.20.1'], latestVersion: '1.21.4' },
    { projectId: 'mod-minimap', slug: 'xaeros-minimap', title: "Xaero's Minimap", description: 'Adds a highly customizable minimap with waypoints, cave mode, and world map integration.', author: 'xaero96', downloads: 2400000, follows: 8500, categories: ['utility', 'adventure', 'fabric'], versions: ['1.21.4', '1.20.1'], latestVersion: '1.21.4' },
    { projectId: 'mod-immediatelyfast', slug: 'immediatelyfast', title: 'ImmediatelyFast', description: 'Optimizes immediate mode rendering with modern batched buffers for higher FPS.', author: 'RaphiMC', downloads: 1400000, follows: 5400, categories: ['optimization', 'fabric'], versions: ['1.21.4', '1.20.1'], latestVersion: '1.21.4' },
    { projectId: 'mod-entityculling', slug: 'entityculling', title: 'Entity Culling', description: 'Skips rendering entities that are not visible, using async raytracing on the CPU.', author: 'tr7zw', downloads: 2200000, follows: 7300, categories: ['optimization', 'fabric'], versions: ['1.21.4', '1.20.1'], latestVersion: '1.21.4' },
    { projectId: 'mod-ferritecore', slug: 'ferrite-core', title: 'FerriteCore', description: 'Memory usage optimizations that reduce the RAM footprint by a significant margin.', author: 'malte0811', downloads: 2600000, follows: 6100, categories: ['optimization', 'fabric'], versions: ['1.21.4', '1.20.1'], latestVersion: '1.21.4' }
  ];

  const MODPACK_HITS = [
    { projectId: 'pk-fabo', slug: 'fabulously-optimized', title: 'Fabulously Optimized', description: 'A feature-packed, performant Fabric modpack that keeps the vanilla feel while boosting FPS and fixing annoyances.', author: 'robotkoer', downloads: 1200000, follows: 4100, categories: ['optimization', 'fabric'], versions: ['1.21.4', '1.21.1', '1.20.1'], latestVersion: '1.21.4' },
    { projectId: 'pk-adrenaline', slug: 'adrenaline', title: 'Adrenaline', description: 'Performance-focused modpack with aggressive optimizations that stays fully vanilla-compatible.', author: 'AdrenalineMC', downloads: 420000, follows: 1500, categories: ['optimization', 'fabric'], versions: ['1.21.4', '1.20.1'], latestVersion: '1.21.4' },
    { projectId: 'pk-additive', slug: 'additive', title: 'Additive', description: 'A vanilla+ modpack adding quality of life, world generation and visual improvements without leaving the base game.', author: 'Starmute', downloads: 380000, follows: 1300, categories: ['vanilla+', 'fabric'], versions: ['1.21.1', '1.20.1'], latestVersion: '1.21.1' },
    { projectId: 'pk-simply-opt', slug: 'simply-optimized', title: 'Simply Optimized', description: 'Minimal modpack that only includes performance mods. No gameplay changes, maximum frames.', author: 'RaptorClaws', downloads: 610000, follows: 2100, categories: ['optimization', 'fabric'], versions: ['1.21.4', '1.20.1'], latestVersion: '1.21.4' },
    { projectId: 'pk-cobblemon', slug: 'cobblemon-pack', title: 'Cobblemon Official Modpack', description: 'The official modpack for the Cobblemon mod: a Minecraft take on creature catching and battling.', author: 'Cobblemon Team', downloads: 900000, follows: 3500, categories: ['adventure', 'fabric'], versions: ['1.21.1', '1.20.1'], latestVersion: '1.21.1' }
  ];

  const PACK_HITS = [
    { projectId: 'rp-faithful-32x', slug: 'faithful-32x', title: 'Faithful 32x', description: 'The classic 32x version of Faithful — stays true to vanilla while doubling the resolution.', author: 'Faithful Team', downloads: 3100000, follows: 4200, categories: ['32x', 'vanilla-like'], versions: ['1.21.4', '1.21.1', '1.20.6', '1.20.1', '1.19.4'], latestVersion: '1.21.4', projectType: 'resourcepack' },
    { projectId: 'rp-bare-bones', slug: 'bare-bones', title: 'Bare Bones', description: 'Keeps the vanilla feel but makes everything look cleaner, brighter and more minimal.', author: 'RobotPants', downloads: 4100000, follows: 5200, categories: ['16x', 'vanilla-like'], versions: ['1.21.4', '1.20.1', '1.19.4'], latestVersion: '1.21.4', projectType: 'resourcepack' },
    { projectId: 'rp-fresh-animations', slug: 'fresh-animations', title: 'Fresh Animations', description: 'Gives every mob brand new, smoother and livelier animations while staying faithful.', author: 'FreshLX', downloads: 2900000, follows: 3800, categories: ['16x', 'vanilla-like'], versions: ['1.21.1', '1.20.1'], latestVersion: '1.21.1', projectType: 'resourcepack' },
    { projectId: 'rp-mizunos', slug: 'mizunos-16-craft', title: "Mizuno's 16 Craft", description: 'A hand-drawn 16x pack with a warm, cosy and detailed cartoon look.', author: 'Mizuno', downloads: 1500000, follows: 2600, categories: ['16x', 'cartoon'], versions: ['1.20.1', '1.19.4'], latestVersion: '1.20.1', projectType: 'resourcepack' },
    { projectId: 'rp-better-leaves', slug: 'better-leaves', title: 'Better Leaves', description: 'Fluffier, denser foliage that makes forests and jungles feel alive.', author: 'Fritznet', downloads: 940000, follows: 1500, categories: ['16x', 'vanilla-like'], versions: ['1.21.4', '1.20.1'], latestVersion: '1.21.4', projectType: 'resourcepack' },
    { projectId: 'rp-epic-adventures', slug: 'epic-adventures', title: 'Epic Adventures', description: 'A semi-realistic 128x pack that turns Minecraft into a rugged survival world.', author: 'Fritznet', downloads: 760000, follows: 1200, categories: ['128x', 'semi-realistic'], versions: ['1.20.1', '1.19.2'], latestVersion: '1.20.1', projectType: 'resourcepack' }
  ];

  const SHADER_HITS = [
    { projectId: 'sh-complementary', slug: 'complementary-reimagined', title: 'Complementary Reimagined', description: 'The go-to shader for a polished vanilla look — volumetric light, soft water and stable performance.', author: 'EminGT', downloads: 6200000, follows: 9800, categories: ['ultra', 'semi-realistic'], versions: ['1.21.4', '1.21.1', '1.20.1', '1.19.4'], latestVersion: '1.21.4', projectType: 'shader' },
    { projectId: 'sh-bsl', slug: 'bsl-shaders', title: 'BSL Shaders', description: 'A timeless shader with warm tones, soft shadows and endless configurability.', author: 'capttatsu', downloads: 8100000, follows: 12000, categories: ['high', 'semi-realistic'], versions: ['1.21.4', '1.20.1', '1.19.2'], latestVersion: '1.21.4', projectType: 'shader' },
    { projectId: 'sh-photon', slug: 'photon', title: 'Photon', description: 'A modern shader tuned for realism at medium settings — great on mid-range GPUs.', author: 'sixthsurge', downloads: 1100000, follows: 2400, categories: ['medium', 'semi-realistic'], versions: ['1.21.4', '1.20.1'], latestVersion: '1.21.4', projectType: 'shader' },
    { projectId: 'sh-makeup', slug: 'makeup-ultra-fast', title: 'MakeUp - Ultra Fast', description: 'Shaders that run on anything — even integrated graphics and potato PCs.', author: 'XavierFST', downloads: 2600000, follows: 3100, categories: ['low', 'potato'], versions: ['1.20.1', '1.19.4'], latestVersion: '1.20.1', projectType: 'shader' },
    { projectId: 'sh-solas', slug: 'solas', title: 'Solas', description: 'A gorgeous fantasy shader with dramatic skies, auroras and glowing foliage.', author: 'Septonious', downloads: 1400000, follows: 2000, categories: ['high', 'fantasy'], versions: ['1.21.1', '1.20.1'], latestVersion: '1.21.1', projectType: 'shader' }
  ];

  const state = {
    instances: [
      { id: 'inst-vanilla', name: 'Vanilla 1.21', version: '1.21.4', loader: 'vanilla', loaderVersion: null, ramMB: 2048, javaArgs: '', iconColor: '#4f8cff', modpack: null, createdAt: iso(20), lastPlayed: iso(1) },
      { id: 'inst-fabric', name: 'Fabric Perf', version: '1.20.1', loader: 'fabric', loaderVersion: '0.16.9', ramMB: 4096, javaArgs: '', iconColor: '#7c5cff', modpack: null, createdAt: iso(12), lastPlayed: iso(0.2) },
      { id: 'inst-quilt', name: 'Quilt Sandbox', version: '1.20.1', loader: 'quilt', loaderVersion: '0.28.1', ramMB: 4096, javaArgs: '', iconColor: '#3ddc97', modpack: null, createdAt: iso(6), lastPlayed: null }
    ],
    accounts: [
      { id: 'acc-1', name: 'Steve', uuid: 'b50ad385-829d-3141-a216-7e7d7539ba7f', type: 'offline', createdAt: iso(30) }
    ],
    activeId: 'acc-1',
    settings: { ramMB: 2048, javaPath: '', javaArgs: '-XX:+UseG1GC', width: 854, height: 480, keepConsoleOpen: true, theme: { mode: 'dark', accent: '#7c5cff' } },
    packs: {
      'inst-vanilla': [
        { file: 'faithful-32x-1.20.1.zip', type: 'resourcepack', size: 4120000, modified: now - 5 * 86400000, projectId: 'rp-faithful-32x', title: 'Faithful 32x', version: '1.20.1-v3.2' },
        { file: 'bare-bones-1.20.1.zip', type: 'resourcepack', size: 1980000, modified: now - 9 * 86400000, projectId: 'rp-bare-bones', title: 'Bare Bones', version: '1.20.1-v1.8' }
      ],
      'inst-fabric': [
        { file: 'complementary-reimagined-r5.2.2.zip', type: 'shader', size: 5610000, modified: now - 21 * 86400000, projectId: 'sh-complementary', title: 'Complementary Reimagined', version: 'r5.2.2' }
      ],
      'inst-quilt': []
    },
    mods: {
      'inst-vanilla': [],
      'inst-fabric': [
        {
          file: 'fabric-api-0.92.2+1.20.1.jar',
          enabled: true,
          size: 2214000,
          modified: now - 86400000,
          meta: { loader: 'fabric', modId: 'fabric-api', modName: 'Fabric API', modVersion: '0.92.2+1.20.1', depends: {}, envClient: null }
        },
        {
          file: 'sodium-fabric-0.5.8+mc1.20.1.jar',
          enabled: true,
          size: 952000,
          modified: now - 86400000,
          meta: { loader: 'fabric', modId: 'sodium', modName: 'Sodium', modVersion: '0.5.8+mc1.20.1', depends: { 'fabric-api': '*' }, envClient: null }
        },
        {
          file: 'sodium-fabric-0.5.6+mc1.20.1.jar.disabled',
          enabled: false,
          size: 948000,
          modified: now - 12 * 86400000,
          meta: { loader: 'fabric', modId: 'sodium', modName: 'Sodium', modVersion: '0.5.6+mc1.20.1', depends: {}, envClient: null }
        },
        {
          file: 'jei-fabric-1.20.1-15.3.0.4.jar',
          enabled: true,
          size: 584000,
          modified: now - 2 * 86400000,
          meta: { loader: 'fabric', modId: 'jei', modName: 'Just Enough Items (JEI)', modVersion: '15.3.0.4+1.20.1', depends: { 'fabric-api': '*', modmenu: '*' }, envClient: null }
        },
        {
          file: 'journeymap-fabric-1.20.1-5.9.7.jar',
          enabled: true,
          size: 1890000,
          modified: now - 3 * 86400000,
          meta: { loader: 'fabric', modId: 'journeymap', modName: 'JourneyMap', modVersion: '5.9.7+1.20.1', depends: { 'fabric-api': '>=0.100.0' }, envClient: null }
        }
      ],
      'inst-quilt': []
    }
  };

  const MC_VERSIONS = [
    { id: '1.21.4', type: 'release', releaseTime: iso(8) },
    { id: '1.21.3', type: 'release', releaseTime: iso(35) },
    { id: '1.21.1', type: 'release', releaseTime: iso(95) },
    { id: '1.21', type: 'release', releaseTime: iso(120) },
    { id: '1.20.6', type: 'release', releaseTime: iso(180) },
    { id: '1.20.4', type: 'release', releaseTime: iso(230) },
    { id: '1.20.1', type: 'release', releaseTime: iso(320) },
    { id: '1.19.4', type: 'release', releaseTime: iso(480) },
    { id: '1.19.2', type: 'release', releaseTime: iso(540) },
    { id: '1.18.2', type: 'release', releaseTime: iso(690) },
    { id: '1.17.1', type: 'release', releaseTime: iso(820) },
    { id: '1.16.5', type: 'release', releaseTime: iso(950) },
    { id: '25w02a', type: 'snapshot', releaseTime: iso(3) }
  ];

  // v1.0.12: Forge/NeoForge builds are per Minecraft version (their
  // metadata is grouped by game version); Fabric/Quilt keep a flat list.
  // The versions mirror real builds so the compatibility notices look
  // right in the browser preview.
  const loaderVersions = {
    fabric: ['0.16.10', '0.16.9', '0.16.7', '0.16.5', '0.16.4'].map((version) => ({ version, stable: true })),
    quilt: ['0.28.1', '0.28.0', '0.27.0'].map((version) => ({ version, stable: true })),
    forge: {
      '1.21.4': [{ version: '54.1.22', stable: true, recommended: false, latest: true }, { version: '54.1.19', stable: true }],
      '1.21.1': [{ version: '52.0.63', stable: true, recommended: true, latest: true }, { version: '52.0.61', stable: true }],
      '1.20.6': [{ version: '50.2.17', stable: true, recommended: true, latest: true }],
      '1.20.1': [
        { version: '47.4.32', stable: true, recommended: true, latest: true },
        { version: '47.4.31', stable: true },
        { version: '47.4.29', stable: true }
      ],
      '1.16.5': [{ version: '36.2.42', stable: true, recommended: true, latest: true }],
      '1.13.2': [{ version: '25.0.223', stable: true, latest: true }]
    },
    neoforge: {
      '1.21.4': [{ version: '21.4.161', stable: true, recommended: true, latest: true }, { version: '21.4.158', stable: true }],
      '1.21.1': [{ version: '21.1.269', stable: true, recommended: true, latest: true }, { version: '21.1.268', stable: true }],
      '1.20.4': [{ version: '20.4.253', stable: true, recommended: true, latest: true }],
      '1.20.1': [{ version: '47.1.106', stable: true, recommended: true, latest: true }]
    }
  };

  // Mirrors services/forge.js checkCompatibility(): era floors + per-MC
  // builds + a human reason for the create-instance form.
  const MOCK_LOADER_LABELS = { fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge' };
  const checkLoaderCompat = (mcVersion, loader, loaderVersion) => {
    if (!loader || loader === 'vanilla') {
      return { loader: 'vanilla', mcVersion, compatible: true, reason: null, versions: [] };
    }
    let versions;
    if (loader === 'fabric' || loader === 'quilt') {
      versions = (loaderVersions[loader] || []).map((entry) => ({ ...entry }));
    } else if (loader === 'forge' || loader === 'neoforge') {
      versions = (loaderVersions[loader][mcVersion] || []).map((entry) => ({ ...entry }));
    } else {
      throw new Error(`Unsupported loader: ${loader}`);
    }
    if (!versions.length) {
      return {
        loader,
        mcVersion,
        compatible: false,
        reason: `No ${MOCK_LOADER_LABELS[loader] || loader} build exists for Minecraft ${mcVersion}.`,
        versions
      };
    }
    if (loaderVersion && !versions.some((entry) => entry.version === loaderVersion)) {
      return {
        loader,
        mcVersion,
        compatible: false,
        reason: `${MOCK_LOADER_LABELS[loader] || loader} ${loaderVersion} is not available for Minecraft ${mcVersion}.`,
        versions
      };
    }
    return { loader, mcVersion, compatible: true, reason: null, versions };
  };

  const uuidFor = (name) => {
    let hash = 5381;
    for (let i = 0; i < name.length; i++) hash = (hash * 33) ^ name.charCodeAt(i);
    const hex = (hash >>> 0).toString(16).padStart(8, '0').repeat(4).slice(0, 32);
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-3${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
  };

  const fakeVersions = (projectId) =>
    [0, 1, 2].map((i) => ({
      id: `${projectId}-v${3 - i}`,
      name: `${projectId} build ${3 - i}`,
      versionNumber: `${(1 + (3 - i) * 0.1).toFixed(1)}.0+1.20.1`,
      versionType: i === 0 ? 'release' : 'beta',
      gameVersions: ['1.21.4', '1.20.1'],
      loaders: ['fabric', 'quilt'],
      dateCreated: new Date(Date.now() - i * 604800000).toISOString(),
      changelog: '',
      files: [
        {
          url: 'https://cdn.modrinth.com/mock/file.jar',
          filename: `${projectId}-${3 - i}.jar`,
          primary: true,
          size: 800000 + i * 50000,
          hashes: {}
        }
      ]
    }));

  // Offline-friendly preview images for the pack browser (v1.0.11): SVG
  // data URLs render in <img> without any network, so the browser preview
  // and its screenshots show real-looking pack tiles.
  const GRADIENTS = [
    ['#7c5cff', '#4f8cff'],
    ['#22d3ee', '#3ddc97'],
    ['#ffb020', '#ff5470'],
    ['#f472b6', '#7c5cff'],
    ['#4f8cff', '#22d3ee'],
    ['#3ddc97', '#ffb020']
  ];
  const packSvg = (title, index, variant = 0) => {
    const [from, to] = GRADIENTS[(index + variant) % GRADIENTS.length];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="480" height="300" fill="url(#g)"/><circle cx="400" cy="72" r="34" fill="#ffd977" opacity="0.9"/><path d="M0 210 L120 140 L210 205 L320 150 L480 235 L480 300 L0 300 Z" fill="#07090d" opacity="0.4"/><path d="M0 250 L150 190 L280 245 L400 205 L480 260 L480 300 L0 300 Z" fill="#07090d" opacity="0.55"/><text x="24" y="270" font-family="Arial, sans-serif" font-size="26" font-weight="bold" fill="#ffffff" opacity="0.92">${title}</text></svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  };

  const packHitIndex = (hit) => PACK_HITS.findIndex((p) => p.projectId === hit.projectId);

  const fakePackVersions = (hit, type) =>
    [0, 1, 2].map((i) => ({
      id: `${hit.projectId}-v${3 - i}`,
      name: `${hit.title} ${['1.2', '1.1', '1.0'][i]}`,
      versionNumber: i === 0 ? hit.latestVersion : `${hit.latestVersion}-rev${3 - i}`,
      versionType: i === 0 ? 'release' : 'beta',
      gameVersions: hit.versions.slice(0, 2),
      loaders: type === 'shader' ? ['iris'] : ['minecraft'],
      dateCreated: new Date(Date.now() - i * 604800000).toISOString(),
      changelog: '',
      files: [
        {
          url: 'https://cdn.modrinth.com/mock/pack.zip',
          filename: `${hit.slug}-${i === 0 ? hit.latestVersion : `rev${3 - i}`}.zip`,
          primary: true,
          size: 1900000 + i * 120000,
          hashes: {}
        }
      ]
    }));

  let running = false;
  let runningInstance = null;
  let launchTimers = [];

  // Managed JDK state (browser preview pretends Temurin 21 is installed).
  let jdkBusy = false;
  let jdkManaged = [
    {
      major: 21,
      version: '21.0.13.1+2-LTS',
      releaseName: 'jdk-21.0.13.1+2',
      javaPath: '/opt/temurin-21/bin/java',
      installedAt: new Date(now - 3 * 86400000).toISOString()
    }
  ];

  // Self-update state: the browser preview pretends v1.0.14 just shipped so
  // the update notification card can be developed and screenshotted.
  let updateState = {
    status: 'available',
    version: '1.0.14',
    notes: {
      added: [
        'Theme & accent customization: dark and light modes plus a full accent palette in Settings > Appearance',
        'Forge and NeoForge support: pick a loader build when creating an instance — the installer runs automatically at first launch',
        'Minecraft <-> modloader compatibility checks with clear reasons before you create an instance',
        'Packs view: browse, preview and one-click install resource packs and shaders from Modrinth',
        'Version management: check every installed pack for updates and update all with one click'
      ],
      changed: [
        'Pack progress and previews share the Modrinth download pipeline (sha1 verified)'
      ],
      fixed: [],
      removed: [],
      other: []
    }
  };

  return {
    version: '1.0.14 (browser preview)',
    platform: null,
    window: { minimize() {}, maximize() {}, close() {} },

    accounts: {
      async list() {
        return {
          accounts: state.accounts.map((a) => ({ ...a })),
          active: state.accounts.find((a) => a.id === state.activeId) || null
        };
      },
      async create(name) {
        const trimmed = String(name || '').trim();
        if (!/^[A-Za-z0-9_]{3,16}$/.test(trimmed)) {
          throw new Error('Username must be 3-16 characters: letters, numbers and underscores only.');
        }
        if (state.accounts.some((a) => a.name.toLowerCase() === trimmed.toLowerCase())) {
          throw new Error('An account with this username already exists.');
        }
        const account = {
          id: `acc-${Math.random().toString(36).slice(2, 8)}`,
          name: trimmed,
          uuid: uuidFor(trimmed),
          type: 'offline',
          createdAt: new Date().toISOString()
        };
        state.accounts.push(account);
        if (!state.activeId) state.activeId = account.id;
        return account;
      },
      async setActive(id) {
        state.activeId = id;
        return this.list();
      },
      async remove(id) {
        state.accounts = state.accounts.filter((a) => a.id !== id);
        if (state.activeId === id) state.activeId = state.accounts[0]?.id || null;
        return this.list();
      }
    },

    settings: {
      async get() {
        return { ...state.settings, theme: normalizeMockTheme(state.settings.theme) };
      },
      async set(patch) {
        const merged = { ...state.settings, ...patch };
        merged.theme = normalizeMockTheme(
          patch.theme ? { ...state.settings.theme, ...patch.theme } : state.settings.theme
        );
        state.settings = merged;
        return { ...merged, theme: { ...merged.theme } };
      }
    },

    instances: {
      async list() {
        return state.instances.map((instance) => ({ ...instance }));
      },
      async create(data) {
        const instance = {
          id: `inst-${Math.random().toString(36).slice(2, 8)}`,
          name: String(data.name || 'Instance').slice(0, 40),
          version: data.version,
          loader: data.loader || 'vanilla',
          loaderVersion: data.loaderVersion || null,
          ramMB: data.ramMB || null,
          javaArgs: data.javaArgs || '',
          iconColor: data.iconColor || '#7c5cff',
          modpack: data.modpack || null,
          createdAt: new Date().toISOString(),
          lastPlayed: null
        };
        state.instances.push(instance);
        state.mods[instance.id] = [];
        return { ...instance };
      },
      async update(id, patch) {
        const instance = state.instances.find((i) => i.id === id);
        if (!instance) throw new Error('Instance not found.');
        Object.assign(instance, patch);
        return { ...instance };
      },
      async remove(id) {
        state.instances = state.instances.filter((i) => i.id !== id);
        delete state.mods[id];
        return { ok: true };
      },
      async duplicate(id) {
        const instance = state.instances.find((i) => i.id === id);
        if (!instance) throw new Error('Instance not found.');
        const copy = {
          ...instance,
          id: `inst-${Math.random().toString(36).slice(2, 8)}`,
          name: `${instance.name} (copy)`.slice(0, 40),
          createdAt: new Date().toISOString(),
          lastPlayed: null
        };
        state.instances.push(copy);
        state.mods[copy.id] = (state.mods[id] || []).map((m) => ({ ...m }));
        return copy;
      },
      async openDir() {},
      async mods(id) {
        return (state.mods[id] || []).map((mod) => ({ ...mod }));
      }
    },

    versions: {
      async minecraft() {
        return MC_VERSIONS.map((version) => ({ ...version }));
      },
      async loaders(mcVersion, loader) {
        if (loader === 'forge' || loader === 'neoforge') {
          return (loaderVersions[loader][mcVersion] || []).map((entry) => ({ ...entry }));
        }
        return (loaderVersions[loader] || []).map((entry) => ({ ...entry }));
      }
    },

    // v1.0.12: compatibility + version list in one call (create-instance form).
    loaders: {
      async check(mcVersion, loader, loaderVersion) {
        await delay(180);
        return checkLoaderCompat(mcVersion, loader, loaderVersion);
      }
    },

    modrinth: {
      async search(params) {
        await delay(280);
        const source =
          params.projectType === 'modpack'
            ? MODPACK_HITS
            : params.projectType === 'resourcepack'
              ? PACK_HITS
              : params.projectType === 'shader'
                ? SHADER_HITS
                : MOD_HITS;
        const query = String(params.query || '').toLowerCase();
        let hits = source.filter((hit) => {
          if (
            query &&
            !hit.title.toLowerCase().includes(query) &&
            !hit.description.toLowerCase().includes(query)
          ) {
            return false;
          }
          if (params.gameVersion && !hit.versions.includes(params.gameVersion)) return false;
          if (params.loader && !hit.categories.includes(params.loader)) return false;
          if (params.category && !hit.categories.includes(params.category)) return false;
          return true;
        });
        if (params.index === 'downloads') hits = [...hits].sort((a, b) => b.downloads - a.downloads);
        const packSource = source === PACK_HITS || source === SHADER_HITS;
        return {
          hits: hits.map((hit, index) => ({
            ...hit,
            // Pack hits get offline SVG tiles so the preview grid looks real.
            iconUrl: packSource
              ? packSvg(hit.title, source === PACK_HITS ? index : index + 2)
              : null
          })),
          total: hits.length
        };
      },

      async versions(projectId) {
        await delay(220);
        const packHit =
          PACK_HITS.find((p) => p.projectId === projectId) ||
          SHADER_HITS.find((p) => p.projectId === projectId);
        if (packHit) return fakePackVersions(packHit, packHit.projectType);
        return fakeVersions(projectId);
      },

      async modpackVersions(projectId) {
        await delay(260);
        return fakeVersions(projectId).map((version) => ({
          ...version,
          files: [
            {
              url: 'https://cdn.modrinth.com/mock/pack.mrpack',
              filename: `${projectId}.mrpack`,
              primary: true,
              size: 3200000,
              hashes: {}
            }
          ]
        }));
      },

      async installMod(instanceId, projectId) {
        const instance = state.instances.find((i) => i.id === instanceId);
        if (!instance) throw new Error('Instance not found.');
        const hit = MOD_HITS.find((m) => m.projectId === projectId);
        emit('modrinthProgress', { type: 'mod', stage: 'search', detail: 'Finding a compatible version' });
        await delay(500);
        emit('modrinthProgress', { type: 'mod', stage: 'download', detail: `Downloading ${projectId}-3.jar` });
        await delay(900);

        // v1.0.10: installing a mod pulls its required dependencies
        // automatically. The browser preview simulates the flagship case —
        // Iris needs Sodium, and Sodium needs Fabric API (recursive).
        const dependencies = [];
        const skipped = [];
        const failed = [];

        const upsertDep = async (depId, meta, file, version, title, order) => {
          const mods = state.mods[instanceId] || [];
          const enabledHit = mods.find((m) => m.enabled && m.meta && m.meta.modId === depId);
          if (enabledHit) {
            skipped.push({ id: depId, file: enabledHit.file, version: enabledHit.meta.modVersion });
            return;
          }
          const disabledHit = mods.find((m) => !m.enabled && m.meta && m.meta.modId === depId);
          if (disabledHit) {
            disabledHit.file = disabledHit.file.replace(/\.disabled$/, '');
            disabledHit.enabled = true;
            dependencies.push({
              id: depId,
              action: 'enabled',
              file: disabledHit.file,
              version: disabledHit.meta.modVersion,
              title: disabledHit.meta.modName,
              verified: true
            });
            return;
          }
          emit('modrinthProgress', {
            type: 'mod',
            stage: 'dependencies',
            detail: `Downloading dependency ${order}: ${title}`
          });
          await delay(700);
          state.mods[instanceId] = [
            ...mods,
            { file, enabled: true, size: 952000, modified: Date.now(), meta }
          ];
          dependencies.push({ id: depId, action: 'installed', file, version, title, verified: true });
        };

        if (hit && hit.slug === 'iris') {
          await upsertDep(
            'sodium',
            { loader: 'fabric', modId: 'sodium', modName: 'Sodium', modVersion: '0.5.8+mc1.20.1', depends: { 'fabric-api': '*' }, envClient: null },
            'sodium-fabric-0.5.8+mc1.20.1.jar',
            '0.5.8+mc1.20.1',
            'Sodium',
            1
          );
          await upsertDep(
            'fabric-api',
            { loader: 'fabric', modId: 'fabric-api', modName: 'Fabric API', modVersion: '0.92.2+1.20.1', depends: {}, envClient: null },
            'fabric-api-0.92.2+1.20.1.jar',
            '0.92.2+1.20.1',
            'Fabric API',
            2
          );
        }

        state.mods[instanceId] = [
          ...(state.mods[instanceId] || []),
          {
            file: `${projectId}-3.jar`,
            enabled: true,
            size: 850000,
            modified: Date.now(),
            meta: {
              loader: 'fabric',
              modId: hit ? hit.slug : projectId,
              modName: hit ? hit.title : projectId,
              modVersion: '1.3.0+1.20.1',
              depends: {},
              envClient: null
            }
          }
        ];
        return { file: `${projectId}-3.jar`, version: '1.3.0+1.20.1', dependencies, skipped, failed };
      },

      async removeMod(instanceId, file) {
        state.mods[instanceId] = (state.mods[instanceId] || []).filter((m) => m.file !== file);
        return { ok: true };
      },

      async installModpack(projectId, versionId) {
        const pack = MODPACK_HITS.find((p) => p.projectId === projectId) || MODPACK_HITS[0];
        emit('modrinthProgress', { type: 'modpack', stage: 'download', detail: `Downloading ${pack.title}.mrpack`, percent: 0 });
        await delay(1200);
        const steps = [
          [14, 'Downloading files 23/142'],
          [35, 'Downloading files 61/142'],
          [58, 'Downloading files 97/142'],
          [86, 'Downloading files 142/142'],
          [100, 'Applying configs and settings']
        ];
        for (const [percent, detail] of steps) {
          emit('modrinthProgress', { type: 'modpack', stage: 'files', detail, percent });
          await delay(900);
        }
        const instance = {
          id: `inst-${Math.random().toString(36).slice(2, 8)}`,
          name: pack.title.slice(0, 40),
          version: '1.20.1',
          loader: 'fabric',
          loaderVersion: '0.16.9',
          ramMB: null,
          javaArgs: '',
          iconColor: '#ffb020',
          modpack: { projectId: pack.projectId, versionId, title: pack.title, iconUrl: null },
          createdAt: new Date().toISOString(),
          lastPlayed: null
        };
        state.instances.push(instance);
        state.mods[instance.id] = [];
        emit('modrinthProgress', { type: 'modpack', stage: 'done', detail: `${pack.title} installed`, percent: 100 });
        return { ...instance };
      },

      onProgress(callback) {
        listeners.modrinthProgress.add(callback);
        return () => listeners.modrinthProgress.delete(callback);
      }
    },

    mods: {
      // Browser preview of the mod manager: the analysis is a small canned
      // simulation of the real service so the Installed tab can be developed
      // and screenshotted without Electron.
      async analyze(instanceId) {
        await delay(260);
        const mods = (state.mods[instanceId] || []).map((mod) => ({
          file: mod.file,
          enabled: mod.enabled,
          size: mod.size,
          modified: mod.modified,
          loader: mod.meta ? mod.meta.loader : null,
          modId: mod.meta ? mod.meta.modId : null,
          modName: mod.meta ? mod.meta.modName : null,
          modVersion: mod.meta ? mod.meta.modVersion : null,
          depends: mod.meta ? mod.meta.depends : {},
          suggests: {},
          breaks: {},
          envClient: mod.meta ? mod.meta.envClient : null
        }));

        const enabledWithId = mods.filter((mod) => mod.enabled && mod.modId);
        const has = (id) => enabledWithId.some((mod) => mod.modId === id);
        const byId = (id) => mods.filter((mod) => mod.modId === id);
        const issues = [];

        for (const mod of enabledWithId) {
          for (const [depId] of Object.entries(mod.depends || {})) {
            if (depId === 'fabric-api' || depId === 'fabric') {
              const provider = byId('fabric-api')[0];
              if (provider && provider.modVersion === '0.92.2+1.20.1' && mod.modVersion === '5.9.7+1.20.1') {
                issues.push({
                  type: 'dependency-version',
                  severity: 'error',
                  file: mod.file,
                  modId: mod.modId,
                  depId: 'fabric-api',
                  required: '>=0.100.0',
                  found: provider.modVersion,
                  message: `${mod.modName} requires fabric-api >=0.100.0 but ${provider.file} provides ${provider.modVersion}.`
                });
              }
            } else if (!has(depId)) {
              issues.push({
                type: 'missing-dependency',
                severity: 'error',
                file: mod.file,
                modId: mod.modId,
                depId,
                required: '*',
                message: `${mod.modName} requires ${depId}, which is not installed.`
              });
            }
          }
        }

        for (const mod of enabledWithId) {
          if (mod.modId && byId(mod.modId).length > 1) {
            const copies = byId(mod.modId);
            const enabledCopies = copies.filter((entry) => entry.enabled);
            if (enabledCopies.length > 1 && mod.file === enabledCopies[0].file) {
              issues.push({
                type: 'duplicate-mod',
                severity: 'warning',
                modId: mod.modId,
                files: enabledCopies.map((entry) => entry.file),
                message: `${enabledCopies.length} copies of ${mod.modName} are enabled at the same time — keep only one to avoid crashes.`
              });
            }
          }
        }
        for (const modId of ['sodium']) {
          const copies = byId(modId);
          if (copies.length > 1 && copies.filter((entry) => entry.enabled).length === 1) {
            issues.push({
              type: 'duplicate-mod',
              severity: 'info',
              modId,
              files: copies.map((entry) => entry.file),
              message: `A disabled copy of ${copies[0].modName} also exists (harmless).`
            });
          }
        }

        issues.sort((a, b) => a.file.localeCompare(b.file));
        const severityOrder = { error: 0, warning: 1, info: 2 };
        issues.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

        return {
          mods: mods.map((mod) => ({
            ...mod,
            issues: issues.filter((issue) => issue.file === mod.file || (issue.files || []).includes(mod.file)),
            hasErrors: issues.some((issue) => issue.file === mod.file && issue.severity === 'error'),
            hasWarnings: issues.some((issue) => issue.file === mod.file && issue.severity === 'warning')
          })),
          issues,
          summary: {
            total: mods.length,
            enabledCount: mods.filter((mod) => mod.enabled).length,
            disabledCount: mods.filter((mod) => !mod.enabled).length,
            errors: issues.filter((issue) => issue.severity === 'error').length,
            warnings: issues.filter((issue) => issue.severity === 'warning').length,
            infos: issues.filter((issue) => issue.severity === 'info').length
          }
        };
      },

      async setEnabled(instanceId, file, enabled) {
        const list = state.mods[instanceId] || [];
        const mod = list.find((entry) => entry.file === file);
        if (!mod) throw new Error('Mod not found.');
        if (enabled === mod.enabled) return { file, enabled, unchanged: true };
        mod.enabled = Boolean(enabled);
        mod.file = enabled ? mod.file.replace(/\.disabled$/i, '') : `${mod.file}.disabled`;
        return { file: mod.file, enabled: mod.enabled };
      },

      async checkUpdates(instanceId) {
        await delay(700);
        const updates = {
          'fabric-api-0.92.2+1.20.1.jar': { projectId: 'mod-fabric-api', title: 'Fabric API', currentVersion: '0.92.2+1.20.1', newVersion: '0.116.9+1.20.1', projectUrl: 'https://modrinth.com/mod/fabric-api' },
          'sodium-fabric-0.5.8+mc1.20.1.jar': { projectId: 'mod-sodium', title: 'Sodium', currentVersion: '0.5.8+mc1.20.1', newVersion: 'mc1.20.1-0.5.13-fabric', projectUrl: 'https://modrinth.com/mod/sodium' },
          'sodium-fabric-0.5.6+mc1.20.1.jar.disabled': { projectId: 'mod-sodium', title: 'Sodium', currentVersion: '0.5.6+mc1.20.1', newVersion: 'mc1.20.1-0.5.13-fabric', projectUrl: 'https://modrinth.com/mod/sodium' }
        };
        const entries = (state.mods[instanceId] || []).map((mod) => {
          const hit = updates[mod.file];
          if (!hit) {
            return { file: mod.file, enabled: mod.enabled, modId: mod.meta?.modId || null, modName: mod.meta?.modName || mod.file, status: 'not-on-modrinth' };
          }
          return {
            file: mod.file,
            enabled: mod.enabled,
            modId: mod.meta?.modId || null,
            modName: mod.meta?.modName || mod.file,
            status: 'update',
            projectId: hit.projectId,
            projectUrl: hit.projectUrl,
            title: hit.title,
            currentVersion: hit.currentVersion,
            newVersion: hit.newVersion,
            changelog: 'Update to the latest build for better performance and compatibility.'
          };
        });
        const sodiums = entries.filter((entry) => entry.projectId === 'mod-sodium');
        const duplicates = [];
        if (sodiums.length === 2 && sodiums.filter((entry) => entry.enabled).length === 1) {
          duplicates.push({
            type: 'duplicate-mod',
            severity: 'info',
            projectId: 'mod-sodium',
            title: 'Sodium',
            files: sodiums.map((entry) => entry.file),
            message: 'A disabled copy of Sodium also exists (harmless).'
          });
        }
        return { entries, duplicates, checkedAt: new Date().toISOString() };
      },

      async update(instanceId, files) {
        const wanted = new Set(files);
        const list = state.mods[instanceId] || [];
        const targets = list.filter((mod) => wanted.has(mod.file));
        const newVersions = {
          'fabric-api-0.92.2+1.20.1.jar': ['fabric-api-0.116.9+1.20.1.jar', '0.116.9+1.20.1'],
          'sodium-fabric-0.5.8+mc1.20.1.jar': ['sodium-fabric-0.5.13+mc1.20.1.jar', '0.5.13+mc1.20.1'],
          'sodium-fabric-0.5.6+mc1.20.1.jar.disabled': ['sodium-fabric-0.5.13+mc1.20.1.jar.disabled', '0.5.13+mc1.20.1']
        };
        const results = [];
        let done = 0;
        for (const mod of targets) {
          emit('modsProgress', { done, total: targets.length, detail: `Downloading ${mod.file}...`, percent: Math.round((done / targets.length) * 100) });
          await delay(700);
          const hit = newVersions[mod.file];
          if (hit) {
            mod.file = hit[0];
            mod.size = mod.size + 24000;
            mod.modified = Date.now();
            if (mod.meta) mod.meta.modVersion = hit[1];
            results.push({ file: mod.file, status: 'updated', to: hit[1] });
          } else {
            results.push({ file: mod.file, status: 'latest' });
          }
          done += 1;
        }
        emit('modsProgress', { done: targets.length, total: targets.length, detail: 'Updates complete', percent: 100 });
        return { ok: true, updated: results.filter((entry) => entry.status === 'updated').length, results };
      },

      onProgress(callback) {
        listeners.modsProgress.add(callback);
        return () => listeners.modsProgress.delete(callback);
      }
    },

    packs: {
      // Browser preview of the pack browser (v1.0.11): the Installed tab and
      // the update flow can be developed and screenshotted without Electron.
      async project(projectId) {
        await delay(240);
        const hit =
          PACK_HITS.find((p) => p.projectId === projectId) ||
          SHADER_HITS.find((p) => p.projectId === projectId);
        if (!hit) throw new Error('Project not found.');
        const index = packHitIndex(hit) >= 0 ? packHitIndex(hit) : 2;
        return {
          id: hit.projectId,
          slug: hit.slug,
          title: hit.title,
          description: hit.description,
          projectType: hit.projectType,
          iconUrl: packSvg(hit.title, index),
          downloads: hit.downloads,
          follows: hit.follows,
          gallery: [0, 1, 2].map((variant) => ({
            url: packSvg(`${hit.title} — view ${variant + 1}`, index, variant),
            title: `Screenshot ${variant + 1}`
          }))
        };
      },

      async list(instanceId) {
        await delay(160);
        const packs = state.packs[instanceId] || [];
        const rich = packs.map((pack) => {
          const hit =
            PACK_HITS.find((p) => p.projectId === pack.projectId) ||
            SHADER_HITS.find((p) => p.projectId === pack.projectId);
          return {
            ...pack,
            title: hit ? hit.title : pack.file,
            iconUrl: hit ? packSvg(hit.title, packHitIndex(hit) >= 0 ? packHitIndex(hit) : 2) : null
          };
        });
        return rich;
      },

      async install(instanceId, projectId, options) {
        const instance = state.instances.find((i) => i.id === instanceId);
        if (!instance) throw new Error('Instance not found.');
        const hit =
          PACK_HITS.find((p) => p.projectId === projectId) ||
          SHADER_HITS.find((p) => p.projectId === projectId);
        if (!hit) throw new Error('Pack not found.');
        const type = options && options.type ? options.type : hit.projectType;
        const versions = fakePackVersions(hit, type);
        const version = options && options.versionId
          ? versions.find((v) => v.id === options.versionId) || versions[0]
          : versions[0];
        const file = version.files[0];
        emit('modrinthProgress', { type: 'pack', stage: 'search', detail: 'Finding a compatible version' });
        await delay(420);
        emit('modrinthProgress', { type: 'pack', stage: 'download', detail: `Downloading ${file.filename}` });
        await delay(760);
        const existing = (state.packs[instanceId] || []).find((pack) => pack.file === file.filename);
        if (existing) {
          return { file: file.filename, version: version.versionNumber, versionId: version.id, type, skipped: true };
        }
        state.packs[instanceId] = [
          ...(state.packs[instanceId] || []),
          {
            file: file.filename,
            type,
            size: file.size,
            modified: Date.now(),
            projectId,
            title: hit.title,
            version: version.versionNumber
          }
        ];
        return { file: file.filename, version: version.versionNumber, versionId: version.id, type, skipped: false };
      },

      async remove(instanceId, file) {
        state.packs[instanceId] = (state.packs[instanceId] || []).filter((pack) => pack.file !== file);
        return { ok: true };
      },

      async checkUpdates(instanceId) {
        await delay(520);
        const packs = state.packs[instanceId] || [];
        const entries = packs.map((pack) => {
          const hit =
            PACK_HITS.find((p) => p.projectId === pack.projectId) ||
            SHADER_HITS.find((p) => p.projectId === pack.projectId);
          if (!hit) {
            return { file: pack.file, type: pack.type, size: pack.size, modified: pack.modified, status: 'not-on-modrinth' };
          }
          const latest = fakePackVersions(hit, pack.type)[0];
          const outdated = hit.slug === 'complementary-reimagined'; // the flagship demo: one update available
          return {
            file: pack.file,
            type: pack.type,
            size: pack.size,
            modified: pack.modified,
            status: outdated ? 'update' : 'latest',
            projectId: pack.projectId,
            projectUrl: `https://modrinth.com/${pack.type === 'shader' ? 'shader' : 'resourcepack'}/${hit.slug}`,
            title: hit.title,
            iconUrl: packSvg(hit.title, packHitIndex(hit) >= 0 ? packHitIndex(hit) : 2),
            currentVersion: pack.version,
            currentVersionId: `${pack.projectId}-old`,
            newVersionId: outdated ? latest.id : null,
            newVersion: outdated ? latest.versionNumber : null,
            newFile: outdated ? latest.files[0] : null,
            changelog: outdated ? 'Performance improvements for 1.21.4, new water fog settings.' : null
          };
        });
        return { entries, checkedAt: new Date().toISOString() };
      },

      async update(instanceId, files) {
        const wanted = new Set(files);
        const targets = (state.packs[instanceId] || []).filter((pack) => wanted.has(pack.file));
        const results = [];
        let done = 0;
        for (const pack of targets) {
          emit('packsProgress', { done, total: targets.length, detail: `Updating ${pack.file}...`, percent: Math.round((done / targets.length) * 100) });
          await delay(650);
          if (pack.projectId === 'sh-complementary') {
            const oldFile = pack.file;
            pack.file = 'complementary-reimagined-r5.4.1.zip';
            pack.version = 'r5.4.1';
            pack.size = pack.size + 48000;
            pack.modified = Date.now();
            results.push({ file: oldFile, newFile: pack.file, status: 'updated', from: 'r5.2.2', to: 'r5.4.1' });
          } else {
            results.push({ file: pack.file, status: 'latest', version: pack.version });
          }
          done += 1;
        }
        emit('packsProgress', { done: targets.length, total: targets.length, detail: 'Updates complete', percent: 100 });
        return { ok: true, updated: results.filter((entry) => entry.status === 'updated').length, results };
      },

      onProgress(callback) {
        listeners.packsProgress.add(callback);
        return () => listeners.packsProgress.delete(callback);
      }
    },

    launcher: {
      async launch(instanceId) {
        if (running) throw new Error('A game is already running.');
        const account = state.accounts.find((a) => a.id === state.activeId);
        if (!account) throw new Error('No active account. Create an offline account first (Accounts tab).');
        const instance = state.instances.find((i) => i.id === instanceId);
        if (!instance) throw new Error('Instance not found.');

        running = true;
        runningInstance = instanceId;

        const script = [
          { stage: 'version', percent: 2, detail: `Fetching metadata for ${instance.version}` },
          { stage: 'client', percent: 5, detail: 'Downloading client jar' },
          { stage: 'libraries', percent: 9, detail: 'Libraries 12/86' },
          { stage: 'libraries', percent: 16, detail: 'Libraries 48/86' },
          { stage: 'libraries', percent: 24, detail: 'Libraries 86/86' },
          { stage: 'natives', percent: 27, detail: 'Extracting natives' },
          { stage: 'assets', percent: 33, detail: 'Assets 120/1043' },
          { stage: 'assets', percent: 45, detail: 'Assets 410/1043' },
          { stage: 'assets', percent: 60, detail: 'Assets 720/1043' },
          { stage: 'assets', percent: 80, detail: 'Assets 1043/1043' },
          { stage: 'java', percent: 90, detail: 'Java 17 (auto-detected)' },
          { stage: 'launch', percent: 97, detail: 'Starting Minecraft' }
        ];
        for (const step of script) {
          emit('launcherProgress', step);
          await delay(420);
        }

        emit('launcherProgress', { stage: 'launch', percent: 100, detail: 'Starting Minecraft' });
        emit('launcherStatus', { running: true, instanceId });

        const logs = [
          `[main/INFO]: Loading Minecraft ${instance.version} with Fabric Loader 0.16.9`,
          '[main/INFO]: Java is version 17.0.9, running on linux/amd64',
          '[main/INFO]: Loading 12 mods:',
          '[main/INFO]:   - fabricloader 0.16.9',
          `[main/INFO]:   - minecraft ${instance.version}`,
          '[main/INFO]:   - fabric-api 0.92.2',
          '[main/INFO]:   - sodium 0.5.8',
          '[Render thread/INFO]: Backend library: LWJGL version 3.3.1',
          '[Render thread/INFO]: OpenGL initialized',
          '[main/WARN]: Option requested for unknown key: render_distance_extra',
          '[main/INFO]: Sound engine started',
          '[Render thread/INFO]: Created: 512x512 textures-atlas',
          `[Render thread/INFO]: Setting user: ${account.name}`,
          '[main/INFO]: Advancement loading complete'
        ];
        for (const line of logs) {
          emit('launcherLog', { instanceId, line });
          await delay(520);
        }

        const timer = setTimeout(() => {
          running = false;
          emit('launcherLog', { instanceId, line: '[Void] Game exited with code 0' });
          emit('launcherStatus', { running: false, instanceId, exitCode: 0 });
        }, 6000);
        launchTimers.push(timer);
        return { ok: true, pid: 4242 };
      },

      async kill() {
        launchTimers.forEach(clearTimeout);
        launchTimers = [];
        if (running) {
          running = false;
          emit('launcherLog', { instanceId: runningInstance, line: '[Void] Game process killed' });
          emit('launcherStatus', { running: false, instanceId: runningInstance, exitCode: null });
        }
        return true;
      },

      async status() {
        return { running, instanceId: runningInstance, startedAt: null, exitCode: null };
      },

      onProgress(callback) {
        listeners.launcherProgress.add(callback);
        return () => listeners.launcherProgress.delete(callback);
      },
      onLog(callback) {
        listeners.launcherLog.add(callback);
        return () => listeners.launcherLog.delete(callback);
      },
      onStatus(callback) {
        listeners.launcherStatus.add(callback);
        return () => listeners.launcherStatus.delete(callback);
      }
    },

    util: {
      async openExternal(url) {
        if (/^https?:\/\//i.test(url)) window.open(url, '_blank', 'noopener');
        return { ok: true };
      },
      async openDataDir() {
        return { ok: true };
      },
      async pickJava() {
        return null;
      }
    },

    jdk: {
      async status() {
        return {
          busy: jdkBusy,
          progress: { stage: 'idle', percent: 0, detail: '' },
          managed: jdkManaged.map((entry) => ({ ...entry })),
          supportedMajors: [8, 16, 17, 21, 25],
          platform: null
        };
      },

      async install(major) {
        const target = Number(major) || 21;
        if (jdkBusy) throw new Error('A JDK download is already in progress.');
        jdkBusy = true;
        const version = `${target}.0.13.1+2-LTS`;
        const steps = [
          ['meta', 0, `Looking up Temurin ${target} on Adoptium`],
          ['download', 18, `Downloading Temurin ${version} — 18%`],
          ['download', 54, `Downloading Temurin ${version} — 54%`],
          ['download', 92, `Downloading Temurin ${version} — 92%`],
          ['extract', 97, 'Extracting the JDK archive'],
          ['done', 100, `Temurin ${version} is ready`]
        ];
        try {
          for (const [stage, percent, detail] of steps) {
            emit('jdkProgress', { stage, percent, detail });
            await delay(650);
          }
          const runtime = {
            major: target,
            version,
            releaseName: `jdk-${version}`,
            javaPath: `/opt/temurin-${target}/bin/java`,
            installedAt: new Date().toISOString()
          };
          jdkManaged = [...jdkManaged.filter((entry) => entry.major !== target), runtime];
          return { ok: true, runtime };
        } finally {
          jdkBusy = false;
        }
      },

      onProgress(callback) {
        listeners.jdkProgress.add(callback);
        return () => listeners.jdkProgress.delete(callback);
      }
    },

    updates: {
      // Browser preview: pretend v1.0.14 just shipped so the update card
      // (Update now / Remind me later) can be previewed without Electron.
      async check() {
        emit('updateStatus', updateState);
        return updateState;
      },
      async download() {
        updateState = { status: 'downloading', percent: 0 };
        emit('updateStatus', updateState);
        for (const percent of [16, 41, 68, 92]) {
          await delay(550);
          updateState = { status: 'downloading', percent };
          emit('updateStatus', updateState);
        }
        await delay(550);
        updateState = { status: 'ready', version: '1.0.14' };
        emit('updateStatus', updateState);
        return { ok: true };
      },
      async snooze(version) {
        updateState = { status: 'snoozed', version: version || '1.0.14' };
        emit('updateStatus', updateState);
        return { ok: true };
      },
      async install() {},
      async status() {
        return updateState;
      },
      onStatus(callback) {
        listeners.updateStatus.add(callback);
        return () => listeners.updateStatus.delete(callback);
      }
    }
  };
}

const api = bridge || createMock();

export default api;
