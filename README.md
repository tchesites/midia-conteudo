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

## Como publica

O workflow `.github/workflows/publicar.yml` roda todo dia às 11:00 UTC (08:00 de
Brasília), lê a linha do dia no calendário e publica se `status` for `aprovado`.
Depois grava o resultado em `estado/publicados.json`, atualiza a linha do
calendário para `publicado` com o ID e horário, e commita os dois arquivos.

- `status: "pulado"` encerra sem alerta.
- Execução manual antes do horário não publica.
- Atraso acima de 60 minutos ou falta de aprovação não publica e abre uma issue
  (sem duplicar uma issue já aberta para aquele dia).
- Arte faltando, slide sem alt ou legenda acima de 2200 caracteres: não publica,
  abre issue.

## Desenvolvimento

```bash
npm test
node scripts/publicar.mjs --data 2026-12-01 --dry-run
```

Nenhum teste toca a rede: a API entra por injeção (`fetchImpl`).
