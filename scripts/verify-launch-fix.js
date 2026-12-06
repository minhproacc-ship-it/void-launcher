'use strict';

/**
 * Regression tests for the v1.0.2 JVM heap fix.
 *
 * Bug: buildArgv() emitted heap flags WITHOUT a unit suffix:
 *   -Xms512 -Xmx4096
 * A suffixless JVM size is parsed as raw BYTES, so "-Xmx4096" meant 4 KB and
 * the JVM aborted at startup with
 *   "Error occurred during initialization of VM"
 *   "Too small maximum heap"
 *   (game exited with code 1)
 * Fixed by emitting "-Xms512m -Xmx4096m" (explicit "m" suffix, integer MB,
 * clamped to a sane minimum).
 *
 * These tests:
 *   1. assert the exact argv strings buildArgv() produces
 *   2. feed the heap flags straight into a REAL java process to prove the
 *      JVM accepts them (and that the old suffixless form still fails,
 *      documenting the bug)
 */

// Stub the electron module before any main-process service is required.
const Module = require('module');
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      app: { getPath: () => '/tmp/void-verify/userData', setName: () => {} },
      shell: { openPath: () => Promise.resolve(''), openExternal: () => Promise.resolve() }
    };
  }
  return originalLoad.apply(this, arguments);
};

const { spawnSync } = require('child_process');

const { buildArgv } = require('../src/main/services/launcher.js');

let passed = 0;
let failed = 0;
let skipped = 0;

function check(label, condition, extra = '') {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${label}`);
  } else {
    failed += 1;
    console.log(`  FAIL  ${label} ${extra}`);
  }
}

function buildArgvFor(ramMB, extraJvmArgs = []) {
  return buildArgv({
    mergedJson: {
      id: '1.20.1',
      type: 'release',
      assets: '5',
      mainClass: 'net.minecraft.client.main.Main',
      arguments: {
        jvm: ['-Djava.library.path=${natives_directory}', '-cp', '${classpath}'],
        game: [
          '--username',
          '${auth_player_name}',
          '--version',
          '${version_name}',
          '--gameDir',
          '${game_directory}'
        ]
      }
    },
    instance: { name: 'Test', version: '1.20.1', loader: 'vanilla' },
    instanceDir: '/tmp/void-verify/instance',
    nativesDir: '/tmp/void-verify/instance/natives',
    clientJar: '/tmp/void-verify/client.jar',
    classpath: ['/tmp/void-verify/client.jar'],
    account: { name: 'Steve', uuid: 'c35ff9f4-4f4a-3b4a-9d8d-2c0f6ad0a72b' },
    ramMB,
    extraJvmArgs,
    width: 854,
    height: 480
  });
}

function heapFlagsOf(argv) {
  return argv.filter((arg) => /^-Xm[sx]/.test(arg));
}

async function main() {
  console.log('\n[heap] argv construction');

  // 1. The exact scenario from the bug report: 4096 MB heap.
  const argv4096 = buildArgvFor(4096);
  check('Xmx carries the "m" suffix (4096 -> -Xmx4096m)', argv4096.includes('-Xmx4096m'));
  check('Xms carries the "m" suffix (min 512 -> -Xms512m)', argv4096.includes('-Xms512m'));
  check(
    'no suffixless -Xms/-Xmx anywhere',
    !heapFlagsOf(argv4096).some((flag) => /^-Xm[sx]\d+$/.test(flag)),
    JSON.stringify(heapFlagsOf(argv4096))
  );

  // 2. A different slider value.
  const argv2048 = buildArgvFor(2048);
  check('2048 -> -Xmx2048m', argv2048.includes('-Xmx2048m'));
  check('2048 -> -Xms512m', argv2048.includes('-Xms512m'));

  // 3. Defensive fallbacks: missing / invalid values must never produce
  //    "-Xmxundefinedm" or "-XmxNaNm".
  check('undefined -> -Xmx4096m', buildArgvFor(undefined).includes('-Xmx4096m'));
  check('NaN -> -Xmx4096m', buildArgvFor(NaN).includes('-Xmx4096m'));
  check('null -> -Xmx4096m', buildArgvFor(null).includes('-Xmx4096m'));
  check('float rounds (2048.7 -> -Xmx2049m)', buildArgvFor(2048.7).includes('-Xmx2049m'));
  check('tiny values clamp (256 -> -Xmx512m)', buildArgvFor(256).includes('-Xmx512m'));
  check(
    'clamped Xms never exceeds Xmx',
    (() => {
      const flags = heapFlagsOf(buildArgvFor(256));
      const xms = Number(/^-Xms(\d+)m$/.exec(flags[0])[1]);
      const xmx = Number(/^-Xmx(\d+)m$/.exec(flags[1])[1]);
      return xms <= xmx;
    })()
  );

  // 4. Heap flags come first so extra JVM args / -cp follow them.
  const argvExtra = buildArgvFor(4096, ['-XX:+UseG1GC']);
  check('extra JVM args are included', argvExtra.includes('-XX:+UseG1GC'));
  check('heap flags lead the argv', heapFlagsOf(argvExtra).length === 2 && argvExtra[0].startsWith('-Xms'));

  // 5. Placeholder substitution still works alongside the fix.
  const nameIdx = argvExtra.indexOf('--username');
  check('game args substituted (--username Steve)', nameIdx !== -1 && argvExtra[nameIdx + 1] === 'Steve');
  const cpIdx = argvExtra.indexOf('-cp');
  check('classpath substituted', cpIdx !== -1 && argvExtra[cpIdx + 1].includes('client.jar'));

  // -------------------------------------------------- real JVM smoke test --
  console.log('\n[heap] real JVM accepts the generated flags');

  const javaProbe = spawnSync('java', ['-version'], { encoding: 'utf8', timeout: 15000 });
  if (javaProbe.error) {
    skipped += 2;
    console.log('  SKIP  no java on PATH; JVM smoke tests not run');
  } else {
    // New (fixed) flags: the exact heap flags buildArgv() just produced.
    const fixed = spawnSync('java', [...heapFlagsOf(argvExtra), '-version'], {
      encoding: 'utf8',
      timeout: 20000
    });
    check(
      'JVM starts with generated heap flags (-Xms512m -Xmx4096m)',
      fixed.status === 0,
      `${fixed.status} ${fixed.stderr || ''}`
    );

    // Old (broken) flags: documented repro of the user's crash.
    // (The VM-init error text goes to stdout, unlike the -version banner.)
    const broken = spawnSync('java', ['-Xms512', '-Xmx4096', '-version'], {
      encoding: 'utf8',
      timeout: 20000
    });
    const brokenOut = `${broken.stdout || ''}${broken.stderr || ''}`;
    check(
      'suffixless form is rejected by the JVM (repro of the bug)',
      broken.status !== 0 && /Too small (maximum|initial) heap/.test(brokenOut),
      `${broken.status} ${brokenOut}`
    );
  }

  console.log(
    `\nResult: ${passed} passed, ${failed} failed, ${skipped} skipped` +
      (failed ? '  <- FAILURES' : '  (all good)')
  );
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('verify-launch-fix crashed:', err);
  process.exit(1);
});
