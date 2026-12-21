# API de contas da Linoa (servidor no app do Mac)

O site linoa.com.br é estático (GitHub Pages). As contas ficam no app Linoa do Mac mini do
laboratório, que roda um servidor HTTP local e fica acessível por um túnel HTTPS. O site lê a
URL pública em `assets/config.js` (`auth.url`). Cliente: `assets/auth.js`.

As imagens nunca passam por este servidor: a análise continua 100% no navegador.

## Regras gerais

- Base: `{auth.url}/api/v1`. JSON em UTF-8.
- CORS: permitir a origem `https://linoa.com.br` (e `http://localhost:*` em desenvolvimento),
  métodos `GET, POST, PATCH, OPTIONS`, cabeçalhos `Authorization, Content-Type`. Responder `OPTIONS` com 204.
- Autenticação: `Authorization: Bearer <token>`. Token opaco aleatório (32 bytes, base64url),
  validade de 12 h; guardar só o hash SHA-256 do token.
- Senhas: PBKDF2-HMAC-SHA256 com sal aleatório de 16 bytes e ≥ 310.000 iterações (ou scrypt). Nunca
  guardar nem registrar a senha em texto. Mínimo de 10 caracteres.
- Limite de tentativas: 5 logins por minuto por IP + e-mail → 429 `{"error":"limited"}`.
- Erros: `{"error": "<codigo>", "message": "<texto em pt-BR opcional>"}`.
  Códigos usados pelo site: `invalid`, `inactive`, `expired`, `limited`, `wrong_current`, `weak`,
  `not_registered`, `pending`, `provider`, `exists`, `rejected`.
- Servidor só escuta em `127.0.0.1`; o túnel é a única porta de entrada.

## Endpoints

| Método | Caminho | Corpo | Resposta |
|---|---|---|---|
| GET | `/health` | | `200 {"ok":true,"versao":"0.2"}` |
| POST | `/login` | `{"email","password"}` | `200 {"token","expires_at":"ISO-8601","user":{"id","email"}}` · `401 invalid` · `403 inactive` · `429 limited` |
| POST | `/login/google` | `{"credential","nonce"}` | igual a `/login` · `401 provider` · `403 not_registered` · `403 inactive` |
| POST | `/login/apple` | `{"id_token","nonce","nome"?}` | igual a `/login` · `401 provider` · `403 not_registered` · `403 inactive` |
| POST | `/logout` | | `204` (invalida o token) |
| GET | `/me` | | `200 {"id","email","nome","laboratorio","papel","ativo","tipo_padrao"}` · `401 expired` |
| PATCH | `/me` | `{"tipo_padrao"}` | `204`. Só preferências; nome, laboratório e papel são do admin. |
| POST | `/me/password` | `{"atual","nova"}` | `204` · `400 wrong_current` · `400 weak` |

`papel`: `admin` · `pesquisador` · `leitura`. `tipo_padrao`: `colonias` · `celulas` · `sementes` · `ipvl`.

## Entrar com Google e Apple

O site recebe do Google ou da Apple um ID token (JWT assinado) e o envia ao servidor. O servidor:

1. Valida a assinatura RS256 com as chaves públicas do provedor (guardar em cache pelo `Cache-Control`):
   Google `https://www.googleapis.com/oauth2/v3/certs`, Apple `https://appleid.apple.com/auth/keys`.
2. Confere `iss` (Google: `accounts.google.com` ou `https://accounts.google.com`; Apple:
   `https://appleid.apple.com`), `aud` igual ao ID de cliente configurado (o mesmo de `assets/config.js`),
   `exp` no futuro, `nonce` igual ao enviado e, no Google, `email_verified == true`.
3. Procura a conta pelo `sub` do provedor já vinculado; se não houver, pelo e-mail (sem diferenciar
   maiúsculas). Na primeira vez, grava o vínculo (`provedor`, `sub`) na conta.
4. Regra de acesso: e-mail cadastrado e ativo → sessão. E-mail desconhecido → cria um **pedido de conta**
   (ver abaixo) com nome/e-mail do provedor e responde `202` como `/signup`. Pedido já pendente → `202` com o
   mesmo pedido. Pedido recusado → `403 rejected`.
   Conta desativada → `403 inactive`. Token inválido → `401 provider`.
5. Devolve uma sessão Linoa igual à de `/login`.

Na Apple, a pessoa pode esconder o e-mail (endereço `@privaterelay.appleid.com`). Esse endereço não
bate com o cadastro; o admin pode vinculá-lo à conta no app do Mac ou pedir para a pessoa compartilhar
o e-mail real. A Apple só envia o nome no primeiro login (`nome` no corpo, opcional).

Configuração no app do Mac (tela Contas): ID de cliente do Google e Services ID da Apple, os mesmos
de `assets/config.js`. O login com senha continua funcionando.

## Pedidos de conta (cadastro com aprovação)

Qualquer pessoa pode pedir uma conta no site; o admin aprova ou recusa na tela Contas do app.

| Método | Caminho | Corpo | Resposta |
|---|---|---|---|
| POST | `/signup` | `{"nome","email","laboratorio","password"}` | `202 {"status":"pending","pedido":{"id","nome","email","criado_em"},"pending_token"}` · `409 exists` (e-mail já tem conta) · `400 weak` · `429 limited` |
| GET | `/signup/status` | header `Authorization: Bearer <pending_token>` | `200 {"status":"pending"}` · `200 {"status":"approved","token","expires_at","user"}` (já entra) · `200 {"status":"rejected"}` · `401` token desconhecido |
| DELETE | `/signup` | header `Authorization: Bearer <pending_token>` | `204` (a pessoa cancela o pedido) |

- `pending_token`: opaco, 32 bytes, guardado como hash, válido 30 dias ou até o pedido ser decidido e lido.
- Com Google/Apple, `password` não existe: a conta aprovada entra só pelo provedor (pode definir senha depois).
- `GET /signup/status` aprovado devolve a sessão uma única vez e invalida o `pending_token`.
- Limite: 5 pedidos por hora por IP.
- O app mostra os pedidos pendentes na tela Contas (com contador/notificação), com nome, e-mail,
  laboratório informado, origem (e-mail, Google, Apple) e data. Aprovar = criar a conta (papel padrão
  `pesquisador`, editável na hora). Recusar = marcar recusado.

## Administração (só no app do Mac, sem API pública)

Tela "Contas" no app: listar pessoas, criar (nome, e-mail, laboratório, papel, senha provisória
gerada), editar, desativar/reativar (desativar derruba os tokens), redefinir senha (gera provisória),
ver último acesso. Banco: SQLite em `~/Library/Application Support/Linoa/contas.sqlite`.

## Túnel

O app inicia o servidor na porta 8790 (`127.0.0.1`; a 8787 é usada por outro serviço). O túnel HTTPS (por exemplo Tailscale Funnel
ou Cloudflare Tunnel) publica essa porta; a URL pública vai em `assets/config.js`.
Hoje: Tailscale Funnel em `https://mac-mini-de-rafael.tail5c27cb.ts.net`.
