import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarCliente } from '../scripts/instagram.mjs';

function fakeFetch(respostas) {
  const chamadas = [];
  const fn = async (url, init = {}) => {
    chamadas.push({ url: String(url), init });
    const r = respostas.shift() ?? { body: {} };
    return {
      ok: r.ok ?? true,
      status: r.status ?? 200,
      json: async () => r.body,
      text: async () => JSON.stringify(r.body),
    };
  };
  fn.chamadas = chamadas;
  return fn;
}

const corpo = (chamada) => decodeURIComponent(String(chamada.init.body ?? '').replace(/\+/g, ' '));

test('cria item de carrossel com alt_text e is_carousel_item', async () => {
  const f = fakeFetch([{ body: { id: 'c1' } }]);
  const cli = criarCliente({ token: 't', igUserId: '17841', fetchImpl: f });
  const r = await cli.criarItem({ imageUrl: 'https://x/1.jpg', alt: 'Slide 1', isCarousel: true });

  assert.equal(r.id, 'c1');
  assert.match(corpo(f.chamadas[0]), /is_carousel_item=true/);
  assert.match(corpo(f.chamadas[0]), /alt_text=Slide 1/);
  assert.match(corpo(f.chamadas[0]), /image_url=https:\/\/x\/1.jpg/);
  assert.match(f.chamadas[0].url, /v23\.0\/17841\/media/);
});

test('usa graph.facebook.com como host padrao', async () => {
  const f = fakeFetch([{ body: { id: 'c1' } }]);
  const cli = criarCliente({ token: 't', igUserId: '17841', fetchImpl: f });
  await cli.criarItem({ imageUrl: 'https://x/1.jpg', alt: 'Slide 1' });
  assert.match(f.chamadas[0].url, /^https:\/\/graph\.facebook\.com\/v23\.0\/17841\/media/);
});

test('cria carrossel com children em ordem', async () => {
  const f = fakeFetch([{ body: { id: 'car' } }]);
  const cli = criarCliente({ token: 't', igUserId: '17841', fetchImpl: f });
  await cli.criarCarrossel({ children: ['a', 'b', 'c'], caption: 'Legenda' });

  assert.match(corpo(f.chamadas[0]), /media_type=CAROUSEL/);
  assert.match(corpo(f.chamadas[0]), /children=a,b,c/);
  assert.match(corpo(f.chamadas[0]), /caption=Legenda/);
});

test('espera o container ficar FINISHED', async () => {
  const f = fakeFetch([{ body: { status_code: 'IN_PROGRESS' } }, { body: { status_code: 'FINISHED' } }]);
  const cli = criarCliente({ token: 't', igUserId: '17841', fetchImpl: f, dormir: async () => {} });
  await cli.esperarPronto('c1', { intervaloMs: 1 });
  assert.equal(f.chamadas.length, 2);
});

test('desiste quando o container falha', async () => {
  const f = fakeFetch([{ body: { status_code: 'ERROR', status: 'Falhou' } }]);
  const cli = criarCliente({ token: 't', igUserId: '17841', fetchImpl: f, dormir: async () => {} });
  await assert.rejects(() => cli.esperarPronto('c1'), /ERROR/);
});

test('erro da Meta vira erro legivel', async () => {
  const f = fakeFetch([
    { ok: false, status: 400, body: { error: { message: 'Invalid image', code: 9004 } } },
  ]);
  const cli = criarCliente({ token: 't', igUserId: '17841', fetchImpl: f });
  await assert.rejects(() => cli.criarItem({ imageUrl: 'x', alt: 'a' }), /Invalid image.*9004/);
});

test('publica o container e devolve o id da midia', async () => {
  const f = fakeFetch([{ body: { id: 'media-1' } }]);
  const cli = criarCliente({ token: 't', igUserId: '17841', fetchImpl: f });
  const r = await cli.publicar('c1');
  assert.equal(r.id, 'media-1');
  assert.match(f.chamadas[0].url, /media_publish\?creation_id=c1/);
});

test('lista midia com caption para reconciliacao', async () => {
  const f = fakeFetch([{ body: { data: [{ id: 'm1', caption: 'x', timestamp: 't', permalink: 'p' }] } }]);
  const cli = criarCliente({ token: 't', igUserId: '17841', fetchImpl: f });
  const r = await cli.listarMidia({ limite: 5 });
  assert.equal(r.length, 1);
  assert.match(f.chamadas[0].url, /fields=id,caption,timestamp,permalink/);
  assert.match(f.chamadas[0].url, /limit=5/);
});

test('renova token de longa duracao', async () => {
  const f = fakeFetch([{ body: { access_token: 'novo', expires_in: 5184000 } }]);
  const cli = criarCliente({ token: 't', igUserId: '17841', fetchImpl: f });
  const r = await cli.renovarToken();
  assert.equal(r.access_token, 'novo');
  assert.match(f.chamadas[0].url, /refresh_access_token\?grant_type=ig_refresh_token/);
});
