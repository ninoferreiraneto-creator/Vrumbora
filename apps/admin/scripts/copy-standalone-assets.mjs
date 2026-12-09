// Next's standalone output omits static assets; copy them next to server.js.
import { cpSync, existsSync } from 'node:fs';
const out = '.next/standalone/apps/admin';
cpSync('.next/static', `${out}/.next/static`, { recursive: true });
if (existsSync('public')) cpSync('public', `${out}/public`, { recursive: true });
