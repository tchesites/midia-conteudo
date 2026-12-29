// Worker do agendador: alt text por slide e máquina de estados do carrossel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarContainer } from '../agendador/src/graph.js';
import { avancar } from '../agendador/src/trabalho.js';

function stubFetch(respostas) {
  const chamadas = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    chamadas.push({ url: String(url), body: String(init.body ?? '') });
    const prox = respostas.shift() ?? { id: 'x' };
    return new Response(JSON.stringify(prox), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  return { chamadas, restaurar: () => { globalThis.fetch = original; } };
}

test('criarContainer manda alt_text em CAROUSEL_ITEM e IMAGE', async () => {
  const s = stubFetch([{ id: '1' }, { id: '2' }]);
  try {
    const ctx = { token: 't', igUserId: 'u', graph: 'v23.0' };
    await criarContainer(ctx, { tipo: 'CAROUSEL_ITEM', url: 'https://x/01.jpg', alt: 'Foto da fachada' });
    await criarContainer(ctx, { tipo: 'IMAGE', url: 'https://x/01.jpg', alt: 'Cardápio' });

    assert.match(s.chamadas[0].url, /\/v23\.0\/u\/media$/);
    const b1 = new URLSearchParams(s.chamadas[0].body);
    assert.equal(b1.get('alt_text'), 'Foto da fachada');
    assert.equal(b1.get('is_carousel_item'), 'true');
    assert.equal(b1.get('image_url'), 'https://x/01.jpg');
    const b2 = new URLSearchParams(s.chamadas[1].body);
    assert.equal(b2.get('alt_text'), 'Cardápio');
    assert.equal(b2.get('image_url'), 'https://x/01.jpg');
    assert.equal(b2.get('is_carousel_item'), null);
  } finally {
    s.restaurar();
  }
});

test('criarContainer REELS manda media_type, video_url e share_to_feed', async () => {
  const s = stubFetch([{ id: 'r1' }]);
  try {
    const ctx = { token: 't', igUserId: 'u', graph: 'v23.0' };
    await criarContainer(ctx, {
      tipo: 'REELS',
      url: 'https://x/v.mp4',
      capaUrl: 'https://x/c.jpg',
      legenda: 'Legenda',
    });
    const b = new URLSearchParams(s.chamadas[0].body);
    assert.equal(b.get('media_type'), 'REELS');
    assert.equal(b.get('video_url'), 'https://x/v.mp4');
    assert.equal(b.get('cover_url'), 'https://x/c.jpg');
    assert.equal(b.get('share_to_feed'), 'true');
    assert.equal(b.get('caption'), 'Legenda');
  } finally {
    s.restaurar();
  }
});

test('avancar em carrossel passa o alt de cada slide', async () => {
  const s = stubFetch([{ id: 'filho1' }, { id: 'filho2' }]);
  try {
    const ctx = { token: 't', igUserId: 'u', graph: 'v23.0' };
    const t = {
      tipo: 'carrossel',
      estado: 'pendente',
      legenda: 'Legenda',
      midias: [
        { chave: 'a.jpg', url: 'https://x/a.jpg', alt: 'Alt A' },
        { chave: 'b.jpg', url: 'https://x/b.jpg', alt: 'Alt B' },
      ],
    };
    const r = await avancar(ctx, t);
    assert.equal(r.estado, 'filhos');
    assert.deepEqual(r.filhos, ['filho1', 'filho2']);
    assert.equal(new URLSearchParams(s.chamadas[0].body).get('alt_text'), 'Alt A');
    assert.equal(new URLSearchParams(s.chamadas[1].body).get('alt_text'), 'Alt B');
  } finally {
    s.restaurar();
  }
});
