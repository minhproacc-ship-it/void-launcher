'use strict';

const path = require('path');
const { app } = require('electron');

const dataDir = app.getPath('userData');

module.exports = {
  dataDir,
  cacheDir: path.join(dataDir, 'cache'),
  assetsDir: path.join(dataDir, 'assets'),
  librariesDir: path.join(dataDir, 'libraries'),
  versionsDir: path.join(dataDir, 'versions'),
  instancesDir: path.join(dataDir, 'instances'),
  // Managed Temurin JDKs downloaded from Adoptium (one dir per Java major).
  runtimesDir: path.join(dataDir, 'runtimes'),
  settingsFile: path.join(dataDir, 'settings.json'),
  accountsFile: path.join(dataDir, 'accounts.json')
};
