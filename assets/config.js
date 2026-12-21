/*
 * Configuração das contas da Linoa.
 * Enquanto `auth` for null, o site funciona só em modo local (sem login).
 * Quando o servidor de contas do app do Mac estiver no ar, preencha a URL pública
 * do túnel HTTPS, por exemplo:
 *   auth: { url: 'https://contas.linoa.com.br' }
 */
window.LINOA_CONFIG = {
  auth: { url: 'https://mac-mini-de-rafael.tail5c27cb.ts.net' },
};
