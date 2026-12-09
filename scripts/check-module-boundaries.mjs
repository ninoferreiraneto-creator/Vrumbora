#!/usr/bin/env node
/**
 * Enforces the modular-monolith rule: code in apps/api/src/modules/<A> may import
 * another module <B> only through its public entry point modules/<B>/index.ts.
 * Exits non-zero (failing CI) on any violation.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const modulesDir = join(root, 'apps/api/src/modules');
const importRe = /(?:import|export)\s[^'"]*?from\s+['"](\.[^'"]+)['"]|import\(\s*['"](\.[^'"]+)['"]\s*\)/g;

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : [];
  });
}

const moduleOf = (file) => {
  const rel = relative(modulesDir, file);
  return rel.startsWith('..') ? null : rel.split(sep)[0];
};

const violations = [];
for (const file of walk(join(root, 'apps/api/src'))) {
  const src = readFileSync(file, 'utf8');
  const from = moduleOf(file);
  for (const m of src.matchAll(importRe)) {
    const spec = m[1] ?? m[2];
    const target = resolve(dirname(file), spec).replace(/\.js$/, '.ts');
    const to = moduleOf(target);
    if (!to || to === from) continue;
    const entry = join(modulesDir, to, 'index.ts');
    if (target !== entry) {
      violations.push(`${relative(root, file)} → ${spec}  (import from modules/${to}/index.js)`);
    }
  }
}

if (violations.length) {
  console.error(`Module boundary violations (${violations.length}):\n  ${violations.join('\n  ')}`);
  process.exit(1);
}
console.log('Module boundaries OK.');
