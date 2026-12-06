const LIMITE_DOWNTIME_MS = 6 * 60 * 1000;

function parsearDataCaptura(captura) {
    if (!captura) return null;
    const texto = String(captura).trim();
    if (!texto) return null;
    const normalizado = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(texto)
        ? texto.replace(/\s+/, "T")
        : texto;
    const data = new Date(normalizado);
    return Number.isFinite(data.getTime()) ? data : null;
}

function verificarPossivelDowntime(captura, agoraMs = Date.now()) {
    const data = parsearDataCaptura(captura);
    if (!data) return false;
    return (agoraMs - data.getTime()) > LIMITE_DOWNTIME_MS;
}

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
    const empresaSessao = sessionStorage.getItem("FK_EMPRESA") || sessionStorage.getItem("ID_EMPRESA") || "";
    try {
        const resposta = await fetch(`/instancia/listar/${encodeURIComponent(id)}`);
        if (!resposta.ok) throw new Error(resposta.status === 401 ? "Sessão expirada. Entre novamente." : "Não foi possível carregar os servidores.");
        const lista = resposta.status === 204 ? [] : await resposta.json();
        if (!Array.isArray(lista)) throw new Error("Resposta inválida ao carregar os servidores.");
        carregarBotaoRelatorioEmpresaTopo(empresaSessao || lista[0]?.fk_empresa || "");
        const ids = new Set();
        const instancias = lista.filter(instancia => {
            const chave = instancia.id_instancia != null ? String(instancia.id_instancia) : instancia.identificador;
            if (chave == null || chave === "") return true;
            if (ids.has(chave)) return false;
            ids.add(chave);
            return true;
        });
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
        const agoraMs = Date.now();
        instancias.forEach(instancia => {
            instancia.emDowntime = Boolean(instancia.dados && verificarPossivelDowntime(instancia.dados.captura, agoraMs));
            instancia.statusPainel = instancia.emDowntime ? "downtime" : (instancia.dados?.status || "");
        });
        const ordem = { downtime: 0, critico: 1, atencao: 2, normal: 3 };
        instancias.sort((a, b) => (ordem[a.statusPainel] ?? 4) - (ordem[b.statusPainel] ?? 4));
        container.replaceChildren();
        if (!instancias.length) container.textContent = "Sem instâncias cadastradas";
        const COMPONENTES = [
            ["cpu", "⚙", "CPU"],
            ["ram", "▥", "RAM"],
            ["disco", "▱", "Disco"],
            ["rede", "♧", "Rede"]
        ];
        instancias.forEach(instancia => {
            const dados = instancia.dados;
            const cores = { downtime: "roxo", critico: "vermelho", atencao: "amarelo", normal: "verde" };
            const cor = cores[instancia.statusPainel] || "indisponivel";
            const card = document.createElement("div");
            card.className = "card";
            card.innerHTML = `
                ${podeEditar ? '<button class="btn-editar"><img src="./assets/imgs/edit.svg" alt="Editar"></button>' : ""}
                <div class="icone"><img src="./assets/imgs/server.png" alt=""></div>
                <div class="texto"><div class="titulo-status"><h3></h3><span class="status"></span></div><p></p><small></small></div>
                <div class="card-acoes">
                  <a class="botao" aria-label="Abrir dashboard"><img src="./assets/imgs/arrow-right.png" alt=""></a>
                </div>`;
            card.querySelector(".icone").classList.add(cor);
            const status = card.querySelector(".status");
            status.classList.add(`${cor}-texto`);
            status.textContent = instancia.emDowntime
                ? "Possível Downtime"
                : (dados ? dados.statusTexto : instancia.erroMetricas);
            if (dados?.geral?.saude) {
                const titulo = card.querySelector(".titulo-status");
                COMPONENTES.forEach(([chave, icone, label]) => {
                    const classe = dados.geral.saude[chave]?.classe;
                    if (classe !== "atencao" && classe !== "critico") return;
                    const pill = document.createElement("span");
                    pill.className = `status status-comp ${classe === "critico" ? "vermelho-texto" : "amarelo-texto"}`;
                    pill.textContent = `${icone} ${label}`;
                    titulo.appendChild(pill);
                });
            }
            const nome = dados?.nome || instancia.nome || "Nome indisponível";
            card.querySelector("h3").textContent = nome;
            card.querySelector("p").textContent = instancia.descricao || "Nenhuma descrição definida ainda.";
            const smallEl = card.querySelector("small");
            const dataCaptura = dados ? parsearDataCaptura(dados.captura) : null;
            if (dataCaptura) {
                smallEl.textContent = `Última captura: ${dataCaptura.toLocaleString("pt-BR")}`;
            } else {
                smallEl.remove();
            }
            if (podeEditar) card.querySelector(".btn-editar").addEventListener("click", () => prepararEdicao(instancia.id_instancia));
            const link = card.querySelector("a.botao");
            link.href = `dashboard/dashboard-geral.html?identificador=${encodeURIComponent(instancia.identificador)}`;
            link.addEventListener("click", () => {
                sessionStorage.setItem("SERVIDOR_SELECIONADO_IDENTIFICADOR", instancia.identificador);
                sessionStorage.setItem("SERVIDOR_SELECIONADO_NOME", nome);
                sessionStorage.setItem(
                    "SERVIDOR_SELECIONADO_STATUS",
                    instancia.emDowntime ? "downtime" : (dados?.status === "normal" ? "estavel" : (dados?.status || ""))
                );
            });
            container.appendChild(card);
        });
    } catch (erro) {
        console.error("Erro ao listar instâncias:", erro);
        carregarBotaoRelatorioEmpresaTopo(empresaSessao);
        container.textContent = erro.message || "Falha ao carregar a lista de servidores.";
    }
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

let regrasEdicaoAtual = [];

const CATEGORIAS_ALERTA = [
    { chave: "cpu", titulo: "CPU" },
    { chave: "ram", titulo: "Memória RAM e Swap" },
    { chave: "disco", titulo: "Disco e Armazenamento" },
    { chave: "rede", titulo: "Rede e Conectividade" },
    { chave: "outros", titulo: "Outros" }
];

function classificarCategoriaComponente(nome) {
    const n = String(nome || "").toLowerCase();
    if (n.includes("cpu")) return "cpu";
    if (n.includes("ram") || n.includes("swap")) return "ram";
    if (n.includes("disco") || n.includes("armazenamento")) return "disco";
    if (n.includes("rede")) return "rede";
    return "outros";
}

function escaparHtml(texto) {
    return String(texto ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

function formatarNumeroInput(valor) {
    const num = Number(valor);
    if (!Number.isFinite(num)) return "";
    return Number.isInteger(num) ? String(num) : String(Number(num.toFixed(2)));
}

function atualizarEstadoCheckboxesCategorias() {
    ["cpu", "ram", "disco", "rede"].forEach(cat => {
        const chkCat = document.getElementById(`chk_comp_${cat}`);
        if (!chkCat) return;
        const itens = Array.from(document.querySelectorAll(`input[data-regra-ativo][data-categoria="${cat}"]`));
        if (!itens.length) {
            chkCat.checked = false;
            chkCat.indeterminate = false;
            return;
        }
        const marcados = itens.filter(el => el.checked).length;
        chkCat.checked = marcados === itens.length;
        chkCat.indeterminate = marcados > 0 && marcados < itens.length;
    });

    const resumo = document.getElementById("resumoRegrasAlertas");
    if (resumo) {
        const todos = Array.from(document.querySelectorAll("input[data-regra-ativo]"));
        const ativos = todos.filter(el => el.checked).length;
        resumo.textContent = `${ativos} de ${todos.length} alertas ativos`;
    }
}

function atualizarVisualBlocoRegra(bloco, ativo) {
    if (!bloco) return;
    bloco.classList.toggle("regra-inativa", !ativo);
    bloco.querySelectorAll("input[type='number']").forEach(inp => {
        inp.disabled = !ativo;
    });
}

function alternarCategoriaAlertas(categoria, marcado) {
    document.querySelectorAll(`input[data-regra-ativo][data-categoria="${categoria}"]`).forEach(chk => {
        chk.checked = Boolean(marcado);
        atualizarVisualBlocoRegra(chk.closest(".regra-bloco"), chk.checked);
    });
    atualizarEstadoCheckboxesCategorias();
}

function restaurarPadroesAlertas() {
    if (!regrasEdicaoAtual.length) return;
    regrasEdicaoAtual.forEach(regra => {
        const idComp = regra.id_componente;
        const chk = document.getElementById(`chk_regra_${idComp}`);
        const inpMod = document.getElementById(`ipt_regra_mod_${idComp}`);
        const inpCrit = document.getElementById(`ipt_regra_crit_${idComp}`);
        if (chk) {
            chk.checked = true;
            atualizarVisualBlocoRegra(chk.closest(".regra-bloco"), true);
        }
        if (inpMod) inpMod.value = formatarNumeroInput(regra.alerta_moderado_padrao);
        if (inpCrit) inpCrit.value = formatarNumeroInput(regra.alerta_critico_padrao);
    });
    atualizarEstadoCheckboxesCategorias();
}

function renderizarRegrasNoModal(regras) {
    const container = document.getElementById("listaRegrasAlertas");
    if (!container) return;

    if (!Array.isArray(regras) || !regras.length) {
        container.innerHTML = `<p class="regras-carregando">Nenhuma métrica de alerta cadastrada no catálogo do banco.</p>`;
        atualizarEstadoCheckboxesCategorias();
        return;
    }

    const grupos = new Map();
    CATEGORIAS_ALERTA.forEach(c => grupos.set(c.chave, []));
    regras.forEach(regra => {
        const cat = classificarCategoriaComponente(regra.nome);
        if (!grupos.has(cat)) grupos.set("outros", []);
        grupos.get(cat).push(regra);
    });

    const partes = [];
    CATEGORIAS_ALERTA.forEach(catInfo => {
        const lista = grupos.get(catInfo.chave) || [];
        if (!lista.length) return;

        const blocosHtml = lista.map(regra => {
            const idComp = Number(regra.id_componente);
            const ativo = Boolean(regra.ativo);
            const unidade = escaparHtml(regra.unidade_medida || "");
            const badgeInvertida = regra.invertida
                ? `<span class="regra-invertida" title="Dispara alerta quando o valor cai abaixo do limite">Alerta quando ≤</span>`
                : "";

            return `
                <div class="regra-bloco ${ativo ? "" : "regra-inativa"}" data-regra-id="${idComp}">
                    <div class="regra-topo">
                        <div class="regra-info">
                            <span class="regra-titulo">${escaparHtml(regra.nome)}</span>
                            <span class="regra-subtitulo">${escaparHtml(regra.metrica || "")}</span>
                        </div>
                        <div class="regra-controles">
                            ${badgeInvertida}
                            <span class="regra-unidade">${unidade}</span>
                            <label class="regra-toggle" title="Ativar ou desativar este alerta">
                                <input type="checkbox"
                                       id="chk_regra_${idComp}"
                                       data-regra-ativo="${idComp}"
                                       data-categoria="${catInfo.chave}"
                                       ${ativo ? "checked" : ""}>
                                <span>Ativo</span>
                            </label>
                        </div>
                    </div>
                    <div class="form-row">
                        <div class="form-group">
                            <label class="label-atencao" for="ipt_regra_mod_${idComp}">Atenção (${unidade}):</label>
                            <input type="number"
                                   step="any"
                                   min="0"
                                   id="ipt_regra_mod_${idComp}"
                                   value="${formatarNumeroInput(regra.alerta_moderado)}"
                                   placeholder="Padrão: ${formatarNumeroInput(regra.alerta_moderado_padrao)}"
                                   ${ativo ? "" : "disabled"}>
                        </div>
                        <div class="form-group">
                            <label class="label-critico" for="ipt_regra_crit_${idComp}">Crítico (${unidade}):</label>
                            <input type="number"
                                   step="any"
                                   min="0"
                                   id="ipt_regra_crit_${idComp}"
                                   value="${formatarNumeroInput(regra.alerta_critico)}"
                                   placeholder="Padrão: ${formatarNumeroInput(regra.alerta_critico_padrao)}"
                                   ${ativo ? "" : "disabled"}>
                        </div>
                    </div>
                </div>
            `;
        }).join("");

        partes.push(`
            <div class="grupo-alertas" data-grupo-categoria="${catInfo.chave}">
                <div class="grupo-alertas-titulo">${escaparHtml(catInfo.titulo)} (${lista.length})</div>
                ${blocosHtml}
            </div>
        `);
    });

    container.innerHTML = partes.join("");

    container.querySelectorAll("input[data-regra-ativo]").forEach(chk => {
        chk.addEventListener("change", () => {
            atualizarVisualBlocoRegra(chk.closest(".regra-bloco"), chk.checked);
            atualizarEstadoCheckboxesCategorias();
        });
    });

    atualizarEstadoCheckboxesCategorias();
}

async function prepararEdicao(idDaInstanciaClicada) {
    if (document.body.classList.contains("sem-permissao-edicao") ||
        (window.permissoesUsuario && !window.permissoesUsuario.includes(2))) {
        alert("Acesso restrito: seu grupo não possui permissão para customizar servidores.");
        return;
    }

    idInstanciaAtual = idDaInstanciaClicada;
    regrasEdicaoAtual = [];

    const containerRegras = document.getElementById("listaRegrasAlertas");
    const resumo = document.getElementById("resumoRegrasAlertas");
    if (containerRegras) {
        containerRegras.innerHTML = `<p class="regras-carregando">Carregando dados e regras de alerta da instância...</p>`;
    }
    if (resumo) resumo.textContent = "Carregando métricas...";

    abrirModal();

    try {
        const resposta = await fetch(`/instancia/detalhes/${encodeURIComponent(idInstanciaAtual)}`, {
            cache: "no-store"
        });
        if (!resposta.ok) {
            const dadosErro = await resposta.json().catch(() => ({}));
            throw new Error(dadosErro.erro || "Não foi possível carregar os dados do servidor.");
        }

        const dados = await resposta.json();
        const inst = dados.instancia || {};
        document.getElementById("ipt_nome").value = inst.nome || "";
        document.getElementById("ipt_identificador").value = inst.identificador || "";
        document.getElementById("ipt_descricao").value = inst.descricao || "";

        regrasEdicaoAtual = Array.isArray(dados.regras) ? dados.regras : [];
        renderizarRegrasNoModal(regrasEdicaoAtual);
    } catch (erro) {
        console.error("Erro ao carregar edição da instância:", erro);
        if (containerRegras) {
            containerRegras.innerHTML = `<p class="regras-carregando">${escaparHtml(erro.message || "Erro ao carregar regras de alerta.")}</p>`;
        }
        if (resumo) resumo.textContent = "Erro ao carregar";
    }
}

async function salvarEdicao() {
    if (document.body.classList.contains("sem-permissao-edicao") ||
        (window.permissoesUsuario && !window.permissoesUsuario.includes(2))) {
        alert("Acesso restrito: seu grupo não possui permissão para customizar servidores.");
        return;
    }

    const nomeVar = (document.getElementById("ipt_nome").value || "").trim();
    const identificadorVar = (document.getElementById("ipt_identificador").value || "").trim();
    const descricaoVar = (document.getElementById("ipt_descricao").value || "").trim();

    if (idInstanciaAtual == null) {
        alert("Erro: Nenhuma instância selecionada para edição.");
        return;
    }
    if (!nomeVar) {
        alert("Informe o nome do servidor.");
        return;
    }
    if (!identificadorVar) {
        alert("Informe o identificador do servidor.");
        return;
    }

    const regrasServer = [];
    for (const regra of regrasEdicaoAtual) {
        const idComp = Number(regra.id_componente);
        const chk = document.getElementById(`chk_regra_${idComp}`);
        const inpMod = document.getElementById(`ipt_regra_mod_${idComp}`);
        const inpCrit = document.getElementById(`ipt_regra_crit_${idComp}`);

        const ativo = chk ? chk.checked : true;
        const moderado = Number(String(inpMod ? inpMod.value : "").replace(",", "."));
        const critico = Number(String(inpCrit ? inpCrit.value : "").replace(",", "."));

        if (!Number.isFinite(moderado) || moderado < 0 || !Number.isFinite(critico) || critico < 0) {
            alert(`Preencha valores numéricos válidos (>= 0) para "${regra.nome}".`);
            if (inpMod) inpMod.focus();
            return;
        }

        if (regra.invertida) {
            if (critico >= moderado) {
                alert(`Em "${regra.nome}", o valor de Atenção (${moderado}) deve ser maior que o Crítico (${critico}), pois o alerta dispara quando cai abaixo do limite.`);
                if (inpCrit) inpCrit.focus();
                return;
            }
        } else {
            if (critico <= moderado) {
                alert(`Em "${regra.nome}", o valor Crítico (${critico}) deve ser maior que o de Atenção (${moderado}).`);
                if (inpCrit) inpCrit.focus();
                return;
            }
        }

        regrasServer.push({
            fk_componente: idComp,
            alerta_moderado: moderado,
            alerta_critico: critico,
            ativo: ativo
        });
    }

    const botaoSalvar = document.getElementById("btnSalvarEdicao");
    const textoOriginal = botaoSalvar ? botaoSalvar.textContent : "Guardar Alterações";
    if (botaoSalvar) {
        botaoSalvar.disabled = true;
        botaoSalvar.textContent = "Salvando...";
    }

    try {
        const resposta = await fetch(`/instancia/editar/${encodeURIComponent(idInstanciaAtual)}`, {
            method: "PUT",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                nomeServer: nomeVar,
                identificadorServer: identificadorVar,
                descricaoServer: descricaoVar,
                regrasServer: regrasServer
            })
        });

        const dados = await resposta.json().catch(() => ({}));
        if (resposta.ok) {
            alert(dados.mensagem || "Servidor e regras de alerta atualizados com sucesso!");
            fecharModal();
            window.location.reload();
        } else {
            alert(dados.erro || "Erro ao atualizar o servidor.");
        }
    } catch (erro) {
        console.error("Erro no fetch de edição: ", erro);
        alert("Erro de conexão ao salvar as alterações do servidor.");
    } finally {
        if (botaoSalvar) {
            botaoSalvar.disabled = false;
            botaoSalvar.textContent = textoOriginal;
        }
    }
}

function normalizarIdLocal(valor) {
    return String(valor || "").trim().toLowerCase().replace(/[-_]/g, "");
}

function abrirModalConfirmarRemocao() {
    if (document.body.classList.contains("sem-permissao-edicao") ||
        (window.permissoesUsuario && !window.permissoesUsuario.includes(2))) {
        alert("Acesso restrito: seu grupo não possui permissão para remover servidores.");
        return;
    }

    if (idInstanciaAtual == null) {
        alert("Erro: Nenhuma instância selecionada para remoção.");
        return;
    }

    const nomeAtual = (document.getElementById("ipt_nome")?.value || "").trim() || "Servidor sem nome";
    const idAtual = (document.getElementById("ipt_identificador")?.value || "").trim() || "-";
    const infoBox = document.getElementById("confirmarRemocaoServidorInfo");
    if (infoBox) {
        infoBox.innerHTML = `<strong>${escaparHtml(nomeAtual)}</strong><span>Identificador: ${escaparHtml(idAtual)}</span>`;
    }

    const modalConf = document.getElementById("modalConfirmarRemocao");
    if (modalConf) {
        modalConf.style.display = "flex";
    }
}

function fecharModalConfirmarRemocao() {
    const modalConf = document.getElementById("modalConfirmarRemocao");
    if (modalConf) {
        modalConf.style.display = "none";
    }
}

async function confirmarRemocaoInstancia() {
    if (document.body.classList.contains("sem-permissao-edicao") ||
        (window.permissoesUsuario && !window.permissoesUsuario.includes(2))) {
        alert("Acesso restrito: seu grupo não possui permissão para remover servidores.");
        return;
    }

    if (idInstanciaAtual == null) {
        alert("Erro: Nenhuma instância selecionada para remoção.");
        return;
    }

    const botaoConfirmar = document.getElementById("btnConfirmarRemocao");
    const textoOriginal = botaoConfirmar ? botaoConfirmar.textContent : "Sim, remover servidor";
    if (botaoConfirmar) {
        botaoConfirmar.disabled = true;
        botaoConfirmar.textContent = "Removendo...";
    }

    try {
        const resposta = await fetch(`/instancia/remover/${encodeURIComponent(idInstanciaAtual)}`, {
            method: "DELETE"
        });
        const dados = await resposta.json().catch(() => ({}));

        if (resposta.ok) {
            const idRemovido = dados.identificador || document.getElementById("ipt_identificador")?.value || "";
            const selecionado = sessionStorage.getItem("SERVIDOR_SELECIONADO_IDENTIFICADOR") || "";
            if (idRemovido && normalizarIdLocal(selecionado) === normalizarIdLocal(idRemovido)) {
                sessionStorage.removeItem("SERVIDOR_SELECIONADO_IDENTIFICADOR");
                sessionStorage.removeItem("SERVIDOR_SELECIONADO_NOME");
                sessionStorage.removeItem("SERVIDOR_SELECIONADO_STATUS");
            }

            fecharModalConfirmarRemocao();
            fecharModal();
            alert(dados.mensagem || "Servidor removido com sucesso!");
            window.location.reload();
        } else {
            alert(dados.erro || "Erro ao remover o servidor.");
        }
    } catch (erro) {
        console.error("Erro no fetch de remoção:", erro);
        alert("Erro de conexão ao remover o servidor.");
    } finally {
        if (botaoConfirmar) {
            botaoConfirmar.disabled = false;
            botaoConfirmar.textContent = textoOriginal;
        }
    }
}
