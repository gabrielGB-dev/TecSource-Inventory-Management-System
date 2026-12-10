/* ============================================================
   TecSource · Interface mobile / PWA (v1.5.0)
   Consome a mesma API do painel desktop.
   Fluxo unificado de leitura QR + baixa rápida com teclado de
   uma mão, inventário em lote, histórico auditável completo,
   contingência offline com catálogo local e indicadores Antes/Depois.
   ============================================================ */

const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const val = s => ($(s)?.value ?? '').trim();
const fmt = n => Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 2 });

/* Converte entrada do usuário ("3,5" / "1.234,56") → número. Inválido → NaN */
const numero = s => {
    const t = String(s).trim();
    if (!t) return NaN;
    if (t.includes(',') && t.includes('.'))
        return Number(t.lastIndexOf(',') > t.lastIndexOf('.')
            ? t.replace(/\./g, '').replace(',', '.')
            : t.replace(/,/g, ''));
    return Number(t.replace(',', '.'));
};

/* Escapa textos vindos do banco antes de injetar no HTML (evita XSS) */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const TITULOS = {
    painel: 'Estoque',
    qr: 'Baixa Rápida',
    inventario: 'Inventário',
    cadastro: 'Novo tecido',
    historico: 'Histórico'
};
const SIT_LABEL = { ok: 'OK', baixo: 'BAIXO', critico: 'CRÍTICO' };

const state = {
    tab: null,
    busca: '',
    situacao: '',
    ordem: 'nome',
    dir: 'asc',
    movTipo: ''
};

async function api(url, { method = 'GET', body, publico = false } = {}) {
    const fullUrl = window.APP_CONFIG?.resolverUrl
        ? window.APP_CONFIG.resolverUrl(url)
        : (window.APP_CONFIG?.API_URL && String(url).startsWith('/')
            ? window.APP_CONFIG.API_URL + url
            : url);

    const baseHeaders = body ? { 'Content-Type': 'application/json' } : {};
    const headers = (!publico && window.APP_CONFIG?.headersAuth)
        ? window.APP_CONFIG.headersAuth(baseHeaders)
        : baseHeaders;

    const res = await fetch(fullUrl, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined
    });

    if (!publico && res.status === 401) {
        window.APP_CONFIG?.tratar401?.();
        throw new Error('Sessão expirada. Faça login novamente.');
    }

    let j;
    try {
        j = await res.json();
    } catch {
        throw new Error(`Resposta inválida do servidor (HTTP ${res.status}).`);
    }
    if (!res.ok || j.ok === false) throw new Error(j.erro || 'Erro no servidor.');
    return j.data !== undefined ? j.data : j;
}

function toast(msg, ms = 3500) {
    if (msg.startsWith('❌')) ms = Math.max(ms, 5000);
    const t = $('#toast');
    t.textContent = msg;
    t.className = msg.startsWith('❌') ? 'erro' : msg.startsWith('✅') ? 'ok' : '';
    t.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => t.classList.remove('show'), ms);
}

/* Executa a ação bloqueando o botão até terminar (evita duplo toque) */
async function semDuplicar(btn, fn) {
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    try { return await fn(); }
    finally { btn.disabled = false; }
}

/* ===== Fila offline + helpers de apoio ===== */

async function enviarComFila(url, body, rotulo) {
    if (window.TecFila) return window.TecFila.enviar(url, body, { rotulo });
    return api(url, { method: 'POST', body });
}

function avisoDeEnvio(r, mensagemOk) {
    if (r && r.pendente) {
        toast('📥 Sem conexão: lançamento guardado na fila local e será enviado sozinho.');
        return true;
    }
    if (r && r.repetido) {
        toast('✅ Este lançamento já estava registrado — nada foi debitado de novo.');
        return true;
    }
    if (mensagemOk) toast(mensagemOk);
    return false;
}

/* Sugestões por nome/código/localização (com fallback offline via TecFila) */
function ligarSugestoes(inputSel, boxSel, aoEscolher) {
    const input = $(inputSel);
    const box = $(boxSel);
    if (!input || !box) return;

    let timer = null;
    const fechar = () => {
        box.classList.add('hidden');
        box.innerHTML = '';
    };

    input.addEventListener('input', () => {
        clearTimeout(timer);
        const termo = input.value.trim();
        if (termo.length < 2 || /^(TEC:|ROL-)/i.test(termo)) return fechar();

        timer = setTimeout(async () => {
            let itens = [];
            try {
                itens = await api('/api/tecidos?busca=' + encodeURIComponent(termo));
            } catch {
                itens = window.TecFila?.sugerirTecidosLocal(termo) || [];
            }
            if (!itens.length) return fechar();
            box.innerHTML = itens.slice(0, 6).map(t => `
              <button type="button" class="sugestao" data-codigo="${esc(t.codigo)}">
                <span class="sug-nome">${esc(t.nome)}</span>
                <span class="sug-meta">${esc(t.codigo)}${t.localizacao ? ' · 📍 ' + esc(t.localizacao) : ''} · ${fmt(t.saldo_m)} m</span>
              </button>`).join('');
            box.classList.remove('hidden');
        }, 220);
    });

    box.addEventListener('click', e => {
        const b = e.target.closest('.sugestao');
        if (!b) return;
        e.preventDefault();
        input.value = 'TEC:' + b.dataset.codigo;
        fechar();
        aoEscolher();
    });

    input.addEventListener('keydown', e => { if (e.key === 'Escape') fechar(); });
    input.addEventListener('blur', () => setTimeout(fechar, 200));
}

/* Edita a localização física do tecido a partir da ficha. */
async function editarLocalizacao(tec) {
    if (!tec) return;
    const nova = prompt(
        'Localização física do tecido (ex.: Corredor A · Prateleira 2):',
        tec.localizacao || ''
    );
    if (nova === null) return;
    try {
        const r = await api('/api/tecidos/' + tec.id, {
            method: 'PATCH',
            body: { localizacao: nova }
        });
        toast('✅ Localização atualizada.');
        if (fichaAtual && fichaAtual.tecido.id === tec.id) {
            fichaAtual.tecido = { ...fichaAtual.tecido, ...r };
            atualizarCabecalhoTecidoQr();
        }
        loadDashboard();
    } catch (e) { toast('❌ ' + e.message); }
}

/* Estorna uma movimentação: devolve o saldo e mantém a trilha de auditoria. */
async function estornarMovimentacao(m) {
    if (!m) return;
    const nome = m.rolos?.tecidos?.nome || 'tecido';
    if (!confirm(
        `Desfazer este lançamento de ${fmt(m.metros)} m em ${nome}?\n\n` +
        'O saldo do rolo será devolvido e o lançamento ficará marcado como cancelado ' +
        '(nada é apagado do histórico).'
    )) return;

    const motivo = prompt('Motivo do estorno (opcional):', '');
    if (motivo === null) return;

    try {
        const r = await api(`/api/movimentacoes/${m.id}/estorno`, {
            method: 'POST',
            body: {
                usuario: localStorage.getItem(OP_KEY) || '—',
                motivo: motivo.trim() || `Estorno do lançamento #${m.id}`
            }
        });
        toast(`↩ Estorno registrado. Saldo do rolo: ${fmt(r.metragem_atual)} m.`);
        loadHistorico();
        loadDashboard();
    } catch (e) { toast('❌ ' + e.message); }
}

function setConn(on) {
    $('#connDot').classList.toggle('err', !on);
    $('#connDot').title = on ? 'Conectado ao servidor' : 'Modo offline (fila ativa)';
    $('#sheetConn').textContent = on ? 'conectado' : 'offline (fila local)';
    if (!on) window.TecFila?.marcarOffline(true);
}

/* ===== Autenticação JWT + Operador ===== */
const OP_KEY = 'tecsource_operador';
const DICA_KEY = 'tecsource_dica_v1_4';

function iniciais(nome) {
    const p = String(nome).trim().split(/\s+/).filter(Boolean);
    if (!p.length) return '?';
    return ((p[0][0] || '') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
}

function setOperador(n) {
    $('#operadorNome').textContent = n;
    $('#avatarIniciais').textContent = iniciais(n);
    ['usuarioQr', 'usuarioTecido', 'usuarioEstoque'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = n;
    });
}

function preencherDemoMobile() {
    const demo = window.APP_CONFIG?.DEMO_LOGIN || { email: 'admin@tecsource.com', senha: '' };
    $('#loginEmail').value = demo.email || 'admin@tecsource.com';
    $('#loginSenha').value = demo.senha || '';
    if ($('#loginSenha').value) {
        toast('⚡ Acesso de demonstração preenchido. Toque em Entrar.');
        $('#btnEntrar').focus();
    } else {
        toast('E-mail preenchido. Informe a senha de demonstração.');
        $('#loginSenha').focus();
    }
}

async function entrar() {
    const email = val('#loginEmail');
    const senha = $('#loginSenha')?.value ?? '';
    if (!email || !senha) {
        toast('Informe e-mail e senha (ou use o atalho de demonstração).');
        return;
    }

    const foot = $('#loginFoot');
    const txtOriginal = foot ? foot.textContent : '';
    if (foot) foot.textContent = '⏳ Conectando à API (no plano gratuito o 1º acesso pode levar ~30s)…';

    await semDuplicar($('#btnEntrar'), async () => {
        try {
            const dados = await api('/api/auth/login', {
                method: 'POST',
                body: { email, senha },
                publico: true
            });
            const token = dados.token;
            const usuario = dados.usuario;
            if (!token || !usuario) throw new Error('Resposta de autenticação incompleta.');

            if (window.APP_CONFIG?.salvarSessao) {
                window.APP_CONFIG.salvarSessao(token, usuario);
            } else {
                localStorage.setItem('token', token);
                localStorage.setItem('usuario', JSON.stringify(usuario));
                localStorage.setItem(OP_KEY, usuario.nome);
            }

            $('#loginSenha').value = '';
            $('#loginOverlay').classList.add('hidden');
            setOperador(usuario.nome);
            toast('Bem-vindo(a), ' + usuario.nome);
            loadDashboard();
            if (state.tab && state.tab !== 'painel') go(state.tab, { force: true });
            invMobile?.recarregar();
            window.TecFila?.sincronizar();
        } catch (e) {
            toast('❌ ' + (e?.message || 'Falha ao autenticar.'));
        } finally {
            if (foot) foot.textContent = txtOriginal;
        }
    });
}

$('#btnEntrar').addEventListener('click', entrar);
$('#btnDemoLogin').addEventListener('click', preencherDemoMobile);
$('#loginEmail').addEventListener('keydown', e => {
    if (e.key === 'Enter') $('#loginSenha').focus();
});
$('#loginSenha').addEventListener('keydown', e => {
    if (e.key === 'Enter') entrar();
});

window.addEventListener('tecsource:nao-autorizado', () => {
    $('#loginOverlay').classList.remove('hidden');
    toast('🔒 Sessão expirada. Faça login novamente.');
    $('#loginEmail')?.focus();
});

$('#btnSair').addEventListener('click', () => {
    if (window.APP_CONFIG?.limparSessao) window.APP_CONFIG.limparSessao();
    else {
        localStorage.removeItem('token');
        localStorage.removeItem('usuario');
        localStorage.removeItem(OP_KEY);
    }
    location.reload();
});

/* ===== Ajuda ===== */
const helpOverlay = $('#helpOverlay');
const dicaPop = $('#dicaPop');

function abrirAjuda() { helpOverlay.classList.remove('hidden'); }
function fecharAjuda() { helpOverlay.classList.add('hidden'); }
$('#btnAjuda').addEventListener('click', abrirAjuda);
$('#btnFecharAjuda').addEventListener('click', fecharAjuda);
helpOverlay.addEventListener('click', e => {
    if (e.target === helpOverlay) fecharAjuda();
});

function esconderDica() { dicaPop.classList.add('hidden'); }

function mostrarDica(el) {
    const texto = el.dataset.tip;
    if (!texto) return;
    dicaPop.textContent = texto;
    dicaPop.classList.remove('hidden');
    const r = el.getBoundingClientRect();
    const largura = dicaPop.offsetWidth;
    const altura = dicaPop.offsetHeight;
    let left = r.left + r.width / 2 - largura / 2;
    left = Math.max(10, Math.min(left, window.innerWidth - largura - 10));
    let top = r.bottom + 8;
    if (top + altura > window.innerHeight - 10) top = r.top - altura - 8;
    dicaPop.style.left = left + 'px';
    dicaPop.style.top = Math.max(10, top) + 'px';
}

document.addEventListener('click', e => {
    const el = e.target.closest('[data-tip]');
    if (el) {
        e.preventDefault();
        e.stopPropagation();
        if (dicaPop.classList.contains('hidden')) mostrarDica(el);
        else esconderDica();
        return;
    }
    if (!e.target.closest('#dicaPop')) esconderDica();
});
window.addEventListener('scroll', esconderDica, true);
window.addEventListener('resize', esconderDica);

/* ===== Navegação ===== */
let invMobile = null;

function tabFromHash() {
    const h = location.hash.slice(1);
    if (h === 'cortar') return 'qr';
    if (h === 'contagem') return 'inventario';
    return TITULOS[h] ? h : 'painel';
}

function go(tab, { push = false, force = false } = {}) {
    if (!TITULOS[tab]) tab = 'painel';
    if (state.tab === tab && !force) return;
    state.tab = tab;

    $$('.tab-item').forEach(b => {
        const on = b.dataset.tab === tab;
        b.classList.toggle('active', on);
        if (on) b.setAttribute('aria-current', 'page');
        else b.removeAttribute('aria-current');
    });
    $$('.pane').forEach(p => p.classList.toggle('active', p.id === 'pane-' + tab));

    document.title = TITULOS[tab] + ' · TecSource';
    if (push && location.hash.slice(1) !== tab) history.pushState(null, '', '#' + tab);

    if (tab !== 'qr') fecharScanner();
    if (tab !== 'inventario') invMobile?.pararScanner();
    fecharSheet();
    fecharEstoque();
    fecharAjuda();
    esconderDica();
    window.scrollTo(0, 0);

    if (tab === 'painel') loadDashboard();
    else if (tab === 'qr') {
        loadQrResumo();
        renderAtalhosMobile();
    } else if (tab === 'inventario') invMobile?.recarregar();
    else if (tab === 'historico') loadHistorico();
}

$$('.tab-item').forEach(btn => btn.addEventListener('click', () => {
    go(btn.dataset.tab, { push: true, force: state.tab === btn.dataset.tab });
}));

window.addEventListener('popstate', () => go(tabFromHash()));
window.addEventListener('hashchange', () => go(tabFromHash()));

/* ===== Painel + Indicadores Antes vs. Depois ===== */
let debounceBusca;
let seqDashboard = 0;
let tecidosPainel = [];
let alertasCache = '';

function coberturaHtml(d) {
    if (d === null || d === undefined) return '<span class="muted">—</span>';
    const cls = d <= 7 ? 'neg strong' : d <= 15 ? 'warn strong' : 'pos strong';
    return `<span class="${cls}">${fmt(d)} d</span>`;
}

function barraTecido(t) {
    const min = Number(t.estoque_minimo_m);
    const saldo = Number(t.saldo_m);
    const ref = min > 0 ? min * 2 : (saldo > 0 ? saldo : 1);
    const pct = Math.max(3, Math.min(100, (saldo / ref) * 100));
    const cor = t.situacao === 'critico' ? 'var(--crit)'
        : t.situacao === 'baixo' ? 'var(--warn)' : 'var(--ok)';
    return `<div class="tec-bar"><span style="width:${pct.toFixed(1)}%;background:${cor}"></span></div>`;
}

function cardTecido(t) {
    return `<article class="tec-card" data-codigo="${esc(t.codigo)}">
      <div class="tec-top">
        <div class="tec-name">
          <strong>${esc(t.nome)}</strong>
          <span class="mono">${esc(t.codigo)}</span>
        </div>
        <span class="pill ${esc(t.situacao)}">${esc(SIT_LABEL[t.situacao] || t.situacao)}</span>
      </div>
      ${barraTecido(t)}
      <div class="tec-stats">
        <div><small>Saldo</small><strong>${fmt(t.saldo_m)} m</strong></div>
        <div><small>Mínimo</small><span>${fmt(t.estoque_minimo_m)} m</span></div>
        <div><small>Consumo 30d</small><span>${fmt(t.consumo_30d)} m</span></div>
        <div><small>Cobertura
          <button class="help-dot" aria-label="O que é cobertura" data-tip="Quantos dias o saldo atual dura, considerando o consumo dos últimos 30 dias. — significa que não houve consumo no período.">?</button>
        </small>${coberturaHtml(t.cobertura_dias)}</div>
      </div>
      <div class="tec-foot">
        <span>${t.rolos_ativos} rolo(s) ativo(s)</span>
        <span>Última mov. ${t.ultima_movimentacao ? new Date(t.ultima_movimentacao).toLocaleDateString('pt-BR') : '—'}</span>
      </div>
      ${t.localizacao ? `<p class="tec-local">📍 ${esc(t.localizacao)}</p>` : ''}
      <div class="tec-card-btns">
        <button type="button" class="btn-mini big ghost" data-baixa="${esc(t.codigo)}">✂ Baixa rápida</button>
        <button type="button" class="btn-mini big" data-id="${t.id}">＋ Estoque</button>
      </div>
    </article>`;
}

async function loadIndicadoresMobile() {
    const box = $('#indicadoresMobile');
    if (!box) return;
    try {
        const ind = await api('/api/indicadores');
        const tb = ind.tempo_baixa;
        const dv = ind.divergencia;
        const tempoTxt = tb.media_s !== null ? `${fmt(tb.media_s)} s` : '—';
        const econTxt = tb.economia_tempo_pct !== null
            ? `−${tb.economia_tempo_pct}% vs. manual (~${tb.referencia_manual_s} s)`
            : `Ref. manual: ~${tb.referencia_manual_s} s`;

        box.innerHTML = `
          <div class="ind-m-row">
            <div class="ind-m-metric">
              <span>Tempo médio / baixa</span>
              <strong>${tempoTxt}</strong>
              <small class="pos">${esc(econTxt)}</small>
            </div>
            <div class="ind-m-metric">
              <span>Acurácia de inventário</span>
              <strong>${fmt(dv.antes.acuracia_pct)}% → <b class="pos">${fmt(dv.depois.acuracia_pct)}%</b></strong>
              <small>Divergência: ${fmt(dv.antes.divergencia_pct)}% → ${fmt(dv.depois.divergencia_pct)}%</small>
            </div>
          </div>`;
    } catch {
        box.innerHTML = '<span class="muted">Disponível ao reconectar ao servidor.</span>';
    }
}

async function loadDashboard() {
    const seq = ++seqDashboard;
    try {
        const q = new URLSearchParams({
            busca: state.busca,
            situacao: state.situacao,
            ordem: state.ordem,
            dir: state.dir
        });
        const { itens, resumo } = await api('/api/dashboard?' + q.toString());
        if (seq !== seqDashboard) return;

        setConn(true);
        tecidosPainel = itens;

        $('#kpiTotal').textContent = `${fmt(resumo.total_m)} m`;
        $('#kpiTotalCap').textContent = `${resumo.total_tecidos} tecido(s) · ${resumo.total_rolos} rolo(s) ativo(s)`;
        $('#kpiCortado').textContent = `${fmt(resumo.total_cortado_30d)} m`;

        const alertas = Number(resumo.total_alertas || 0);
        const criticos = Number(resumo.total_criticos || 0);
        const baixos = Number(resumo.total_baixos || 0);
        $('#kpiAlertas').textContent = alertas;
        $('#kpiAlertaCap').textContent = alertas
            ? (criticos || baixos ? `${criticos} crítico(s) · ${baixos} baixo(s)` : 'abaixo do mínimo')
            : 'estoque em dia';
        $('#kpiAlertaCard').classList.toggle('alerta', alertas > 0);

        const alertasHtml = alertas > 0
            ? `<div class="alerta-banner" role="alert">
                 <span class="alerta-icon" aria-hidden="true">⚠</span>
                 <div class="alerta-texto">
                   <strong>${alertas} tecido(s) precisam de reposição</strong>
                   <span>${[criticos ? `${criticos} crítico(s)` : '', baixos ? `${baixos} baixo(s)` : ''].filter(Boolean).join(' · ')}${criticos || baixos ? ' · ' : ''}${esc(resumo.alertas_nomes)}</span>
                 </div>
                 <button type="button" class="alerta-acao" data-filtrar-alerta>Ver alertas</button>
               </div>`
            : '';
        if (alertasHtml !== alertasCache) {
            alertasCache = alertasHtml;
            $('#alertas').innerHTML = alertasHtml;
        }

        $('#listaTecidos').innerHTML = itens.map(cardTecido).join('');
        $('#emptyTec').classList.toggle('hidden', itens.length > 0);
        $('#emptyTec').textContent = (state.busca || state.situacao)
            ? 'Nenhum tecido encontrado para os filtros atuais.'
            : 'Nenhum tecido cadastrado ainda. Cadastre o primeiro na aba Tecido.';
        $('#qtdConsulta').textContent = `${itens.length} de ${resumo.total_tecidos} tecido(s)`;

        const agora = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        $('#atualizadoEm').textContent = `Atualizado às ${agora}`;
        renderAtalhosMobile();
        loadCortesMobile();
        loadIndicadoresMobile();
        window.TecFila?.atualizarCatalogo();
    } catch {
        setConn(false);
        $('#atualizadoEm').textContent = 'Offline · usando contingência local';
    }
}

async function loadCortesMobile() {
    try {
        const c = await api('/api/cortes/resumo?dias=30');
        $('#corteMini').innerHTML = `
          <div class="corte-mini-item"><span>Hoje</span><strong>${fmt(c.totais.hoje_m)} m</strong><small>${c.totais.hoje_lancamentos} corte(s)</small></div>
          <div class="corte-mini-item"><span>7 dias</span><strong>${fmt(c.totais.sete_dias_m)} m</strong><small>via QR</small></div>
          <div class="corte-mini-item destaque"><span>30 dias</span><strong>${fmt(c.totais.periodo_m)} m</strong><small>${c.totais.lancamentos} corte(s)</small></div>`;

        const max = Math.max(...c.tecidos.map(t => t.total_m), 1);
        $('#corteTopMobile').innerHTML = c.tecidos.length
            ? '<p class="step-label">Mais cortados no período</p>' + c.tecidos.slice(0, 3).map(t => `
              <div class="corte-linha">
                <div class="corte-linha-top"><span>${esc(t.nome)}</span><strong>${fmt(t.total_m)} m</strong></div>
                <div class="corte-barra"><span style="width:${Math.max(3, (t.total_m / max) * 100).toFixed(1)}%"></span></div>
              </div>`).join('')
            : '<p class="corte-vazio muted">Nenhum corte no período. Ao registrar um corte, a metragem entra aqui automaticamente.</p>';
    } catch {
        $('#corteTopMobile').innerHTML = '<p class="corte-vazio muted">Não foi possível carregar a metragem cortada.</p>';
    }
}

$('#btnAtualizar').addEventListener('click', () => loadDashboard());

$('#buscaTecido').addEventListener('input', e => {
    clearTimeout(debounceBusca);
    const v = e.target.value.trim();
    debounceBusca = setTimeout(() => { state.busca = v; loadDashboard(); }, 300);
});

$('#chipsSituacao').addEventListener('click', e => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    $$('#chipsSituacao .chip').forEach(c => c.classList.toggle('active', c === chip));
    state.situacao = chip.dataset.situacao || '';
    loadDashboard();
});

$('#ordemTecidos').addEventListener('change', e => {
    const [ordem, dir] = e.target.value.split('|');
    state.ordem = ordem;
    state.dir = dir;
    loadDashboard();
});

$('#alertas').addEventListener('click', e => {
    if (!e.target.closest('[data-filtrar-alerta]')) return;
    $('#chipsSituacao .chip[data-situacao="alerta"]').click();
});

$('#listaTecidos').addEventListener('click', e => {
    const btnEstoque = e.target.closest('button[data-id]');
    if (btnEstoque) {
        const tec = tecidosPainel.find(t => String(t.id) === btnEstoque.dataset.id);
        if (tec) abrirEstoque(tec);
        return;
    }
    const btnBaixa = e.target.closest('button[data-baixa]');
    if (btnBaixa) {
        abrirBaixaPorCodigo('TEC:' + btnBaixa.dataset.baixa);
        return;
    }
    if (e.target.closest('button')) return;
    const card = e.target.closest('.tec-card');
    if (card?.dataset.codigo) abrirBaixaPorCodigo('TEC:' + card.dataset.codigo);
});

/* ===== Leitor de QR (overlay) ===== */
let scanner = null;
let scanToken = 0;

async function abrirScanner() {
    if (typeof Html5Qrcode === 'undefined') {
        toast('Câmera indisponível neste navegador. Digite o código do tecido.');
        return;
    }
    if (scanner) return;

    iniciarCronoMobile();
    const token = ++scanToken;
    let s = null;
    $('#scanOverlay').classList.remove('hidden');
    try {
        s = new Html5Qrcode('reader');
        scanner = s;
        await s.start(
            { facingMode: 'environment' },
            { fps: 10, qrbox: { width: 240, height: 240 } },
            aoLerQr
        );
        if (token !== scanToken) {
            try { await s.stop(); } catch { /* já parado */ }
            try { await s.clear(); } catch { /* sem elementos */ }
        }
    } catch (e) {
        if (token !== scanToken) return;
        scanner = null;
        $('#scanOverlay').classList.add('hidden');
        try { await s.clear(); } catch { /* sem elementos */ }
        toast('❌ Não foi possível acessar a câmera: ' + (e?.message || 'permissão negada.'));
    }
}

async function fecharScanner() {
    scanToken++;
    const s = scanner;
    scanner = null;
    $('#scanOverlay').classList.add('hidden');
    if (!s) return;
    try { await s.stop(); } catch { /* já parado */ }
    try { await s.clear(); } catch { /* sem elementos */ }
}

function aoLerQr(texto) {
    fecharScanner();
    const cod = String(texto).trim().toUpperCase();
    $('#codigoQr').value = cod;
    abrirBaixaPorCodigo(cod, true);
}

$('#btnScannerQr').addEventListener('click', abrirScanner);
$('#btnFecharScanner').addEventListener('click', fecharScanner);

$('#codigoQr').addEventListener('change', e => {
    e.target.value = e.target.value.trim().toUpperCase();
});

/* ===== Baixa Rápida Unificada (Leitura + Rolos + Teclado de uma mão + Cronômetro) ===== */
let roloAtual = null;
let fichaAtual = null;
let modoLancamento = 'parcial'; /* 'parcial' | 'sobra' | 'contagem' */
let inicioBaixaMs = null;
let cronoInterval = null;

const tecladoMobile = window.TecTeclado?.montar({
    container: $('#tecladoMobile'),
    input: $('#metrosQr'),
    aoMudar: atualizarCalculoMobile
});

function iniciarCronoMobile() {
    inicioBaixaMs = performance.now();
    clearInterval(cronoInterval);
    const pill = $('#cronoBaixaMobile');
    const tickCrono = () => {
        if (!inicioBaixaMs || !pill) return;
        const seg = ((performance.now() - inicioBaixaMs) / 1000).toFixed(1).replace('.', ',');
        pill.textContent = `⏱ ${seg} s`;
        pill.classList.add('ativo');
    };
    tickCrono();
    cronoInterval = setInterval(tickCrono, 200);
}

function pararCronoMobile(texto = '⏱ Pronto') {
    clearInterval(cronoInterval);
    cronoInterval = null;
    const dur = inicioBaixaMs ? Math.max(100, Math.round(performance.now() - inicioBaixaMs)) : null;
    inicioBaixaMs = null;
    const pill = $('#cronoBaixaMobile');
    if (pill) {
        pill.textContent = texto;
        pill.classList.remove('ativo');
    }
    return dur;
}

function renderAtalhosMobile() {
    const box = $('#atalhosTecidosMobile');
    if (!box) return;
    const fonte = tecidosPainel.length
        ? tecidosPainel
        : (window.TecFila?.catalogo()?.tecidos || []);
    if (!fonte.length) {
        box.innerHTML = '';
        return;
    }
    box.innerHTML = fonte.slice(0, 8).map(t => `
      <button type="button" class="chip-tec-m ${t.situacao === 'critico' ? 'crit' : ''}" data-atalho-m="${esc(t.codigo)}">
        ${esc(t.codigo)} · ${esc(t.nome.split(' ').slice(0, 2).join(' '))}
      </button>`).join('');
}

$('#atalhosTecidosMobile')?.addEventListener('click', e => {
    const b = e.target.closest('[data-atalho-m]');
    if (!b) return;
    $('#codigoQr').value = 'TEC:' + b.dataset.atalhoM;
    abrirBaixaPorCodigo('TEC:' + b.dataset.atalhoM);
});

$('#btnBuscarQr').addEventListener('click', () => abrirBaixaPorCodigo(val('#codigoQr')));
$('#codigoQr').addEventListener('keydown', e => { if (e.key === 'Enter') abrirBaixaPorCodigo(val('#codigoQr')); });

async function loadQrResumo() {
    try {
        const c = await api('/api/cortes/resumo?dias=7');
        $('#qrHoje').textContent =
            `Hoje: ${fmt(c.totais.hoje_m)} m · ${c.totais.hoje_lancamentos} baixa(s)`;
    } catch {
        $('#qrHoje').textContent = 'Hoje: —';
    }
}

function ehCodigoRolo(codigo) {
    return /^ROL-/i.test(String(codigo).trim());
}

function atualizarCabecalhoTecidoQr() {
    if (fichaAtual) {
        const t = fichaAtual.tecido;
        $('#fichaTitulo').textContent = t.nome;
        $('#fichaSub').textContent =
            `${t.codigo} · saldo ${fmt(t.saldo_m)} m` + (t.localizacao ? ` · 📍 ${t.localizacao}` : '') +
            (fichaAtual.offline ? ' · [Offline]' : '');
        $('#qrAcoesTecido').classList.remove('hidden');
    } else if (roloAtual) {
        $('#fichaTitulo').textContent = roloAtual.tecidos?.nome || 'Rolo';
        $('#fichaSub').textContent = `${roloAtual.tecidos?.codigo || ''} · ${roloAtual.codigo_qr}`;
        $('#qrAcoesTecido').classList.add('hidden');
    }
}

function renderChipsRolosQr() {
    const box = $('#qrRolosChips');
    if (!box) return;
    if (!fichaAtual || !fichaAtual.rolos?.length) {
        box.innerHTML = '';
        return;
    }
    box.innerHTML = fichaAtual.rolos.map(r => {
        const sel = roloAtual && roloAtual.codigo_qr === r.codigo_qr;
        const esg = r.status === 'esgotado' || Number(r.metragem_atual) <= 0;
        return `<button type="button" class="rolo-chip-m ${sel ? 'ativo' : ''} ${esg ? 'esgotado' : ''}"
                        data-rolo-chip="${esc(r.codigo_qr)}">
          <span class="mono">${esc(r.codigo_qr)}</span>
          <strong>${fmt(r.metragem_atual)} m</strong>
        </button>`;
    }).join('');
}

$('#qrRolosChips')?.addEventListener('click', e => {
    const b = e.target.closest('[data-rolo-chip]');
    if (!b || !fichaAtual) return;
    const r = fichaAtual.rolos.find(x => x.codigo_qr === b.dataset.roloChip);
    if (r) {
        ativarRoloMobile({
            ...r,
            offline: fichaAtual.offline,
            tecidos: { nome: fichaAtual.tecido.nome, codigo: fichaAtual.tecido.codigo }
        });
    }
});

$('#qrAcoesTecido')?.addEventListener('click', e => {
    const acao = e.target.closest('[data-acao]')?.dataset.acao;
    if (!acao || !fichaAtual) return;
    if (acao === 'estoque') abrirEstoque(fichaAtual.tecido);
    else if (acao === 'local') editarLocalizacao(fichaAtual.tecido);
    else if (acao === 'imprimir') imprimirEtiquetaTecido(fichaAtual.tecido.codigo, fichaAtual.tecido.nome);
});

$('#btnNovaLeituraQr')?.addEventListener('click', () => {
    roloAtual = null;
    fichaAtual = null;
    pararCronoMobile('⏱ Pronto');
    $('#qrLancamento').classList.add('hidden');
    $('#qrLeitura').classList.remove('hidden');
    $('#codigoQr').value = '';
});

function definirModo(modo) {
    modoLancamento = ['parcial', 'sobra', 'contagem'].includes(modo) ? modo : 'parcial';
    $$('#modoLancamento .mode').forEach(b =>
        b.classList.toggle('active', b.dataset.modo === modoLancamento));

    if (modoLancamento === 'sobra') {
        $('#rotuloMetros').textContent = 'Sobra medida no rolo (m restantes)';
        $('#metrosQr').placeholder = 'Ex.: 3,5 (ou 0)';
        $('#qrAjuda').textContent = 'Informe quanto sobrou no rolo; o consumo é calculado e baixado automaticamente.';
    } else if (modoLancamento === 'contagem') {
        $('#rotuloMetros').textContent = 'Metragem física contada (m)';
        $('#metrosQr').placeholder = 'Ex.: 18,5';
        $('#qrAjuda').textContent = 'Ajusta o saldo do rolo pela contagem real e registra a diferença no histórico.';
    } else {
        $('#rotuloMetros').textContent = 'Metros cortados (baixa parcial)';
        $('#metrosQr').placeholder = 'Ex.: 4,5';
        $('#qrAjuda').textContent = 'Desconta os metros cortados do saldo do rolo e registra o tempo da baixa.';
    }

    const bloqueado = roloAtual &&
        (roloAtual.status === 'esgotado' || Number(roloAtual.metragem_atual) <= 0) &&
        modoLancamento !== 'contagem';
    $('#formLancamento').classList.toggle('hidden', !!bloqueado);

    tecladoMobile?.atualizarContexto({
        saldoAtual: roloAtual ? Number(roloAtual.metragem_atual) : 0,
        modoBaixa: modoLancamento === 'sobra' ? 'sobra' : 'parcial',
        codigoTecido: roloAtual?.tecidos?.codigo || fichaAtual?.tecido?.codigo || '',
        ultimoServidor: fichaAtual?.cortes?.ultimo_corte_m ?? null
    });
    atualizarCalculoMobile();
}

function calcularPreviaMobile() {
    if (!roloAtual) return null;
    const saldo = Number(roloAtual.metragem_atual);
    const bruto = val('#metrosQr');
    const v = numero(bruto);
    if (bruto === '' || !Number.isFinite(v) || v < 0) {
        return { saldo, valido: false, consumo: null, novoSaldo: null, diff: null, erro: null };
    }
    if (modoLancamento === 'contagem') {
        const novoSaldo = +v.toFixed(2);
        const diff = +(novoSaldo - saldo).toFixed(2);
        return { saldo, valido: true, consumo: null, novoSaldo, diff, erro: null };
    }
    if (modoLancamento === 'sobra') {
        if (v >= saldo) {
            return {
                saldo, valido: false, consumo: null, novoSaldo: null, diff: null,
                erro: `A sobra (${fmt(v)} m) deve ser menor que o saldo (${fmt(saldo)} m).`
            };
        }
        const novoSaldo = +v.toFixed(2);
        const consumo = +(saldo - novoSaldo).toFixed(2);
        return { saldo, valido: consumo > 0, consumo, novoSaldo, diff: null, erro: null };
    }
    if (v <= 0) return { saldo, valido: false, consumo: null, novoSaldo: null, diff: null, erro: null };
    if (v > saldo) {
        return {
            saldo, valido: false, consumo: +v.toFixed(2), novoSaldo: null, diff: null,
            erro: `Acima do saldo disponível (${fmt(saldo)} m).`
        };
    }
    const consumo = +v.toFixed(2);
    const novoSaldo = +(saldo - consumo).toFixed(2);
    return { saldo, valido: true, consumo, novoSaldo, diff: null, erro: null };
}

function atualizarCalculoMobile() {
    const box = $('#calculoBaixaMobile');
    const btn = $('#btnConfirmarQr');
    if (!box || !btn) return;
    const p = calcularPreviaMobile();
    if (!p) {
        box.innerHTML = '';
        btn.textContent = 'Confirmar';
        return;
    }
    if (p.erro) {
        box.innerHTML = `<div class="calc-erro-m">⚠ ${esc(p.erro)}</div>`;
        btn.textContent = 'Valor inválido';
        return;
    }
    if (modoLancamento === 'contagem') {
        const dTxt = p.diff === null ? '—' : `${p.diff > 0 ? '+' : ''}${fmt(p.diff)} m`;
        box.innerHTML = `
          <div><span>Saldo atual</span><strong>${fmt(p.saldo)} m</strong></div>
          <div><span>Diferença</span><strong>${dTxt}</strong></div>
          <div><span>Novo saldo</span><strong>${p.novoSaldo !== null ? fmt(p.novoSaldo) + ' m' : '—'}</strong></div>`;
        btn.textContent = p.valido ? 'Registrar ajuste' : 'Registrar ajuste';
        return;
    }
    const consTxt = p.consumo !== null ? `−${fmt(p.consumo)} m` : '—';
    const novoTxt = p.novoSaldo !== null ? `${fmt(p.novoSaldo)} m` : '—';
    box.innerHTML = `
      <div><span>Saldo rolo</span><strong>${fmt(p.saldo)} m</strong></div>
      <div><span>Consumo</span><strong class="neg">${consTxt}</strong></div>
      <div><span>Novo saldo</span><strong class="pos">${novoTxt}</strong></div>`;
    btn.textContent = p.valido
        ? (modoLancamento === 'sobra'
            ? `Confirmar sobra (−${fmt(p.consumo)} m)`
            : `Confirmar baixa (−${fmt(p.consumo)} m)`)
        : 'Confirmar baixa';
}

function ativarRoloMobile(roloObj) {
    roloAtual = roloObj;
    const esgotado = roloAtual.status === 'esgotado' || Number(roloAtual.metragem_atual) <= 0;

    atualizarCabecalhoTecidoQr();
    renderChipsRolosQr();

    $('#qrRoloInfo').classList.remove('hidden');
    $('#qrRoloInfo').innerHTML = `
      <div class="roll-head">
        <span class="mono roll-code">${esc(roloAtual.codigo_qr)}</span>
        <span class="pill ${esgotado ? 'critico' : 'ok'}">${esgotado ? 'ESGOTADO' : 'ATIVO'}</span>
      </div>
      <div class="roll-saldo">
        <span>Saldo no rolo</span>
        <strong>${fmt(roloAtual.metragem_atual)} m</strong>
      </div>`;

    $('#metrosQr').value = '';
    if (esgotado && modoLancamento !== 'contagem') {
        definirModo('contagem');
        toast('Rolo esgotado: modo Ajuste selecionado caso deseje corrigir.');
    } else {
        definirModo(modoLancamento === 'contagem' && !esgotado ? 'parcial' : modoLancamento);
    }

    const codTec = roloAtual.tecidos?.codigo || fichaAtual?.tecido?.codigo || '';
    const ultimoSugerido = window.TecTeclado?.obterUltimo(codTec, fichaAtual?.cortes?.ultimo_corte_m ?? null);
    if (!esgotado && modoLancamento === 'parcial' && ultimoSugerido && ultimoSugerido <= Number(roloAtual.metragem_atual)) {
        tecladoMobile?.definirValor(ultimoSugerido);
    } else {
        atualizarCalculoMobile();
    }
}

async function abrirBaixaPorCodigo(bruto, manterCrono = false) {
    const codigo = String(bruto || '').trim().toUpperCase();
    if (!codigo) { toast('Informe ou escaneie o QR do tecido.'); return; }
    if (!manterCrono || !inicioBaixaMs) iniciarCronoMobile();

    go('qr', { push: true });

    if (!ehCodigoRolo(codigo)) {
        try {
            let f;
            try {
                f = await api('/api/tecidos/qr/' + encodeURIComponent(codigo));
                setConn(true);
            } catch (e) {
                f = window.TecFila?.buscarTecidoLocal(codigo);
                if (!f) throw e;
                setConn(false);
            }
            fichaAtual = f;
            $('#qrLeitura').classList.add('hidden');
            $('#qrLancamento').classList.remove('hidden');

            const primeiroAtivo = f.rolos.find(r => r.status === 'ativo' && Number(r.metragem_atual) > 0) || f.rolos[0];
            if (primeiroAtivo) {
                ativarRoloMobile({
                    ...primeiroAtivo,
                    offline: f.offline,
                    tecidos: { nome: f.tecido.nome, codigo: f.tecido.codigo }
                });
            } else {
                roloAtual = null;
                atualizarCabecalhoTecidoQr();
                renderChipsRolosQr();
                $('#qrRoloInfo').classList.remove('hidden');
                $('#qrRoloInfo').innerHTML = '<p class="muted">Nenhum rolo cadastrado neste tecido. Toque em ＋ Estoque abaixo.</p>';
                $('#formLancamento').classList.add('hidden');
            }
        } catch (e) {
            toast('❌ ' + e.message);
        }
        return;
    }

    try {
        let r;
        try {
            r = await api('/api/rolos/' + encodeURIComponent(codigo));
            setConn(true);
        } catch (e) {
            r = window.TecFila?.buscarRoloLocal(codigo);
            if (!r) throw e;
            setConn(false);
        }
        fichaAtual = null;
        $('#qrLeitura').classList.add('hidden');
        $('#qrLancamento').classList.remove('hidden');
        ativarRoloMobile(r);
    } catch (e) {
        toast('❌ ' + e.message);
    }
}

$('#modoLancamento').addEventListener('click', e => {
    const b = e.target.closest('.mode');
    if (!b) return;
    definirModo(b.dataset.modo);
});

$('#metrosQr').addEventListener('input', atualizarCalculoMobile);
$('#metrosQr').addEventListener('keydown', e => {
    if (e.key === 'Enter') $('#btnConfirmarQr').click();
});

$('#btnConfirmarQr').addEventListener('click', () => semDuplicar($('#btnConfirmarQr'), async () => {
    if (!roloAtual) { toast('Selecione um rolo antes de confirmar.'); return; }
    const previa = calcularPreviaMobile();
    if (!previa || !previa.valido) {
        toast(previa?.erro || 'Informe um valor válido.');
        return;
    }

    const duracao_ms = pararCronoMobile('⏱ Gravando…');
    const codTec = roloAtual.tecidos?.codigo || fichaAtual?.tecido?.codigo || '';
    const nomeTec = roloAtual.tecidos?.nome || 'Tecido';
    const qrRolo = roloAtual.codigo_qr;

    try {
        if (modoLancamento === 'contagem') {
            const r = await enviarComFila('/api/movimentacoes/ajuste', {
                codigo_qr: qrRolo,
                metragem_real: previa.novoSaldo,
                duracao_ms,
                usuario: val('#usuarioQr') || localStorage.getItem(OP_KEY) || null,
                observacao: val('#obsQr') || null
            }, `Ajuste de ${fmt(previa.novoSaldo)} m · ${qrRolo}`);

            avisoDeEnvio(r, `📏 Saldo ajustado para ${fmt(previa.novoSaldo)} m.`);
        } else {
            const r = await enviarComFila('/api/movimentacoes/saida', {
                codigo_qr: qrRolo,
                modo_baixa: modoLancamento,
                ...(modoLancamento === 'sobra'
                    ? { sobra_m: previa.novoSaldo, metros: previa.consumo }
                    : { metros: previa.consumo }),
                duracao_ms,
                usuario: val('#usuarioQr') || localStorage.getItem(OP_KEY) || null,
                observacao: val('#obsQr') || null
            }, `Baixa de ${fmt(previa.consumo)} m · ${qrRolo}`);

            window.TecTeclado?.salvarUltimo(previa.consumo, codTec);

            const tempoSeg = ((r?.duracao_ms || duracao_ms || 0) / 1000).toFixed(1).replace('.', ',');
            const saldoDepois = r?.pendente ? previa.novoSaldo : Number(r.metragem_atual);
            const resumoBox = $('#resumoUltimaBaixaMobile');
            if (resumoBox) {
                resumoBox.textContent = r?.pendente
                    ? `📥 Fila offline (${tempoSeg} s) · ${nomeTec} · −${fmt(previa.consumo)} m · Saldo previsto: ${fmt(saldoDepois)} m`
                    : `✅ Baixa em ${tempoSeg} s · ${nomeTec} (${qrRolo}) · −${fmt(r.metros)} m · ${fmt(previa.saldo)} → ${fmt(saldoDepois)} m`;
                resumoBox.classList.remove('hidden');
            }
            pararCronoMobile(`⏱ ${tempoSeg} s`);
            avisoDeEnvio(r, `✅ Baixa de ${fmt(previa.consumo)} m em ${tempoSeg} s!`);
            if (r?.pendente) setConn(false);
        }

        $('#metrosQr').value = '';
        $('#obsQr').value = '';

        /* Atualiza saldo na mesma tela */
        if (fichaAtual) await abrirBaixaPorCodigo('TEC:' + fichaAtual.tecido.codigo, false);
        else await abrirBaixaPorCodigo(qrRolo, false);
        loadQrResumo();
        loadDashboard();
    } catch (e) {
        iniciarCronoMobile();
        toast('❌ ' + e.message);
    }
}));

/* ===== Inventário em Lote (Mobile) ===== */
invMobile = window.TecInventario?.montar({
    container: $('#inventarioMobile'),
    obterOperador: () => localStorage.getItem(OP_KEY) || val('#usuarioQr') || '',
    notificar: toast,
    aoConcluir: () => {
        loadDashboard();
        if (state.tab === 'historico') loadHistorico();
    }
});

/* ===== Novo tecido ===== */
function atualizarPreviewTecido() {
    const metros = numero(val('#tecMetros'));
    const qtd = Math.max(1, parseInt(val('#tecRoloQtd'), 10) || 1);
    if (!(metros > 0)) {
        $('#tecidoLotePreview').textContent = 'Sem estoque inicial: apenas o cadastro do tecido.';
        return;
    }
    $('#tecidoLotePreview').textContent = `${qtd} rolo(s) × ${fmt(metros)} m = ${fmt(metros * qtd)} m no total.`;
}

['#tecMetros', '#tecRoloQtd'].forEach(sel =>
    $(sel).addEventListener('input', atualizarPreviewTecido));
atualizarPreviewTecido();

$('#btnTecido').addEventListener('click', () => semDuplicar($('#btnTecido'), async () => {
    if (!val('#tecCodigo') || !val('#tecNome')) { toast('Informe código e nome do tecido.'); return; }
    const min = val('#tecMin');
    if (min !== '' && !(numero(min) >= 0)) { toast('Estoque mínimo inválido.'); return; }

    const metrosTecido = val('#tecMetros');
    const temMetragem = metrosTecido !== '';
    if (temMetragem && !(numero(metrosTecido) > 0)) {
        toast('Informe a metragem ou deixe o campo vazio.');
        return;
    }
    const qtdTecido = Math.max(1, parseInt(val('#tecRoloQtd'), 10) || 1);
    if (temMetragem && (qtdTecido < 1 || qtdTecido > 100)) {
        toast('Quantidade de rolos deve ser entre 1 e 100.');
        return;
    }

    try {
        const r = await api('/api/tecidos', {
            method: 'POST',
            body: {
                codigo: val('#tecCodigo'),
                nome: val('#tecNome'),
                estoque_minimo_m: min || 10,
                localizacao: val('#tecLocal'),
                ...(temMetragem ? {
                    modo: 'rolos',
                    metragem: metrosTecido,
                    quantidade: qtdTecido,
                    usuario: val('#usuarioTecido')
                } : {})
            }
        });

        const resumoTecido = r.rolos && r.rolos.length
            ? (r.quantidade === 1
                ? `✅ Tecido salvo com 1 rolo de <strong>${fmt(r.total_m)} m</strong>`
                : `✅ Tecido salvo com ${r.quantidade} rolos × ${fmt(r.metragem)} m = <strong>${fmt(r.total_m)} m</strong>`)
            : '✅ Tecido salvo sem estoque inicial.';
        await mostrarEtiquetaTecido(r.codigo, r.nome, resumoTecido);
        toast(r.rolos && r.rolos.length
            ? `✅ Tecido salvo com ${r.quantidade} rolo(s).`
            : '✅ Tecido salvo.');

        $('#tecCodigo').value = '';
        $('#tecNome').value = '';
        $('#tecLocal').value = '';
        $('#tecMetros').value = '';
        $('#tecRoloQtd').value = '1';
        atualizarPreviewTecido();
        loadDashboard();
    } catch (e) {
        toast('❌ ' + e.message);
    }
}));

$('#btnIrPainel').addEventListener('click', () => go('painel', { push: true, force: true }));

/* ===== Adicionar estoque (novos rolos ou reposição) ===== */
const estoqueOverlay = $('#estoqueOverlay');
let tecidoEstoque = null;
let modoEstoque = 'novo';

function setModoEstoque(modo) {
    modoEstoque = modo;
    $$('#modoEstoque .mode').forEach(b => b.classList.toggle('active', b.dataset.modo === modo));
    $('#blocoNovo').classList.toggle('hidden', modo !== 'novo');
    $('#blocoRolo').classList.toggle('hidden', modo !== 'rolo');
}

function atualizarPreviewEstoque() {
    const qtd = Math.max(1, parseInt(val('#estoqueQtd'), 10) || 1);
    const metros = numero(val('#estoqueMetros'));
    const total = Number.isFinite(metros) && metros > 0 ? metros * qtd : 0;
    $('#estoquePreview').textContent = total > 0
        ? `${qtd} rolo(s) × ${fmt(metros)} m = ${fmt(total)} m no total.`
        : 'Informe os metros para ver o total.';
}

async function abrirEstoque(tec) {
    tecidoEstoque = tec;
    $('#estoqueTitulo').textContent = 'Adicionar estoque';
    $('#estoqueResumo').textContent =
        `${tec.nome} · saldo ${fmt(tec.saldo_m)} m · ${tec.rolos_ativos} rolo(s) ativo(s)`;
    $('#estoqueMetros').value = '';
    $('#estoqueMetrosRolo').value = '';
    $('#estoqueQtd').value = '1';
    $('#obsEstoque').value = '';
    $('#estoqueResultado').innerHTML = '';
    $('#estoqueResultado').classList.add('hidden');
    const op = localStorage.getItem(OP_KEY);
    if (!$('#usuarioEstoque').value && op) $('#usuarioEstoque').value = op;
    setModoEstoque('novo');
    atualizarPreviewEstoque();
    $('#estoqueRolo').innerHTML = '<option value="">Carregando rolos…</option>';
    estoqueOverlay.classList.remove('hidden');

    try {
        const rolos = await api(`/api/tecidos/${tec.id}/rolos`);
        $('#estoqueRolo').innerHTML = rolos.length
            ? rolos.map(r => `<option value="${r.id}">${esc(r.codigo_qr)} · ${fmt(r.metragem_atual)} m${r.status === 'esgotado' ? ' (esgotado)' : ''}</option>`).join('')
            : '<option value="">Nenhum rolo cadastrado</option>';
    } catch {
        $('#estoqueRolo').innerHTML = '<option value="">Não foi possível carregar os rolos</option>';
    }
}

function fecharEstoque() {
    estoqueOverlay.classList.add('hidden');
    tecidoEstoque = null;
}

$('#modoEstoque').addEventListener('click', e => {
    const btn = e.target.closest('.mode');
    if (btn) setModoEstoque(btn.dataset.modo);
});
['#estoqueMetros', '#estoqueQtd'].forEach(sel =>
    $(sel).addEventListener('input', atualizarPreviewEstoque));
$('#btnFecharEstoque').addEventListener('click', fecharEstoque);
estoqueOverlay.addEventListener('click', e => {
    if (e.target === estoqueOverlay) fecharEstoque();
});

$('#btnAddEstoque').addEventListener('click', () => semDuplicar($('#btnAddEstoque'), async () => {
    if (!tecidoEstoque) return;

    const emRolo = modoEstoque === 'rolo';
    const metros = emRolo ? val('#estoqueMetrosRolo') : val('#estoqueMetros');
    if (!(numero(metros) > 0)) { toast('Informe uma metragem maior que zero.'); return; }

    const qtd = emRolo ? 1 : Math.max(1, parseInt(val('#estoqueQtd'), 10) || 1);
    if (!emRolo && (qtd < 1 || qtd > 100)) {
        toast('Quantidade de rolos deve ser entre 1 e 100.');
        return;
    }
    if (emRolo && !val('#estoqueRolo')) {
        toast('Selecione o rolo que vai receber os metros.');
        return;
    }

    try {
        const r = await api(`/api/tecidos/${tecidoEstoque.id}/metros`, {
            method: 'POST',
            body: {
                metros,
                usuario: val('#usuarioEstoque'),
                observacao: val('#obsEstoque'),
                ...(emRolo
                    ? { rolo_id: val('#estoqueRolo') }
                    : { modo: 'rolos', quantidade: qtd })
            }
        });

        if (r.modo === 'novo') {
            const nome = r.tecido.nome;
            const resumo = r.quantidade === 1
                ? `✅ 1 rolo criado com ${fmt(r.metros)} m.`
                : `✅ ${r.quantidade} rolos criados com ${fmt(r.metros)} m cada · total ${fmt(r.total_m)} m.`;
            $('#estoqueResultado').innerHTML = `
              <div class="resultado-ok">${resumo}</div>
              <p class="field-help">O QR é único por tecido. Use a etiqueta abaixo para identificar este tecido.</p>
              <div class="label-actions">
                <button type="button" id="btnImprimirEstoque">Imprimir etiqueta do tecido</button>
                <button type="button" id="btnCopiarEstoque">Copiar código do tecido</button>
              </div>`;
            $('#estoqueResultado').classList.remove('hidden');
            $('#btnImprimirEstoque').onclick = () => imprimirEtiquetaTecido(r.tecido.codigo, nome);
            $('#btnCopiarEstoque').onclick = () => copiar('TEC:' + r.tecido.codigo);
            toast(`✅ ${r.quantidade} rolo(s) criado(s) · ${fmt(r.total_m)} m no total.`);
        } else {
            $('#estoqueResultado').innerHTML = `
              <div class="resultado-ok">✅ ${fmt(r.metros)} m adicionados ao rolo
                <span class="mono">${esc(r.codigo_qr)}</span>.<br>Novo saldo: <strong>${fmt(r.metragem_atual)} m</strong>.</div>
              <div class="label-actions">
                <button type="button" id="btnImprimirEstoque">Imprimir etiqueta do tecido</button>
              </div>`;
            $('#estoqueResultado').classList.remove('hidden');
            $('#btnImprimirEstoque').onclick = () => imprimirEtiquetaTecido(r.tecido.codigo, r.tecido.nome);
            toast(`✅ Metragem somada ao rolo ${r.codigo_qr}.`);
        }

        $('#estoqueMetros').value = '';
        $('#estoqueMetrosRolo').value = '';
        $('#estoqueQtd').value = '1';
        atualizarPreviewEstoque();
        loadDashboard();
        loadQrResumo();
        if (fichaAtual && fichaAtual.tecido.codigo === r.tecido.codigo) {
            abrirBaixaPorCodigo('TEC:' + r.tecido.codigo, true);
        }
    } catch (e) {
        toast('❌ ' + e.message);
    }
}));

/* ===== Etiqueta única por tecido (QR TEC:<codigo>) ===== */
async function qrTecido(codigo) {
    const [qr] = await api('/api/qrcode', {
        method: 'POST',
        body: { textos: ['TEC:' + codigo] }
    });
    return qr;
}

function etiquetaTecidoHtml(codigo, nome, qr) {
    return `<div class="etiquetas-grid">
      <div class="etiqueta-item etiqueta-tecido">
        <img src="${qr}" alt="QR do tecido ${esc(codigo)}">
        <strong class="mono codigo">TEC:${esc(codigo)}</strong>
        <small>${esc(nome)}</small>
      </div>
    </div>`;
}

async function mostrarEtiquetaTecido(codigo, nome, resumoHtml = '') {
    $('#etiquetaTecido').classList.remove('hidden');
    $('#etiquetaTecido').innerHTML = `
      ${resumoHtml ? `<div class="lote-resumo">${resumoHtml}</div>` : ''}
      <div id="etiquetaTecidoQr" class="etiqueta compacta"><span class="muted">Gerando QR do tecido…</span></div>
      <div class="label-actions">
        <button type="button" id="btnImprimirTecido" disabled>Imprimir etiqueta</button>
        <button type="button" id="btnCopiarTecido">Copiar código</button>
      </div>`;
    $('#btnCopiarTecido').onclick = () => copiar('TEC:' + codigo);
    try {
        const qr = await qrTecido(codigo);
        $('#etiquetaTecidoQr').innerHTML = etiquetaTecidoHtml(codigo, nome, qr);
        $('#btnImprimirTecido').disabled = false;
        $('#btnImprimirTecido').onclick = () => imprimirEtiquetaTecido(codigo, nome);
    } catch (e) {
        $('#etiquetaTecidoQr').innerHTML = '<p class="ficha-vazio">Não foi possível gerar o QR do tecido.</p>';
        toast('❌ ' + e.message);
    }
}

async function imprimirEtiquetaTecido(codigo, nome) {
    try {
        const qr = await qrTecido(codigo);
        $('#printArea').innerHTML = `<div class="etiquetas-print">
          <div class="etiqueta-print etiqueta-tecido">
            <img src="${qr}" alt="QR do tecido ${esc(codigo)}">
            <strong class="mono">TEC:${esc(codigo)}</strong>
            <span>${esc(nome)}</span>
            <small>QR do tecido · TecSource · MAITE Decorações</small>
          </div>
        </div>`;
        const img = $('#printArea img');
        if (img && !img.complete) {
            await new Promise(res => { img.onload = img.onerror = res; });
        }
        window.print();
    } catch (e) { toast('❌ ' + e.message); }
}

window.addEventListener('afterprint', () => {
    $('#printArea').innerHTML = '';
});

async function copiar(texto) {
    if (!texto) return;
    try {
        await navigator.clipboard.writeText(texto);
        toast('Código copiado.');
    } catch {
        const ta = document.createElement('textarea');
        ta.value = texto;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); toast('Código copiado.'); }
        catch { toast('Não foi possível copiar o código.'); }
        ta.remove();
    }
}

/* ===== Histórico Auditável Completo ===== */
let movsCache = [];

async function loadHistorico() {
    try {
        movsCache = await api('/api/movimentacoes?limit=250');
        setConn(true);
        renderHistorico();
    } catch {
        setConn(false);
        $('#listaMov').innerHTML = '';
        $('#emptyMov').classList.remove('hidden');
        $('#emptyMov').textContent = 'Sem conexão com o servidor.';
    }
}

function filtrarMovsMobile() {
    const termo = val('#buscaMovMobile').toLowerCase();
    return movsCache.filter(m => {
        if (state.movTipo && m.tipo !== state.movTipo) return false;
        if (!termo) return true;
        const alvo = [
            m.rolos?.tecidos?.nome,
            m.rolos?.tecidos?.codigo,
            m.tecido_codigo,
            m.rolos?.codigo_qr,
            m.usuario,
            m.observacao
        ].filter(Boolean).join(' ').toLowerCase();
        return alvo.includes(termo);
    });
}

function cardMov(m) {
    const tipo = m.tipo;
    const icone = tipo === 'entrada' ? '↑' : tipo === 'saida' ? '↓' : tipo === 'estorno' ? '↩' : '±';
    const sinal = tipo === 'saida' ? '-' : (m.metros > 0 ? '+' : '');
    const classeMetros = tipo === 'saida' ? 'neg' : (m.metros > 0 ? 'pos' : '');
    const dataCompleta = new Date(m.criado_em).toLocaleString('pt-BR', {
        day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
    const cancelada = !!m.cancelada_em;
    const podeEstornar = !cancelada && tipo !== 'estorno';
    const codTec = m.rolos?.tecidos?.codigo || m.tecido_codigo || '';
    const trilha = (m.saldo_antes !== null && m.saldo_antes !== undefined && m.saldo_depois !== null && m.saldo_depois !== undefined)
        ? `<span>Saldo: <b>${fmt(m.saldo_antes)} → ${fmt(m.saldo_depois)} m</b></span>` : '';
    const dur = m.duracao_ms
        ? `<span class="hist-tempo-m">⏱ ${(m.duracao_ms / 1000).toFixed(1).replace('.', ',')} s</span>` : '';
    const modoTag = (tipo === 'saida' && m.modo_baixa && m.modo_baixa !== 'padrao')
        ? `<span class="badge modo-tag-m">${esc(m.modo_baixa.toUpperCase())}</span>` : '';

    return `<article class="mov-card ${cancelada ? 'mov-cancelada' : ''}">
      <div class="mov-icon ${esc(tipo)}" aria-hidden="true">${icone}</div>
      <div class="mov-body">
        <div class="mov-top">
          <strong>${esc(m.rolos?.tecidos?.nome ?? '—')}</strong>
          <span class="mov-metros ${classeMetros}">${sinal}${fmt(m.metros)} m</span>
        </div>
        <div class="mov-meta">
          ${codTec ? `<span class="mono">${esc(codTec)}</span>` : ''}
          <span class="mono">${esc(m.rolos?.codigo_qr ?? '')}</span>
          <span class="badge ${esc(tipo)}">${esc(tipo).toUpperCase()}</span>
          ${modoTag}
          ${cancelada ? '<span class="badge cancelada">CANCELADA</span>' : ''}
          ${dur}
        </div>
        <div class="mov-meta" style="margin-top:3px">
          <span>👤 ${esc(m.usuario) || 'Não informado'}</span>
          <span>🕒 ${esc(dataCompleta)}</span>
          ${trilha}
        </div>
        ${m.observacao ? `<div class="mov-obs-m">${esc(m.observacao)}</div>` : ''}
        ${cancelada && m.cancelada_por ? `<div class="mov-obs-m">Cancelada por ${esc(m.cancelada_por)}</div>` : ''}
        ${podeEstornar ? `<button type="button" class="btn-mini ghost mov-estorno" data-estorno="${m.id}">↩ Estornar</button>` : ''}
      </div>
    </article>`;
}

function renderHistorico() {
    const lista = filtrarMovsMobile();
    $('#listaMov').innerHTML = lista.map(cardMov).join('');
    $('#emptyMov').classList.toggle('hidden', lista.length > 0);
    if (!lista.length) $('#emptyMov').textContent = 'Nenhuma movimentação encontrada.';
}

function exportarCsvMobile() {
    const lista = filtrarMovsMobile();
    if (!lista.length) { toast('Nenhuma movimentação para exportar.'); return; }
    const cab = ['ID', 'Data_Hora', 'Tipo', 'Modo_Baixa', 'Codigo_Tecido', 'Tecido', 'Rolo_QR', 'Metros', 'Saldo_Antes_m', 'Saldo_Depois_m', 'Duracao_s', 'Responsavel', 'Observacao'];
    const escCsv = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const linhas = lista.map(m => [
        m.id,
        new Date(m.criado_em).toLocaleString('pt-BR'),
        m.tipo,
        m.modo_baixa || '',
        m.rolos?.tecidos?.codigo || m.tecido_codigo || '',
        m.rolos?.tecidos?.nome || '',
        m.rolos?.codigo_qr || '',
        m.metros,
        m.saldo_antes ?? '',
        m.saldo_depois ?? '',
        m.duracao_ms ? (m.duracao_ms / 1000).toFixed(1) : '',
        m.usuario || '',
        m.observacao || ''
    ].map(escCsv).join(';'));
    const blob = new Blob(['\uFEFF' + [cab.join(';'), ...linhas].join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tecsource_auditoria_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast(`✅ CSV exportado (${lista.length} registros).`);
}

$('#chipsMov').addEventListener('click', e => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    $$('#chipsMov .chip').forEach(c => c.classList.toggle('active', c === chip));
    state.movTipo = chip.dataset.tipo || '';
    renderHistorico();
});

$('#buscaMovMobile')?.addEventListener('input', renderHistorico);
$('#btnExportarCsvMobile')?.addEventListener('click', exportarCsvMobile);
$('#btnAtualizarHistorico').addEventListener('click', loadHistorico);

$('#listaMov').addEventListener('click', e => {
    const btn = e.target.closest('[data-estorno]');
    if (!btn) return;
    const m = movsCache.find(x => String(x.id) === btn.dataset.estorno);
    if (m) estornarMovimentacao(m);
});

/* ===== Menu do operador ===== */
function abrirSheet() { $('#sheetOverlay').classList.remove('hidden'); }
function fecharSheet() { $('#sheetOverlay').classList.add('hidden'); }

$('#avatar').addEventListener('click', abrirSheet);
$('#btnFecharSheet').addEventListener('click', fecharSheet);
$('#sheetOverlay').addEventListener('click', e => {
    if (e.target === $('#sheetOverlay')) fecharSheet();
});

document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    fecharSheet();
    fecharScanner();
    invMobile?.pararScanner();
    fecharEstoque();
    fecharAjuda();
    esconderDica();
});

/* ===== Dica de primeira visita ===== */
if (!localStorage.getItem(DICA_KEY)) $('#dicaBoasVindas').classList.remove('hidden');
$('#btnFecharDica').addEventListener('click', () => {
    localStorage.setItem(DICA_KEY, '1');
    $('#dicaBoasVindas').classList.add('hidden');
});

/* ===== PWA: instalação e service worker ===== */
let deferredPrompt = null;
const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferredPrompt = e;
    if (!standalone) $('#btnInstalar').classList.remove('hidden');
});

$('#btnInstalar').addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    try { await deferredPrompt.userChoice; } catch { /* usuário fechou */ }
    deferredPrompt = null;
    $('#btnInstalar').classList.add('hidden');
});

const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
if (isIOS && !standalone) $('#iosHint').classList.remove('hidden');
if (!window.isSecureContext) $('#insecureHint').classList.remove('hidden');
if (standalone) $('#avatar').setAttribute('title', 'Aplicativo instalado');

if ('serviceWorker' in navigator) {
    const seguro = location.protocol === 'https:' ||
        ['localhost', '127.0.0.1'].includes(location.hostname);
    if (seguro) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('./sw.js').catch(() => { /* PWA opcional */ });
        });
    }
}

/* ===== Sugestões por nome no campo de QR ===== */
ligarSugestoes('#codigoQr', '#sugestoesQr', () => abrirBaixaPorCodigo(val('#codigoQr')));

/* ===== Fila offline ===== */
window.addEventListener('tecfila:sincronizado', e => {
    toast(`📤 ${e.detail.enviados} lançamento(s) sincronizado(s).`);
    setConn(true);
    loadDashboard();
    if (state.tab === 'historico') loadHistorico();
});

/* ===== Conexão ===== */
window.addEventListener('offline', () => setConn(false));
window.addEventListener('online', () => loadDashboard());

/* ===== Inicialização ===== */
definirModo('parcial');
if (!location.hash) history.replaceState(null, '', '#painel');

const tokenInicial = window.APP_CONFIG?.obterToken ? window.APP_CONFIG.obterToken() : localStorage.getItem('token');
const usuarioInicial = window.APP_CONFIG?.obterUsuario ? window.APP_CONFIG.obterUsuario() : null;

if (tokenInicial && (usuarioInicial?.nome || localStorage.getItem(OP_KEY))) {
    $('#loginOverlay').classList.add('hidden');
    setOperador(usuarioInicial?.nome || localStorage.getItem(OP_KEY));
    go(tabFromHash());
} else {
    state.tab = tabFromHash();
    $$('.tab-item').forEach(b => b.classList.toggle('active', b.dataset.tab === state.tab));
    $$('.pane').forEach(p => p.classList.toggle('active', p.id === 'pane-' + state.tab));
}

setInterval(() => {
    const autenticado = window.APP_CONFIG?.obterToken ? window.APP_CONFIG.obterToken() : localStorage.getItem('token');
    if (autenticado && document.visibilityState === 'visible' && state.tab === 'painel') loadDashboard();
}, 30000);
