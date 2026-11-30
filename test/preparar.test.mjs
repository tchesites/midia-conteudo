import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { lerLegendas, converterParaJpeg, prepararPost } from '../scripts/preparar.mjs';

const MD = `# 2026-12-02 · Cliente checa

## Legenda

Primeira linha.

Segunda linha com acento: ação.

## Alt text

- Slide 1: "Capa em fundo creme."
- Slide 2: "Lista com três itens."
`;

test('lerLegendas extrai a legenda e o alt por slide', () => {
  const r = lerLegendas(MD);
  assert.match(r.legenda, /Segunda linha com acento: ação\./);
  assert.deepEqual(r.alts, ['Capa em fundo creme.', 'Lista com três itens.']);
});

test('lerLegendas falha quando falta alt de um slide', () => {
  assert.throws(() => lerLegendas(MD, { esperados: 3 }), /Slide 3/);
});

test('converterParaJpeg grava JPEG 1080x1350 dentro do limite', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prep-'));
  const entrada = path.join(dir, 'entrada.png');
  const saida = path.join(dir, 'saida.jpg');
  await sharp({ create: { width: 2160, height: 2700, channels: 3, background: '#064e3b' } })
    .png()
    .toFile(entrada);

  const r = await converterParaJpeg({ entrada, saida });
  assert.equal(r.largura, 1080);
  assert.equal(r.altura, 1350);
  assert.ok(r.bytes > 0);
  assert.ok(fs.statSync(saida).size <= 8 * 1024 * 1024);
  assert.deepEqual((await sharp(saida).metadata()).format, 'jpeg');
});

test('prepararPost monta o post.json com slides em ordem numerica', async () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'prep-repo-'));
  const origem = path.join(raiz, 'origem');
  fs.mkdirSync(origem, { recursive: true });

  for (const n of ['02', '01']) {
    await sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#065f46' } })
      .png()
      .toFile(path.join(origem, `${n}-cliente-checa.png`));
  }
  fs.writeFileSync(path.join(origem, 'legendas.md'), MD, 'utf8');

  const r = await prepararPost({
    repoDir: raiz,
    pastaOrigem: origem,
    pasta: '2026-12-02-cliente-checa',
    formato: 'imagem',
  });

  assert.deepEqual(r.meta.slides.map((s) => s.arquivo), ['01.jpg', '02.jpg']);
  assert.equal(r.meta.slides[0].alt, 'Capa em fundo creme.');
  assert.ok(fs.existsSync(path.join(raiz, 'midia', '2026-12-02-cliente-checa', '01.jpg')));
  assert.ok(fs.existsSync(path.join(raiz, 'posts', '2026-12-02-cliente-checa.json')));
});
