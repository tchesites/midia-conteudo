// Calendário de publicação: leitura, validação e seleção do post do dia.
import fs from 'node:fs';

export const STATUS_VALIDOS = ['pulado', 'planejado', 'rascunho', 'aprovado', 'publicado', 'falhou'];
export const FORMATOS_VALIDOS = ['imagem', 'carrossel', 'story', 'reels'];
export const TOLERANCIA_PADRAO_MIN = 60;
const HORARIO_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function lerCalendario(caminho) {
  let bruto;
  try {
    bruto = fs.readFileSync(caminho, 'utf8');
  } catch (erro) {
    throw new Error(`calendário não encontrado em ${caminho}: ${erro.message}`);
  }
  try {
    const bruto = JSON.parse(fs.readFileSync(caminho, 'utf8'));
    // O arquivo usa snake_case (horario_padrao); o resto do código usa camelCase.
    return { ...bruto, horarioPadrao: bruto.horarioPadrao ?? bruto.horario_padrao };
  } catch (erro) {
    throw new Error(`calendário inválido em ${caminho}: ${erro.message}`);
  }
}

export function validarCalendario(cal) {
  const erros = [];
  if (!cal || !Array.isArray(cal.posts)) return ['calendário sem lista de posts'];

  const pastas = new Set();
  for (const p of cal.posts) {
    const id = p.data ?? '(sem data)';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.data ?? '')) erros.push(`${id}: data inválida`);

    if (!STATUS_VALIDOS.includes(p.status)) erros.push(`${id}: status inválido (${p.status})`);

    if (p.status !== 'pulado') {
      if (!FORMATOS_VALIDOS.includes(p.formato)) erros.push(`${id}: formato inválido (${p.formato})`);
      if (!p.pasta) erros.push(`${id}: pasta ausente`);
      if (!p.slug) erros.push(`${id}: slug ausente`);
    }
    if (p.pasta) {
      if (pastas.has(p.pasta)) erros.push(`${id}: pasta duplicada (${p.pasta})`);
      pastas.add(p.pasta);
    }
    if (p.horario != null && !HORARIO_RE.test(p.horario)) {
      erros.push(`${id}: horário inválido (${p.horario})`);
    }
  }
  if (!cal.horarioPadrao) erros.push('calendário sem horario_padrao');
  return erros;
}

// Instante agendado, no fuso de São Paulo (sem horário de verão desde 2019).
function instanteAgendado(data, horario) {
  return new Date(`${data}T${horario}:00-03:00`);
}

export function selecionarPost(cal, { data, agora, pasta, ignorarHorario = false, toleranciaMin = TOLERANCIA_PADRAO_MIN }) {
  const posts = cal.posts ?? [];
  const post = pasta
    ? posts.find((p) => p.pasta === pasta) ?? null
    : posts.find((p) => p.data === data) ?? null;

  if (!post) {
    return {
      acao: 'alertar',
      motivo: pasta ? `sem linha no calendário para a pasta ${pasta}` : `sem linha no calendário para ${data}`,
      post: null,
    };
  }

  if (post.status === 'pulado') {
    return { acao: 'pular', motivo: `pulado: ${post.motivo ?? 'sem motivo registrado'}`, post };
  }

  if (post.status === 'publicado') {
    return { acao: 'ignorar', motivo: 'já marcado como publicado no calendário', post };
  }

  if (ignorarHorario) {
    if (post.status !== 'aprovado') {
      return { acao: 'alertar', motivo: `status ${post.status}; esperado status aprovado`, post };
    }
    return { acao: 'publicar', motivo: 'aprovado (publicação manual)', post };
  }

  const horario = post.horario ?? cal.horarioPadrao ?? '08:00';
  const agendado = instanteAgendado(post.data, horario);
  const atrasoMin = Math.round((agora.getTime() - agendado.getTime()) / 60000);

  if (atrasoMin < 0) {
    return { acao: 'aguardar', motivo: `horário ainda não chegou (${horario})`, post };
  }

  if (atrasoMin > toleranciaMin) {
    return { acao: 'alertar', motivo: `atraso de ${atrasoMin} min (limite ${toleranciaMin})`, post };
  }

  if (post.status !== 'aprovado') {
    return { acao: 'alertar', motivo: `status ${post.status}; esperado status aprovado`, post };
  }

  return { acao: 'publicar', motivo: 'aprovado e no horário', post };
}
