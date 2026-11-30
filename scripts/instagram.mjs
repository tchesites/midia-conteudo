// Cliente mínimo da API de publicação do Instagram (login do Instagram).
// Sem dependências: tudo passa por fetchImpl, que os testes substituem.

export function criarCliente({
  token,
  igUserId,
  fetchImpl = fetch,
  baseUrl = 'https://graph.instagram.com',
  versao = 'v23.0',
  dormir = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
  if (!token) throw new Error('token ausente');
  if (!igUserId) throw new Error('igUserId ausente');

  const raiz = `${baseUrl}/${versao}`;

  async function pedir(url, init = {}) {
    const resposta = await fetchImpl(url, init);
    let corpo = {};
    try {
      corpo = await resposta.json();
    } catch {
      corpo = {};
    }
    if (!resposta.ok || corpo.error) {
      const e = corpo.error ?? {};
      const detalhe = `${e.message ?? 'erro desconhecido'}${e.code ? ` (code ${e.code})` : ''}`;
      throw new Error(`Instagram respondeu ${resposta.status}: ${detalhe}`);
    }
    return corpo;
  }

  function postMedia(params) {
    return pedir(`${raiz}/${igUserId}/media`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
    });
  }

  return {
    // Um slide (JPEG público) — vira container de imagem ou de item de carrossel.
    criarItem({ imageUrl, alt, isCarousel = false }) {
      const params = { image_url: imageUrl };
      if (alt) params.alt_text = alt;
      if (isCarousel) params.is_carousel_item = 'true';
      return postMedia(params);
    },

    criarCarrossel({ children, caption }) {
      return postMedia({
        media_type: 'CAROUSEL',
        children: children.join(','),
        caption,
      });
    },

    async esperarPronto(containerId, { timeoutMs = 300000, intervaloMs = 5000 } = {}) {
      const limite = Date.now() + timeoutMs;
      let ultimo = 'desconhecido';
      while (Date.now() < limite) {
        const r = await pedir(
          `${raiz}/${containerId}?fields=status_code,status&access_token=${encodeURIComponent(token)}`,
        );
        ultimo = r.status_code ?? 'desconhecido';
        if (ultimo === 'FINISHED') return;
        if (ultimo === 'ERROR' || ultimo === 'EXPIRED') {
          throw new Error(`container ${containerId} terminou como ${ultimo}: ${r.status ?? ''}`);
        }
        await dormir(intervaloMs);
      }
      throw new Error(`container ${containerId} não ficou pronto em ${timeoutMs} ms (último: ${ultimo})`);
    },

    publicar(creationId) {
      return pedir(
        `${raiz}/${igUserId}/media_publish?creation_id=${encodeURIComponent(creationId)}&access_token=${encodeURIComponent(token)}`,
        { method: 'POST' },
      );
    },

    async listarMidia({ limite = 25 } = {}) {
      const r = await pedir(
        `${raiz}/${igUserId}/media?fields=id,caption,timestamp,permalink&limit=${limite}&access_token=${encodeURIComponent(token)}`,
      );
      return r.data ?? [];
    },

    renovarToken() {
      return pedir(
        `${baseUrl}/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token)}`,
      );
    },
  };
}
