const CORES_NUCLEOS = ['#3b82f6', '#8b5cf6', '#f59e0b', '#10b981', '#0284c7', '#e54d15'];
const INTERVALO_ATUALIZACAO_MS = 30000;
const TITULO_PERIODO = {
    '30m': 'USO DE CPU · ÚLTIMOS 30 MIN',
    '1h': 'USO DE CPU · ÚLTIMA 1 HORA',
    '6h': 'USO DE CPU · ÚLTIMAS 6 HORAS',
    '24h': 'USO DE CPU · ÚLTIMAS 24 HORAS'
};

let periodoAtual = '30m';
let pidSelecionado = null;
let payloadAtual = null;
let graficosAtivos = [];
let requisicaoAtual = 0;

function formatarNumeroBr(valor, casas = 1) {
    if (valor === null || valor === undefined || Number.isNaN(Number(valor))) return '--';
    return Number(valor).toLocaleString('pt-BR', { maximumFractionDigits: casas });
}

function formatarPorcentagem(valor) {
    if (valor === null || valor === undefined || Number.isNaN(Number(valor))) return '--%';
    return `${formatarNumeroBr(valor)}%`;
}

function formatarIdadeAmostra(idadeSegundos, ultimoRegistro) {
    const hora = ultimoRegistro ? String(ultimoRegistro).slice(11, 16) : '';
    if (idadeSegundos === null || idadeSegundos === undefined) {
        return hora ? `Amostra ${hora}` : 'Indisponível';
    }
    let textoIdade;
    if (idadeSegundos < 60) {
        textoIdade = `Há ${idadeSegundos} s`;
    } else if (idadeSegundos < 3600) {
        textoIdade = `Há ${Math.round(idadeSegundos / 60)} min`;
    } else {
        textoIdade = `Há ${Math.round(idadeSegundos / 3600)} h`;
    }
    return hora ? `${textoIdade} · ${hora}` : textoIdade;
}

function formatarInicioProcesso(inicio) {
    if (!inicio) return 'Indisponível';
    const texto = String(inicio).trim();
    return texto.length >= 19 ? texto.slice(11, 19) : texto;
}

function obterIdentificadorInstancia() {
    const urlId = new URLSearchParams(window.location.search).get('identificador');
    if (urlId && urlId.trim()) {
        sessionStorage.setItem('SERVIDOR_SELECIONADO_IDENTIFICADOR', urlId.trim());
        return urlId.trim();
    }
    if (typeof obterServidorAtual === 'function') {
        const servidor = obterServidorAtual();
        if (servidor && servidor.identificador) return servidor.identificador;
    }
    return sessionStorage.getItem('SERVIDOR_SELECIONADO_IDENTIFICADOR') || '';
}

function exibirErro(mensagem) {
    const el = document.getElementById('cpu-erro-banner');
    if (!el) return;
    if (!mensagem) {
        el.hidden = true;
        el.textContent = '';
        return;
    }
    el.textContent = mensagem;
    el.hidden = false;
}

function destruirGraficos() {
    graficosAtivos.forEach((g) => g.destroy());
    graficosAtivos = [];
}

function parseTsMs(ts) {
    if (!ts) return NaN;
    return Date.parse(String(ts).trim().replace(' ', 'T'));
}

function alinharSerieProcesso(timestampsServidor, historicoProcesso) {
    if (!Array.isArray(timestampsServidor) || !timestampsServidor.length) return [];
    if (!Array.isArray(historicoProcesso) || !historicoProcesso.length) {
        return timestampsServidor.map(() => null);
    }

    const pontosProc = historicoProcesso
        .map((p) => ({ ts: parseTsMs(p.timestamp), val: p.cpu_percent }))
        .filter((p) => Number.isFinite(p.ts) && p.val !== null && p.val !== undefined);

    if (!pontosProc.length) {
        return timestampsServidor.map(() => null);
    }

    return timestampsServidor.map((tsStr) => {
        const alvo = parseTsMs(tsStr);
        if (!Number.isFinite(alvo)) return null;
        let melhor = null;
        let menorDiff = 90 * 1000;
        for (let i = 0; i < pontosProc.length; i++) {
            const diff = Math.abs(pontosProc[i].ts - alvo);
            if (diff <= menorDiff) {
                menorDiff = diff;
                melhor = pontosProc[i].val;
            }
        }
        return melhor;
    });
}

function criarOpcoesLinha(labels, maximoY, emPorcentagem = false) {
    const fonteGrande = window.innerWidth >= 1700;
    return {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
            legend: { display: false },
            tooltip: {
                callbacks: {
                    label: (ctx) => {
                        if (ctx.parsed.y === null || ctx.parsed.y === undefined) return null;
                        return `${ctx.dataset.label}: ${emPorcentagem ? formatarPorcentagem(ctx.parsed.y) : `${ctx.parsed.y} threads`}`;
                    }
                }
            }
        },
        scales: {
            x: {
                grid: { display: false },
                ticks: {
                    autoSkip: true,
                    maxTicksLimit: 6,
                    color: '#6b7486',
                    font: { family: 'Outfit', size: fonteGrande ? 13 : 11 }
                }
            },
            y: {
                min: 0,
                suggestedMax: maximoY,
                max: emPorcentagem ? 100 : undefined,
                border: { display: false },
                grid: { color: '#e6e9ef' },
                ticks: {
                    stepSize: emPorcentagem ? 25 : undefined,
                    precision: emPorcentagem ? undefined : 0,
                    color: '#6b7486',
                    font: { family: 'Outfit', size: fonteGrande ? 12 : 10 },
                    callback: (v) => (emPorcentagem ? `${v}%` : v)
                }
            }
        }
    };
}

function renderizarNucleos(nucleos) {
    const container = document.getElementById('lista-nucleos');
    if (!container) return;

    if (!Array.isArray(nucleos) || nucleos.length === 0) {
        container.innerHTML = '<p class="metric-context">Distribuição por núcleo lógico indisponível nesta coleta.</p>';
        return;
    }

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

function renderizarGraficos(dados, processoSelecionado) {
    destruirGraficos();
    if (typeof Chart === 'undefined') return;

    const series = dados.series || {};
    const labels = Array.isArray(series.labels) && series.labels.length ? series.labels : ['Agora'];
    const timestamps = Array.isArray(series.timestamps) ? series.timestamps : [];
    const serieServidor = Array.isArray(series.cpu_percent) && series.cpu_percent.length
        ? series.cpu_percent
        : [dados.cpu?.atual?.uso_percent ?? null];
    const desatualizado = Boolean(dados.operacional?.desatualizado);
    const limiteCritico = Number(dados.limites?.critico ?? 85);

    const datasetsCpu = [
        {
            label: 'Servidor',
            data: serieServidor,
            borderColor: desatualizado ? '#6b7486' : '#e54d15',
            backgroundColor: desatualizado ? '#6b7486' : '#e54d15',
            borderWidth: 2,
            pointRadius: 0,
            pointHoverRadius: 4,
            tension: 0,
            spanGaps: false
        }
    ];

    if (processoSelecionado) {
        datasetsCpu.push({
            label: processoSelecionado.nome,
            data: alinharSerieProcesso(timestamps, processoSelecionado.historico),
            borderColor: '#0284c7',
            backgroundColor: '#0284c7',
            borderWidth: 2,
            pointRadius: 0,
            pointHoverRadius: 4,
            tension: 0,
            spanGaps: true
        });
    }

    datasetsCpu.push({
        label: `Referência crítica (${limiteCritico}%)`,
        data: labels.map(() => limiteCritico),
        borderColor: '#9ca3af',
        backgroundColor: '#9ca3af',
        borderWidth: 1,
        borderDash: [4, 4],
        pointRadius: 0,
        pointHoverRadius: 0
    });

    const canvasCpu = document.getElementById('grafico-cpu-principal');
    if (canvasCpu) {
        graficosAtivos.push(new Chart(canvasCpu, {
            type: 'line',
            data: { labels, datasets: datasetsCpu },
            options: criarOpcoesLinha(labels, 100, true)
        }));
    }

    // Fila de CPU
    const serieFila = Array.isArray(series.cpu_fila) ? series.cpu_fila : [];
    const temFila = serieFila.some((v) => v !== null && v !== undefined && Number.isFinite(Number(v)));
    const canvasFila = document.getElementById('grafico-fila-cpu');
    const elFilaVazia = document.getElementById('queue-empty');

    if (canvasFila && elFilaVazia) {
        canvasFila.hidden = !temFila;
        elFilaVazia.hidden = temFila;
        if (temFila) {
            const opcoesFila = criarOpcoesLinha(labels, 6, false);
            opcoesFila.scales.y.title = {
                display: true,
                text: 'Threads aguardando CPU',
                font: { size: window.innerWidth >= 1700 ? 13 : 11 },
                color: '#6b7486'
            };
            graficosAtivos.push(new Chart(canvasFila, {
                type: 'line',
                data: {
                    labels,
                    datasets: [{
                        label: 'Fila de CPU',
                        data: serieFila,
                        borderColor: '#0284c7',
                        backgroundColor: '#0284c7',
                        borderWidth: 2,
                        pointRadius: 0,
                        pointHoverRadius: 4,
                        tension: 0,
                        spanGaps: false
                    }]
                },
                options: opcoesFila
            }));
        }
    }

    // Rosca "Quem consome a CPU"
    const totalUso = Math.max(0, Math.min(100, Number(dados.cpu?.atual?.uso_percent) || 0));
    const procCpuBruto = processoSelecionado ? Number(processoSelecionado.cpu_percent) || 0 : 0;
    const parcelaSelecionado = Math.min(totalUso, Math.max(0, Number(procCpuBruto.toFixed(1))));
    const demaisConsumos = Math.max(0, Number((totalUso - parcelaSelecionado).toFixed(1)));
    const capacidadeLivre = Math.max(0, Number((100 - totalUso).toFixed(1)));

    const nomeParcela = processoSelecionado ? processoSelecionado.nome : 'Uso do servidor';
    const labelsRosca = [nomeParcela, 'Demais consumos', 'Capacidade livre'];
    const valoresRosca = [parcelaSelecionado, demaisConsumos, capacidadeLivre];
    const coresRosca = ['#0284c7', '#e54d15', '#e6e9ef'];

    const canvasDist = document.getElementById('grafico-distribuicao');
    if (canvasDist) {
        graficosAtivos.push(new Chart(canvasDist, {
            type: 'doughnut',
            data: {
                labels: labelsRosca,
                datasets: [{ data: valoresRosca, backgroundColor: coresRosca, borderWidth: 0 }]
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
        legenda.innerHTML = labelsRosca.map((label, idx) => `
            <div class="legend-item">
                <div class="leg-left"><span class="dot" style="background:${coresRosca[idx]}"></span>${label}</div>
                <span class="leg-right">${formatarPorcentagem(valoresRosca[idx])}</span>
            </div>
        `).join('');
    }

    const elContextoDist = document.getElementById('distribution-context');
    if (elContextoDist) {
        if (processoSelecionado && totalUso > 0) {
            const participacao = (parcelaSelecionado / totalUso) * 100;
            elContextoDist.textContent = `${desatualizado ? 'Última amostra: ' : ''}${processoSelecionado.nome} responde por ${formatarPorcentagem(participacao)} da CPU em uso. Percentuais da legenda: capacidade total.`;
        } else {
            elContextoDist.textContent = 'Percentuais calculados sobre 100% da capacidade total das CPUs lógicas.';
        }
    }
}

function renderizarDashboardCpu(dados) {
    payloadAtual = dados;
    const cpuAtual = dados.cpu?.atual || {};
    const processos = Array.isArray(dados.cpu?.processos_top5) ? dados.cpu.processos_top5 : [];
    const limites = dados.limites || { moderado: 70, critico: 85 };
    const op = dados.operacional || {};
    const maquina = dados.maquina || {};
    const inst = dados.instancia || {};

    const usoAtual = Number(cpuAtual.uso_percent);
    const usoValido = Number.isFinite(usoAtual);
    const desatualizado = Boolean(op.desatualizado);
    const critico = !desatualizado && usoValido && usoAtual >= limites.critico;
    const atencao = !desatualizado && usoValido && !critico && usoAtual >= limites.moderado;

    document.body.classList.toggle('stale-data', desatualizado);
    document.body.classList.toggle('high-data', atencao);
    document.body.classList.toggle('crit-data', critico);

    const nomeServidor = inst.nome || maquina.hostname || maquina.nome || 'Servidor';
    const nucleosQtd = cpuAtual.nucleos_logicos || (Array.isArray(cpuAtual.por_nucleo) ? cpuAtual.por_nucleo.length : null);
    const nucleosTxt = nucleosQtd ? `${nucleosQtd} CPUs lógicas` : 'CPUs não informadas';

    const elEyebrow = document.getElementById('cpu-servidor-eyebrow');
    if (elEyebrow) elEyebrow.textContent = `TrackCommerce · ${nomeServidor}`;

    const elSampleInfo = document.getElementById('sample-info');
    if (elSampleInfo) {
        elSampleInfo.classList.toggle('stale', desatualizado);
        elSampleInfo.textContent = desatualizado
            ? `· ${nucleosTxt} · última leitura em ${maquina.ultimo_registro || '--'} · estado atual desatualizado`
            : `· ${nucleosTxt} · limites BD: ${limites.moderado}% atenção / ${limites.critico}% crítico · dados Gold`;
    }

    document.getElementById('cpu-chart-title').textContent = TITULO_PERIODO[periodoAtual] || 'USO DE CPU';
    document.getElementById('high-limit-label').textContent = `CPU ACIMA DE ${limites.critico}%`;

    document.getElementById('server-status').textContent = desatualizado
        ? 'Sem dados atuais'
        : (critico ? 'Saturação de CPU' : (atencao ? 'CPU em atenção' : 'Sem pressão de CPU'));

    document.getElementById('high-duration').textContent = desatualizado
        ? 'Indisponível'
        : `${Number(op.tempo_acima_limite_min || 0)} min contínuos`;

    const maior = processos[0];
    document.getElementById('top-consumer').textContent = maior
        ? `${maior.nome} · ${formatarPorcentagem(maior.cpu_percent)}${desatualizado ? ' (último)' : ''}`
        : 'Indisponível';

    document.getElementById('sample-age').textContent = formatarIdadeAmostra(op.idade_amostra_segundos, maquina.ultimo_registro);
    document.getElementById('cpu-uso-atual').textContent = usoValido ? formatarPorcentagem(usoAtual) : '--%';

    const elSubLabel = document.querySelector('.valor-destaque .sub-label');
    if (elSubLabel) elSubLabel.textContent = desatualizado ? 'ÚLTIMA LEITURA' : 'USO DO SERVIDOR';

    document.getElementById('cpu-context').textContent = desatualizado
        ? 'Amostra antiga no Bucket Gold. Verifique o coletor antes de tomar decisão operacional.'
        : (critico || atencao
            ? `Uso acima de ${limites.moderado}% (referência crítica ${limites.critico}%). Compare a evolução do processo selecionado com o total do servidor.`
            : `Uso abaixo da referência crítica (${limites.critico}%). Sem pressão de CPU na última amostra.`);

    const filaAtual = cpuAtual.fila_threads;
    if (filaAtual === null || filaAtual === undefined) {
        document.getElementById('queue-context').textContent = 'Fila de CPU indisponível para este sistema ou coleta.';
    } else {
        const porCore = nucleosQtd ? formatarNumeroBr(Number(filaAtual) / Number(nucleosQtd)) : '--';
        document.getElementById('queue-context').textContent = desatualizado
            ? `Última leitura: ${filaAtual} threads em fila. Fila atual desconhecida.`
            : `${filaAtual} threads prontas aguardando CPU · ${porCore} por CPU lógica.`;
    }

    let selecionado = processos.find((p) => String(p.pid) === String(pidSelecionado)) || processos[0] || null;
    if (selecionado) {
        pidSelecionado = selecionado.pid;
    }

    document.getElementById('selected-legend').textContent = selecionado ? selecionado.nome : 'Sem processo selecionado';

    const tbody = document.getElementById('tabela-processos-cpu');
    if (tbody) {
        if (!processos.length) {
            tbody.innerHTML = '<tr><td colspan="4">Nenhum processo registrado na última amostra.</td></tr>';
        } else {
            tbody.innerHTML = processos.map((p) => {
                const delta = p.delta_10m_pp;
                const deltaTexto = desatualizado || delta === null || delta === undefined
                    ? '—'
                    : `${delta > 0 ? '+' : ''}${formatarNumeroBr(delta)} p.p.`;
                const ativo = selecionado && String(p.pid) === String(selecionado.pid);
                return `
                    <tr class="process-row ${ativo ? 'selected' : ''}">
                        <td class="pid">${p.pid}</td>
                        <td>
                            <button type="button" class="process-button" data-pid="${p.pid}"
                                aria-pressed="${ativo}" title="Investigar ${p.nome}">
                                ${p.nome}
                            </button>
                        </td>
                        <td class="num cpu">${formatarPorcentagem(p.cpu_percent)}</td>
                        <td class="num" title="Variação em pontos percentuais nos últimos 10 min">${deltaTexto}</td>
                    </tr>
                `;
            }).join('');
        }
    }

    const elDetail = document.getElementById('process-detail');
    if (elDetail) {
        if (!selecionado) {
            elDetail.innerHTML = '<p class="finding">Selecione um processo após a primeira coleta com lista de processos.</p>';
        } else {
            const parcelaUso = usoValido && usoAtual > 0
                ? Math.min(100, (Number(selecionado.cpu_percent) / usoAtual) * 100)
                : 0;
            const horaAmostra = maquina.ultimo_registro ? String(maquina.ultimo_registro).slice(11, 16) : '--:--';
            elDetail.innerHTML = `
                <h3>${selecionado.nome} <span class="sub-label">· PID ${selecionado.pid}</span></h3>
                <div class="detail-grid">
                    <div><span>CPU DO SERVIDOR</span><strong>${formatarPorcentagem(selecionado.cpu_percent)}</strong></div>
                    <div><span>PARCELA DA CPU EM USO</span><strong>${formatarPorcentagem(parcelaUso)}</strong></div>
                    <div><span>USUÁRIO</span><strong>${selecionado.usuario || 'Indisponível'}</strong></div>
                    <div><span>INÍCIO DA EXECUÇÃO</span><strong>${formatarInicioProcesso(selecionado.inicio)}</strong></div>
                    <div><span>MEMÓRIA DO SERVIDOR</span><strong>${formatarPorcentagem(selecionado.memory_percent)}</strong></div>
                    <div><span>AMOSTRA</span><strong>${desatualizado ? `${horaAmostra} · desatualizada` : horaAmostra}</strong></div>
                </div>
                <p class="finding">${
                    desatualizado
                        ? 'Estado atual desconhecido. Verifique a coleta antes de decidir sobre este processo.'
                        : (critico && Number(selecionado.delta_10m_pp) > 10
                            ? `Crescimento de +${formatarNumeroBr(selecionado.delta_10m_pp)} p.p. em 10 min. Verifique os logs da rotina e a latência da aplicação.`
                            : 'Compare a tendência do processo selecionado com o total do servidor e consulte os logs da execução.')
                }</p>
            `;
        }
    }

    renderizarNucleos(cpuAtual.por_nucleo);
    renderizarGraficos(dados, selecionado);
}

async function carregarDashboardCpu(periodo, { forcar = false } = {}) {
    periodoAtual = periodo || periodoAtual;
    const reqId = ++requisicaoAtual;
    const identificador = obterIdentificadorInstancia();

    if (!identificador) {
        exibirErro('Instância não identificada na sessão. Selecione um servidor para visualizar as métricas de CPU.');
        return;
    }

    try {
        const query = `identificador=${encodeURIComponent(identificador)}&periodo=${encodeURIComponent(periodoAtual)}${forcar ? '&atualizar=1' : ''}`;
        const resp = await fetch(`/api/dashboard/cpu?${query}`, { cache: 'no-store' });
        const payload = await resp.json().catch(() => null);
        if (!resp.ok) {
            throw new Error((payload && payload.erro) || `Erro ao consultar métricas de CPU (HTTP ${resp.status}).`);
        }
        if (reqId !== requisicaoAtual) return;
        exibirErro('');
        renderizarDashboardCpu(payload);
    } catch (erro) {
        console.error('[dashboard-cpu] Falha ao carregar métricas de CPU:', erro);
        if (reqId === requisicaoAtual) {
            exibirErro(erro.message || 'Falha de comunicação com o servidor.');
        }
    }
}

document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.period-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.period-btn').forEach((b) => {
                b.classList.remove('active');
                b.setAttribute('aria-pressed', 'false');
            });
            btn.classList.add('active');
            btn.setAttribute('aria-pressed', 'true');
            carregarDashboardCpu(btn.dataset.period);
        });
    });

    const tabela = document.getElementById('tabela-processos-cpu');
    if (tabela) {
        tabela.addEventListener('click', (e) => {
            const botao = e.target.closest('[data-pid]');
            if (botao && payloadAtual) {
                pidSelecionado = botao.dataset.pid;
                renderizarDashboardCpu(payloadAtual);
            }
        });
    }

    const btnAtualizar = document.getElementById('btn-atualizar');
    if (btnAtualizar) {
        btnAtualizar.addEventListener('click', () => carregarDashboardCpu(periodoAtual, { forcar: true }));
    }

    carregarDashboardCpu(periodoAtual);
    setInterval(() => carregarDashboardCpu(periodoAtual), INTERVALO_ATUALIZACAO_MS);

    if (typeof configurarBotaoTelaCheia === 'function') {
        configurarBotaoTelaCheia();
    }
});
