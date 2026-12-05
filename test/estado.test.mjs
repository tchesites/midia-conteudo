import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { lerEstado, jaPublicado, registrar, gravarEstado } from '../scripts/estado.mjs';

test('estado inicial vazio nao considera nada publicado', () => {
  const e = { publicados: {} };
  assert.equal(jaPublicado(e, '2026-12-01'), false);
});

test('tentativa com erro nao bloqueia uma nova tentativa', () => {
  const e = { publicados: { '2026-12-01': { mediaId: null, publicadoEm: null, erro: 'token ausente' } } };
  assert.equal(jaPublicado(e, '2026-12-01'), false);
});

test('registro manual continua contando como publicado sem mediaId', () => {
  const e = { publicados: { '2026-12-01': { mediaId: null, manual: true } } };
  assert.equal(jaPublicado(e, '2026-12-01'), true);
});
test('registrar cria a linha e marca como publicado', () => {
  const e = registrar(
    { publicados: {} },
    '2026-12-01',
    { mediaId: 'abc', permalink: 'https://x', publicadoEm: '2026-12-01T11:00:05Z', tentativas: 1 },
  );
  assert.equal(jaPublicado(e, '2026-12-01'), true);
  assert.equal(e.publicados['2026-12-01'].mediaId, 'abc');
});

test('registrar e imutavel', () => {
  const original = { publicados: {} };
  registrar(original, '2026-12-01', { mediaId: 'abc' });
  assert.deepEqual(original, { publicados: {} });
});

test('gravar e ler preservam conteudo, inclusive acentos', () => {
  const caminho = 'estado/teste-tmp.json';
  gravarEstado(
    caminho,
    registrar({ publicados: {} }, '2026-12-25', {
      mediaId: 'n',
      permalink: null,
      publicadoEm: '2026-12-25T11:00:00Z',
      tentativas: 1,
    }),
  );
  const lido = lerEstado(caminho);
  assert.equal(lido.publicados['2026-12-25'].mediaId, 'n');
  rmSync(caminho, { force: true });
});

test('arquivo inexistente devolve estado vazio', () => {
  assert.deepEqual(lerEstado('estado/nao-existe.json'), { publicados: {} });
});
