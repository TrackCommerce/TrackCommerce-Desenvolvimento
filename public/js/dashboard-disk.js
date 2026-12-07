let LIMITE_MODERADO_DISCO = 80;
let LIMITE_CRITICO_DISCO = 90;
let requisicaoAtual = 0;

let chartUsoDisco = null;
let chartIoBytes = null;
let chartIoIops = null;
let chartIoLatency = null;
let periodoAtual = '1h';

function escapeHtml(texto) {
  return String(texto == null ? '' : texto)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function definirErroCard(elemento, mensagem) {
  if (!elemento) return;
  let overlay = elemento.querySelector('.kpi-erro-overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.className = 'kpi-erro-overlay';
    overlay.setAttribute('role', 'alert');
    elemento.appendChild(overlay);
  }
  overlay.innerHTML = `
    <span class="kpi-erro-icone" aria-hidden="true">!</span>
    <strong class="kpi-erro-titulo">Indicador indisponível</strong>
    <p class="kpi-erro-mensagem">${escapeHtml(mensagem || 'Não foi possível carregar os dados de disco.')}</p>
  `;
}

function limparErroCard(elemento) {
  if (!elemento) return;
  const overlay = elemento.querySelector('.kpi-erro-overlay');
  if (overlay) overlay.remove();
}

function exibirErroDashboardDisco(mensagem) {
  const alvos = [
    document.querySelector('.kpi-strip'),
    ...document.querySelectorAll('.row-top .card'),
    document.querySelector('.card-performance')
  ];
  alvos.forEach((el) => definirErroCard(el, mensagem));
}

function limparErrosDashboardDisco() {
  const alvos = [
    document.querySelector('.kpi-strip'),
    ...document.querySelectorAll('.row-top .card'),
    document.querySelector('.card-performance')
  ];
  alvos.forEach((el) => limparErroCard(el));
}

function criarGraficoUsoDisco(idCanvas, labels, dados) {
  const ctx = document.getElementById(idCanvas);
  if (!ctx) return null;
  if (chartUsoDisco) chartUsoDisco.destroy();

  chartUsoDisco = new Chart(ctx, {
    type: 'line',
    data: {
      labels: labels,
      datasets: [
        {
          label: `Crítico (${LIMITE_CRITICO_DISCO}%)`,
          data: Array(labels.length).fill(LIMITE_CRITICO_DISCO),
          borderColor: '#dc2626',
          borderWidth: 1.4,
          borderDash: [4, 4],
          fill: false,
          tension: 0,
          pointRadius: 0,
          pointHoverRadius: 0
        },
        {
          label: `Atenção (${LIMITE_MODERADO_DISCO}%)`,
          data: Array(labels.length).fill(LIMITE_MODERADO_DISCO),
          borderColor: '#d97706',
          borderWidth: 1.2,
          borderDash: [3, 3],
          fill: false,
          tension: 0,
          pointRadius: 0,
          pointHoverRadius: 0
        },
        {
          label: 'Uso atual',
          data: dados,
          borderColor: '#0369a1',
          backgroundColor: 'rgba(3, 105, 161, 0.08)',
          borderWidth: 2.2,
          fill: true,
          tension: 0,
          pointRadius: 2,
          pointHoverRadius: 4,
          pointHoverBackgroundColor: '#0369a1'
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      resizeDelay: 50,
      animation: { duration: 280 },
      interaction: { mode: 'index', intersect: false },
      layout: { padding: { top: 4, right: 6, bottom: 0, left: 0 } },
      plugins: {
        legend: { display: false },
        tooltip: {
          displayColors: true,
          boxWidth: 6,
          boxHeight: 6,
          usePointStyle: true,
          callbacks: {
            label: (context) => ` ${context.dataset.label}: ${context.parsed.y}%`
          }
        }
      },
      scales: {
        x: {
          ticks: {
            color: '#64748b',
            font: { size: 11.5, family: "'Outfit', sans-serif", weight: '600' },
            padding: 3
          },
          grid: { display: false },
          border: { color: '#e2e8f0', width: 1 }
        },
        y: {
          min: 0,
          max: 100,
          ticks: {
            stepSize: 25,
            color: '#64748b',
            font: { size: 11.5, family: "'Outfit', sans-serif", weight: '600' },
            padding: 5,
            callback: (v) => `${v}%`
          },
          grid: { color: '#eef2f6', drawTicks: false },
          border: { display: false }
        }
      }
    }
  });
  return chartUsoDisco;
}

function criarGraficoDuasLinhas(instanciaAtual, idCanvas, labels, dados1, cor1, dados2, cor2, label1, label2, unidade) {
  const ctx = document.getElementById(idCanvas);
  if (!ctx) return null;
  if (instanciaAtual) instanciaAtual.destroy();

  const maxVal = Math.max(...dados1, ...dados2, 1);
  const suggestedMax = Math.ceil((maxVal * 1.2) / 5) * 5 || 10;

  return new Chart(ctx, {
    type: 'line',
    data: {
      labels: labels,
      datasets: [
        {
          label: label1,
          data: dados1,
          borderColor: cor1,
          backgroundColor: cor1,
          borderWidth: 2,
          fill: false,
          tension: 0,
          pointRadius: 0,
          pointHoverRadius: 4,
          pointHoverBackgroundColor: cor1
        },
        {
          label: label2,
          data: dados2,
          borderColor: cor2,
          backgroundColor: cor2,
          borderWidth: 2,
          fill: false,
          tension: 0,
          pointRadius: 0,
          pointHoverRadius: 4,
          pointHoverBackgroundColor: cor2
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      resizeDelay: 50,
      animation: { duration: 280 },
      interaction: { mode: 'index', intersect: false },
      layout: { padding: { top: 4, right: 6, bottom: 0, left: 0 } },
      plugins: {
        legend: { display: false },
        tooltip: {
          displayColors: true,
          boxWidth: 6,
          boxHeight: 6,
          usePointStyle: true,
          callbacks: {
            label: (context) => ` ${context.dataset.label}: ${context.parsed.y} ${unidade}`
          }
        }
      },
      scales: {
        x: {
          ticks: {
            color: '#64748b',
            font: { size: 11.5, family: "'Outfit', sans-serif", weight: '600' },
            padding: 3
          },
          grid: { display: false },
          border: { color: '#e2e8f0', width: 1 }
        },
        y: {
          min: 0,
          suggestedMax: suggestedMax,
          ticks: {
            maxTicksLimit: 5,
            color: '#64748b',
            font: { size: 11.5, family: "'Outfit', sans-serif", weight: '600' },
            padding: 5,
            callback: (v) => Number.isInteger(v) ? v : ''
          },
          grid: { color: '#eef2f6', drawTicks: false },
          border: { display: false }
        }
      }
    }
  });
}

function renderizarParticoes(particoes) {
  const container = document.getElementById('lista-particoes');
  if (!container || !Array.isArray(particoes)) return;
  if (particoes.length === 0) {
    container.innerHTML = '<p class="text-muted">Nenhuma partição reportada.</p>';
    definirTexto('disco-footer-critica', 'Maior ocupação: --');
    return;
  }

  let maisCheia = { mountpoint: '/', pct: 0 };

  container.innerHTML = particoes.map((p) => {
    const usado = Number(p.usado_gb ?? p.usadoGb) || 0;
    const total = Number(p.total_gb ?? p.totalGb) || 0;
    const pct = p.percent != null
      ? Math.round(p.percent)
      : (total > 0 ? Math.round((usado / total) * 100) : 0);
    if (pct > maisCheia.pct) maisCheia = { mountpoint: p.mountpoint, pct };

    let barClass = 'bar-green';
    let pctClass = '';
    if (pct >= LIMITE_CRITICO_DISCO) {
      barClass = 'bar-red';
      pctClass = 'text-red';
    } else if (pct >= LIMITE_MODERADO_DISCO) {
      barClass = 'bar-orange';
      pctClass = 'text-orange';
    } else if (pct >= 55) {
      barClass = 'bar-blue';
    }

    return `
      <div class="partition-item">
        <div class="partition-header">
          <div class="partition-label">
            <span class="partition-name" title="${p.device || '-'}">${p.mountpoint || '/'}</span>
            <span class="partition-size">${Number(usado.toFixed(1))} GB / ${Number(total.toFixed(1))} GB</span>
          </div>
          <span class="partition-percentage ${pctClass}">${pct}%</span>
        </div>
        <div class="progress-track" role="progressbar" aria-label="Uso da partição ${p.mountpoint || '/'}" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100">
          <div class="progress-bar ${barClass}" style="width: ${pct}%;"></div>
        </div>
      </div>
    `;
  }).join('');

  definirTexto('disco-footer-critica', `Maior ocupação: ${maisCheia.mountpoint} (${maisCheia.pct}%)`);
}

function renderizarProcessosDisco(processos) {
  const tbody = document.getElementById('tabela-processos-disco');
  if (!tbody || !Array.isArray(processos)) return;
  if (processos.length === 0) {
    definirTexto('disco-proc-badge', 'MB/s');
    tbody.innerHTML = '<tr><td colspan="5">Sem processos de I/O registrados.</td></tr>';
    return;
  }

  let totalTop5 = 0;
  tbody.innerHTML = processos.slice(0, 5).map((proc) => {
    const leitura = Number(proc.leitura_mb_s ?? proc.leituraMbS) || 0;
    const escrita = Number(proc.escrita_mb_s ?? proc.escritaMbS) || 0;
    const total = leitura + escrita;
    totalTop5 += total;
    return `
      <tr>
        <td class="pid">${proc.pid ?? '-'}</td>
        <td class="proc-name" title="${proc.nome || ''}">${proc.nome || 'desconhecido'}</td>
        <td class="num proc-read">${leitura.toFixed(1)} MB/s</td>
        <td class="num proc-write">${escrita.toFixed(1)} MB/s</td>
        <td class="num proc-total">${total.toFixed(1)}</td>
      </tr>
    `;
  }).join('');

  definirTexto('disco-proc-badge', `MB/s · Total: ${totalTop5.toFixed(1)}`);
}

function redimensionarGraficos() {
  setTimeout(() => {
    [chartUsoDisco, chartIoBytes, chartIoIops, chartIoLatency].forEach((grafico) => {
      if (grafico && typeof grafico.resize === 'function') {
        grafico.resize();
      }
    });
  }, 60);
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

  document.addEventListener('keydown', (e) => {
    if (e.key === 'F11' && estaEmTelaCheia()) {
      e.preventDefault();
      sairTelaCheia();
      return;
    }

    const overlay = document.getElementById('menu-overlay');
    const modalFechado = !overlay || overlay.hidden;
    if (e.key === 'Escape' && document.body.classList.contains('modo-tela-cheia') && modalFechado) {
      sairTelaCheia();
    }
  });

  sincronizarEstado();
}

function definirTexto(id, texto) {
  const el = document.getElementById(id);
  if (el) el.textContent = texto;
}

const num = (v, fallback = 0) => (v != null && Number.isFinite(Number(v)) ? Number(v) : fallback);
const arred = (v, casas = 1) => Number(num(v).toFixed(casas));
const serieOu = (arr, fallback) => (Array.isArray(arr) && arr.length ? arr : [fallback]);

function atualizarBadgeTopbar(nome, identificador, status) {
  const badge = document.getElementById('servidor-monitorado-badge');
  if (!badge) return;
  badge.classList.remove('critico', 'atencao', 'estavel');
  badge.classList.add(status);
  definirTexto('servidor-monitorado-nome', nome);
  definirTexto('servidor-monitorado-id', identificador ? `• ${identificador}` : '');
}

function aplicarDashboardDisco(dados) {
  limparErrosDashboardDisco();
  const disco = dados.disco || {};
  const atual = disco.atual || {};
  const iops = atual.iops || {};
  const lat = atual.latencia_ms || {};
  const prev = disco.previsao || {};
  const s = dados.series || {};

  LIMITE_MODERADO_DISCO = num(dados.limites?.armazenamento?.moderado, 80);
  LIMITE_CRITICO_DISCO = num(dados.limites?.armazenamento?.critico, 90);

  const nomeServidor = dados.instancia?.nome || 'Servidor';
  const identificador = dados.instancia?.identificador || '';
  const usoNum = Math.round(num(atual.uso_percent));
  const status = usoNum >= LIMITE_CRITICO_DISCO ? 'critico' : (usoNum >= LIMITE_MODERADO_DISCO ? 'atencao' : 'estavel');
  atualizarBadgeTopbar(nomeServidor, identificador, status);

  const totalGb = Math.round(num(atual.total_gb));
  const usadoGb = Math.round(num(atual.usado_gb));
  const livreGb = Math.round(num(atual.livre_gb, Math.max(0, totalGb - usadoGb)));
  const proximoPico = disco.proximo_pico
    ? `${disco.proximo_pico.evento} (${disco.proximo_pico.dias_restantes}d)`
    : (dados._mockInfo?.pico || 'Sem pico próximo');
  const dp60Texto = dados._mockInfo?.dp60 || (prev.status === 'critico' ? 'tendência crítica' : 'dp60 monitorado');

  const particoes = Array.isArray(disco.particoes) ? disco.particoes : [];
  definirTexto('disco-total-badge', particoes.length > 0 ? `${particoes.length} ${particoes.length === 1 ? 'partição' : 'partições'}` : `${totalGb} GB total`);
  definirTexto('disco-pico-badge', proximoPico);
  definirTexto('disco-perf-badge', `Janela: ${periodoAtual} · ${dp60Texto}`);

  const labels = serieOu(s.labels, 'Agora');
  const serieUso = serieOu(s.uso_percent, usoNum);
  const serieBytesL = serieOu(s.leitura_mb_s, arred(atual.leitura_mb_s));
  const serieBytesG = serieOu(s.escrita_mb_s, arred(atual.escrita_mb_s));
  const serieIopsL = serieOu(s.iops_leitura, Math.round(num(iops.leitura)));
  const serieIopsG = serieOu(s.iops_escrita, Math.round(num(iops.escrita)));
  const serieLatMedia = serieOu(s.latencia_media_ms, arred(lat.media));
  const serieLatP95 = serieOu(s.latencia_p95_ms, arred(lat.p95));

  const lastByteRead = arred(atual.leitura_mb_s ?? serieBytesL.at(-1));
  const lastByteWrite = arred(atual.escrita_mb_s ?? serieBytesG.at(-1));
  const lastIopsRead = Math.round(num(iops.leitura ?? serieIopsL.at(-1)));
  const lastIopsWrite = Math.round(num(iops.escrita ?? serieIopsG.at(-1)));
  const lastLatMedia = arred(lat.media ?? serieLatMedia.at(-1));
  const lastLatP95 = arred(lat.p95 ?? serieLatP95.at(-1));

  const elKpiEstado = document.getElementById('kpi-disco-estado');
  const elKpiEstadoSub = document.getElementById('kpi-disco-estado-sub');
  if (elKpiEstado) {
    elKpiEstado.classList.remove('status-normal', 'status-atencao', 'status-critico');
    if (usoNum >= LIMITE_CRITICO_DISCO) {
      elKpiEstado.textContent = 'Armazenamento crítico';
      elKpiEstado.classList.add('status-critico');
      if (elKpiEstadoSub) elKpiEstadoSub.textContent = `Volume / em ${usoNum}% · acima de ${LIMITE_CRITICO_DISCO}% (alerta Jira ativo)`;
    } else if (usoNum >= LIMITE_MODERADO_DISCO) {
      elKpiEstado.textContent = 'Volume em atenção';
      elKpiEstado.classList.add('status-atencao');
      if (elKpiEstadoSub) elKpiEstadoSub.textContent = `Volume / em ${usoNum}% · entre ${LIMITE_MODERADO_DISCO}% e ${LIMITE_CRITICO_DISCO}%`;
    } else {
      elKpiEstado.textContent = 'Operação normal';
      elKpiEstado.classList.add('status-normal');
      if (elKpiEstadoSub) elKpiEstadoSub.textContent = `Volume / em ${usoNum}% · limites (${LIMITE_MODERADO_DISCO}% / ${LIMITE_CRITICO_DISCO}%)`;
    }
  }

  const pctPart = (p) => {
    if (p.percent != null) return Math.round(Number(p.percent) || 0);
    const u = Number(p.usado_gb ?? p.usadoGb) || 0;
    const t = Number(p.total_gb ?? p.totalGb) || 0;
    return t > 0 ? Math.round((u / t) * 100) : 0;
  };
  const criticas = particoes.filter((p) => pctPart(p) >= LIMITE_CRITICO_DISCO).length;
  const emAtencao = particoes.filter((p) => pctPart(p) >= LIMITE_MODERADO_DISCO && pctPart(p) < LIMITE_CRITICO_DISCO).length;
  const estaveis = Math.max(0, particoes.length - criticas - emAtencao);
  const maiorPart = particoes.reduce((top, p) => (pctPart(p) > top.pct ? { nome: p.mountpoint || '/', pct: pctPart(p) } : top), { nome: '/', pct: 0 });
  const elVolumes = document.getElementById('kpi-disco-volumes');
  if (elVolumes) {
    elVolumes.classList.remove('status-normal', 'status-atencao', 'status-critico');
    if (criticas > 0) {
      elVolumes.textContent = `${criticas} de ${particoes.length} volumes críticos`;
      elVolumes.classList.add('status-critico');
    } else if (emAtencao > 0) {
      elVolumes.textContent = `${emAtencao} de ${particoes.length} volumes em atenção`;
      elVolumes.classList.add('status-atencao');
    } else {
      elVolumes.textContent = `0 de ${particoes.length} volumes em alerta`;
      elVolumes.classList.add('status-normal');
    }
  }
  definirTexto(
    'kpi-disco-volumes-sub',
    particoes.length > 0 ? `${estaveis} estáveis · maior: ${maiorPart.nome} (${maiorPart.pct}%)` : 'Nenhuma partição monitorada'
  );

  const diasAteCritico = prev.dias_ate_critico != null ? Math.round(num(prev.dias_ate_critico)) : 999;
  definirTexto('disco-bloco-badge', `~${Math.round(num(atual.kb_por_op))} KB/op · MB/s`);
  definirTexto('disco-lat-badge', `L: ${arred(lat.leitura)} ms · G: ${arred(lat.escrita)} ms`);

  const iowaitPct = arred(dados.iowait_pct);
  const swapIoMbS = arred(num(dados.swap?.sin_mb_s) + num(dados.swap?.sout_mb_s));
  const elIoWait = document.getElementById('kpi-disco-iowait');
  const elIoWaitSub = document.getElementById('kpi-disco-iowait-sub');
  if (elIoWait) {
    elIoWait.classList.remove('status-normal', 'status-atencao', 'status-critico');
    elIoWait.textContent = `IOwait ${iowaitPct}% · ${swapIoMbS.toFixed(1)} MB/s`;
    if (iowaitPct >= 15 || swapIoMbS >= 5) {
      elIoWait.classList.add('status-critico');
      if (elIoWaitSub) elIoWaitSub.textContent = 'CPU aguardando disco + paginação Swap';
    } else if (iowaitPct >= 7) {
      elIoWait.classList.add('status-atencao');
      if (elIoWaitSub) elIoWaitSub.textContent = 'Leve fila de I/O na CPU';
    } else {
      elIoWait.classList.add('status-normal');
      if (elIoWaitSub) elIoWaitSub.textContent = 'Sem gargalo de CPU/RAM no disco';
    }
  }

  definirTexto('disco-uso-atual', `${usoNum}%`);
  const elPrevPill = document.getElementById('disco-previsao-pill');
  if (elPrevPill) {
    elPrevPill.classList.remove('warn', 'crit');
    if (usoNum >= LIMITE_CRITICO_DISCO) {
      elPrevPill.textContent = `Limite ${LIMITE_CRITICO_DISCO}% atingido`;
      elPrevPill.classList.add('crit');
    } else {
      elPrevPill.textContent = `~${diasAteCritico}d até ${LIMITE_CRITICO_DISCO}%`;
      if (diasAteCritico <= 15) elPrevPill.classList.add('warn');
    }
  }

  const eventoClasse = dados._mockInfo?.classe || (status === 'estavel' ? 'normal' : status);
  const eventoTexto = dados._mockInfo?.evento || (status === 'critico'
    ? `Disco em ${usoNum}% (≥ ${LIMITE_CRITICO_DISCO}% · limite crítico).`
    : (status === 'atencao'
      ? `Disco em ${usoNum}% (≥ ${LIMITE_MODERADO_DISCO}% · limite de atenção).`
      : 'Sem ocorrências críticas de disco na janela atual.'));
  definirTexto('disco-ultimo-evento', eventoTexto);
  const elEventTag = document.getElementById('disco-ultimo-evento-tag');
  if (elEventTag) {
    elEventTag.className = `event-tag ${eventoClasse}`;
    elEventTag.textContent = eventoClasse === 'critico' ? 'Crítico' : (eventoClasse === 'atencao' ? 'Atenção' : 'Normal');
  }

  renderizarParticoes(disco.particoes || []);
  definirTexto('disco-footer-usados', `${usadoGb} GB usados • ${livreGb} GB livres`);
  renderizarProcessosDisco(disco.processos_top5 || []);

  definirTexto('disco-bytes-read', `${lastByteRead} MB/s`);
  definirTexto('disco-bytes-write', `${lastByteWrite} MB/s`);
  definirTexto('disco-iops-read', `${lastIopsRead} IOPS`);
  definirTexto('disco-iops-write', `${lastIopsWrite} IOPS`);
  definirTexto('disco-lat-media', `${lastLatMedia} ms`);
  definirTexto('disco-lat-p95', `${lastLatP95} ms`);

  criarGraficoUsoDisco('grafico-uso-disco', labels, serieUso);
  chartIoBytes = criarGraficoDuasLinhas(chartIoBytes, 'grafico-io-bytes', labels, serieBytesL, '#047857', serieBytesG, '#c2410c', 'Leitura', 'Gravação', 'MB/s');
  chartIoIops = criarGraficoDuasLinhas(chartIoIops, 'grafico-io-iops', labels, serieIopsL, '#047857', serieIopsG, '#c2410c', 'Leitura', 'Gravação', 'IOPS');
  chartIoLatency = criarGraficoDuasLinhas(chartIoLatency, 'grafico-io-latency', labels, serieLatMedia, '#0369a1', serieLatP95, '#c2410c', 'Média', 'Percentil 95', 'ms');
}

async function carregarDashboardDisco(periodo, forcarAtualizacao = false) {
  periodoAtual = periodo || periodoAtual;
  const reqId = ++requisicaoAtual;
  const servidor = typeof obterServidorAtual === 'function' ? obterServidorAtual() : null;
  const identificador = new URLSearchParams(window.location.search).get('identificador')
    || servidor?.identificador
    || sessionStorage.getItem('SERVIDOR_SELECIONADO_IDENTIFICADOR')
    || '';

  if (!identificador) {
    exibirErroDashboardDisco('Instância não identificada na sessão. Selecione um servidor para visualizar as métricas de disco.');
    return;
  }

  try {
    const url = `/api/dashboard/disco?identificador=${encodeURIComponent(identificador)}&periodo=${encodeURIComponent(periodoAtual)}${forcarAtualizacao ? '&atualizar=1' : ''}`;
    const resp = await fetch(url, { cache: 'no-store' });
    const payload = await resp.json().catch(() => null);
    if (!resp.ok) {
      throw new Error((payload && payload.erro) || `Erro ao consultar dados de disco (HTTP ${resp.status}).`);
    }
    if (reqId !== requisicaoAtual) return;
    aplicarDashboardDisco(payload);
  } catch (erro) {
    console.error('[dashboard-disk] Falha ao carregar métricas de disco:', erro);
    if (reqId === requisicaoAtual) {
      exibirErroDashboardDisco(erro.message || 'Falha de comunicação com o servidor.');
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.period-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.period-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      carregarDashboardDisco(btn.dataset.period);
    });
  });

  carregarDashboardDisco('1h');
  setInterval(() => carregarDashboardDisco(periodoAtual, true), 30000);
  configurarBotaoTelaCheia();

  window.addEventListener('resize', () => {
    if (window.scrollX > 0) window.scrollTo({ left: 0 });
  });
});
