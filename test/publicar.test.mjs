import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { publicarDoDia } from '../scripts/publicar.mjs';

const AGORA = new Date('2026-12-01T11:00:00Z');

function repoFake({ status = 'aprovado', formato = 'imagem', legenda = 'Legenda do dia', slides, estado } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'midia-'));
  fs.mkdirSync(path.join(dir, 'calendario'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'posts'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'estado'), { recursive: true });

  const aSlides = slides ?? [{ arquivo: '01-dezembro-decide.jpg', alt: 'Slide 1' }];
  fs.writeFileSync(
    path.join(dir, 'calendario', '2026-12.json'),
    JSON.stringify({
      mes: '2026-12',
      fuso: 'America/Sao_Paulo',
      horario_padrao: '08:00',
      posts: [
        {
          data: '2026-12-01',
          tipo: 'declaracao',
          tema: 'dark',
          slug: 'dezembro-decide',
          pasta: '2026-12-01-dezembro-decide',
          formato,
          status,
        },
      ],
    }),
  );
  fs.writeFileSync(
    path.join(dir, 'posts', '2026-12-01-dezembro-decide.json'),
    JSON.stringify({ data: '2026-12-01', formato, legenda, slides: aSlides }),
  );
  if (estado) fs.writeFileSync(path.join(dir, 'estado', 'publicados.json'), JSON.stringify(estado));
  return dir;
}

function fakeFetch(respostas = []) {
  const chamadas = [];
  const fn = async (url, init = {}) => {
    chamadas.push({ url: String(url), init });
    const r = respostas.shift() ?? { body: { id: 'gerado' } };
    return { ok: r.ok ?? true, status: r.status ?? 200, json: async () => r.body };
  };
  fn.chamadas = chamadas;
  return fn;
}

const base = { igUserId: '17841', token: 't', dormir: async () => {}, midiaBaseUrl: 'https://exemplo.test/midia' };

test('dryRun nao chama a API nem grava estado', async () => {
  const repoDir = repoFake();
  const f = fakeFetch();
  const r = await publicarDoDia({ ...base, repoDir, data: '2026-12-01', agora: AGORA, dryRun: true, fetchImpl: f });

  assert.equal(r.resultado, 'publicar');
  assert.equal(f.chamadas.length, 0);
  const caminhoEstado = path.join(repoDir, 'estado', 'publicados.json');
  const estado = fs.existsSync(caminhoEstado)
    ? JSON.parse(fs.readFileSync(caminhoEstado, 'utf8'))
    : { publicados: {} };
  assert.deepEqual(estado.publicados, {});
});

test('imagem unica: cria 1 container, publica e grava mediaId', async () => {
  const repoDir = repoFake();
  const f = fakeFetch([
    { body: { data: [] } },
    { body: { id: 'container-1' } },
    { body: { status_code: 'FINISHED' } },
    { body: { id: 'media-1' } },
  ]);
  const r = await publicarDoDia({ ...base, repoDir, data: '2026-12-01', agora: AGORA, fetchImpl: f });

  assert.equal(r.resultado, 'publicado');
  assert.equal(r.mediaId, 'media-1');
  assert.equal(f.chamadas.length, 4);
  assert.match(f.chamadas[1].url, /\/media$/);
  const estado = JSON.parse(fs.readFileSync(path.join(repoDir, 'estado', 'publicados.json'), 'utf8'));
  assert.equal(estado.publicados['2026-12-01-dezembro-decide'].mediaId, 'media-1');
  const calendario = JSON.parse(fs.readFileSync(path.join(repoDir, 'calendario', '2026-12.json'), 'utf8'));
  assert.equal(calendario.posts[0].status, 'publicado');
  assert.equal(calendario.posts[0].mediaId, 'media-1');
});

test('story e reels só saem pelo agendador (Worker)', async () => {
  for (const formato of ['story', 'reels']) {
    const repoDir = repoFake({
      formato,
      slides: [{ arquivo: formato === 'reels' ? '01.mp4' : '01.jpg', alt: 'Um' }],
    });
    const f = fakeFetch();
    const r = await publicarDoDia({ ...base, repoDir, data: '2026-12-01', agora: AGORA, fetchImpl: f });
    assert.equal(r.resultado, 'falhou');
    assert.match(r.motivo, /agendador/);
    assert.equal(f.chamadas.length, 0);
  }
});

test('post do dia sem aprovacao falha sem chamar a API', async () => {
  const repoDir = repoFake({ status: 'planejado' });
  const f = fakeFetch();
  const r = await publicarDoDia({ ...base, repoDir, data: '2026-12-01', agora: AGORA, fetchImpl: f });

  assert.equal(r.resultado, 'falhou');
  assert.match(r.motivo, /status planejado/);
  assert.equal(f.chamadas.length, 0);
});

test('carrossel cria 3 itens + 1 container CAROUSEL e publica', async () => {
  const repoDir = repoFake({
    formato: 'carrossel',
    slides: [
      { arquivo: '01.jpg', alt: 'Um' },
      { arquivo: '02.jpg', alt: 'Dois' },
      { arquivo: '03.jpg', alt: 'Tres' },
    ],
  });
  const f = fakeFetch([
    { body: { data: [] } },
    { body: { id: 'i1' } },
    { body: { id: 'i2' } },
    { body: { id: 'i3' } },
    { body: { id: 'car' } },
    { body: { status_code: 'FINISHED' } },
    { body: { id: 'media-2' } },
  ]);
  const r = await publicarDoDia({ ...base, repoDir, data: '2026-12-01', agora: AGORA, fetchImpl: f });

  assert.equal(r.resultado, 'publicado');
  const criarCarrossel = f.chamadas.find((c) => decodeURIComponent(String(c.init.body)).includes('media_type=CAROUSEL'));
  assert.ok(criarCarrossel, 'deveria criar container de carrossel');
  assert.match(decodeURIComponent(String(criarCarrossel.init.body).replace(/\+/g, ' ')), /children=i1,i2,i3/);
});

test('carrossel com 1 slide falha antes de chamar a API', async () => {
  const repoDir = repoFake({ formato: 'carrossel', slides: [{ arquivo: '01.jpg', alt: 'Um' }] });
  const f = fakeFetch();
  const r = await publicarDoDia({ ...base, repoDir, data: '2026-12-01', agora: AGORA, fetchImpl: f });

  assert.equal(r.resultado, 'falhou');
  assert.match(r.motivo, /carrossel.*2 a 10/i);
  assert.equal(f.chamadas.length, 0);
});

test('slide sem alt falha com o nome do arquivo', async () => {
  const repoDir = repoFake({ slides: [{ arquivo: '01-sem-alt.jpg', alt: '' }] });
  const f = fakeFetch();
  const r = await publicarDoDia({ ...base, repoDir, data: '2026-12-01', agora: AGORA, fetchImpl: f });

  assert.equal(r.resultado, 'falhou');
  assert.match(r.motivo, /01-sem-alt\.jpg/);
  assert.equal(f.chamadas.length, 0);
});

test('legenda acima de 2200 caracteres falha', async () => {
  const repoDir = repoFake({ legenda: 'a'.repeat(2201) });
  const f = fakeFetch();
  const r = await publicarDoDia({ ...base, repoDir, data: '2026-12-01', agora: AGORA, fetchImpl: f });

  assert.equal(r.resultado, 'falhou');
  assert.match(r.motivo, /2200/);
  assert.equal(f.chamadas.length, 0);
});

test('ja publicado nao chama a API', async () => {
  const repoDir = repoFake({ estado: { publicados: { '2026-12-01-dezembro-decide': { mediaId: 'antigo' } } } });
  const f = fakeFetch();
  const r = await publicarDoDia({ ...base, repoDir, data: '2026-12-01', agora: AGORA, fetchImpl: f });

  assert.equal(r.resultado, 'ignorado');
  assert.match(r.motivo, /já publicado/);
  assert.equal(f.chamadas.length, 0);
});

test('reconcilia quando o estado nao tem a data mas a conta ja tem a legenda', async () => {
  const repoDir = repoFake();
  const f = fakeFetch([
    { body: { data: [{ id: 'm-velho', caption: 'Legenda do dia', timestamp: '2026-12-01T11:00:02+0000', permalink: 'p' }] } },
  ]);
  const r = await publicarDoDia({ ...base, repoDir, data: '2026-12-01', agora: AGORA, fetchImpl: f });

  assert.equal(r.resultado, 'publicado');
  assert.equal(r.mediaId, 'm-velho');
  assert.equal(f.chamadas.length, 1, 'só a listagem, sem criar container');
});

test('status pulado devolve resultado pulado sem alerta', async () => {
  const repoDir = repoFake({ status: 'pulado' });
  const f = fakeFetch();
  const r = await publicarDoDia({ ...base, repoDir, data: '2026-12-01', agora: AGORA, fetchImpl: f });

  assert.equal(r.resultado, 'pulado');
  assert.equal(f.chamadas.length, 0);
});

test('url publica padrao usa raw.githubusercontent.com', async () => {
  const repoDir = repoFake();
  const f = fakeFetch([
    { body: { data: [] } },
    { body: { id: 'container-1' } },
    { body: { status_code: 'FINISHED' } },
    { body: { id: 'media-1' } },
  ]);
  const { midiaBaseUrl: _ignorada, ...semMidiaBaseUrl } = base;
  await publicarDoDia({ ...semMidiaBaseUrl, repoDir, data: '2026-12-01', agora: AGORA, fetchImpl: f });
  const criar = f.chamadas.find((c) => decodeURIComponent(String(c.init.body ?? '')).includes('image_url='));
  assert.ok(criar, 'deveria criar o container com image_url');
  assert.match(
    decodeURIComponent(String(criar.init.body).replace(/\+/g, ' ')),
    /image_url=https:\/\/raw\.githubusercontent\.com\/tchesites\/midia-conteudo\/main\/midia\/2026-12-01-dezembro-decide\/01-dezembro-decide\.jpg/,
  );
});

test('pasta especifica com ignorarHorario publica antes do horario', async () => {
  const repoDir = repoFake();
  const f = fakeFetch([
    { body: { data: [] } },
    { body: { id: 'container-1' } },
    { body: { status_code: 'FINISHED' } },
    { body: { id: 'media-manual' } },
  ]);
  const r = await publicarDoDia({
    ...base,
    repoDir,
    pasta: '2026-12-01-dezembro-decide',
    ignorarHorario: true,
    agora: new Date('2026-12-01T10:00:00Z'),
    fetchImpl: f,
  });

  assert.equal(r.resultado, 'publicado');
  const estado = JSON.parse(fs.readFileSync(path.join(repoDir, 'estado', 'publicados.json'), 'utf8'));
  assert.equal(estado.publicados['2026-12-01-dezembro-decide'].mediaId, 'media-manual');
});

test('publica dois posts no mesmo dia, um do dia e um manual', async () => {
  const repoDir = repoFake();
  const calPath = path.join(repoDir, 'calendario', '2026-12.json');
  const calendario = JSON.parse(fs.readFileSync(calPath, 'utf8'));
  calendario.posts.push({
    data: '2026-12-01',
    tipo: 'declaracao',
    tema: 'dark',
    slug: 'extra',
    pasta: '2026-12-01-extra',
    formato: 'imagem',
    status: 'aprovado',
  });
  fs.writeFileSync(calPath, JSON.stringify(calendario));
  fs.writeFileSync(
    path.join(repoDir, 'posts', '2026-12-01-extra.json'),
    JSON.stringify({
      data: '2026-12-01',
      formato: 'imagem',
      legenda: 'Legenda extra',
      slides: [{ arquivo: '01-extra.jpg', alt: 'Slide extra' }],
    }),
  );

  const respostas = () => fakeFetch([
    { body: { data: [] } },
    { body: { id: 'container' } },
    { body: { status_code: 'FINISHED' } },
    { body: { id: 'media-x' } },
  ]);

  const r1 = await publicarDoDia({ ...base, repoDir, data: '2026-12-01', agora: AGORA, fetchImpl: respostas() });
  assert.equal(r1.resultado, 'publicado');

  const r2 = await publicarDoDia({
    ...base,
    repoDir,
    pasta: '2026-12-01-extra',
    ignorarHorario: true,
    agora: AGORA,
    fetchImpl: respostas(),
  });
  assert.equal(r2.resultado, 'publicado');

  const estado = JSON.parse(fs.readFileSync(path.join(repoDir, 'estado', 'publicados.json'), 'utf8'));
  assert.ok(estado.publicados['2026-12-01-dezembro-decide']);
  assert.ok(estado.publicados['2026-12-01-extra']);
  const depois = JSON.parse(fs.readFileSync(calPath, 'utf8'));
  assert.equal(depois.posts[0].status, 'publicado');
  assert.equal(depois.posts[1].status, 'publicado');
});

test('atraso acima da tolerancia falha para acionar alerta', async () => {
  const repoDir = repoFake();
  const f = fakeFetch();
  const r = await publicarDoDia({
    ...base,
    repoDir,
    data: '2026-12-01',
    agora: new Date('2026-12-01T12:30:00Z'),
    fetchImpl: f,
  });

  assert.equal(r.resultado, 'falhou');
  assert.match(r.motivo, /atraso/);
  assert.equal(f.chamadas.length, 0);
});
