/* ============================================================
   TecSource · Fila offline + Catálogo local de contingência
   ------------------------------------------------------------
   Guarda cortes, contagens e conferências feitos sem conexão no
   próprio aparelho (localStorage) e reenvia em ordem quando a
   rede volta. Também mantém um snapshot local de tecidos e rolos
   para que a leitura do QR Code e a baixa rápida funcionem mesmo
   se a internet cair ANTES da leitura.

   Exposto como window.TecFila:
     TecFila.enviar(url, corpo, { rotulo })  → Promise
     TecFila.pendentes()                     → lista atual
     TecFila.sincronizar()                   → reenvia a fila
     TecFila.descartar()                     → limpa a fila
     TecFila.aoMudar(fn)                     → observa mudanças
     TecFila.atualizarCatalogo()             → sincroniza snapshot local
     TecFila.catalogo()                      → snapshot ajustado pela fila
     TecFila.buscarTecidoLocal(codigo)       → ficha offline do tecido
     TecFila.buscarRoloLocal(codigoQr)       → rolo offline
     TecFila.sugerirTecidosLocal(termo)      → busca offline por nome/código
   ============================================================ */

(() => {
    'use strict';

    const CHAVE = 'tecsource_fila_v1';
    const CHAVE_CAT = 'tecsource_catalogo_v1';
    const MAX_ITENS = 200;
    const TIMEOUT_MS = 15000;

    let memoria = null; /* fallback quando o localStorage está bloqueado */
    let memoriaCat = null;
    let sincronizando = false;
    let redeCairDetectada = false;
    let mostrarDetalhes = false;
    let observadores = [];

    const urlApi = caminho => window.APP_CONFIG?.resolverUrl
        ? window.APP_CONFIG.resolverUrl(caminho)
        : (window.APP_CONFIG?.API_URL && String(caminho).startsWith('/')
            ? window.APP_CONFIG.API_URL + caminho
            : caminho);

    const headersApi = (extras = {}) => window.APP_CONFIG?.headersAuth
        ? window.APP_CONFIG.headersAuth(extras)
        : extras;

    const ehRota = (u, sufixo) => String(u || '').endsWith(sufixo);

    /* ---------- persistência da fila ---------- */

    function ler() {
        if (memoria) return memoria;
        try {
            const bruto = localStorage.getItem(CHAVE);
            const lista = bruto ? JSON.parse(bruto) : [];
            return Array.isArray(lista) ? lista : [];
        } catch {
            memoria = [];
            return memoria;
        }
    }

    function gravar(lista) {
        if (memoria) {
            memoria = lista;
            return;
        }
        try {
            localStorage.setItem(CHAVE, JSON.stringify(lista));
        } catch {
            memoria = lista;
        }
    }

    /* ---------- catálogo offline ---------- */

    function lerCatalogoBruto() {
        if (memoriaCat) return memoriaCat;
        try {
            const bruto = localStorage.getItem(CHAVE_CAT);
            const obj = bruto ? JSON.parse(bruto) : null;
            return (obj && Array.isArray(obj.tecidos) && Array.isArray(obj.rolos)) ? obj : null;
        } catch {
            return null;
        }
    }

    function gravarCatalogoBruto(obj) {
        memoriaCat = obj;
        try {
            localStorage.setItem(CHAVE_CAT, JSON.stringify(obj));
        } catch {
            /* mantém apenas em memória nesta sessão */
        }
    }

    async function atualizarCatalogo() {
        if (navigator.onLine === false) return lerCatalogoBruto();
        if (window.APP_CONFIG?.obterToken && !window.APP_CONFIG.obterToken()) return lerCatalogoBruto();
        try {
            const res = await fetch(urlApi('/api/catalogo-offline'), {
                cache: 'no-store',
                headers: headersApi()
            });
            if (res.status === 401) {
                window.APP_CONFIG?.tratar401?.();
                return lerCatalogoBruto();
            }
            const j = await res.json();
            if (j && j.ok && j.data) {
                redeCairDetectada = false;
                gravarCatalogoBruto(j.data);
                return j.data;
            }
        } catch {
            /* silencioso: usa último catálogo salvo */
        }
        return lerCatalogoBruto();
    }

    function numLocal(v) {
        if (v === '' || v === null || v === undefined) return NaN;
        if (typeof v === 'number') return v;
        return Number(String(v).trim().replace(',', '.'));
    }

    /* Retorna cópia do catálogo já descontando baixas/ajustes pendentes na fila local */
    function catalogo() {
        const base = lerCatalogoBruto();
        if (!base) return null;
        const tecidos = base.tecidos.map(t => ({ ...t }));
        const rolos = base.rolos.map(r => ({ ...r }));
        const porQr = new Map(rolos.map(r => [String(r.codigo_qr).toUpperCase(), r]));

        for (const item of ler()) {
            const b = item?.corpo || {};
            if (ehRota(item.url, '/api/movimentacoes/saida') && b.codigo_qr) {
                const r = porQr.get(String(b.codigo_qr).toUpperCase());
                if (!r) continue;
                const atual = Number(r.metragem_atual);
                let novo = atual;
                if (b.modo_baixa === 'sobra') {
                    const s = numLocal(b.sobra_m);
                    if (Number.isFinite(s) && s >= 0 && s < atual) novo = +s.toFixed(2);
                } else if (b.modo_baixa === 'total') {
                    novo = 0;
                } else {
                    const m = numLocal(b.metros);
                    if (Number.isFinite(m) && m > 0) novo = Math.max(0, +(atual - m).toFixed(2));
                }
                r.metragem_atual = novo;
                r.status = novo <= 0 ? 'esgotado' : 'ativo';
            } else if (ehRota(item.url, '/api/movimentacoes/ajuste') && b.codigo_qr) {
                const r = porQr.get(String(b.codigo_qr).toUpperCase());
                const real = numLocal(b.metragem_real);
                if (r && Number.isFinite(real) && real >= 0) {
                    r.metragem_atual = +real.toFixed(2);
                    r.status = r.metragem_atual <= 0 ? 'esgotado' : 'ativo';
                }
            }
        }

        /* Recalcula saldo consolidado dos tecidos a partir dos rolos ajustados */
        for (const t of tecidos) {
            const doTecido = rolos.filter(r => r.tecido_id === t.id && r.status === 'ativo');
            t.saldo_m = +doTecido.reduce((acc, r) => acc + Number(r.metragem_atual), 0).toFixed(2);
            t.rolos_ativos = doTecido.filter(r => Number(r.metragem_atual) > 0).length;
            t.situacao = t.saldo_m <= 0 ? 'critico' : (t.saldo_m < Number(t.estoque_minimo_m) ? 'baixo' : 'ok');
        }

        return { atualizado_em: base.atualizado_em, tecidos, rolos };
    }

    function buscarTecidoLocal(codigoBruto) {
        const cat = catalogo();
        if (!cat) return null;
        const limpo = String(codigoBruto || '').trim().replace(/^TEC:/i, '').toUpperCase();
        if (!limpo) return null;
        const tecido = cat.tecidos.find(t => String(t.codigo).toUpperCase() === limpo);
        if (!tecido) return null;
        const rolos = cat.rolos.filter(r => r.tecido_id === tecido.id);
        return {
            offline: true,
            tecido,
            rolos,
            cortes: {
                total_m: Number(tecido.cortado_total_m || 0),
                total_lancamentos: 0,
                consumo_30d_m: Number(tecido.consumo_30d || 0),
                hoje_m: 0,
                ultimo_corte_m: null,
                ultimos: []
            }
        };
    }

    function buscarRoloLocal(codigoQr) {
        const cat = catalogo();
        if (!cat) return null;
        const qr = String(codigoQr || '').trim().toUpperCase();
        const r = cat.rolos.find(x => String(x.codigo_qr).toUpperCase() === qr);
        if (!r) return null;
        return {
            ...r,
            offline: true,
            tecidos: { nome: r.tecido_nome, codigo: r.tecido_codigo }
        };
    }

    function sugerirTecidosLocal(termo) {
        const cat = catalogo();
        if (!cat) return [];
        const q = String(termo || '').trim().toLowerCase();
        if (!q) return cat.tecidos.slice(0, 8);
        return cat.tecidos.filter(t =>
            String(t.nome || '').toLowerCase().includes(q) ||
            String(t.codigo || '').toLowerCase().includes(q) ||
            String(t.localizacao || '').toLowerCase().includes(q)
        ).slice(0, 6);
    }

    function novaChave() {
        try {
            if (window.crypto?.randomUUID) return crypto.randomUUID();
            const b = new Uint8Array(16);
            if (window.crypto?.getRandomValues) crypto.getRandomValues(b);
            else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
            b[6] = (b[6] & 15) | 64;
            b[8] = (b[8] & 63) | 128;
            const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
            return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
        } catch {
            return 'off-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
        }
    }

    /* ---------- estado ---------- */

    function estado() {
        const lista = ler();
        const cat = lerCatalogoBruto();
        return {
            pendentes: lista.length,
            erro: lista.length && lista[0].erro ? lista[0].erro : null,
            online: navigator.onLine !== false && !redeCairDetectada,
            sincronizando,
            catalogoPronto: Boolean(cat && cat.tecidos?.length)
        };
    }

    function avisar() {
        const e = estado();
        observadores.forEach(fn => {
            try { fn(e); } catch { /* observador com erro não derruba a fila */ }
        });
        window.dispatchEvent(new CustomEvent('tecfila:mudou', { detail: e }));
        desenhar();
    }

    /* ---------- envio ---------- */

    async function postar(item) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
        try {
            const res = await fetch(urlApi(item.url), {
                method: 'POST',
                headers: headersApi({ 'Content-Type': 'application/json' }),
                body: JSON.stringify(item.corpo),
                signal: ctrl.signal
            });
            if (res.status === 401) {
                window.APP_CONFIG?.tratar401?.();
                const erro401 = new Error('Sessão expirada. Faça login novamente para sincronizar.');
                erro401.servidor = true;
                throw erro401;
            }
            let j;
            try {
                j = await res.json();
            } catch {
                const erro = new Error(`Resposta inválida do servidor (HTTP ${res.status}).`);
                erro.servidor = true;
                throw erro;
            }
            if (!j.ok) {
                const erro = new Error(j.erro || 'Erro no servidor.');
                erro.servidor = true;
                throw erro;
            }
            redeCairDetectada = false;
            return j.data;
        } finally {
            clearTimeout(timer);
        }
    }

    function guardar(item) {
        const lista = ler();
        if (lista.length >= MAX_ITENS) lista.shift();
        lista.push(item);
        gravar(lista);
        avisar();
    }

    async function enviar(url, corpo, { rotulo } = {}) {
        const chave = novaChave();
        const item = {
            id: chave,
            url,
            corpo: { ...(corpo || {}), client_key: chave },
            rotulo: rotulo || 'Lançamento',
            criado_em: Date.now(),
            erro: null
        };

        if (navigator.onLine === false) {
            guardar(item);
            return { pendente: true, client_key: chave };
        }

        try {
            const resp = await postar(item);
            /* Atualiza snapshot local em segundo plano após gravação */
            atualizarCatalogo();
            return resp;
        } catch (e) {
            if (e?.name === 'AbortError' || !e?.servidor) {
                redeCairDetectada = true;
                guardar(item);
                return { pendente: true, client_key: chave };
            }
            throw e;
        }
    }

    /* Reenvia em ordem. Para no primeiro erro para manter a sequência exata. */
    async function sincronizar() {
        if (sincronizando) return;
        if (window.APP_CONFIG?.obterToken && !window.APP_CONFIG.obterToken()) {
            avisar();
            return;
        }
        if (!ler().length) {
            if (navigator.onLine !== false) atualizarCatalogo();
            avisar();
            return;
        }
        if (navigator.onLine === false) { avisar(); return; }

        sincronizando = true;
        avisar();

        let enviados = 0;
        try {
            for (;;) {
                const lista = ler();
                if (!lista.length) break;
                const item = lista[0];

                try {
                    await postar(item);
                } catch (e) {
                    const listaAtual = ler();
                    if (listaAtual[0]?.id === item.id) {
                        listaAtual[0].erro = e?.servidor
                            ? (e.message || 'O servidor recusou o lançamento.')
                            : 'Sem conexão com o servidor.';
                        gravar(listaAtual);
                    }
                    if (!e?.servidor) redeCairDetectada = true;
                    break;
                }

                const restante = ler().filter(x => x.id !== item.id);
                gravar(restante);
                enviados++;
                avisar();
            }
        } finally {
            sincronizando = false;
            avisar();
        }

        if (enviados) {
            await atualizarCatalogo();
            window.dispatchEvent(new CustomEvent('tecfila:sincronizado', { detail: { enviados } }));
        }
    }

    function descartar() {
        const lista = ler();
        if (!lista.length) return;
        const ok = window.confirm(
            `Descartar ${lista.length} lançamento(s) que ainda não foram enviados ao servidor?\n` +
            'Esses cortes/conferências NÃO serão registrados no estoque.'
        );
        if (!ok) return;
        gravar([]);
        mostrarDetalhes = false;
        avisar();
    }

    function descartarItem(id) {
        const lista = ler();
        const item = lista.find(x => x.id === id);
        if (!item) return;
        const ok = window.confirm(
            `Descartar "${item.rotulo}"?\nEle NÃO será registrado no estoque.`
        );
        if (!ok) return;
        const nova = lista.filter(x => x.id !== id);
        gravar(nova);
        if (!nova.length) mostrarDetalhes = false;
        avisar();
    }

    /* ---------- aviso visual ---------- */

    const ESTILO = `
    #tf-banner {
      position: fixed;
      top: 14px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 95;
      display: flex;
      flex-direction: column;
      gap: 8px;
      width: min(640px, calc(100vw - 24px));
      padding: 10px 14px;
      border-radius: 10px;
      background: #0b2135;
      color: #fff;
      border-left: 5px solid #f59e0b;
      box-shadow: 0 10px 30px rgb(11 33 53 / .35);
      font-size: .86rem;
      font-weight: 600;
      line-height: 1.3;
    }
    #tf-banner[hidden] { display: none; }
    #tf-banner.tf-erro { border-left-color: #ef4444; }
    #tf-banner.tf-sync { border-left-color: #38bdf8; }
    #tf-banner.tf-offline-idle { border-left-color: #eab308; }
    #tf-banner .tf-main {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }
    #tf-banner .tf-texto { flex: 1 1 210px; min-width: 0; }
    #tf-banner .tf-texto small {
      display: block;
      margin-top: 2px;
      font-weight: 500;
      color: #cbd5e1;
      word-break: break-word;
    }
    #tf-banner .tf-acoes { display: flex; gap: 6px; flex-wrap: wrap; }
    #tf-banner button {
      font: inherit;
      font-size: .78rem;
      font-weight: 700;
      border: 0;
      border-radius: 7px;
      padding: 7px 11px;
      cursor: pointer;
      background: #f59e0b;
      color: #1f2937;
    }
    #tf-banner button.tf-sec {
      background: transparent;
      color: #e2e8f0;
      border: 1px solid #475569;
    }
    #tf-banner button:disabled { opacity: .55; cursor: default; }
    #tf-banner .tf-lista {
      border-top: 1px solid rgb(148 163 184 / .25);
      padding-top: 8px;
      max-height: 170px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 6px;
      font-size: .8rem;
      font-weight: 500;
    }
    #tf-banner .tf-lista[hidden] { display: none; }
    #tf-banner .tf-item {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      background: rgb(255 255 255 / .06);
      padding: 6px 9px;
      border-radius: 6px;
    }
    #tf-banner .tf-item-meta { color: #94a3b8; font-size: .74rem; }
    #tf-banner .tf-item button {
      padding: 3px 8px;
      font-size: .72rem;
    }
    @media (max-width: 700px) {
      #tf-banner {
        top: auto;
        bottom: calc(78px + env(safe-area-inset-bottom, 0px));
      }
    }
    `;

    let banner = null;
    let texto = null;
    let btnVer = null;
    let btnSync = null;
    let btnDescartar = null;
    let listaEl = null;

    function montar() {
        if (banner) return;
        const estilo = document.createElement('style');
        estilo.id = 'tf-estilo';
        estilo.textContent = ESTILO;
        document.head.appendChild(estilo);

        banner = document.createElement('div');
        banner.id = 'tf-banner';
        banner.setAttribute('role', 'status');
        banner.setAttribute('aria-live', 'polite');
        banner.hidden = true;
        banner.innerHTML = `
          <div class="tf-main">
            <div class="tf-texto"></div>
            <div class="tf-acoes">
              <button type="button" class="tf-sec tf-ver">Fila</button>
              <button type="button" class="tf-sync">Sincronizar</button>
              <button type="button" class="tf-sec tf-descartar">Descartar</button>
            </div>
          </div>
          <div class="tf-lista" hidden></div>`;
        document.body.appendChild(banner);

        texto = banner.querySelector('.tf-texto');
        btnVer = banner.querySelector('.tf-ver');
        btnSync = banner.querySelector('.tf-sync');
        btnDescartar = banner.querySelector('.tf-descartar');
        listaEl = banner.querySelector('.tf-lista');

        btnVer.addEventListener('click', () => {
            mostrarDetalhes = !mostrarDetalhes;
            desenhar();
        });
        btnSync.addEventListener('click', () => {
            redeCairDetectada = false;
            sincronizar();
        });
        btnDescartar.addEventListener('click', () => {
            const lista = ler();
            if (lista.length && lista[0].erro) descartarItem(lista[0].id);
            else descartar();
        });
        listaEl.addEventListener('click', ev => {
            const btn = ev.target.closest('[data-rm-fila]');
            if (btn) descartarItem(btn.dataset.rmFila);
        });
    }

    function desenhar() {
        if (typeof document === 'undefined' || !document.body) return;
        const e = estado();
        /* Exibe banner se houver itens pendentes OU se estiver offline (indicador claro de contingência) */
        if (!e.pendentes && e.online) {
            if (banner) banner.hidden = true;
            return;
        }
        montar();
        banner.hidden = false;
        banner.classList.toggle('tf-erro', !!e.erro);
        banner.classList.toggle('tf-sync', e.sincronizando);
        banner.classList.toggle('tf-offline-idle', !e.pendentes && !e.online);

        if (!e.pendentes && !e.online) {
            texto.innerHTML = `📴 Modo de contingência offline ativo<small>${e.catalogoPronto
                ? 'Catálogo local disponível: leituras e baixas serão salvas neste aparelho.'
                : 'Novas baixas serão guardadas localmente e sincronizadas quando a rede voltar.'}</small>`;
            btnVer.hidden = true;
            btnSync.hidden = false;
            btnSync.disabled = false;
            btnSync.textContent = 'Testar conexão';
            btnDescartar.hidden = true;
            listaEl.hidden = true;
            return;
        }

        btnVer.hidden = false;
        btnSync.hidden = false;
        btnDescartar.hidden = false;

        if (e.sincronizando) {
            texto.innerHTML = `⏳ Sincronizando ${e.pendentes} lançamento(s)…`;
            btnSync.disabled = true;
            btnDescartar.disabled = true;
            return;
        }

        const plural = e.pendentes === 1 ? 'lançamento' : 'lançamentos';
        if (e.erro) {
            texto.innerHTML = `⚠ ${e.pendentes} ${plural} com pendência<small>${escapar(e.erro)}</small>`;
        } else if (!e.online) {
            texto.innerHTML = `📴 Sem conexão · ${e.pendentes} ${plural} na fila local<small>Sincronização automática assim que a rede voltar.</small>`;
        } else {
            texto.innerHTML = `📥 ${e.pendentes} ${plural} na fila local<small>Pronto para sincronizar com o servidor.</small>`;
        }

        btnVer.textContent = mostrarDetalhes ? 'Ocultar fila' : `Ver fila (${e.pendentes})`;
        btnSync.disabled = false;
        btnDescartar.disabled = false;
        btnSync.textContent = e.erro ? 'Tentar de novo' : 'Sincronizar agora';
        btnDescartar.textContent = e.erro ? 'Descartar este' : 'Descartar tudo';

        if (mostrarDetalhes) {
            const itens = ler();
            listaEl.hidden = false;
            listaEl.innerHTML = itens.map((it, idx) => {
                const hora = new Date(it.criado_em).toLocaleTimeString('pt-BR', {
                    hour: '2-digit', minute: '2-digit', second: '2-digit'
                });
                return `<div class="tf-item">
                  <div>
                    <div>#${idx + 1} · ${escapar(it.rotulo)}</div>
                    <div class="tf-item-meta">${escapar(hora)}${it.erro ? ' · ⚠ ' + escapar(it.erro) : ' · aguardando envio'}</div>
                  </div>
                  <button type="button" class="tf-sec" data-rm-fila="${escapar(it.id)}">Remover</button>
                </div>`;
            }).join('');
        } else {
            listaEl.hidden = true;
        }
    }

    function escapar(s) {
        return String(s ?? '').replace(/[&<>"']/g, c =>
            ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    /* ---------- API pública ---------- */

    window.TecFila = {
        enviar,
        sincronizar,
        descartar,
        pendentes: () => ler().slice(),
        estado,
        atualizarCatalogo,
        catalogo,
        buscarTecidoLocal,
        buscarRoloLocal,
        sugerirTecidosLocal,
        marcarOffline(flag = true) {
            redeCairDetectada = Boolean(flag);
            avisar();
        },
        aoMudar(fn) {
            if (typeof fn !== 'function') return () => { };
            observadores.push(fn);
            try { fn(estado()); } catch { /* ignora */ }
            return () => { observadores = observadores.filter(x => x !== fn); };
        },
        _chave: novaChave
    };

    /* ---------- ciclo de vida ---------- */

    if (typeof window !== 'undefined') {
        window.addEventListener('online', () => {
            redeCairDetectada = false;
            avisar();
            setTimeout(sincronizar, 400);
        });
        window.addEventListener('offline', () => {
            avisar();
        });

        const iniciar = () => {
            desenhar();
            if (navigator.onLine !== false) {
                atualizarCatalogo();
                setTimeout(sincronizar, 700);
            }
        };
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
        else iniciar();
    }
})();
