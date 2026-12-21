/*
 * Configuração das contas da Linoa.
 * Enquanto `auth` for null, o site funciona só em modo local (sem login).
 * Quando o servidor de contas do app do Mac estiver no ar, preencha a URL pública
 * do túnel HTTPS, por exemplo:
 *   auth: { url: 'https://contas.linoa.com.br' }
 *
 * Entrar com Google / Apple (opcional): acrescente os IDs de cliente.
 *   google: { clientId: '1234-abc.apps.googleusercontent.com' }
 *   apple:  { clientId: 'br.com.linoa.web' }   // Services ID do Apple Developer
 */
window.LINOA_CONFIG = {
  auth: {
    url: 'https://mac-mini-de-rafael.tail5c27cb.ts.net',
    google: { clientId: '634686857404-aj8o2npv4kekg5aupojpbt0bdk22kdrm.apps.googleusercontent.com' },
    apple: { clientId: 'br.com.linoa.web', redirectURI: 'https://linoa.com.br/entrar/' },
  },
};
