// Ponte com o agendador (Cloudflare Worker): envio dos aprovados e sincronização do estado.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { enviarPendentes, sincronizar, hojeBrasilia } from '../scripts/agendador.mjs';

function criarRepoFake() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'midia-agendador-'));
  fs.mkdirSync(path.join(dir, 'calendario'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'posts'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'midia', '2027-01-02-serra'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'midia', '2027-01-03-padaria'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'estado'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'estado', 'publicados.json'), '{"publicados":{}}\n');

  const calDez = {
    mes: '2026-12',
    fuso: 'America/Sao_Paulo',
    horario_padrao: '09:00',
    legenda: 'teste',
    posts: [
      { data: '2026-12-30', tipo: 'declaracao', slug: 'passado', pasta: '2026-12-30-passado', formato: 'imagem', status: 'aprovado' },
    ],
  };
  fs.writeFileSync(path.join(dir, 'calendario', '2026-12.json'), `${JSON.stringify(calDez, null, 2)}\n`);

  const cal = {
    mes: '2027-01',
    fuso: 'America/Sao_Paulo',
    horario_padrao: '09:00',
    legenda: 'teste',
    posts: [
      { data: '2027-01-02', tipo: 'declaracao', slug: 'serra', pasta: '2027-01-02-serra', formato: 'carrossel', status: 'aprovado' },
      { data: '2027-01-03', tipo: 'declaracao', slug: 'padaria', pasta: '2027-01-03-padaria', formato: 'imagem', status: 'aprovado' },
      { data: '2027-01-04', tipo: 'declaracao', slug: 'rascunho', pasta: '2027-01-04-rascunho', formato: 'imagem', status: 'rascunho' },
    ],
  };
  fs.writeFileSync(path.join(dir, 'calendario', '2027-01.json'), `${JSON.stringify(cal, null, 2)}\n`);

  fs.writeFileSync(
    path.join(dir, 'posts', '2027-01-02-serra.json'),
    JSON.stringify({
      data: '2027-01-02',
      formato: 'carrossel',
      legenda: 'Legenda de teste',
      slides: [
        { arquivo: '01.jpg', alt: 'Slide 1' },
        { arquivo: '02.jpg', alt: 'Slide 2' },
      ],
    }),
  );
  fs.writeFileSync(path.join(dir, 'midia', '2027-01-02-serra', '01.jpg'), Buffer.from('jpg1'));
  fs.writeFileSync(path.join(dir, 'midia', '2027-01-02-serra', '02.jpg'), Buffer.from('jpg2'));

  fs.writeFileSync(
    path.join(dir, 'posts', '2027-01-03-padaria.json'),
    JSON.stringify({
      data: '2027-01-03',
      formato: 'imagem',
      legenda: 'Outra legenda',
      slides: [{ arquivo: '01.jpg', alt: 'Só um' }],
    }),
  );
  fs.writeFileSync(path.join(dir, 'midia', '2027-01-03-padaria', '01.jpg'), Buffer.from('jpg3'));

  return dir;
}

function workerFake({ trabalhos = [] } = {}) {
  const estado = { trabalhos: [...trabalhos], uploads: [], posts: [] };
  let seq = 0;
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    if (init.headers?.Authorization !== 'Bearer chave') {
      return new Response(JSON.stringify({ erro: 'não autorizado' }), { status: 401 });
    }
    if ((init.method ?? 'GET') === 'GET' && u.pathname === '/trabalhos') {
      return new Response(JSON.stringify(estado.trabalhos), { status: 200 });
    }
    if (init.method === 'PUT' && u.pathname.startsWith('/midia/')) {
      const nome = decodeURIComponent(u.pathname.slice('/midia/'.length));
      estado.uploads.push({ nome, bytes: init.body.length, contentType: init.headers?.['Content-Type'] });
      const chave = `m/abc/${nome}`;
      return new Response(JSON.stringify({ chave, url: `https://worker.example/${chave}` }), { status: 200 });
    }
    if (init.method === 'POST' && u.pathname === '/trabalhos') {
      const body = JSON.parse(init.body);
      estado.posts.push(body);
      const t = { id: `id${++seq}`, ...body, estado: 'pendente' };
      estado.trabalhos.push(t);
      return new Response(JSON.stringify(t), { status: 201 });
    }
    return new Response(JSON.stringify({ erro: 'rota não encontrada' }), { status: 404 });
  };
  return { estado, fetchImpl };
}

test('hojeBrasilia usa o fuso de São Paulo', () => {
  assert.equal(hojeBrasilia(new Date('2027-01-01T01:00:00Z')), '2026-12-31');
  assert.equal(hojeBrasilia(new Date('2027-01-01T12:00:00Z')), '2027-01-01');
});

test('enviarPendentes envia aprovados de hoje em diante, com alt e horário de Brasília', async () => {
  const repoDir = criarRepoFake();
  const { estado, fetchImpl } = workerFake();
  const agora = new Date('2026-12-31T15:00:00Z');

  const r = await enviarPendentes({ repoDir, workerUrl: 'https://worker.example/', workerKey: 'chave', fetchImpl, agora });

  assert.equal(r.enviados.length, 2);
  assert.equal(r.pulados.length, 0);
  assert.equal(r.erros.length, 0);
  assert.equal(estado.posts.length, 2);

  const serra = estado.posts.find((p) => p.rotulo === '2027-01-02-serra');
  assert.equal(serra.tipo, 'carrossel');
  assert.equal(serra.quando, '2027-01-02T09:00:00-03:00');
  assert.equal(serra.legenda, 'Legenda de teste');
  assert.deepEqual(serra.midias.map((m) => m.alt), ['Slide 1', 'Slide 2']);
  assert.ok(serra.midias.every((m) => m.chave && m.url.startsWith('https://worker.example/')));

  const padaria = estado.posts.find((p) => p.rotulo === '2027-01-03-padaria');
  assert.equal(padaria.tipo, 'imagem');
  assert.equal(padaria.quando, '2027-01-03T09:00:00-03:00');
  assert.deepEqual(padaria.midias.map((m) => m.alt), ['Só um']);

  assert.deepEqual(estado.uploads.map((u) => u.nome).sort(), [
    '2027-01-02-serra-01.jpg',
    '2027-01-02-serra-02.jpg',
    '2027-01-03-padaria-01.jpg',
  ]);

  // Segunda execução: não duplica.
  const r2 = await enviarPendentes({ repoDir, workerUrl: 'https://worker.example', workerKey: 'chave', fetchImpl, agora });
  assert.equal(r2.enviados.length, 0);
  assert.equal(r2.pulados.length, 2);
  assert.equal(estado.posts.length, 2);
});

test('enviarPendentes --dry-run não chama a rede', async () => {
  const repoDir = criarRepoFake();
  const semRede = async () => {
    throw new Error('não deveria chamar a rede');
  };
  const r = await enviarPendentes({
    repoDir,
    workerUrl: 'https://worker.example',
    workerKey: 'chave',
    fetchImpl: semRede,
    agora: new Date('2026-12-31T15:00:00Z'),
    dryRun: true,
  });
  assert.equal(r.enviados.length, 2);
  assert.ok(r.enviados.every((e) => e.dryRun === true));
});

test('enviarPendentes registra erro de post sem metadado e continua os outros', async () => {
  const repoDir = criarRepoFake();
  fs.rmSync(path.join(repoDir, 'posts', '2027-01-03-padaria.json'));
  const { estado, fetchImpl } = workerFake();
  const r = await enviarPendentes({
    repoDir,
    workerUrl: 'https://worker.example',
    workerKey: 'chave',
    fetchImpl,
    agora: new Date('2026-12-31T15:00:00Z'),
  });
  assert.equal(r.enviados.length, 1);
  assert.equal(r.erros.length, 1);
  assert.match(r.erros[0].motivo, /ENOENT/);
  assert.equal(estado.posts.length, 1);
});

test('enviarPendentes envia reels como vídeo mp4 (tipo reels e Content-Type video/mp4)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'midia-reels-'));
  fs.mkdirSync(path.join(dir, 'calendario'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'posts'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'midia', '2027-01-05-reel'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'calendario', '2027-01.json'), JSON.stringify({
    mes: '2027-01',
    fuso: 'America/Sao_Paulo',
    horario_padrao: '09:00',
    posts: [
      { data: '2027-01-05', slug: 'reel', pasta: '2027-01-05-reel', formato: 'reels', status: 'aprovado', horario: '20:00' },
    ],
  }));
  fs.writeFileSync(path.join(dir, 'posts', '2027-01-05-reel.json'), JSON.stringify({
    data: '2027-01-05',
    formato: 'reels',
    legenda: 'Legenda do reel',
    slides: [{ arquivo: '01.mp4', alt: 'Vídeo do apresentador' }],
  }));
  fs.writeFileSync(path.join(dir, 'midia', '2027-01-05-reel', '01.mp4'), Buffer.from('mp4'));

  const { estado, fetchImpl } = workerFake();
  const r = await enviarPendentes({
    repoDir: dir,
    workerUrl: 'https://worker.example',
    workerKey: 'chave',
    fetchImpl,
    agora: new Date('2027-01-05T12:00:00Z'),
  });

  assert.equal(r.enviados.length, 1);
  assert.equal(r.erros.length, 0);
  assert.equal(estado.uploads.length, 1);
  assert.equal(estado.uploads[0].contentType, 'video/mp4');
  const t = estado.posts[0];
  assert.equal(t.tipo, 'reels');
  assert.equal(t.quando, '2027-01-05T20:00:00-03:00');
  assert.equal(t.legenda, 'Legenda do reel');
  assert.deepEqual(t.midias.map((m) => m.chave), ['m/abc/2027-01-05-reel-01.mp4']);
});

test('sincronizar atualiza calendário e estado com publicados e falhas do Worker', async () => {
  const repoDir = criarRepoFake();
  const { fetchImpl } = workerFake({
    trabalhos: [
      { id: 'a', rotulo: '2027-01-02-serra', estado: 'publicado', mediaId: 'm1', publicadoEm: '2027-01-02T12:00:05.000Z', link: 'https://instagram.com/p/1' },
      { id: 'b', rotulo: '2027-01-03-padaria', estado: 'falhou', erro: 'Graph API 500: erro' },
      { id: 'c', rotulo: '2027-01-04-rascunho', estado: 'pendente' },
    ],
  });

  const r = await sincronizar({ repoDir, workerUrl: 'https://worker.example', workerKey: 'chave', fetchImpl });
  assert.equal(r.publicados.length, 1);
  assert.equal(r.falhas.length, 1);
  assert.equal(r.ignorados, 1);

  const cal = JSON.parse(fs.readFileSync(path.join(repoDir, 'calendario', '2027-01.json'), 'utf8'));
  assert.equal('horarioPadrao' in cal, false, 'não pode vazar horarioPadrao no arquivo');
  const serra = cal.posts.find((p) => p.pasta === '2027-01-02-serra');
  assert.equal(serra.status, 'publicado');
  assert.equal(serra.mediaId, 'm1');
  assert.equal(serra.publicadoEm, '2027-01-02T12:00:05.000Z');
  assert.equal(serra.permalink, 'https://instagram.com/p/1');
  const padaria = cal.posts.find((p) => p.pasta === '2027-01-03-padaria');
  assert.equal(padaria.status, 'falhou');
  assert.equal(padaria.erro, 'Graph API 500: erro');
  const calDez = JSON.parse(fs.readFileSync(path.join(repoDir, 'calendario', '2026-12.json'), 'utf8'));
  assert.equal(calDez.posts.find((p) => p.pasta === '2026-12-30-passado').status, 'aprovado');

  const estado = JSON.parse(fs.readFileSync(path.join(repoDir, 'estado', 'publicados.json'), 'utf8'));
  assert.deepEqual(estado.publicados['2027-01-02-serra'], {
    mediaId: 'm1',
    permalink: 'https://instagram.com/p/1',
    publicadoEm: '2027-01-02T12:00:05.000Z',
    tentativas: 1,
  });
  assert.equal(estado.publicados['2027-01-03-padaria'].erro, 'Graph API 500: erro');
  assert.equal(estado.publicados['2027-01-03-padaria'].mediaId, null);

  const antes = fs.readFileSync(path.join(repoDir, 'calendario', '2027-01.json'), 'utf8');
  const r2 = await sincronizar({ repoDir, workerUrl: 'https://worker.example', workerKey: 'chave', fetchImpl });
  assert.equal(r2.publicados.length, 0);
  assert.equal(r2.falhas.length, 0);
  assert.equal(r2.ignorados, 3);
  assert.equal(fs.readFileSync(path.join(repoDir, 'calendario', '2027-01.json'), 'utf8'), antes);
});
