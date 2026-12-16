#!/usr/bin/env node
/* Run a Python script with whichever interpreter this machine really has.
   macOS and Linux name it python3. Windows names it python (or the py launcher), and its
   python3 is often a Store stub that exists on the PATH but runs nothing, so each candidate
   is asked to import something before it is trusted. Usage: node scripts/py.mjs <script> [args] */
import {spawnSync} from 'node:child_process';

const candidates = process.platform === 'win32' ? [['python'], ['py', '-3'], ['python3']] : [['python3'], ['python']];
const works = ([cmd, ...pre]) => { const r = spawnSync(cmd, [...pre, '-c', 'import zipfile, sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)'], {stdio: 'ignore'}); return !r.error && r.status === 0; };
const found = candidates.find(works);
if (!found) { console.error('Python 3.8 or newer was not found (tried: ' + candidates.map(c => c.join(' ')).join(', ') + ').'); process.exit(1); }
const [cmd, ...pre] = found;
const run = spawnSync(cmd, [...pre, ...process.argv.slice(2)], {stdio: 'inherit', env: {...process.env, PYTHONUTF8: '1'}});
process.exit(run.error ? 1 : run.status ?? 1);
