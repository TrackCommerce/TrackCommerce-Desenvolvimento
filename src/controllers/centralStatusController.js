var centralStatusModel = require("../models/centralStatusModel");
var alertasS3Service = require("../services/alertasS3Service");
var centralStatusService = require("../services/centralStatusService");

/**
 * Verifica se o usuário autenticado corresponde ao perfil de Gestor de empresa cliente.
 */
function ehUsuarioGestor(usuario) {
    if (!usuario) return false;

    var fkCargo = Number(usuario.fk_cargo);
    var fkEmpresa = Number(usuario.fk_empresa);
    var nomeCargo = String(usuario.nome_cargo || "").trim().toLowerCase();

    if (fkEmpresa === 1) {
        return false;
    }

    return fkCargo === 1 || nomeCargo === "gestor";
}

/**
 * Valida no servidor se o usuário informado possui perfil de Gestor para acessar a Central de Status.
 */
function validarAcesso(req, res) {
    var idUsuario = Number(req.params.idUsuario);

    if (!Number.isInteger(idUsuario) || idUsuario <= 0) {
        return res.status(400).json({
            autorizado: false,
            ehGestor: false,
            mensagem: "ID do usuário inválido para validação de acesso."
        });
    }

    centralStatusModel.buscarUsuarioParaAcesso(idUsuario)
        .then(function (resultado) {
            if (!resultado || resultado.length === 0) {
                return res.status(401).json({
                    autorizado: false,
                    ehGestor: false,
                    mensagem: "Usuário não encontrado."
                });
            }

            var usuario = resultado[0];
            var autorizado = ehUsuarioGestor(usuario);

            if (!autorizado) {
                return res.status(403).json({
                    autorizado: false,
                    ehGestor: false,
                    mensagem: "Acesso negado: apenas gestores têm acesso à Central de Status."
                });
            }

            return res.status(200).json({
                autorizado: true,
                ehGestor: true,
                usuario: {
                    id_usuario: usuario.id_usuario,
                    nome: usuario.nome,
                    fk_empresa: usuario.fk_empresa,
                    fk_cargo: usuario.fk_cargo,
                    nome_cargo: usuario.nome_cargo || "Gestor"
                }
            });
        })
        .catch(function (erro) {
            console.error("Erro ao validar acesso à Central de Status:", erro);
            res.status(500).json({
                autorizado: false,
                ehGestor: false,
                mensagem: erro.sqlMessage || "Erro interno ao validar acesso."
            });
        });
}

/**
 * Consolida todos os dados da Central de Status (MySQL + Bucket Gold em RAM),
 * isolando falhas por serviço/KPI para não travar a página.
 */
async function obterDados(req, res) {
    var idEmpresa = Number(req.params && req.params.idEmpresa);
    if (!Number.isInteger(idEmpresa) || idEmpresa <= 0) {
        return res.status(400).json({
            mensagem: "ID da empresa inválido para consulta da Central de Status."
        });
    }

    var periodo = centralStatusService.normalizarPeriodo(req.query && req.query.periodo);
    var forcarAtualizacao = req.query && (req.query.atualizar === "1" || req.query.atualizar === "true");
    var agora = new Date();

    var instancias = [];
    var statusBanco = { ok: true, erro: null };
    try {
        instancias = await centralStatusModel.listarInstanciasEmpresa(idEmpresa);
    } catch (erroBd) {
        console.error("[centralStatusController] Erro ao consultar instâncias no MySQL:", erroBd.message || erroBd);
        statusBanco = {
            ok: false,
            erro: "Não foi possível consultar as instâncias no banco de dados."
        };
    }

    var resAlertas = { ok: false, dados: null, erro: "Falha ao ler alertas no Bucket Gold.", origem: null };
    try {
        resAlertas = await alertasS3Service.lerAlertasEmpresaDetalhado(idEmpresa, {
            forcarAtualizacao: forcarAtualizacao,
            permitirFallbackLocal: true
        });
    } catch (erroAlertas) {
        console.error("[centralStatusController] Erro ao ler alertas.json em RAM:", erroAlertas.message || erroAlertas);
        resAlertas = {
            ok: false,
            dados: null,
            erro: "Não foi possível ler o histórico de alertas no Bucket Gold.",
            origem: "erro"
        };
    }

    var resPricing = { ok: false, dados: null, erro: "Falha ao ler precificação no Bucket Gold.", origem: null };
    try {
        resPricing = await alertasS3Service.lerPricingEmpresaDetalhado(idEmpresa, {
            forcarAtualizacao: forcarAtualizacao,
            permitirFallbackLocal: true
        });
    } catch (erroPricing) {
        console.error("[centralStatusController] Erro ao ler pricing_history.json em RAM:", erroPricing.message || erroPricing);
        resPricing = {
            ok: false,
            dados: null,
            erro: "Não foi possível ler os dados financeiros (pricing_history.json) no Bucket Gold.",
            origem: "erro"
        };
    }

    var blocos = {
        situacaoAtual: { ok: false, dados: null, erro: null },
        graficoTemporal: { ok: false, dados: null, erro: null },
        tabelaInstancias: { ok: false, dados: null, erro: null },
        componentes: { ok: false, dados: null, erro: null },
        prejuizoRequisicao: { ok: false, dados: null, erro: null },
        prejuizoFinanceiro: { ok: false, dados: null, erro: null }
    };

    try {
        if (!statusBanco.ok || !resAlertas.ok) {
            var erroAlertasConsolidado = !statusBanco.ok ? statusBanco.erro : resAlertas.erro;
            blocos.situacaoAtual = { ok: false, dados: null, erro: erroAlertasConsolidado };
            blocos.graficoTemporal = { ok: false, dados: null, erro: erroAlertasConsolidado };
            blocos.tabelaInstancias = { ok: false, dados: null, erro: erroAlertasConsolidado };
            blocos.componentes = { ok: false, dados: null, erro: erroAlertasConsolidado };
        } else {
            var dadosAlertas = centralStatusService.processarBlocosAlertas({
                instancias: instancias,
                alertasJson: resAlertas.dados,
                periodo: periodo,
                agora: agora
            });
            blocos.situacaoAtual = { ok: true, dados: dadosAlertas.situacaoAtual, erro: null };
            blocos.graficoTemporal = { ok: true, dados: dadosAlertas.graficoTemporal, erro: null };
            blocos.tabelaInstancias = { ok: true, dados: dadosAlertas.tabelaInstancias, erro: null };
            blocos.componentes = { ok: true, dados: dadosAlertas.componentes, erro: null };
        }
    } catch (erroProcAlertas) {
        console.error("[centralStatusController] Erro ao processar blocos de alertas:", erroProcAlertas.message || erroProcAlertas);
        var msgProcAlertas = "Erro ao processar o histórico de alertas.";
        blocos.situacaoAtual = { ok: false, dados: null, erro: msgProcAlertas };
        blocos.graficoTemporal = { ok: false, dados: null, erro: msgProcAlertas };
        blocos.tabelaInstancias = { ok: false, dados: null, erro: msgProcAlertas };
        blocos.componentes = { ok: false, dados: null, erro: msgProcAlertas };
    }

    try {
        if (!resPricing.ok) {
            blocos.prejuizoRequisicao = { ok: false, dados: null, erro: resPricing.erro };
            blocos.prejuizoFinanceiro = { ok: false, dados: null, erro: resPricing.erro };
        } else {
            var dadosFin = centralStatusService.processarBlocosFinanceiros({
                pricingJson: resPricing.dados,
                instancias: statusBanco.ok ? instancias : [],
                periodo: periodo,
                agora: agora
            });
            blocos.prejuizoRequisicao = { ok: true, dados: dadosFin.prejuizoRequisicao, erro: null };
            blocos.prejuizoFinanceiro = { ok: true, dados: dadosFin.prejuizoFinanceiro, erro: null };
        }
    } catch (erroProcFin) {
        console.error("[centralStatusController] Erro ao processar blocos financeiros:", erroProcFin.message || erroProcFin);
        var msgProcFin = "Erro ao processar os dados financeiros do Bucket Gold.";
        blocos.prejuizoRequisicao = { ok: false, dados: null, erro: msgProcFin };
        blocos.prejuizoFinanceiro = { ok: false, dados: null, erro: msgProcFin };
    }

    return res.status(200).json({
        idEmpresa: idEmpresa,
        periodo: periodo,
        atualizadoEm: agora.toISOString(),
        fontes: {
            banco: statusBanco.ok,
            alertas: resAlertas.origem || (resAlertas.ok ? "ok" : "erro"),
            pricing: resPricing.origem || (resPricing.ok ? "ok" : "erro")
        },
        blocos: blocos
    });
}

module.exports = {
    ehUsuarioGestor,
    validarAcesso,
    obterDados
};
