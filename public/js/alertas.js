// Tela de Histórico de Alertas integrada ao S3 Gold (alertas.json) via API Express
let alertasPeriodo = [];
let alertasFiltrados = [];
let kpisPeriodo = { total: 0, abertos: 0, taxaReincidencia: 0, taxaResolucao: 0 };
let distribuicaoPeriodo = [];
let paginaAtual = 1;
const itensPorPagina = 5;

const ROTULOS_PERIODO = {
    "24h": "24h",
    "7d": "7 dias",
    "30d": "30 dias"
};

document.addEventListener("DOMContentLoaded", () => {
    configurarFiltros();
    configurarPaginacao();
    carregarAlertasReais("24h");
});

function obterIdEmpresaSessao() {
    const bruto = sessionStorage.getItem("FK_EMPRESA") || sessionStorage.getItem("ID_EMPRESA");
    const num = Number(bruto);
    return Number.isSafeInteger(num) && num > 0 ? num : null;
}

function atualizarRotulosPeriodo(periodo) {
    const sufixo = ROTULOS_PERIODO[periodo] || "24h";
    const elTotal = document.getElementById("labelTotalAlertas");
    const elReinc = document.getElementById("labelTaxaReincidencia");
    const elRes = document.getElementById("labelTaxaResolucao");
    if (elTotal) elTotal.textContent = `Total de Alertas (${sufixo})`;
    if (elReinc) elReinc.textContent = `Taxa de Reincidência (${sufixo})`;
    if (elRes) elRes.textContent = `Taxa de Resolução (${sufixo})`;
}

async function carregarAlertasReais(periodo = "24h") {
    atualizarRotulosPeriodo(periodo);
    const idEmpresa = obterIdEmpresaSessao();
    const tbody = document.getElementById("tabelaBody");

    if (!idEmpresa) {
        if (tbody) {
            tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:24px; color:#6b7486;">Faça login novamente para identificar sua empresa.</td></tr>`;
        }
        return;
    }

    if (tbody) {
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:24px; color:#6b7486;">Carregando alertas...</td></tr>`;
    }

    try {
        const resp = await fetch(`/alertas/empresa/${idEmpresa}?periodo=${encodeURIComponent(periodo)}`);
        if (!resp.ok) {
            throw new Error(`Falha ao carregar alertas (HTTP ${resp.status})`);
        }
        const dados = await resp.json();

        alertasPeriodo = Array.isArray(dados.alertas) ? dados.alertas : [];
        kpisPeriodo = dados.kpis || { total: 0, abertos: 0, taxaReincidencia: 0, taxaResolucao: 0 };
        distribuicaoPeriodo = Array.isArray(dados.distribuicao) ? dados.distribuicao : [];

        atualizarKPIs();
        renderizarDistribuicao();
        aplicarFiltrosLocais();
    } catch (erro) {
        console.error("Erro ao buscar alertas reais:", erro);
        alertasPeriodo = [];
        alertasFiltrados = [];
        kpisPeriodo = { total: 0, abertos: 0, taxaReincidencia: 0, taxaResolucao: 0 };
        distribuicaoPeriodo = [];
        atualizarKPIs();
        renderizarDistribuicao();
        if (tbody) {
            tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:24px; color:#b91c1c;">Não foi possível carregar os alertas no momento.</td></tr>`;
        }
        atualizarPaginacao();
    }
}

function atualizarKPIs() {
    const elTotal = document.getElementById("totalAlertasHoje");
    if (elTotal) elTotal.textContent = kpisPeriodo.total;

    const abertos = kpisPeriodo.abertos || 0;
    const elChamados = document.getElementById("chamadosNaoRespondidos");
    if (elChamados) {
        elChamados.textContent = abertos;
        elChamados.style.color = abertos > 5 ? "#ef4444" : (abertos >= 3 ? "#f59e0b" : "#10b981");
    }

    const elReinc = document.getElementById("taxaReincidencia");
    if (elReinc) elReinc.textContent = `${Number(kpisPeriodo.taxaReincidencia || 0).toFixed(1)}%`;

    const elRes = document.getElementById("taxaResolucao");
    if (elRes) elRes.textContent = `${Number(kpisPeriodo.taxaResolucao || 0).toFixed(1)}%`;
}

function renderizarTabela() {
    const tbody = document.getElementById("tabelaBody");
    if (!tbody) return;
    tbody.innerHTML = "";

    if (alertasFiltrados.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:24px; color:#6b7486;">Nenhum alerta registrado para os filtros selecionados.</td></tr>`;
        atualizarPaginacao();
        return;
    }

    const inicio = (paginaAtual - 1) * itensPorPagina;
    const fim = inicio + itensPorPagina;
    const alertasPagina = alertasFiltrados.slice(inicio, fim);

    alertasPagina.forEach(alerta => {
        const tr = document.createElement("tr");
        const classeSev = alerta.severidade === "Crítico" ? "sev-critico" : "sev-aviso";

        let classeStatus = "status-pendente";
        if (alerta.status === "Em Investigação") classeStatus = "status-investigacao";
        else if (alerta.status === "Resolvido") classeStatus = "status-resolvido";

        const badgeJira = alerta.chaveJira ? ` <small style="color:#6b7486;">(${alerta.chaveJira})</small>` : "";

        tr.innerHTML = `
            <td>${alerta.data}</td>
            <td><strong>${alerta.servidor}</strong></td>
            <td>${alerta.componente}</td>
            <td>${alerta.tipo}${badgeJira}</td>
            <td><span class="${classeSev}">${alerta.severidade}</span></td>
            <td><span class="status-badge ${classeStatus}">${alerta.status}</span></td>
        `;
        tbody.appendChild(tr);
    });

    atualizarPaginacao();
}

function atualizarPaginacao() {
    const totalPaginas = Math.ceil(alertasFiltrados.length / itensPorPagina);
    const info = document.getElementById("paginationInfo");

    if (info) {
        if (alertasFiltrados.length === 0) {
            info.textContent = "Nenhum alerta encontrado";
        } else {
            const inicio = (paginaAtual - 1) * itensPorPagina + 1;
            const fim = Math.min(paginaAtual * itensPorPagina, alertasFiltrados.length);
            info.textContent = `Mostrando ${inicio} a ${fim} de ${alertasFiltrados.length} alertas`;
        }
    }

    const btnPrev = document.getElementById("btnPrev");
    const btnNext = document.getElementById("btnNext");
    if (btnPrev) btnPrev.disabled = paginaAtual === 1;
    if (btnNext) btnNext.disabled = paginaAtual === totalPaginas || totalPaginas === 0;

    const containerNum = document.getElementById("pageNumbers");
    if (!containerNum) return;
    containerNum.innerHTML = "";
    for (let i = 1; i <= totalPaginas; i++) {
        const btn = document.createElement("button");
        btn.className = `page-btn ${i === paginaAtual ? "active" : ""}`;
        btn.textContent = i;
        btn.onclick = () => { paginaAtual = i; renderizarTabela(); };
        containerNum.appendChild(btn);
    }
}

function configurarPaginacao() {
    const btnPrev = document.getElementById("btnPrev");
    const btnNext = document.getElementById("btnNext");
    if (btnPrev) {
        btnPrev.onclick = () => {
            if (paginaAtual > 1) { paginaAtual--; renderizarTabela(); }
        };
    }
    if (btnNext) {
        btnNext.onclick = () => {
            const totalPaginas = Math.ceil(alertasFiltrados.length / itensPorPagina);
            if (paginaAtual < totalPaginas) { paginaAtual++; renderizarTabela(); }
        };
    }
}

function aplicarFiltrosLocais() {
    const compSelect = document.getElementById("filtroComponente");
    const sevSelect = document.getElementById("filtroSeveridade");
    const buscaInput = document.getElementById("buscaInput");

    const comp = compSelect ? compSelect.value : "Todos";
    const sev = sevSelect ? sevSelect.value : "Ambos";
    const busca = buscaInput ? buscaInput.value.toLowerCase().trim() : "";

    alertasFiltrados = alertasPeriodo.filter(a => {
        let matchComp = true;
        if (comp !== "Todos") {
            if (comp === "CPU") matchComp = a.categoria === "cpu" || /cpu|processamento/i.test(a.componente);
            else if (comp === "Memória RAM") matchComp = a.categoria === "ram" || /mem[oó]ria|ram/i.test(a.componente);
            else if (comp === "Disco") matchComp = a.categoria === "disco" || /disco|armazenamento|leitura|escrita/i.test(a.componente);
            else if (comp === "Rede / Latência") matchComp = a.categoria === "rede" || /rede|lat[eê]ncia|conex|download|upload/i.test(a.componente);
            else matchComp = a.componente.toLowerCase().includes(comp.toLowerCase());
        }
        const matchSev = sev === "Ambos" || a.severidade === sev;
        const matchBusca = !busca
            || a.servidor.toLowerCase().includes(busca)
            || a.tipo.toLowerCase().includes(busca)
            || a.componente.toLowerCase().includes(busca);
        return matchComp && matchSev && matchBusca;
    });

    paginaAtual = 1;
    renderizarTabela();
}

function configurarFiltros() {
    const compSelect = document.getElementById("filtroComponente");
    const sevSelect = document.getElementById("filtroSeveridade");
    const periodoSelect = document.getElementById("filtroPeriodo");
    const buscaInput = document.getElementById("buscaInput");

    if (compSelect) compSelect.addEventListener("change", aplicarFiltrosLocais);
    if (sevSelect) sevSelect.addEventListener("change", aplicarFiltrosLocais);
    if (buscaInput) buscaInput.addEventListener("input", aplicarFiltrosLocais);
    if (periodoSelect) {
        periodoSelect.addEventListener("change", () => {
            carregarAlertasReais(periodoSelect.value);
        });
    }
}

function renderizarDistribuicao() {
    const container = document.getElementById("chartComponentes");
    if (!container) return;

    const itens = distribuicaoPeriodo.length > 0
        ? distribuicaoPeriodo
        : [
            { nome: "Processamento (CPU)", porcentagem: 0, cor: "#ef4444" },
            { nome: "Memória RAM", porcentagem: 0, cor: "#f59e0b" },
            { nome: "Armazenamento (Disco)", porcentagem: 0, cor: "#3b82f6" },
            { nome: "Rede / Latência", porcentagem: 0, cor: "#10b981" }
        ];

    container.innerHTML = itens.map(item => `
        <div class="comp-item">
            <div class="comp-header">
                <span class="comp-label">${item.nome}</span>
                <span class="comp-val">${item.porcentagem}%</span>
            </div>
            <div class="comp-track">
                <div class="comp-bar" style="width: ${item.porcentagem}%; background-color: ${item.cor};"></div>
            </div>
        </div>
    `).join("");
}
