var fs = require("fs/promises");
var path = require("path");
var { S3Client, GetObjectCommand } = require("@aws-sdk/client-s3");
var agenteModel = require("../models/agenteModel");

var s3 = new S3Client({ region: process.env.AWS_REGION || "us-east-1" });

var normalizarId = (v) =>
    typeof v === "string" ? v.trim().toLowerCase().replace(/[-_]/g, "") : "";
var nomeSeguro = (v) =>
    String(v || "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120);

async function lerJsonGold(chave) {
    var bucket = (process.env.AWS_BUCKET_GOLD || process.env.AWS_BUCKET || "").trim();
    try {
        if (bucket) {
            var resp = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: chave }));
            return JSON.parse(await resp.Body.transformToString());
        }
        var dirBase =
            process.env.TRACKCOMMERCE_DIR ||
            path.join(__dirname, "../../track-commerce");
        return JSON.parse(
            await fs.readFile(path.join(dirBase, "gold", ...chave.split("/")), "utf8")
        );
    } catch (erro) {
        if (
            erro.code === "ENOENT" ||
            erro.name === "NoSuchKey" ||
            erro.$metadata?.httpStatusCode === 404
        ) {
            return null;
        }
        throw erro;
    }
}

async function obterDadosRam(req, res) {
    var idNorm = normalizarId(req.query.identificador);
    if (!idNorm || idNorm.length > 255) {
        return res
            .status(400)
            .json({ erro: "Informe um identificador de instância válido." });
    }

   
try {
        let inst = null;
        try {
            [inst] = await agenteModel.buscarInstanciaComEmpresaPorIdentificador(idNorm);
        } catch (_) {
            // Fallback temporário para testar sem MySQL local
        }

        if (!inst) {
            inst = {
                id_instancia: 1,
                id_empresa: String(req.query.empresa || "1"),
                empresa: "Empresa Local",
                nome: idNorm,
                identificador: idNorm,
            };
        }

        var prefixoGold = `${nomeSeguro(inst.id_empresa)}/${nomeSeguro(idNorm)}`;
        var dash = await lerJsonGold(`${prefixoGold}/dashboard.json`);
        if (!dash) {
            return res
                .status(404)
                .json({ erro: "Métricas Gold ainda não geradas para esta instância." });
        }

        return res.status(200).json({
            instancia: {
                id_instancia: inst.id_instancia,
                id_empresa: inst.id_empresa,
                empresa: inst.empresa,
                nome: inst.nome,
                identificador: inst.identificador,
            },
            maquina: dash.maquina || {},
            infra: dash.infra || {},
            ram: dash.ram || {},
            swap: dash.swap || {},
            janelas_15m: dash.janelas_15m || {},
        });
    } catch (erro) {
        console.error("Erro ao consultar dados de RAM:", erro);
        return res.status(500).json({ erro: "Erro ao buscar métricas de RAM." });
    }
}

module.exports = { obterDadosRam };