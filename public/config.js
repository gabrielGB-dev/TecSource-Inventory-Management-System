/* ============================================================
   TecSource · Configuração central de conexão (Front ↔ API)
   ------------------------------------------------------------
   Padrão ESTRUTURA_DE_CONEXAO.md:
   - No GitHub Pages, usa a URL absoluta HTTPS do serviço no Render.
   - Apenas em localhost/127.0.0.1, usa location.origin para dev local.
   ============================================================ */

(() => {
    'use strict';

    const RENDER_API_URL = 'https://tecsource-inventory-management-system.onrender.com';
    const ehLocalhost = ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname);
    const API_URL = (ehLocalhost ? window.location.origin : RENDER_API_URL).replace(/\/+$/, '');

    /* Credenciais para o botão "Preencher demonstração (Banca)" na tela de login.
       Devem corresponder ao usuário demo criado no Supabase via seed. */
    const DEMO_LOGIN = {
        email: 'admin@tecsource.com',
        senha: 'TecSource2026!'
    };

    function resolverUrl(caminho) {
        const s = String(caminho || '');
        if (/^https?:\/\//i.test(s)) return s;
        return API_URL + (s.startsWith('/') ? s : '/' + s);
    }

    function obterToken() {
        try { return localStorage.getItem('token') || ''; }
        catch { return ''; }
    }

    function obterUsuario() {
        try {
            const raw = localStorage.getItem('usuario');
            return raw ? JSON.parse(raw) : null;
        } catch {
            return null;
        }
    }

    function salvarSessao(token, usuario) {
        localStorage.setItem('token', token);
        localStorage.setItem('usuario', JSON.stringify(usuario));
        if (usuario?.nome) localStorage.setItem('tecsource_operador', usuario.nome);
    }

    function limparSessao() {
        try {
            localStorage.removeItem('token');
            localStorage.removeItem('usuario');
            localStorage.removeItem('tecsource_operador');
        } catch { /* ignora */ }
    }

    function headersAuth(extras = {}) {
        const headers = { ...extras };
        const token = obterToken();
        if (token) headers.Authorization = `Bearer ${token}`;
        return headers;
    }

    function tratar401() {
        limparSessao();
        window.dispatchEvent(new CustomEvent('tecsource:nao-autorizado'));
    }

    window.APP_CONFIG = {
        API_URL,
        DEMO_LOGIN,
        resolverUrl,
        obterToken,
        obterUsuario,
        salvarSessao,
        limparSessao,
        headersAuth,
        tratar401
    };
})();
