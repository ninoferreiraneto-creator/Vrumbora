#!/usr/bin/env node
// Local demo on one computer (Windows, macOS or Linux), so the app can be tried on a phone with
// Expo Go on the same Wi-Fi. Uses only Node built-ins; everything else runs through pnpm/docker.
//
//   node scripts/demo-local.mjs preparar   first time: installs, builds, creates demo data (~10 min)
//   node scripts/demo-local.mjs iniciar    every time: starts API, admin and the Expo QR code
//   node scripts/demo-local.mjs repor      wipes the demo database so "preparar" starts over
//
// Secrets are generated on the machine and stay in gitignored files (apps/api/.env.demo-local,
// *.local.md, *.local.html). Demo mode refuses NODE_ENV=production (see env validation).
import { spawn, spawnSync } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const apiDir = resolve(root, 'apps/api');
const adminDir = resolve(root, 'apps/admin');
const mobileDir = resolve(root, 'apps/mobile');
const envFile = resolve(apiDir, '.env.demo-local');
const accessFile = resolve(root, 'ACESSOS-DEMO.local.md');
const qrFile = resolve(root, 'ACESSOS-DEMO-QR.local.html');
const staffSheet = resolve(root, 'demo-access.local.md');
const compose = ['compose', '-f', resolve(root, 'infra/compose/docker-compose.yml')];
const isWin = process.platform === 'win32';
const DB = 'vrumbora_demo';
const API_PORT = 3000;
const ADMIN_PORT = 3001;

const say = (s = '') => console.log(s);
const step = (s) => console.log(`\n=== ${s} ===`);
function fail(msg) {
  console.error(`\n✖ ${msg}`);
  process.exit(1);
}
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

/** pnpm is a .cmd file on Windows, which Node only starts through a shell. Args never hold spaces. */
function pnpm(args, opts = {}) {
  const r = spawnSync('pnpm', args, { stdio: 'inherit', shell: isWin, ...opts });
  if (r.status !== 0) fail(`O comando "pnpm ${args.join(' ')}" falhou (veja as mensagens acima).`);
  return r;
}
function docker(args, opts = {}) {
  return spawnSync('docker', args, { encoding: 'utf8', ...opts });
}
const psql = (db, sql) =>
  docker([...compose, 'exec', '-T', 'postgres', 'psql', '-U', 'vrumbora', '-d', db, '-tAc', sql]);

function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2];
  }
  return out;
}

function checkTools() {
  step('A verificar o computador');
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 22)
    fail(
      `É preciso o Node 22 ou mais recente (tem o ${process.versions.node}). Instale a versão "LTS" em nodejs.org.`,
    );
  if (spawnSync('pnpm', ['--version'], { shell: isWin, stdio: 'ignore' }).status !== 0)
    fail('Falta o pnpm. Escreva: npm install -g pnpm@10   e depois repita este comando.');
  if (docker(['info'], { stdio: 'ignore' }).status !== 0)
    fail(
      'O Docker não está a correr. Abra o "Docker Desktop", espere até dizer "running" e repita.',
    );
  say('Node, pnpm e Docker: OK');
}

async function startInfra() {
  step('A ligar a base de dados (Docker)');
  if (docker([...compose, 'up', '-d', 'postgres', 'redis'], { stdio: 'inherit' }).status !== 0)
    fail('O Docker não conseguiu arrancar a base de dados.');
  for (let i = 0; i < 60; i++) {
    if (
      docker([...compose, 'exec', '-T', 'postgres', 'pg_isready', '-U', 'vrumbora'], {
        stdio: 'ignore',
      }).status === 0
    ) {
      say('Base de dados pronta.');
      return;
    }
    await delay(2000);
  }
  fail('A base de dados não respondeu a tempo. Tente outra vez.');
}

function demoEnv() {
  if (!existsSync(envFile))
    fail(
      'Ainda não preparou a demonstração. Escreva primeiro: node scripts/demo-local.mjs preparar',
    );
  return parseEnv(readFileSync(envFile, 'utf8'));
}

function writeDemoEnv() {
  if (existsSync(envFile)) return;
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const b64 = (s) => Buffer.from(s).toString('base64');
  const values = {
    JWT_PRIVATE_KEY_B64: b64(privateKey.export({ type: 'pkcs8', format: 'pem' })),
    JWT_PUBLIC_KEY_B64: b64(publicKey.export({ type: 'spki', format: 'pem' })),
    OTP_HMAC_SECRET: randomBytes(32).toString('base64url'),
    DATA_ENCRYPTION_KEY_B64: randomBytes(32).toString('base64'),
    NODE_ENV: 'staging',
    PORT: String(API_PORT),
    DATABASE_URL: `postgres://vrumbora:vrumbora_dev@localhost:5432/${DB}`,
    REDIS_URL: 'redis://localhost:6379/3',
    CORS_ORIGINS: `http://localhost:${ADMIN_PORT}`,
    PUBLIC_WEB_URL: `http://localhost:${ADMIN_PORT}`,
    OTP_DEFAULT_PROVIDER: 'demo-inbox',
    DEMO_MODE: 'true',
    ADMIN_SEED_EMAIL: '',
    ADMIN_SEED_PASSWORD: '',
  };
  let text = readFileSync(resolve(root, '.env.example'), 'utf8');
  for (const [k, v] of Object.entries(values)) {
    const re = new RegExp(`^${k}=.*$`, 'm');
    text = re.test(text) ? text.replace(re, `${k}=${v}`) : `${text.trimEnd()}\n${k}=${v}\n`;
  }
  writeFileSync(envFile, text, { mode: 0o600 });
}

function startApi(env) {
  return spawn(process.execPath, ['dist/src/main.js'], {
    cwd: apiDir,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}
async function waitForApi(child) {
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null) fail(`A API parou ao arrancar:\n${log.slice(-2000)}`);
    const ok = await fetch(`http://localhost:${API_PORT}/health/ready`).then(
      (r) => r.ok,
      () => false,
    );
    if (ok) return;
    await delay(1000);
  }
  fail(`A API não respondeu a tempo:\n${log.slice(-2000)}`);
}
function stop(child) {
  if (!child || child.exitCode !== null) return;
  if (isWin) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGTERM');
}

async function writeAccessSheet(email, password, otpauth) {
  const secret = new URL(otpauth).searchParams.get('secret');
  writeFileSync(
    accessFile,
    `# Acessos da demonstração local (NÃO partilhe este ficheiro)

Painel: http://localhost:${ADMIN_PORT}

**Super Admin**
- Email: \`${email}\`
- Palavra-passe: \`${password}\`
- Código de autenticação: abra \`ACESSOS-DEMO-QR.local.html\` e leia o QR com o Google
  Authenticator ou o Microsoft Authenticator. Ou escreva esta chave à mão: \`${secret}\`

Os telefones da passageira e do motorista estão em \`demo-access.local.md\`.
O código de entrada na app aparece no painel, em **Códigos de demonstração**.
`,
    { mode: 0o600 },
  );
  const QRCode = createRequire(resolve(adminDir, 'package.json'))('qrcode');
  const img = await QRCode.toDataURL(otpauth, { margin: 2, width: 320 });
  writeFileSync(
    qrFile,
    `<!doctype html><meta charset="utf-8"><title>Código do Super Admin</title>
<body style="font-family:sans-serif;text-align:center;padding:40px">
<h1>Leia com a app de autenticação</h1><img src="${img}" alt="QR"><p>Feche esta página depois de ler.</p></body>`,
    { mode: 0o600 },
  );
}

async function prepare() {
  checkTools();
  await startInfra();

  step('A criar a base de dados da demonstração');
  const exists =
    psql('vrumbora', `SELECT 1 FROM pg_database WHERE datname='${DB}'`).stdout?.trim() === '1';
  if (!exists && psql('vrumbora', `CREATE DATABASE ${DB}`).status !== 0)
    fail('Não foi possível criar a base de dados.');
  psql(DB, 'CREATE EXTENSION IF NOT EXISTS postgis');
  writeDemoEnv();
  const fileEnv = demoEnv();
  const env = { ...process.env, ...fileEnv };

  step('A instalar as peças do projeto (pode demorar alguns minutos)');
  pnpm(['install'], { cwd: root });
  step('A construir o sistema (pode demorar alguns minutos)');
  pnpm(['build'], { cwd: root, env });

  step('A preparar as tabelas');
  pnpm(['db:migrate'], { cwd: apiDir, env });

  const email = 'superadmin@vrumbora.demo';
  const password = randomBytes(18).toString('base64url');
  const seed = spawnSync('pnpm', ['db:seed'], {
    cwd: apiDir,
    shell: isWin,
    encoding: 'utf8',
    env: { ...env, ADMIN_SEED_EMAIL: email, ADMIN_SEED_PASSWORD: password },
  });
  if (seed.status !== 0) fail(`A criação dos dados base falhou:\n${seed.stderr || seed.stdout}`);
  const otpauth = /otpauth:\/\/\S+/.exec(seed.stdout)?.[0];
  if (otpauth) await writeAccessSheet(email, password, otpauth);
  else if (!existsSync(accessFile))
    fail('O Super Admin já existia sem folha de acessos. Escreva "repor" e depois "preparar".');

  step('A criar passageiros, motoristas e viagens de demonstração (alguns minutos)');
  const api = startApi(env);
  try {
    await waitForApi(api);
    pnpm(['demo:seed'], { cwd: apiDir, env: { ...env, DEMO_ACCESS_FILE: staffSheet } });
  } finally {
    stop(api);
  }

  step('Pronto!');
  say(`Os seus acessos estão em:  ${accessFile}`);
  say('Abra ACESSOS-DEMO-QR.local.html e leia o QR com a app de autenticação.');
  say('\nAgora escreva:  node scripts/demo-local.mjs iniciar');
}

function lanAddresses() {
  const out = [];
  for (const list of Object.values(networkInterfaces()))
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  const priv = (ip) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
  return [...out.filter(priv), ...out.filter((ip) => !priv(ip))];
}

async function start() {
  checkTools();
  await startInfra();
  const env = { ...process.env, ...demoEnv() };
  const ipArg = process.argv.indexOf('--ip');
  const ip = ipArg > 0 ? process.argv[ipArg + 1] : lanAddresses()[0];
  if (!ip) fail('Não encontrei a rede Wi-Fi deste computador. Ligue-o ao Wi-Fi e repita.');

  step('A arrancar a API e o painel');
  const children = [];
  const api = startApi(env);
  children.push(api);
  await waitForApi(api);
  const admin = spawn(process.execPath, ['.next/standalone/apps/admin/server.js'], {
    cwd: adminDir,
    stdio: 'ignore',
    env: {
      ...process.env,
      PORT: String(ADMIN_PORT),
      HOSTNAME: 'localhost',
      API_URL: `http://localhost:${API_PORT}`,
      DEMO_MODE: 'true',
      DISPLAY_TIME_ZONE: process.env.DISPLAY_TIME_ZONE ?? 'Africa/Luanda',
    },
  });
  children.push(admin);
  const shutdown = () => {
    children.forEach(stop);
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  say(`
Painel (no computador):  http://localhost:${ADMIN_PORT}
   Entre com os dados de ACESSOS-DEMO.local.md

No telemóvel (no MESMO Wi-Fi que este computador):
   1. Abra a Expo Go e leia o QR code que vai aparecer em baixo.
   2. Entre com o telefone da passageira (está em demo-access.local.md).
   3. O código de entrada aparece no painel, em "Códigos de demonstração".

Se o Windows perguntar se o Node pode usar a rede, escolha "Redes privadas" e "Permitir".
Endereço usado pelo telemóvel: http://${ip}:${API_PORT}   (outro? use --ip <endereço>)
Para parar tudo: Ctrl+C
`);
  const expo = spawn('pnpm', ['exec', 'expo', 'start', '--lan'], {
    cwd: mobileDir,
    stdio: 'inherit',
    shell: isWin,
    env: {
      ...process.env,
      EXPO_PUBLIC_API_URL: `http://${ip}:${API_PORT}`,
      REACT_NATIVE_PACKAGER_HOSTNAME: ip,
    },
  });
  children.push(expo);
  expo.on('exit', shutdown);
}

function reset() {
  checkTools();
  step('A apagar a demonstração');
  docker([...compose, 'up', '-d', 'postgres', 'redis'], { stdio: 'ignore' });
  psql('vrumbora', `DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  docker([...compose, 'exec', '-T', 'redis', 'redis-cli', '-n', '3', 'flushdb'], {
    stdio: 'ignore',
  });
  say('Feito. Os ficheiros de acessos antigos deixam de servir.');
  say('Escreva agora:  node scripts/demo-local.mjs preparar');
}

const cmd = process.argv[2];
if (cmd === 'preparar') await prepare();
else if (cmd === 'iniciar') await start();
else if (cmd === 'repor') reset();
else say('Use: node scripts/demo-local.mjs preparar | iniciar | repor');
