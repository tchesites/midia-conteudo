# Agendador — Cloudflare Worker + R2

Relógio e publicador do @tchesites. Substitui o `schedule` do GitHub Actions,
que entregava os crons com horas de atraso (ou não entregava).

Baseado no worker do [instagram-mcp](https://github.com/matheusfrance95-netizen/instagram-mcp)
(MIT, Copyright (c) 2026 Matheus France). Ajustes do Tchê Sites: `alt_text` por
slide, Graph API `v23.0` e nomes próprios (`tchesites-instagram-agendador`,
`tchesites-instagram-midia`).

## Como funciona

```
midia-conteudo (calendário + posts + mídia)
   │  scripts/agendador.mjs enviar (workflow agendar.yml, em push)
   ▼
Worker tchesites-instagram-agendador ── R2 (mídias + agenda/<id>.json)
   │  cron * * * * *: o que venceu vai para a Graph API (containers → status → publish)
   ▼
Instagram @tchesites
```

- `PUT /midia/<nome>` → guarda o JPEG no R2 e devolve `{ chave, url }` (URL pública
  com 128 bits aleatórios).
- `POST /trabalhos` → cria o trabalho `{ tipo, midias:[{chave,url,alt}], legenda, quando, rotulo }`.
  `quando` em ISO (o bridge manda `YYYY-MM-DDT09:00:00-03:00`); `rotulo` = pasta do post.
- `GET /trabalhos`, `GET /trabalhos/<id>`, `DELETE /trabalhos/<id>`, `GET /saude`.
- Tudo (menos `GET /m/...`, que a Meta baixa) exige `Authorization: Bearer <API_KEY>`.
- Depois de publicado/falhou, o Worker apaga as mídias do R2 e mantém o
  histórico por 30 dias.

## Arquivos

- `worker/wrangler.toml` — Worker `tchesites-instagram-agendador`, cron `* * * * *`,
  bucket `tchesites-instagram-midia`, `GRAPH_VERSION = v23.0`.
- `worker/src/index.js` — rotas, R2, cron.
- `src/graph.js` — Graph API (containers, status, publish, permalink, métricas, comentários).
- `src/trabalho.js` — máquina de estados da publicação (retoma nos minutos seguintes).
- `src/vigia.js` — vigias de comentário (opcional, desligado; exige permissões extras).
- `deploy.mjs` — cria o bucket, publica o Worker e grava os segredos.
- `LICENSE` — licença MIT do instagram-mcp.

## Configuração (uma vez)

1. `npx wrangler login` e ativar o R2 no painel da Cloudflare.
2. Preencher `.env` na raiz do `midia-conteudo` (veja `.env.example`):
   `META_ACCESS_TOKEN` (token da Meta), `IG_USER_ID=17841408527145326` e
   `WORKER_API_KEY` (se vazia, o deploy gera).
3. `npm run deploy:agendador` — cria o bucket, publica, grava `API_KEY` e
   `META_TOKEN` como segredos e preenche `WORKER_URL` no `.env`.
4. Configurar os secrets do GitHub em `tchesites/midia-conteudo`:
   `WORKER_URL` e `WORKER_API_KEY` (mesmos valores do `.env`).
5. `node scripts/agendador.mjs enviar` (ou push no `main`): o workflow
   `agendar.yml` envia os posts aprovados de hoje em diante ao Worker.

Trocar o token da Meta (ele expira em ~60 dias): atualizar `META_ACCESS_TOKEN` no
`.env` e rodar `npm run deploy:agendador` de novo (regrava o segredo `META_TOKEN`).
O `publicar.yml` manual continua usando `IG_ACCESS_TOKEN` do GitHub Secrets.

## Operação

```bash
npm run agendador -- listar        # trabalhos no Worker (pendentes + histórico)
npm run agendador -- enviar        # envia aprovados de hoje em diante (idempotente)
npm run agendador -- sincronizar   # espelha publicado/falhou em calendario/ + estado/
```
