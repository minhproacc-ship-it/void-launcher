'use strict';

const path = require('path');

const { fetchJson } = require('./download');
const paths = require('./paths');

const FABRIC_META = 'https://meta.fabricmc.net/v2';
const QUILT_META = 'https://meta.quiltmc.org/v3';

function metaBase(loader) {
  if (loader === 'quilt') return QUILT_META;
  if (loader === 'fabric') return FABRIC_META;
  throw new Error(`Unsupported loader: ${loader}`);
}

/** Newest-first loader versions available for a Minecraft version. */
async function listLoaderVersions(mcVersion, loader) {
  if (!loader || loader === 'vanilla') return [];
  const base = metaBase(loader);
  const list = await fetchJson(
    `${base}/versions/loader/${encodeURIComponent(mcVersion)}`
  );
  return (Array.isArray(list) ? list : [])
    .map((entry) => ({
      version: entry.loader.version,
      stable: entry.loader.stable !== false
    }))
    .slice(0, 25);
}

/**
 * A loader "profile" is layered on top of the vanilla version JSON:
 * it swaps mainClass and appends libraries + arguments.
 */
async function getLoaderProfile(mcVersion, loader, loaderVersion) {
  const base = metaBase(loader);
  return fetchJson(
    `${base}/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(
      loaderVersion
    )}/profile/json`
  );
}

/** Maven coordinate ("group:artifact:version[:classifier]") -> relative path. */
function mavenToPath(name) {
  const parts = String(name).split(':');
  if (parts.length < 3) throw new Error(`Invalid maven coordinate: ${name}`);
  const group = parts[0].replace(/\./g, '/');
  const artifact = parts[1];
  const version = parts[2];
  const classifier = parts[3] ? `-${parts[3]}` : '';
  return `${group}/${artifact}/${version}/${artifact}-${version}${classifier}.jar`;
}

/** Converts loader profile libraries into concrete download jobs. */
function resolveLoaderLibraries(profile) {
  return (profile.libraries || []).map((lib) => {
    const relative = mavenToPath(lib.name);
    const base = lib.url || 'https://maven.fabricmc.net/';
    return {
      name: lib.name,
      type: 'library',
      path: path.join(paths.librariesDir, ...relative.split('/')),
      url: base.endsWith('/') ? `${base}${relative}` : `${base}/${relative}`,
      sha1: lib.sha1 || null,
      size: lib.size || null
    };
  });
}

/**
 * Merges a loader profile over the vanilla version JSON. Loader libraries
 * come first so they win on the classpath, mirroring official launchers.
 */
function mergeProfile(vanillaJson, profile, loader, loaderVersion) {
  return {
    ...vanillaJson,
    id: `${loader}-${loaderVersion}-${vanillaJson.id}`,
    mainClass: profile.mainClass || vanillaJson.mainClass,
    libraries: [...(profile.libraries || []), ...(vanillaJson.libraries || [])],
    arguments: {
      game: [
        ...((profile.arguments && profile.arguments.game) || []),
        ...((vanillaJson.arguments && vanillaJson.arguments.game) || [])
      ],
      jvm: [
        ...((profile.arguments && profile.arguments.jvm) || []),
        ...((vanillaJson.arguments && vanillaJson.arguments.jvm) || [])
      ]
    },
    minecraftArguments: vanillaJson.minecraftArguments || null
  };
}

module.exports = {
  listLoaderVersions,
  getLoaderProfile,
  resolveLoaderLibraries,
  mergeProfile,
  mavenToPath
};
