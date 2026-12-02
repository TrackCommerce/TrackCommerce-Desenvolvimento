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

            const idEmpresa = sessionStorage.getItem("FK_EMPRESA")
                || sessionStorage.getItem("ID_EMPRESA")
                || (Array.isArray(resposta) && resposta.length > 0 ? resposta[0].fk_empresa : "")
                || "";

            carregarBotaoRelatorioEmpresaTopo(idEmpresa);

            if (resposta != null && resposta.length > 0) {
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
                            
                            <a href="javascript:void(0)" onclick="selecionarServidor('estavel', '${nomeSeguroAttr}', null, '${identSeguroAttr}')">
                                <button class="botao"><img src="./assets/imgs/arrow-right.png" alt=""></button>
                            </a>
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
            const idEmpresaFallback = sessionStorage.getItem("FK_EMPRESA") || sessionStorage.getItem("ID_EMPRESA") || "";
            carregarBotaoRelatorioEmpresaTopo(idEmpresaFallback);
        });
}

async function carregarBotaoRelatorioEmpresaTopo(idEmpresa) {
    const botao = document.getElementById("btnRelatorioEmpresaTopo");
    const subtitulo = document.getElementById("subtituloRelatorioEmpresa");
    const select = document.getElementById("selectMesRelatorioEmpresa");
    if (!botao || !subtitulo) return;

    if (!idEmpresa) {
        botao.disabled = true;
        botao.classList.add("btn-relatorio-indisponivel");
        subtitulo.textContent = "Sem relatório mensal disponível";
        return;
    }

    try {
        const res = await fetch(`/alertas/empresa/${encodeURIComponent(idEmpresa)}/relatorios`);
        if (!res.ok) throw new Error("Falha ao consultar relatórios.");
        const dados = await res.json();
        const meses = (dados && Array.isArray(dados.meses)) ? dados.meses : [];

        if (meses.length === 0) {
            botao.disabled = true;
            botao.classList.add("btn-relatorio-indisponivel");
            if (select) select.hidden = true;
            subtitulo.textContent = "Sem relatório mensal disponível";
            return;
        }

        const maisRecente = meses[0];
        botao.disabled = false;
        botao.classList.remove("btn-relatorio-indisponivel");
        botao.setAttribute("data-empresa", String(idEmpresa));
        botao.setAttribute("data-mes", maisRecente.mes);
        botao.setAttribute("title", `Baixar ${maisRecente.rotulo} consolidado de todas as instâncias (PDF no S3)`);
        subtitulo.textContent = `${maisRecente.rotulo} (Todas as instâncias)`;

        if (select) {
            if (meses.length > 1) {
                select.innerHTML = meses
                    .map(m => `<option value="${m.mes}" data-rotulo="${m.rotulo}">${m.competencia}</option>`)
                    .join("");
                select.hidden = false;
            } else {
                select.hidden = true;
            }
        }
    } catch (erro) {
        console.warn("Não foi possível consultar relatórios mensais consolidados no S3:", erro);
        botao.disabled = true;
        botao.classList.add("btn-relatorio-indisponivel");
        subtitulo.textContent = "Sem relatório mensal disponível";
    }
}

function atualizarMesRelatorioEmpresa(selectEl) {
    const opcao = selectEl.options[selectEl.selectedIndex];
    const mes = selectEl.value;
    const rotulo = (opcao && opcao.getAttribute("data-rotulo")) || `Relatório ${mes}`;

    const botao = document.getElementById("btnRelatorioEmpresaTopo");
    const subtitulo = document.getElementById("subtituloRelatorioEmpresa");
    if (botao) {
        botao.setAttribute("data-mes", mes);
        botao.setAttribute("title", `Baixar ${rotulo} consolidado de todas as instâncias (PDF no S3)`);
    }
    if (subtitulo) {
        subtitulo.textContent = `${rotulo} (Todas as instâncias)`;
    }
}

async function baixarRelatorioEmpresaS3(botao) {
    const idEmpresa = botao && botao.getAttribute("data-empresa");
    const mes = botao && botao.getAttribute("data-mes");
    if (!idEmpresa || !mes) {
        alert("Não foi possível identificar a empresa ou o mês do relatório.");
        return;
    }

    const textoOriginal = botao.innerHTML;
    botao.disabled = true;
    botao.innerHTML = "<span>Baixando PDF...</span>";

    try {
        const url = `/alertas/empresa/${encodeURIComponent(idEmpresa)}/relatorio-pdf?mes=${encodeURIComponent(mes)}`;
        const resposta = await fetch(url);
        if (!resposta.ok) {
            let mensagemErro = "Não foi possível baixar o relatório mensal consolidado em PDF.";
            try {
                const jsonErro = await resposta.json();
                if (jsonErro && jsonErro.mensagem) mensagemErro = jsonErro.mensagem;
            } catch (_e) { }
            throw new Error(mensagemErro);
        }

        const blob = await resposta.blob();
        const disposicao = resposta.headers.get("Content-Disposition") || "";
        const matchNome = /filename="?([^"]+)"?/i.exec(disposicao);
        const nomeArquivo = (matchNome && matchNome[1]) || `relatorio-empresa-${idEmpresa}-${mes}.pdf`;

        const urlBlob = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = urlBlob;
        link.download = nomeArquivo;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(urlBlob), 1000);
    } catch (erro) {
        console.error("Erro ao baixar relatório consolidado:", erro);
        alert(erro.message || "Falha ao baixar o relatório mensal consolidado em PDF.");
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