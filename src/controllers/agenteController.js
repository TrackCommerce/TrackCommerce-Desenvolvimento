var crypto = require("crypto");
var fs = require("fs/promises");
var path = require("path");
var agenteModel = require("../models/agenteModel");

var TOKEN_REGEX = /^[a-f0-9]{64}$/i;

function numeroPositivo(valor) {
    var numero = Number(valor);
    return Number.isSafeInteger(numero) && numero > 0 ? numero : null;
}

function textoValido(valor, limite) {
    return typeof valor === "string" && valor.trim() !== "" && valor.trim().length <= limite;
}

function normalizarUrlApi(url) {
    var valor = typeof url === "string" ? url.trim().replace(/\/+$/, "") : "";
    if (!valor) return "";
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(valor)) {
        valor = "http://" + valor.replace(/^\/+/, "");
    }
    return valor;
}

async function obterEmpresaComToken(idEmpresa) {
    var empresas = await agenteModel.buscarEmpresaPorId(idEmpresa);
    if (empresas.length === 0) return null;

    if (!empresas[0].token_instalacao) {
        await agenteModel.definirTokenInstalacao(idEmpresa, crypto.randomBytes(32).toString("hex"));
        empresas = await agenteModel.buscarEmpresaPorId(idEmpresa);
    }

    return empresas[0];
}

async function baixar(req, res) {
    var idEmpresa = numeroPositivo(req.body && req.body.empresaServidor);
    if (!idEmpresa) {
        return res.status(400).send("Informe uma empresa válida para baixar o agente.");
    }

    try {
        var empresa = await obterEmpresaComToken(idEmpresa);
        if (!empresa) {
            return res.status(404).send("Empresa não encontrada.");
        }

        var apiBaseUrl = normalizarUrlApi(process.env.AGENT_API_URL) || `${req.protocol}://${req.get("host")}`;
        var awsBucketBronze = (process.env.AWS_BUCKET_BRONZE || "").trim();
        var awsRegion = (process.env.AWS_REGION || "us-east-1").trim();
        var awsEnviar = awsBucketBronze ? "True" : "False";
        var awsAccessKeyId = (process.env.AWS_ACCESS_KEY_ID || "").trim();
        var awsSecretAccessKey = (process.env.AWS_SECRET_ACCESS_KEY || "").trim();
        var awsSessionToken = (process.env.AWS_SESSION_TOKEN || "").trim();
        var template = await fs.readFile(path.join(__dirname, "../agente/script-escrita.py"), "utf8");
        var agente = template
            .replace('"__TRACKCOMMERCE_TOKEN__"', JSON.stringify(empresa.token_instalacao))
            .replace('"__TRACKCOMMERCE_API_URL__"', JSON.stringify(apiBaseUrl.replace(/\/$/, "")))
            .replace('"__TRACKCOMMERCE_AWS_BUCKET_BRONZE__"', JSON.stringify(awsBucketBronze))
            .replace('"__TRACKCOMMERCE_AWS_REGION__"', JSON.stringify(awsRegion))
            .replace('"__TRACKCOMMERCE_AWS_ENVIAR__"', JSON.stringify(awsEnviar))
            .replace('"__TRACKCOMMERCE_AWS_ACCESS_KEY_ID__"', JSON.stringify(awsAccessKeyId))
            .replace('"__TRACKCOMMERCE_AWS_SECRET_ACCESS_KEY__"', JSON.stringify(awsSecretAccessKey))
            .replace('"__TRACKCOMMERCE_AWS_SESSION_TOKEN__"', JSON.stringify(awsSessionToken));

        res.set("Cache-Control", "no-store");
        res.attachment("script-escrita.py");
        return res.type("text/x-python; charset=utf-8").send(agente);
    } catch (erro) {
        console.error("Erro ao gerar o agente TrackCommerce:", erro.message);
        return res.status(500).send("Não foi possível gerar o agente de instalação.");
    }
}

async function ativar(req, res) {
    var authorization = req.get("authorization") || "";
    var token = authorization.replace(/^Bearer\s+/i, "").trim();
    var dados = req.body || {};

    if (!TOKEN_REGEX.test(token)) {
        return res.status(401).json({ mensagem: "Token de instalação ausente ou inválido." });
    }
    if (!textoValido(dados.identificadorServidor, 500)) {
        return res.status(400).json({ mensagem: "Informe um identificador de máquina válido." });
    }
    if (!textoValido(dados.nomeServidor, 50)) {
        return res.status(400).json({ mensagem: "Informe um nome de máquina com até 50 caracteres." });
    }

    var identificador = dados.identificadorServidor.trim();
    var nome = dados.nomeServidor.trim();
    var vcpusInformado = numeroPositivo(dados.vcpus);
    var vcpus = vcpusInformado && vcpusInformado <= 1024 ? vcpusInformado : null;
    var detalhes = [dados.sistemaOperacional, dados.plataforma]
        .filter(function (item) { return typeof item === "string" && item.trim() !== ""; })
        .join(" - ")
        .slice(0, 200);

    try {
        var empresas = await agenteModel.buscarEmpresaPorToken(token);
        if (empresas.length === 0) {
            return res.status(403).json({ mensagem: "Token de instalação não reconhecido." });
        }

        var empresa = empresas[0];
        var instancias = await agenteModel.buscarInstanciaPorIdentificador(identificador);

        if (instancias.length > 0) {
            var instancia = instancias[0];
            if (instancia.fk_empresa !== empresa.id_empresa) {
                return res.status(409).json({ mensagem: "Esta máquina já pertence a outra empresa." });
            }

            await agenteModel.reativarInstancia(instancia.id_instancia, empresa.id_empresa, nome, detalhes || null);
            await agenteModel.vincularComponentesPadrao(instancia.id_instancia, vcpus);
            return res.status(200).json({
                mensagem: "Agente ativado com sucesso.",
                id_instancia: instancia.id_instancia,
                id_empresa: empresa.id_empresa,
                empresa: empresa.razao_social
            });
        }

        var resultado = await agenteModel.cadastrarInstanciaAutomatica(
            empresa.id_empresa,
            nome,
            detalhes || null,
            identificador
        );
        await agenteModel.vincularComponentesPadrao(resultado.insertId, vcpus);
        return res.status(201).json({
            mensagem: "Máquina cadastrada e agente ativado com sucesso.",
            id_instancia: resultado.insertId,
            id_empresa: empresa.id_empresa,
            empresa: empresa.razao_social
        });
    } catch (erro) {
        if (erro.code === "ER_DUP_ENTRY") {
            return res.status(409).json({ mensagem: "Esta máquina acabou de ser cadastrada. Execute o agente novamente." });
        }
        console.error("Erro ao ativar o agente TrackCommerce:", erro.message);
        return res.status(500).json({ mensagem: "Não foi possível ativar o agente." });
    }
}

function chaveInternaValida(chaveRecebida, chaveEsperada) {
    if (typeof chaveRecebida !== "string" || typeof chaveEsperada !== "string") {
        return false;
    }
    var bufRecebida = Buffer.from(chaveRecebida.trim(), "utf8");
    var bufEsperada = Buffer.from(chaveEsperada.trim(), "utf8");
    if (bufRecebida.length === 0 || bufRecebida.length !== bufEsperada.length) {
        return false;
    }
    return crypto.timingSafeEqual(bufRecebida, bufEsperada);
}

async function listarInstancias(req, res) {
    var chaveEsperada = (process.env.API_INTERNAL_KEY || "").trim();
    if (chaveEsperada) {
        if (!chaveInternaValida(req.get("x-api-key") || "", chaveEsperada)) {
            return res.status(401).json({ mensagem: "Chave interna da API ausente ou inválida." });
        }
    } else if (process.env.AMBIENTE_PROCESSO === "producao") {
        return res.status(401).json({ mensagem: "Chave interna da API ausente ou inválida." });
    }

    try {
        var instancias = await agenteModel.listarInstanciasParaPricing();
        return res.status(200).json({ instancias: instancias });
    } catch (erro) {
        console.error("Erro ao listar instâncias para precificação:", erro.message);
        return res.status(500).json({ mensagem: "Não foi possível consultar as instâncias no banco de dados." });
    }
}

function normalizarIdentificador(valor) {
    if (typeof valor !== "string") return "";
    return valor.trim().toLowerCase().replace(/[-_]/g, "");
}

async function resolverInstancia(req, res) {
    var chaveConfigurada = (process.env.API_INTERNAL_KEY || "").trim();
    if (!chaveConfigurada) {
        console.error("API_INTERNAL_KEY não configurada no ambiente da API.");
        return res.status(503).json({ mensagem: "Rota interna indisponível: API_INTERNAL_KEY não configurada." });
    }

    var chaveRecebida = req.get("x-api-key") || "";
    if (!chaveInternaValida(chaveRecebida, chaveConfigurada)) {
        return res.status(401).json({ mensagem: "Chave interna ausente ou inválida." });
    }

    var identificadorNorm = normalizarIdentificador(req.params && req.params.identificador);
    if (!identificadorNorm || identificadorNorm.length > 255) {
        return res.status(400).json({ mensagem: "Informe um identificador de instância válido." });
    }

    try {
        var instancias = await agenteModel.buscarInstanciaComEmpresaPorIdentificador(identificadorNorm);
        if (!instancias || instancias.length === 0) {
            return res.status(404).json({ mensagem: "Instância não encontrada." });
        }

        var inst = instancias[0];
        return res.status(200).json({
            id_instancia: inst.id_instancia,
            id_empresa: inst.id_empresa,
            empresa: inst.empresa,
            nome: inst.nome,
            identificador: inst.identificador,
            ativo: inst.ativo
        });
    } catch (erro) {
        console.error("Erro ao resolver instância para o ETL:", erro.message);
        return res.status(500).json({ mensagem: "Não foi possível consultar a instância." });
    }
}

module.exports = { baixar, ativar, listarInstancias, resolverInstancia };
