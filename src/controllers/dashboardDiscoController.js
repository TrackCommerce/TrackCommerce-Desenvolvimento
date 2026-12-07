var fs = require("fs/promises");
var path = require("path");
var S3Client = null;
var GetObjectCommand = null;
try {
    var awsS3 = require("@aws-sdk/client-s3");
    S3Client = awsS3.S3Client;
    GetObjectCommand = awsS3.GetObjectCommand;
} catch (_erroSdk) {
    console.warn("[dashboardDiscoController] @aws-sdk/client-s3 não instalado. Usando fallback local se disponível.");
}
var agenteModel = require("../models/agenteModel");
var dashboardDiscoModel = require("../models/dashboardDiscoModel");

var TTL_CACHE_MS = 30 * 1000;
var cacheLeitura = new Map();
var clienteS3Cache = null;

function obterClienteS3() {
    if (!S3Client || !GetObjectCommand) return null;
    if (clienteS3Cache) return clienteS3Cache;
    var regiao = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || "us-east-1";
    var config = { region: regiao };
    if (process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY) {
        config.credentials = {
            accessKeyId: process.env.AWS_ACCESS_KEY_ID,
            secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
            sessionToken: process.env.AWS_SESSION_TOKEN || undefined
        };
    }
    clienteS3Cache = new S3Client(config);
    return clienteS3Cache;
}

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

async function lerJsonGold(chave, opcoes) {
    var forcarAtualizacao = Boolean(opcoes && opcoes.forcarAtualizacao);
    var bucket = (process.env.AWS_BUCKET_GOLD || process.env.AWS_BUCKET || "").trim();
    var chaveCache = `${bucket || "local"}:${chave}`;

    if (!forcarAtualizacao) {
        var emCache = cacheLeitura.get(chaveCache);
        if (emCache && emCache.expiraEm > Date.now()) {
            return emCache.valor;
        }
    }

    try {
        var valor = null;
        if (bucket) {
            var s3 = obterClienteS3();
            if (!s3) {
                throw new Error("Cliente S3 indisponível no ambiente.");
            }
            var resp = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: chave }));
            valor = JSON.parse(await resp.Body.transformToString());
        } else {
            var dirBase = process.env.TRACKCOMMERCE_DIR || path.join(__dirname, "../../track-commerce");
            valor = JSON.parse(await fs.readFile(path.join(dirBase, "gold", ...chave.split("/")), "utf8"));
        }
        cacheLeitura.set(chaveCache, { valor: valor, expiraEm: Date.now() + TTL_CACHE_MS });
        return valor;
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

async function montarSeries7Dias(prefixoGold, dataRef, opcoes) {
    var base = dataRef ? new Date(`${dataRef}T12:00:00Z`) : new Date();
    var datas = Array.from({ length: 7 }, (_, i) => {
        var d = new Date(base);
        d.setUTCDate(base.getUTCDate() - (6 - i));
        return d.toISOString().slice(0, 10);
    });
    var docs = await Promise.all(datas.map((d) => lerJsonGold(`${prefixoGold}/historico/${d}.json`, opcoes).catch(() => null)));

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
    var limites = {
        armazenamento: { moderado: 70, critico: 80 },
        leitura_mb_s: { moderado: 50, critico: 100 },
        escrita_mb_s: { moderado: 50, critico: 100 },
        latencia_ms: { moderado: 20, critico: 50 },
        iops_total: { moderado: 500, critico: 1000 },
        iowait_pct: { moderado: 7, critico: 15 },
        swap_out_mb_s: { moderado: 1, critico: 5 }
    };
    var mapa = {
        "Armazenamento": "armazenamento",
        "Leitura de Disco": "leitura_mb_s",
        "Escrita de Disco": "escrita_mb_s",
        "Disco - Latencia": "latencia_ms",
        "Disco - IOPS": "iops_total",
        "CPU - IOwait": "iowait_pct",
        "Swap - Paginacao": "swap_out_mb_s"
    };
    (linhas || []).forEach((r) => {
        if (mapa[r.componente]) limites[mapa[r.componente]] = { moderado: Number(r.alerta_moderado), critico: Number(r.alerta_critico) };
    });
    return limites;
}

async function obterDadosDisco(req, res) {
    var idNorm = normalizarId(req.query.identificador);
    var periodo = String(req.query.periodo || "1h").toLowerCase();
    var forcarAtualizacao = req.query && (req.query.atualizar === "1" || req.query.atualizar === "true");
    if (!idNorm || idNorm.length > 255) return res.status(400).json({ erro: "Informe um identificador de instância válido." });
    if (!["1h", "6h", "24h", "7d"].includes(periodo)) return res.status(400).json({ erro: "Período inválido. Use 1h, 6h, 24h ou 7d." });

    try {
        var [inst] = await agenteModel.buscarInstanciaComEmpresaPorIdentificador(idNorm);
        if (!inst) return res.status(404).json({ erro: "Instância não encontrada." });

        var prefixoGold = `${nomeSeguro(inst.id_empresa)}/${nomeSeguro(idNorm)}`;
        var [dash, limitesSql] = await Promise.all([
            lerJsonGold(`${prefixoGold}/dashboard.json`, { forcarAtualizacao: forcarAtualizacao }),
            dashboardDiscoModel.buscarLimitesDisco(inst.id_instancia)
        ]);
        if (!dash) return res.status(404).json({ erro: "Métricas Gold ainda não geradas para esta instância." });

        var janelas = dash.janelas_15m?.historico_15m || [];
        var series = periodo === "7d"
            ? await montarSeries7Dias(prefixoGold, dash.maquina?.data_referencia, { forcarAtualizacao: forcarAtualizacao })
            : extrairSeries(janelas.slice(-JANELAS_POR_PERIODO[periodo]), (ts) => String(ts || "").slice(11, 16), "Agora");

        return res.status(200).json({
            instancia: { id_instancia: inst.id_instancia, id_empresa: inst.id_empresa, empresa: inst.empresa, nome: inst.nome, identificador: inst.identificador },
            periodo,
            limites: mapearLimites(limitesSql),
            maquina: dash.maquina || {},
            disco: dash.disco || {},
            iowait_pct: dash.cpu?.atual?.modos_percent?.iowait ?? null,
            swap: { sin_mb_s: dash.swap?.atual?.sin_mb_s ?? null, sout_mb_s: dash.swap?.atual?.sout_mb_s ?? null },
            series
        });
    } catch (erro) {
        console.error("Erro ao consultar dados de disco:", erro);
        return res.status(500).json({ erro: "Erro ao buscar métricas de disco." });
    }
}

module.exports = { obterDadosDisco };
