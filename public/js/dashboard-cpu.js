const CORES_NUCLEOS = ['#3b82f6', '#8b5cf6', '#f59e0b', '#10b981', '#0284c7', '#e54d15'];
const MINUTOS_AMOSTRA = [0, 5, 10, 15, 20, 22, 23, 24, 25, 26, 27, 28, 29, 30];

const PROCESSOS_SIMULADOS = [
    {
        pid: 6421,
        nome: 'export-worker',
        cpu: 71,
        normal: 2,
        ram: 5.2,
        usuario: 'svc-export',
        inicio: '13:42:08',
        historico: [4, 5, 6, 7, 12, 18, 62, 69, 74, 72, 70, 71, 73, 71]
    },
    {
        pid: 3029,
        nome: 'checkout-api',
        cpu: 10.2,
        normal: 12.4,
        ram: 2.7,
        usuario: 'svc-checkout',
        inicio: '08:00:00',
        historico: [9, 10, 8, 10, 12, 11, 10, 10, 12, 11, 10, 9, 10, 10.2]
    },
    {
        pid: 1094,
        nome: 'catalog-db',
        cpu: 6.4,
        normal: 8.1,
        ram: 7.5,
        usuario: 'svc-database',
        inicio: '07:58:00',
        historico: [5, 6, 7, 6, 7, 8, 9, 8, 7, 8, 7, 6, 6, 6.4]
    },
    {
        pid: 2108,
        nome: 'cache',
        cpu: 2.8,
        normal: 3.2,
        ram: 1.1,
        usuario: 'svc-cache',
        inicio: '07:59:00',
        historico: [2, 2, 3, 2, 3, 3, 4, 3, 3, 3, 2, 3, 3, 2.8]
    },
    {
        pid: 847,
        nome: 'web-proxy',
        cpu: 1.6,
        normal: 2.1,
        ram: 0.4,
        usuario: 'svc-web',
        inicio: '07:58:30',
        historico: [1, 1, 2, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 1.6]
    }
];

const FATORES_NORMAIS = [0.7, 0.8, 0.9, 0.85, 1, 1, 0.9, 0.8, 0.95, 1, 0.9, 0.95, 1, 1];
const SERIE_SERVIDOR_ALTA = [28, 34, 32, 39, 40, 44, 88, 93, 98, 96, 95, 94, 96, 94];
const SERIE_SERVIDOR_NORMAL = [25, 28, 30, 27, 31, 34, 32, 30, 35, 32, 31, 33, 35, 34];

const estadoCpu = {
    cenario: 'high',
    pidSelecionado: 6421
};

let graficosAtivos = [];

function formatarNumeroBr(valor) {
    return Number(valor).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
}

function formatarPorcentagem(valor) {
    return `${formatarNumeroBr(valor)}%`;
}

function obterNomeServidor() {
    const daSessao = sessionStorage.getItem('NOME_SERVIDOR');
    if (daSessao && daSessao.trim()) return daSessao.trim();
    if (typeof obterServidorAtual === 'function') {
        const servidor = obterServidorAtual();
        if (servidor && servidor.nome) return servidor.nome;
    }
    return 'checkout-01';
}

function obterCpuProcesso(processo) {
    return estadoCpu.cenario === 'high' ? processo.cpu : processo.normal;
}

function obterProcessosOrdenados() {
    return [...PROCESSOS_SIMULADOS].sort((a, b) => obterCpuProcesso(b) - obterCpuProcesso(a));
}

function montarSerieTemporal(valores, limiteMinuto = 30) {
    return MINUTOS_AMOSTRA.map((minuto, idx) => ({
        x: minuto,
        y: minuto <= limiteMinuto ? valores[idx] : null
    }));
}

function criarOpcoesGraficoLinha(maximoY, emPorcentagem = false) {
    const fonteGrande = window.innerWidth >= 1700;
    return {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: 'nearest', intersect: false },
        plugins: {
            legend: { display: false },
            tooltip: {
                callbacks: {
                    title: (items) => `14:${String(items[0].parsed.x).padStart(2, '0')}`,
                    label: (ctx) => `${ctx.dataset.label}: ${emPorcentagem ? formatarPorcentagem(ctx.parsed.y) : `${ctx.parsed.y} threads`}`
                }
            }
        },
        scales: {
            x: {
                type: 'linear',
                min: 0,
                max: 30,
                grid: { display: false },
                ticks: {
                    stepSize: 10,
                    color: '#6b7486',
                    font: { family: 'Outfit', size: fonteGrande ? 13 : 11 },
                    callback: (v) => `14:${String(v).padStart(2, '0')}`
                }
            },
            y: {
                min: 0,
                max: maximoY,
                border: { display: false },
                grid: { color: '#e6e9ef' },
                ticks: {
                    stepSize: emPorcentagem ? 25 : 2,
                    color: '#6b7486',
                    font: { family: 'Outfit', size: fonteGrande ? 12 : 10 },
                    callback: (v) => (emPorcentagem ? `${v}%` : v)
                }
            }
        }
    };
}

function criarDatasetLinha(label, data, cor) {
    return {
        label,
        data,
        borderColor: cor,
        backgroundColor: cor,
        borderWidth: 2,
        pointRadius: 0,
        pointHoverRadius: 4,
        tension: 0,
        spanGaps: false
    };
}

function renderizarNucleos(nucleos) {
    const container = document.getElementById('lista-nucleos');
    if (!container) return;

    container.innerHTML = nucleos.map((valor, indice) => {
        const cor = CORES_NUCLEOS[indice % CORES_NUCLEOS.length];
        const largura = Math.max(0, Math.min(100, Number(valor) || 0));
        return `
            <div class="core-item">
                <div class="core-header">
                    <span class="core-name">Core ${indice + 1}</span>
                    <span class="core-value">${formatarPorcentagem(valor)}</span>
                </div>
                <div class="core-bar-bg">
                    <div class="core-bar-fill" style="width: ${largura}%; background-color: ${cor}"></div>
                </div>
            </div>
        `;
    }).join('');
}

function renderizarGraficos(processoSelecionado) {
    graficosAtivos.forEach((grafico) => grafico.destroy());
    graficosAtivos = [];

    if (typeof Chart === 'undefined') return;

    const emDisputa = estadoCpu.cenario === 'high';
    const desatualizado = estadoCpu.cenario === 'stale';
    const limiteMinuto = desatualizado ? 22 : 30;

    const serieProcesso = emDisputa
        ? processoSelecionado.historico
        : FATORES_NORMAIS.map((fator) => Number((processoSelecionado.normal * fator).toFixed(1)));

    const linhaReferencia = criarDatasetLinha('Referência de atenção (85%)', [{ x: 0, y: 85 }, { x: 30, y: 85 }], '#9ca3af');
    linhaReferencia.borderDash = [4, 4];
    linhaReferencia.borderWidth = 1;

    const canvasCpu = document.getElementById('grafico-cpu-principal');
    if (canvasCpu) {
        graficosAtivos.push(new Chart(canvasCpu, {
            type: 'line',
            data: {
                datasets: [
                    criarDatasetLinha(
                        'Servidor',
                        montarSerieTemporal(emDisputa ? SERIE_SERVIDOR_ALTA : SERIE_SERVIDOR_NORMAL, limiteMinuto),
                        desatualizado ? '#6b7486' : '#e54d15'
                    ),
                    criarDatasetLinha(
                        processoSelecionado.nome,
                        montarSerieTemporal(serieProcesso, limiteMinuto),
                        '#0284c7'
                    ),
                    linhaReferencia
                ]
            },
            options: criarOpcoesGraficoLinha(100, true)
        }));
    }

    const serieFila = emDisputa
        ? [0, 0, 1, 0, 1, 1, 2, 3, 5, 4, 5, 5, 6, 6]
        : [0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0];

    const opcoesFila = criarOpcoesGraficoLinha(8, false);
    opcoesFila.scales.y.title = {
        display: true,
        text: 'Threads aguardando CPU',
        font: { size: window.innerWidth >= 1700 ? 13 : 11 },
        color: '#6b7486'
    };

    const canvasFila = document.getElementById('grafico-fila-cpu');
    if (canvasFila) {
        graficosAtivos.push(new Chart(canvasFila, {
            type: 'line',
            data: {
                datasets: [criarDatasetLinha('Fila de CPU', montarSerieTemporal(serieFila, limiteMinuto), '#0284c7')]
            },
            options: opcoesFila
        }));
    }

    const totalUso = emDisputa ? 94 : 34;
    const parcelaSelecionado = obterCpuProcesso(processoSelecionado);
    const demaisConsumos = Math.max(0, Number((totalUso - parcelaSelecionado).toFixed(1)));
    const capacidadeLivre = Math.max(0, Number((100 - totalUso).toFixed(1)));

    const labels = [processoSelecionado.nome, 'Demais consumos', 'Capacidade livre'];
    const valores = [parcelaSelecionado, demaisConsumos, capacidadeLivre];
    const cores = ['#0284c7', '#e54d15', '#e6e9ef'];

    const canvasDistribuicao = document.getElementById('grafico-distribuicao');
    if (canvasDistribuicao) {
        graficosAtivos.push(new Chart(canvasDistribuicao, {
            type: 'doughnut',
            data: {
                labels,
                datasets: [{ data: valores, backgroundColor: cores, borderWidth: 0 }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                animation: false,
                cutout: '64%',
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: (ctx) => `${ctx.label}: ${formatarPorcentagem(ctx.parsed)} da capacidade total`
                        }
                    }
                }
            }
        }));
    }

    const legenda = document.getElementById('legenda-distribuicao');
    if (legenda) {
        legenda.innerHTML = labels.map((label, idx) => `
            <div class="legend-item">
                <div class="leg-left"><span class="dot" style="background:${cores[idx]}"></span>${label}</div>
                <span class="leg-right">${formatarPorcentagem(valores[idx])}</span>
            </div>
        `).join('');
    }

    const contextoDist = document.getElementById('distribution-context');
    if (contextoDist) {
        contextoDist.textContent = `${desatualizado ? 'Última amostra: ' : ''}${processoSelecionado.nome} responde por ${formatarPorcentagem((parcelaSelecionado / totalUso) * 100)} da CPU em uso. Percentuais da legenda: capacidade total.`;
    }
}

function renderizarDashboardCpu() {
    const emDisputa = estadoCpu.cenario === 'high';
    const desatualizado = estadoCpu.cenario === 'stale';
    const processosOrdenados = obterProcessosOrdenados();
    const selecionado = PROCESSOS_SIMULADOS.find((p) => p.pid === estadoCpu.pidSelecionado) || processosOrdenados[0];
    const maiorConsumidor = processosOrdenados[0];
    const nomeServidor = obterNomeServidor();

    document.body.classList.toggle('stale-data', desatualizado);
    document.body.classList.toggle('high-data', emDisputa);

    const elEyebrow = document.getElementById('cpu-servidor-eyebrow');
    if (elEyebrow) elEyebrow.textContent = `TrackCommerce · ${nomeServidor}`;

    const elSampleInfo = document.getElementById('sample-info');
    if (elSampleInfo) {
        elSampleInfo.classList.toggle('stale', desatualizado);
        elSampleInfo.textContent = desatualizado
            ? '· 4 CPUs lógicas · dados de 14:22 · leitura histórica; estado atual desconhecido'
            : '· 4 CPUs lógicas · janela de 14:00 a 14:30 · amostra de 14:30:05 (simulado)';
    }

    document.getElementById('server-status').textContent = desatualizado
        ? 'Sem dados atuais'
        : (emDisputa ? 'Saturação de CPU' : 'Sem pressão de CPU');

    document.getElementById('high-duration').textContent = desatualizado
        ? 'Indisponível'
        : (emDisputa ? '7 min contínuos' : '0 min');

    document.getElementById('top-consumer').textContent =
        `${maiorConsumidor.nome} · ${formatarPorcentagem(obterCpuProcesso(maiorConsumidor))}${desatualizado ? ' (último)' : ''}`;

    document.getElementById('sample-age').textContent = desatualizado
        ? 'Há 8 min · 14:22'
        : 'Há 5 s · 14:30';

    document.getElementById('cpu-uso-atual').textContent = emDisputa ? '94%' : '34%';
    const elSubLabel = document.querySelector('.valor-destaque .sub-label');
    if (elSubLabel) elSubLabel.textContent = desatualizado ? 'ÚLTIMA LEITURA' : 'USO DO SERVIDOR';

    document.getElementById('cpu-context').textContent = desatualizado
        ? 'Sem amostras após 14:22. Ausência de coleta não significa CPU em zero.'
        : (emDisputa
            ? 'Acima de 85% desde 14:23, com fila de execução. Compare o aumento do processo com o uso total.'
            : 'Uso abaixo da referência de 85%, sem fila na última amostra. Isso não garante a saúde da aplicação.');

    document.getElementById('queue-context').textContent = desatualizado
        ? 'Última leitura: 0 threads às 14:22. Fila atual desconhecida.'
        : (emDisputa
            ? '6 threads prontas aguardando CPU · 1,5 por CPU lógica.'
            : '0 threads prontas aguardando CPU na última amostra.');

    document.getElementById('selected-legend').textContent = selecionado.nome;

    document.getElementById('tabela-processos-cpu').innerHTML = processosOrdenados.map((p) => {
        const delta = emDisputa ? Number((p.cpu - p.historico[4]).toFixed(1)) : 0;
        const deltaTexto = desatualizado ? '—' : `${delta > 0 ? '+' : ''}${formatarNumeroBr(delta)} p.p.`;
        const estaSelecionado = p.pid === selecionado.pid;
        return `
            <tr class="process-row ${estaSelecionado ? 'selected' : ''}">
                <td class="pid">${p.pid}</td>
                <td>
                    <button type="button" class="process-button" data-pid="${p.pid}"
                        aria-pressed="${estaSelecionado}" title="Investigar ${p.nome}">
                        ${p.nome}
                    </button>
                </td>
                <td class="num cpu">${formatarPorcentagem(obterCpuProcesso(p))}</td>
                <td class="num" title="${desatualizado ? 'Sem dados atuais para comparação' : 'Variação entre 14:20 e 14:30'}">${deltaTexto}</td>
            </tr>
        `;
    }).join('');

    const totalUso = emDisputa ? 94 : 34;
    const parcelaUso = (obterCpuProcesso(selecionado) / totalUso) * 100;

    document.getElementById('process-detail').innerHTML = `
        <h3>${selecionado.nome} <span class="sub-label">· PID ${selecionado.pid}</span></h3>
        <div class="detail-grid">
            <div><span>CPU DO SERVIDOR</span><strong>${formatarPorcentagem(obterCpuProcesso(selecionado))}</strong></div>
            <div><span>PARCELA DA CPU EM USO</span><strong>${formatarPorcentagem(parcelaUso)}</strong></div>
            <div><span>USUÁRIO</span><strong>${selecionado.usuario}</strong></div>
            <div><span>INÍCIO DA EXECUÇÃO</span><strong>${selecionado.inicio}</strong></div>
            <div><span>MEMÓRIA DO SERVIDOR</span><strong>${formatarPorcentagem(selecionado.ram)}</strong></div>
            <div><span>AMOSTRA</span><strong>${desatualizado ? '14:22 · desatualizada' : '14:30'}</strong></div>
        </div>
        <p class="finding">${
            desatualizado
                ? 'Estado atual desconhecido. Verifique a coleta antes de decidir sobre este processo.'
                : (emDisputa && selecionado.pid === 6421
                    ? 'Investigue a exportação: +59 p.p. em 10 min. Correlacione logs e latência do checkout.'
                    : 'Compare a tendência com o total do servidor e verifique os logs da execução selecionada.')
        }</p>
    `;

    renderizarNucleos(emDisputa ? [98, 96, 94, 88] : [38, 32, 35, 31]);
    renderizarGraficos(selecionado);
}

document.addEventListener('DOMContentLoaded', () => {
    const seletorCenario = document.getElementById('scenario');
    if (seletorCenario) {
        estadoCpu.cenario = seletorCenario.value;
        seletorCenario.addEventListener('change', (e) => {
            estadoCpu.cenario = e.target.value;
            estadoCpu.pidSelecionado = obterProcessosOrdenados()[0].pid;
            renderizarDashboardCpu();
        });
    }

    const tabela = document.getElementById('tabela-processos-cpu');
    if (tabela) {
        tabela.addEventListener('click', (e) => {
            const botao = e.target.closest('[data-pid]');
            if (botao) {
                estadoCpu.pidSelecionado = Number(botao.dataset.pid);
                renderizarDashboardCpu();
            }
        });
    }

    const btnReset = document.getElementById('reset');
    if (btnReset) {
        btnReset.addEventListener('click', () => {
            estadoCpu.cenario = 'high';
            estadoCpu.pidSelecionado = 6421;
            if (seletorCenario) seletorCenario.value = 'high';
            renderizarDashboardCpu();
        });
    }

    renderizarDashboardCpu();

    if (typeof configurarBotaoTelaCheia === 'function') {
        configurarBotaoTelaCheia();
    }
});
