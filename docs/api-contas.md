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
  Códigos usados pelo site: `invalid`, `inactive`, `expired`, `limited`, `wrong_current`, `weak`.
- Servidor só escuta em `127.0.0.1`; o túnel é a única porta de entrada.

## Endpoints

| Método | Caminho | Corpo | Resposta |
|---|---|---|---|
| GET | `/health` | | `200 {"ok":true,"versao":"0.2"}` |
| POST | `/login` | `{"email","password"}` | `200 {"token","expires_at":"ISO-8601","user":{"id","email"}}` · `401 invalid` · `403 inactive` · `429 limited` |
| POST | `/logout` | | `204` (invalida o token) |
| GET | `/me` | | `200 {"id","email","nome","laboratorio","papel","ativo","tipo_padrao"}` · `401 expired` |
| PATCH | `/me` | `{"tipo_padrao"}` | `204`. Só preferências; nome, laboratório e papel são do admin. |
| POST | `/me/password` | `{"atual","nova"}` | `204` · `400 wrong_current` · `400 weak` |

`papel`: `admin` · `pesquisador` · `leitura`. `tipo_padrao`: `colonias` · `celulas` · `sementes` · `ipvl`.

## Administração (só no app do Mac, sem API pública)

Tela "Contas" no app: listar pessoas, criar (nome, e-mail, laboratório, papel, senha provisória
gerada), editar, desativar/reativar (desativar derruba os tokens), redefinir senha (gera provisória),
ver último acesso. Banco: SQLite em `~/Library/Application Support/Linoa/contas.sqlite`.

## Túnel

O app inicia o servidor na porta 8787 (`127.0.0.1`). O túnel HTTPS (por exemplo Tailscale Funnel
ou Cloudflare Tunnel) publica essa porta; a URL pública vai em `assets/config.js`.
