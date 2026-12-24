import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const isWin = process.platform === 'win32';

function launch(label, cwd, command, args) {
  const proc = spawn(command, args, {
    cwd,
    stdio: 'inherit',
    shell: isWin,
  });
  proc.on('exit', (code) => {
    console.log(`[${label}] exited with code ${code}`);
  });
  return proc;
}

const backend = launch('backend', path.join(rootDir, 'backend'), 'node', ['src/server.js']);
const frontend = launch('frontend', path.join(rootDir, 'frontend'), 'npm', ['run', 'dev']);

function shutdown() {
  backend.kill();
  frontend.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

