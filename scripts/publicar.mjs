// Orquestra o post do dia: calendário -> validação -> containers -> publicação -> estado.
// Fonte de verdade da deduplicação: estado/publicados.json + a lista de mídia da conta.
import fs from 'node:fs';
import path from 'node:path';
import { lerCalendario, validarCalendario, selecionarPost } from './calendario.mjs';
import { lerEstado, jaPublicado, registrar, gravarEstado } from './estado.mjs';
import { criarCliente } from './instagram.mjs';

export const LIMITE_LEGENDA = 2200;
export const MIN_CARROSSEL = 2;
export const MAX_CARROSSEL = 10;

export function montarMensagemDeFalha(resultado, contexto = {}) {
  const linhas = [
    `Falha ao publicar${contexto.data ? ` o post de ${contexto.data}` : ''}.`,
    '',
    `Resultado: ${resultado.resultado}`,
    `Motivo: ${resultado.motivo ?? 'não informado'}`,
    contexto.pasta ? `Pasta: ${contexto.pasta}` : null,
  ].filter(Boolean);
  return linhas.join('\n');
}

function validarPost(post, pasta) {
  const erros = [];
  if (!post) return ['post.json ausente'];
  const legenda = post.legenda ?? '';
  if (!legenda.trim()) erros.push('legenda vazia');
  if (legenda.length > LIMITE_LEGENDA) {
    erros.push(`legenda com ${legenda.length} caracteres (limite ${LIMITE_LEGENDA})`);
  }
  const slides = post.slides ?? [];
  if (!slides.length) erros.push('nenhum slide');
  if (post.formato === 'carrossel' && (slides.length < MIN_CARROSSEL || slides.length > MAX_CARROSSEL)) {
    erros.push(`carrossel precisa de ${MIN_CARROSSEL} a ${MAX_CARROSSEL} slides (tem ${slides.length})`);
  }
  for (const s of slides) {
    if (!s.alt || !s.alt.trim()) erros.push(`alt ausente em ${s.arquivo ?? '(slide sem arquivo)'}`);
    if (!s.arquivo) erros.push('slide sem arquivo');
  }
  return erros;
}

function gravarCalendarioPublicado(caminho, pasta, dados) {
  const calendario = JSON.parse(fs.readFileSync(caminho, 'utf8'));
  const post = calendario.posts.find((p) => p.pasta === pasta);
  if (!post) throw new Error(`linha do calendário desapareceu para ${pasta}`);
  post.status = 'publicado';
  post.mediaId = dados.mediaId;
  post.publicadoEm = dados.publicadoEm;
  if (dados.permalink) post.permalink = dados.permalink;

  const tmp = `${caminho}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(calendario, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, caminho);
}

export async function publicarDoDia({
  repoDir,
  data,
  pasta: pastaAlvo = null,
  ignorarHorario = false,
  agora = new Date(),
  dryRun = false,
  token,
  igUserId,
  fetchImpl,
  dormir,
  midiaBaseUrl = 'https://raw.githubusercontent.com/tchesites/midia-conteudo/main/midia',
}) {
  const dataAlvo = data ?? (pastaAlvo ? String(pastaAlvo).slice(0, 10) : null);
  if (!dataAlvo || !/^\d{4}-\d{2}-\d{2}$/.test(dataAlvo)) {
    return { resultado: 'falhou', motivo: 'data inválida ou ausente' };
  }
  const mes = dataAlvo.slice(0, 7);
  const caminhoCal = path.join(repoDir, 'calendario', `${mes}.json`);
  const cal = lerCalendario(caminhoCal);

  const errosCal = validarCalendario(cal);
  if (errosCal.length) {
    return { resultado: 'falhou', motivo: `calendário inválido: ${errosCal.join('; ')}` };
  }

  const selecao = selecionarPost(cal, { data: dataAlvo, agora, pasta: pastaAlvo, ignorarHorario });
  if (selecao.acao === 'pular') return { resultado: 'pulado', motivo: selecao.motivo };
  if (selecao.acao === 'ignorar' || selecao.acao === 'aguardar') {
    return { resultado: 'ignorado', motivo: selecao.motivo };
  }
  if (selecao.acao === 'alertar') return { resultado: 'falhou', motivo: selecao.motivo };

  const post = selecao.post;
  if (post.formato === 'story' || post.formato === 'reels') {
    return { resultado: 'falhou', motivo: `${post.formato} só é publicado pelo agendador (Worker); use o workflow agendar` };
  }
  const pasta = post.pasta;
  const chave = pasta;
  const caminhoEstado = path.join(repoDir, 'estado', 'publicados.json');
  let estado = lerEstado(caminhoEstado);

  if (jaPublicado(estado, chave)) {
    return { resultado: 'ignorado', motivo: `já publicado em ${estado.publicados[chave].publicadoEm ?? 'data desconhecida'}` };
  }

  const caminhoPost = path.join(repoDir, 'posts', `${pasta}.json`);
  let meta;
  try {
    meta = JSON.parse(fs.readFileSync(caminhoPost, 'utf8'));
  } catch (erro) {
    return { resultado: 'falhou', motivo: `post.json ilegível em ${caminhoPost}: ${erro.message}` };
  }

  const errosPost = validarPost(meta, pasta);
  if (errosPost.length) {
    return { resultado: 'falhou', motivo: `post inválido (${pasta}): ${errosPost.join('; ')}` };
  }

  if (dryRun) {
    return {
      resultado: 'publicar',
      motivo: `ensaio: ${meta.slides.length} slide(s), legenda com ${meta.legenda.length} caracteres`,
      post,
    };
  }

  try {
    const cli = criarCliente({ token, igUserId, fetchImpl, dormir });

    // Reconcile publication if the previous run failed before committing state.
    const recentes = await cli.listarMidia({ limite: 25 });
    const jaNaConta = recentes.find((m) => {
      if ((m.caption ?? '') !== meta.legenda || !m.timestamp) return false;
      const dataPublicacao = new Date(m.timestamp);
      return Number.isFinite(dataPublicacao.getTime())
        && dataPublicacao.toISOString().slice(0, 10) === post.data;
    });
    if (jaNaConta) {
      const publicadoEm = jaNaConta.timestamp ?? new Date().toISOString();
      estado = registrar(estado, chave, {
        mediaId: jaNaConta.id,
        permalink: jaNaConta.permalink ?? null,
        publicadoEm,
        tentativas: (estado.publicados[chave]?.tentativas ?? 0) + 1,
        reconciliado: true,
      });
      gravarEstado(caminhoEstado, estado);
      gravarCalendarioPublicado(caminhoCal, chave, {
        mediaId: jaNaConta.id,
        permalink: jaNaConta.permalink,
        publicadoEm,
      });
      return { resultado: 'publicado', motivo: 'reconciliado com a conta', mediaId: jaNaConta.id };
    }

    const carrossel = meta.formato === 'carrossel';
    const itens = [];
    for (const slide of meta.slides) {
      const r = await cli.criarItem({
        imageUrl: `${midiaBaseUrl}/${pasta}/${slide.arquivo}`,
        alt: slide.alt,
        isCarousel: carrossel,
      });
      itens.push(r.id);
    }

    const containerId = carrossel
      ? (await cli.criarCarrossel({ children: itens, caption: meta.legenda })).id
      : itens[0];

    await cli.esperarPronto(containerId);
    const publicado = await cli.publicar(containerId);
    const publicadoEm = new Date().toISOString();
    estado = registrar(estado, chave, {
      mediaId: publicado.id,
      permalink: null,
      publicadoEm,
      tentativas: (estado.publicados[chave]?.tentativas ?? 0) + 1,
    });
    gravarEstado(caminhoEstado, estado);
    gravarCalendarioPublicado(caminhoCal, chave, { mediaId: publicado.id, publicadoEm });

    return { resultado: 'publicado', motivo: 'publicado agora', mediaId: publicado.id };
  } catch (erro) {
    estado = registrar(estado, chave, {
      mediaId: null,
      permalink: null,
      publicadoEm: null,
      tentativas: (estado.publicados[chave]?.tentativas ?? 0) + 1,
      erro: erro.message,
    });
    gravarEstado(caminhoEstado, estado);
    return { resultado: 'falhou', motivo: erro.message };
  }
}

// CLI: node scripts/publicar.mjs [--data 2026-12-01] [--pasta 2026-12-01-slug] [--agora] [--dry-run]
if (process.argv[1] && process.argv[1].endsWith('publicar.mjs')) {
  const arg = (nome, padrao = null) => {
    const i = process.argv.indexOf(`--${nome}`);
    return i >= 0 ? process.argv[i + 1] : padrao;
  };
  const pasta = arg('pasta');
  const data = arg('data', pasta ? pasta.slice(0, 10) : new Date().toISOString().slice(0, 10));
  const ignorarHorario = process.argv.includes('--agora');
  const dryRun = process.argv.includes('--dry-run');
  const repoDir = process.cwd();

  const resultado = await publicarDoDia({
    repoDir,
    data,
    pasta,
    ignorarHorario,
    dryRun,
    token: process.env.IG_ACCESS_TOKEN,
    igUserId: process.env.IG_USER_ID,
  });

  console.log(JSON.stringify(resultado, null, 2));
  const falhou = resultado.resultado === 'falhou';
  if (falhou) {
    fs.writeFileSync(path.join(repoDir, 'falha.txt'), montarMensagemDeFalha(resultado, { data, pasta }));
  }
  process.exit(falhou ? 1 : 0);
}
