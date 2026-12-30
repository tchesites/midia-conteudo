// Contrato do calendário: leitura, validação e seleção do post do dia.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lerCalendario, validarCalendario, selecionarPost } from '../scripts/calendario.mjs';

const cal = lerCalendario('calendario/2026-12.json');

test('lê 49 linhas, 31 datas e nenhuma pasta duplicada', () => {
  assert.equal(cal.posts.length, 49);
  assert.equal(new Set(cal.posts.map((p) => p.data)).size, 31);
  assert.equal(new Set(cal.posts.map((p) => p.pasta)).size, 49);
  assert.equal(cal.horarioPadrao, '09:00');
  assert.equal(cal.fuso, 'America/Sao_Paulo');
  assert.equal(cal.posts.find((p) => p.data === '2026-12-14').horario, '17:30');
});

test('aceita reels como formato valido', () => {
  const multi = structuredClone(cal);
  multi.posts.push({
    data: '2026-12-14',
    tipo: 'declaracao',
    slug: 'reel',
    pasta: '2026-12-14-reel',
    formato: 'reels',
    status: 'aprovado',
  });
  assert.deepEqual(validarCalendario(multi), []);
});

test('calendario valido nao devolve erro', () => {
  assert.deepEqual(validarCalendario(cal), []);
});

test('aceita mais de um post no mesmo dia com pastas diferentes', () => {
  const multi = structuredClone(cal);
  multi.posts.push({
    data: '2026-12-14',
    tipo: 'declaracao',
    tema: 'dark',
    slug: 'extra',
    pasta: '2026-12-14-extra',
    formato: 'imagem',
    status: 'aprovado',
  });
  assert.deepEqual(validarCalendario(multi), []);
});

test('recusa pasta duplicada', () => {
  const multi = structuredClone(cal);
  multi.posts.push({
    data: '2026-12-14',
    tipo: 'declaracao',
    tema: 'dark',
    slug: 'extra',
    pasta: '2026-12-14-antes-depois-cliente',
    formato: 'imagem',
    status: 'aprovado',
  });
  const erros = validarCalendario(multi).join(' | ');
  assert.match(erros, /pasta duplicada/i);
});

test('valida formato, status e pasta ausente', () => {
  const quebrado = {
    ...cal,
    posts: [{ data: '2026-12-01', formato: 'video', status: 'sei-la', pasta: null }],
  };
  const erros = validarCalendario(quebrado).join(' | ');
  assert.match(erros, /formato inválido/);
  assert.match(erros, /status inválido/);
  assert.match(erros, /pasta ausente/);
});

test('dia pulado nao publica', () => {
  const r = selecionarPost(cal, {
    data: '2026-12-24',
    agora: new Date('2026-12-24T11:00:00Z'),
  });
  assert.equal(r.acao, 'pular');
  assert.match(r.motivo, /pulado/);
});

test('post marcado publicado e ignorado mesmo apos horario limite', () => {
  const r = selecionarPost(cal, {
    data: '2026-12-01',
    agora: new Date('2026-12-01T12:30:00Z'),
  });
  assert.equal(r.acao, 'ignorar');
});
test('dia sem post aprovado nao publica', () => {
  // O calendário real muda de status a cada post; o teste fixa a linha em
  // planejado para não depender do dia em que a suíte roda.
  const planejado = structuredClone(cal);
  planejado.posts.find((p) => p.data === '2026-12-01').status = 'planejado';
  const r = selecionarPost(planejado, {
    data: '2026-12-01',
    agora: new Date('2026-12-01T12:00:00Z'),
  });
  assert.equal(r.acao, 'alertar');
  assert.match(r.motivo, /planejado/);
});

test('aprovado publica no horario e 30 min atrasado, alerta apos 60', () => {
  const aprovado = structuredClone(cal);
  aprovado.posts[0].status = 'aprovado';

  const noHorario = selecionarPost(aprovado, {
    data: '2026-12-01',
    agora: new Date('2026-12-01T12:00:00Z'),
  });
  assert.equal(noHorario.acao, 'publicar');

  const atrasado30 = selecionarPost(aprovado, {
    data: '2026-12-01',
    agora: new Date('2026-12-01T12:30:00Z'),
  });
  assert.equal(atrasado30.acao, 'publicar');

  const atrasado61 = selecionarPost(aprovado, {
    data: '2026-12-01',
    agora: new Date('2026-12-01T13:01:00Z'),
  });
  assert.equal(atrasado61.acao, 'alertar');
  assert.match(atrasado61.motivo, /atraso/);
});

test('nao publica antes do horario mesmo em execucao manual', () => {
  const aprovado = structuredClone(cal);
  aprovado.posts[0].status = 'aprovado';
  const r = selecionarPost(aprovado, {
    data: '2026-12-01',
    agora: new Date('2026-12-01T11:59:00Z'),
  });
  assert.equal(r.acao, 'aguardar');
});

test('post com horario proprio usa esse horario', () => {
  const comHorario = structuredClone(cal);
  const post = comHorario.posts.find((p) => p.data === '2026-12-14');
  post.status = 'aprovado';
  post.horario = '17:30';

  const antes = selecionarPost(comHorario, {
    data: '2026-12-14',
    agora: new Date('2026-12-14T20:29:00Z'),
  });
  assert.equal(antes.acao, 'aguardar');

  const naHora = selecionarPost(comHorario, {
    data: '2026-12-14',
    agora: new Date('2026-12-14T20:30:00Z'),
  });
  assert.equal(naHora.acao, 'publicar');

  const atrasado61 = selecionarPost(comHorario, {
    data: '2026-12-14',
    agora: new Date('2026-12-14T21:31:00Z'),
  });
  assert.equal(atrasado61.acao, 'alertar');
  assert.match(atrasado61.motivo, /atraso/);
});

test('horario proprio invalido e recusado na validacao', () => {
  const comHorario = structuredClone(cal);
  comHorario.posts.find((p) => p.data === '2026-12-14').horario = '25:99';
  const erros = validarCalendario(comHorario).join(' | ');
  assert.match(erros, /horário inválido/i);
});

test('seleciona post extra por pasta e publica fora do horario quando solicitado', () => {
  const multi = structuredClone(cal);
  multi.posts.push({
    data: '2026-12-14',
    tipo: 'imagem',
    tema: 'dark',
    slug: 'extra',
    pasta: '2026-12-14-extra',
    formato: 'imagem',
    status: 'aprovado',
  });
  const antes = new Date('2026-12-14T10:00:00Z');

  const aguardando = selecionarPost(multi, {
    pasta: '2026-12-14-extra',
    agora: antes,
  });
  assert.equal(aguardando.acao, 'aguardar');
  assert.equal(aguardando.post.pasta, '2026-12-14-extra');

  const agoraSim = selecionarPost(multi, {
    pasta: '2026-12-14-extra',
    agora: antes,
    ignorarHorario: true,
  });
  assert.equal(agoraSim.acao, 'publicar');
  assert.equal(agoraSim.post.pasta, '2026-12-14-extra');
});

test('alerta quando a linha do dia ainda nao foi aprovada', () => {
  const r = selecionarPost(cal, {
    data: '2026-12-04',
    agora: new Date('2026-12-04T12:00:00Z'),
  });
  assert.equal(r.acao, 'alertar');
  assert.match(r.motivo, /status aprovado/i);
});

test('data sem linha no calendario gera alerta', () => {
  const r = selecionarPost(cal, {
    data: '2027-01-01',
    agora: new Date('2027-01-01T11:00:00Z'),
  });
  assert.equal(r.acao, 'alertar');
  assert.match(r.motivo, /sem linha/);
  assert.equal(r.post, null);
});

test('calendario 2027-01 agenda 14 modelos, um por dia de 01 a 14', () => {
  const jan = lerCalendario('calendario/2027-01.json');
  assert.deepEqual(validarCalendario(jan), []);
  assert.equal(jan.horarioPadrao, '09:00');
  assert.equal(jan.posts.length, 14);
  assert.equal(new Set(jan.posts.map((p) => p.pasta)).size, 14);
  assert.ok(jan.posts.every((p) => p.status === 'aprovado' && p.formato === 'carrossel'));
  jan.posts.forEach((p, i) => {
    assert.equal(p.data, `2027-01-${String(i + 1).padStart(2, '0')}`);
    assert.equal(p.pasta, `${p.data}-${p.slug}`);
  });
});
