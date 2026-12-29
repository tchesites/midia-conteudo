// Ponte entre o calendário do midia-conteudo e o agendador na Cloudflare
// (Worker com cron a cada minuto; ver agendador/README.md).
//
//   enviar      → manda ao Worker os posts aprovados (de hoje em diante) que
//                 ainda não estão na agenda: sobe os JPEGs para o R2 e cria o
//                 trabalho com `quando` no horário de Brasília.
//   sincronizar → lê a agenda do Worker e atualiza calendario/ + estado/ com
//                 o que foi publicado ou falhou.
//   listar      → mostra os trabalhos que estão no Worker.
import fs from 'node:fs';
import path from 'node:path';
import { lerCalendario, validarCalendario } from './calendario.mjs';
import { lerEstado, registrar, gravarEstado } from './estado.mjs';

export const LIMITE_LEGENDA = 2200;
const TZ = 'America/Sao_Paulo';

/** Data de hoje (YYYY-MM-DD) no fuso de São Paulo. */
export function hojeBrasilia(agora = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(agora);
}

const baseDe = (workerUrl) => String(workerUrl).replace(/\/+$/, '');
const cabecalhos = (workerKey, extra = {}) => ({ Authorization: `Bearer ${workerKey}`, ...extra });

async function pedirJson(fetchImpl, url, init = {}) {
  const r = await fetchImpl(url, init);
  let dados = {};
  try {
    dados = await r.json();
  } catch {
    dados = {};
  }
  if (!r.ok) throw new Error(`Agendador respondeu ${r.status}: ${dados.erro ?? 'erro desconhecido'}`);
  return dados;
}

/** Todos os calendário/AAAA-MM.json do repositório, em ordem. */
export function listarCalendarios(repoDir) {
  const dir = path.join(repoDir, 'calendario');
  return fs
    .readdirSync(dir)
    .filter((f) => /^\d{4}-\d{2}\.json$/.test(f))
    .sort()
    .map((arquivo) => {
      const caminho = path.join(dir, arquivo);
      return { caminho, cal: lerCalendario(caminho) };
    });
}

export async function listarTrabalhos({ workerUrl, workerKey, fetchImpl = fetch }) {
  return pedirJson(fetchImpl, `${baseDe(workerUrl)}/trabalhos`, { headers: cabecalhos(workerKey) });
}

/**
 * Envia ao Worker os posts aprovados que ainda não estão na agenda.
 * Idempotente: quem já está no Worker (mesmo `rotulo` = pasta) é pulado.
 */
export async function enviarPendentes({
  repoDir,
  workerUrl,
  workerKey,
  fetchImpl = fetch,
  agora = new Date(),
  pasta = null,
  dryRun = false,
}) {
  const base = baseDe(workerUrl);
  const hoje = hojeBrasilia(agora);
  const resultado = { enviados: [], pulados: [], erros: [] };

  let existentes = [];
  if (!dryRun) existentes = await listarTrabalhos({ workerUrl: base, workerKey, fetchImpl });
  const porRotulo = new Map(existentes.filter((t) => t.rotulo).map((t) => [t.rotulo, t]));

  for (const { caminho, cal } of listarCalendarios(repoDir)) {
    const errosCal = validarCalendario(cal);
    if (errosCal.length) throw new Error(`calendário inválido em ${caminho}: ${errosCal.join('; ')}`);

    for (const post of cal.posts) {
      if (pasta) {
        if (post.pasta !== pasta) continue;
      } else {
        if (post.status !== 'aprovado') continue;
        if (!post.data || post.data < hoje) continue;
      }

      const existente = porRotulo.get(post.pasta);
      if (existente) {
        resultado.pulados.push({
          pasta: post.pasta,
          motivo: `já está no agendador (${existente.estado})`,
          id: existente.id,
        });
        continue;
      }

      try {
        const metaPath = path.join(repoDir, 'posts', `${post.pasta}.json`);
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        const slides = meta.slides ?? [];
        const tipo = post.formato === 'carrossel' ? 'carrossel'
          : post.formato === 'story' ? 'story'
          : post.formato === 'reels' ? 'reels'
          : 'imagem';
        const legenda = meta.legenda ?? '';
        // Story não tem legenda no feed; carrossel e imagem precisam de uma.
        if (tipo !== 'story') {
          if (!legenda.trim()) throw new Error('legenda vazia');
          if (legenda.length > LIMITE_LEGENDA) {
            throw new Error(`legenda com ${legenda.length} caracteres (limite ${LIMITE_LEGENDA})`);
          }
        }
        if (tipo === 'carrossel' && (slides.length < 2 || slides.length > 10)) {
          throw new Error(`carrossel precisa de 2 a 10 slides (tem ${slides.length})`);
        }
        if (tipo !== 'carrossel' && slides.length !== 1) {
          throw new Error(`${tipo} aceita exatamente 1 slide (tem ${slides.length})`);
        }
        if (tipo === 'reels' && !/\.(mp4|mov)$/i.test(slides[0]?.arquivo ?? '')) {
          throw new Error('reels precisa de um vídeo .mp4 ou .mov');
        }
        for (const s of slides) {
          if (!s.arquivo || !s.alt || !s.alt.trim()) {
            throw new Error(`slide sem arquivo ou alt: ${s.arquivo ?? '(sem nome)'}`);
          }
        }

        const horario = post.horario ?? cal.horarioPadrao ?? '09:00';
        const quando = `${post.data}T${horario}:00-03:00`;

        if (dryRun) {
          resultado.enviados.push({ pasta: post.pasta, quando, slides: slides.length, dryRun: true });
          continue;
        }

        const midias = [];
        for (const s of slides) {
          const arquivo = path.join(repoDir, 'midia', post.pasta, s.arquivo);
          const corpo = fs.readFileSync(arquivo);
          const contentType = /\.mov$/i.test(s.arquivo)
            ? 'video/quicktime'
            : /\.mp4$/i.test(s.arquivo)
              ? 'video/mp4'
              : 'image/jpeg';
          const enviado = await pedirJson(fetchImpl, `${base}/midia/${encodeURIComponent(`${post.pasta}-${s.arquivo}`)}`, {
            method: 'PUT',
            headers: cabecalhos(workerKey, { 'Content-Type': contentType }),
            body: corpo,
          });
          midias.push({ chave: enviado.chave, url: enviado.url, alt: s.alt });
        }

        const trabalho = await pedirJson(fetchImpl, `${base}/trabalhos`, {
          method: 'POST',
          headers: cabecalhos(workerKey, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({ tipo, midias, legenda, quando, rotulo: post.pasta }),
        });
        porRotulo.set(post.pasta, trabalho);
        resultado.enviados.push({
          pasta: post.pasta,
          quando,
          slides: midias.length,
          id: trabalho.id,
          estado: trabalho.estado,
        });
      } catch (erro) {
        resultado.erros.push({ pasta: post.pasta, motivo: erro.message });
      }
    }
  }

  return resultado;
}

function gravarCalendario(caminho, cal) {
  // lerCalendario acrescenta `horarioPadrao` (camelCase); o arquivo usa snake_case.
  const { horarioPadrao: _ignorado, ...bruto } = cal;
  const tmp = `${caminho}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(bruto, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, caminho);
}

/**
 * Espelha no repositório o que o Worker publicou (ou onde falhou).
 */
export async function sincronizar({ repoDir, workerUrl, workerKey, fetchImpl = fetch }) {
  const base = baseDe(workerUrl);
  const trabalhos = await listarTrabalhos({ workerUrl: base, workerKey, fetchImpl });
  const resultado = { publicados: [], falhas: [], ignorados: 0 };

  const calendarios = listarCalendarios(repoDir).map(({ caminho, cal }) => ({ caminho, cal, mudou: false }));
  const porPasta = new Map();
  for (const wrapper of calendarios) {
    for (const post of wrapper.cal.posts) {
      if (post.pasta) porPasta.set(post.pasta, { post, wrapper });
    }
  }

  const estadoPath = path.join(repoDir, 'estado', 'publicados.json');
  let estado = lerEstado(estadoPath);
  let estadoMudou = false;

  for (const t of trabalhos) {
    const ref = t.rotulo ? porPasta.get(t.rotulo) : null;
    if (!ref) continue;
    const { post, wrapper } = ref;

    if (t.estado === 'publicado') {
      const mediaId = t.mediaId ?? null;
      const publicadoEm = t.publicadoEm ?? null;
      const permalink = t.link ?? null;

      if (post.status !== 'publicado' || (post.mediaId ?? null) !== mediaId || (post.publicadoEm ?? null) !== publicadoEm) {
        post.status = 'publicado';
        delete post.erro;
        if (mediaId) post.mediaId = mediaId;
        if (publicadoEm) post.publicadoEm = publicadoEm;
        if (permalink) post.permalink = permalink;
        wrapper.mudou = true;
      }

      const atual = estado.publicados[t.rotulo];
      if (!atual || atual.mediaId !== mediaId || atual.publicadoEm !== publicadoEm) {
        estado = registrar(estado, t.rotulo, {
          mediaId,
          permalink,
          publicadoEm,
          tentativas: (atual?.tentativas ?? 0) + 1,
        });
        estadoMudou = true;
        resultado.publicados.push({ pasta: t.rotulo, mediaId, permalink });
      } else {
        resultado.ignorados++;
      }
    } else if (t.estado === 'falhou') {
      const erro = t.erro ?? 'falha no agendador';
      if (post.status !== 'falhou' || post.erro !== erro) {
        post.status = 'falhou';
        post.erro = erro;
        wrapper.mudou = true;
      }
      const atual = estado.publicados[t.rotulo];
      if (!atual || atual.erro !== erro) {
        estado = registrar(estado, t.rotulo, {
          mediaId: null,
          permalink: null,
          publicadoEm: null,
          tentativas: (atual?.tentativas ?? 0) + 1,
          erro,
        });
        estadoMudou = true;
        resultado.falhas.push({ pasta: t.rotulo, erro });
      } else {
        resultado.ignorados++;
      }
    } else {
      resultado.ignorados++;
    }
  }

  for (const wrapper of calendarios) {
    if (wrapper.mudou) gravarCalendario(wrapper.caminho, wrapper.cal);
  }
  if (estadoMudou) gravarEstado(estadoPath, estado);
  return resultado;
}

export function resumoEnvio(r) {
  const linhas = [];
  for (const e of r.enviados) {
    linhas.push(`${e.dryRun ? 'enviaria' : 'enviado'} ${e.pasta} (${e.slides} slide(s)) para ${e.quando}${e.id ? ` [${e.id}]` : ''}`);
  }
  for (const p of r.pulados) linhas.push(`pulado ${p.pasta}: ${p.motivo}`);
  for (const e of r.erros) linhas.push(`ERRO ${e.pasta}: ${e.motivo}`);
  linhas.push(`total: ${r.enviados.length} enviado(s), ${r.pulados.length} pulado(s), ${r.erros.length} erro(s)`);
  return linhas.join('\n');
}

export function resumoSincronia(r) {
  const linhas = [];
  for (const p of r.publicados) linhas.push(`publicado ${p.pasta}${p.mediaId ? ` [${p.mediaId}]` : ''}`);
  for (const f of r.falhas) linhas.push(`FALHOU ${f.pasta}: ${f.erro}`);
  linhas.push(`total: ${r.publicados.length} publicado(s), ${r.falhas.length} falha(s), ${r.ignorados} sem mudança`);
  return linhas.join('\n');
}

// CLI: node scripts/agendador.mjs enviar [--pasta <pasta>] [--dry-run]
//      node scripts/agendador.mjs sincronizar
//      node scripts/agendador.mjs listar
if (process.argv[1] && process.argv[1].endsWith('agendador.mjs')) {
  const repoDir = process.cwd();
  try {
    process.loadEnvFile(path.join(repoDir, '.env'));
  } catch {
    // sem .env: usa o ambiente (GitHub Actions, por exemplo)
  }

  const comando = process.argv[2] ?? 'enviar';
  const arg = (nome) => {
    const i = process.argv.indexOf(`--${nome}`);
    return i >= 0 ? process.argv[i + 1] : null;
  };
  const workerUrl = process.env.WORKER_URL;
  const workerKey = process.env.WORKER_API_KEY;

  if (!['enviar', 'sincronizar', 'listar'].includes(comando)) {
    console.error('uso: node scripts/agendador.mjs enviar [--pasta <pasta>] [--dry-run] | sincronizar | listar');
    process.exit(1);
  }
  if (!workerUrl || !workerKey) {
    console.error('Faltam WORKER_URL e WORKER_API_KEY (no .env ou no ambiente).');
    process.exit(1);
  }

  if (comando === 'enviar') {
    const r = await enviarPendentes({
      repoDir,
      workerUrl,
      workerKey,
      pasta: arg('pasta'),
      dryRun: process.argv.includes('--dry-run'),
    });
    console.log(resumoEnvio(r));
    process.exit(r.erros.length ? 1 : 0);
  }

  if (comando === 'sincronizar') {
    const r = await sincronizar({ repoDir, workerUrl, workerKey });
    console.log(resumoSincronia(r));
    process.exit(0);
  }

  console.log(JSON.stringify(await listarTrabalhos({ workerUrl, workerKey }), null, 2));
}
