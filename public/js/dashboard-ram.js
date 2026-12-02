const API_BASE =
  window.TRACKCOMMERCE_API ||
  (window.location.protocol.startsWith('http')
    ? window.location.origin
    : 'http://localhost:3333');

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
    previsao.estado === 'estimado' &&
    minsCritico !== null &&
    minsCritico > 0 &&
    minsCritico <= 240;

  const labelProjecao = temProjecaoAlta
    ? `+${formatarMinutos(minsCritico).replace('≈ ', '').replace(' ', '')}`
    : '+1h';

  const baseAtual =
    previsao?.uso_suavizado ?? valoresHistoricos[valoresHistoricos.length - 1] ?? 0;

  const valorProjetado = temProjecaoAlta
    ? Number(previsao.projecao_percent ?? 85)
    : Number(
        Math.min(
          100,
          Math.max(0, Number(baseAtual) + Number(previsao?.taxa_pct_por_hora ?? 0))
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
            label: (context) =>
              ` ${context.dataset.label}: ${formatarNumeroBR(context.parsed.y, 1)}%`,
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

  // Cabeçalho: última atualização e servidor selecionado
  if (dados?.maquina?.ultimo_registro) {
    const hora = formatarHoraLabel(dados.maquina.ultimo_registro);
    definirTexto('#ultima-atualizacao', `Última atualização: ${hora}`);
  }
  definirTexto(
    '#server-nome',
    dados?.maquina?.nome || dados?.maquina?.hostname || dados?.maquina?.identifier || 'Servidor'
  );
  definirTexto('#server-regiao', dados?.infra?.ec2_region || dados?.maquina?.os || 'Local');

  // KPI 1: Tempo estimado até o limite (usa previsao.estado da ETL)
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

  let textoTempo = formatarMinutos(previsao.minutos_ate_critico);
  let subTempo = 'sem tendência de saturação';

  if (previsao.estado === 'calculando') {
    textoTempo = 'Calculando...';
    subTempo = 'aguardando mais amostras';
  } else if (previsao.estado === 'limite_atingido') {
    textoTempo = 'Limite atingido';
    subTempo = 'acima do limite crítico (85%)';
  } else if (previsao.estado === 'mais_de_24h') {
    textoTempo = '> 24h';
    subTempo = 'crescimento lento (< 85% em 24h)';
  } else if (previsao.estado === 'estimado') {
    textoTempo = formatarMinutos(previsao.minutos_ate_critico);
    subTempo = 'até atingir 85% (crítico)';
  }

  definirTexto('#kpi-tempo-valor', textoTempo);
  definirTexto('#kpi-tempo-sub', subTempo);

  // KPI 2: Uso atual de RAM (mantendo .kpi-value e .kpi-tag do seu CSS)
  const usoPct = Number(ramAtual.uso_percent ?? 0);
  const elRamValor = document.querySelector('#kpi-ram-valor');
  if (elRamValor) {
    elRamValor.textContent = `${formatarNumeroBR(usoPct, 0)}%`;
    elRamValor.classList.toggle('orange', usoPct >= 70);
  }

  const badgeRam = document.querySelector('#kpi-ram-badge');
  if (badgeRam) {
    badgeRam.className = 'kpi-tag';
    if (usoPct >= 85) {
      badgeRam.textContent = 'CRÍTICO';
      badgeRam.classList.add('critical');
    } else if (usoPct >= 70) {
      badgeRam.textContent = 'ATENÇÃO';
      badgeRam.classList.add('warning');
    } else {
      badgeRam.textContent = 'NORMAL';
      badgeRam.classList.add('normal');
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
    `${alertas24h.atencao ?? 0} de atenção - ${alertas24h.critico ?? 0} crítico`
  );

  // Banner de Próximo Pico (preservando .alert-content e .alert-icon)
  const banner = document.querySelector('#alert-banner');
  const bannerTexto = document.querySelector('#alert-banner-texto');
  if (banner && bannerTexto) {
    if (pico && pico.evento) {
      banner.style.display = '';
      const diasTxt =
        pico.dias_restantes === 0
          ? 'hoje'
          : pico.dias_restantes === 1
          ? 'amanhã'
          : `em ${pico.dias_restantes} dias`;
      bannerTexto.innerHTML = `Próximo pico esperado: <strong>${pico.evento}, ${pico.data_formatada}</strong> · ${diasTxt}`;
    } else {
      banner.style.display = 'none';
    }
  }

  // Pílulas abaixo do gráfico de Swap (usa swapAtual.sustentado da ETL)
  definirTexto('#pill-swap-out', `${formatarNumeroBR(swapAtual.sout_mb_s ?? 0, 1)} MB/s`);
  definirTexto('#pill-swap-in', `${formatarNumeroBR(swapAtual.sin_mb_s ?? 0, 1)} MB/s`);

  const sustentado = swapAtual.sustentado;
  const pillSustentado = document.querySelector('#pill-swap-sustentado');
  if (pillSustentado) {
    if (sustentado?.ativo && Number(sustentado.minutos) >= 15) {
      pillSustentado.style.display = '';
      pillSustentado.textContent = `Alto sustentado há ${formatarMinutos(sustentado.minutos)}`;
    } else {
      pillSustentado.style.display = 'none';
    }
  }
}

function renderizarTabelaProcessos() {
  const tbody = document.querySelector('#tabela-processos-tendencia');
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
      const nivel = proc.tendencia_nivel;
      let classeTend = 'tendency stable';
      let textoTend = '→ estável';

      if (nivel === 'subindo_rapido' || tend >= 100) {
        classeTend = 'tendency up';
        textoTend = `↑ +${formatarNumeroBR(tend, 0)} MB/h`;
      } else if (nivel === 'subindo' || tend >= 10) {
        classeTend = 'tendency up';
        textoTend = `↗ +${formatarNumeroBR(tend, 0)} MB/h`;
      } else if (nivel === 'caindo' || tend <= -10) {
        classeTend = 'tendency down';
        textoTend = `↘ ${formatarNumeroBR(tend, 0)} MB/h`;
      }

      return `
        <tr>
          <td class="pid">${proc.pid ?? '--'}</td>
          <td>${proc.processo ?? 'desconhecido'}</td>
          <td class="num">${formatarNumeroBR(proc.ram_mb, 0)} MB</td>
          <td class="num">${formatarNumeroBR(proc.ram_percent, 1)}%</td>
          <td class="${classeTend}">${textoTend}</td>
        </tr>`;
    })
    .join('');
}

// ==========================================================================================
// BUSCA NA API NODE.JS E INICIALIZAÇÃO
// ==========================================================================================

async function obterContextoServidor() {
  const params = new URLSearchParams(window.location.search);
  const empresaId =
    params.get('empresa') ||
    sessionStorage.getItem('ID_EMPRESA') ||
    sessionStorage.getItem('FK_EMPRESA') ||
    sessionStorage.getItem('idEmpresa') ||
    '1';

  let identificador =
    params.get('maquina') ||
    params.get('identificador') ||
    sessionStorage.getItem('IDENTIFICADOR_SERVIDOR') ||
    sessionStorage.getItem('IDENTIFICADOR_INSTANCIA') ||
    sessionStorage.getItem('identificadorServidor') ||
    sessionStorage.getItem('SERVIDOR_SELECIONADO') ||
    sessionStorage.getItem('maquinaSelecionada') ||
    '';

  // Fallback: busca a 1ª instância da empresa no MySQL se nada estiver salvo na sessão
  if (!identificador) {
    try {
      const respLista = await fetch(`${API_BASE}/instancia/listar/${encodeURIComponent(empresaId)}`);
      if (respLista.status === 200) {
        const instancias = await respLista.json();
        if (Array.isArray(instancias) && instancias.length > 0) {
          identificador =
            instancias[0].identificador ||
            instancias[0].identifier ||
            instancias[0].identificadorServidor ||
            '';
        }
      }
    } catch (_) {
      // ignora falha de fallback e reporta abaixo
    }
  }

  return { empresaId, identificador };
}

async function carregarDashboardRAM() {
  const { empresaId, identificador } = await obterContextoServidor();
  if (!identificador) {
    console.warn('[Dashboard RAM] Nenhum identificador de servidor encontrado.');
    return;
  }

  const rota = `${API_BASE}/instancia/dashboard/${encodeURIComponent(empresaId)}/${encodeURIComponent(identificador)}`;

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

  // Primeira carga + atualização periódica
  carregarDashboardRAM();
  setInterval(carregarDashboardRAM, INTERVALO_ATUALIZACAO_MS);
});