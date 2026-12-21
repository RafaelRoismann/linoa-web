/*
 * Linoa — contas (login e perfil) no site.
 * As contas ficam no app Linoa do computador do laboratório, que expõe uma API pequena
 * (ver docs/api-contas.md) por um túnel HTTPS. A administração (criar pessoas,
 * papéis, desativar, redefinir senha) é feita no app do computador.
 */
(function () {
  'use strict';
  const cfg = (window.LINOA_CONFIG || {}).auth;
  const KEY = 'linoa.session';
  const PKEY = 'linoa.pending';
  const listeners = new Set();
  const enabled = !!(cfg && cfg.url);
  const base = enabled ? cfg.url.replace(/\/+$/, '') + '/api/v1' : '';
  // Entrar com Google / Apple: só aparece quando o ID do cliente estiver em config.js.
  const providers = {
    google: enabled && cfg.google && cfg.google.clientId ? cfg.google.clientId : null,
    apple: enabled && cfg.apple && cfg.apple.clientId ? cfg.apple.clientId : null,
  };

  function readSession() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } }
  function writeSession(s) { if (s) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY); listeners.forEach((f) => f(s)); }

  const messages = {
    invalid: 'E-mail ou senha incorretos. Confira e tente de novo.',
    inactive: 'Seu acesso está desativado. Fale com o administrador do laboratório.',
    offline: 'O servidor de contas do laboratório não respondeu. Ele pode estar desligado. Tente de novo em instantes ou use o modo local.',
    disabled: 'As contas da Linoa ainda estão sendo ativadas. Use o modo local por enquanto.',
    expired: 'Sua sessão expirou. Entre de novo.',
    recover: 'Peça ao administrador do laboratório para redefinir sua senha no app Linoa do computador do laboratório.',
    limited: 'Muitas tentativas seguidas. Aguarde um minuto e tente de novo.',
    not_registered: 'Este e-mail ainda não tem acesso à Linoa. Peça ao administrador do laboratório para cadastrar você no app Linoa do computador do laboratório.',
    pending: 'Pedido de acesso enviado. Assim que o administrador aprovar no app Linoa, você consegue entrar.',
    provider: 'Não foi possível confirmar sua conta. Tente de novo ou entre com e-mail e senha.',
    cancelled: '',
    exists: 'Este e-mail já tem conta na Linoa. Entre com ele.',
    rejected: 'Seu pedido de conta não foi aprovado. Fale com o administrador do laboratório.',
    weak: 'A senha precisa ter pelo menos 10 caracteres.',
    not_pending: 'Este pedido já foi analisado.',
  };
  messages.pending = 'Sua conta ainda aguarda a aprovação do administrador do laboratório.';

  function readPending() { try { return JSON.parse(localStorage.getItem(PKEY) || 'null'); } catch { return null; } }
  function writePending(p) { if (p) localStorage.setItem(PKEY, JSON.stringify(p)); else localStorage.removeItem(PKEY); }

  async function call(path, { method = 'GET', body, auth = true, bearer } = {}) {
    const s = readSession();
    const headers = { Accept: 'application/json' };
    if (body) headers['Content-Type'] = 'application/json';
    if (bearer) headers.Authorization = 'Bearer ' + bearer;
    else if (auth && s) headers.Authorization = 'Bearer ' + s.token;
    let res;
    try {
      res = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
    } catch {
      throw Object.assign(new Error(messages.offline), { code: 'offline' });
    }
    const text = await res.text();
    let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!res.ok) {
      const code = (data && data.error) || String(res.status);
      if (res.status === 401 && auth && !bearer) { writeSession(null); }
      const msg = messages[code] || (res.status === 401 ? (auth ? messages.expired : messages.invalid)
        : res.status === 429 ? messages.limited : res.status >= 500 ? messages.offline : (data && data.message) || 'Algo não saiu como esperado. Tente de novo.');
      throw Object.assign(new Error(msg), { code, status: res.status });
    }
    return data;
  }

  function sessionValid() {
    const s = readSession();
    if (!s || !enabled) return null;
    if (s.expires_at && Date.parse(s.expires_at) < Date.now()) { writeSession(null); return null; }
    return s;
  }

  const api = {
    enabled,
    messages,
    onChange(f) { listeners.add(f); return () => listeners.delete(f); },
    session: sessionValid,
    async health() { if (!enabled) return false; try { await call('/health', { auth: false }); return true; } catch { return false; } },
    async signIn(email, password) {
      if (!enabled) throw Object.assign(new Error(messages.disabled), { code: 'disabled' });
      const r = await call('/login', { method: 'POST', body: { email, password }, auth: false });
      writeSession({ token: r.token, expires_at: r.expires_at, user: r.user }); writePending(null);
      return r;
    },
    providers,
    /** Login com Google ou Apple: o servidor de contas confere o token da conta e devolve uma sessão Linoa. */
    async signInWith(provider, payload) {
      if (!providers[provider]) throw Object.assign(new Error(messages.disabled), { code: 'disabled' });
      const r = await call('/login/' + provider, { method: 'POST', body: payload, auth: false });
      writeSession({ token: r.token, expires_at: r.expires_at, user: r.user, via: provider }); writePending(null);
      return r;
    },
    nonce() { const a = new Uint8Array(16); crypto.getRandomValues(a); return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join(''); },
    /** Pedido de conta: com senha ({nome,email,laboratorio,password}) ou com provedor ({provider,credential|id_token,nonce,...}). */
    async signUp(payload, via) {
      if (!enabled) throw Object.assign(new Error(messages.disabled), { code: 'disabled' });
      const r = await call('/signup', { method: 'POST', body: payload, auth: false });
      const p = { token: r.signup_token, email: r.email || payload.email || '', nome: r.nome || payload.nome || '', via: via || payload.provider || 'email', since: Date.now(), status: 'pending' };
      writePending(p);
      return p;
    },
    pending: readPending,
    async pendingStatus() {
      const p = readPending(); if (!p || !enabled) return null;
      const r = await call('/signup/status', { auth: false, bearer: p.token });
      p.status = r.status; p.message = r.message || ''; p.checked = Date.now();
      writePending(p);
      return p;
    },
    async cancelSignup() {
      const p = readPending();
      if (p && enabled) { try { await call('/signup', { method: 'DELETE', auth: false, bearer: p.token }); } catch (e) { if (e.status !== 409 && e.status !== 401) throw e; } }
      writePending(null);
    },
    clearPending() { writePending(null); },
    async signOut() {
      const s = readSession();
      if (enabled && s) { try { await call('/logout', { method: 'POST' }); } catch { /* já expirada ou servidor fora */ } }
      writeSession(null);
    },
    async recover() { throw new Error(messages.recover); },
    async profile() {
      if (!sessionValid()) return null;
      const p = await call('/me');
      return Object.assign({ nome: '', laboratorio: '', papel: 'pesquisador', ativo: true }, p);
    },
    /** O próprio usuário só altera preferências; nome, laboratório e papel vêm do app do computador. */
    async savePreferences(prefs) { await call('/me', { method: 'PATCH', body: { tipo_padrao: prefs.tipo_padrao } }); },
    async changePassword(atual, nova) { await call('/me/password', { method: 'POST', body: { atual, nova } }); },
    initials(p) {
      const src = (p && (p.nome || p.email)) || '';
      const parts = src.replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean);
      return ((parts[0] || '?')[0] + (parts[1] ? parts[1][0] : '')).toUpperCase();
    },
    papelLabel(p) { return { admin: 'Administrador', pesquisador: 'Pesquisador', leitura: 'Somente leitura' }[p] || 'Pesquisador'; },
  };

  window.LinoaAuth = api;
})();
