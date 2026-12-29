# midia-conteudo

Repositório de publicação do feed do **@tchesites**. Público de propósito: as
mídias são baixadas de uma URL pública (pelo Worker/R2 ou pelo
raw.githubusercontent.com no modo manual).

## O que mora aqui

| Pasta | O que é |
|---|---|
| `calendario/` | um arquivo por mês, com data, tipo, pasta e status de cada post |
| `midia/` | as artes já convertidas para JPEG 1080×1350 |
| `posts/` | metadados de cada post: legenda e alt text por slide |
| `estado/` | `publicados.json`, o registro do que já saiu (deduplicação) |
| `scripts/` | `preparar.mjs`, `publicar.mjs` (manual) e `agendador.mjs` (ponte com o Worker) |
| `agendador/` | Worker da Cloudflare + R2 que agenda e publica (cron a cada minuto) |

## O que **não** mora aqui

Token, credencial e dado de cliente. O token fica em GitHub Secrets
(`IG_ACCESS_TOKEN`, `IG_USER_ID`, `WORKER_URL`, `WORKER_API_KEY`) e em segredos
da Cloudflare (`API_KEY`, `META_TOKEN`). Nada de conteúdo de proposta ou financeiro.

## Operação (lembrete rápido)

- **Agendamento:** Worker `tchesites-instagram-agendador` na Cloudflare, com cron
  **a cada minuto** (`agendador/README.md`). Ele guarda as mídias no R2, publica
  o que vence e apaga as mídias depois. **Não precisa do computador ligado.**
- **Por que não é mais o `schedule` do GitHub:** o cron do GitHub Actions
  entregava os runs com 4–5 h de atraso (ou não entregava), estourando a
  tolerância de 60 min. O `schedule` foi removido do `publicar.yml`.
- **Conta:** @tchesites (`IG_USER_ID` = `17841408527145326`).
- **Enviar os aprovados ao Worker:** o workflow `agendar.yml` roda em todo push
  que mexe em `calendario/`, `posts/` ou `midia/` e chama
  `node scripts/agendador.mjs enviar`. Para rodar na mão: `npm run agendador -- enviar`.
- **Espelhar o resultado:** `node scripts/agendador.mjs sincronizar` (ou Actions →
  agendar → Run workflow → `sincronizar`) atualiza `calendario/` e `estado/` com
  `publicado`/`falhou`, `mediaId`, `publicadoEm` e `permalink`, e commita.
- **Painel:** https://github.com/tchesites/midia-conteudo/actions
- **Publicação manual/emergência:** workflow `publicar.yml` com `pasta` e `agora=true`
  (ou `node scripts/publicar.mjs --pasta <pasta> --agora`). Usa `IG_ACCESS_TOKEN`
  e a URL do raw.githubusercontent.com; a deduplicação por estado/conta evita
  post duplicado.

## Como publica

**Agendado (padrão):** `agendar.yml` envia ao Worker os posts com
`status: "aprovado"` e data de hoje em diante (um trabalho por `pasta`, com
`rotulo = pasta`; reenviar é seguro, o que já está no Worker é pulado). No
horário (`post.horario` ou `horario_padrao`, no fuso de São Paulo), o cron do
Worker cria os containers, espera a Meta processar, publica e apaga as mídias
do R2. Se a Meta demorar, ele retoma no minuto seguinte.

**Manual:** `publicar.mjs` lê a **primeira** linha da data no calendário e
publica se `status` for `aprovado` (com `agora=true` ignora data/horário).
Grava `estado/publicados.json` e atualiza a linha do calendário para
`publicado` com ID e horário.

### Vários posts no mesmo dia e publicação imediata

O calendário aceita mais de uma linha com a mesma `data`, desde que cada uma
tenha uma `pasta` diferente. No Worker, **todos** os aprovados do dia entram na
agenda (cada um no seu horário); no modo manual, o workflow publica só a
primeira linha da data e as extras precisam de `pasta` + `agora=true`.

1. Gere a mídia e o `posts/<pasta>.json` com `scripts/preparar.mjs`.
2. Adicione a linha no calendário com `data`, `slug`, `pasta`, `formato` e
   `status: "aprovado"` (e `horario`, se quiser outro).
3. Commit e push: `agendar.yml` envia ao Worker (ou rode `npm run agendador -- enviar`).
4. Em **Actions → agendar → Run workflow**, `enviar` (ou `sincronizar` depois que sair).

- `status: "pulado"` não é enviado.
- No modo manual, atraso acima de 60 minutos ou falta de aprovação não publica e
  abre uma issue (sem duplicar uma issue já aberta para aquele dia).
- Arte faltando, slide sem alt ou legenda acima de 2200 caracteres: o envio
  falha para aquela pasta e continua as outras.

### Reels (vídeo)

`formato: "reels"` publica um Reel pelo Worker (`publicar.mjs` manual cobre só
imagem e carrossel). A pasta `midia/<pasta>/` leva **um** vídeo (`01.mp4` ou
`01.mov`, 9:16, H.264 + AAC, até 60 s) e `posts/<pasta>.json` tem
`formato: "reels"`, legenda e um slide `{ "arquivo": "01.mp4", "alt": "..." }`.
O bridge sobe o vídeo com `Content-Type: video/mp4` e o Worker cria o container
`REELS` com `video_url`, legenda e `share_to_feed=true`. `preparar.mjs` só
converte PNG em JPEG — o MP4 é copiado para `midia/<pasta>/01.mp4` à mão.

## Desenvolvimento

```bash
npm test
node scripts/publicar.mjs --data 2026-12-15 --dry-run
node scripts/publicar.mjs --pasta 2026-12-15-slug --agora --dry-run
node scripts/agendador.mjs enviar --dry-run
node scripts/agendador.mjs listar
npm run deploy:agendador
```

Nenhum teste toca a rede: a API entra por injeção (`fetchImpl`). O `.env` local
(com `META_ACCESS_TOKEN`, `IG_USER_ID`, `WORKER_URL`, `WORKER_API_KEY`) não é
versionado — veja `.env.example`.

## Pendências

- **Token da Meta com `instagram_manage_insights` (em aberto, 22/12/2026):**
  o token atual não tem a permissão de insights (confirmado em
  `/me/permissions`; `GET /{ig-user-id}/insights` e `GET /{media-id}/insights`
  retornam erro `#10`). Para revisar depois:
  1. No app **Tchê Sites Publicação** (developers.facebook.com), adicionar
     `instagram_manage_insights` nas permissões do caso de uso
     (**Personalizar → Permissões → Salvar**) e gerar um token novo em
     **API do Instagram (login unificado) → Gerar token** (ou por usuário do
     sistema, expiração "Nunca", em business.facebook.com).
  2. Colar em `META_ACCESS_TOKEN` no `.env`.
  3. Conferir `GET /me/permissions` (precisa listar `instagram_manage_insights`
     como `granted`) e testar `GET /{ig-user-id}/insights`.
  4. Se ok: `npm run deploy:agendador` (regrava `META_TOKEN` na Cloudflare) e,
     opcionalmente, `gh secret set IG_ACCESS_TOKEN --repo tchesites/midia-conteudo`.
  - Também dependem de permissão/revisão da Meta: Business Discovery (outros
    perfis Business/Criador) e busca de hashtag ("Instagram Public Content Access").
  - O Worker segue publicando normalmente com o token atual (sem insights).
