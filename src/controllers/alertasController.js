var alertasModel = require("../models/alertasModel");
var alertasS3Service = require("../services/alertasS3Service");

function numeroPositivo(valor) {
    var num = Number(valor);
    return Number.isSafeInteger(num) && num > 0 ? num : null;
}

async function listarPorEmpresa(req, res) {
    var idEmpresa = numeroPositivo(req.params && req.params.idEmpresa);
    if (!idEmpresa) {
        return res.status(400).json({ mensagem: "Informe um idEmpresa válido." });
    }

    var periodo = (req.query && req.query.periodo) || "24h";
    if (!["24h", "7d", "30d"].includes(periodo)) {
        periodo = "24h";
    }

    try {
        var instancias = await alertasModel.listarInstanciasDaEmpresa(idEmpresa);
        var alertasJson = await alertasS3Service.lerAlertasJson(idEmpresa);
        var resultado = alertasS3Service.adaptarAlertasEmpresa(alertasJson, instancias, periodo);
        return res.status(200).json(resultado);
    } catch (erro) {
        console.error("Erro ao consultar alertas da empresa:", erro.message);
        return res.status(500).json({ mensagem: "Não foi possível carregar os alertas da empresa." });
    }
}

async function retrospectivaInstancia(req, res) {
    var idInstancia = numeroPositivo(req.params && req.params.idInstancia);
    var idEmpresa = numeroPositivo(req.query && req.query.empresa);

    if (!idInstancia || !idEmpresa) {
        return res.status(400).json({ mensagem: "Informe idInstancia e empresa válidos." });
    }

    try {
        var registros = await alertasModel.buscarInstanciaDaEmpresa(idInstancia, idEmpresa);
        if (!registros || registros.length === 0) {
            return res.status(404).json({ mensagem: "Servidor não encontrado para esta empresa." });
        }

        var instancia = registros[0];
        var resultados = await Promise.all([
            alertasS3Service.lerAlertasJson(),
            alertasS3Service.lerAtualInstancia(idEmpresa, instancia.identificador),
            alertasS3Service.lerPricingEmpresa(idEmpresa)
        ]);

        var retrospectiva = alertasS3Service.montarRetrospectiva30Dias({
            instancia: instancia,
            alertasJson: resultados[0],
            atualJson: resultados[1],
            pricingJson: resultados[2]
        });

        return res.status(200).json(retrospectiva);
    } catch (erro) {
        console.error("Erro ao montar retrospectiva de 30 dias:", erro.message);
        return res.status(500).json({ mensagem: "Não foi possível gerar os dados da retrospectiva." });
    }
}

async function listarRelatoriosEmpresa(req, res) {
    var idEmpresa = numeroPositivo(req.params && req.params.idEmpresa);
    if (!idEmpresa) {
        return res.status(400).json({ mensagem: "Informe um idEmpresa válido." });
    }

    try {
        var resultado = await alertasS3Service.listarRelatoriosEmpresa(idEmpresa);
        return res.status(200).json(resultado);
    } catch (erro) {
        console.error("Erro ao listar relatórios mensais da empresa:", erro.message);
        return res.status(500).json({ mensagem: "Não foi possível listar os relatórios mensais." });
    }
}

async function baixarRelatorioPdfEmpresa(req, res) {
    var idEmpresa = numeroPositivo(req.params && req.params.idEmpresa);
    var mesCodigo = String((req.query && req.query.mes) || "").trim();

    if (!idEmpresa) {
        return res.status(400).json({ mensagem: "Informe um idEmpresa válido." });
    }
    if (!alertasS3Service.validarCodigoMes(mesCodigo)) {
        return res.status(400).json({ mensagem: "Informe o mês no formato YYYY-MM (ex.: 2026-10)." });
    }

    try {
        var arquivoPdf = await alertasS3Service.baixarRelatorioPdfEmpresa(idEmpresa, mesCodigo);
        if (!arquivoPdf || !arquivoPdf.buffer) {
            return res.status(404).json({
                mensagem: `Relatório consolidado de ${alertasS3Service.formatarCompetenciaMes(mesCodigo)} ainda não disponível para esta empresa.`
            });
        }

        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", `attachment; filename="${arquivoPdf.nomeArquivo}"`);
        res.setHeader("Content-Length", String(arquivoPdf.buffer.length));
        return res.status(200).send(arquivoPdf.buffer);
    } catch (erro) {
        console.error("Erro ao baixar PDF mensal consolidado da empresa:", erro.message);
        return res.status(500).json({ mensagem: "Não foi possível baixar o relatório mensal consolidado em PDF." });
    }
}

async function baixarRelatorioPdf(req, res) {
    var idInstancia = numeroPositivo(req.params && req.params.idInstancia);
    var idEmpresa = numeroPositivo(req.query && req.query.empresa);
    var mesCodigo = String((req.query && req.query.mes) || "").trim();

    if (!idInstancia || !idEmpresa) {
        return res.status(400).json({ mensagem: "Informe idInstancia e empresa válidos." });
    }
    if (!alertasS3Service.validarCodigoMes(mesCodigo)) {
        return res.status(400).json({ mensagem: "Informe o mês no formato YYYY-MM (ex.: 2026-10)." });
    }

    try {
        var registros = await alertasModel.buscarInstanciaDaEmpresa(idInstancia, idEmpresa);
        if (!registros || registros.length === 0) {
            return res.status(404).json({ mensagem: "Servidor não encontrado para esta empresa." });
        }

        var instancia = registros[0];
        var arquivoPdf = await alertasS3Service.baixarRelatorioPdf(idEmpresa, instancia.identificador, mesCodigo);
        if (!arquivoPdf || !arquivoPdf.buffer) {
            return res.status(404).json({
                mensagem: `Relatório de ${alertasS3Service.formatarCompetenciaMes(mesCodigo)} ainda não disponível para este servidor.`
            });
        }

        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", `attachment; filename="${arquivoPdf.nomeArquivo}"`);
        res.setHeader("Content-Length", String(arquivoPdf.buffer.length));
        return res.status(200).send(arquivoPdf.buffer);
    } catch (erro) {
        console.error("Erro ao baixar PDF mensal:", erro.message);
        return res.status(500).json({ mensagem: "Não foi possível baixar o relatório mensal em PDF." });
    }
}

module.exports = {
    listarPorEmpresa,
    retrospectivaInstancia,
    listarRelatoriosEmpresa,
    baixarRelatorioPdfEmpresa,
    baixarRelatorioPdf
};
