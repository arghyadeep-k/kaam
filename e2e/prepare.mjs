// Builds what the offline e2e project serves: the shared/server bundles and a client bundle that
// includes the /dev/data page (VITE_KAAM_TEST=1) in its own folder, so `npm run build` output is untouched.
import { execSync } from 'node:child_process';
import process from 'node:process';

const run = (cmd, env = {}) => execSync(cmd, { stdio: 'inherit', env: { ...process.env, ...env } });

run('npm run build -w @kaam/shared');
run('npm run build -w @kaam/server');
process.chdir('client');
run('npx vite build --outDir dist-e2e --emptyOutDir', { VITE_KAAM_TEST: '1' });
