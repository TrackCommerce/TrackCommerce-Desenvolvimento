var fs = require("fs/promises");
var path = require("path");
var { S3Client, GetObjectCommand } = require("@aws-sdk/client-s3");
var agenteModel = require("../models/agenteModel");
var dashboardDiscoModel = require("../models/dashboardDiscoModel");

var s3 = new S3Client({ region: process.env.AWS_REGION || "us-east-1" });
var JANELAS_POR_PERIODO = { "1h": 4, "6h": 24, "24h": 96 };
var SERIES_DISCO = [
    ["uso_percent", "disco_percent"],
    ["leitura_mb_s", "disco_leitura_mb_s"],
    ["escrita_mb_s", "disco_escrita_mb_s"],
    ["iops_leitura", "disco_iops_leitura"],
    ["iops_escrita", "disco_iops_escrita"],
    ["latencia_media_ms", "disco_latencia_ms"],
    ["latencia_p95_ms", "disco_latencia_p95_ms"]
];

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

function extrairSeries(lista, formatarLabel, ultimoLabel) {
    var labels = lista.map((r) => formatarLabel(r.timestamp));
    if (labels.length) labels[labels.length - 1] = ultimoLabel;
    var out = { labels, timestamps: lista.map((r) => r.timestamp ?? null) };
    SERIES_DISCO.forEach(([dst, src]) => { out[dst] = lista.map((r) => r[src] ?? null); });
    return out;
}

async function montarSeries7Dias(prefixoGold, dataRef) {
    var base = dataRef ? new Date(`${dataRef}T12:00:00Z`) : new Date();
    var datas = Array.from({ length: 7 }, (_, i) => {
        var d = new Date(base);
        d.setUTCDate(base.getUTCDate() - (6 - i));
        return d.toISOString().slice(0, 10);
    });
    var docs = await Promise.all(datas.map((d) => lerJsonGold(`${prefixoGold}/historico/${d}.json`).catch(() => null)));

    var dias = docs.reduce((acc, doc, i) => {
        var hist = doc?.disco?.historico;
        if (!Array.isArray(hist) || !hist.length) return acc;
        var reg = { timestamp: datas[i], disco_latencia_p95_ms: stat(hist, "disco_latencia_ms", true) };
        SERIES_DISCO.slice(0, 6).forEach(([, col]) => { reg[col] = stat(hist, col, false); });
        acc.push(reg);
        return acc;
    }, []);

    return extrairSeries(dias, (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`, "Hoje");
}

function mapearLimites(linhas) {
    var limites = { armazenamento: { moderado: 70, critico: 80 }, leitura_mb_s: { moderado: 50, critico: 100 }, escrita_mb_s: { moderado: 50, critico: 100 } };
    var mapa = { "Armazenamento": "armazenamento", "Leitura de Disco": "leitura_mb_s", "Escrita de Disco": "escrita_mb_s" };
    (linhas || []).forEach((r) => {
        if (mapa[r.componente]) limites[mapa[r.componente]] = { moderado: Number(r.alerta_moderado), critico: Number(r.alerta_critico) };
    });
    return limites;
}
