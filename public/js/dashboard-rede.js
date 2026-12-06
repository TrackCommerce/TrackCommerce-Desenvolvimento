// Dashboard de Rede (Analista de Infraestrutura/TI)
// Integrada exclusivamente ao Bucket Gold (S3 via API Express) e ao MySQL (instância e limites de alerta).

let graficoConexoes = null;
let graficoPerda = null;
let graficoTrafegoMb = null;
let graficoTrafegoPacotes = null;

let periodoAtual = '1h';
let requisicaoAtual = 0;
let kpisInicializados = false;
let limitesAtuais = null;
let modoRotaExternaAtual = 'globalping';
let timerResizeGraficos = null;
let observadorResizeGraficos = null;

const ALVOS_PING_SAIDA_LOCAL = {
    '1.1.1.1': 'Cloudflare',
    '1.0.0.1': 'Cloudflare',
    '8.8.8.8': 'Google',
    '8.8.4.4': 'Google'
};

const ROTULO_PERIODO_GRAFICO = {
    '1h': 'Gráfico: 1h (3m)',
    '6h': 'Gráfico: 6h (15m)',
    '24h': 'Gráfico: 24h (1h)',
    '7d': 'Gráfico: 7d (diário)'
};

const ROTULO_RESOLUCAO = {
    '3m': '3m',
    '15m': '15m',
    '1h': '1h',
    '1d': 'diário'
};

const ROTULO_STATUS_SERVIDOR = {
    estavel: { texto: 'Estável', classe: '' },
    atencao: { texto: 'Atenção', classe: 'atencao' },
    critico: { texto: 'Crítico', classe: 'critico' }
};

function escapeHtml(texto) {
    return String(texto == null ? '' : texto)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function formatarNumero(valor, casas = 0) {
    if (valor === null || valor === undefined || valor === '') return '--';
    const num = Number(valor);
    if (!Number.isFinite(num)) return '--';
    return num.toLocaleString('pt-BR', {
        minimumFractionDigits: casas,
        maximumFractionDigits: casas
    });
}

function formatarValorLimite(valor) {
    const num = Number(valor);
    if (!Number.isFinite(num)) return '--';
    return num.toLocaleString('pt-BR', {
        minimumFractionDigits: 0,
        maximumFractionDigits: Number.isInteger(num) ? 0 : 2
    });
}

function formatarDataHoraCaptura(valor) {
    if (!valor) return '—';
    const bruto = String(valor).trim();
    if (!bruto) return '—';

    const normalizado = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(bruto)
        ? bruto.replace(/\s+/, 'T')
        : bruto;
    const data = new Date(normalizado);
    if (!Number.isFinite(data.getTime())) return bruto;

    return data.toLocaleString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
    });
}

function definirErroCard(seletor, mensagem) {
    const card = document.querySelector(seletor);
    if (!card) return;
    let overlay = card.querySelector(':scope > .kpi-erro-overlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.className = 'kpi-erro-overlay';
        overlay.setAttribute('role', 'alert');
        card.appendChild(overlay);
    }
    overlay.innerHTML = `
        <span class="kpi-erro-icone" aria-hidden="true">!</span>
        <strong class="kpi-erro-titulo">Indicador indisponível</strong>
        <p class="kpi-erro-mensagem">${escapeHtml(mensagem || 'Não foi possível carregar este indicador no Bucket Gold.')}</p>
    `;
}

function limparErroCard(seletor) {
    const card = document.querySelector(seletor);
    if (!card) return;
    const overlay = card.querySelector(':scope > .kpi-erro-overlay');
    if (overlay) overlay.remove();
}

function definirErroGrafico(idContainer, mensagem) {
    const wrap = document.getElementById(idContainer);
    if (!wrap) return;
    let overlay = wrap.querySelector('.grafico-erro-overlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.className = 'grafico-erro-overlay';
        overlay.setAttribute('role', 'status');
        wrap.appendChild(overlay);
    }
    overlay.innerHTML = `
        <strong class="kpi-erro-titulo">Sem série histórica para o período</strong>
        <p class="kpi-erro-mensagem">${escapeHtml(mensagem || 'Nenhum ponto encontrado no Bucket Gold para o intervalo selecionado.')}</p>
    `;
}

function limparErroGrafico(idContainer) {
    const wrap = document.getElementById(idContainer);
    if (!wrap) return;
    const overlay = wrap.querySelector('.grafico-erro-overlay');
    if (overlay) overlay.remove();
}

function destruirGrafico(instancia) {
    if (instancia && typeof instancia.destroy === 'function') {
        instancia.destroy();
    }
    return null;
}

function renderizarEixoX(idAxis, labels) {
    const el = document.getElementById(idAxis);
    if (!el) return;
    if (!Array.isArray(labels) || !labels.length) {
        el.innerHTML = '';
        return;
    }

    let exibidos = labels;
    if (labels.length > 6) {
        const indices = [
            0,
            Math.round((labels.length - 1) * 0.25),
            Math.round((labels.length - 1) * 0.5),
            Math.round((labels.length - 1) * 0.75),
            labels.length - 1
        ];
        const unicos = Array.from(new Set(indices));
        exibidos = unicos.map(idx => labels[idx]);
    }

    el.innerHTML = exibidos.map(lbl => `<span>${escapeHtml(lbl)}</span>`).join('');
}

function formatarTituloTooltip(index, labels, timestamps) {
    const label = labels[index] || '';
    const ts = Array.isArray(timestamps) ? timestamps[index] : null;
    if (!ts || typeof ts !== 'string') return label;
    if (ts.length === 10) {
        const dataBr = `${ts.slice(8, 10)}/${ts.slice(5, 7)}/${ts.slice(0, 4)}`;
        return label === 'Hoje' ? `${dataBr} (Hoje)` : dataBr;
    }
    const hora = ts.slice(11, 16);
    const diaMes = `${ts.slice(8, 10)}/${ts.slice(5, 7)}`;
    return label === 'Agora' ? `${diaMes} ${hora} (Agora)` : `${diaMes} ${hora}`;
}

function calcularRaioPonto(totalPontos) {
    if (totalPontos <= 10) return 3;
    if (totalPontos <= 24) return 2.2;
    return 0;
}

// =========================================================================
// PLUGIN CHART.JS: LINHAS CONSTANTES E FAIXAS DE ALERTA (ATENÇÃO / CRÍTICO)
// =========================================================================

function extrairConfigLimitesGrafico(listaLimites) {
    const validos = (Array.isArray(listaLimites) ? listaLimites : []).filter(
        item => item && item.cfg && item.cfg.configurado
    );

    if (!validos.length) {
        return { faixas: null, linhas: [], maxLimite: 0 };
    }

    const linhasBrutas = [];
    const valoresAtencao = [];
    const valoresCritico = [];

    const saoDoisIguais = validos.length === 2
        && Number(validos[0].cfg.atencao) === Number(validos[1].cfg.atencao)
        && Number(validos[0].cfg.critico) === Number(validos[1].cfg.critico);

    const itensParaDesenhar = saoDoisIguais
        ? [{ cfg: validos[0].cfg, prefixo: '' }]
        : validos;

    const operadorPrincipal = validos[0].cfg.operador === '<=' ? '<=' : '>=';

    itensParaDesenhar.forEach(item => {
        const at = Number(item.cfg.atencao);
        const cr = Number(item.cfg.critico);
        const pref = item.prefixo ? `${item.prefixo} ` : '';

        if (Number.isFinite(at) && at >= 0) {
            valoresAtencao.push(at);
            linhasBrutas.push({
                valor: at,
                nivel: 'atencao',
                rotulo: `${pref}Atenção ${formatarValorLimite(at)}`
            });
        }
        if (Number.isFinite(cr) && cr >= 0) {
            valoresCritico.push(cr);
            linhasBrutas.push({
                valor: cr,
                nivel: 'critico',
                rotulo: `${pref}Crítico ${formatarValorLimite(cr)}`
            });
        }
    });

    // Agrupa linhas com mesmo nível e mesmo valor numérico para evitar duplicidade visual
    const mapaUnico = new Map();
    linhasBrutas.forEach(linha => {
        const chave = `${linha.nivel}:${linha.valor}`;
        if (!mapaUnico.has(chave)) {
            mapaUnico.set(chave, linha);
        } else {
            const existente = mapaUnico.get(chave);
            const nomeNivel = linha.nivel === 'critico' ? 'Crítico' : 'Atenção';
            existente.rotulo = `${nomeNivel} ${formatarValorLimite(linha.valor)}`;
        }
    });

    const linhas = Array.from(mapaUnico.values());
    const itemFaixa = validos.find(item => item.usarParaFaixa);

    let atencaoFaixa;
    let criticoFaixa;
    let operadorFaixa = operadorPrincipal;

    if (itemFaixa) {
        const at = Number(itemFaixa.cfg.atencao);
        const cr = Number(itemFaixa.cfg.critico);
        atencaoFaixa = Number.isFinite(at) ? at : null;
        criticoFaixa = Number.isFinite(cr) ? cr : null;
        operadorFaixa = itemFaixa.cfg.operador === '<=' ? '<=' : '>=';
    } else {
        atencaoFaixa = valoresAtencao.length
            ? (operadorPrincipal === '<=' ? Math.max(...valoresAtencao) : Math.min(...valoresAtencao))
            : null;
        criticoFaixa = valoresCritico.length
            ? (operadorPrincipal === '<=' ? Math.max(...valoresCritico) : Math.min(...valoresCritico))
            : null;
    }

    const todosValores = [...valoresAtencao, ...valoresCritico];
    const maxLimite = todosValores.length ? Math.max(...todosValores) : 0;

    return {
        faixas: {
            atencao: atencaoFaixa,
            critico: criticoFaixa,
            operador: operadorFaixa
        },
        linhas: linhas,
        maxLimite: maxLimite
    };
}

function calcularSuggestedMaxComLimites(valoresDados, configLimites, minimoPadrao = 10) {
    const validos = (Array.isArray(valoresDados) ? valoresDados : [])
        .map(Number)
        .filter(v => Number.isFinite(v));
    const maxVal = validos.length ? Math.max(...validos) : 0;
    const maxLimite = (configLimites && Number.isFinite(configLimites.maxLimite))
        ? configLimites.maxLimite
        : 0;
    const base = Math.max(maxVal, maxLimite);

    if (base <= 0) return minimoPadrao;
    const comFolga = base * 1.18;
    if (comFolga <= 10) return Math.ceil(comFolga);
    if (comFolga <= 100) return Math.ceil(comFolga / 5) * 5;
    return Math.ceil(comFolga / 10) * 10;
}

const pluginLimitesAlerta = {
    id: 'limitesAlerta',

    beforeDatasetsDraw(chart, _args, pluginOptions) {
        if (!pluginOptions || !pluginOptions.faixas) return;
        const { ctx, chartArea, scales } = chart;
        const yScale = scales && scales.y;
        if (!chartArea || !yScale) return;

        const { left, right, top, bottom } = chartArea;
        const largura = right - left;
        if (largura <= 0 || bottom <= top) return;

        const { atencao, critico, operador } = pluginOptions.faixas;
        const limitarY = (px) => Math.max(top, Math.min(bottom, px));

        ctx.save();
        ctx.beginPath();
        ctx.rect(left, top, largura, bottom - top);
        ctx.clip();

        if (operador === '<=') {
            // Menor é pior: faixa crítica abaixo de Crítico e atenção entre Crítico e Atenção
            if (Number.isFinite(atencao)) {
                const yAtencao = limitarY(yScale.getPixelForValue(atencao));
                const yBaseAtencao = Number.isFinite(critico) && critico < atencao
                    ? limitarY(yScale.getPixelForValue(critico))
                    : bottom;

                if (yBaseAtencao > yAtencao) {
                    ctx.fillStyle = 'rgba(245, 158, 11, 0.09)';
                    ctx.fillRect(left, yAtencao, largura, yBaseAtencao - yAtencao);
                }
            }

            if (Number.isFinite(critico)) {
                const yCritico = limitarY(yScale.getPixelForValue(critico));
                if (bottom > yCritico) {
                    ctx.fillStyle = 'rgba(220, 38, 38, 0.09)';
                    ctx.fillRect(left, yCritico, largura, bottom - yCritico);
                }
            }
        } else {
            // Maior é pior: faixa de atenção entre Atenção e Crítico e crítica acima de Crítico
            if (Number.isFinite(atencao)) {
                const yAtencao = limitarY(yScale.getPixelForValue(atencao));
                const yTopoAtencao = Number.isFinite(critico) && critico > atencao
                    ? limitarY(yScale.getPixelForValue(critico))
                    : top;

                if (yAtencao > yTopoAtencao) {
                    ctx.fillStyle = 'rgba(245, 158, 11, 0.09)';
                    ctx.fillRect(left, yTopoAtencao, largura, yAtencao - yTopoAtencao);
                }
            }

            if (Number.isFinite(critico)) {
                const yCritico = limitarY(yScale.getPixelForValue(critico));
                if (yCritico > top) {
                    ctx.fillStyle = 'rgba(220, 38, 38, 0.09)';
                    ctx.fillRect(left, top, largura, yCritico - top);
                }
            }
        }

        ctx.restore();
    },

    afterDatasetsDraw(chart, _args, pluginOptions) {
        if (!pluginOptions || !Array.isArray(pluginOptions.linhas) || !pluginOptions.linhas.length) return;
        const { ctx, chartArea, scales } = chart;
        const yScale = scales && scales.y;
        if (!chartArea || !yScale) return;

        const { left, right, top, bottom } = chartArea;
        if (right <= left || bottom <= top) return;

        const linhasVisiveis = pluginOptions.linhas
            .map(linha => {
                const y = yScale.getPixelForValue(linha.valor);
                return { ...linha, y };
            })
            .filter(linha => Number.isFinite(linha.y) && linha.y >= top - 2 && linha.y <= bottom + 2)
            .sort((a, b) => a.y - b.y);

        if (!linhasVisiveis.length) return;

        ctx.save();
        ctx.beginPath();
        ctx.rect(left, top - 1, right - left, bottom - top + 2);
        ctx.clip();

        // 1. Desenha todas as linhas constantes tracejadas
        linhasVisiveis.forEach(linha => {
            const corLinha = linha.nivel === 'critico'
                ? 'rgba(220, 38, 38, 0.85)'
                : 'rgba(217, 119, 6, 0.85)';

            ctx.save();
            ctx.beginPath();
            ctx.setLineDash([6, 4]);
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = corLinha;
            ctx.moveTo(left, linha.y);
            ctx.lineTo(right, linha.y);
            ctx.stroke();
            ctx.restore();
        });

        // 2. Desenha os rótulos alinhados à direita com prevenção de sobreposição
        const compacto = (right - left) < 280;
        ctx.font = `700 ${compacto ? 8.5 : 9.5}px 'Outfit', sans-serif`;
        ctx.textBaseline = 'middle';

        const caixasUsadas = [];
        const alturaTag = compacto ? 13 : 14;
        const paddingX = 5;

        linhasVisiveis.forEach(linha => {
            const texto = linha.rotulo;
            const larguraTexto = ctx.measureText(texto).width;
            const larguraTag = larguraTexto + paddingX * 2;

            let yTag = linha.y - (alturaTag / 2) - 2;
            if (yTag < top + 2) {
                yTag = linha.y + 3;
            }
            if (yTag + alturaTag > bottom - 2) {
                yTag = bottom - alturaTag - 2;
            }

            let xTag = right - larguraTag - 4;

            // Se colidir verticalmente com uma etiqueta já desenhada, desloca para a esquerda
            for (const anterior of caixasUsadas) {
                const sobrepoeY = yTag < anterior.y + anterior.h + 2 && yTag + alturaTag + 2 > anterior.y;
                const sobrepoeX = xTag < anterior.x + anterior.w + 4 && xTag + larguraTag + 4 > anterior.x;
                if (sobrepoeY && sobrepoeX) {
                    xTag = anterior.x - larguraTag - 6;
                }
            }

            if (xTag < left + 4) {
                return;
            }

            caixasUsadas.push({ x: xTag, y: yTag, w: larguraTag, h: alturaTag });

            const corTexto = linha.nivel === 'critico' ? '#b91c1c' : '#b45309';

            ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
            ctx.fillRect(xTag, yTag, larguraTag, alturaTag);

            ctx.fillStyle = corTexto;
            ctx.textAlign = 'left';
            ctx.fillText(texto, xTag + paddingX, yTag + alturaTag / 2 + 0.5);
        });

        ctx.restore();
    }
};

function criarGraficoRede(
    idCanvas,
    labels,
    dados,
    {
        cor = '#e54d15',
        label = 'Pacotes perdidos (interno)',
        unidade = 'pacotes',
        dadosExternos = null,
        corExterna = '#7c3aed',
        labelExterna = 'Pacotes perdidos externos (Globalping)',
        unidadeExterna = 'pacotes',
        timestamps = null,
        configLimites = null
    } = {}
) {
    const canvas = document.getElementById(idCanvas);
    if (!canvas || typeof Chart === 'undefined') return null;

    const raioPonto = calcularRaioPonto(labels.length);
    const todosPontos = [
        ...(Array.isArray(dados) ? dados : []),
        ...(Array.isArray(dadosExternos) ? dadosExternos : [])
    ];
    const suggestedMax = calcularSuggestedMaxComLimites(todosPontos, configLimites, 5);

    const datasets = [{
        label: label,
        data: dados,
        borderColor: cor,
        backgroundColor: cor,
        borderWidth: 2,
        tension: 0,
        spanGaps: true,
        pointRadius: raioPonto,
        pointHoverRadius: 4,
        pointHoverBackgroundColor: cor,
        fill: false
    }];

    const temExterno = Array.isArray(dadosExternos) && dadosExternos.some(v => v !== null && v !== undefined);
    if (temExterno) {
        datasets.push({
            label: labelExterna,
            data: dadosExternos,
            borderColor: corExterna,
            backgroundColor: corExterna,
            borderWidth: 2,
            borderDash: [5, 5],
            tension: 0,
            spanGaps: true,
            pointRadius: raioPonto,
            pointHoverRadius: 4,
            pointHoverBackgroundColor: corExterna,
            fill: false
        });
    }

    return new Chart(canvas, {
        type: 'line',
        data: {
            labels: labels,
            datasets: datasets
        },
        plugins: [pluginLimitesAlerta],
        options: {
            responsive: true,
            maintainAspectRatio: false,
            resizeDelay: 40,
            animation: { duration: 260 },
            interaction: {
                mode: 'index',
                intersect: false
            },
            layout: { padding: { top: 8, right: 6, bottom: 0, left: 0 } },
            plugins: {
                legend: { display: false },
                limitesAlerta: configLimites || {},
                tooltip: {
                    displayColors: true,
                    boxWidth: 6,
                    boxHeight: 6,
                    usePointStyle: true,
                    callbacks: {
                        title: function (items) {
                            if (!items || !items.length) return '';
                            return formatarTituloTooltip(items[0].dataIndex, labels, timestamps);
                        },
                        label: function (context) {
                            const un = context.datasetIndex === 1 ? unidadeExterna : unidade;
                            const val = context.parsed.y;
                            if (val === null || val === undefined) return ` ${context.dataset.label}: --`;
                            return ` ${context.dataset.label}: ${formatarNumero(val, Number.isInteger(val) ? 0 : 2)} ${un}`.trimEnd();
                        }
                    }
                }
            },
            scales: {
                x: {
                    ticks: { display: false },
                    grid: { display: false },
                    border: { color: '#e6e9ef', width: 1.5 }
                },
                y: {
                    min: 0,
                    suggestedMax: suggestedMax,
                    ticks: {
                        display: true,
                        color: '#8c97b0',
                        font: { size: 9.5, family: "'Outfit', sans-serif", weight: '500' },
                        padding: 4,
                        callback: (v) => Number.isInteger(v) ? v : ''
                    },
                    grid: { color: '#e6e9ef', drawTicks: false },
                    border: { display: false, dash: [4, 4] }
                }
            }
        }
    });
}

function criarGraficoConexoes(dados) {
    const canvas = document.getElementById('grafico-conexoes');
    if (!canvas || typeof Chart === 'undefined') return null;

    const valores = dados.map(v => (Number.isFinite(Number(v)) ? Number(v) : 0));
    const soma = valores.reduce((acc, v) => acc + v, 0);

    return new Chart(canvas, {
        type: 'doughnut',
        data: {
            labels: soma > 0 ? ['ESTABLISHED', 'TIME_WAIT', 'CLOSE_WAIT'] : ['Sem conexões'],
            datasets: [{
                data: soma > 0 ? valores : [1],
                backgroundColor: soma > 0 ? ['#10b981', '#0284c7', '#f59e0b'] : ['#e2e8f0'],
                borderColor: '#ffffff',
                borderWidth: 2,
                hoverOffset: soma > 0 ? 4 : 0
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            resizeDelay: 40,
            cutout: '62%',
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: function (context) {
                            return soma > 0
                                ? ` ${context.label}: ${formatarNumero(context.raw, 0)} conexões`
                                : ' Nenhuma conexão registrada';
                        }
                    }
                }
            }
        }
    });
}

function criarGraficoRedeDuasLinhas(
    idCanvas,
    labels,
    dadosDownload,
    dadosUpload,
    unidade = 'MB/m',
    timestamps = null,
    configLimites = null
) {
    const canvas = document.getElementById(idCanvas);
    if (!canvas || typeof Chart === 'undefined') return null;

    const suggestedMax = calcularSuggestedMaxComLimites(
        [...(dadosDownload || []), ...(dadosUpload || [])],
        configLimites,
        10
    );
    const raioPonto = calcularRaioPonto(labels.length);

    return new Chart(canvas, {
        type: 'line',
        data: {
            labels: labels,
            datasets: [
                {
                    label: 'Download',
                    data: dadosDownload,
                    borderColor: '#0284c7',
                    backgroundColor: '#0284c7',
                    borderWidth: 2,
                    tension: 0,
                    spanGaps: true,
                    pointRadius: raioPonto,
                    pointHoverRadius: 4,
                    pointHoverBackgroundColor: '#0284c7',
                    fill: false
                },
                {
                    label: 'Upload',
                    data: dadosUpload,
                    borderColor: '#f59e0b',
                    backgroundColor: '#f59e0b',
                    borderWidth: 2,
                    tension: 0,
                    spanGaps: true,
                    pointRadius: raioPonto,
                    pointHoverRadius: 4,
                    pointHoverBackgroundColor: '#f59e0b',
                    fill: false
                }
            ]
        },
        plugins: [pluginLimitesAlerta],
        options: {
            responsive: true,
            maintainAspectRatio: false,
            resizeDelay: 40,
            animation: { duration: 260 },
            interaction: {
                mode: 'index',
                intersect: false
            },
            layout: { padding: { top: 8, right: 6, bottom: 0, left: 0 } },
            plugins: {
                legend: { display: false },
                limitesAlerta: configLimites || {},
                tooltip: {
                    displayColors: true,
                    boxWidth: 6,
                    boxHeight: 6,
                    usePointStyle: true,
                    callbacks: {
                        title: function (items) {
                            if (!items || !items.length) return '';
                            return formatarTituloTooltip(items[0].dataIndex, labels, timestamps);
                        },
                        label: function (context) {
                            const val = context.parsed.y;
                            if (val === null || val === undefined) return ` ${context.dataset.label}: --`;
                            return ` ${context.dataset.label}: ${formatarNumero(val, 2)} ${unidade}`;
                        }
                    }
                }
            },
            scales: {
                x: {
                    ticks: { display: false },
                    grid: { display: false },
                    border: { color: '#e6e9ef', width: 1.5 }
                },
                y: {
                    min: 0,
                    suggestedMax: suggestedMax,
                    ticks: {
                        display: true,
                        color: '#8c97b0',
                        font: { size: 9.5, family: "'Outfit', sans-serif", weight: '500' },
                        padding: 4
                    },
                    grid: { color: '#e6e9ef', drawTicks: false },
                    border: { display: false, dash: [4, 4] }
                }
            }
        }
    });
}

function aplicarBadgeTendencia(idBadge, tendenciaObj, { menorPior = false } = {}) {
    const el = document.getElementById(idBadge);
    if (!el) return;

    el.classList.remove('trend-alta', 'trend-baixa');

    if (!tendenciaObj || typeof tendenciaObj.texto !== 'string') {
        el.textContent = 'Tendência desde última hora: --';
        el.title = '';
        return;
    }

    el.textContent = tendenciaObj.texto;
    el.title = tendenciaObj.texto;
    if (tendenciaObj.direcao === 'alta') {
        el.classList.add(menorPior ? 'trend-baixa' : 'trend-alta');
    } else if (tendenciaObj.direcao === 'baixa') {
        el.classList.add(menorPior ? 'trend-alta' : 'trend-baixa');
    }
}

function formatarValorComUnidadeLimite(valor, limiteConfig) {
    const op = limiteConfig && limiteConfig.operador === '<=' ? '≤' : '≥';
    const unRaw = (limiteConfig && limiteConfig.unidade) || '';
    const un = unRaw ? (unRaw === '%' || unRaw === 'ms' ? unRaw : ` ${unRaw}`) : '';
    return `${op} ${formatarValorLimite(valor)}${un}`;
}

function aplicarLimiteInline(idElemento, limiteConfig, rotuloGrupo = '') {
    const el = document.getElementById(idElemento);
    if (!el) return;

    const prefixoHtml = rotuloGrupo
        ? `<span class="limite-grupo-titulo">${escapeHtml(rotuloGrupo)}:</span> `
        : '';

    if (!limiteConfig || !limiteConfig.configurado) {
        el.innerHTML = `${prefixoHtml}<span class="val-neutro">Não configurado no BD</span>`;
        el.title = 'Limite não configurado no banco de dados';
        return;
    }

    const textoAtencao = formatarValorComUnidadeLimite(limiteConfig.atencao, limiteConfig);
    const textoCritico = formatarValorComUnidadeLimite(limiteConfig.critico, limiteConfig);
    const origem = limiteConfig.personalizado ? 'personalizado no BD' : 'padrão do BD';

    el.innerHTML = `${prefixoHtml}Atenção <strong class="val-atencao">${escapeHtml(textoAtencao)}</strong> <span class="limite-sep">•</span> Crítico <strong class="val-critico">${escapeHtml(textoCritico)}</strong>`;
    el.title = `${limiteConfig.componente || 'Componente'} (${origem})`;
}

function renderizarServerCard(instancia, statusServidor, maquina, motivosStatus = null) {
    const elNome = document.getElementById('servidor-monitorado-nome');
    const elId = document.getElementById('servidor-monitorado-id');
    const elSub = document.getElementById('servidor-monitorado-sub');
    const elStatus = document.getElementById('servidor-status');
    const elCaptura = document.getElementById('ultima-captura');

    if (instancia) {
        const nome = instancia.nome || instancia.identificador || 'Instância';
        if (elNome) elNome.textContent = nome;
        if (elId) elId.textContent = instancia.identificador ? `• ${instancia.identificador}` : '';
        if (elSub && instancia.empresa) {
            elSub.title = `Instância monitorada • ${instancia.empresa}`;
        }
    } else {
        if (elNome) elNome.textContent = 'Instância não identificada';
        if (elId) elId.textContent = '';
    }

    if (elStatus) {
        const cfg = statusServidor && ROTULO_STATUS_SERVIDOR[statusServidor];
        if (cfg) {
            elStatus.textContent = cfg.texto;
            elStatus.className = `server-status-badge ${cfg.classe}`.trim();
            if (Array.isArray(motivosStatus) && motivosStatus.length) {
                elStatus.title = `Motivo: ${motivosStatus.map(m => m.resumo).join(' | ')}`;
            } else if (statusServidor === 'estavel') {
                elStatus.title = 'Todas as métricas de rede estão dentro dos limites configurados';
            } else {
                elStatus.title = '';
            }
        } else {
            elStatus.textContent = 'Indisponível';
            elStatus.className = 'server-status-badge indisponivel';
            elStatus.title = '';
        }
    }

    if (elCaptura) {
        elCaptura.textContent = formatarDataHoraCaptura(maquina && maquina.ultimo_registro);
    }
}

function detectarModoRotaExterna(targetHost) {
    const hostLimpo = String(targetHost || '').trim();
    const provedor = ALVOS_PING_SAIDA_LOCAL[hostLimpo] || null;
    if (provedor) {
        return { modo: 'saida', ehSaida: true, host: hostLimpo, provedor };
    }
    return { modo: 'globalping', ehSaida: false, host: hostLimpo, provedor: null };
}

function avaliarRotaExternaGold(globalping, limites) {
    const regiao = globalping.regiao || 'BR';
    const perdaPacotes = globalping.perdaExternaPacotes;
    const perdaPct = globalping.perdaExternaPct;
    const latencia = globalping.latenciaExternaMs;
    const infoModo = detectarModoRotaExterna(globalping.targetHost);

    const limPing = limites && limites.pingRotaExterna && limites.pingRotaExterna.configurado
        ? limites.pingRotaExterna
        : null;
    const limPerda = limites && limites.perdaPacotesExterna && limites.perdaPacotesExterna.configurado
        ? limites.perdaPacotesExterna
        : null;

    const latTexto = latencia != null ? `${formatarNumero(latencia, 0)} ms` : '-- ms';
    const pctTexto = perdaPct != null ? `${formatarNumero(perdaPct, 1)}%` : '--';
    const pctPacotesTexto = perdaPacotes != null
        ? `${pctTexto} (${formatarNumero(perdaPacotes, 0)} pct)`
        : pctTexto;
    const origemSub = infoModo.ehSaida ? 'Ping de saída' : 'Globalping';
    const subtitulo = `${origemSub} • ${pctTexto} (${latTexto})`;

    const criticoLat = Boolean(limPing && latencia != null && Number(latencia) >= limPing.critico);
    const atencaoLat = Boolean(!criticoLat && limPing && latencia != null && Number(latencia) >= limPing.atencao);

    const criticoPerda = Boolean(limPerda && perdaPacotes != null && Number(perdaPacotes) >= limPerda.critico);
    const atencaoPerda = Boolean(!criticoPerda && limPerda && perdaPacotes != null && Number(perdaPacotes) >= limPerda.atencao);

    const classeLatencia = criticoLat ? 'estado-critico' : (atencaoLat ? 'estado-atencao' : '');
    const classePerda = criticoPerda ? 'estado-critico' : (atencaoPerda ? 'estado-atencao' : '');

    let classe = 'normal';
    let textoStatus = 'Normal';
    if (criticoLat || criticoPerda) {
        classe = 'critico';
        textoStatus = 'Crítico';
    } else if (atencaoLat || atencaoPerda) {
        classe = 'atencao';
        textoStatus = 'Atenção';
    }

    const destino = infoModo.ehSaida
        ? `Servidor → ${infoModo.host}`
        : (infoModo.host ? `${regiao} → ${infoModo.host}` : regiao);

    const destinoTitle = infoModo.ehSaida
        ? `Ping de saída (fallback local): Servidor → ${infoModo.host} (${infoModo.provedor})`
        : (infoModo.host
            ? `Ping de entrada (Globalping): Sonda ${regiao} → Servidor ${infoModo.host}`
            : `Ping de entrada (Globalping): Sonda ${regiao}`);

    return {
        modo: infoModo.modo,
        ehSaida: infoModo.ehSaida,
        classe,
        textoStatus,
        tituloBloco: infoModo.ehSaida ? 'Rota Externa • Ping de Saída' : 'Globalping • Rota Externa',
        tooltipBloco: infoModo.ehSaida
            ? 'Fallback local (NAT/CGNAT): o próprio servidor envia ping para a internet para medir latência e perda na rota de saída.'
            : 'Monitoramento externo via Globalping: sonda externa envia ping para o endereço público do servidor.',
        labelDestino: infoModo.ehSaida ? 'Direção / Destino' : 'Origem → Alvo',
        labelKpiPerda: infoModo.ehSaida ? 'Externa (Ping de saída)' : 'Externa (Globalping)',
        labelLegenda: infoModo.ehSaida
            ? 'Pacotes perdidos externos — Ping de saída'
            : 'Pacotes perdidos externos — Globalping',
        latTexto,
        pctPacotesTexto,
        destino,
        destinoTitle,
        classeLatencia,
        classePerda,
        textoSubtitulo: subtitulo
    };
}

function renderizarStatusGlobalping(blocoGlobalping, limites) {
    const elResumo = document.getElementById('globalping-summary');
    const elTitulo = document.getElementById('globalping-titulo');
    const elPill = document.getElementById('globalping-status-pill');
    const elPillText = document.getElementById('globalping-status-text');
    const elLat = document.getElementById('globalping-latencia-valor');
    const elPerda = document.getElementById('globalping-perda-valor');
    const elRegiaoLabel = document.getElementById('globalping-regiao-label');
    const elRegiao = document.getElementById('globalping-regiao-valor');
    const elKpiLabel = document.getElementById('perda-externa-kpi-label');
    const elLegenda = document.getElementById('legenda-perda-externa-texto');
    const elSub = document.getElementById('rede-rota-externa-sub');
    const elExtNum = document.getElementById('rede-pacotes-externos-num');

    if (!blocoGlobalping || !blocoGlobalping.ok || !blocoGlobalping.dados) {
        modoRotaExternaAtual = 'globalping';
        if (elResumo) elResumo.title = '';
        if (elTitulo) elTitulo.textContent = 'Rota Externa • Globalping';
        if (elPill) elPill.className = 'status-pill indisponivel';
        if (elPillText) elPillText.textContent = 'Indisponível';
        if (elLat) {
            elLat.textContent = '-- ms';
            elLat.className = '';
        }
        if (elPerda) {
            elPerda.textContent = '--';
            elPerda.className = '';
        }
        if (elRegiaoLabel) elRegiaoLabel.textContent = 'Origem → Alvo';
        if (elRegiao) {
            elRegiao.textContent = '--';
            elRegiao.title = '';
        }
        if (elKpiLabel) elKpiLabel.textContent = 'Externa (Rota externa)';
        if (elLegenda) elLegenda.textContent = 'Pacotes perdidos externos — Rota externa';
        if (elSub) elSub.textContent = (blocoGlobalping && blocoGlobalping.erro) || 'Sem leitura externa no Bucket Gold';
        if (elExtNum) elExtNum.textContent = '--';
        return;
    }

    const dados = blocoGlobalping.dados;
    const avaliacao = avaliarRotaExternaGold(dados, limites);
    modoRotaExternaAtual = avaliacao.modo;

    if (elResumo) elResumo.title = avaliacao.tooltipBloco;
    if (elTitulo) elTitulo.textContent = avaliacao.tituloBloco;
    if (elPill) elPill.className = `status-pill ${avaliacao.classe}`;
    if (elPillText) elPillText.textContent = avaliacao.textoStatus;
    if (elLat) {
        elLat.textContent = avaliacao.latTexto;
        elLat.className = avaliacao.classeLatencia;
    }
    if (elPerda) {
        elPerda.textContent = avaliacao.pctPacotesTexto;
        elPerda.className = avaliacao.classePerda;
    }
    if (elRegiaoLabel) elRegiaoLabel.textContent = avaliacao.labelDestino;
    if (elRegiao) {
        elRegiao.textContent = avaliacao.destino;
        elRegiao.title = avaliacao.destinoTitle;
    }
    if (elKpiLabel) elKpiLabel.textContent = avaliacao.labelKpiPerda;
    if (elLegenda) elLegenda.textContent = avaliacao.labelLegenda;
    if (elSub) elSub.textContent = avaliacao.textoSubtitulo;
    if (elExtNum) elExtNum.textContent = formatarNumero(dados.perdaExternaPacotes, 0);
}

function renderizarTodosLimites(limites) {
    const lim = limites || {};
    aplicarLimiteInline('ping-ext-limite-texto', lim.pingRotaExterna, 'Ping');
    aplicarLimiteInline('conexoes-limite-texto', lim.conexoesEstablished, 'ESTABLISHED');
    aplicarLimiteInline('perda-int-limite-texto', lim.perdaPacotesInterna, 'Local');
    aplicarLimiteInline('perda-ext-limite-texto', lim.perdaPacotesExterna, 'Externo');
    aplicarLimiteInline('vol-down-limite-texto', lim.volumeDownload, 'Download');
    aplicarLimiteInline('vol-up-limite-texto', lim.volumeUpload, 'Upload');
    aplicarLimiteInline('pac-down-limite-texto', lim.pacotesDownload, 'Download');
    aplicarLimiteInline('pac-up-limite-texto', lim.pacotesUpload, 'Upload');
}

function renderizarKpisEConexoes(payload) {
    const blocos = payload.blocos || {};
    const limites = payload.limites || {};

    // 1. Card de Perda de Pacotes (KPIs)
    const blocoPerda = blocos.perdaPacotes;
    if (!blocoPerda || !blocoPerda.ok || !blocoPerda.dados) {
        definirErroCard('.packet-card', (blocoPerda && blocoPerda.erro) || 'Métricas de perda de pacotes indisponíveis no Bucket Gold.');
    } else {
        limparErroCard('.packet-card');
        const dados = blocoPerda.dados;
        const elPerda = document.getElementById('rede-pacotes-perdidos-num');
        if (elPerda) elPerda.textContent = formatarNumero(dados.perdaLocalPacotes, 0);

        aplicarBadgeTendencia('perda-local-variacao-badge', dados.tendenciaLocal, { menorPior: false });
        aplicarBadgeTendencia('perda-externa-variacao-badge', dados.tendenciaExterna, { menorPior: false });
    }

    renderizarStatusGlobalping(blocos.globalping, limites);

    // 2. Card de Conexões Ativas (KPIs + Rosca)
    const blocoConexoes = blocos.conexoes;
    if (!blocoConexoes || !blocoConexoes.ok || !blocoConexoes.dados) {
        graficoConexoes = destruirGrafico(graficoConexoes);
        definirErroCard('.connections-card', (blocoConexoes && blocoConexoes.erro) || 'Métricas de conexões TCP indisponíveis no Bucket Gold.');
    } else {
        limparErroCard('.connections-card');
        const c = blocoConexoes.dados;

        const elEstSmall = document.getElementById('conexoes-est-small');
        const elEstPerc = document.getElementById('conexoes-est-perc');
        const elTimeSmall = document.getElementById('conexoes-time-small');
        const elTimePerc = document.getElementById('conexoes-time-perc');
        const elCloseSmall = document.getElementById('conexoes-close-small');
        const elClosePerc = document.getElementById('conexoes-close-perc');

        if (elEstSmall) elEstSmall.textContent = `${formatarNumero(c.established, 0)} conexões`;
        if (elEstPerc) elEstPerc.textContent = c.establishedPct != null ? `${formatarNumero(c.establishedPct, 1)}%` : '--';
        if (elTimeSmall) elTimeSmall.textContent = `${formatarNumero(c.timeWait, 0)} conexões`;
        if (elTimePerc) elTimePerc.textContent = c.timeWaitPct != null ? `${formatarNumero(c.timeWaitPct, 1)}%` : '--';
        if (elCloseSmall) elCloseSmall.textContent = `${formatarNumero(c.closeWait, 0)} conexões`;
        if (elClosePerc) elClosePerc.textContent = c.closeWaitPct != null ? `${formatarNumero(c.closeWaitPct, 1)}%` : '--';

        aplicarBadgeTendencia('conexoes-variacao-badge', c.tendenciaEstablished, { menorPior: true });

        graficoConexoes = destruirGrafico(graficoConexoes);
        graficoConexoes = criarGraficoConexoes([c.established, c.timeWait, c.closeWait]);
    }

    // 3. Card de Tráfego (KPIs de Volume e Pacotes)
    const blocoTrafego = blocos.trafego;
    if (!blocoTrafego || !blocoTrafego.ok || !blocoTrafego.dados) {
        definirErroCard('#card-volume-dados', (blocoTrafego && blocoTrafego.erro) || 'Métricas de volume de dados indisponíveis no Bucket Gold.');
        definirErroCard('#card-pacotes-rede', (blocoTrafego && blocoTrafego.erro) || 'Métricas de pacotes de rede indisponíveis no Bucket Gold.');
    } else {
        limparErroCard('#card-volume-dados');
        limparErroCard('#card-pacotes-rede');
        const t = blocoTrafego.dados;

        const elVolDown = document.getElementById('rede-vol-download');
        const elVolUp = document.getElementById('rede-vol-upload');
        const elPacDown = document.getElementById('rede-pac-download');
        const elPacUp = document.getElementById('rede-pac-upload');

        if (elVolDown) elVolDown.textContent = formatarNumero(t.volumeDownloadMbM, 2);
        if (elVolUp) elVolUp.textContent = formatarNumero(t.volumeUploadMbM, 2);
        if (elPacDown) elPacDown.textContent = formatarNumero(t.pacotesDownloadMilM, 2);
        if (elPacUp) elPacUp.textContent = formatarNumero(t.pacotesUploadMilM, 2);

        aplicarBadgeTendencia('vol-down-variacao-badge', t.tendenciaVolumeDownload, { menorPior: true });
        aplicarBadgeTendencia('vol-up-variacao-badge', t.tendenciaVolumeUpload, { menorPior: true });
        aplicarBadgeTendencia('pac-down-variacao-badge', t.tendenciaPacotesDownload, { menorPior: true });
        aplicarBadgeTendencia('pac-up-variacao-badge', t.tendenciaPacotesUpload, { menorPior: true });
    }
}

function atualizarBadgesPeriodoGraficos(periodo, resolucao) {
    const resTxt = resolucao && ROTULO_RESOLUCAO[resolucao];
    const rotulo = resTxt
        ? `Gráfico: ${periodo} (${resTxt})`
        : (ROTULO_PERIODO_GRAFICO[periodo] || `Gráfico: ${periodo}`);
    document.querySelectorAll('[data-badge-periodo]').forEach(el => {
        el.textContent = rotulo;
    });
}

function renderizarApenasGraficos(series, periodo, limites) {
    atualizarBadgesPeriodoGraficos(periodo, series && series.resolucao);

    const lim = limites || limitesAtuais || {};
    const labels = (series && Array.isArray(series.labels)) ? series.labels : [];
    const timestamps = (series && Array.isArray(series.timestamps)) ? series.timestamps : [];
    const semDados = !series || !series.ok || !labels.length;
    const msgErro = (series && series.erro) || 'Sem histórico disponível no Bucket Gold para este intervalo.';

    if (semDados) {
        graficoPerda = destruirGrafico(graficoPerda);
        graficoTrafegoMb = destruirGrafico(graficoTrafegoMb);
        graficoTrafegoPacotes = destruirGrafico(graficoTrafegoPacotes);

        renderizarEixoX('axis-pacotes-perdidos', []);
        renderizarEixoX('axis-trafego-mb', []);
        renderizarEixoX('axis-trafego-pacotes', []);

        definirErroGrafico('wrap-grafico-pacotes-perdidos', msgErro);
        definirErroGrafico('wrap-grafico-trafego-mb', msgErro);
        definirErroGrafico('wrap-grafico-trafego-pacotes', msgErro);
        return;
    }

    limparErroGrafico('wrap-grafico-pacotes-perdidos');
    limparErroGrafico('wrap-grafico-trafego-mb');
    limparErroGrafico('wrap-grafico-trafego-pacotes');

    // Gráfico 1: Perda de pacotes (Local + Rota Externa do Gold)
    const configLimitesPerda = extrairConfigLimitesGrafico([
        { cfg: lim.perdaPacotesInterna, prefixo: 'Local', usarParaFaixa: true },
        { cfg: lim.perdaPacotesExterna, prefixo: 'Ext' }
    ]);
    const labelSerieExterna = modoRotaExternaAtual === 'saida'
        ? 'Pacotes perdidos externos (Ping de saída)'
        : 'Pacotes perdidos externos (Globalping)';
    graficoPerda = destruirGrafico(graficoPerda);
    graficoPerda = criarGraficoRede('grafico-pacotes-perdidos', labels, series.perda_local_pacotes || [], {
        cor: '#e54d15',
        label: 'Pacotes perdidos (interno)',
        unidade: 'pacotes',
        dadosExternos: series.perda_externa_pacotes || [],
        corExterna: '#7c3aed',
        labelExterna: labelSerieExterna,
        unidadeExterna: 'pacotes',
        timestamps: timestamps,
        configLimites: configLimitesPerda
    });
    renderizarEixoX('axis-pacotes-perdidos', labels);

    // Gráfico 2: Volume de dados (MB/m)
    const configLimitesVolume = extrairConfigLimitesGrafico([
        { cfg: lim.volumeDownload, prefixo: 'Down' },
        { cfg: lim.volumeUpload, prefixo: 'Up' }
    ]);
    graficoTrafegoMb = destruirGrafico(graficoTrafegoMb);
    graficoTrafegoMb = criarGraficoRedeDuasLinhas(
        'grafico-trafego-mb',
        labels,
        series.volume_download_mb_m || [],
        series.volume_upload_mb_m || [],
        'MB/m',
        timestamps,
        configLimitesVolume
    );
    renderizarEixoX('axis-trafego-mb', labels);

    // Gráfico 3: Pacotes de rede (mil pacotes/m)
    const configLimitesPacotes = extrairConfigLimitesGrafico([
        { cfg: lim.pacotesDownload, prefixo: 'Down' },
        { cfg: lim.pacotesUpload, prefixo: 'Up' }
    ]);
    graficoTrafegoPacotes = destruirGrafico(graficoTrafegoPacotes);
    graficoTrafegoPacotes = criarGraficoRedeDuasLinhas(
        'grafico-trafego-pacotes',
        labels,
        series.pacotes_download_mil_m || [],
        series.pacotes_upload_mil_m || [],
        'mil pacotes/m',
        timestamps,
        configLimitesPacotes
    );
    renderizarEixoX('axis-trafego-pacotes', labels);
}

function exibirErroGeralDashboard(mensagem) {
    limitesAtuais = null;
    renderizarServerCard(null, null, null);
    renderizarStatusGlobalping({ ok: false, erro: mensagem }, null);
    renderizarTodosLimites(null);

    graficoConexoes = destruirGrafico(graficoConexoes);
    graficoPerda = destruirGrafico(graficoPerda);
    graficoTrafegoMb = destruirGrafico(graficoTrafegoMb);
    graficoTrafegoPacotes = destruirGrafico(graficoTrafegoPacotes);

    definirErroCard('.packet-card', mensagem);
    definirErroCard('.connections-card', mensagem);
    definirErroCard('#card-volume-dados', mensagem);
    definirErroCard('#card-pacotes-rede', mensagem);
}

function obterParametrosInstancia() {
    const paramsUrl = new URLSearchParams(window.location.search);
    const identificador = (paramsUrl.get('identificador')
        || sessionStorage.getItem('SERVIDOR_SELECIONADO_IDENTIFICADOR')
        || '').trim();
    const idEmpresa = (paramsUrl.get('idEmpresa')
        || sessionStorage.getItem('FK_EMPRESA')
        || sessionStorage.getItem('ID_EMPRESA')
        || '').trim();
    return { identificador, idEmpresa };
}

async function carregarDashboardRede({ periodo = periodoAtual, apenasGraficos = false, forcarAtualizacao = false } = {}) {
    periodoAtual = periodo;
    const reqId = ++requisicaoAtual;
    const { identificador, idEmpresa } = obterParametrosInstancia();

    if (!identificador && !idEmpresa) {
        exibirErroGeralDashboard('Nenhuma instância selecionada. Volte ao Painel e escolha um servidor para monitorar.');
        return;
    }

    const qs = new URLSearchParams({ periodo: periodoAtual });
    if (identificador) qs.set('identificador', identificador);
    if (idEmpresa) qs.set('idEmpresa', idEmpresa);
    if (forcarAtualizacao) qs.set('atualizar', '1');

    try {
        const resposta = await fetch(`/api/dashboard/rede?${qs.toString()}`, { cache: 'no-store' });
        const payload = await resposta.json().catch(() => ({}));

        if (reqId !== requisicaoAtual) return;

        if (!resposta.ok) {
            const msg = payload.erro || `Falha ao consultar dados da Dashboard de Rede (HTTP ${resposta.status}).`;
            if (apenasGraficos && kpisInicializados) {
                renderizarApenasGraficos({ ok: false, erro: msg, labels: [] }, periodoAtual, limitesAtuais);
            } else {
                exibirErroGeralDashboard(msg);
            }
            return;
        }

        if (payload.limites) {
            limitesAtuais = payload.limites;
            renderizarTodosLimites(limitesAtuais);
        }

        if (!apenasGraficos || !kpisInicializados) {
            renderizarServerCard(payload.instancia, payload.statusServidor, payload.maquina, payload.motivosStatus);
            renderizarKpisEConexoes(payload);
            kpisInicializados = true;
        }

        renderizarApenasGraficos(payload.series, payload.periodo || periodoAtual, limitesAtuais);
    } catch (erro) {
        if (reqId !== requisicaoAtual) return;
        console.error('[dashboard-rede] Erro de comunicação com a API:', erro);
        const msg = 'Não foi possível conectar ao servidor para carregar os dados de rede do Bucket Gold.';
        if (apenasGraficos && kpisInicializados) {
            renderizarApenasGraficos({ ok: false, erro: msg, labels: [] }, periodoAtual, limitesAtuais);
        } else {
            exibirErroGeralDashboard(msg);
        }
    }
}

function redimensionarGraficos(atrasoMs = 60) {
    if (timerResizeGraficos) {
        clearTimeout(timerResizeGraficos);
    }
    timerResizeGraficos = setTimeout(() => {
        timerResizeGraficos = null;
        requestAnimationFrame(() => {
            [graficoConexoes, graficoPerda, graficoTrafegoMb, graficoTrafegoPacotes].forEach(grafico => {
                if (grafico && typeof grafico.resize === 'function') {
                    grafico.resize();
                }
            });
        });
    }, atrasoMs);
}

function configurarObservadorRedimensionamento() {
    const aoRedimensionar = () => {
        if (window.scrollX > 0) {
            window.scrollTo({ left: 0 });
        }
        redimensionarGraficos(80);
    };

    window.addEventListener('resize', aoRedimensionar);
    window.addEventListener('orientationchange', () => redimensionarGraficos(140));

    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', aoRedimensionar);
    }

    if (typeof ResizeObserver !== 'undefined') {
        observadorResizeGraficos = new ResizeObserver(() => {
            redimensionarGraficos(50);
        });

        [
            'wrap-grafico-pacotes-perdidos',
            'wrap-grafico-conexoes',
            'wrap-grafico-trafego-mb',
            'wrap-grafico-trafego-pacotes'
        ].forEach(id => {
            const el = document.getElementById(id);
            if (el) observadorResizeGraficos.observe(el);
        });
    }
}

function configurarBotaoVoltar() {
    const btnVoltar = document.getElementById('btn-voltar-geral');
    if (!btnVoltar) return;

    btnVoltar.addEventListener('click', () => {
        const { identificador } = obterParametrosInstancia();
        const destino = identificador
            ? `./dashboard-geral.html?identificador=${encodeURIComponent(identificador)}`
            : './dashboard-geral.html';
        window.location.href = destino;
    });
}

function configurarFiltroPeriodoGraficos() {
    const botoes = document.querySelectorAll('.period-btn');
    botoes.forEach(btn => {
        btn.addEventListener('click', () => {
            const novoPeriodo = btn.dataset.period;
            if (!novoPeriodo || novoPeriodo === periodoAtual) return;

            botoes.forEach(b => {
                const ativo = b === btn;
                b.classList.toggle('active', ativo);
                b.setAttribute('aria-pressed', String(ativo));
            });

            carregarDashboardRede({ periodo: novoPeriodo, apenasGraficos: true });
        });
    });
}

function configurarBotaoTelaCheia() {
    const btn = document.getElementById('btn-tela-cheia');
    const raizTelaCheia = document.documentElement;
    if (!btn || !raizTelaCheia) return;

    function obterElementoFullscreen() {
        return document.fullscreenElement || document.webkitFullscreenElement || null;
    }

    function estaEmTelaCheia() {
        return Boolean(obterElementoFullscreen()) || document.body.classList.contains('modo-tela-cheia');
    }

    function sincronizarEstado() {
        const ativo = estaEmTelaCheia();
        btn.textContent = ativo ? 'Sair da tela cheia' : 'Tela cheia';
        btn.setAttribute('aria-pressed', String(ativo));
        btn.classList.toggle('is-fullscreen', ativo);
        redimensionarGraficos(80);
    }

    async function sairTelaCheia() {
        if (obterElementoFullscreen()) {
            try {
                if (document.exitFullscreen) {
                    await document.exitFullscreen();
                } else if (document.webkitExitFullscreen) {
                    document.webkitExitFullscreen();
                }
            } catch (erro) {
                console.warn('Erro ao sair da tela cheia:', erro);
            }
        }
        document.body.classList.remove('modo-tela-cheia');
        sincronizarEstado();
    }

    async function entrarTelaCheia() {
        document.body.classList.add('modo-tela-cheia');
        try {
            if (raizTelaCheia.requestFullscreen) {
                await raizTelaCheia.requestFullscreen();
            } else if (raizTelaCheia.webkitRequestFullscreen) {
                raizTelaCheia.webkitRequestFullscreen();
            }
        } catch (erro) {
            console.warn('Fallback para modo tela cheia sem API nativa:', erro);
        }
        sincronizarEstado();
    }

    btn.addEventListener('click', () => {
        if (estaEmTelaCheia()) {
            sairTelaCheia();
        } else {
            entrarTelaCheia();
        }
    });

    document.addEventListener('fullscreenchange', () => {
        if (!obterElementoFullscreen()) {
            document.body.classList.remove('modo-tela-cheia');
        }
        sincronizarEstado();
    });

    document.addEventListener('webkitfullscreenchange', () => {
        if (!obterElementoFullscreen()) {
            document.body.classList.remove('modo-tela-cheia');
        }
        sincronizarEstado();
    });

    document.addEventListener('keydown', e => {
        if (e.key === 'F11' && estaEmTelaCheia()) {
            e.preventDefault();
            sairTelaCheia();
            return;
        }

        const menuOverlay = document.getElementById('menu-overlay');
        const modalMenuAberto = Boolean(menuOverlay && !menuOverlay.hidden);
        if (e.key === 'Escape' && document.body.classList.contains('modo-tela-cheia') && !modalMenuAberto) {
            sairTelaCheia();
        }
    });

    sincronizarEstado();
}

document.addEventListener('DOMContentLoaded', () => {
    configurarBotaoVoltar();
    configurarFiltroPeriodoGraficos();
    configurarBotaoTelaCheia();
    configurarObservadorRedimensionamento();

    // Carregamento inicial completo (BD + Bucket Gold) e atualização automática a cada 3 minutos
    carregarDashboardRede({ periodo: '1h', apenasGraficos: false });
    setInterval(() => {
        carregarDashboardRede({ periodo: periodoAtual, apenasGraficos: false, forcarAtualizacao: true });
    }, 180000);
});
