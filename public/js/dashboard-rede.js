// Dashboard de Rede (Analista de Infraestrutura/TI — Luciana)
// Integrada exclusivamente ao Bucket Gold (S3 via API Express) e ao MySQL (instância e limites de alerta).

let graficoConexoes = null;
let graficoPerda = null;
let graficoTrafegoMb = null;
let graficoTrafegoPacotes = null;

let periodoAtual = '1h';
let requisicaoAtual = 0;
let kpisInicializados = false;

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
    return Number.isInteger(num) ? String(num) : num.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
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
        timestamps = null
    } = {}
) {
    const canvas = document.getElementById(idCanvas);
    if (!canvas || typeof Chart === 'undefined') return null;

    const raioPonto = calcularRaioPonto(labels.length);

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
        options: {
            responsive: true,
            maintainAspectRatio: false,
            resizeDelay: 50,
            animation: { duration: 280 },
            interaction: {
                mode: 'index',
                intersect: false
            },
            layout: { padding: { top: 4, right: 4, bottom: 0, left: 0 } },
            plugins: {
                legend: { display: false },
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
                    ticks: {
                        display: true,
                        color: '#8c97b0',
                        font: { size: 9, family: "'Outfit', sans-serif", weight: '500' },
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
            resizeDelay: 50,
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

function criarGraficoRedeDuasLinhas(idCanvas, labels, dadosDownload, dadosUpload, unidade = 'MB/m', timestamps = null) {
    const canvas = document.getElementById(idCanvas);
    if (!canvas || typeof Chart === 'undefined') return null;

    const validos = [...dadosDownload, ...dadosUpload].filter(v => Number.isFinite(Number(v))).map(Number);
    const maxVal = validos.length ? Math.max(...validos) : 0;
    const suggestedMax = maxVal > 0 ? Math.ceil((maxVal * 1.2) / 5) * 5 : 10;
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
        options: {
            responsive: true,
            maintainAspectRatio: false,
            resizeDelay: 50,
            animation: { duration: 280 },
            interaction: {
                mode: 'index',
                intersect: false
            },
            layout: { padding: { top: 4, right: 6, bottom: 0, left: 0 } },
            plugins: {
                legend: { display: false },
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
                        font: { size: 9, family: "'Outfit', sans-serif", weight: '500' },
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
        return;
    }

    el.textContent = tendenciaObj.texto;
    if (tendenciaObj.direcao === 'alta') {
        el.classList.add(menorPior ? 'trend-baixa' : 'trend-alta');
    } else if (tendenciaObj.direcao === 'baixa') {
        el.classList.add(menorPior ? 'trend-alta' : 'trend-baixa');
    }
}

function formatarTextoLimite(rotulo, valor, limiteConfig) {
    const op = limiteConfig && limiteConfig.operador === '<=' ? '≤' : '≥';
    const unRaw = (limiteConfig && limiteConfig.unidade) || '';
    const un = unRaw ? (unRaw === '%' || unRaw === 'ms' ? unRaw : ` ${unRaw}`) : '';
    return `${rotulo} ${op} ${formatarValorLimite(valor)}${un}`;
}

function aplicarBadgesLimite(idAtencao, idCritico, limiteConfig, prefixo = '') {
    const elAtencao = document.getElementById(idAtencao);
    const elCritico = document.getElementById(idCritico);
    if (!elAtencao && !elCritico) return;

    if (!limiteConfig || !limiteConfig.configurado) {
        if (elAtencao) {
            elAtencao.textContent = `${prefixo}Limite: Não configurado no BD`;
            elAtencao.className = 'badge badge-nao-configurado';
            elAtencao.hidden = false;
        }
        if (elCritico) {
            elCritico.hidden = true;
        }
        return;
    }

    const sufixoOrigem = limiteConfig.personalizado ? ' (personalizado no BD)' : ' (padrão do BD)';
    if (elAtencao) {
        elAtencao.hidden = false;
        elAtencao.className = 'badge badge-atencao';
        elAtencao.textContent = `${prefixo}${formatarTextoLimite('Atenção', limiteConfig.atencao, limiteConfig)}`;
        elAtencao.title = `${limiteConfig.componente || 'Componente'}${sufixoOrigem}`;
    }
    if (elCritico) {
        elCritico.hidden = false;
        elCritico.className = 'badge badge-critico';
        elCritico.textContent = `${prefixo}${formatarTextoLimite('Crítico', limiteConfig.critico, limiteConfig)}`;
        elCritico.title = `${limiteConfig.componente || 'Componente'}${sufixoOrigem}`;
    }
}

function renderizarTopbarInstancia(instancia, statusServidor) {
    const badge = document.getElementById('servidor-monitorado-badge');
    const elNome = document.getElementById('servidor-monitorado-nome');
    const elId = document.getElementById('servidor-monitorado-id');

    if (badge) {
        badge.classList.remove('critico', 'atencao', 'estavel');
        if (statusServidor) {
            badge.classList.add(statusServidor);
        }
    }

    if (instancia) {
        if (elNome) elNome.textContent = instancia.nome || instancia.identificador || 'Instância';
        if (elId) elId.textContent = instancia.identificador ? `• ${instancia.identificador}` : '';
        if (badge && instancia.empresa) {
            badge.title = `Instância monitorada • ${instancia.empresa}`;
        }
    } else {
        if (elNome) elNome.textContent = 'Instância não identificada';
        if (elId) elId.textContent = '';
    }
}

function avaliarRotaExternaGold(globalping, limites) {
    const regiao = globalping.regiao || 'BR';
    const perdaPacotes = globalping.perdaExternaPacotes;
    const perdaPct = globalping.perdaExternaPct;
    const latencia = globalping.latenciaExternaMs;

    const limPing = limites && limites.pingRotaExterna && limites.pingRotaExterna.configurado
        ? limites.pingRotaExterna
        : null;
    const limPerda = limites && limites.perdaPacotesExterna && limites.perdaPacotesExterna.configurado
        ? limites.perdaPacotesExterna
        : null;

    const latTexto = latencia != null ? `${formatarNumero(latencia, 0)}ms` : '--';
    const pctTexto = perdaPct != null ? `${formatarNumero(perdaPct, 1)}%` : '--';
    const subtitulo = `Atualização 3m (Gold) • ${pctTexto} (${latTexto})`;

    const criticoLat = limPing && latencia != null && Number(latencia) >= limPing.critico;
    const criticoPerda = limPerda && perdaPacotes != null && Number(perdaPacotes) >= limPerda.critico;
    if (criticoLat || criticoPerda) {
        return {
            classe: 'critico',
            textoPill: `Rota Externa ${regiao}: Crítico (${latTexto} • ${pctTexto})`,
            textoSubtitulo: subtitulo
        };
    }

    const atencaoLat = limPing && latencia != null && Number(latencia) >= limPing.atencao;
    const atencaoPerda = limPerda && perdaPacotes != null && Number(perdaPacotes) >= limPerda.atencao;
    if (atencaoLat || atencaoPerda) {
        return {
            classe: 'atencao',
            textoPill: `Rota Externa ${regiao}: Atenção (${latTexto})`,
            textoSubtitulo: subtitulo
        };
    }

    return {
        classe: 'normal',
        textoPill: `Rota Externa ${regiao}: Normal (${latTexto})`,
        textoSubtitulo: subtitulo
    };
}

function renderizarStatusGlobalping(blocoGlobalping, limites) {
    const elPill = document.getElementById('globalping-status-pill');
    const elPillText = document.getElementById('globalping-status-text');
    const elSub = document.getElementById('rede-rota-externa-sub');
    const elExtNum = document.getElementById('rede-pacotes-externos-num');

    if (!blocoGlobalping || !blocoGlobalping.ok || !blocoGlobalping.dados) {
        if (elPill) elPill.className = 'status-pill indisponivel';
        if (elPillText) elPillText.textContent = 'Rota Externa: indisponível no Gold';
        if (elSub) elSub.textContent = (blocoGlobalping && blocoGlobalping.erro) || 'Sem leitura Globalping no Bucket Gold';
        if (elExtNum) elExtNum.textContent = '--';
        return;
    }

    const dados = blocoGlobalping.dados;
    const avaliacao = avaliarRotaExternaGold(dados, limites);

    if (elPill) elPill.className = `status-pill ${avaliacao.classe}`;
    if (elPillText) elPillText.textContent = avaliacao.textoPill;
    if (elSub) elSub.textContent = avaliacao.textoSubtitulo;
    if (elExtNum) elExtNum.textContent = formatarNumero(dados.perdaExternaPacotes, 0);
}

function renderizarTodosLimites(limites) {
    const lim = limites || {};
    aplicarBadgesLimite('ping-ext-limite-atencao', 'ping-ext-limite-critico', lim.pingRotaExterna, 'Ping Ext: ');
    aplicarBadgesLimite('conexoes-limite-atencao', 'conexoes-limite-critico', lim.conexoesEstablished);
    aplicarBadgesLimite('perda-int-limite-atencao', 'perda-int-limite-critico', lim.perdaPacotesInterna);
    aplicarBadgesLimite('perda-ext-limite-atencao', 'perda-ext-limite-critico', lim.perdaPacotesExterna);
    aplicarBadgesLimite('vol-down-limite-atencao', 'vol-down-limite-critico', lim.volumeDownload);
    aplicarBadgesLimite('vol-up-limite-atencao', 'vol-up-limite-critico', lim.volumeUpload);
    aplicarBadgesLimite('pac-down-limite-atencao', 'pac-down-limite-critico', lim.pacotesDownload);
    aplicarBadgesLimite('pac-up-limite-atencao', 'pac-up-limite-critico', lim.pacotesUpload);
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

function renderizarApenasGraficos(series, periodo) {
    atualizarBadgesPeriodoGraficos(periodo, series && series.resolucao);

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

    // Gráfico 1: Perda de pacotes (Local + Globalping do Gold)
    graficoPerda = destruirGrafico(graficoPerda);
    graficoPerda = criarGraficoRede('grafico-pacotes-perdidos', labels, series.perda_local_pacotes || [], {
        cor: '#e54d15',
        label: 'Pacotes perdidos (interno)',
        unidade: 'pacotes',
        dadosExternos: series.perda_externa_pacotes || [],
        corExterna: '#7c3aed',
        labelExterna: 'Pacotes perdidos externos (Globalping)',
        unidadeExterna: 'pacotes',
        timestamps: timestamps
    });
    renderizarEixoX('axis-pacotes-perdidos', labels);

    // Gráfico 2: Volume de dados (MB/m)
    graficoTrafegoMb = destruirGrafico(graficoTrafegoMb);
    graficoTrafegoMb = criarGraficoRedeDuasLinhas(
        'grafico-trafego-mb',
        labels,
        series.volume_download_mb_m || [],
        series.volume_upload_mb_m || [],
        'MB/m',
        timestamps
    );
    renderizarEixoX('axis-trafego-mb', labels);

    // Gráfico 3: Pacotes de rede (mil pacotes/m)
    graficoTrafegoPacotes = destruirGrafico(graficoTrafegoPacotes);
    graficoTrafegoPacotes = criarGraficoRedeDuasLinhas(
        'grafico-trafego-pacotes',
        labels,
        series.pacotes_download_mil_m || [],
        series.pacotes_upload_mil_m || [],
        'mil pacotes/m',
        timestamps
    );
    renderizarEixoX('axis-trafego-pacotes', labels);
}

function exibirErroGeralDashboard(mensagem) {
    renderizarTopbarInstancia(null, null);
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
                renderizarApenasGraficos({ ok: false, erro: msg, labels: [] }, periodoAtual);
            } else {
                exibirErroGeralDashboard(msg);
            }
            return;
        }

        if (!apenasGraficos || !kpisInicializados) {
            renderizarTopbarInstancia(payload.instancia, payload.statusServidor);
            renderizarTodosLimites(payload.limites);
            renderizarKpisEConexoes(payload);
            kpisInicializados = true;
        }

        renderizarApenasGraficos(payload.series, payload.periodo || periodoAtual);
    } catch (erro) {
        if (reqId !== requisicaoAtual) return;
        console.error('[dashboard-rede] Erro de comunicação com a API:', erro);
        const msg = 'Não foi possível conectar ao servidor para carregar os dados de rede do Bucket Gold.';
        if (apenasGraficos && kpisInicializados) {
            renderizarApenasGraficos({ ok: false, erro: msg, labels: [] }, periodoAtual);
        } else {
            exibirErroGeralDashboard(msg);
        }
    }
}

function redimensionarGraficos() {
    setTimeout(() => {
        [graficoConexoes, graficoPerda, graficoTrafegoMb, graficoTrafegoPacotes].forEach(grafico => {
            if (grafico && typeof grafico.resize === 'function') {
                grafico.resize();
            }
        });
    }, 60);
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
        redimensionarGraficos();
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
    configurarFiltroPeriodoGraficos();
    configurarBotaoTelaCheia();

    // Carregamento inicial completo (BD + Bucket Gold) e atualização automática a cada 3 minutos
    carregarDashboardRede({ periodo: '1h', apenasGraficos: false });
    setInterval(() => {
        carregarDashboardRede({ periodo: periodoAtual, apenasGraficos: false, forcarAtualizacao: true });
    }, 180000);

    window.addEventListener('resize', () => {
        if (window.scrollX > 0) {
            window.scrollTo({ left: 0 });
        }
    });
});
