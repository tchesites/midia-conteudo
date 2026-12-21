// Prepara a mídia de um post aprovado: PNG da pasta -> JPEG 1080x1350 em midia/,
// e monta posts/<pasta>.json com legenda e alt por slide.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

export const LARGURA = 1080;
export const ALTURA = 1350;
export const LIMITE_BYTES = 8 * 1024 * 1024;

export function lerLegendas(md, { esperados, formato } = {}) {
  const alts = [];
  const regexAlt = /^-\s*Slide\s+(\d+)\s*:\s*"?([\s\S]*?)"?\s*$/gim;
  let m;
  while ((m = regexAlt.exec(md)) !== null) {
    alts[Number(m[1]) - 1] = m[2].trim().replace(/\s+/g, ' ');
  }

  const entre = md.split(/^##\s+Legenda\s*$/im)[1] ?? '';
  const legenda = entre.split(/^##\s+/m)[0].trim();

  // Story não tem legenda no feed; os demais formatos precisam de uma.
  if (!legenda && formato !== 'story') throw new Error('legendas.md sem a seção "## Legenda"');
  if (esperados) {
    for (let i = 0; i < esperados; i++) {
      if (!alts[i]) throw new Error(`legendas.md sem alt para o Slide ${i + 1}`);
    }
  }
  return { legenda, alts: alts.map((a) => a ?? null) };
}

export async function converterParaJpeg({ entrada, saida, largura = LARGURA, altura = ALTURA }) {
  fs.mkdirSync(path.dirname(saida), { recursive: true });
  const info = await sharp(entrada)
    .resize(largura, altura, { fit: 'cover', position: 'centre' })
    .jpeg({ quality: 90, mozjpeg: true })
    .toFile(saida);

  if (info.size > LIMITE_BYTES) {
    throw new Error(`${path.basename(saida)} tem ${info.size} bytes (limite ${LIMITE_BYTES})`);
  }
  return { largura: info.width, altura: info.height, bytes: info.size };
}

export async function prepararPost({ repoDir, pastaOrigem, pasta, formato }) {
  const pngs = fs
    .readdirSync(pastaOrigem)
    .filter((f) => f.toLowerCase().endsWith('.png'))
    .sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));

  if (!pngs.length) throw new Error(`nenhum PNG em ${pastaOrigem}`);

  const md = fs.readFileSync(path.join(pastaOrigem, 'legendas.md'), 'utf8');
  const { legenda, alts } = lerLegendas(md, { esperados: pngs.length, formato });

  const destino = path.join(repoDir, 'midia', pasta);
  fs.rmSync(destino, { recursive: true, force: true });
  fs.mkdirSync(destino, { recursive: true });

  // Story é 9:16 (1080×1920); feed e carrossel são 4:5 (1080×1350).
  const [largura, altura] = formato === 'story' ? [LARGURA, 1920] : [LARGURA, ALTURA];

  const slides = [];
  for (const [i, png] of pngs.entries()) {
    const nome = `${String(i + 1).padStart(2, '0')}.jpg`;
    await converterParaJpeg({
      entrada: path.join(pastaOrigem, png),
      saida: path.join(destino, nome),
      largura,
      altura,
    });
    slides.push({ arquivo: nome, alt: alts[i] });
  }

  const meta = { data: path.basename(pasta).slice(0, 10), formato, legenda, slides };
  fs.mkdirSync(path.join(repoDir, 'posts'), { recursive: true });
  fs.writeFileSync(
    path.join(repoDir, 'posts', `${pasta}.json`),
    `${JSON.stringify(meta, null, 2)}\n`,
    'utf8',
  );

  return { arquivos: slides.map((s) => s.arquivo), meta };
}

// CLI: node scripts/preparar.mjs --pasta <origem> --slug <slug> --data <YYYY-MM-DD> --formato imagem|carrossel
if (process.argv[1] && process.argv[1].endsWith('preparar.mjs')) {
  const arg = (nome) => {
    const i = process.argv.indexOf(`--${nome}`);
    return i >= 0 ? process.argv[i + 1] : undefined;
  };
  const origem = arg('pasta');
  const slug = arg('slug');
  const data = arg('data');
  const formato = arg('formato') ?? 'imagem';
  if (!origem || !slug || !data) {
    console.error('uso: node scripts/preparar.mjs --pasta <origem> --slug <slug> --data <YYYY-MM-DD> [--formato imagem|carrossel]');
    process.exit(1);
  }

  const r = await prepararPost({
    repoDir: process.cwd(),
    pastaOrigem: origem,
    pasta: `${data}-${slug}`,
    formato,
  });
  console.log(`${r.arquivos.length} slide(s) em midia/${data}-${slug}; metadados em posts/${data}-${slug}.json`);
}
