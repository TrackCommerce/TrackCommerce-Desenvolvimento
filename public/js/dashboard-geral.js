let graficoHistorico;
let servidorAtual;
let metricaAtual = 'rede';
let dadosRecebidos = null;

// Ponto de entrada para a futura integração: aceita objeto ou texto JSON.
window.atualizarDashboardComJson = function (entrada) {
  const dados = interpretarJsonDashboard(entrada);
  dadosRecebidos = dados;
  if (document.readyState !== 'loading') renderizarDashboardGeral();
};

function atualizarBadge(id, texto, classe) {
  const elemento = document.getElementById(id);
  elemento.textContent = texto || 'Normal';
  elemento.className = `badge ${classe || ''}`;
}

function renderizarGrafico(metrica) {
  metricaAtual = metrica;
  document.querySelectorAll('[data-metrica]').forEach(botao => {
    const ativo = botao.dataset.metrica === metrica;
    botao.classList.toggle('active', ativo);
    botao.setAttribute('aria-selected', String(ativo));
  });
  if (typeof Chart === 'undefined') return;
  if (graficoHistorico) graficoHistorico.destroy();

  const rede = metrica === 'rede';
  const unidade = rede ? 'MB/m' : '%';
  document.getElementById('historico-descricao').textContent = servidorAtual.simulado
    ? 'Evolução simulada dos recursos; horários ilustrativos.'
    : 'Última captura de cada intervalo de 5 minutos.';
  const seriesOriginais = rede
    ? [
        { label: 'Recebido (Download)', data: servidorAtual.rede.volumeDownloadGrafico, cor: '#347cff' },
        { label: 'Enviado (Upload)', data: servidorAtual.rede.volumeUploadGrafico, cor: '#ff9000' }
      ]
    : [{ label: metrica === 'disco' ? 'Disco' : metrica.toUpperCase(), data: servidorAtual[metrica].evolucao, cor: '#347cff' }];
  // Mantém a captura mais recente de cada intervalo, sem inventar dados ausentes.
  const intervalos = new Map();
  (servidorAtual.historicoDatas || []).forEach((data, indice) => {
    const instante = new Date(data).getTime();
    if (!Number.isFinite(instante)) return;
    const intervalo = Math.floor(instante / 300000);
    const anterior = intervalos.get(intervalo);
    if (!anterior || instante >= anterior.instante) intervalos.set(intervalo, { indice, instante });
  });
  const pontos = [...intervalos.values()].sort((a, b) => a.instante - b.instante);
  const series = seriesOriginais.map(serie => ({
    ...serie,
    data: pontos.map(ponto => serie.data[ponto.indice])
  }));
  const total = pontos.length;
  if (!total) document.getElementById('historico-descricao').textContent = 'Nenhum dado de histórico recebido.';
  // Os limites em MB/m são ilustrativos, assim como as séries de rede.
  const limites = { cpu: [80, 90], ram: [75, 85], disco: [80, 90], rede: [100, 150] }[metrica];
  const linhasLimite = limites.map((valor, indice) => ({
    label: `${indice === 0 ? 'Atenção' : 'Crítico'}: ${valor} ${unidade}`,
    data: Array(total).fill(valor),
    borderColor: indice === 0 ? '#ff9000' : '#e42c49',
    backgroundColor: indice === 0 ? '#ff9000' : '#e42c49',
    borderWidth: 1.5, borderDash: [6, 5], pointRadius: 0, pointHoverRadius: 0, fill: false
  }));

  graficoHistorico = new Chart(document.getElementById('grafico-historico'), {
    type: 'line',
    data: {
      labels: pontos.map(ponto => new Date(ponto.instante).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })),
      datasets: [...series.map(serie => ({
        label: serie.label, data: serie.data, borderColor: serie.cor,
        backgroundColor: serie.cor === '#347cff' ? 'rgba(52, 124, 255, .08)' : 'rgba(255, 144, 0, .06)',
        borderWidth: 2, fill: true, tension: 0, pointRadius: 2
      })), ...linhasLimite]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { position: 'bottom', align: 'start', labels: { boxWidth: 10, boxHeight: 10, color: '#74819a', font: { family: 'Outfit', size: 12 } } },
        tooltip: { callbacks: { label: contexto => `${contexto.dataset.label}: ${contexto.parsed.y} ${unidade}` } }
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: '#74819a', font: { size: 11 } } },
        y: { beginAtZero: true, suggestedMax: rede ? 175 : 100, grid: { color: '#e3e9f1' }, border: { display: false }, ticks: { color: '#74819a', font: { size: 11 }, callback: valor => `${valor} ${unidade}` } }
      }
    }
  });
}

function renderizarProcessos() {
  const busca = document.getElementById('busca-processo').value.trim().toLocaleLowerCase('pt-BR');
  const processos = servidorAtual.geral.processos.filter(processo => `${processo.pid} ${processo.nome}`.toLocaleLowerCase('pt-BR').includes(busca));
  const tabela = document.getElementById('tabela-processos-geral');
  tabela.replaceChildren();
  processos.forEach(processo => {
    const linha = document.createElement('tr');
    [processo.pid, processo.nome, processo.cpu, processo.ram].forEach(valor => {
      const celula = document.createElement('td');
      celula.textContent = valor;
      linha.appendChild(celula);
    });
    tabela.appendChild(linha);
  });
  document.getElementById('sem-processos').hidden = processos.length > 0;
}

function renderizarDashboardGeral() {
  if (!dadosRecebidos) return;
  servidorAtual = dadosRecebidos;
  document.getElementById('servidor-nome').textContent = servidorAtual.nome;
  document.getElementById('origem-dados').textContent = `Visão da última captura e histórico de utilização dos recursos do servidor.${servidorAtual.simulado ? ' Dados simulados.' : ''}`;
  document.getElementById('ultima-captura').textContent = servidorAtual.captura
    ? new Date(servidorAtual.captura).toLocaleString('pt-BR')
    : 'Data não disponível (dados simulados)';
  atualizarBadge('servidor-status', servidorAtual.statusTexto, servidorAtual.status);
  ['cpu', 'ram', 'disco', 'rede'].forEach(metrica => {
    const saude = servidorAtual.geral.saude[metrica];
    atualizarBadge(`status-${metrica}`, saude.texto, saude.classe);
    atualizarBadge(`link-status-${metrica}`, saude.texto, saude.classe);
    if (metrica !== 'rede') {
      const valor = servidorAtual.geral[metrica];
      const numero = document.getElementById(`valor-${metrica}`);
      numero.textContent = valor;
      numero.className = `big ${saude.classe || ''}`;
      const barra = document.getElementById(`progresso-${metrica}`);
      barra.style.width = `${Math.max(0, Math.min(100, parseFloat(valor) || 0))}%`;
      barra.className = saude.classe || '';
    }
  });
  const formatarTrafego = valor => `${valor.toLocaleString('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} MB/m`;
  document.getElementById('rede-download').textContent = formatarTrafego(servidorAtual.rede.volumeDownload);
  document.getElementById('rede-upload').textContent = formatarTrafego(servidorAtual.rede.volumeUpload);
  
  renderizarGrafico(metricaAtual);
  renderizarCapacidades();
  renderizarProcessos();
}


async function carregarDashboardLocal() {

    try {

        const identificador = new URLSearchParams(window.location.search).get("identificador");
        if (!identificador || !/^[a-f0-9]{8}(?:[-_][a-f0-9]{4}){3}[-_][a-f0-9]{12}$/i.test(identificador)) {
            throw new Error("Selecione uma instância válida na lista de servidores.");
        }
        sessionStorage.setItem("SERVIDOR_SELECIONADO_IDENTIFICADOR", identificador);

        const resposta = await fetch(
            `/api/dashboard/local?identificador=${encodeURIComponent(identificador)}`,
            {
                cache: "no-store"
            }
        );

        if (!resposta.ok) {
            const erro = await resposta.json().catch(() => ({}));
            throw new Error(erro.erro || `Falha ao carregar métricas (${resposta.status}).`);
        }

        const jsonGold = await resposta.json();

        const jsonAdaptado = adaptarJsonGold(jsonGold);

        window.atualizarDashboardComJson(jsonAdaptado);

    } catch (erro) {
        dadosRecebidos = null;
        servidorAtual = null;
        if (graficoHistorico) { graficoHistorico.destroy(); graficoHistorico = null; }
        document.querySelectorAll("#servidor-nome, #servidor-status, #ultima-captura, #valor-cpu, #valor-ram, #valor-disco, #rede-download, #rede-upload, #status-cpu, #status-ram, #status-disco, #status-rede, #link-status-cpu, #link-status-ram, #link-status-disco, #link-status-rede, #ram-total, #ram-usado, #ram-disponivel, #disco-total, #disco-usado, #disco-disponivel").forEach(el => { el.textContent = "—"; });
        document.querySelectorAll(".progress span").forEach(el => { el.style.width = "0"; });
        document.getElementById("tabela-processos-geral").replaceChildren();
        document.getElementById("historico-descricao").textContent = "Histórico indisponível.";
        document.getElementById("origem-dados").textContent = erro.message || "Falha ao carregar a dashboard.";
    }
}


document.addEventListener('DOMContentLoaded', () => {

    document.querySelectorAll('[data-metrica]').forEach(botao =>
        botao.addEventListener('click', () =>
            servidorAtual && renderizarGrafico(botao.dataset.metrica)
        )
    );

    document.getElementById('busca-processo')
        .addEventListener('input', () => { if (servidorAtual) renderizarProcessos(); });

    renderizarDashboardGeral();

    carregarDashboardLocal();

    if (typeof configurarBotaoTelaCheia === 'function') {
        configurarBotaoTelaCheia();
    }
});


function formatarCapacidade(valor) {

    if (!Number.isFinite(valor) || valor < 0) {
        return "--";
    }

    if (valor >= 1024) {
        return `${(valor / 1024).toFixed(2)} TB`;
    }

    return `${valor.toFixed(2)} GB`;
}

function renderizarCapacidades() {

    const capacidade = servidorAtual.capacidade;

    ["ram", "disco"].forEach(recurso => {

        ["total", "usado", "disponivel"].forEach(campo => {

            const elemento = document.getElementById(
                `${recurso}-${campo}`
            );

            if (elemento) {
                elemento.textContent = formatarCapacidade(
                    capacidade?.[recurso]?.[campo]
                );
            }
        });
    });
}
