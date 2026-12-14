# midia-conteudo

Repositório de publicação do feed do **@tchesites**. Público de propósito: a API
do Instagram baixa as artes de uma URL pública.

## O que mora aqui

| Pasta | O que é |
|---|---|
| `calendario/` | um arquivo por mês, com data, tipo, pasta e status de cada post |
| `midia/` | as artes já convertidas para JPEG 1080×1350 |
| `posts/` | metadados de cada post: legenda e alt text por slide |
| `estado/` | `publicados.json`, o registro do que já saiu (deduplicação) |
| `scripts/` | o publicador |

## O que **não** mora aqui

Token, credencial e dado de cliente. O token fica em GitHub Secrets
(`IG_ACCESS_TOKEN`, `IG_USER_ID`). Nada de conteúdo de proposta ou financeiro.

## Operação (lembrete rápido)

- **Agendador:** GitHub Actions — roda na nuvem; **não precisa do computador ligado**.
- **Painel:** https://github.com/tchesites/midia-conteudo/actions
- **Rotina:** todo dia às **09:00 de Brasília** (12:00 UTC, com segunda tentativa
  às 12:30 UTC). Publica a primeira linha da data no calendário.
- **Conta:** @tchesites (`IG_USER_ID` = `17841408527145326`).
- **Secrets já configurados no repo:** `IG_ACCESS_TOKEN` e `IG_USER_ID` (nunca
  versionar os valores). O token atual foi gerado no painel da Meta, em
  **Tchê Sites Publicação → API do Instagram (login unificado) → Gerar token**.
- **API:** `graph.facebook.com`; as mídias públicas são servidas via
  `raw.githubusercontent.com/tchesites/midia-conteudo/main/midia`.
- **Posts extras ou publicação agora:** `workflow_dispatch` com `pasta` +
  `agora=true`, ou `node scripts/publicar.mjs --pasta <pasta> --agora`.

## Como publica

O workflow `.github/workflows/publicar.yml` roda todo dia às 12:00 UTC (09:00 de
Brasília), com segunda tentativa às 12:30 UTC, lê a **primeira** linha da data no
calendário e publica se `status` for `aprovado`. Depois grava o resultado em
`estado/publicados.json` (chave = pasta do post), atualiza a linha do calendário
para `publicado` com o ID e horário, e commita os dois arquivos.

O horário de cada post é `post.horario` (HH:MM, no fuso de São Paulo) quando
presente; sem ele, vale `horario_padrao` do calendário.

### Vários posts no mesmo dia e publicação imediata

O calendário aceita mais de uma linha com a mesma `data`, desde que cada uma
tenha uma `pasta` diferente. A rotina automática das 09:00 continua publicando
só a primeira linha da data (o post do dia). Linhas extras, adicionadas depois,
ficam para publicação manual:

1. Gere a mídia e o `posts/<pasta>.json` com `scripts/preparar.mjs`.
2. Adicione a linha extra no calendário com `data`, `slug`, `pasta`, `formato` e
   `status: "aprovado"`.
3. Commit e push.
4. Em **Actions → publicar → Run workflow**, informe `pasta` e marque `agora`
   (ou rode `node scripts/publicar.mjs --pasta <pasta> --agora`). Com `agora`, a
   data e o horário agendados são ignorados e o post sai na hora.

- `status: "pulado"` encerra sem alerta.
- Execução manual antes do horário não publica, a menos que `agora`/`--agora`
  seja usado.
- Atraso acima de 60 minutos ou falta de aprovação não publica e abre uma issue
  (sem duplicar uma issue já aberta para aquele dia).
- Arte faltando, slide sem alt ou legenda acima de 2200 caracteres: não publica,
  abre issue.

## Desenvolvimento

```bash
npm test
node scripts/publicar.mjs --data 2026-12-15 --dry-run
node scripts/publicar.mjs --pasta 2026-12-15-slug --agora --dry-run
```

Nenhum teste toca a rede: a API entra por injeção (`fetchImpl`).
