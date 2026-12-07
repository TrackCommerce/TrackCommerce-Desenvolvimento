var instanciaModel = require("../models/instanciaModel");

function listar(req, res) {
    let id = req.idUsuarioAutenticado;
    if (String(id) !== req.params.id) return res.status(403).json({ erro: "Acesso negado" });

    console.log(id, "No controller")

    instanciaModel.listar(id).then((resultado) => {
        if (resultado.length > 0) {
            res.status(200).json(resultado)
        } else {
            res.status(204).json("Nenhum resultado encontrado")
        }
    }).catch(() => res.status(500).json({ erro: "Erro ao carregar instâncias" }))
}

function parseIdPositivo(valor) {
    var num = Number(valor);
    return Number.isSafeInteger(num) && num > 0 ? num : null;
}

async function detalhes(req, res) {
    var idUsuario = req.idUsuarioAutenticado;
    var idInstancia = parseIdPositivo(req.params.idInstancia);
    if (!idInstancia) {
        return res.status(400).json({ erro: "ID da instância inválido." });
    }

    try {
        var instancias = await instanciaModel.buscarPorIdDoUsuario(idUsuario, idInstancia);
        if (!instancias.length) {
            return res.status(404).json({ erro: "Instância não encontrada." });
        }

        var regrasBrutas = await instanciaModel.listarRegrasAlerta(idInstancia);
        var regras = regrasBrutas.map(function (r) {
            var moderadoPadrao = Number(r.alerta_moderado_padrao);
            var criticoPadrao = Number(r.alerta_critico_padrao);
            return {
                id_componente: Number(r.id_componente),
                nome: r.nome,
                metrica: r.metrica,
                unidade_medida: r.unidade_medida,
                alerta_moderado_padrao: moderadoPadrao,
                alerta_critico_padrao: criticoPadrao,
                alerta_moderado: Number(r.alerta_moderado),
                alerta_critico: Number(r.alerta_critico),
                ativo: Number(r.ativo) === 1,
                invertida: criticoPadrao < moderadoPadrao
            };
        });

        return res.status(200).json({
            instancia: instancias[0],
            regras: regras
        });
    } catch (erro) {
        console.error("Erro ao carregar detalhes da instância:", erro.sqlMessage || erro.message || erro);
        return res.status(500).json({ erro: "Erro ao carregar os detalhes e regras de alerta da instância." });
    }
}

async function editar(req, res) {
    var idUsuario = req.idUsuarioAutenticado;
    var idInstancia = parseIdPositivo(req.params.idInstancia);
    if (!idInstancia) {
        return res.status(400).json({ erro: "ID da instância inválido." });
    }

    var nome = req.body.nomeServer;
    var identificador = req.body.identificadorServer;
    var descricao = req.body.descricaoServer;
    var regrasRecebidas = req.body.regrasServer;

    if (typeof nome !== "string" || !nome.trim()) {
        return res.status(400).json({ erro: "Informe o nome da instância." });
    }
    if (typeof identificador !== "string" || !identificador.trim()) {
        return res.status(400).json({ erro: "Informe o identificador da instância." });
    }
    if (descricao === undefined || descricao === null) {
        descricao = "";
    }

    try {
        var instancias = await instanciaModel.buscarPorIdDoUsuario(idUsuario, idInstancia);
        if (!instancias.length) {
            return res.status(404).json({ erro: "Instância não encontrada ou sem permissão de acesso." });
        }

        var regrasValidadas = [];
        if (regrasRecebidas !== undefined) {
            if (!Array.isArray(regrasRecebidas)) {
                return res.status(400).json({ erro: "Formato inválido para as regras de alerta." });
            }

            var catalogo = await instanciaModel.listarCatalogoComponentes();
            var mapaCatalogo = new Map();
            catalogo.forEach(function (c) {
                mapaCatalogo.set(Number(c.id_componente), c);
            });

            for (var i = 0; i < regrasRecebidas.length; i++) {
                var item = regrasRecebidas[i] || {};
                var idComp = parseIdPositivo(item.fk_componente !== undefined ? item.fk_componente : item.id_componente);
                var comp = idComp ? mapaCatalogo.get(idComp) : null;
                if (!comp) {
                    return res.status(400).json({ erro: `Componente inválido na regra de alerta (ID: ${item.fk_componente || item.id_componente}).` });
                }

                var moderado = Number(item.alerta_moderado);
                var critico = Number(item.alerta_critico);
                var ativo = Boolean(item.ativo);

                if (!Number.isFinite(moderado) || moderado < 0 || !Number.isFinite(critico) || critico < 0) {
                    return res.status(400).json({ erro: `Valores inválidos para "${comp.nome}": informe números maiores ou iguais a zero.` });
                }

                var invertida = Number(comp.alerta_critico_padrao) < Number(comp.alerta_moderado_padrao);
                if (invertida) {
                    if (critico >= moderado) {
                        return res.status(400).json({ erro: `Em "${comp.nome}", o limite de Atenção (${moderado}) deve ser maior que o Crítico (${critico}), pois o alerta dispara na queda.` });
                    }
                } else {
                    if (critico <= moderado) {
                        return res.status(400).json({ erro: `Em "${comp.nome}", o limite Crítico (${critico}) deve ser maior que o de Atenção (${moderado}).` });
                    }
                }

                regrasValidadas.push({
                    idComponente: idComp,
                    alertaModerado: Number(moderado.toFixed(2)),
                    alertaCritico: Number(critico.toFixed(2)),
                    ativo: ativo
                });
            }
        }

        await instanciaModel.editar(idInstancia, nome.trim(), identificador.trim(), String(descricao).trim());

        for (var j = 0; j < regrasValidadas.length; j++) {
            var r = regrasValidadas[j];
            await instanciaModel.salvarRegraAlerta(
                idInstancia,
                r.idComponente,
                r.alertaModerado,
                r.alertaCritico,
                r.ativo
            );
        }

        return res.status(200).json({
            mensagem: "Servidor e regras de alerta atualizados com sucesso!",
            regrasAtualizadas: regrasValidadas.length
        });
    } catch (erro) {
        console.error("Houve um erro ao realizar a edição:", erro.sqlMessage || erro.message || erro);
        if (erro.code === "ER_DUP_ENTRY") {
            return res.status(409).json({ erro: "Já existe outra instância cadastrada com este identificador." });
        }
        return res.status(500).json({ erro: erro.sqlMessage || "Erro ao atualizar o servidor." });
    }
}

async function remover(req, res) {
    var idUsuario = req.idUsuarioAutenticado;
    var idInstancia = parseIdPositivo(req.params.idInstancia);
    if (!idInstancia) {
        return res.status(400).json({ erro: "ID da instância inválido." });
    }

    try {
        var instancias = await instanciaModel.buscarPorIdDoUsuario(idUsuario, idInstancia);
        if (!instancias.length) {
            return res.status(404).json({ erro: "Instância não encontrada ou sem permissão de acesso." });
        }

        await instanciaModel.remover(idInstancia);
        return res.status(200).json({
            mensagem: "Servidor removido do banco de dados com sucesso!",
            id_instancia: idInstancia,
            identificador: instancias[0].identificador
        });
    } catch (erro) {
        console.error("Houve um erro ao remover a instância:", erro.sqlMessage || erro.message || erro);
        return res.status(500).json({ erro: erro.sqlMessage || "Erro ao remover o servidor." });
    }
}

module.exports = {
    listar,
    detalhes,
    editar,
    remover
}
