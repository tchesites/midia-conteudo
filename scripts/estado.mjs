// Registro do que já saiu. É a fonte de verdade da deduplicação:
// o `status` do calendário é documentação, não garantia.
import fs from 'node:fs';
import path from 'node:path';

export function lerEstado(caminho) {
  try {
    const bruto = JSON.parse(fs.readFileSync(caminho, 'utf8'));
    return { publicados: bruto.publicados ?? {} };
  } catch (erro) {
    if (erro.code === 'ENOENT') return { publicados: {} };
    throw new Error(`estado inválido em ${caminho}: ${erro.message}`);
  }
}

export function jaPublicado(estado, data) {
  const registro = estado?.publicados?.[data];
  return Boolean(registro && (registro.mediaId || registro.manual === true));
}

export function registrar(estado, data, dados) {
  return {
    ...estado,
    publicados: {
      ...estado.publicados,
      [data]: { ...dados },
    },
  };
}

export function gravarEstado(caminho, estado) {
  fs.mkdirSync(path.dirname(caminho), { recursive: true });
  const tmp = `${caminho}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(estado, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, caminho);
}
