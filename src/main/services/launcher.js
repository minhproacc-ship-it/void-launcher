'use strict';

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const mojang = require('./mojang');
const fabric = require('./fabric');
const forge = require('./forge');
const accounts = require('./accounts');
const settingsSvc = require('./settings');
const instancesSvc = require('./instances');
const paths = require('./paths');
const jdk = require('./jdk');
const skins = require('./skins');
const localskins = require('./localskins');

const LAUNCHER_NAME = 'VoidLauncher';
const LAUNCHER_VERSION = '1.0.16';
