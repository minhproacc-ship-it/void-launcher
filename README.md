# Void Launcher

A sleek, modern Minecraft launcher with a Lunar-inspired interface, built-in offline
accounts, instance management and one-click Modrinth mod, modpack, resource pack & shader installs.

Void Launcher is built with **Electron + React + Vite** and talks directly to the
official Mojang version manifest, the Fabric/Quilt meta servers, the
Forge/NeoForge maven repositories and the public Modrinth API.

## Downloads

Grab the latest Windows installer (`VoidLauncher-Setup-x.y.z.exe`) from the
[releases page](https://github.com/minhproacc-ship-it/void-launcher/releases).
It installs per-user (no admin rights needed) and the launcher then **updates
itself automatically** from those same releases — you never re-download an
installer by hand.

> Windows SmartScreen may warn on first launch because the app is unsigned:
click *More info* → *Run anyway*.

## Features

- **Modern dark UI** — custom frameless window, gradient accents, animated launch
  overlay with a live game console.
- **Theme & accent colors (v1.0.14)** — Settings > Appearance switches the whole
  launcher between Dark and Light, and repoints every button, badge and gradient
  at your accent color: eight presets plus a custom picker. Changes preview
  instantly and persist on their own; the logo follows the accent too.
- **Offline accounts** — create unlimited local accounts; each gets the same
  deterministic UUID an offline-mode server computes (`UUID.nameUUIDFromBytes`),
  so your identity is stable across relaunches.
- **Full launch pipeline** — downloads and verifies (SHA-1) the client jar,
  libraries, natives and assets from Mojang, then builds the JVM/game arguments
  and spawns the game with your Java runtime. Vanilla, **Fabric, Quilt, Forge
  and NeoForge** loaders are supported; the Java each instance needs is
  detected automatically from the version metadata (8/16/17/21, and Java 25
  for the 26.x line).
- **Forge & NeoForge support** — both installer-based loaders are first-class
  citizens (v1.0.12):
  - Pick **Forge** or **NeoForge** in the create-instance form and choose the
    loader build — Forge builds carry their official *recommended* / *latest*
    badges straight from `files.minecraftforge.net`.
  - **Compatibility checks** — the form verifies the Minecraft ↔ modloader
    pairing before you create anything (Forge needs 1.13+, NeoForge 1.20.1+;
    per-version builds and stale pins are validated too) and explains in plain
    words why a combination cannot work.
  - **Installer processor** — on first launch the launcher runs the official
    installer headlessly (`--installClient`) against its data folder: the
    client patch, loader libraries and version profile are produced once and
    reused by every later launch; progress and the installer log stream into
    the launch overlay like every other stage.
  - Forge/NeoForge **`.mrpack` modpacks** install from Modrinth too — the
    pack's pinned loader build is applied to the instance.
- **Automatic Java installs** — no JDK on the machine? The launcher downloads
  the right Eclipse Temurin build straight from the Adoptium API (SHA-256
  verified, no admin rights) — including Java 25 for Minecraft 26.1+ — and
  uses it immediately. Settings > Java also has one-click *Install Java
  17 / 21 / 25* buttons, and the whole thing can be turned off if you prefer
  managing runtimes yourself.
- **Modrinth integration**
  - Browse and search mods with category/version/loader filters.
  - Install a mod into any instance in one click — the launcher picks the best
    matching version automatically.
  - **Automatic dependencies** — installing a mod reads the jar's `depends`
    metadata and fetches every missing dependency from Modrinth automatically,
    recursively (dependencies of dependencies included). Fabric API module ids
    like `fabric-rendering-v1` resolve to the Fabric API jar, a disabled copy
    that already fits is enabled instead of re-downloaded, and an enabled copy
    that is too old is replaced — the old jar is kept, disabled. Optional
    `suggests` are respected and never auto-installed.
  - Install complete modpacks from `.mrpack` archives: files, configs and
    overrides, all hash-verified.
- **Mod manager** — the Mods > *Installed* tab is a full manager for every
  jar in the instance's `mods/` folder:
  - **Enable / disable mods without deleting them** — a toggle renames
    `x.jar` ↔ `x.jar.disabled`, so the file stays on disk and loaders skip
    disabled jars.
  - **Dependency checks** — every installed jar's metadata
    (`fabric.mod.json` / `quilt.mod.json`) is parsed and required dependencies
    are verified: missing mods and version conflicts are reported per mod.
  - **Incompatible-mod warnings** — Minecraft/loader/Java version mismatches,
    `breaks` conflicts between mods, Forge jars on Fabric/Quilt instances and
    server-only mods are flagged before you launch.
  - **Duplicate detection** — two enabled copies of the same mod id (or the
    same Modrinth project) are called out so you can keep just one.
  - **Bulk updates** — every jar is matched against Modrinth by SHA-1;
    *Check for updates* lists what is outdated and *Update all (N)* replaces
    them with the latest version for your instance's Minecraft version and
    loader, keeping the enabled/disabled state.
- **Resource pack & shader browser** — the Packs view browses both catalogs
  from Modrinth with the same ease as mods:
  - Browse and search with Minecraft-version and category filters (resolution
    for resource packs, performance for shaders), sorted by relevance,
    downloads, follows or newest.
  - **Image previews** — every card shows the pack's artwork and the detail
    modal displays the full screenshot gallery.
  - **One-click install** — the launcher picks the version that matches your
    instance's Minecraft version and drops the `.zip` into `resourcepacks/`
    or `shaderpacks/` (SHA-1 verified); the version picker in the detail modal
    lets you grab a specific version instead.
  - **Version management & updates** — the *Installed* tab lists every pack
  in both folders, identifies the project behind each `.zip` by SHA-1 (even
  hand-dropped files), and *Check for updates* + *Update all* keep them
  current; vanilla instances get a heads-up that shaders need a loader like
  Iris first.
- **Instance manager** — create, duplicate, delete and open instances; each has
  its own `mods/`, `config/`, `saves/`, `resourcepacks/` and `shaderpacks/`
  folders, plus per-instance RAM and JVM args.
- **Shared cache** — assets and libraries are downloaded once and reused by
  every instance.
- **Update notification with changelog** — packaged builds check GitHub
  Releases in the background; when a new version ships, the launcher shows
  what's new (added / changed / fixed / removed, straight from the release
  notes) and lets you pick **Update now** or **Remind me later** (quiet for
  24 h). Downloaded updates apply themselves when the launcher closes, or
  right away via the *Restart now* button in the update banner.

## Getting started

### Requirements

- Node.js 18 or newer
- **No Java install needed to play** — when the launcher finds no suitable
  runtime it downloads a managed Temurin JDK from Adoptium into its data folder
  (opt out in Settings and point it at your own JDK if you have one)

### Development

```bash
git clone https://github.com/minhproacc-ship-it/void-launcher.git
cd void-launcher
npm install
npm run dev
```

`npm run dev` starts Vite and Electron together with hot reload. The renderer
also runs standalone in a browser with a mock backend — handy for UI work:

```bash
npm run build
npm run preview
```

### Production build

```bash
npm run dist          # current platform
npm run dist:win      # Windows NSIS installer
npm run dist:linux    # Linux AppImage
npm run dist:mac      # macOS DMG
```

Installers land in `release/`. Every push to `main` also triggers the
[Build Windows installer](.github/workflows/build-release.yml) workflow, which
builds the NSIS setup on a Windows runner and publishes it to GitHub Releases
(the channel the launcher auto-updates from).

### Tests

A functional test suite exercises the launch core against the live Mojang,
Fabric/Quilt and Modrinth APIs (44 checks), and every feature ships with its
own regression suite:

```bash
node scripts/test-services.js     # launch core, live APIs
node scripts/verify-loaders.js    # Forge/NeoForge: builds, compatibility, installer
node scripts/verify-java25.js    # Java 25 + per-instance Java selection
node scripts/verify-jdk.js        # automatic JDK installs (Adoptium)
node scripts/verify-updater.js    # installer + self-update wiring
node scripts/verify-update-notify.js # update card: changelog + remind later
node scripts/verify-modmanager.js  # mod manager: deps, conflicts, updates
node scripts/verify-mod-deps.js   # automatic dependency installs
node scripts/verify-packs.js      # resource pack & shader browser + updates
node scripts/verify-theme.js     # theme + accent colors: modes, presets, persistence
node scripts/verify-icon.js        # app icon packaging
node scripts/verify-launch-fix.js  # JVM heap arguments
node scripts/verify-fixes.js       # download pipeline
```

## Project structure

```
void-launcher/
├── index.html                    # Vite entry (renderer)
├── src/
│   ├── main/                     # Electron main process
│   │   ├── index.js              # frameless window + app lifecycle
│   │   ├── preload.js            # contextBridge IPC surface (window.void)
│   │   ├── ipc.js                # channel registration
│   │   └── services/
│   │       ├── paths.js          # data folder layout
│   │       ├── settings.js       # global settings store
│   │       ├── accounts.js       # offline accounts + UUID generation
│   │       ├── download.js       # streaming downloads, SHA-1, retries
│   │       ├── mojang.js         # version manifest, libs, natives, assets
│   │       ├── fabric.js         # Fabric/Quilt loader profiles
│   │       ├── forge.js          # Forge/NeoForge builds, compatibility, installer
│   │       ├── modrinth.js       # search, mod install, .mrpack install
│   │       ├── instances.js      # instance CRUD + mods folder
│   │       ├── modmanager.js     # enable/disable, deps, conflicts, updates
│   │       ├── packs.js          # resource pack / shader install + updates
│   │       ├── jdk.js            # managed Temurin runtimes (Adoptium)
│   │       └── launcher.js       # Java detection, JVM args, game spawn
│   └── renderer/                 # React UI
│       ├── App.jsx               # views, state, event wiring
│       ├── lib/api.js            # IPC facade (+ browser mock for dev)
│       ├── lib/theme.js          # dark/light + accent theming engine
│       └── components/           # Titlebar, Sidebar, views, modals, overlay
└── electron-builder.yml          # packaging config
```

## How launching works

1. The version manifest is fetched from `piston-meta.mojang.com` (cached on disk
   for offline relaunches).
2. For Fabric/Quilt instances, the loader profile from `meta.fabricmc.net` /
   `meta.quiltmc.org` is merged over the vanilla version JSON. Forge/NeoForge
   instances instead run the official installer once (`--installClient`):
   it patches the client jar, fetches the loader libraries and writes a
   version profile into `versions/`; that profile is then layered over the
   vanilla JSON exactly like a Fabric profile. The installer needs a Java
   runtime, so the per-instance Java pick happens before it runs.
3. Client jar, libraries, natives and the asset index are downloaded with
   concurrent workers, each file verified against its SHA-1 and skipped when
   already valid.
4. Natives are extracted into a per-version folder; JVM and game arguments are
   rendered from the version JSON with the offline account identity
   substituted in.
5. The game process is spawned with the detected Java runtime and its output is
   streamed to the in-launcher console.
6. The Java requirement is read from the version metadata itself
   (`javaVersion.majorVersion` — snapshots included; Minecraft 26.1+ declares
   Java 25) and the best-fitting runtime is picked per instance: the exact
   major first, then the oldest one that is new enough. When nothing fits, a
   managed Temurin JDK of exactly that major is downloaded from Adoptium,
   unpacked into the launcher data folder and used right away — the download
   shows up in the *Java runtime* stage of the launch overlay.

## Offline accounts — what you should know

Offline accounts can join servers running in `online-mode=false`. Servers with
online-mode enabled will reject them, and Mojang-authenticated skins are not
available. Use the launcher accordingly and respect the rules of the servers
you play on.

## Roadmap

- Microsoft account sign-in (OAuth device flow)

## Contributing

Issues and pull requests are welcome at
[github.com/minhproacc-ship-it/void-launcher](https://github.com/minhproacc-ship-it/void-launcher).

## License

[MIT](LICENSE) © 2025 Minhlords

Void Launcher is not affiliated with Mojang, Microsoft, Modrinth, FabricMC or
Lunar Client. Minecraft is a trademark of Mojang Synergies AB.
