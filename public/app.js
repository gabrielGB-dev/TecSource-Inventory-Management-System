/* ============================================================
   TecSource · Interface desktop (v1.5.0)
   Regras de interface: leitura + baixa rápida unificadas na mesma
   tela, teclado numérico de uma mão, conferência de inventário em
   lote, histórico auditável completo e indicadores Antes vs. Depois.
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
    painel: 'Painel de estoque',
    cortar: 'Baixa rápida na mesa de corte',
    contagem: 'Conferência de inventário',
    cadastro: 'Novo tecido',
    historico: 'Histórico auditável'
};

const SIT_LABEL = { ok: 'OK', baixo: 'BAIXO', critico: 'CRÍTICO' };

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

function toast(msg, ms = 3600) {
    if (msg.startsWith('❌')) ms = Math.max(ms, 5000);
    const t = $('#toast');
    t.textContent = msg;
    t.className = msg.startsWith('❌') ? 'erro' : msg.startsWith('✅') ? 'ok' : '';
    t.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => t.classList.remove('show'), ms);
}

/* Executa a ação bloqueando o botão até terminar (evita duplo clique) */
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
        toast('📥 Sem conexão: lançamento guardado na fila local e será enviado automaticamente.');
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

    box.addEventListener('mousedown', e => {
        const b = e.target.closest('.sugestao');
        if (!b) return;
        e.preventDefault();
        input.value = 'TEC:' + b.dataset.codigo;
        fechar();
        aoEscolher();
    });

    input.addEventListener('keydown', e => { if (e.key === 'Escape') fechar(); });
    input.addEventListener('blur', () => setTimeout(fechar, 150));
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
            renderFicha(fichaAtual);
        }
        if (fichaCorte && fichaCorte.tecido.id === tec.id) {
            fichaCorte.tecido = { ...fichaCorte.tecido, ...r };
            renderFichaCorteInline();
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

/* ===== Autenticação JWT + Operador ===== */
const OP_KEY = 'tecsource_operador';

function setOperador(n) {
    $('#operadorNome').textContent = n;
    ['usuarioSaida', 'usuarioTecido', 'usuarioEstoque'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = n;
    });
}

function preencherDemo() {
    const demo = window.APP_CONFIG?.DEMO_LOGIN || { email: 'admin@tecsource.com', senha: '' };
    $('#loginEmail').value = demo.email || 'admin@tecsource.com';
    $('#loginSenha').value = demo.senha || '';
    if ($('#loginSenha').value) {
        toast('⚡ Acesso de demonstração preenchido. Clique em Entrar no sistema.');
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
            invDesktop?.recarregar();
            window.TecFila?.sincronizar();
        } catch (e) {
            toast('❌ ' + (e?.message || 'Falha ao autenticar.'));
        } finally {
            if (foot) foot.textContent = txtOriginal;
        }
    });
}

$('#btnEntrar').onclick = entrar;
$('#btnDemoLogin').onclick = preencherDemo;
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

$('#btnSair').onclick = () => {
    if (window.APP_CONFIG?.limparSessao) window.APP_CONFIG.limparSessao();
    else {
        localStorage.removeItem('token');
        localStorage.removeItem('usuario');
        localStorage.removeItem(OP_KEY);
    }
    location.reload();
};

/* ===== Ajuda ===== */
const helpOverlay = $('#helpOverlay');
const dicaPop = $('#dicaPop');

function abrirAjuda() { helpOverlay.classList.remove('hidden'); }
function fecharAjuda() { helpOverlay.classList.add('hidden'); }
$('#btnAjuda').onclick = abrirAjuda;
$('#btnFecharAjuda').onclick = fecharAjuda;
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
    const btn = e.target.closest('.help-dot');
    if (btn) {
        e.preventDefault();
        e.stopPropagation();
        if (dicaPop.classList.contains('hidden')) mostrarDica(btn);
        else esconderDica();
        return;
    }
    if (!e.target.closest('#dicaPop')) esconderDica();
});
window.addEventListener('scroll', esconderDica, true);
window.addEventListener('resize', esconderDica);

/* ===== Acesso pelo celular (QR) ===== */
const mobileOverlay = $('#mobileOverlay');

$('#btnMobile').onclick = async () => {
    const url = new URL('./mobile.html', location.href).href;
    $('#mobileUrl').textContent = url;
    $('#mobileQr').innerHTML = '<span class="muted">Gerando QR Code…</span>';
    const viaLocalhost = ['localhost', '127.0.0.1', '::1'].includes(location.hostname);
    $('#mobileHint').classList.toggle('hidden', !viaLocalhost);
    if (viaLocalhost) {
        $('#mobileHint').textContent = 'Você está em localhost. Para o celular abrir o QR, use o endereço IP desta máquina na rede (ex.: http://192.168.x.x:3000).';
    }
    mobileOverlay.classList.remove('hidden');
    try {
        const qr = await api('/api/qrcode/' + encodeURIComponent(url));
        $('#mobileQr').innerHTML = `<img src="${qr}" alt="QR Code para abrir a versão mobile">`;
    } catch {
        $('#mobileQr').innerHTML = '<span class="muted">Não foi possível gerar o QR Code.</span>';
    }
};

function fecharMobile() { mobileOverlay.classList.add('hidden'); }
$('#btnFecharMobile').onclick = fecharMobile;
mobileOverlay.addEventListener('click', e => {
    if (e.target === mobileOverlay) fecharMobile();
});

/* ===== Navegação ===== */
let invDesktop = null;

const CARREGADORES = {
    painel: loadDashboard,
    cortar: () => {
        loadCorteHoje();
        renderAtalhosTecidosCorte();
    },
    contagem: () => invDesktop?.recarregar(),
    historico: loadHistorico
};

function irParaTab(tab) {
    const btn = $$('.menu-item').find(b => b.dataset.tab === tab);
    if (btn) btn.click();
}

$$('.menu-item').forEach(btn => btn.onclick = () => {
    $$('.menu-item').forEach(b => b.classList.toggle('active', b === btn));
    $$('.tabpane').forEach(p => p.classList.toggle('active', p.id === 'tab-' + btn.dataset.tab));
    $('#pageTitle').textContent = TITULOS[btn.dataset.tab];
    pararScanner();
    invDesktop?.pararScanner();
    fecharFicha();
    esconderDica();
    CARREGADORES[btn.dataset.tab]?.();
});

/* ===== Relógio e conexão ===== */
function tick() {
    $('#clock').textContent = new Date().toLocaleString('pt-BR', {
        weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit'
    });
}
tick();
setInterval(tick, 10000);

function setConn(on) {
    const el = $('#connStatus');
    el.className = 'conn ' + (on ? 'ok' : 'err');
    el.innerHTML = '<span class="dot"></span>' + (on ? 'Online' : 'Offline (fila ativa)');
    if (!on) window.TecFila?.marcarOffline(true);
}

/* ===== Painel + Indicadores Antes vs. Depois ===== */
let consultaEstado = { busca: '', situacao: '', ordem: 'nome', dir: 'asc' };
let debounceBusca;
let seqDashboard = 0;
let tecidosPainel = [];

function coberturaHtml(d) {
    if (d === null || d === undefined) return '<span class="muted">—</span>';
    const cls = d <= 7 ? 'neg strong' : d <= 15 ? 'warn strong' : 'pos strong';
    return `<span class="${cls}">${fmt(d)} d</span>`;
}

function updateSetasOrdem() {
    $$('th[data-ordem]').forEach(th => {
        const ativo = th.dataset.ordem === consultaEstado.ordem;
        th.classList.toggle('sorted', ativo);
        th.querySelector('.seta').textContent = ativo ? (consultaEstado.dir === 'asc' ? '▲' : '▼') : '';
    });
}

function renderKpis(resumo) {
    const alertas = Number(resumo.total_alertas || 0);
    const criticos = Number(resumo.total_criticos || 0);
    const baixos = Number(resumo.total_baixos || 0);
    const capAlertas = alertas
        ? (criticos || baixos ? `${criticos} crítico(s) · ${baixos} baixo(s)` : 'abaixo do mínimo')
        : 'estoque em dia';

    $('#kpis').innerHTML = `
      <div class="kpi destaque">
        <div class="k-label">Estoque total</div>
        <div class="k-value">${fmt(resumo.total_m)} m</div>
        <div class="k-cap">${resumo.total_tecidos} tecido(s) · ${resumo.total_rolos} rolo(s) ativo(s)</div>
      </div>
      <div class="kpi kpi-corte">
        <div class="k-label">Cortado (30d)</div>
        <div class="k-value">${fmt(resumo.total_cortado_30d)} m</div>
        <div class="k-cap">${fmt(resumo.total_cortado_hoje)} m hoje · via QR</div>
      </div>
      <div class="kpi ${alertas ? 'alerta' : ''}">
        <div class="k-label">Alertas</div>
        <div class="k-value">${alertas}</div>
        <div class="k-cap">${capAlertas}</div>
      </div>`;
}

let alertasCache = '';

function renderAlertas(resumo) {
    const total = Number(resumo.total_alertas || 0);
    if (!total) {
        if (!alertasCache) return;
        alertasCache = '';
        $('#alertas').innerHTML = '';
        return;
    }

    const criticos = Number(resumo.total_criticos || 0);
    const baixos = Number(resumo.total_baixos || 0);
    const detalhe = [
        criticos ? `${criticos} crítico(s)` : '',
        baixos ? `${baixos} baixo(s)` : ''
    ].filter(Boolean).join(' · ');

    const html = `
      <div class="alerta-banner" role="alert">
        <span class="alerta-icon" aria-hidden="true">⚠</span>
        <div class="alerta-texto">
          <strong>${total} tecido(s) precisam de reposição</strong>
          <span>${detalhe ? detalhe + ' · ' : ''}${esc(resumo.alertas_nomes)}</span>
        </div>
        <button type="button" class="alerta-acao" data-filtrar-alerta>Ver alertas</button>
      </div>`;

    if (html === alertasCache) return;
    alertasCache = html;
    $('#alertas').innerHTML = html;
}

$('#alertas').addEventListener('click', e => {
    if (!e.target.closest('[data-filtrar-alerta]')) return;
    consultaEstado.situacao = 'alerta';
    $('#filtroSituacao').value = 'alerta';
    loadDashboard();
    $('#filtroSituacao').focus();
});

function renderTabela(itens, resumo) {
    $('#tbodyTecidos').innerHTML = itens.map(t => `<tr class="linha-tecido" data-codigo="${esc(t.codigo)}" title="Clique para abrir a ficha ou ir para a baixa rápida">
      <td><span class="tbl-name">${esc(t.nome)}</span><span class="mono muted tbl-code">${esc(t.codigo)}</span>${t.localizacao ? `<span class="tbl-local">📍 ${esc(t.localizacao)}</span>` : ''}</td>
      <td class="num"><strong>${fmt(t.saldo_m)} m</strong><span class="tbl-code muted">mín. ${fmt(t.estoque_minimo_m)} m</span></td>
      <td class="num muted">${t.rolos_ativos}</td>
      <td class="num">${fmt(t.consumo_30d)} m</td>
      <td class="num">${coberturaHtml(t.cobertura_dias)}</td>
      <td><span class="pill ${esc(t.situacao)}">${esc(SIT_LABEL[t.situacao] || t.situacao)}</span></td>
      <td class="num">
        <button type="button" class="btn-mini ghost" data-baixa="${esc(t.codigo)}" title="Ir para baixa rápida deste tecido">✂ Baixar</button>
        <button type="button" class="btn-mini" data-id="${t.id}" title="Adicionar estoque a este tecido">＋ Estoque</button>
      </td>
    </tr>`).join('');

    $('#emptyTec').classList.toggle('hidden', itens.length > 0);
    $('#qtdConsulta').textContent = `${itens.length} de ${resumo.total_tecidos} tecido(s)`;
    updateSetasOrdem();
}

async function loadIndicadores() {
    const box = $('#painelIndicadores');
    if (!box) return;
    try {
        const ind = await api('/api/indicadores');
        const tb = ind.tempo_baixa;
        const dv = ind.divergencia;
        const tempoTxt = tb.media_s !== null ? `${fmt(tb.media_s)} s` : '—';
        const econTxt = tb.economia_tempo_pct !== null
            ? `−${tb.economia_tempo_pct}% vs. anotação manual (~${tb.referencia_manual_s} s)`
            : `Referência manual: ~${tb.referencia_manual_s} s`;

        box.innerHTML = `
          <div class="ind-grid">
            <div class="ind-bloco">
              <div class="ind-label">Tempo médio por baixa (QR)</div>
              <div class="ind-big">${tempoTxt}</div>
              <div class="ind-sub pos strong">${esc(econTxt)}</div>
              <div class="ind-meta">
                ${tb.total_cronometradas} baixa(s) cronometrada(s)${tb.menor_s !== null ? ` · mais rápida: ${fmt(tb.menor_s)} s` : ''}${tb.hoje_media_s !== null ? ` · média hoje: ${fmt(tb.hoje_media_s)} s` : ''}
              </div>
            </div>

            <div class="ind-bloco">
              <div class="ind-label">Divergência de estoque (Antes → Depois)</div>
              <div class="ind-comparativo">
                <div class="ind-barra-linha">
                  <span>Antes (manual)</span>
                  <div class="ind-barra"><i class="antes" style="width:${Math.min(100, Math.max(4, dv.antes.divergencia_pct * 3))}%"></i></div>
                  <strong class="neg">${fmt(dv.antes.divergencia_pct)}% (${fmt(dv.antes.divergencia_abs_m)} m)</strong>
                </div>
                <div class="ind-barra-linha">
                  <span>Depois (TecSource)</span>
                  <div class="ind-barra"><i class="depois" style="width:${Math.min(100, Math.max(3, dv.depois.divergencia_pct * 3))}%"></i></div>
                  <strong class="pos">${fmt(dv.depois.divergencia_pct)}% (${fmt(dv.depois.divergencia_abs_m)} m)</strong>
                </div>
              </div>
              <div class="ind-meta">
                Acurácia: <b>${fmt(dv.antes.acuracia_pct)}%</b> → <b class="pos">${fmt(dv.depois.acuracia_pct)}%</b>
                ${dv.reducao_divergencia_pct !== null ? ` · redução de <b>${dv.reducao_divergencia_pct}%</b> nas divergências` : ''}
              </div>
            </div>
          </div>`;
    } catch {
        box.innerHTML = '<span class="muted">Indicadores disponíveis assim que a conexão com o servidor for restabelecida.</span>';
    }
}

async function loadDashboard() {
    const seq = ++seqDashboard;
    try {
        const q = new URLSearchParams({
            busca: consultaEstado.busca,
            situacao: consultaEstado.situacao,
            ordem: consultaEstado.ordem,
            dir: consultaEstado.dir
        });
        const { itens, resumo } = await api('/api/dashboard?' + q.toString());
        if (seq !== seqDashboard) return;
        setConn(true);
        tecidosPainel = itens;
        renderKpis(resumo);
        renderAlertas(resumo);
        renderTabela(itens, resumo);
        renderAtalhosTecidosCorte();
        loadCortesResumo();
        loadIndicadores();
        window.TecFila?.atualizarCatalogo();
    } catch {
        setConn(false);
    }
}

/* ===== Metragem cortada ===== */
function renderCorteHoje(c) {
    $('#corteHojeInfo').textContent =
        `Hoje: ${fmt(c.totais.hoje_m)} m (${c.totais.hoje_lancamentos} baixa${c.totais.hoje_lancamentos === 1 ? '' : 's'})`;
}

async function loadCortesResumo() {
    try {
        const c = await api('/api/cortes/resumo?dias=30');
        $('#corteKpis').innerHTML = `
          <div class="corte-kpi"><span>Hoje</span><strong>${fmt(c.totais.hoje_m)} m</strong><small>${c.totais.hoje_lancamentos} corte(s)</small></div>
          <div class="corte-kpi"><span>7 dias</span><strong>${fmt(c.totais.sete_dias_m)} m</strong><small>registros por QR</small></div>
          <div class="corte-kpi destaque"><span>30 dias</span><strong>${fmt(c.totais.periodo_m)} m</strong><small>${c.totais.lancamentos} corte(s)</small></div>`;

        const max = Math.max(...c.tecidos.map(t => t.total_m), 1);
        $('#corteTop').innerHTML = c.tecidos.length
            ? '<div class="corte-lista-head">Mais cortados no período</div>' + c.tecidos.slice(0, 3).map(t => `
              <div class="corte-linha">
                <div class="corte-linha-top"><span>${esc(t.nome)}</span><strong>${fmt(t.total_m)} m</strong></div>
                <div class="corte-barra"><span style="width:${Math.max(3, (t.total_m / max) * 100).toFixed(1)}%"></span></div>
              </div>`).join('')
            : '<p class="muted corte-vazio">Nenhum corte no período. Ao registrar um corte, a metragem aparece aqui automaticamente.</p>';
        renderCorteHoje(c);
    } catch {
        $('#corteTop').innerHTML = '<p class="muted corte-vazio">Não foi possível carregar a metragem cortada.</p>';
    }
}

async function loadCorteHoje() {
    try {
        const c = await api('/api/cortes/resumo?dias=7');
        renderCorteHoje(c);
    } catch {
        $('#corteHojeInfo').textContent = 'Hoje: —';
    }
}

$('#buscaTecido').addEventListener('input', e => {
    clearTimeout(debounceBusca);
    debounceBusca = setTimeout(() => {
        consultaEstado.busca = e.target.value.trim();
        loadDashboard();
    }, 300);
});

$('#filtroSituacao').addEventListener('change', e => {
    consultaEstado.situacao = e.target.value;
    loadDashboard();
});

$$('th[data-ordem]').forEach(th => th.onclick = () => {
    const o = th.dataset.ordem;
    if (consultaEstado.ordem === o) consultaEstado.dir = consultaEstado.dir === 'asc' ? 'desc' : 'asc';
    else { consultaEstado.ordem = o; consultaEstado.dir = 'asc'; }
    loadDashboard();
});

$('#tbodyTecidos').addEventListener('click', e => {
    const btnEstoque = e.target.closest('button[data-id]');
    if (btnEstoque) {
        const tec = tecidosPainel.find(t => String(t.id) === btnEstoque.dataset.id);
        if (tec) abrirEstoque(tec);
        return;
    }
    const btnBaixa = e.target.closest('button[data-baixa]');
    if (btnBaixa) {
        irParaTab('cortar');
        $('#codigoSaida').value = 'TEC:' + btnBaixa.dataset.baixa;
        buscarRolo();
        return;
    }
    const linha = e.target.closest('tr[data-codigo]');
    if (linha?.dataset.codigo) {
        abrirFichaTecido(linha.dataset.codigo, 'cortar');
    }
});

/* ===== Baixa Rápida Unificada (Leitura + Seleção Inline + Teclado Grande + Cronômetro) ===== */
let roloAtual = null;
let fichaCorte = null;
let modoBaixa = 'parcial'; /* 'parcial' | 'sobra' */
let inicioBaixaMs = null;
let cronoInterval = null;
let scanner = null;
let scannerAo = null;

const tecladoDesktop = window.TecTeclado?.montar({
    container: $('#tecladoDesktop'),
    input: $('#metrosSaida'),
    aoMudar: atualizarCalculoBaixa
});

function iniciarCronometroBaixa() {
    inicioBaixaMs = performance.now();
    clearInterval(cronoInterval);
    const pill = $('#cronoBaixa');
    const atualizar = () => {
        if (!inicioBaixaMs || !pill) return;
        const seg = ((performance.now() - inicioBaixaMs) / 1000).toFixed(1).replace('.', ',');
        pill.textContent = `⏱ ${seg} s`;
        pill.classList.add('ativo');
    };
    atualizar();
    cronoInterval = setInterval(atualizar, 200);
}

function pararCronometroBaixa(textoFinal = '⏱ Aguardando leitura') {
    clearInterval(cronoInterval);
    cronoInterval = null;
    const dur = inicioBaixaMs ? Math.max(100, Math.round(performance.now() - inicioBaixaMs)) : null;
    inicioBaixaMs = null;
    const pill = $('#cronoBaixa');
    if (pill) {
        pill.textContent = textoFinal;
        pill.classList.remove('ativo');
    }
    return dur;
}

function renderAtalhosTecidosCorte() {
    const box = $('#atalhosTecidosCorte');
    if (!box) return;
    const fonte = tecidosPainel.length
        ? tecidosPainel
        : (window.TecFila?.catalogo()?.tecidos || []);
    if (!fonte.length) {
        box.innerHTML = '';
        return;
    }
    box.innerHTML = `<span class="atalhos-label">Acesso rápido:</span>` +
        fonte.slice(0, 8).map(t => `
          <button type="button" class="chip-tecido ${t.situacao === 'critico' ? 'crit' : ''}"
                  data-atalho-tec="${esc(t.codigo)}" title="${esc(t.nome)} (${fmt(t.saldo_m)} m)">
            ${esc(t.codigo)} · ${esc(t.nome.split(' ').slice(0, 2).join(' '))}
          </button>`).join('');
}

$('#atalhosTecidosCorte')?.addEventListener('click', e => {
    const btn = e.target.closest('[data-atalho-tec]');
    if (!btn) return;
    $('#codigoSaida').value = 'TEC:' + btn.dataset.atalhoTec;
    buscarRolo();
});

async function pararScanner() {
    const s = scanner;
    scanner = null;
    scannerAo = null;
    $('#reader')?.classList.add('hidden');
    if (!s) return;
    try { await s.stop(); } catch { /* já parado */ }
    try { await s.clear(); } catch { /* sem elementos */ }
}

async function iniciarScanner(containerId, aoLer) {
    if (typeof Html5Qrcode === 'undefined') {
        toast('Câmera indisponível. Digite o código ou use um leitor USB.');
        return;
    }
    if (scanner) { await pararScanner(); return; }

    iniciarCronometroBaixa();
    $(containerId).classList.remove('hidden');
    try {
        scanner = new Html5Qrcode(containerId.slice(1));
        scannerAo = aoLer;
        await scanner.start({ facingMode: 'environment' }, { fps: 10 }, code => {
            const texto = String(code).trim().toUpperCase();
            const ao = scannerAo;
            pararScanner().then(() => ao && ao(texto));
        });
    } catch (e) {
        await pararScanner();
        toast('❌ Não foi possível acessar a câmera: ' + (e?.message || 'permissão negada.'));
    }
}

$('#btnScanner').onclick = () => iniciarScanner('#reader', codigo => {
    $('#codigoSaida').value = codigo;
    buscarRolo();
});

$('#codigoSaida').addEventListener('keydown', e => { if (e.key === 'Enter') buscarRolo(); });
$('#btnBuscarRolo').onclick = buscarRolo;

function ehCodigoRolo(codigo) {
    return /^ROL-/i.test(String(codigo).trim());
}

function definirModoBaixa(novoModo) {
    modoBaixa = novoModo === 'sobra' ? 'sobra' : 'parcial';
    $$('#modoBaixaDesktop .mode').forEach(b =>
        b.classList.toggle('active', b.dataset.modoBaixa === modoBaixa));

    const ehSobra = modoBaixa === 'sobra';
    $('#rotuloMetrosDesktop').textContent = ehSobra
        ? 'Sobra medida no rolo (m restantes)'
        : 'Metros cortados (baixa parcial)';
    $('#metrosSaida').placeholder = ehSobra ? 'Ex.: 3,5 (ou 0 se acabou)' : 'Ex.: 4,5';

    tecladoDesktop?.atualizarContexto({
        saldoAtual: roloAtual ? Number(roloAtual.metragem_atual) : 0,
        modoBaixa,
        codigoTecido: roloAtual?.tecidos?.codigo || fichaCorte?.tecido?.codigo || '',
        ultimoServidor: fichaCorte?.cortes?.ultimo_corte_m ?? null
    });
    atualizarCalculoBaixa();
}

$('#modoBaixaDesktop')?.addEventListener('click', e => {
    const b = e.target.closest('[data-modo-baixa]');
    if (!b) return;
    definirModoBaixa(b.dataset.modoBaixa);
});

$('#metrosSaida')?.addEventListener('input', atualizarCalculoBaixa);
$('#metrosSaida')?.addEventListener('keydown', e => {
    if (e.key === 'Enter') $('#btnConfirmarSaida').click();
});

function calcularPreviaBaixa() {
    if (!roloAtual) return null;
    const saldo = Number(roloAtual.metragem_atual);
    const bruto = val('#metrosSaida');
    const v = numero(bruto);
    if (bruto === '' || !Number.isFinite(v) || v < 0) {
        return { saldo, valido: false, consumo: null, novoSaldo: null, erro: null };
    }
    if (modoBaixa === 'sobra') {
        if (v >= saldo) {
            return {
                saldo, valido: false, consumo: null, novoSaldo: null,
                erro: `A sobra (${fmt(v)} m) deve ser menor que o saldo atual (${fmt(saldo)} m).`
            };
        }
        const novoSaldo = +v.toFixed(2);
        const consumo = +(saldo - novoSaldo).toFixed(2);
        return { saldo, valido: consumo > 0, consumo, novoSaldo, erro: null };
    }
    if (v <= 0) return { saldo, valido: false, consumo: null, novoSaldo: null, erro: null };
    if (v > saldo) {
        return {
            saldo, valido: false, consumo: +v.toFixed(2), novoSaldo: null,
            erro: `Acima do saldo disponível no rolo (${fmt(saldo)} m).`
        };
    }
    const consumo = +v.toFixed(2);
    const novoSaldo = +(saldo - consumo).toFixed(2);
    return { saldo, valido: true, consumo, novoSaldo, erro: null };
}

function atualizarCalculoBaixa() {
    const box = $('#calculoBaixaDesktop');
    const btn = $('#btnConfirmarSaida');
    if (!box || !btn) return;
    const p = calcularPreviaBaixa();
    if (!p) {
        box.innerHTML = '';
        btn.textContent = 'Confirmar baixa';
        return;
    }
    if (p.erro) {
        box.innerHTML = `<div class="calc-erro">⚠ ${esc(p.erro)}</div>`;
        btn.textContent = 'Valor inválido';
        return;
    }
    const consumoTxt = p.consumo !== null ? `−${fmt(p.consumo)} m` : '—';
    const novoTxt = p.novoSaldo !== null ? `${fmt(p.novoSaldo)} m` : '—';
    box.innerHTML = `
      <div class="calc-item"><span>Saldo atual</span><strong>${fmt(p.saldo)} m</strong></div>
      <div class="calc-seta">→</div>
      <div class="calc-item"><span>Consumo</span><strong class="neg">${consumoTxt}</strong></div>
      <div class="calc-seta">→</div>
      <div class="calc-item"><span>Novo saldo</span><strong class="${p.novoSaldo === 0 ? 'warn' : 'pos'}">${novoTxt}</strong></div>`;
    btn.textContent = p.valido
        ? (modoBaixa === 'sobra'
            ? `Confirmar sobra (baixar −${fmt(p.consumo)} m)`
            : `Confirmar baixa (−${fmt(p.consumo)} m)`)
        : 'Confirmar baixa';
}

function selecionarRoloInline(roloObj, manterCronometro = true) {
    if (!manterCronometro || !inicioBaixaMs) iniciarCronometroBaixa();
    roloAtual = roloObj;
    const esgotado = roloAtual.status === 'esgotado' || Number(roloAtual.metragem_atual) <= 0;

    $('#roloInfo').innerHTML = `
      <div class="rolo-info-top">
        <div>
          <strong>${esc(roloAtual.tecidos.nome)}</strong>
          <span class="mono muted"> · ${esc(roloAtual.tecidos.codigo || '')}</span>
        </div>
        <span class="pill ${esgotado ? 'critico' : 'ok'}">${esgotado ? 'ESGOTADO' : 'ATIVO'}</span>
      </div>
      <div class="rolo-info-sub">
        Rolo selecionado: <strong class="mono">${esc(roloAtual.codigo_qr)}</strong>
        · Saldo disponível: <strong>${fmt(roloAtual.metragem_atual)} m</strong>
        ${roloAtual.offline ? '<span class="badge ajuste">CATÁLOGO OFFLINE</span>' : ''}
      </div>`;

    $('#formSaida').classList.toggle('hidden', esgotado);
    $('#metrosSaida').value = '';

    const codTec = roloAtual.tecidos?.codigo || fichaCorte?.tecido?.codigo || '';
    const ultimoSugerido = window.TecTeclado?.obterUltimo(codTec, fichaCorte?.cortes?.ultimo_corte_m ?? null);

    tecladoDesktop?.atualizarContexto({
        saldoAtual: Number(roloAtual.metragem_atual),
        modoBaixa,
        codigoTecido: codTec,
        ultimoServidor: fichaCorte?.cortes?.ultimo_corte_m ?? null
    });

    /* Pré-preenche sugestão do último valor quando couber no saldo e estiver em baixa parcial */
    if (!esgotado && modoBaixa === 'parcial' && ultimoSugerido && ultimoSugerido <= Number(roloAtual.metragem_atual)) {
        tecladoDesktop?.definirValor(ultimoSugerido);
        $('#metrosSaida').select?.();
    } else {
        atualizarCalculoBaixa();
    }

    renderFichaCorteInline();
}

function renderFichaCorteInline() {
    const box = $('#corteFichaInline');
    if (!box) return;
    if (!fichaCorte) {
        box.classList.add('hidden');
        box.innerHTML = '';
        return;
    }
    const t = fichaCorte.tecido;
    box.classList.remove('hidden');
    box.innerHTML = `
      <div class="fc-head">
        <div>
          <strong>${esc(t.nome)}</strong> <span class="mono muted">${esc(t.codigo)}</span>
          ${t.localizacao ? `<div class="tbl-local">📍 ${esc(t.localizacao)}</div>` : ''}
        </div>
        <span class="pill ${esc(t.situacao)}">${esc(SIT_LABEL[t.situacao] || t.situacao)}</span>
      </div>
      <div class="fc-meta">
        Saldo total: <b>${fmt(t.saldo_m)} m</b> (mín. ${fmt(t.estoque_minimo_m)} m) · ${t.rolos_ativos} rolo(s) ativo(s)
        ${fichaCorte.offline ? ' · <span class="warn strong">Modo offline</span>' : ''}
      </div>
      <div class="fc-rolos-label">Toque para alternar o rolo:</div>
      <div class="fc-rolos">
        ${fichaCorte.rolos.length ? fichaCorte.rolos.map(r => {
            const sel = roloAtual && roloAtual.codigo_qr === r.codigo_qr;
            const esg = r.status === 'esgotado' || Number(r.metragem_atual) <= 0;
            return `<button type="button" class="fc-rolo ${sel ? 'selecionado' : ''} ${esg ? 'esgotado' : ''}"
                            data-sel-rolo="${esc(r.codigo_qr)}" ${esg ? 'disabled' : ''}>
              <span class="mono">${esc(r.codigo_qr)}</span>
              <strong>${fmt(r.metragem_atual)} m</strong>
            </button>`;
        }).join('') : '<span class="muted">Nenhum rolo cadastrado neste tecido.</span>'}
      </div>
      <div class="fc-acoes">
        <button type="button" class="btn-mini" data-fc-acao="estoque">＋ Estoque</button>
        <button type="button" class="btn-mini ghost" data-fc-acao="local">📍 Local</button>
        <button type="button" class="btn-mini ghost" data-fc-acao="etiqueta">🖨 Etiqueta</button>
      </div>`;
}

$('#corteFichaInline')?.addEventListener('click', e => {
    const btnRolo = e.target.closest('[data-sel-rolo]');
    if (btnRolo && fichaCorte) {
        const r = fichaCorte.rolos.find(x => x.codigo_qr === btnRolo.dataset.selRolo);
        if (r) {
            selecionarRoloInline({
                ...r,
                offline: fichaCorte.offline,
                tecidos: { nome: fichaCorte.tecido.nome, codigo: fichaCorte.tecido.codigo }
            }, true);
        }
        return;
    }
    const acao = e.target.closest('[data-fc-acao]')?.dataset.fcAcao;
    if (!acao || !fichaCorte) return;
    if (acao === 'estoque') abrirEstoque(fichaCorte.tecido);
    else if (acao === 'local') editarLocalizacao(fichaCorte.tecido);
    else if (acao === 'etiqueta') imprimirEtiquetaTecido(fichaCorte.tecido.codigo, fichaCorte.tecido.nome);
});

async function buscarRolo() {
    const codigo = val('#codigoSaida').toUpperCase();
    if (!codigo) { toast('Informe ou escaneie o QR do tecido.'); return; }
    if (!inicioBaixaMs) iniciarCronometroBaixa();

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
            fichaCorte = f;
            const primeiroAtivo = f.rolos.find(r => r.status === 'ativo' && Number(r.metragem_atual) > 0) || f.rolos[0];
            if (primeiroAtivo) {
                selecionarRoloInline({
                    ...primeiroAtivo,
                    offline: f.offline,
                    tecidos: { nome: f.tecido.nome, codigo: f.tecido.codigo }
                }, true);
            } else {
                roloAtual = null;
                $('#formSaida').classList.add('hidden');
                $('#roloInfo').innerHTML = `<span class="warn strong">${esc(f.tecido.nome)} não possui rolos ativos. Use ＋ Estoque para adicionar.</span>`;
                renderFichaCorteInline();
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
        fichaCorte = null;
        renderFichaCorteInline();
        selecionarRoloInline(r, true);
    } catch (e) {
        roloAtual = null;
        $('#formSaida').classList.add('hidden');
        toast('❌ ' + e.message);
    }
}

$('#btnConfirmarSaida').onclick = () => semDuplicar($('#btnConfirmarSaida'), async () => {
    if (!roloAtual) { toast('Escaneie ou selecione um rolo antes de confirmar.'); return; }
    const previa = calcularPreviaBaixa();
    if (!previa || !previa.valido) {
        toast(previa?.erro || 'Informe um valor válido no teclado numérico.');
        return;
    }

    const duracao_ms = pararCronometroBaixa('⏱ Gravando…');
    const codTec = roloAtual.tecidos?.codigo || fichaCorte?.tecido?.codigo || '';
    const nomeTec = roloAtual.tecidos?.nome || 'Tecido';
    const qrRolo = roloAtual.codigo_qr;

    const payload = {
        codigo_qr: qrRolo,
        modo_baixa: modoBaixa,
        ...(modoBaixa === 'sobra'
            ? { sobra_m: previa.novoSaldo, metros: previa.consumo }
            : { metros: previa.consumo }),
        duracao_ms,
        usuario: val('#usuarioSaida') || localStorage.getItem(OP_KEY) || null,
        observacao: val('#obsSaida') || null
    };

    try {
        const r = await enviarComFila(
            '/api/movimentacoes/saida',
            payload,
            `Baixa de ${fmt(previa.consumo)} m · ${qrRolo}`
        );

        window.TecTeclado?.salvarUltimo(previa.consumo, codTec);

        const tempoSeg = ((r?.duracao_ms || duracao_ms || 0) / 1000).toFixed(1).replace('.', ',');
        const saldoDepois = r?.pendente ? previa.novoSaldo : Number(r.metragem_atual);
        const msgResumo = r?.pendente
            ? `📥 Guardado na fila offline em ${tempoSeg} s · ${nomeTec} (${qrRolo}) · Baixa: −${fmt(previa.consumo)} m · Saldo previsto: ${fmt(saldoDepois)} m`
            : `✅ Baixa concluída em ${tempoSeg} s · ${nomeTec} (${qrRolo}) · Baixado: −${fmt(r.metros)} m · Saldo: ${fmt(previa.saldo)} m → ${fmt(saldoDepois)} m`;

        const boxResumo = $('#resumoUltimaBaixa');
        if (boxResumo) {
            boxResumo.textContent = msgResumo;
            boxResumo.classList.remove('hidden');
        }
        pararCronometroBaixa(`⏱ Última baixa: ${tempoSeg} s`);

        avisoDeEnvio(r, `✅ Baixa de ${fmt(previa.consumo)} m registrada em ${tempoSeg} s!`);
        $('#metrosSaida').value = '';
        $('#obsSaida').value = '';

        if (r?.pendente) setConn(false);

        /* Recarrega na mesma tela para mostrar o novo saldo imediatamente */
        if (fichaCorte) {
            $('#codigoSaida').value = 'TEC:' + fichaCorte.tecido.codigo;
        } else {
            $('#codigoSaida').value = qrRolo;
        }
        await buscarRolo();
        loadCorteHoje();
        loadDashboard();
    } catch (e) {
        iniciarCronometroBaixa();
        toast('❌ ' + e.message);
    }
});

/* ===== Inventário de Conferência em Lote ===== */
invDesktop = window.TecInventario?.montar({
    container: $('#inventarioDesktop'),
    obterOperador: () => localStorage.getItem(OP_KEY) || val('#usuarioSaida') || '',
    notificar: toast,
    aoConcluir: () => {
        loadDashboard();
        if ($('#tab-historico').classList.contains('active')) loadHistorico();
    }
});

/* ===== Ficha do tecido (modal ao clicar na tabela do Painel) ===== */
const modalTecido = $('#modalTecido');
let fichaAtual = null;

function fecharFicha() { modalTecido.classList.add('hidden'); }

function renderFicha(f) {
    const t = f.tecido;
    const c = f.cortes;
    $('#fichaTitulo').textContent = t.nome;
    $('#fichaSub').textContent =
        `${t.codigo} · mínimo ${fmt(t.estoque_minimo_m)} m` + (t.localizacao ? ` · 📍 ${t.localizacao}` : '');

    const rolosHtml = f.rolos.length
        ? `<div class="ficha-rolos">${f.rolos.map(r => `
            <button type="button" class="ficha-rolo ${r.status === 'esgotado' ? 'esgotado' : ''}"
                    ${r.status === 'esgotado' ? 'disabled' : ''}
                    data-rolo="${esc(r.codigo_qr)}">
              <span class="fr-code mono">${esc(r.codigo_qr)}</span>
              <span class="fr-saldo">${fmt(r.metragem_atual)} m</span>
              <span class="fr-acao">${r.status === 'esgotado' ? 'Esgotado' : '✂ Baixar'}</span>
            </button>`).join('')}</div>`
        : '<p class="ficha-vazio">Nenhum rolo cadastrado. Use ＋ Estoque para criar.</p>';

    const cortesHtml = c.ultimos.length
        ? `<div class="ficha-cortes">${c.ultimos.map(m => `
            <div class="ficha-corte">
              <span>${new Date(m.criado_em).toLocaleString('pt-BR', {
                  day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
              })}</span>
              <span class="mono muted">${esc(m.codigo_qr)}</span>
              <strong class="neg">-${fmt(m.metros)} m</strong>
            </div>`).join('')}</div>`
        : '<p class="ficha-vazio">Nenhum corte registrado ainda.</p>';

    $('#fichaCorpo').innerHTML = `
      <div class="ficha-kpis">
        <div class="ficha-kpi"><span>Metragem</span><strong>${fmt(t.saldo_m)} m</strong></div>
        <div class="ficha-kpi"><span>Rolos ativos</span><strong>${t.rolos_ativos}</strong></div>
        <div class="ficha-kpi"><span>Cortes (30d)</span><strong>${fmt(c.consumo_30d_m)} m</strong></div>
        <div class="ficha-kpi"><span>Cortado total</span><strong>${fmt(c.total_m)} m</strong></div>
      </div>
      <p class="ficha-meta">
        <span class="pill ${esc(t.situacao)}">${esc(SIT_LABEL[t.situacao] || t.situacao)}</span>
        Cobertura: ${coberturaHtml(t.cobertura_dias)}
        · ${c.total_lancamentos} corte(s) · hoje: ${fmt(c.hoje_m)} m
      </p>
      <div class="ficha-secao">
        <strong>Rolos</strong>
        <p class="ficha-ajuda">Escolha um rolo para abrir diretamente na tela de baixa rápida.</p>
        ${rolosHtml}
      </div>
      <div class="ficha-secao">
        <strong>Últimos cortes</strong>
        ${cortesHtml}
      </div>
      <div class="ficha-acoes">
        <button type="button" class="btn-primary" data-acao="estoque">＋ Estoque</button>
        <button type="button" class="btn-secondary" data-acao="local">📍 ${t.localizacao ? 'Editar localização' : 'Definir localização'}</button>
        <button type="button" class="btn-secondary" data-acao="imprimir">🖨 Etiqueta do tecido</button>
      </div>`;
}

async function abrirFichaTecido(codigo) {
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
        renderFicha(f);
        modalTecido.classList.remove('hidden');
    } catch (e) {
        toast('❌ ' + e.message);
    }
}

$('#btnFecharFicha').onclick = fecharFicha;
modalTecido.addEventListener('click', e => {
    if (e.target === modalTecido) fecharFicha();
});

$('#fichaCorpo').addEventListener('click', e => {
    const acao = e.target.closest('[data-acao]');
    if (acao) {
        if (!fichaAtual) return;
        if (acao.dataset.acao === 'estoque') {
            const tec = fichaAtual.tecido;
            fecharFicha();
            abrirEstoque(tec);
        } else if (acao.dataset.acao === 'local') {
            editarLocalizacao(fichaAtual.tecido);
        } else if (acao.dataset.acao === 'imprimir') {
            imprimirEtiquetaTecido(fichaAtual.tecido.codigo, fichaAtual.tecido.nome);
        }
        return;
    }

    const rolo = e.target.closest('[data-rolo]');
    if (!rolo || !fichaAtual) return;
    const qrEscolhido = rolo.dataset.rolo;
    const f = fichaAtual;
    fecharFicha();
    irParaTab('cortar');
    fichaCorte = f;
    $('#codigoSaida').value = 'TEC:' + f.tecido.codigo;
    const objRolo = f.rolos.find(x => x.codigo_qr === qrEscolhido);
    if (objRolo) {
        selecionarRoloInline({
            ...objRolo,
            offline: f.offline,
            tecidos: { nome: f.tecido.nome, codigo: f.tecido.codigo }
        }, false);
    }
});

/* ===== Adicionar estoque (novos rolos ou reposição) ===== */
const modalEstoque = $('#modalEstoque');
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
    $('#estoqueTitulo').textContent = 'Adicionar estoque — ' + tec.nome;
    $('#estoqueResumo').textContent =
        `Saldo atual: ${fmt(tec.saldo_m)} m · ${tec.rolos_ativos} rolo(s) ativo(s) · mínimo ${fmt(tec.estoque_minimo_m)} m`;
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
    modalEstoque.classList.remove('hidden');
    setTimeout(() => $('#estoqueMetros').focus(), 50);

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
    modalEstoque.classList.add('hidden');
    tecidoEstoque = null;
}

$('#modoEstoque').addEventListener('click', e => {
    const btn = e.target.closest('.mode');
    if (btn) setModoEstoque(btn.dataset.modo);
});
['#estoqueMetros', '#estoqueQtd'].forEach(sel =>
    $(sel).addEventListener('input', atualizarPreviewEstoque));
$('#btnFecharEstoque').onclick = fecharEstoque;
modalEstoque.addEventListener('click', e => {
    if (e.target === modalEstoque) fecharEstoque();
});

$('#btnAddEstoque').onclick = () => semDuplicar($('#btnAddEstoque'), async () => {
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
              <button type="button" class="btn-secondary" id="btnImprimirEstoque">🖨 Imprimir etiqueta do tecido</button>`;
            $('#estoqueResultado').classList.remove('hidden');
            $('#btnImprimirEstoque').onclick = () => imprimirEtiquetaTecido(r.tecido.codigo, nome);
            toast(`✅ ${r.quantidade} rolo(s) cadastrado(s) · ${fmt(r.total_m)} m no total.`);
        } else {
            $('#estoqueResultado').innerHTML = `
              <div class="resultado-ok">✅ ${fmt(r.metros)} m adicionados ao rolo
                <span class="mono">${esc(r.codigo_qr)}</span>.<br>Novo saldo: <strong>${fmt(r.metragem_atual)} m</strong>.</div>
              <button type="button" class="btn-secondary" id="btnImprimirEstoque">🖨 Imprimir etiqueta do tecido</button>`;
            $('#estoqueResultado').classList.remove('hidden');
            $('#btnImprimirEstoque').onclick = () => imprimirEtiquetaTecido(r.tecido.codigo, r.tecido.nome);
            toast(`✅ Metragem somada ao rolo ${r.codigo_qr}.`);
        }

        $('#estoqueMetros').value = '';
        $('#estoqueMetrosRolo').value = '';
        $('#estoqueQtd').value = '1';
        atualizarPreviewEstoque();
        loadDashboard();
        loadCorteHoje();
    } catch (e) { toast('❌ ' + e.message); }
});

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
        <strong class="mono">TEC:${esc(codigo)}</strong>
        <small>${esc(nome)}</small>
      </div>
    </div>`;
}

async function mostrarEtiquetaTecido(codigo, nome, resumoHtml = '') {
    $('#etiquetaTecido').classList.remove('hidden');
    $('#etiquetaTecido').innerHTML = `
      ${resumoHtml ? `<div class="lote-resumo">${resumoHtml}</div>` : ''}
      <div id="etiquetaTecidoQr" class="etiqueta compacta"><span class="muted">Gerando QR do tecido…</span></div>
      <button type="button" class="btn-secondary" id="btnImprimirTecido" disabled>🖨 Imprimir etiqueta do tecido</button>`;
    try {
        const qr = await qrTecido(codigo);
        $('#etiquetaTecidoQr').innerHTML = etiquetaTecidoHtml(codigo, nome, qr);
        const btn = $('#btnImprimirTecido');
        btn.disabled = false;
        btn.onclick = () => imprimirEtiquetaTecido(codigo, nome);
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

/* ===== Novo tecido ===== */
function atualizarPreviewTecido() {
    const metros = numero(val('#tecMetros'));
    const qtd = Math.max(1, parseInt(val('#tecRoloQtd'), 10) || 1);
    if (!(metros > 0)) {
        $('#tecLotePreview').textContent = 'Sem estoque inicial: apenas o cadastro do tecido.';
        return;
    }
    $('#tecLotePreview').textContent = `${qtd} rolo(s) × ${fmt(metros)} m = ${fmt(metros * qtd)} m no total.`;
}

['#tecMetros', '#tecRoloQtd'].forEach(sel =>
    $(sel).addEventListener('input', atualizarPreviewTecido));

$('#btnTecido').onclick = () => semDuplicar($('#btnTecido'), async () => {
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
    } catch (e) { toast('❌ ' + e.message); }
});

/* ===== Histórico Auditável Completo ===== */
let movsCache = [];

async function loadHistorico() {
    try {
        movsCache = await api('/api/movimentacoes?limit=250');
        setConn(true);
        renderHistorico();
    } catch {
        setConn(false);
        $('#tbodyMov').innerHTML = '';
        $('#emptyMov').textContent = 'Sem conexão com o servidor.';
        $('#emptyMov').classList.remove('hidden');
    }
}

function filtrarMovsAtuais() {
    const tipo = $('#filtroMov').value;
    const termo = val('#buscaMov').toLowerCase();
    return movsCache.filter(m => {
        if (tipo && m.tipo !== tipo) return false;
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

function renderHistorico() {
    const lista = filtrarMovsAtuais();
    $('#tbodyMov').innerHTML = lista.map(m => {
        const dataCompleta = new Date(m.criado_em).toLocaleString('pt-BR', {
            day: '2-digit', month: '2-digit', year: 'numeric',
            hour: '2-digit', minute: '2-digit', second: '2-digit'
        });
        const cancelada = !!m.cancelada_em;
        const sinal = m.tipo === 'saida' ? '-' : m.metros > 0 ? '+' : '';
        const classe = m.tipo === 'saida' ? 'neg' : m.metros > 0 ? 'pos' : '';
        const podeEstornar = !cancelada && m.tipo !== 'estorno';
        const acao = podeEstornar
            ? `<button type="button" class="btn-mini ghost" data-estorno="${m.id}" title="Desfazer este lançamento">↩ Estornar</button>`
            : cancelada ? '<span class="muted small">estornada</span>' : '';

        const saldoTrilha = (m.saldo_antes !== null && m.saldo_antes !== undefined && m.saldo_depois !== null && m.saldo_depois !== undefined)
            ? `<span class="mono">${fmt(m.saldo_antes)} → <b>${fmt(m.saldo_depois)} m</b></span>`
            : '<span class="muted">—</span>';

        const modoTag = (m.tipo === 'saida' && m.modo_baixa && m.modo_baixa !== 'padrao')
            ? `<span class="badge modo-tag">${esc(m.modo_baixa.toUpperCase())}</span>` : '';
        const durTag = m.duracao_ms
            ? `<span class="hist-tempo" title="Tempo entre leitura e confirmação">⏱ ${(m.duracao_ms / 1000).toFixed(1).replace('.', ',')} s</span>` : '';

        const detalhes = [];
        if (m.observacao) detalhes.push(esc(m.observacao));
        if (cancelada && m.cancelada_por) {
            const dtCanc = new Date(m.cancelada_em).toLocaleString('pt-BR', {
                day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
            });
            detalhes.push(`Cancelada por ${esc(m.cancelada_por)} em ${esc(dtCanc)}`);
        }

        const codTec = m.rolos?.tecidos?.codigo || m.tecido_codigo || '';

        return `<tr class="${cancelada ? 'linha-cancelada' : ''}">
          <td class="mono small-cell">${esc(dataCompleta)}</td>
          <td>
            <span class="badge ${esc(m.tipo)}">${esc(m.tipo).toUpperCase()}</span>
            ${modoTag}
            ${cancelada ? '<span class="badge cancelada">CANCELADA</span>' : ''}
          </td>
          <td>
            <div class="strong">${esc(m.rolos?.tecidos?.nome ?? '—')}</div>
            <div class="muted mono small">${codTec ? esc(codTec) + ' · ' : ''}${esc(m.rolos?.codigo_qr ?? '')}</div>
          </td>
          <td class="num strong ${classe}">${sinal}${fmt(m.metros)} m</td>
          <td class="num">${saldoTrilha}</td>
          <td>
            <div><strong>${esc(m.usuario) || 'Não informado'}</strong> ${durTag}</div>
            ${detalhes.length ? `<div class="muted small">${detalhes.join(' · ')}</div>` : ''}
          </td>
          <td class="num">${acao}</td>
        </tr>`;
    }).join('');
    $('#emptyMov').classList.toggle('hidden', lista.length > 0);
    if (!lista.length) $('#emptyMov').textContent = 'Nenhuma movimentação encontrada para o filtro atual.';
}

function exportarHistoricoCsv() {
    const lista = filtrarMovsAtuais();
    if (!lista.length) { toast('Nenhuma movimentação para exportar.'); return; }
    const cab = ['ID', 'Data_Hora', 'Tipo', 'Modo_Baixa', 'Codigo_Tecido', 'Tecido', 'Rolo_QR', 'Metros', 'Saldo_Antes_m', 'Saldo_Depois_m', 'Duracao_s', 'Responsavel', 'Observacao', 'Status'];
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
        m.observacao || '',
        m.cancelada_em ? `Cancelada por ${m.cancelada_por || ''}` : 'Ativa'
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

$('#filtroMov').addEventListener('change', renderHistorico);
$('#buscaMov')?.addEventListener('input', renderHistorico);
$('#btnExportarCsv')?.addEventListener('click', exportarHistoricoCsv);
$('#btnAtualizarHistorico').onclick = loadHistorico;

$('#tbodyMov').addEventListener('click', e => {
    const btn = e.target.closest('[data-estorno]');
    if (!btn) return;
    const m = movsCache.find(x => String(x.id) === btn.dataset.estorno);
    if (m) estornarMovimentacao(m);
});

/* ===== Dica de primeira visita ===== */
const DICA_KEY = 'tecsource_dica_v1_4';
if (!localStorage.getItem(DICA_KEY)) $('#dicaBoasVindas').classList.remove('hidden');
$('#btnFecharDica').onclick = () => {
    localStorage.setItem(DICA_KEY, '1');
    $('#dicaBoasVindas').classList.add('hidden');
};

/* ===== Teclado ===== */
document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    fecharMobile();
    fecharAjuda();
    fecharEstoque();
    fecharFicha();
    esconderDica();
    pararScanner();
    invDesktop?.pararScanner();
});

/* ===== Sugestões por nome no campo de QR ===== */
ligarSugestoes('#codigoSaida', '#sugestoesSaida', buscarRolo);

/* ===== Fila offline ===== */
window.addEventListener('tecfila:sincronizado', e => {
    toast(`📤 ${e.detail.enviados} lançamento(s) sincronizado(s).`);
    setConn(true);
    loadDashboard();
    if ($('#tab-historico').classList.contains('active')) loadHistorico();
});

/* ===== Inicialização ===== */
atualizarPreviewTecido();
definirModoBaixa('parcial');

const tokenInicial = window.APP_CONFIG?.obterToken ? window.APP_CONFIG.obterToken() : localStorage.getItem('token');
const usuarioInicial = window.APP_CONFIG?.obterUsuario ? window.APP_CONFIG.obterUsuario() : null;

if (tokenInicial && (usuarioInicial?.nome || localStorage.getItem(OP_KEY))) {
    $('#loginOverlay').classList.add('hidden');
    setOperador(usuarioInicial?.nome || localStorage.getItem(OP_KEY));
    loadDashboard();
}

setInterval(() => {
    const autenticado = window.APP_CONFIG?.obterToken ? window.APP_CONFIG.obterToken() : localStorage.getItem('token');
    if (autenticado) loadDashboard();
}, 30000);
