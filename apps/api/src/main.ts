import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { createApp } from './app.factory.js';
import { loadEnv } from './env/env.js';

if (existsSync('.env')) process.loadEnvFile('.env');
const env = loadEnv();
const app = await createApp(env);
await app.listen(env.PORT);
console.log(`VRUMBORA API (${env.NODE_ENV}) listening on :${env.PORT}`);
