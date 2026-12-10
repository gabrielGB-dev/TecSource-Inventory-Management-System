/* ============================================================
   TecSource · Teclado numérico de mesa de corte (uma mão)
   ------------------------------------------------------------
   Componente reutilizável (desktop e mobile) para digitação rápida
   com botões grandes, sugestão do último valor baixado (por tecido
   e global em localStorage) e atalhos contextuais para "Baixa parcial"
   e "Sobra do rolo".
   ============================================================ */

(() => {
    'use strict';

    const CHAVE_ULTIMOS = 'tecsource_ultimos_valores_v1';

    const ESTILO = `
    .tt-wrap {
      margin: 10px 0 12px;
      user-select: none;
      -webkit-user-select: none;
    }
    .tt-atalhos {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 8px;
    }
    .tt-chip {
      flex: 1 1 auto;
      min-height: 38px;
      padding: 6px 11px;
      border-radius: 9px;
      border: 1px solid var(--border, #e1eaf4);
      background: #f8fbff;
      color: var(--text, #17293d);
      font: inherit;
      font-size: .82rem;
      font-weight: 700;
      cursor: pointer;
      transition: background .12s, border-color .12s, transform .06s;
    }
    .tt-chip:hover {
      background: var(--brand-soft, #eaf4fd);
      border-color: #b7d7f4;
    }
    .tt-chip:active {
      transform: scale(.97);
    }
    .tt-chip.tt-ultimo {
      background: var(--accent-soft, #fff4e2);
      border-color: #f6c982;
      color: #8a4b04;
    }
    .tt-chip.tt-especial {
      background: var(--brand-soft, #eaf4fd);
      border-color: #9ec8ef;
      color: var(--brand-dark, #085289);
    }
    .tt-grade {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 7px;
    }
    .tt-tecla {
      min-height: 54px;
      border-radius: 11px;
      border: 1px solid var(--border, #dbe6f2);
      background: #fff;
      color: var(--text, #17293d);
      font: inherit;
      font-size: 1.28rem;
      font-weight: 750;
      cursor: pointer;
      box-shadow: 0 2px 4px rgb(15 34 51 / .04);
      transition: background .1s, transform .05s, border-color .1s;
      touch-action: manipulation;
    }
    .tt-tecla:hover {
      background: #f4f9fe;
      border-color: #bdd6ee;
    }
    .tt-tecla:active {
      background: var(--brand-soft, #eaf4fd);
      transform: scale(.97);
    }
    .tt-tecla.tt-acao {
      background: #f3f7fb;
      font-size: 1.05rem;
      color: #334155;
    }
    .tt-rodape {
      display: grid;
      grid-template-columns: 1fr 1fr 1fr;
      gap: 7px;
      margin-top: 7px;
    }
    .tt-rodape button {
      min-height: 40px;
      border-radius: 9px;
      border: 1px solid var(--border, #dbe6f2);
      background: #f8fafc;
      color: #334155;
      font: inherit;
      font-size: .82rem;
      font-weight: 700;
      cursor: pointer;
      touch-action: manipulation;
    }
    .tt-rodape button:hover {
      background: #eef4fa;
    }
    .tt-rodape button.tt-limpar {
      color: var(--crit, #dc2626);
    }
    `;

    function injetarEstilo() {
        if (typeof document === 'undefined' || document.getElementById('tt-estilo')) return;
        const s = document.createElement('style');
        s.id = 'tt-estilo';
        s.textContent = ESTILO;
        document.head.appendChild(s);
    }

    function lerMapa() {
        try {
            const raw = localStorage.getItem(CHAVE_ULTIMOS);
            const obj = raw ? JSON.parse(raw) : null;
            return (obj && typeof obj === 'object')
                ? { global: obj.global ?? null, porTecido: obj.porTecido || {} }
                : { global: null, porTecido: {} };
        } catch {
            return { global: null, porTecido: {} };
        }
    }

    function salvarUltimo(valorNum, codigoTecido) {
        const n = Number(valorNum);
        if (!Number.isFinite(n) || !(n > 0)) return;
        const arred = +n.toFixed(2);
        const mapa = lerMapa();
        mapa.global = arred;
        if (codigoTecido) {
            mapa.porTecido[String(codigoTecido).toUpperCase()] = arred;
        }
        try {
            localStorage.setItem(CHAVE_ULTIMOS, JSON.stringify(mapa));
        } catch { /* sem espaço ou modo privado */ }
    }

    function obterUltimo(codigoTecido, fallbackServidor = null) {
        const mapa = lerMapa();
        const cod = codigoTecido ? String(codigoTecido).toUpperCase() : '';
        if (cod && Number.isFinite(Number(mapa.porTecido[cod])) && Number(mapa.porTecido[cod]) > 0) {
            return Number(mapa.porTecido[cod]);
        }
        if (Number.isFinite(Number(fallbackServidor)) && Number(fallbackServidor) > 0) {
            return Number(fallbackServidor);
        }
        if (Number.isFinite(Number(mapa.global)) && Number(mapa.global) > 0) {
            return Number(mapa.global);
        }
        return null;
    }

    function fmtInput(n) {
        return Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 2, useGrouping: false });
    }

    function parseInput(s) {
        const t = String(s ?? '').trim();
        if (!t) return NaN;
        return Number(t.replace(/\./g, '').replace(',', '.'));
    }

    function montar({ container, input, aoMudar }) {
        if (!container || !input) return null;
        injetarEstilo();

        /* Em telas touch, suprime o teclado virtual nativo para não cobrir o teclado grande,
           mantendo suporte total a teclado físico/leitor USB no desktop. */
        const ehTouch = typeof window !== 'undefined' &&
            ('ontouchstart' in window || navigator.maxTouchPoints > 0);
        if (ehTouch) input.setAttribute('inputmode', 'none');

        let ctx = {
            saldoAtual: 0,
            modoBaixa: 'parcial',
            codigoTecido: '',
            ultimoServidor: null
        };

        container.innerHTML = `
          <div class="tt-wrap">
            <div class="tt-atalhos"></div>
            <div class="tt-grade" role="group" aria-label="Teclado numérico">
              <button type="button" class="tt-tecla" data-k="7">7</button>
              <button type="button" class="tt-tecla" data-k="8">8</button>
              <button type="button" class="tt-tecla" data-k="9">9</button>
              <button type="button" class="tt-tecla" data-k="4">4</button>
              <button type="button" class="tt-tecla" data-k="5">5</button>
              <button type="button" class="tt-tecla" data-k="6">6</button>
              <button type="button" class="tt-tecla" data-k="1">1</button>
              <button type="button" class="tt-tecla" data-k="2">2</button>
              <button type="button" class="tt-tecla" data-k="3">3</button>
              <button type="button" class="tt-tecla tt-acao" data-k=",">,</button>
              <button type="button" class="tt-tecla" data-k="0">0</button>
              <button type="button" class="tt-tecla tt-acao" data-k="back" aria-label="Apagar último dígito">⌫</button>
            </div>
            <div class="tt-rodape">
              <button type="button" class="tt-limpar" data-k="clear">Limpar</button>
              <button type="button" data-soma="0.5">+ 0,5 m</button>
              <button type="button" data-soma="1">+ 1 m</button>
            </div>
          </div>`;

        const atalhosEl = container.querySelector('.tt-atalhos');

        function notificar() {
            input.dispatchEvent(new Event('input', { bubbles: true }));
            if (typeof aoMudar === 'function') aoMudar(input.value);
        }

        function definirValor(numOuStr) {
            if (numOuStr === '' || numOuStr === null || numOuStr === undefined) {
                input.value = '';
            } else if (typeof numOuStr === 'number') {
                input.value = fmtInput(numOuStr);
            } else {
                input.value = String(numOuStr);
            }
            notificar();
        }

        function renderAtalhos() {
            const saldo = Number(ctx.saldoAtual || 0);
            const ehSobra = ctx.modoBaixa === 'sobra';
            const ultimo = obterUltimo(ctx.codigoTecido, ctx.ultimoServidor);
            const chips = [];

            if (!ehSobra && ultimo !== null && (saldo <= 0 || ultimo <= saldo)) {
                chips.push(`<button type="button" class="tt-chip tt-ultimo" data-val="${ultimo}">↺ Último: ${fmtInput(ultimo)} m</button>`);
            }

            for (const preset of [1, 2, 5, 10]) {
                if (saldo <= 0 || (ehSobra ? preset < saldo : preset <= saldo)) {
                    chips.push(`<button type="button" class="tt-chip" data-val="${preset}">${preset} m</button>`);
                }
            }

            if (ehSobra && saldo > 0) {
                chips.push(`<button type="button" class="tt-chip tt-especial" data-val="0">0 m (Esgotou)</button>`);
            } else if (!ehSobra && saldo > 0) {
                chips.push(`<button type="button" class="tt-chip tt-especial" data-val="${saldo}">Tudo (${fmtInput(saldo)} m)</button>`);
            }

            atalhosEl.innerHTML = chips.join('');
        }

        function tratarTecla(k) {
            let atual = String(input.value || '').trim().replace('.', ',');
            if (k === 'clear') {
                definirValor('');
                return;
            }
            if (k === 'back') {
                definirValor(atual.slice(0, -1));
                return;
            }
            if (k === ',') {
                if (atual.includes(',')) return;
                definirValor(atual ? atual + ',' : '0,');
                return;
            }
            /* Dígito 0-9: limita a 2 casas decimais */
            const partes = atual.split(',');
            if (partes.length === 2 && partes[1].length >= 2) return;
            if (atual === '0') atual = '';
            if (partes[0].length >= 6 && partes.length === 1) return;
            definirValor(atual + k);
        }

        /* Evita que o clique tire o foco ou abra teclado virtual indesejado */
        container.addEventListener('mousedown', e => {
            if (e.target.closest('button')) e.preventDefault();
        });

        container.addEventListener('click', e => {
            const btnVal = e.target.closest('[data-val]');
            if (btnVal) {
                definirValor(Number(btnVal.dataset.val));
                return;
            }
            const btnSoma = e.target.closest('[data-soma]');
            if (btnSoma) {
                const inc = Number(btnSoma.dataset.soma);
                const base = parseInput(input.value);
                const atualNum = Number.isFinite(base) && base >= 0 ? base : 0;
                let novo = +(atualNum + inc).toFixed(2);
                const max = Number(ctx.saldoAtual || 0);
                if (max > 0) {
                    if (ctx.modoBaixa === 'sobra' && novo >= max) novo = Math.max(0, +(max - 0.1).toFixed(2));
                    else if (ctx.modoBaixa !== 'sobra' && novo > max) novo = max;
                }
                definirValor(novo);
                return;
            }
            const btnK = e.target.closest('[data-k]');
            if (btnK) {
                tratarTecla(btnK.dataset.k);
            }
        });

        renderAtalhos();

        return {
            definirValor,
            atualizarContexto(novoCtx = {}) {
                ctx = { ...ctx, ...novoCtx };
                renderAtalhos();
            }
        };
    }

    window.TecTeclado = {
        montar,
        salvarUltimo,
        obterUltimo
    };
})();
