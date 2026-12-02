let id = sessionStorage.ID_USUARIO;
console.log("ID do Usuário:", id);

let idInstanciaAtual = null;

window.onload = listarInstancias;

async function listarInstancias() {
    // Obtém as permissões do usuário
    let permissoes = [];
    if (typeof window.obterPermissoesUsuario === "function") {
        permissoes = await window.obterPermissoesUsuario();
    } else {
        const idUsuario = sessionStorage.getItem("ID_USUARIO") || sessionStorage.getItem("FK_CARGO");
        if (idUsuario) {
            try {
                const res = await fetch(`/usuario/permissoes/${idUsuario}`);
                if (res.ok) {
                    const dados = await res.json();
                    permissoes = dados.map(item => Number(item.fk_permissao)).filter(n => !isNaN(n));
                }
            } catch (e) {
                console.error("Erro ao obter permissões no selecionar-servidor:", e);
            }
        }
    }

    const podeEditar = permissoes.includes(2);

    // Se não tem permissão 2, aplica bloqueio visual a todos os botões de edição
    if (!podeEditar) {
        document.body.classList.add("sem-permissao-edicao");
        document.querySelectorAll(".btn-editar").forEach(btn => {
            btn.classList.add("bloqueado");
            btn.style.setProperty("display", "none", "important");
        });
    }

    const container = document.getElementById("instancia");
    container.textContent = "Carregando servidores...";
    try {
        const resposta = await fetch(`/instancia/listar/${encodeURIComponent(id)}`);
        if (!resposta.ok) throw new Error(resposta.status === 401 ? "Sessão expirada. Entre novamente." : "Não foi possível carregar os servidores.");
        const instancias = resposta.status === 204 ? [] : await resposta.json();
        // Limita leituras simultâneas sem impedir o carregamento das demais máquinas.
        let indice = 0;
        async function carregar() {
            while (indice < instancias.length) {
                const instancia = instancias[indice++];
                try {
                    const r = await fetch(`/api/dashboard/local?identificador=${encodeURIComponent(instancia.identificador)}`, { cache: "no-store" });
                    if (!r.ok) throw new Error(r.status === 404 ? "Métricas indisponíveis" : "Falha ao consultar métricas");
                    instancia.dados = interpretarJsonDashboard(adaptarJsonGold(await r.json()));
                } catch (erro) {
                    instancia.erroMetricas = erro.message;
                }
            }
        }
        await Promise.all(Array.from({ length: Math.min(instancias.length, 5) }, carregar));
        const ordem = { critico: 0, atencao: 1, normal: 2 };
        instancias.sort((a, b) => (ordem[a.dados?.status] ?? 3) - (ordem[b.dados?.status] ?? 3));
        container.replaceChildren();
        if (!instancias.length) container.textContent = "Sem instâncias cadastradas";
        instancias.forEach(instancia => {
            const dados = instancia.dados;
            const cores = { critico: "vermelho", atencao: "amarelo", normal: "verde" };
            const cor = cores[dados?.status] || "indisponivel";
            const card = document.createElement("div");
            card.className = "card";
            card.innerHTML = `
                ${podeEditar ? '<button class="btn-editar"><img src="./assets/imgs/edit.svg" alt="Editar"></button>' : ""}
                <div class="icone"><img src="./assets/imgs/server.png" alt=""></div>
                <div class="texto"><div class="titulo-status"><h3></h3><span class="status"></span></div><p></p><small></small></div>
                <div class="card-acoes">
                  <button type="button" class="btn-relatorio-pdf" title="Baixar retrospectiva dos últimos 30 dias em PDF">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="16" y2="17"/></svg><span>Relatório 30d (PDF)</span>
                  </button>
                  <a class="botao" aria-label="Abrir dashboard"><img src="./assets/imgs/arrow-right.png" alt=""></a>
                </div>`;
            card.querySelector(".icone").classList.add(cor);
            const status = card.querySelector(".status");
            status.classList.add(`${cor}-texto`);
            status.textContent = dados ? dados.statusTexto : instancia.erroMetricas;
            card.querySelector("h3").textContent = dados?.nome || instancia.nome || "Nome indisponível";
            card.querySelector("p").textContent = instancia.descricao || "Nenhuma descrição definida ainda.";
            card.querySelector("small").textContent = dados ? `Última captura: ${new Date(dados.captura).toLocaleString("pt-BR")} · Status online desconhecido` : "Status online desconhecido";
            if (podeEditar) card.querySelector(".btn-editar").addEventListener("click", () => prepararEdicao(instancia.id_instancia));
            card.querySelector(".btn-relatorio-pdf").addEventListener("click", function () {
                gerarRelatorioMensalPDF(instancia.id_instancia, dados?.nome || instancia.nome, this);
            });
            card.querySelector("a.botao").href = `dashboard/dashboard-geral.html?identificador=${encodeURIComponent(instancia.identificador)}`;
            container.appendChild(card);
        });
    } catch (erro) {
        container.textContent = erro.message || "Falha ao carregar a lista de servidores.";
    }
}

function prepararEdicao(idDaInstanciaClicada) {
    if (document.body.classList.contains("sem-permissao-edicao") || 
        (window.permissoesUsuario && !window.permissoesUsuario.includes(2))) {
        alert("Acesso restrito: seu grupo não possui permissão para customizar servidores.");
        return;
    }
    idInstanciaAtual = idDaInstanciaClicada;
    abrirModal(); 
}

function salvarEdicao() {
    if (document.body.classList.contains("sem-permissao-edicao") || 
        (window.permissoesUsuario && !window.permissoesUsuario.includes(2))) {
        alert("Acesso restrito: seu grupo não possui permissão para customizar servidores.");
        return;
    }

    var nomeVar = document.getElementById('ipt_nome').value;
    var identificadorVar = document.getElementById('ipt_identificador').value;
    var descricaoVar = document.getElementById('ipt_descricao').value;

    if (idInstanciaAtual == null) {
        alert("Erro: Nenhuma instância selecionada para edição.");
        return;
    }

    fetch(`/instancia/editar/${idInstanciaAtual}`, {
        method: "PUT",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            nomeServer: nomeVar,
            identificadorServer: identificadorVar,
            descricaoServer: descricaoVar
        })
    }).then(function (resposta) {
        if (resposta.ok) {
            alert("Servidor atualizado com sucesso!");
            fecharModal();
            window.location.reload(); 
        } else {
            alert("Erro ao atualizar o servidor.");
        }
    }).catch(function (erro) {
        console.log("Erro no fetch de edição: ", erro);
    });
}
