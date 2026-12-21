/*
 * Linoa — contas (login e perfil) no site.
 * As contas ficam no app Linoa do Mac do laboratório, que expõe uma API pequena
 * (ver docs/api-contas.md) por um túnel HTTPS. A administração (criar pessoas,
 * papéis, desativar, redefinir senha) é feita no app do Mac.
 */
(function () {
  'use strict';
  const cfg = (window.LINOA_CONFIG || {}).auth;
  const KEY = 'linoa.session';
  const listeners = new Set();
  const enabled = !!(cfg && cfg.url);
  const base = enabled ? cfg.url.replace(/\/+$/, '') + '/api/v1' : '';

  function readSession() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } }
  function writeSession(s) { if (s) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY); listeners.forEach((f) => f(s)); }

  const messages = {
    invalid: 'E-mail ou senha incorretos. Confira e tente de novo.',
    inactive: 'Seu acesso está desativado. Fale com o administrador do laboratório.',
    offline: 'O servidor de contas do laboratório não respondeu. Ele pode estar desligado. Tente de novo em instantes ou use o modo local.',
    disabled: 'As contas da Linoa ainda estão sendo ativadas. Use o modo local por enquanto.',
    expired: 'Sua sessão expirou. Entre de novo.',
    recover: 'Peça ao administrador do laboratório para redefinir sua senha no app Linoa do Mac.',
    limited: 'Muitas tentativas seguidas. Aguarde um minuto e tente de novo.',
  };

  async function call(path, { method = 'GET', body, auth = true } = {}) {
    const s = readSession();
    const headers = { Accept: 'application/json' };
    if (body) headers['Content-Type'] = 'application/json';
    if (auth && s) headers.Authorization = 'Bearer ' + s.token;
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
      if (res.status === 401 && auth) { writeSession(null); }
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
      writeSession({ token: r.token, expires_at: r.expires_at, user: r.user });
      return r;
    },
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
    /** O próprio usuário só altera preferências; nome, laboratório e papel vêm do app do Mac. */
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
