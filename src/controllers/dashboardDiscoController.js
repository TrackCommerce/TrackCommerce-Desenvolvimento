var fs = require("fs/promises");
var path = require("path");
var { S3Client, GetObjectCommand } = require("@aws-sdk/client-s3");
var agenteModel = require("../models/agenteModel");
var dashboardDiscoModel = require("../models/dashboardDiscoModel");

var s3 = new S3Client({ region: process.env.AWS_REGION || "us-east-1" });

var normalizarId = (v) => (typeof v === "string" ? v.trim().toLowerCase().replace(/[-_]/g, "") : "");
var nomeSeguro = (v) => String(v || "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120);

async function lerJsonGold(chave) {
    var bucket = (process.env.AWS_BUCKET_GOLD || process.env.AWS_BUCKET || "").trim();
    try {
        if (bucket) {
            var resp = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: chave }));
            return JSON.parse(await resp.Body.transformToString());
        }
        var dirBase = process.env.TRACKCOMMERCE_DIR || path.join(__dirname, "../../track-commerce");
        return JSON.parse(await fs.readFile(path.join(dirBase, "gold", ...chave.split("/")), "utf8"));
    } catch (erro) {
        if (erro.code === "ENOENT" || erro.name === "NoSuchKey" || erro.$metadata?.httpStatusCode === 404) return null;
        throw erro;
    }
}

function stat(lista, col, usarP95) {
    var nums = lista
        .map((r) => (r[col] == null || r[col] === "" ? NaN : Number(r[col])))
        .filter(Number.isFinite);
    if (!nums.length) return null;
    if (!usarP95) return Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2));
    nums.sort((a, b) => a - b);
    return Number(nums[Math.max(0, Math.ceil(nums.length * 0.95) - 1)].toFixed(2));
}

function mapearLimites(linhas) {
    var limites = { armazenamento: { moderado: 70, critico: 80 }, leitura_mb_s: { moderado: 50, critico: 100 }, escrita_mb_s: { moderado: 50, critico: 100 } };
    var mapa = { "Armazenamento": "armazenamento", "Leitura de Disco": "leitura_mb_s", "Escrita de Disco": "escrita_mb_s" };
    (linhas || []).forEach((r) => {
        if (mapa[r.componente]) limites[mapa[r.componente]] = { moderado: Number(r.alerta_moderado), critico: Number(r.alerta_critico) };
    });
    return limites;
}
