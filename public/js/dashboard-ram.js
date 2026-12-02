const API_BASE = window.TRACKCOMMERCE_API || 'http://localhost:3333';
const INTERVALO_ATUALIZACAO_MS = 30000; // 30 segundos

let graficoRamInstance = null;
let graficoPaginacaoInstance = null;
let dadosDashboardAtual = null;
let abaProcessosAtiva = 'maior_uso'; // 'maior_uso' | 'maior_crescimento'

// ==========================================================================================
// FORMATAÇÃO E HELPERS
// ==========================================================================================

function formatarNumeroBR(valor, casas = 1) {
  if (valor === null || valor === undefined || Number.isNaN(Number(valor))) return '--';
  return Number(valor).toLocaleString('pt-BR', {
    minimumFractionDigits: casas,
    maximumFractionDigits: casas,
  });
}

function formatarMinutos(minutos) {
  if (minutos === null || minutos === undefined) return 'Estável';
  if (minutos <= 0) return 'Limite atingido';
  const h = Math.floor(minutos / 60);
  const m = Math.round(minutos % 60);
  if (h === 0) return `≈ ${m}min`;
  if (m === 0) return `≈ ${h}h`;
  return `≈ ${h}h ${String(m).padStart(2, '0')}min`;
}

function formatarHoraLabel(timestampStr, marcarOntem = false) {
  if (!timestampStr) return '';
  const partes = String(timestampStr).split(' ');
  const horaMin = (partes[1] || partes[0]).slice(0, 5);
  return marcarOntem ? `ontem ${horaMin}` : horaMin;
}

function definirTexto(seletor, texto) {
  const el = document.querySelector(seletor);
  if (el) el.textContent = texto;
}

// ==========================================================================================
// GRÁFICO 1: USO DE RAM (%) COM PROJEÇÃO E LIMITES
// ==========================================================================================

function criarGraficoProjecao(idCanvas, historico15m, previsao, ramAtualPct) {
  const ctx = document.getElementById(idCanvas);
  if (!ctx) return;

  if (graficoRamInstance) {
    graficoRamInstance.destroy();
  }

  const pontosValidos = (historico15m || []).filter(
    (p) => p && p.ram_percent !== null && p.ram_percent !== undefined
  );

  const valoresHistoricos = pontosValidos.map((p) => Number(p.ram_percent));
  if (valoresHistoricos.length === 0 && ramAtualPct !== null && ramAtualPct !== undefined) {
    valoresHistoricos.push(Number(ramAtualPct));
  }

  const labelsHistoricas = pontosValidos.map((p, idx) =>
    formatarHoraLabel(p.timestamp, idx === 0 && pontosValidos.length >= 48)
  );
  if (labelsHistoricas.length === 0) {
    labelsHistoricas.push('Agora');
  }

  // Define horizonte de projeção (máximo 4h para não distorcer a escala visual)
  const minsCritico = previsao?.minutos_ate_critico;
  const temProjecaoAlta =
    previsao &&
    previsao.status !== 'estavel' &&
    minsCritico !== null &&
    minsCritico > 0 &&
    minsCritico <= 240;

  const labelProjecao = temProjecaoAlta
    ? `+${formatarMinutos(minsCritico).replace('≈ ', '').replace(' ', '')}`
    : '+1h';

  const valorProjetado = temProjecaoAlta
    ? Number(previsao.projecao_percent ?? 85)
    : Number(
        Math.min(
          100,
          Math.max(
            0,
            (valoresHistoricos[valoresHistoricos.length - 1] ?? 0) +
              Number(previsao?.taxa_pct_por_hora ?? 0)
          )
        ).toFixed(1)
      );

  const labels = [...labelsHistoricas, labelProjecao];
  const totalPontos = labels.length;

  const serieHistorico = [...valoresHistoricos, null];
  const ultimoValorReal = valoresHistoricos[valoresHistoricos.length - 1] ?? null;

  const serieProjecao = Array(totalPontos).fill(null);
  if (totalPontos >= 2 && ultimoValorReal !== null) {
    serieProjecao[totalPontos - 2] = ultimoValorReal;
    serieProjecao[totalPontos - 1] = valorProjetado;
  }

  const raiosHistorico = Array(totalPontos).fill(0);
  if (totalPontos >= 2) raiosHistorico[totalPontos - 2] = 4;

  const raiosProjecao = Array(totalPontos).fill(0);
  if (totalPontos >= 1) raiosProjecao[totalPontos - 1] = 4;

  const menorValor = Math.min(...valoresHistoricos, valorProjetado, 40);
  const eixoYMin = Math.max(0, Math.floor(menorValor / 10) * 10);

  graficoRamInstance = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: 'Uso de RAM',
          data: serieHistorico,
          borderColor: '#2563eb',
          backgroundColor: 'rgba(37, 99, 235, 0.08)',
          borderWidth: 2,
          fill: true,
          tension: 0.35,
          pointRadius: raiosHistorico,
          pointBackgroundColor: '#2563eb',
        },
        {
          label: 'Projeção',
          data: serieProjecao,
          borderColor: '#7c3aed',
          borderWidth: 2,
          borderDash: [5, 5],
          fill: false,
          tension: 0.35,
          pointRadius: raiosProjecao,
          pointBackgroundColor: '#ffffff',
          pointBorderColor: '#7c3aed',
          pointBorderWidth: 2,
        },
        {
          label: 'Limite de atenção (70%)',
          data: Array(totalPontos).fill(70),
          borderColor: '#f59e0b',
          borderWidth: 1.5,
          borderDash: [4, 4],
          fill: false,
          pointRadius: 0,
          pointHoverRadius: 0,
        },
        {
          label: 'Limite crítico (85%)',
          data: Array(totalPontos).fill(85),
          borderColor: '#ef4444',
          borderWidth: 1.5,
          borderDash: [4, 4],
          fill: false,
          pointRadius: 0,
          pointHoverRadius: 0,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          display: true,
          position: 'bottom',
          align: 'start',
          labels: {
            usePointStyle: true,
            pointStyle: 'line',
            boxWidth: 18,
            padding: 16,
            color: '#64748b',
            font: { size: 11, family: "'Outfit', sans-serif" },
          },
        },
        tooltip: {
          callbacks: {
            label: (context) => ` ${context.dataset.label}: ${formatarNumeroBR(context.parsed.y, 1)}%`,
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            color: '#64748b',
            maxTicksLimit: 8,
            font: { size: 10, family: "'Outfit', sans-serif" },
          },
          border: { color: '#e2e8f0' },
        },
        y: {
          min: eixoYMin,
          max: 100,
          ticks: {
            stepSize: 20,
            color: '#64748b',
            font: { size: 10, family: "'Outfit', sans-serif" },
            callback: (v) => v + '%',
          },
          grid: { color: '#f1f5f9' },
          border: { display: false },
        },
      },
    },
  });
}

// ==========================================================================================
// GRÁFICO 2: TAXA DE PAGINAÇÃO (SWAP-IN / SWAP-OUT)
// ==========================================================================================

function criarGraficoPaginacao(idCanvas, historico15m) {
  const ctx = document.getElementById(idCanvas);
  if (!ctx) return;

  if (graficoPaginacaoInstance) {
    graficoPaginacaoInstance.destroy();
  }

  const pontos = historico15m || [];
  const labels = pontos.map((p, idx) =>
    formatarHoraLabel(p.timestamp, idx === 0 && pontos.length >= 48)
  );
  const serieSin = pontos.map((p) => Number(p.swap_sin_mb_s ?? 0));
  const serieSout = pontos.map((p) => Number(p.swap_sout_mb_s ?? 0));

  const picoSwap = Math.max(...serieSin, ...serieSout, 0);
  const eixoYMax = Math.max(8, Math.ceil((picoSwap * 1.2) / 2) * 2);

  graficoPaginacaoInstance = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: 'Swap-in',
          data: serieSin,
          borderColor: '#2563eb',
          borderWidth: 2,
          tension: 0.2,
          pointRadius: 0,
          pointHoverRadius: 4,
        },
        {
          label: 'Swap-out',
          data: serieSout,
          borderColor: '#ea580c',
          borderWidth: 2,
          tension: 0.2,
          pointRadius: 0,
          pointHoverRadius: 4,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          display: true,
          position: 'bottom',
          align: 'start',
          labels: {
            usePointStyle: true,
            pointStyle: 'line',
            boxWidth: 16,
            padding: 12,
            color: '#64748b',
            font: { size: 11, family: "'Outfit', sans-serif" },
          },
        },
        tooltip: {
          mode: 'index',
          intersect: false,
          callbacks: {
            label: (context) =>
              ` ${context.dataset.label}: ${formatarNumeroBR(context.parsed.y, 2)} MB/s`,
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            color: '#64748b',
            maxTicksLimit: 5,
            font: { size: 10, family: "'Outfit', sans-serif" },
          },
          border: { color: '#e2e8f0' },
        },
        y: {
          min: 0,
          max: eixoYMax,
          title: {
            display: true,
            text: 'MB/s',
            color: '#64748b',
            font: { size: 11, weight: '600', family: "'Outfit', sans-serif" },
          },
          ticks: {
            stepSize: Math.max(2, Math.round(eixoYMax / 4)),
            color: '#64748b',
            font: { size: 10, family: "'Outfit', sans-serif" },
          },
          grid: { color: '#f1f5f9' },
          border: { display: false },
        },
      },
    },
  });
}

// ==========================================================================================
// ATUALIZAÇÃO DOS KPIS, BANNER, PÍLULAS DE SWAP E TABELA DE PROCESSOS
// ==========================================================================================

function atualizarKPIsEBanner(dados) {
  const ram = dados?.ram || {};
  const ramAtual = ram.atual || {};
  const previsao = ram.previsao || {};
  const alertas24h = ram.alertas_24h || {};
  const swapAtual = dados?.swap?.atual || {};
  const pico = ram.proximo_pico;

  // Cabeçalho: última atualização
  if (dados?.maquina?.ultimo_registro) {
    const hora = formatarHoraLabel(dados.maquina.ultimo_registro);
    definirTexto('#ultima-atualizacao', `Última atualização: ${hora}`);
  }

  // KPI 1: Tempo estimado até o limite
  const kpiTempo = document.querySelector('.kpi-highlight');
  if (kpiTempo) {
    kpiTempo.classList.remove('kpi-safe', 'kpi-warning-state', 'kpi-critical-state');
    if (previsao.status === 'critico') {
      kpiTempo.classList.add('kpi-critical-state');
    } else if (previsao.status === 'atencao') {
      kpiTempo.classList.add('kpi-warning-state');
    } else {
      kpiTempo.classList.add('kpi-safe');
    }
  }
  definirTexto('#kpi-tempo-valor', formatarMinutos(previsao.minutos_ate_critico));
  definirTexto(
    '#kpi-tempo-sub',
    previsao.minutos_ate_critico !== null && previsao.minutos_ate_critico > 0
      ? 'até atingir 85% (crítico)'
      : previsao.status === 'critico'
      ? 'acima do limite crítico (85%)'
      : 'sem tendência de saturação'
  );

  // KPI 2: Uso atual de RAM
  const usoPct = Number(ramAtual.uso_percent ?? 0);
  definirTexto('#kpi-ram-valor', `${formatarNumeroBR(usoPct, 0)}%`);
  const badgeRam = document.querySelector('#kpi-ram-badge');
  if (badgeRam) {
    badgeRam.className = 'badge';
    if (usoPct >= 85) {
      badgeRam.textContent = 'CRÍTICO';
      badgeRam.classList.add('badge-critical');
    } else if (usoPct >= 70) {
      badgeRam.textContent = 'ATENÇÃO';
      badgeRam.classList.add('badge-warning');
    } else {
      badgeRam.textContent = 'NORMAL';
      badgeRam.classList.add('badge-normal');
    }
  }

  // KPI 3: Memória disponível
  definirTexto('#kpi-mem-disponivel', `${formatarNumeroBR(ramAtual.disponivel_gb, 1)} GB`);
  definirTexto(
    '#kpi-mem-sub',
    `${formatarNumeroBR(ramAtual.usada_gb, 1)} GB usados de ${formatarNumeroBR(ramAtual.total_gb, 1)} GB`
  );

  // KPI 4: Swap usado
  definirTexto('#kpi-swap-valor', `${formatarNumeroBR(swapAtual.uso_percent, 0)}%`);
  definirTexto(
    '#kpi-swap-sub',
    `${formatarNumeroBR(swapAtual.usada_gb, 1)} GB de ${formatarNumeroBR(swapAtual.total_gb, 1)} GB`
  );

  // KPI 5: Alertas de RAM (24h)
  definirTexto('#kpi-alertas-valor', String(alertas24h.total ?? 0));
  definirTexto(
    '#kpi-alertas-sub',
    `${alertas24h.atencao ?? 0} de atenção · ${alertas24h.critico ?? 0} crítico`
  );

  // Banner de Próximo Pico
  const banner = document.querySelector('.alert-banner');
  if (banner) {
    if (pico && pico.evento) {
      banner.style.display = '';
      const diasTxt =
        pico.dias_restantes === 0
          ? 'hoje'
          : pico.dias_restantes === 1
          ? 'amanhã'
          : `em ${pico.dias_restantes} dias`;
      banner.innerHTML = `<strong>ALERTA DE ALTA DEMANDA:</strong> Próximo pico esperado: <span class="highlight-peak">${pico.evento}, ${pico.data_formatada}</span> - ${diasTxt}`;
    } else {
      banner.style.display = 'none';
    }
  }

  // Pílulas abaixo do gráfico de Swap
  definirTexto('#pill-swap-out', `Swap-out agora: ${formatarNumeroBR(swapAtual.sout_mb_s ?? 0, 1)} MB/s`);
  definirTexto('#pill-swap-in', `Swap-in agora: ${formatarNumeroBR(swapAtual.sin_mb_s ?? 0, 1)} MB/s`);

  const hist15m = dados?.janelas_15m?.historico_15m || [];
  let janelasAltas = 0;
  for (let i = hist15m.length - 1; i >= 0; i--) {
    if (Number(hist15m[i]?.swap_sout_mb_s ?? 0) >= 1.0) {
      janelasAltas++;
    } else {
      break;
    }
  }
  const pillSustentado = document.querySelector('#pill-swap-sustentado');
  if (pillSustentado) {
    if (janelasAltas >= 2) {
      pillSustentado.style.display = '';
      pillSustentado.textContent = `Alto sustentado há ${formatarMinutos(janelasAltas * 15)}`;
    } else {
      pillSustentado.style.display = 'none';
    }
  }
}

function renderizarTabelaProcessos() {
  const tbody = document.querySelector('#tbody-processos') || document.querySelector('table tbody');
  if (!tbody) return;

  const lista = dadosDashboardAtual?.ram?.processos?.[abaProcessosAtiva] || [];

  if (lista.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="5" style="text-align: center; color: #64748b; padding: 16px;">
          Nenhum processo ativo capturado no ciclo recente.
        </td>
      </tr>`;
    return;
  }

  tbody.innerHTML = lista
    .map((proc) => {
      const tend = Number(proc.tendencia_mb_h ?? 0);
      let tendHtml = '<span class="trend-stable">→ estável</span>';

      if (tend >= 50) {
        tendHtml = `<span class="trend-critical">↑ +${formatarNumeroBR(tend, 0)} MB/h</span>`;
      } else if (tend > 5) {
        tendHtml = `<span class="trend-warning">↗ +${formatarNumeroBR(tend, 0)} MB/h</span>`;
      } else if (tend < -5) {
        tendHtml = `<span class="trend-down">↘ ${formatarNumeroBR(tend, 0)} MB/h</span>`;
      }

      return `
        <tr>
          <td>${proc.pid ?? '--'}</td>
          <td><strong>${proc.processo ?? 'desconhecido'}</strong></td>
          <td>${formatarNumeroBR(proc.ram_mb, 0)} MB</td>
          <td>${formatarNumeroBR(proc.ram_percent, 1)}%</td>
          <td>${tendHtml}</td>
        </tr>`;
    })
    .join('');
}

// ==========================================================================================
// BUSCA NA API NODE.JS E INICIALIZAÇÃO
// ==========================================================================================

function obterIdentificadorSelecionado() {
  const selectMaquina = document.querySelector('#select-maquina');
  if (selectMaquina && selectMaquina.value) return selectMaquina.value;

  const params = new URLSearchParams(window.location.search);
  return params.get('maquina') || params.get('identificador') || '';
}

async function carregarDashboardRAM() {
  const identificador = obterIdentificadorSelecionado();
  const rota = identificador
    ? `${API_BASE}/dashboard/ram/${encodeURIComponent(identificador)}`
    : `${API_BASE}/dashboard/ram`;

  try {
    const resposta = await fetch(rota, {
      headers: { Accept: 'application/json' },
    });
    if (!resposta.ok) {
      throw new Error(`HTTP ${resposta.status}`);
    }

    dadosDashboardAtual = await resposta.json();
    const historico15m = dadosDashboardAtual?.janelas_15m?.historico_15m || [];

    atualizarKPIsEBanner(dadosDashboardAtual);
    criarGraficoProjecao(
      'grafico-ram-projecao',
      historico15m,
      dadosDashboardAtual?.ram?.previsao,
      dadosDashboardAtual?.ram?.atual?.uso_percent
    );
    criarGraficoPaginacao('grafico-paginacao', historico15m);
    renderizarTabelaProcessos();
  } catch (erro) {
    console.error('[Dashboard RAM] Falha ao carregar dados da API:', erro);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  // Abas da tabela ("Maior uso" / "Maior crescimento")
  const tabs = document.querySelectorAll('.table-tabs .tab');
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', (e) => {
      tabs.forEach((t) => t.classList.remove('active'));
      e.currentTarget.classList.add('active');
      abaProcessosAtiva =
        e.currentTarget.dataset.aba || (index === 0 ? 'maior_uso' : 'maior_crescimento');
      renderizarTabelaProcessos();
    });
  });

  // Troca de máquina no seletor do topo
  const selectMaquina = document.querySelector('#select-maquina');
  if (selectMaquina) {
    selectMaquina.addEventListener('change', carregarDashboardRAM);
  }

  // Primeira carga + atualização periódica
  carregarDashboardRAM();
  setInterval(carregarDashboardRAM, INTERVALO_ATUALIZACAO_MS);

  if (typeof configurarBotaoTelaCheia === 'function') {
    configurarBotaoTelaCheia();
  }
});