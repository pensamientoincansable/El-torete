import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const indexPath = resolve('dist/index.html');
const html = readFileSync(indexPath, 'utf8');
const problems = [];

if (html.includes('/src/main.ts')) {
  problems.push('dist/index.html still points to the TypeScript source (/src/main.ts).');
}

const moduleScript = html.match(/<script[^>]+type="module"[^>]+src="([^"]+)"/);
if (!moduleScript) {
  problems.push('dist/index.html has no module script for the built bundle.');
}

const stylesheet = html.match(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/);

for (const [label, match] of [
  ['module bundle', moduleScript],
  ['stylesheet', stylesheet],
]) {
  if (!match) continue;
  const url = match[1];
  if (!url.includes('/assets/') || (!url.endsWith('.js') && !url.endsWith('.css'))) {
    problems.push(`Unexpected ${label} path in dist/index.html: ${url}`);
  }
}

if (problems.length > 0) {
  console.error('Build verification failed:');
  for (const problem of problems) console.error(` - ${problem}`);
  process.exit(1);
}

console.log('Build verification passed: dist/index.html references compiled assets only.');
