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
  settingsFile: path.join(dataDir, 'settings.json'),
  accountsFile: path.join(dataDir, 'accounts.json')
};
