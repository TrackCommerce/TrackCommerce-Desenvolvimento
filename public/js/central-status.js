// Central de Status (Gestor de Infraestrutura/TI) integrada ao Bucket Gold em RAM via API Express
const CORES_COMPONENTES = {
  CPU: '#7c3aed',
  RAM: '#f59e0b',
  DISCO: '#10b981',
  REDE: '#3b82f6'
};

const ESTADO = {
  filtroData: '6m', // '12m' | '6m' | '30d' | '1d'
  filtroBaseAnual: 'media_todos', // 'media_todos' | 'ano_anterior'
  filtroComposicaoFin: 'total', // 'total' | 'instancias' | 'downtime'
  alvoSelecionadoModal: 'padrao',
  valorPadraoSimulacao: null,
  simulacaoPorInstancia: {},
  atualizadoEm: null,
  blocos: {
    situacaoAtual: { ok: false, dados: null, erro: 'Carregando...' },
    graficoTemporal: { ok: false, dados: null, erro: 'Carregando...' },
    tabelaInstancias: { ok: false, dados: null, erro: 'Carregando...' },
    componentes: { ok: false, dados: null, erro: 'Carregando...' },
    prejuizoRequisicao: { ok: false, dados: null, erro: 'Carregando...' },
    prejuizoFinanceiro: { ok: false, dados: null, erro: 'Carregando...' }
  }
};

let graficoLinha = null;
let graficoModerados = null;
let graficoCriticos = null;
let graficoBarraComponentes = null;
let timerToast = null;

function escapeHtml(texto) {
  return String(texto == null ? '' : texto)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function obterIdEmpresaSessao() {
  const bruto = sessionStorage.getItem('FK_EMPRESA') || sessionStorage.getItem('ID_EMPRESA');
  const num = Number(bruto);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

function definirErroCard(seletor, mensagem) {
  const card = document.querySelector(seletor);
  if (!card) return;
  let overlay = card.querySelector('.kpi-erro-overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.className = 'kpi-erro-overlay';
    overlay.setAttribute('role', 'alert');
    card.appendChild(overlay);
  }
  overlay.innerHTML = `
    <span class="kpi-erro-icone" aria-hidden="true">!</span>
    <strong class="kpi-erro-titulo">Indicador indisponível</strong>
    <p class="kpi-erro-mensagem">${escapeHtml(mensagem || 'Não foi possível carregar este indicador.')}</p>
  `;
}

function limparErroCard(seletor) {
  const card = document.querySelector(seletor);
  if (!card) return;
  const overlay = card.querySelector('.kpi-erro-overlay');
  if (overlay) overlay.remove();
}

function formatarMoedaCompacta(valor) {
  const num = Number(valor) || 0;
  const abs = Math.abs(num);
  const sinal = num < 0 ? '-' : '';
  if (abs >= 1_000_000) {
    return `${sinal}US$ ${(abs / 1_000_000).toFixed(2).replace('.', ',')} MI`;
  }
  if (abs >= 1_000) {
    return `${sinal}US$ ${(abs / 1_000).toFixed(1).replace('.', ',')} MIL`;
  }
  return `${sinal}US$ ${abs.toFixed(2).replace('.', ',')}`;
}

function formatarPrecoReq(valor) {
  const num = Number(valor) || 0;
  return `US$ ${num.toFixed(3).replace('.', ',')}`;
}

function obterInstanciasPricing() {
  const bloco = ESTADO.blocos.prejuizoRequisicao;
  if (!bloco || !bloco.ok || !bloco.dados || !Array.isArray(bloco.dados.instancias)) {
    return [];
  }
  return bloco.dados.instancias;
}

function obterValorRequisicaoEfetivo(instancia) {
  if (!instancia) return 0;
  const sim = ESTADO.simulacaoPorInstancia[instancia.identificador];
  if (sim != null) return sim;
  if (ESTADO.valorPadraoSimulacao != null) return ESTADO.valorPadraoSimulacao;
  return Number(instancia.rateUsed || 0);
}

function obterMediaValorRequisicao() {
  const bloco = ESTADO.blocos.prejuizoRequisicao;
  const instancias = obterInstanciasPricing();
  if (instancias.length === 0) {
    return ESTADO.valorPadraoSimulacao != null
      ? ESTADO.valorPadraoSimulacao
      : Number((bloco && bloco.dados && bloco.dados.mediaRateUsed) || 0);
  }
  const soma = instancias.reduce((acc, inst) => acc + obterValorRequisicaoEfetivo(inst), 0);
  return soma / instancias.length;
}

function calcularCustosFinanceiros() {
  const blocoFin = ESTADO.blocos.prejuizoFinanceiro;
  if (!blocoFin || !blocoFin.ok || !blocoFin.dados) {
    return null;
  }

  const dados = blocoFin.dados;
  const comp = ESTADO.filtroComposicaoFin;
  const base = ESTADO.filtroBaseAnual;

  const refObj = (dados.referencias && dados.referencias[base]) || { instancias: 0, downtime: 0, total: 0 };
  const perObj = dados.periodo || { instancias: 0, downtime: 0, total: 0 };

  let valorReferencia = Number(refObj.total || 0);
  let valorPeriodo = Number(perObj.total || 0);
  if (comp === 'instancias') {
    valorReferencia = Number(refObj.instancias || 0);
    valorPeriodo = Number(perObj.instancias || 0);
  } else if (comp === 'downtime') {
    valorReferencia = Number(refObj.downtime || 0);
    valorPeriodo = Number(perObj.downtime || 0);
  }

  const meses = Number(dados.mesesEquivalentes || 6);
  const referenciaProporcional = valorReferencia * (meses / 12);
  const variacaoPct = referenciaProporcional > 0
    ? ((valorPeriodo - referenciaProporcional) / referenciaProporcional) * 100
    : 0;

  return {
    possuiDados: Boolean(dados.possuiDados),
    temRefDisponivel: base === 'media_todos' ? Boolean(dados.possuiDados) : Boolean(refObj.possuiDados),
    valorReferencia,
    valorPeriodo,
    variacaoPct,
    tituloPeriodo: dados.tituloPeriodo || 'Prejuízo no Período'
  };
}

function renderizarSituacaoAtual() {
  const seletor = '.card-situacao';
  try {
    const bloco = ESTADO.blocos.situacaoAtual;
    if (!bloco || !bloco.ok || !bloco.dados) {
      definirErroCard(seletor, (bloco && bloco.erro) || 'Falha ao carregar situação atual das instâncias.');
      return;
    }

    limparErroCard(seletor);
    const { totalAtivas, totalProblemas, emAlerta, emDowntime } = bloco.dados;

    document.getElementById('badgeProblemas').textContent =
      `COM PROBLEMAS: ${totalProblemas}/${totalAtivas}`;
    document.getElementById('qtdEmAlerta').textContent = emAlerta.length;
    document.getElementById('qtdDowntime').textContent = emDowntime.length;

    const preencherLista = (elId, lista, vazioMsg) => {
      const ul = document.getElementById(elId);
      if (!lista.length) {
        ul.innerHTML = `<li><span>${escapeHtml(vazioMsg)}</span></li>`;
        return;
      }
      ul.innerHTML = lista.map(inst => `
        <li>
          <strong>${escapeHtml(inst.nome)} (${escapeHtml(inst.identificador)})</strong>
          <span>${escapeHtml(inst.detalheSituacao)}</span>
        </li>
      `).join('');
    };

    preencherLista('listaInstanciasAlerta', emAlerta, 'Nenhuma instância em alerta no momento.');
    preencherLista('listaInstanciasDowntime', emDowntime, 'Nenhuma instância com possível downtime no momento.');
  } catch (erro) {
    console.error('[central-status] Erro em Situação Atual:', erro);
    definirErroCard(seletor, 'Erro ao renderizar a situação atual das instâncias.');
  }
}

function renderizarPrejuizoRequisicao() {
  const seletor = '.card-requisicao';
  try {
    const bloco = ESTADO.blocos.prejuizoRequisicao;
    if (!bloco || !bloco.ok || !bloco.dados) {
      definirErroCard(seletor, (bloco && bloco.erro) || 'Falha ao ler preço por requisição no Bucket Gold.');
      return;
    }

    limparErroCard(seletor);
    const dados = bloco.dados;
    const instancias = obterInstanciasPricing();

    if (!dados.possuiDados) {
      document.getElementById('valorMedioRequisicao').textContent = formatarPrecoReq(0);
      document.getElementById('resumoPersonalizacaoReq').textContent =
        'Aguardando dados do pricing.py no Bucket Gold';
      return;
    }

    const media = obterMediaValorRequisicao();
    const qtdSimuladas = Object.keys(ESTADO.simulacaoPorInstancia).length;

    document.getElementById('valorMedioRequisicao').textContent = formatarPrecoReq(media);
    document.getElementById('resumoPersonalizacaoReq').textContent = qtdSimuladas > 0
      ? `${qtdSimuladas} simulação(ões) ativa(s) • base Gold (${instancias.length} instâncias)`
      : `Média apurada no Bucket Gold (${instancias.length} instância${instancias.length === 1 ? '' : 's'})`;
  } catch (erro) {
    console.error('[central-status] Erro em Prejuízo por Requisição:', erro);
    definirErroCard(seletor, 'Erro ao renderizar o prejuízo por requisição.');
  }
}

function renderizarPrejuizoFinanceiro() {
  const seletor = '.card-financeiro';
  try {
    const bloco = ESTADO.blocos.prejuizoFinanceiro;
    if (!bloco || !bloco.ok || !bloco.dados) {
      definirErroCard(seletor, (bloco && bloco.erro) || 'Falha ao ler prejuízo financeiro no Bucket Gold.');
      return;
    }

    limparErroCard(seletor);
    const resultado = calcularCustosFinanceiros();
    if (!resultado) {
      definirErroCard(seletor, 'Dados financeiros indisponíveis.');
      return;
    }

    const { possuiDados, temRefDisponivel, valorReferencia, valorPeriodo, variacaoPct, tituloPeriodo } = resultado;
    const tituloBase = ESTADO.filtroBaseAnual === 'media_todos'
      ? 'Média Anual'
      : 'Prejuízo Ano Anterior';

    const textoComposicaoMap = {
      total: 'Prejuízo total',
      instancias: 'Apenas custo das instâncias',
      downtime: 'Apenas perda por downtime'
    };
    const textoComp = textoComposicaoMap[ESTADO.filtroComposicaoFin];

    document.getElementById('tituloFinReferencia').textContent = tituloBase;
    document.getElementById('tituloFinPeriodo').textContent = tituloPeriodo;
    document.getElementById('valorFinReferencia').textContent = temRefDisponivel
      ? formatarMoedaCompacta(valorReferencia)
      : 'Sem histórico';
    document.getElementById('valorFinPeriodo').textContent = possuiDados
      ? formatarMoedaCompacta(valorPeriodo)
      : 'US$ 0,00';
    document.getElementById('tagComposicaoEsq').textContent = textoComp;
    document.getElementById('tagComposicaoDir').textContent = textoComp;

    const pill = document.getElementById('pillComparativo');
    const sufixo = ESTADO.filtroBaseAnual === 'media_todos' ? 'Média Anual' : 'Ano Anterior';
    if (!temRefDisponivel || valorReferencia <= 0) {
      pill.textContent = `-- ~ ${sufixo}`;
      pill.classList.add('positiva');
      pill.classList.remove('negativa');
    } else {
      const sinal = variacaoPct > 0 ? '+' : '';
      pill.textContent = `${sinal}${Math.round(variacaoPct)}% ~ ${sufixo}`;
      pill.classList.toggle('positiva', variacaoPct <= 0);
      pill.classList.toggle('negativa', variacaoPct > 0);
    }

    document.getElementById('chipReferenciaAtiva').textContent =
      `Base: ${ESTADO.filtroBaseAnual === 'media_todos' ? 'Média Todos os anos' : 'Prejuízo Ano Anterior'}`;
    document.getElementById('chipComposicaoAtiva').textContent = `Escopo: ${textoComp}`;
  } catch (erro) {
    console.error('[central-status] Erro em Prejuízo Financeiro:', erro);
    definirErroCard(seletor, 'Erro ao renderizar o prejuízo financeiro.');
  }
}

function atualizarPillImpactoGrafico() {
  const pillImpacto = document.getElementById('pillImpactoPeriodo');
  if (!pillImpacto) return;
  try {
    const fin = calcularCustosFinanceiros();
    if (!fin) {
      pillImpacto.textContent = 'Financeiro indisponível';
      return;
    }
    pillImpacto.textContent = (fin.possuiDados && fin.valorPeriodo > 0)
      ? `-${formatarMoedaCompacta(fin.valorPeriodo)}`
      : 'US$ 0,00';
  } catch (_erro) {
    pillImpacto.textContent = '--';
  }
}

function renderizarTabelaInstancias() {
  const seletor = '.card-tabela';
  try {
    const bloco = ESTADO.blocos.tabelaInstancias;
    if (!bloco || !bloco.ok || !Array.isArray(bloco.dados)) {
      definirErroCard(seletor, (bloco && bloco.erro) || 'Falha ao carregar resumo por instância.');
      return;
    }

    limparErroCard(seletor);
    const tbody = document.getElementById('corpoTabelaInstancias');
    const linhas = bloco.dados;

    if (!linhas.length) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" style="text-align:center; padding:18px; color:#64748b;">
            Nenhuma instância cadastrada para esta empresa.
          </td>
        </tr>
      `;
      return;
    }

    const classeSituacao = {
      'Crítico': 'critico',
      'Moderado': 'moderado',
      'Possível Downtime': 'downtime',
      'Downtime': 'downtime',
      'Estável': 'estavel',
      'Inativa': 'inativa'
    };

    tbody.innerHTML = linhas.map(row => {
      const total = Number(row.cpu || 0) + Number(row.ram || 0) + Number(row.disco || 0) + Number(row.rede || 0);
      const situacaoTexto = row.situacao === 'Downtime' ? 'Possível Downtime' : (row.situacao || 'Estável');
      const classe = classeSituacao[situacaoTexto] || 'estavel';
      return `
        <tr>
          <td><strong>${escapeHtml(row.nome)}</strong></td>
          <td>${Number(row.cpu || 0)}</td>
          <td>${Number(row.ram || 0)}</td>
          <td>${Number(row.disco || 0)}</td>
          <td>${Number(row.rede || 0)}</td>
          <td><strong>${total}</strong></td>
          <td><span class="badge-situacao ${classe}">${escapeHtml(situacaoTexto)}</span></td>
        </tr>
      `;
    }).join('');
  } catch (erro) {
    console.error('[central-status] Erro em Resumo por Instância:', erro);
    definirErroCard(seletor, 'Erro ao renderizar o resumo por instância.');
  }
}

function renderizarGraficoLinha() {
  const seletor = '.card-linha';
  try {
    const bloco = ESTADO.blocos.graficoTemporal;
    if (!bloco || !bloco.ok || !bloco.dados) {
      definirErroCard(seletor, (bloco && bloco.erro) || 'Falha ao carregar o histórico de alertas e possíveis downtimes.');
      return;
    }

    limparErroCard(seletor);
    const dados = bloco.dados;
    atualizarPillImpactoGrafico();

    document.getElementById('totalAlertasPeriodo').textContent = Number(dados.totalAlertas || 0);
    document.getElementById('totalDowntimesPeriodo').textContent = Number(dados.totalDowntimes || 0);

    if (typeof Chart === 'undefined') return;
    const ctx = document.getElementById('graficoAlertasDowntimes');
    if (!ctx) return;

    if (graficoLinha) {
      graficoLinha.destroy();
    }

    graficoLinha = new Chart(ctx, {
      type: 'line',
      data: {
        labels: dados.labels || [],
        datasets: [
          {
            label: 'Alertas',
            data: dados.alertas || [],
            borderColor: '#e63946',
            backgroundColor: 'rgba(230, 57, 70, 0.12)',
            borderWidth: 2,
            pointRadius: 3,
            pointHoverRadius: 5,
            tension: 0.15,
            fill: false
          },
          {
            label: 'Possível Downtime',
            data: dados.downtimes || [],
            borderColor: '#5c1218',
            backgroundColor: 'rgba(92, 18, 24, 0.12)',
            borderWidth: 2,
            pointRadius: 3,
            pointHoverRadius: 5,
            tension: 0.15,
            fill: false
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#14213d',
            titleFont: { family: 'Inter', size: 12 },
            bodyFont: { family: 'Inter', size: 12 }
          }
        },
        scales: {
          x: {
            title: {
              display: true,
              text: ESTADO.filtroData === '1d' ? 'Horário (1h)' : 'Período',
              color: '#475569',
              font: { family: 'Inter', size: 11, weight: '600' }
            },
            grid: { display: false },
            ticks: {
              color: '#64748b',
              font: { family: 'Inter', size: 10 },
              maxRotation: 0,
              autoSkip: true
            }
          },
          y: {
            beginAtZero: true,
            title: {
              display: true,
              text: 'Abertos no período',
              color: '#475569',
              font: { family: 'Inter', size: 11, weight: '600' }
            },
            grid: { color: '#e9eef6' },
            ticks: {
              precision: 0,
              color: '#64748b',
              font: { family: 'Inter', size: 10 }
            }
          }
        }
      }
    });
  } catch (erro) {
    console.error('[central-status] Erro no Gráfico Temporal:', erro);
    definirErroCard(seletor, 'Erro ao renderizar o gráfico temporal de alertas.');
  }
}

function renderizarLegendaRosca(elId, objDados) {
  const ul = document.getElementById(elId);
  const componentes = ['CPU', 'RAM', 'DISCO', 'REDE'];
  const somaReal = componentes.reduce((acc, c) => acc + Number(objDados[c] || 0), 0);

  ul.innerHTML = componentes.map(comp => {
    const val = Number(objDados[comp] || 0);
    const pct = somaReal > 0 ? ((val / somaReal) * 100).toFixed(1) : '0.0';
    return `
      <li>
        <span class="cor-legenda" style="background: ${CORES_COMPONENTES[comp]}"></span>
        <span>${comp}: <strong>${val}</strong> (${pct}%)</span>
      </li>
    `;
  }).join('');
}

function criarOuAtualizarRosca(instanciaAnterior, canvasId, objDados) {
  if (typeof Chart === 'undefined') return null;
  const ctx = document.getElementById(canvasId);
  if (!ctx) return null;

  if (instanciaAnterior) {
    instanciaAnterior.destroy();
  }

  const ordem = ['CPU', 'RAM', 'DISCO', 'REDE'];
  const valores = ordem.map(c => Number(objDados[c] || 0));
  const soma = valores.reduce((a, b) => a + b, 0);

  return new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: soma > 0 ? ordem : ['Sem alertas'],
      datasets: [{
        data: soma > 0 ? valores : [1],
        backgroundColor: soma > 0 ? ordem.map(c => CORES_COMPONENTES[c]) : ['#e2e8f0'],
        borderWidth: 2,
        borderColor: '#f8faff'
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '58%',
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#14213d',
          callbacks: {
            label: context => soma > 0 ? ` ${context.label}: ${context.parsed}` : ' Nenhum alerta no período'
          }
        }
      }
    }
  });
}

function renderizarGraficosComponentes() {
  const seletor = '.card-componentes';
  try {
    const bloco = ESTADO.blocos.componentes;
    if (!bloco || !bloco.ok || !bloco.dados) {
      definirErroCard(seletor, (bloco && bloco.erro) || 'Falha ao carregar distribuição por componente.');
      return;
    }

    limparErroCard(seletor);
    const { moderados, criticos } = bloco.dados;

    const totalMod = Object.values(moderados).reduce((a, b) => a + Number(b || 0), 0);
    const totalCrit = Object.values(criticos).reduce((a, b) => a + Number(b || 0), 0);

    document.getElementById('totalAlertasModerados').textContent = totalMod;
    document.getElementById('totalAlertasCriticos').textContent = totalCrit;

    renderizarLegendaRosca('legendaModerados', moderados);
    renderizarLegendaRosca('legendaCriticos', criticos);

    graficoModerados = criarOuAtualizarRosca(graficoModerados, 'graficoModerados', moderados);
    graficoCriticos = criarOuAtualizarRosca(graficoCriticos, 'graficoCriticos', criticos);

    if (typeof Chart === 'undefined') return;
    const ctxBarra = document.getElementById('graficoBarraComponentes');
    if (!ctxBarra) return;

    if (graficoBarraComponentes) {
      graficoBarraComponentes.destroy();
    }

    const ordemBarra = ['REDE', 'DISCO', 'RAM', 'CPU'];
    const valoresBarra = ordemBarra.map(comp => Number(moderados[comp] || 0) + Number(criticos[comp] || 0));

    graficoBarraComponentes = new Chart(ctxBarra, {
      type: 'bar',
      data: {
        labels: ordemBarra,
        datasets: [{
          label: 'Total de Alertas',
          data: valoresBarra,
          backgroundColor: '#ff571a',
          borderRadius: 6,
          barThickness: 26
        }]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#14213d',
            callbacks: {
              label: ctx => ` ${ctx.parsed.x} alertas`
            }
          }
        },
        scales: {
          x: {
            beginAtZero: true,
            grid: { color: '#eef2f8' },
            ticks: {
              precision: 0,
              color: '#64748b',
              font: { family: 'Inter', size: 11 }
            }
          },
          y: {
            grid: { display: false },
            ticks: {
              color: '#1e293b',
              font: { family: 'Inter', size: 11, weight: '600' }
            }
          }
        }
      }
    });
  } catch (erro) {
    console.error('[central-status] Erro em Alertas por Componente:', erro);
    definirErroCard(seletor, 'Erro ao renderizar alertas por componente.');
  }
}

function renderizarTudo() {
  renderizarSituacaoAtual();
  renderizarPrejuizoRequisicao();
  renderizarPrejuizoFinanceiro();
  renderizarTabelaInstancias();
  renderizarGraficoLinha();
  renderizarGraficosComponentes();
}

async function carregarDadosCentralStatus(forcarAtualizacao = false) {
  const idEmpresa = obterIdEmpresaSessao();
  if (!idEmpresa) {
    const msg = 'Empresa não identificada na sessão. Faça login novamente.';
    Object.keys(ESTADO.blocos).forEach(k => {
      ESTADO.blocos[k] = { ok: false, dados: null, erro: msg };
    });
    renderizarTudo();
    return;
  }

  try {
    const url = `/central-status/dados/${encodeURIComponent(idEmpresa)}?periodo=${encodeURIComponent(ESTADO.filtroData)}${forcarAtualizacao ? '&atualizar=1' : ''}`;
    const resp = await fetch(url);
    if (!resp.ok) {
      throw new Error(`Erro ao consultar dados da Central de Status (HTTP ${resp.status}).`);
    }
    const payload = await resp.json();
    ESTADO.atualizadoEm = payload.atualizadoEm || new Date().toISOString();
    if (payload && payload.blocos) {
      ESTADO.blocos = payload.blocos;
    }
  } catch (erro) {
    console.error('[central-status] Falha geral ao buscar dados:', erro);
    const msg = erro.message || 'Falha de comunicação com o servidor.';
    Object.keys(ESTADO.blocos).forEach(k => {
      ESTADO.blocos[k] = { ok: false, dados: null, erro: msg };
    });
  }

  renderizarTudo();
}

// Pop-up informativo/simulação de Prejuízo por Requisição (valores oficiais calculados pelo pricing.py)
function renderizarListaModalReq() {
  const container = document.getElementById('listaInstanciasModal');
  const selecionado = ESTADO.alvoSelecionadoModal;
  const media = obterMediaValorRequisicao();
  const instancias = obterInstanciasPricing();

  const itemPadrao = `
    <label class="instancia-item-modal">
      <div class="instancia-info-modal">
        <div class="instancia-avatar-modal padrao">ALL</div>
        <div class="instancia-texto-modal">
          <div><b>Média do Bucket Gold</b></div>
          <div><b>Valor atual:</b> ${formatarPrecoReq(media)} / req</div>
        </div>
      </div>
      <input type="radio" name="instanciaReq" class="radio-estilo" value="padrao" ${selecionado === 'padrao' ? 'checked' : ''} />
    </label>
  `;

  const itensInstancias = instancias.map(inst => {
    const iniciais = String(inst.nome || 'IN').slice(0, 2).toUpperCase();
    const personalizado = ESTADO.simulacaoPorInstancia[inst.identificador] != null;
    const valorAtual = obterValorRequisicaoEfetivo(inst);
    const badgeCustom = personalizado ? '<span class="badge-custom-req">(Simulado)</span>' : '';

    return `
      <label class="instancia-item-modal">
        <div class="instancia-info-modal">
          <div class="instancia-avatar-modal">${escapeHtml(iniciais)}</div>
          <div class="instancia-texto-modal">
            <div><b>Instância:</b> ${escapeHtml(inst.nome)}${badgeCustom}</div>
            <div><b>ID:</b> ${escapeHtml(inst.identificador)} &bull; <b>Valor:</b> ${formatarPrecoReq(valorAtual)}</div>
          </div>
        </div>
        <input type="radio" name="instanciaReq" class="radio-estilo" value="${escapeHtml(inst.identificador)}" ${selecionado === inst.identificador ? 'checked' : ''} />
      </label>
    `;
  }).join('');

  container.innerHTML = itemPadrao + itensInstancias;
}

function atualizarPainelEdicaoModalReq() {
  const alvo = ESTADO.alvoSelecionadoModal;
  const iptValor = document.getElementById('iptValorRequisicao');
  const nomeAlvoEl = document.getElementById('nomeAlvoEdicao');
  const wrapPadrao = document.getElementById('wrapAplicarTodas');
  const btnRestaurar = document.getElementById('btnRestaurarPadraoReq');

  if (alvo === 'padrao') {
    nomeAlvoEl.textContent = 'Média do Bucket Gold (Simulação visual)';
    iptValor.value = obterMediaValorRequisicao().toFixed(3);
    wrapPadrao.style.display = 'block';
    btnRestaurar.style.display = 'none';
  } else {
    const inst = obterInstanciasPricing().find(i => i.identificador === alvo);
    if (!inst) return;
    nomeAlvoEl.textContent = `${inst.nome} (${inst.identificador})`;
    iptValor.value = obterValorRequisicaoEfetivo(inst).toFixed(3);
    wrapPadrao.style.display = 'none';
    btnRestaurar.style.display = 'inline-block';
  }

  atualizarPreviewImpactoModal();
}

function atualizarPreviewImpactoModal() {
  const alvo = ESTADO.alvoSelecionadoModal;
  const val = parseFloat(document.getElementById('iptValorRequisicao').value) || 0;
  const resumoEl = document.getElementById('resumoImpactoInstancia');
  const instancias = obterInstanciasPricing();

  if (!instancias.length) {
    resumoEl.textContent = 'Aguardando o primeiro processamento do pricing.py no Bucket Gold.';
    return;
  }

  if (alvo === 'padrao') {
    const reqTotalMin = instancias.reduce((acc, i) => acc + Number(i.qtdMediaEstablished || 0), 0);
    const perdaMin = reqTotalMin * val;
    resumoEl.textContent = `Média Gold: ${reqTotalMin.toLocaleString('pt-BR')} conexões/min • Impacto por min em queda total: ${formatarMoedaCompacta(perdaMin)}/min (cálculo oficial pelo pricing.py).`;
  } else {
    const inst = instancias.find(i => i.identificador === alvo);
    if (!inst) return;
    const est = Number(inst.qtdMediaEstablished || 0);
    const downtimeMin = Number(inst.downtimeMinutos || 0);
    const perdaSimulada = est * val * downtimeMin;
    resumoEl.textContent = `${est.toLocaleString('pt-BR')} conexões/min • Último downtime (${downtimeMin} min): ${formatarMoedaCompacta(perdaSimulada)} (oficial Gold: ${formatarMoedaCompacta(inst.prejuizoDowntimeUltimoDia)}).`;
  }
}

function abrirModalRequisicao() {
  const bloco = ESTADO.blocos.prejuizoRequisicao;
  if (!bloco || !bloco.ok) {
    exibirToast('Dados do Bucket Gold indisponíveis para detalhamento.');
    return;
  }
  renderizarListaModalReq();
  atualizarPainelEdicaoModalReq();
  document.getElementById('modalPrejuizoReq').hidden = false;
}

function fecharModalRequisicao() {
  document.getElementById('modalPrejuizoReq').hidden = true;
}

function salvarAlteracaoRequisicao() {
  const val = parseFloat(document.getElementById('iptValorRequisicao').value);
  if (isNaN(val) || val <= 0) {
    exibirToast('Informe um valor válido maior que zero.');
    return;
  }

  if (ESTADO.alvoSelecionadoModal === 'padrao') {
    const aplicarTodas = document.getElementById('chkAplicarPadrao').checked;
    ESTADO.valorPadraoSimulacao = val;
    if (aplicarTodas) {
      ESTADO.simulacaoPorInstancia = {};
    }
    exibirToast(`Simulação visual atualizada para ${formatarPrecoReq(val)} (cálculo oficial permanece no pricing.py).`);
  } else {
    const inst = obterInstanciasPricing().find(i => i.identificador === ESTADO.alvoSelecionadoModal);
    if (inst) {
      ESTADO.simulacaoPorInstancia[inst.identificador] = val;
      exibirToast(`${inst.nome}: simulação visual ajustada para ${formatarPrecoReq(val)}.`);
    }
  }

  renderizarListaModalReq();
  atualizarPainelEdicaoModalReq();
  renderizarPrejuizoRequisicao();
}

function restaurarPadraoInstancia() {
  const inst = obterInstanciasPricing().find(i => i.identificador === ESTADO.alvoSelecionadoModal);
  if (!inst) return;
  delete ESTADO.simulacaoPorInstancia[inst.identificador];
  renderizarListaModalReq();
  atualizarPainelEdicaoModalReq();
  renderizarPrejuizoRequisicao();
  exibirToast(`${inst.nome} voltou a exibir o valor apurado pelo pricing.py (${formatarPrecoReq(inst.rateUsed)}).`);
}

function abrirModalRelatorio() {
  try {
    const fin = calcularCustosFinanceiros();
    const blocoGraf = ESTADO.blocos.graficoTemporal;
    const totalAlertas = (blocoGraf && blocoGraf.ok && blocoGraf.dados) ? blocoGraf.dados.totalAlertas : '--';
    const totalDowntimes = (blocoGraf && blocoGraf.ok && blocoGraf.dados) ? blocoGraf.dados.totalDowntimes : '--';

    const tituloPeriodo = fin ? fin.tituloPeriodo : ESTADO.filtroData;
    const valRefTexto = fin && fin.temRefDisponivel ? formatarMoedaCompacta(fin.valorReferencia) : 'Indisponível';
    const valPerTexto = fin && fin.possuiDados ? formatarMoedaCompacta(fin.valorPeriodo) : 'Indisponível';

    const blocoReq = ESTADO.blocos.prejuizoRequisicao;
    const mediaReqTexto = (blocoReq && blocoReq.ok) ? formatarPrecoReq(obterMediaValorRequisicao()) : 'Indisponível';

    document.getElementById('conteudoRelatorio').innerHTML = `
      <div class="relatorio-linha"><span>Período selecionado</span><strong>${escapeHtml(tituloPeriodo)}</strong></div>
      <div class="relatorio-linha"><span>Instâncias com problema agora</span><strong>${escapeHtml(document.getElementById('badgeProblemas').textContent)}</strong></div>
      <div class="relatorio-linha"><span>Prejuízo médio por requisição</span><strong>${escapeHtml(mediaReqTexto)}</strong></div>
      <div class="relatorio-linha"><span>Referência (${escapeHtml(document.getElementById('tituloFinReferencia').textContent)})</span><strong>${escapeHtml(valRefTexto)}</strong></div>
      <div class="relatorio-linha"><span>Impacto apurado no período</span><strong>${escapeHtml(valPerTexto)}</strong></div>
      <div class="relatorio-linha"><span>Total de Alertas / Possível Downtime</span><strong>${escapeHtml(totalAlertas)} alertas / ${escapeHtml(totalDowntimes)} possíveis downtimes</strong></div>
    `;
    document.getElementById('modalRelatorio').hidden = false;
  } catch (erro) {
    console.error('[central-status] Erro ao abrir prévia do relatório:', erro);
    exibirToast('Não foi possível montar a prévia do relatório.');
  }
}

function baixarResumoRelatorio() {
  try {
    const fin = calcularCustosFinanceiros();
    const blocoGraf = ESTADO.blocos.graficoTemporal;
    const blocoSit = ESTADO.blocos.situacaoAtual;
    const blocoTabela = ESTADO.blocos.tabelaInstancias;

    const payload = {
      geradoEm: new Date().toISOString(),
      periodo: fin ? fin.tituloPeriodo : ESTADO.filtroData,
      composicaoFinanceira: ESTADO.filtroComposicaoFin,
      referenciaAnual: ESTADO.filtroBaseAnual,
      valorMedioRequisicaoUSD: obterMediaValorRequisicao(),
      valorReferenciaUSD: fin ? Number(fin.valorReferencia.toFixed(2)) : null,
      valorPeriodoUSD: fin ? Number(fin.valorPeriodo.toFixed(2)) : null,
      resumoAlertas: (blocoGraf && blocoGraf.ok) ? {
        totalAlertas: blocoGraf.dados.totalAlertas,
        totalPossiveisDowntimes: blocoGraf.dados.totalDowntimes
      } : null,
      situacaoAtual: (blocoSit && blocoSit.ok) ? blocoSit.dados : null,
      instancias: (blocoTabela && blocoTabela.ok) ? blocoTabela.dados : null
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `relatorio-central-status-${ESTADO.filtroData}.json`;
    link.click();
    URL.revokeObjectURL(url);
    exibirToast('Resumo do relatório exportado em JSON (Bucket Gold).');
  } catch (erro) {
    console.error('[central-status] Erro ao exportar relatório:', erro);
    exibirToast('Falha ao gerar o arquivo JSON do relatório.');
  }
}

function exibirToast(mensagem) {
  const el = document.getElementById('toastAviso');
  if (!el) return;
  el.textContent = mensagem;
  el.hidden = false;
  clearTimeout(timerToast);
  timerToast = setTimeout(() => {
    el.hidden = true;
  }, 3200);
}

function configurarEventos() {
  document.getElementById('filtroDataGlobal').addEventListener('change', e => {
    ESTADO.filtroData = e.target.value;
    carregarDadosCentralStatus(false);
  });

  const btnFiltroFin = document.getElementById('btnFiltroFinanceiro');
  const popFiltroFin = document.getElementById('popoverFiltroFinanceiro');

  btnFiltroFin.addEventListener('click', e => {
    e.stopPropagation();
    const vaiAbrir = popFiltroFin.hidden;
    popFiltroFin.hidden = !vaiAbrir;
    btnFiltroFin.setAttribute('aria-expanded', String(vaiAbrir));
  });

  popFiltroFin.addEventListener('click', e => e.stopPropagation());

  document.getElementById('filtroBaseAnual').addEventListener('change', e => {
    ESTADO.filtroBaseAnual = e.target.value;
    renderizarPrejuizoFinanceiro();
  });

  document.getElementById('filtroComposicaoFin').addEventListener('change', e => {
    ESTADO.filtroComposicaoFin = e.target.value;
    renderizarPrejuizoFinanceiro();
    atualizarPillImpactoGrafico();
  });

  document.querySelectorAll('.subcard-situacao').forEach(card => {
    card.addEventListener('click', e => {
      e.stopPropagation();
      const estavaAberto = card.classList.contains('aberto');
      document.querySelectorAll('.subcard-situacao').forEach(c => c.classList.remove('aberto'));
      if (!estavaAberto) card.classList.add('aberto');
    });
  });

  const btnMenu = document.getElementById('btnMenuCabecalho');
  const menuDrop = document.getElementById('menuRapidoDropdown');

  btnMenu.addEventListener('click', e => {
    e.stopPropagation();
    const abrir = menuDrop.hidden;
    menuDrop.hidden = !abrir;
    btnMenu.setAttribute('aria-expanded', String(abrir));
  });

  document.getElementById('acaoAtualizarMock').addEventListener('click', async () => {
    menuDrop.hidden = true;
    await carregarDadosCentralStatus(true);
    exibirToast('Leitura atualizada diretamente do Bucket Gold em RAM.');
  });

  document.getElementById('acaoAbrirModalReq').addEventListener('click', () => {
    menuDrop.hidden = true;
    abrirModalRequisicao();
  });

  document.getElementById('acaoResetarFiltros').addEventListener('click', async () => {
    menuDrop.hidden = true;
    ESTADO.filtroData = '6m';
    ESTADO.filtroBaseAnual = 'media_todos';
    ESTADO.filtroComposicaoFin = 'total';
    ESTADO.valorPadraoSimulacao = null;
    ESTADO.simulacaoPorInstancia = {};
    document.getElementById('filtroDataGlobal').value = '6m';
    document.getElementById('filtroBaseAnual').value = 'media_todos';
    document.getElementById('filtroComposicaoFin').value = 'total';
    await carregarDadosCentralStatus(false);
    exibirToast('Filtros restaurados para o padrão.');
  });

  document.getElementById('btnEditarRequisicao').addEventListener('click', abrirModalRequisicao);
  document.getElementById('btnFecharModalReq').addEventListener('click', fecharModalRequisicao);
  document.getElementById('btnSalvarReq').addEventListener('click', salvarAlteracaoRequisicao);
  document.getElementById('btnRestaurarPadraoReq').addEventListener('click', restaurarPadraoInstancia);
  document.getElementById('iptValorRequisicao').addEventListener('input', atualizarPreviewImpactoModal);

  document.getElementById('listaInstanciasModal').addEventListener('change', e => {
    if (e.target.name === 'instanciaReq') {
      ESTADO.alvoSelecionadoModal = e.target.value;
      atualizarPainelEdicaoModalReq();
    }
  });

  document.querySelectorAll('.btn-atalho-valor').forEach(btn => {
    btn.addEventListener('click', () => {
      document.getElementById('iptValorRequisicao').value = btn.dataset.valor;
      atualizarPreviewImpactoModal();
    });
  });

  document.getElementById('modalPrejuizoReq').addEventListener('click', e => {
    if (e.target.id === 'modalPrejuizoReq') fecharModalRequisicao();
  });

  // Botão Relatório Mensal Consolidado da Empresa (PDF pronto no S3 Gold)
  document.getElementById('btnGerarRelatorio').addEventListener('click', baixarRelatorioMensalCentralS3);
  const selectMesCentral = document.getElementById('selectMesRelatorioCentral');
  if (selectMesCentral) {
    selectMesCentral.addEventListener('change', atualizarMesRelatorioCentral);
  }
  document.getElementById('btnFecharModalRelatorio').addEventListener('click', () => {
    document.getElementById('modalRelatorio').hidden = true;
  });
  document.getElementById('btnFecharRelatorioSec').addEventListener('click', () => {
    document.getElementById('modalRelatorio').hidden = true;
  });
  document.getElementById('btnConfirmarDownloadRelatorio').addEventListener('click', baixarResumoRelatorio);
  document.getElementById('modalRelatorio').addEventListener('click', e => {
    if (e.target.id === 'modalRelatorio') {
      document.getElementById('modalRelatorio').hidden = true;
    }
  });

  document.addEventListener('click', () => {
    popFiltroFin.hidden = true;
    btnFiltroFin.setAttribute('aria-expanded', 'false');
    menuDrop.hidden = true;
    btnMenu.setAttribute('aria-expanded', 'false');
    document.querySelectorAll('.subcard-situacao').forEach(c => c.classList.remove('aberto'));
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      popFiltroFin.hidden = true;
      menuDrop.hidden = true;
      fecharModalRequisicao();
      document.getElementById('modalRelatorio').hidden = true;
      document.querySelectorAll('.subcard-situacao').forEach(c => c.classList.remove('aberto'));
    }
  });
}

function redimensionarGraficos() {
  setTimeout(() => {
    [graficoLinha, graficoModerados, graficoCriticos, graficoBarraComponentes].forEach(grafico => {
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

  document.addEventListener('keydown', e => {
    if (e.key === 'F11' && estaEmTelaCheia()) {
      e.preventDefault();
      sairTelaCheia();
      return;
    }

    const modalReqAberto = !document.getElementById('modalPrejuizoReq').hidden;
    const modalRelAberto = !document.getElementById('modalRelatorio').hidden;
    if (e.key === 'Escape' && document.body.classList.contains('modo-tela-cheia') && !modalReqAberto && !modalRelAberto) {
      sairTelaCheia();
    }
  });

  sincronizarEstado();
}

async function obterIdEmpresaSessaoCentral() {
  const direto = sessionStorage.getItem('FK_EMPRESA') || sessionStorage.getItem('ID_EMPRESA');
  if (direto) return direto;
  const idUsuario = sessionStorage.getItem('ID_USUARIO');
  if (!idUsuario) return '';
  try {
    const res = await fetch(`/instancia/listar/${encodeURIComponent(idUsuario)}`);
    if (!res.ok) return '';
    const lista = await res.json();
    if (Array.isArray(lista) && lista.length > 0 && lista[0].fk_empresa) {
      return String(lista[0].fk_empresa);
    }
  } catch (_e) { }
  return '';
}

async function inicializarRelatorioMensalCentral() {
  const botao = document.getElementById('btnGerarRelatorio');
  const subtitulo = document.getElementById('subtituloRelatorioCentral');
  const select = document.getElementById('selectMesRelatorioCentral');
  if (!botao || !subtitulo) return;

  const idEmpresa = await obterIdEmpresaSessaoCentral();
  if (!idEmpresa) {
    botao.disabled = true;
    subtitulo.textContent = 'Sem relatório mensal disponível';
    return;
  }

  try {
    const res = await fetch(`/alertas/empresa/${encodeURIComponent(idEmpresa)}/relatorios`);
    if (!res.ok) throw new Error('Falha ao listar relatórios.');
    const dados = await res.json();
    const meses = (dados && Array.isArray(dados.meses)) ? dados.meses : [];

    if (meses.length === 0) {
      botao.disabled = true;
      if (select) select.hidden = true;
      subtitulo.textContent = 'Sem relatório mensal disponível';
      return;
    }

    const maisRecente = meses[0];
    botao.disabled = false;
    botao.setAttribute('data-empresa', String(idEmpresa));
    botao.setAttribute('data-mes', maisRecente.mes);
    botao.setAttribute('title', `Baixar ${maisRecente.rotulo} consolidado de todas as instâncias (PDF no S3)`);
    subtitulo.textContent = `${maisRecente.rotulo} — Todas as instâncias`;

    if (select) {
      if (meses.length > 1) {
        select.innerHTML = meses
          .map(m => `<option value="${m.mes}" data-rotulo="${m.rotulo}">${m.competencia}</option>`)
          .join('');
        select.hidden = false;
      } else {
        select.hidden = true;
      }
    }
  } catch (erro) {
    console.warn('Erro ao consultar relatórios mensais na Central:', erro);
    botao.disabled = true;
    subtitulo.textContent = 'Sem relatório mensal disponível';
  }
}

function atualizarMesRelatorioCentral(evento) {
  const selectEl = evento.target;
  const opcao = selectEl.options[selectEl.selectedIndex];
  const mes = selectEl.value;
  const rotulo = (opcao && opcao.getAttribute('data-rotulo')) || `Relatório ${mes}`;

  const botao = document.getElementById('btnGerarRelatorio');
  const subtitulo = document.getElementById('subtituloRelatorioCentral');
  if (botao) {
    botao.setAttribute('data-mes', mes);
    botao.setAttribute('title', `Baixar ${rotulo} consolidado de todas as instâncias (PDF no S3)`);
  }
  if (subtitulo) {
    subtitulo.textContent = `${rotulo} — Todas as instâncias`;
  }
}

async function baixarRelatorioMensalCentralS3() {
  const botao = document.getElementById('btnGerarRelatorio');
  const idEmpresa = botao && botao.getAttribute('data-empresa');
  const mes = botao && botao.getAttribute('data-mes');
  if (!idEmpresa || !mes) {
    exibirToast('Nenhum relatório mensal consolidado disponível no S3 para esta empresa.');
    return;
  }

  const textoOriginal = botao.innerHTML;
  botao.disabled = true;
  botao.innerHTML = '<span>BAIXANDO PDF...</span>';

  try {
    const url = `/alertas/empresa/${encodeURIComponent(idEmpresa)}/relatorio-pdf?mes=${encodeURIComponent(mes)}`;
    const resposta = await fetch(url);
    if (!resposta.ok) {
      let msg = 'Não foi possível baixar o relatório mensal consolidado.';
      try {
        const err = await resposta.json();
        if (err && err.mensagem) msg = err.mensagem;
      } catch (_e) { }
      throw new Error(msg);
    }

    const blob = await resposta.blob();
    const disp = resposta.headers.get('Content-Disposition') || '';
    const matchNome = /filename="?([^"]+)"?/i.exec(disp);
    const nomeArquivo = (matchNome && matchNome[1]) || `relatorio-empresa-${idEmpresa}-${mes}.pdf`;

    const urlBlob = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = urlBlob;
    link.download = nomeArquivo;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(urlBlob), 1000);
    exibirToast(`Download iniciado: ${nomeArquivo}`);
  } catch (erro) {
    console.error('Erro ao baixar PDF consolidado:', erro);
    exibirToast(erro.message || 'Falha ao baixar o relatório mensal consolidado.');
  } finally {
    botao.disabled = false;
    botao.innerHTML = textoOriginal;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  configurarEventos();
  configurarBotaoTelaCheia();
  carregarDadosCentralStatus(false);
  inicializarRelatorioMensalCentral();
});
