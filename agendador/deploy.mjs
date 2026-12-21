#!/usr/bin/env node
// Publica o Worker do agendador na Cloudflare e grava os segredos.
// Baseado no deploy.js do instagram-mcp (MIT, Copyright (c) 2026 Matheus France).
//
// Uso (na raiz do midia-conteudo):  npm run deploy:agendador
// .env na raiz:
//   META_ACCESS_TOKEN=...   (token da Meta; vira o segredo META_TOKEN)
//   IG_USER_ID=17841408527145326
//   WORKER_API_KEY=...      (gerada sozinha se faltar)
//
// Antes, uma vez: npx wrangler login e ativar o R2 no painel da Cloudflare.
import { execSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(raiz, '.env');
const workerDir = path.join(raiz, 'agendador', 'worker');
const BUCKET = 'tchesites-instagram-midia';

try {
  process.loadEnvFile(envPath);
} catch {
  // .env ainda não existe; o script cria no fim
}

const token = process.env.META_ACCESS_TOKEN || process.env.IG_ACCESS_TOKEN || '';
const igUserId = process.env.IG_USER_ID || '';
let workerKey = process.env.WORKER_API_KEY || '';

if (!igUserId) {
  console.error('❌ Falta IG_USER_ID no .env (ex.: 17841408527145326).');
  process.exit(1);
}
if (!workerKey) {
  workerKey = crypto.randomBytes(32).toString('hex');
  console.log('🔑 WORKER_API_KEY gerada.');
}
if (!token) {
  console.warn('⚠️  Sem META_ACCESS_TOKEN/IG_ACCESS_TOKEN no .env: o Worker será publicado, mas o segredo META_TOKEN não será gravado.');
}

const wrangler = (args) =>
  execSync(`npx wrangler ${args}`, { cwd: workerDir, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });

function segredo(nome, valor) {
  const r = spawnSync('npx', ['wrangler', 'secret', 'put', nome], {
    cwd: workerDir,
    input: valor,
    encoding: 'utf8',
    shell: true,
  });
  if (r.status !== 0) throw new Error(`Falha ao gravar ${nome}: ${r.stderr || r.stdout}`);
}

console.log('1/5 Bucket R2...');
try {
  wrangler(`r2 bucket create ${BUCKET}`);
  console.log(`    criado: ${BUCKET}`);
} catch (e) {
  const msg = String(e.stderr || e.stdout || e.message);
  if (/already exists|10004/i.test(msg)) console.log('    já existe');
  else if (/enable R2|10042/i.test(msg)) {
    console.error('❌ Ative o R2 no painel da Cloudflare e rode de novo.');
    process.exit(1);
  } else throw e;
}

console.log('2/5 Publicando o Worker...');
const saida = wrangler(`deploy --var IG_USER_ID:${igUserId}`);
const url = saida.match(/https:\/\/[\w.-]+\.workers\.dev/)?.[0];
if (!url) {
  console.error(saida);
  throw new Error('Não achei a URL do Worker na saída do deploy.');
}
console.log(`    ${url}`);

console.log('3/5 Gravando segredo API_KEY...');
segredo('API_KEY', workerKey);

if (token) {
  console.log('4/5 Gravando segredo META_TOKEN...');
  segredo('META_TOKEN', token);
} else {
  console.log('4/5 META_TOKEN não gravado (sem token no .env).');
}

console.log('5/5 Atualizando o .env...');
let env = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
const definir = (chave, valor) => {
  const linha = `${chave}=${valor}`;
  const re = new RegExp(`^${chave}=.*$`, 'm');
  env = re.test(env) ? env.replace(re, linha) : `${env}${env.endsWith('\n') || env === '' ? '' : '\n'}${linha}\n`;
};
definir('WORKER_API_KEY', workerKey);
definir('WORKER_URL', url);
fs.writeFileSync(envPath, env, 'utf8');

try {
  const r = await fetch(`${url}/saude`, { headers: { Authorization: `Bearer ${workerKey}` } });
  console.log(`\n✅ Agendador no ar: ${url}`);
  console.log(`   saúde: ${r.status} ${await r.text()}`);
} catch (e) {
  console.warn(`\n⚠️  Worker publicado em ${url}, mas /saude falhou agora: ${e.message}`);
}
