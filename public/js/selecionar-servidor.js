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

    fetch(`/instancia/listar/${id}`)
        .then(resposta => resposta.json())
        .then(async resposta => {
            const card = document.getElementById("instancia");
            
            card.innerHTML = "";

            if (resposta != null && resposta.length > 0) {
                const idEmpresa = sessionStorage.getItem("FK_EMPRESA")
                    || sessionStorage.getItem("ID_EMPRESA")
                    || resposta[0].fk_empresa
                    || "";

                const relatoriosPorInstancia = await buscarRelatoriosMensaisEmpresa(idEmpresa);

                for (let i = 0; i < resposta.length; i++) {
                    const inst = resposta[i];
                    const nomeSeguroAttr = String(inst.nome || "")
                        .replace(/\\/g, "\\\\")
                        .replace(/'/g, "\\'");
                    const identSeguroAttr = String(inst.identificador || "")
                        .replace(/\\/g, "\\\\")
                        .replace(/'/g, "\\'");
                    const botaoEditarHtml = podeEditar ? `
                        <button class="btn-editar" onclick="prepararEdicao(${inst.id_instancia})">
                            <img src="./assets/imgs/edit.svg" alt="Editar">
                        </button>
                    ` : '';

                    const mesesDisponiveis = relatoriosPorInstancia[String(inst.id_instancia)] || [];
                    const blocoRelatorioHtml = montarBlocoRelatorioMensal(inst.id_instancia, idEmpresa, mesesDisponiveis);

                    card.innerHTML += `
                        <div class="card">
                            ${botaoEditarHtml}
                            
                            <div class="icone verde"><img src="./assets/imgs/server.png" alt=""></div>
                            
                            <div class="texto">
                                <div class="titulo-status">
                                    <h3>${inst.nome}</h3>
                                    <span class="status verde-texto">SAUDÁVEL</span>
                                </div>
                                <p>${inst.descricao || 'Nenhuma descrição definida ainda.'}</p>
                            </div>
                            
                            <div class="card-acoes">
                                ${blocoRelatorioHtml}
                                <a href="javascript:void(0)" onclick="selecionarServidor('estavel', '${nomeSeguroAttr}', null, '${identSeguroAttr}')">
                                    <button class="botao"><img src="./assets/imgs/arrow-right.png" alt=""></button>
                                </a>
                            </div>
                        </div>
                    `;
                }
            } else {
                card.innerHTML = `<h1>Sem instâncias cadastradas</h1>`;
            }

            // Garante que cards existentes/estáticos também respeitem o bloqueio
            if (!podeEditar) {
                document.querySelectorAll(".btn-editar").forEach(btn => {
                    btn.classList.add("bloqueado");
                    btn.style.setProperty("display", "none", "important");
                });
            }
        })
        .catch(erro => {
            console.error("Erro ao listar instâncias:", erro);
        });
}

async function buscarRelatoriosMensaisEmpresa(idEmpresa) {
    if (!idEmpresa) return {};
    try {
        const res = await fetch(`/alertas/empresa/${encodeURIComponent(idEmpresa)}/relatorios`);
        if (!res.ok) return {};
        const dados = await res.json();
        return (dados && dados.porInstancia) ? dados.porInstancia : {};
    } catch (erro) {
        console.warn("Não foi possível consultar relatórios mensais no S3:", erro);
        return {};
    }
}

function montarBlocoRelatorioMensal(idInstancia, idEmpresa, mesesDisponiveis) {
    const iconePdfSvg = `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
            stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <line x1="8" y1="13" x2="16" y2="13" />
            <line x1="8" y1="17" x2="16" y2="17" />
        </svg>
    `;

    if (!Array.isArray(mesesDisponiveis) || mesesDisponiveis.length === 0) {
        return `
            <div class="relatorio-mensal-box">
                <button type="button" class="btn-relatorio-pdf btn-relatorio-indisponivel" disabled
                    title="Nenhum relatório mensal foi gerado no S3 para este servidor ainda">
                    ${iconePdfSvg}
                    <span>Baixar Relatório (PDF)</span>
                </button>
                <span class="relatorio-mensal-subtitulo">Sem relatório mensal disponível</span>
            </div>
        `;
    }

    const maisRecente = mesesDisponiveis[0];
    const seletorMesHtml = mesesDisponiveis.length > 1 ? `
        <select class="select-mes-relatorio" aria-label="Selecionar mês do relatório"
            onchange="atualizarMesRelatorioCard(${idInstancia}, this)">
            ${mesesDisponiveis.map(m => `<option value="${m.mes}" data-rotulo="${m.rotulo}">${m.competencia}</option>`).join("")}
        </select>
    ` : "";

    return `
        <div class="relatorio-mensal-box" id="relatorio-box-${idInstancia}">
            <div class="relatorio-mensal-controles">
                ${seletorMesHtml}
                <button type="button" class="btn-relatorio-pdf"
                    id="btn-relatorio-${idInstancia}"
                    data-mes="${maisRecente.mes}"
                    title="Baixar ${maisRecente.rotulo} (PDF armazenado no S3)"
                    onclick="baixarRelatorioMensalS3(${idInstancia}, '${idEmpresa}', this)">
                    ${iconePdfSvg}
                    <span>Baixar Relatório (PDF)</span>
                </button>
            </div>
            <span class="relatorio-mensal-subtitulo" id="subtitulo-relatorio-${idInstancia}">${maisRecente.rotulo}</span>
        </div>
    `;
}

function atualizarMesRelatorioCard(idInstancia, selectEl) {
    const opcao = selectEl.options[selectEl.selectedIndex];
    const mes = selectEl.value;
    const rotulo = (opcao && opcao.getAttribute("data-rotulo")) || `Relatório ${mes}`;

    const botao = document.getElementById(`btn-relatorio-${idInstancia}`);
    const subtitulo = document.getElementById(`subtitulo-relatorio-${idInstancia}`);
    if (botao) {
        botao.setAttribute("data-mes", mes);
        botao.setAttribute("title", `Baixar ${rotulo} (PDF armazenado no S3)`);
    }
    if (subtitulo) {
        subtitulo.textContent = rotulo;
    }
}

async function baixarRelatorioMensalS3(idInstancia, idEmpresa, botao) {
    const mes = botao && botao.getAttribute("data-mes");
    if (!idEmpresa || !mes) {
        alert("Não foi possível identificar a empresa ou o mês do relatório.");
        return;
    }

    const textoOriginal = botao.innerHTML;
    botao.disabled = true;
    botao.innerHTML = "<span>Baixando PDF...</span>";

    try {
        const url = `/alertas/instancia/${encodeURIComponent(idInstancia)}/relatorio-pdf?empresa=${encodeURIComponent(idEmpresa)}&mes=${encodeURIComponent(mes)}`;
        const resposta = await fetch(url);
        if (!resposta.ok) {
            let mensagemErro = "Não foi possível baixar o relatório mensal em PDF.";
            try {
                const jsonErro = await resposta.json();
                if (jsonErro && jsonErro.mensagem) mensagemErro = jsonErro.mensagem;
            } catch (_e) { }
            throw new Error(mensagemErro);
        }

        const blob = await resposta.blob();
        const disposicao = resposta.headers.get("Content-Disposition") || "";
        const matchNome = /filename="?([^"]+)"?/i.exec(disposicao);
        const nomeArquivo = (matchNome && matchNome[1]) || `relatorio-instancia-${idInstancia}-${mes}.pdf`;

        const urlBlob = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = urlBlob;
        link.download = nomeArquivo;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(urlBlob), 1000);
    } catch (erro) {
        console.error("Erro ao baixar relatório mensal:", erro);
        alert(erro.message || "Falha ao baixar o relatório mensal em PDF.");
    } finally {
        botao.disabled = false;
        botao.innerHTML = textoOriginal;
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