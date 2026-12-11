/* ============================================================
   TecSource · Conferência de Inventário em Lote
   ------------------------------------------------------------
   Módulo compartilhado entre desktop e mobile:
   - Leitura contínua de QR Code em lote (html5-qrcode) ou carga
     rápida de todos os rolos ativos;
   - Comparação em tempo real: Esperado (sistema) vs. Conferido
     (físico) com cálculo automático de divergência (m) e acurácia (%);
   - Conciliação transacional via POST /api/inventarios (integrado
     à TecFila para contingência offline) e histórico de sessões.
   ============================================================ */

(() => {
    'use strict';

    const ESTILO = `
    .inv-wrap { display: flex; flex-direction: column; gap: 14px; }
    .inv-card {
      background: var(--card, #fff);
      border: 1px solid var(--border, #e1eaf4);
      border-radius: var(--radius, 12px);
      padding: 16px;
      box-shadow: 0 2px 10px rgb(15 34 51 / .04);
    }
    .inv-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 10px;
      flex-wrap: wrap;
      margin-bottom: 12px;
    }
    .inv-head h3 { margin: 0; font-size: 1.05rem; color: var(--text, #17293d); }
    .inv-head p { margin: 3px 0 0; font-size: .82rem; color: var(--muted, #62748a); }
    .inv-toolbar {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 12px;
    }
    .inv-toolbar button {
      min-height: 40px;
      padding: 8px 13px;
      border-radius: 9px;
      font: inherit;
      font-size: .84rem;
      font-weight: 700;
      cursor: pointer;
    }
    .inv-btn-scan {
      background: var(--brand, #0b6fc4);
      color: #fff;
      border: 0;
    }
    .inv-btn-scan.ativo {
      background: var(--crit, #dc2626);
    }
    .inv-btn-sec {
      background: #f3f7fc;
      color: var(--text, #17293d);
      border: 1px solid var(--border, #dbe6f2);
    }
    .inv-btn-sec:hover { background: var(--brand-soft, #eaf4fd); }
    .inv-reader {
      margin: 0 auto 12px;
      max-width: 360px;
      border-radius: 12px;
      overflow: hidden;
      border: 2px solid var(--brand, #0b6fc4);
    }
    .inv-busca-row {
      display: flex;
      gap: 8px;
      margin-bottom: 12px;
      position: relative;
    }
    .inv-busca-row input {
      flex: 1;
      min-height: 40px;
      padding: 8px 12px;
      border: 1px solid var(--border, #d5e2ef);
      border-radius: 9px;
      font: inherit;
      font-size: .9rem;
    }
    .inv-kpis {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(125px, 1fr));
      gap: 8px;
      margin-bottom: 14px;
      padding: 11px;
      border-radius: 10px;
      background: #f6f9fd;
      border: 1px solid var(--border, #e1eaf4);
    }
    .inv-kpi span { display: block; font-size: .73rem; color: var(--muted, #62748a); text-transform: uppercase; letter-spacing: .3px; }
    .inv-kpi strong { display: block; font-size: 1.06rem; margin-top: 2px; color: var(--text, #17293d); }
    .inv-kpi strong.ok { color: var(--ok, #16a34a); }
    .inv-kpi strong.warn { color: var(--warn, #d97706); }
    .inv-kpi strong.crit { color: var(--crit, #dc2626); }
    .inv-lista { display: flex; flex-direction: column; gap: 8px; margin-bottom: 14px; }
    .inv-vazio {
      text-align: center;
      padding: 22px 12px;
      color: var(--muted, #62748a);
      font-size: .88rem;
      background: #f9fbfd;
      border: 1px dashed #cbd8e6;
      border-radius: 10px;
    }
    .inv-item {
      display: grid;
      grid-template-columns: minmax(150px, 1.4fr) auto minmax(150px, 1fr) auto auto;
      align-items: center;
      gap: 10px;
      padding: 10px 12px;
      border-radius: 10px;
      border: 1px solid var(--border, #e1eaf4);
      background: #fff;
      transition: border-color .15s, background .15s;
    }
    .inv-item.destaque {
      border-color: var(--brand, #0b6fc4);
      background: #f4f9ff;
    }
    .inv-item-info strong { display: block; font-size: .9rem; }
    .inv-item-info small { color: var(--muted, #62748a); font-size: .76rem; }
    .inv-esp { text-align: right; font-size: .84rem; }
    .inv-esp small { display: block; color: var(--muted, #62748a); font-size: .7rem; }
    .inv-conf-box { display: flex; align-items: center; gap: 6px; }
    .inv-conf-box input {
      width: 96px;
      min-height: 38px;
      padding: 6px 9px;
      border: 1px solid #c5d6e8;
      border-radius: 8px;
      font: inherit;
      font-weight: 700;
      text-align: right;
    }
    .inv-btn-bateu {
      min-height: 38px;
      padding: 6px 9px;
      border-radius: 8px;
      border: 1px solid #bbf7d0;
      background: #f0fdf4;
      color: #15803d;
      font: inherit;
      font-size: .76rem;
      font-weight: 700;
      cursor: pointer;
      white-space: nowrap;
    }
    .inv-btn-bateu:hover { background: #dcfce7; }
    .inv-diff {
      min-width: 96px;
      text-align: right;
      font-size: .82rem;
      font-weight: 700;
    }
    .inv-diff.ok { color: var(--ok, #16a34a); }
    .inv-diff.falta { color: var(--crit, #dc2626); }
    .inv-diff.sobra { color: var(--warn, #d97706); }
    .inv-diff.pendente { color: var(--muted, #62748a); font-weight: 500; }
    .inv-rm {
      border: 0;
      background: transparent;
      color: #94a3b8;
      font-size: 1.15rem;
      cursor: pointer;
      padding: 4px 6px;
    }
    .inv-rm:hover { color: var(--crit, #dc2626); }
    .inv-opcoes {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 10px;
      margin-bottom: 12px;
      align-items: end;
    }
    .inv-opcoes label {
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-size: .8rem;
      font-weight: 600;
      color: var(--muted, #62748a);
    }
    .inv-opcoes input[type="text"], .inv-opcoes select {
      min-height: 38px;
      padding: 7px 10px;
      border: 1px solid var(--border, #d5e2ef);
      border-radius: 8px;
      font: inherit;
      font-size: .88rem;
      color: var(--text, #17293d);
      background: #fff;
    }
    .inv-check {
      display: flex !important;
      flex-direction: row !important;
      align-items: center;
      justify-content: flex-start;
      gap: 10px !important;
      margin-bottom: 12px;
      font-size: .86rem !important;
      color: var(--text, #17293d) !important;
      cursor: pointer;
    }
    .inv-check input[type="checkbox"] {
      width: 18px !important;
      height: 18px !important;
      min-width: 18px;
      flex: 0 0 auto;
      margin: 0;
      padding: 0;
      accent-color: var(--brand, #0b6fc4);
      cursor: pointer;
    }
    .inv-submit {
      width: 100%;
      min-height: 46px;
      border: 0;
      border-radius: 10px;
      background: var(--brand, #0b6fc4);
      color: #fff;
      font: inherit;
      font-size: .95rem;
      font-weight: 700;
      cursor: pointer;
    }
    .inv-submit:disabled { opacity: .55; cursor: default; }
    .inv-hist-lista { display: flex; flex-direction: column; gap: 8px; }
    .inv-hist-item {
      padding: 10px 12px;
      border: 1px solid var(--border, #e1eaf4);
      border-radius: 10px;
      background: #fbfdff;
      font-size: .83rem;
    }
    .inv-hist-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .inv-fase {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: .68rem;
      font-weight: 800;
      text-transform: uppercase;
    }
    .inv-fase.antes { background: #fee2e2; color: #b91c1c; }
    .inv-fase.depois { background: #dcfce7; color: #15803d; }
    @media (max-width: 680px) {
      .inv-item {
        grid-template-columns: 1fr auto;
        gap: 8px;
      }
      .inv-esp { text-align: left; }
      .inv-conf-box { grid-column: 1 / -1; }
      .inv-conf-box input { flex: 1; width: auto; }
      .inv-diff { grid-column: 1 / -1; text-align: left; }
    }
    `;

    function injetarEstilo() {
        if (typeof document === 'undefined' || document.getElementById('inv-estilo')) return;
        const s = document.createElement('style');
        s.id = 'inv-estilo';
        s.textContent = ESTILO;
        document.head.appendChild(s);
    }

    const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const fmt = n => Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    const parseNum = s => {
        const t = String(s ?? '').trim();
        if (!t) return NaN;
        return Number(t.replace(/\./g, '').replace(',', '.'));
    };

    async function apiInv(caminho, { method = 'GET', body } = {}) {
        const url = window.APP_CONFIG?.resolverUrl
            ? window.APP_CONFIG.resolverUrl(caminho)
            : (window.APP_CONFIG?.API_URL ? window.APP_CONFIG.API_URL + caminho : caminho);
        const headers = window.APP_CONFIG?.headersAuth
            ? window.APP_CONFIG.headersAuth(body ? { 'Content-Type': 'application/json' } : {})
            : (body ? { 'Content-Type': 'application/json' } : {});

        const res = await fetch(url, {
            method,
            headers,
            body: body ? JSON.stringify(body) : undefined
        });
        if (res.status === 401) {
            window.APP_CONFIG?.tratar401?.();
            throw new Error('Sessão expirada. Faça login novamente.');
        }
        const j = await res.json();
        if (!j.ok) throw new Error(j.erro || 'Erro no servidor.');
        return j.data;
    }

    function montar({ container, obterOperador, notificar, aoConcluir }) {
        if (!container) return null;
        injetarEstilo();

        const uid = 'inv_' + Math.random().toString(36).slice(2, 7);
        let itens = []; /* { codigo_qr, tecido_codigo, tecido_nome, esperado_m, conferido_str } */
        let scanner = null;
        let inicioSessaoMs = null;
        const ultimasLeituras = new Map();

        const msg = t => { if (typeof notificar === 'function') notificar(t); };

        container.innerHTML = `
          <div class="inv-wrap">
            <div class="inv-card">
              <div class="inv-head">
                <div>
                  <h3>Conferência de inventário por leitura</h3>
                  <p>Compare o saldo esperado no sistema com a metragem física contada e concilie divergências em lote.</p>
                </div>
              </div>

              <div class="inv-toolbar">
                <button type="button" class="inv-btn-scan" data-inv="scan">📷 Ler QR em lote</button>
                <button type="button" class="inv-btn-sec" data-inv="todos">📋 Carregar rolos ativos</button>
                <button type="button" class="inv-btn-sec" data-inv="bateu-todos">✓ Marcar pendentes como "Bateu"</button>
                <button type="button" class="inv-btn-sec" data-inv="limpar">Limpar</button>
              </div>

              <div id="${uid}_reader" class="inv-reader hidden"></div>

              <div class="inv-busca-row">
                <input type="text" data-inv-input="busca" placeholder="Adicionar QR (TEC:TEX-001 ou ROL-…) ou código do tecido" autocapitalize="characters" autocomplete="off">
                <button type="button" class="inv-btn-sec" data-inv="add">Adicionar</button>
              </div>

              <div class="inv-kpis" data-inv-box="kpis"></div>
              <div class="inv-lista" data-inv-box="lista"></div>

              <div class="inv-opcoes">
                <label>Observação da conferência
                  <input type="text" data-inv-input="obs" placeholder="Ex.: Conferência semanal Corredor A e B">
                </label>
                <label>Referência do indicador
                  <select data-inv-input="fase">
                    <option value="depois">Operação com TecSource (Depois)</option>
                    <option value="antes">Diagnóstico Inicial / Linha de base (Antes)</option>
                  </select>
                </label>
              </div>

              <label class="inv-check">
                <input type="checkbox" data-inv-input="aplicar" checked>
                <span>Aplicar ajustes automaticamente nos rolos divergentes e gravar no histórico</span>
              </label>

              <button type="button" class="inv-submit" data-inv="salvar">Finalizar conferência</button>
            </div>

            <div class="inv-card">
              <div class="inv-head">
                <div>
                  <h3>Últimas conferências registradas</h3>
                  <p>Histórico de acurácia e divergências apuradas (Antes vs. Depois).</p>
                </div>
                <button type="button" class="inv-btn-sec" data-inv="recarregar-hist">Atualizar</button>
              </div>
              <div class="inv-hist-lista" data-inv-box="hist">
                <span class="muted">Carregando conferências…</span>
              </div>
            </div>
          </div>`;

        const readerId = `${uid}_reader`;
        const readerEl = container.querySelector(`#${readerId}`);
        const btnScan = container.querySelector('[data-inv="scan"]');
        const inputBusca = container.querySelector('[data-inv-input="busca"]');
        const inputObs = container.querySelector('[data-inv-input="obs"]');
        const selectFase = container.querySelector('[data-inv-input="fase"]');
        const checkAplicar = container.querySelector('[data-inv-input="aplicar"]');
        const btnSalvar = container.querySelector('[data-inv="salvar"]');
        const kpisEl = container.querySelector('[data-inv-box="kpis"]');
        const listaEl = container.querySelector('[data-inv-box="lista"]');
        const histEl = container.querySelector('[data-inv-box="hist"]');

        function iniciarCronometroSePreciso() {
            if (!inicioSessaoMs) inicioSessaoMs = performance.now();
        }

        function calcularResumo() {
            let conferidos = 0;
            let espTotal = 0;
            let confTotal = 0;
            let divAbs = 0;
            let divergentes = 0;

            for (const it of itens) {
                const c = parseNum(it.conferido_str);
                if (!Number.isFinite(c) || c < 0) continue;
                conferidos++;
                const esp = Number(it.esperado_m);
                const diff = +(c - esp).toFixed(2);
                espTotal += esp;
                confTotal += c;
                divAbs += Math.abs(diff);
                if (diff !== 0) divergentes++;
            }
            const acuracia = espTotal > 0
                ? Math.max(0, Math.min(100, +((1 - divAbs / espTotal) * 100).toFixed(2)))
                : (conferidos > 0 && divAbs === 0 ? 100 : null);

            return {
                total: itens.length,
                conferidos,
                espTotal: +espTotal.toFixed(2),
                confTotal: +confTotal.toFixed(2),
                divAbs: +divAbs.toFixed(2),
                divergentes,
                acuracia
            };
        }

        function renderKpis() {
            const r = calcularResumo();
            const clsAc = r.acuracia === null ? '' : (r.acuracia >= 98 ? 'ok' : r.acuracia >= 90 ? 'warn' : 'crit');
            kpisEl.innerHTML = `
              <div class="inv-kpi"><span>Rolos conferidos</span><strong>${r.conferidos} / ${r.total}</strong></div>
              <div class="inv-kpi"><span>Esperado</span><strong>${fmt(r.espTotal)} m</strong></div>
              <div class="inv-kpi"><span>Conferido</span><strong>${fmt(r.confTotal)} m</strong></div>
              <div class="inv-kpi"><span>Divergência abs.</span><strong class="${r.divAbs > 0 ? 'warn' : 'ok'}">${fmt(r.divAbs)} m (${r.divergentes})</strong></div>
              <div class="inv-kpi"><span>Acurácia</span><strong class="${clsAc}">${r.acuracia === null ? '—' : fmt(r.acuracia) + '%'}</strong></div>`;
            btnSalvar.disabled = r.conferidos === 0;
            btnSalvar.textContent = r.conferidos > 0
                ? `Finalizar conferência (${r.conferidos} rolo${r.conferidos > 1 ? 's' : ''})`
                : 'Informe ao menos 1 metragem conferida';
        }

        function textoDiff(it) {
            const c = parseNum(it.conferido_str);
            if (!Number.isFinite(c) || c < 0) return { cls: 'pendente', txt: 'Aguardando' };
            const diff = +(c - Number(it.esperado_m)).toFixed(2);
            if (diff === 0) return { cls: 'ok', txt: '0 m · BATEU' };
            if (diff < 0) return { cls: 'falta', txt: `${fmt(diff)} m · FALTA` };
            return { cls: 'sobra', txt: `+${fmt(diff)} m · SOBRA` };
        }

        function renderLista(codigoDestaque = '') {
            if (!itens.length) {
                listaEl.innerHTML = `<div class="inv-vazio">
                  Nenhum rolo na sessão ainda.<br>
                  Toque em <b>📷 Ler QR em lote</b> para escanear as etiquetas ou em <b>📋 Carregar rolos ativos</b> para conferir o estoque inteiro.
                </div>`;
                renderKpis();
                return;
            }
            listaEl.innerHTML = itens.map(it => {
                const d = textoDiff(it);
                const dest = codigoDestaque && it.codigo_qr === codigoDestaque ? 'destaque' : '';
                return `<div class="inv-item ${dest}" data-qr="${esc(it.codigo_qr)}">
                  <div class="inv-item-info">
                    <strong>${esc(it.tecido_nome)}</strong>
                    <small>${esc(it.tecido_codigo)} · ${esc(it.codigo_qr)}</small>
                  </div>
                  <div class="inv-esp">
                    <small>Esperado</small>
                    <strong>${fmt(it.esperado_m)} m</strong>
                  </div>
                  <div class="inv-conf-box">
                    <input type="text" inputmode="decimal" placeholder="Contado (m)"
                           value="${esc(it.conferido_str)}" data-inv-conf="${esc(it.codigo_qr)}"
                           aria-label="Metragem conferida para ${esc(it.codigo_qr)}">
                    <button type="button" class="inv-btn-bateu" data-inv-bateu="${esc(it.codigo_qr)}" title="Confirmar saldo exato">✓ Bateu</button>
                  </div>
                  <div class="inv-diff ${d.cls}" data-inv-diff="${esc(it.codigo_qr)}">${esc(d.txt)}</div>
                  <button type="button" class="inv-rm" data-inv-rm="${esc(it.codigo_qr)}" aria-label="Remover da lista">×</button>
                </div>`;
            }).join('');
            renderKpis();
        }

        function adicionarRoloObj(r, focar = true) {
            iniciarCronometroSePreciso();
            const qr = String(r.codigo_qr).toUpperCase();
            const existente = itens.find(x => x.codigo_qr === qr);
            if (!existente) {
                itens.unshift({
                    codigo_qr: qr,
                    tecido_codigo: r.tecido_codigo || r.tecidos?.codigo || '—',
                    tecido_nome: r.tecido_nome || r.tecidos?.nome || 'Tecido',
                    esperado_m: Number(r.metragem_atual),
                    conferido_str: ''
                });
            }
            renderLista(qr);
            if (focar) {
                const inp = listaEl.querySelector(`[data-inv-conf="${CSS.escape(qr)}"]`);
                if (inp) inp.focus();
            }
        }

        async function adicionarPorCodigo(bruto) {
            const c = String(bruto || '').trim().toUpperCase();
            if (!c) { msg('Informe ou escaneie o código do tecido ou rolo.'); return; }

            try {
                if (/^ROL-/i.test(c)) {
                    let rolo;
                    try {
                        rolo = await apiInv('/api/rolos/' + encodeURIComponent(c));
                    } catch (e) {
                        rolo = window.TecFila?.buscarRoloLocal(c);
                        if (!rolo) throw e;
                    }
                    adicionarRoloObj(rolo);
                    msg(`✓ Rolo ${rolo.codigo_qr} adicionado (${fmt(rolo.metragem_atual)} m esperados).`);
                } else {
                    let ficha;
                    try {
                        ficha = await apiInv('/api/tecidos/qr/' + encodeURIComponent(c));
                    } catch (e) {
                        ficha = window.TecFila?.buscarTecidoLocal(c);
                        if (!ficha) throw e;
                    }
                    const rolosAtivos = ficha.rolos.filter(r => r.status === 'ativo');
                    const alvo = rolosAtivos.length ? rolosAtivos : ficha.rolos;
                    if (!alvo.length) {
                        msg(`⚠ ${ficha.tecido.nome} não possui rolos cadastrados.`);
                        return;
                    }
                    alvo.forEach((r, idx) => adicionarRoloObj({
                        ...r,
                        tecido_codigo: ficha.tecido.codigo,
                        tecido_nome: ficha.tecido.nome
                    }, idx === 0));
                    msg(`✓ ${ficha.tecido.nome}: ${alvo.length} rolo(s) na conferência.`);
                }
                inputBusca.value = '';
            } catch (e) {
                msg('❌ ' + (e?.message || 'Código não encontrado.'));
            }
        }

        async function carregarTodosAtivos() {
            try {
                let cat = null;
                try {
                    cat = await apiInv('/api/catalogo-offline');
                } catch {
                    cat = window.TecFila?.catalogo();
                }
                if (!cat || !cat.rolos?.length) {
                    msg('Nenhum rolo encontrado para carregar.');
                    return;
                }
                iniciarCronometroSePreciso();
                const ativos = cat.rolos.filter(r => r.status === 'ativo');
                let novos = 0;
                for (const r of ativos) {
                    const qr = String(r.codigo_qr).toUpperCase();
                    if (!itens.some(x => x.codigo_qr === qr)) {
                        itens.push({
                            codigo_qr: qr,
                            tecido_codigo: r.tecido_codigo,
                            tecido_nome: r.tecido_nome,
                            esperado_m: Number(r.metragem_atual),
                            conferido_str: ''
                        });
                        novos++;
                    }
                }
                renderLista();
                msg(`📋 ${ativos.length} rolo(s) ativo(s) prontos para conferência (${novos} adicionado(s)).`);
            } catch (e) {
                msg('❌ ' + (e?.message || 'Erro ao carregar rolos.'));
            }
        }

        async function pararScanner() {
            const s = scanner;
            scanner = null;
            readerEl.classList.add('hidden');
            btnScan.classList.remove('ativo');
            btnScan.textContent = '📷 Ler QR em lote';
            if (!s) return;
            try { await s.stop(); } catch { /* já parado */ }
            try { await s.clear(); } catch { /* limpo */ }
        }

        async function alternarScanner() {
            if (scanner) {
                await pararScanner();
                return;
            }
            if (typeof Html5Qrcode === 'undefined') {
                msg('Câmera indisponível. Use o campo de busca ou "Carregar rolos ativos".');
                return;
            }
            readerEl.classList.remove('hidden');
            btnScan.classList.add('ativo');
            btnScan.textContent = '⏹ Encerrar câmera';
            try {
                scanner = new Html5Qrcode(readerId);
                await scanner.start({ facingMode: 'environment' }, { fps: 10, qrbox: { width: 220, height: 220 } }, texto => {
                    const cod = String(texto || '').trim().toUpperCase();
                    if (!cod) return;
                    const agora = Date.now();
                    if (agora - (ultimasLeituras.get(cod) || 0) < 2000) return;
                    ultimasLeituras.set(cod, agora);
                    adicionarPorCodigo(cod);
                });
            } catch (e) {
                await pararScanner();
                msg('❌ Não foi possível acessar a câmera: ' + (e?.message || 'permissão negada.'));
            }
        }

        async function carregarHistoricoInv() {
            if (window.APP_CONFIG?.obterToken && !window.APP_CONFIG.obterToken()) {
                histEl.innerHTML = '<span class="muted">Entre no sistema para consultar as conferências registradas.</span>';
                return;
            }
            try {
                const lista = (await apiInv('/api/inventarios?limit=10')) || [];
                if (!lista.length) {
                    histEl.innerHTML = '<span class="muted">Nenhuma conferência registrada ainda.</span>';
                    return;
                }
                histEl.innerHTML = lista.map(inv => {
                    const dt = inv.criado_em
                        ? new Date(inv.criado_em).toLocaleString('pt-BR', {
                            day: '2-digit', month: '2-digit', year: 'numeric',
                            hour: '2-digit', minute: '2-digit'
                        })
                        : '—';
                    const durTxt = inv.duracao_ms ? ` · ⏱ ${(inv.duracao_ms / 1000).toFixed(0)} s` : '';
                    return `<div class="inv-hist-item">
                      <div class="inv-hist-top">
                        <div>
                          <span class="inv-fase ${esc(inv.fase)}">${inv.fase === 'antes' ? 'Antes (Linha de base)' : 'Depois (TecSource)'}</span>
                          <strong>Acurácia: ${fmt(inv.acuracia_pct)}%</strong>
                          <span class="muted">· Divergência: ${fmt(inv.divergencia_abs_m)} m (${inv.itens_divergentes}/${inv.total_itens} rolos)</span>
                        </div>
                        <span class="muted">${esc(dt)}${esc(durTxt)}</span>
                      </div>
                      <div class="muted" style="margin-top:4px">
                        Esperado: ${fmt(inv.esperado_total_m)} m → Conferido: ${fmt(inv.conferido_total_m)} m
                        · Resp.: ${esc(inv.usuario || '—')}
                        ${inv.observacao ? ' · ' + esc(inv.observacao) : ''}
                      </div>
                    </div>`;
                }).join('');
            } catch {
                histEl.innerHTML = '<span class="muted">Histórico indisponível sem conexão com o servidor.</span>';
            }
        }

        async function finalizarConferencia() {
            const validos = itens.filter(it => {
                const c = parseNum(it.conferido_str);
                return Number.isFinite(c) && c >= 0;
            });
            if (!validos.length) {
                msg('Informe a metragem conferida de ao menos um rolo.');
                return;
            }
            btnSalvar.disabled = true;
            try {
                await pararScanner();
                const duracao_ms = inicioSessaoMs ? Math.round(performance.now() - inicioSessaoMs) : null;
                const payload = {
                    fase: selectFase.value,
                    aplicar_ajustes: checkAplicar.checked,
                    usuario: typeof obterOperador === 'function' ? obterOperador() : null,
                    observacao: inputObs.value.trim() || null,
                    duracao_ms,
                    itens: validos.map(it => ({
                        codigo_qr: it.codigo_qr,
                        conferido_m: parseNum(it.conferido_str)
                    }))
                };
                const rotulo = `Inventário (${validos.length} rolos)`;
                const resp = window.TecFila
                    ? await window.TecFila.enviar('/api/inventarios', payload, { rotulo })
                    : await apiInv('/api/inventarios', { method: 'POST', body: payload });

                if (resp && resp.pendente) {
                    msg('📥 Sem conexão: conferência guardada na fila local e será sincronizada automaticamente.');
                } else {
                    msg(`✅ Conferência concluída! Acurácia: ${fmt(resp.acuracia_pct)}% · Divergência: ${fmt(resp.divergencia_abs_m)} m.`);
                }
                itens = [];
                inicioSessaoMs = null;
                inputObs.value = '';
                renderLista();
                carregarHistoricoInv();
                if (typeof aoConcluir === 'function') aoConcluir(resp);
            } catch (e) {
                msg('❌ ' + (e?.message || 'Erro ao gravar conferência.'));
            } finally {
                renderKpis();
            }
        }

        /* Eventos */
        container.addEventListener('click', e => {
            const acao = e.target.closest('[data-inv]')?.dataset.inv;
            if (acao === 'scan') alternarScanner();
            else if (acao === 'todos') carregarTodosAtivos();
            else if (acao === 'add') adicionarPorCodigo(inputBusca.value);
            else if (acao === 'bateu-todos') {
                if (!itens.length) { msg('Carregue ou escaneie rolos primeiro.'); return; }
                itens.forEach(it => {
                    if (String(it.conferido_str).trim() === '') {
                        it.conferido_str = String(it.esperado_m).replace('.', ',');
                    }
                });
                renderLista();
            } else if (acao === 'limpar') {
                itens = [];
                inicioSessaoMs = null;
                renderLista();
            } else if (acao === 'salvar') finalizarConferencia();
            else if (acao === 'recarregar-hist') carregarHistoricoInv();

            const btnBateu = e.target.closest('[data-inv-bateu]');
            if (btnBateu) {
                const qr = btnBateu.dataset.invBateu;
                const it = itens.find(x => x.codigo_qr === qr);
                if (it) {
                    it.conferido_str = String(it.esperado_m).replace('.', ',');
                    renderLista();
                }
            }

            const btnRm = e.target.closest('[data-inv-rm]');
            if (btnRm) {
                const qr = btnRm.dataset.invRm;
                itens = itens.filter(x => x.codigo_qr !== qr);
                renderLista();
            }
        });

        listaEl.addEventListener('input', e => {
            const inp = e.target.closest('[data-inv-conf]');
            if (!inp) return;
            const qr = inp.dataset.invConf;
            const it = itens.find(x => x.codigo_qr === qr);
            if (!it) return;
            it.conferido_str = inp.value;
            const diffEl = listaEl.querySelector(`[data-inv-diff="${CSS.escape(qr)}"]`);
            if (diffEl) {
                const d = textoDiff(it);
                diffEl.className = `inv-diff ${d.cls}`;
                diffEl.textContent = d.txt;
            }
            renderKpis();
        });

        inputBusca.addEventListener('keydown', e => {
            if (e.key === 'Enter') adicionarPorCodigo(inputBusca.value);
        });

        renderLista();
        carregarHistoricoInv();

        return {
            pararScanner,
            recarregar: carregarHistoricoInv,
            adicionarPorCodigo
        };
    }

    window.TecInventario = { montar };
})();
