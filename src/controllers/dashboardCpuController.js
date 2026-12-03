var fs = require("fs/promises");
var path = require("path");
var S3Client = null;
var GetObjectCommand = null;
try {
    var awsS3 = require("@aws-sdk/client-s3");
    S3Client = awsS3.S3Client;
    GetObjectCommand = awsS3.GetObjectCommand;
} catch (_erroSdk) {
    console.warn("[dashboardCpuController] @aws-sdk/client-s3 não instalado. Usando fallback local se disponível.");
}
var agenteModel = require("../models/agenteModel");
var dashboardCpuModel = require("../models/dashboardCpuModel");

var TTL_CACHE_MS = 30 * 1000;
var cacheLeitura = new Map();
var clienteS3Cache = null;

var PERIODOS_MS = {
    "1h": 60 * 60 * 1000,
    "6h": 6 * 60 * 60 * 1000,
    "24h": 24 * 60 * 60 * 1000
};
var PERIODOS_VALIDOS = ["1h", "6h", "24h", "7d"];
var JANELAS_15M_POR_PERIODO = { "1h": 4, "6h": 24, "24h": 96 };

var normalizarId = (v) => (typeof v === "string" ? v.trim().toLowerCase().replace(/[-_]/g, "") : "");
var nomeSeguro = (v) => String(v || "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120);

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

function montarChaveGold(chaveRelativa) {
    var prefixo = (process.env.AWS_GOLD_PREFIX || process.env.GOLD_PREFIX || "")
        .trim()
        .replace(/^\/+|\/+$/g, "");
    return prefixo ? `${prefixo}/${chaveRelativa}` : chaveRelativa;
}

async function lerJsonGold(chaveRelativa, opcoes) {
    var forcarAtualizacao = Boolean(opcoes && opcoes.forcarAtualizacao);
    var bucket = (process.env.AWS_BUCKET_GOLD || process.env.AWS_BUCKET || "").trim();
    var chaveS3 = montarChaveGold(chaveRelativa);
    var chaveCache = `${bucket || "local"}:${chaveS3}`;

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
            var resp = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: chaveS3 }));
            valor = JSON.parse(await resp.Body.transformToString());
        } else {
            var dirBase = process.env.TRACKCOMMERCE_DIR || path.join(__dirname, "../../track-commerce");
            valor = JSON.parse(await fs.readFile(path.join(dirBase, "gold", ...chaveRelativa.split("/")), "utf8"));
        }
        cacheLeitura.set(chaveCache, { valor: valor, expiraEm: Date.now() + TTL_CACHE_MS });
        return valor;
    } catch (erro) {
        if (erro.code === "ENOENT" || erro.name === "NoSuchKey" || erro.$metadata?.httpStatusCode === 404) return null;
        throw erro;
    }
}

function parseTimestampMs(valor) {
    if (!valor) return NaN;
    var iso = String(valor).trim().replace(" ", "T");
    return Date.parse(iso);
}

function mapearLimites(linhas) {
    var limites = { moderado: 70, critico: 85 };
    if (Array.isArray(linhas) && linhas.length > 0) {
        var row = linhas[0];
        if (Number.isFinite(Number(row.alerta_moderado))) limites.moderado = Number(row.alerta_moderado);
        if (Number.isFinite(Number(row.alerta_critico))) limites.critico = Number(row.alerta_critico);
    }
    return limites;
}

function calcularTempoAcimaLimiteMin(historicoCpu, limiteCritico) {
    if (!Array.isArray(historicoCpu) || historicoCpu.length === 0) return 0;
    var limiteGapMs = 3 * 60 * 1000;
    var ultimoPonto = historicoCpu[historicoCpu.length - 1];
    var ultimoUso = Number(ultimoPonto && ultimoPonto.cpu_percent);
    var ultimoTs = parseTimestampMs(ultimoPonto && ultimoPonto.timestamp);

    if (!Number.isFinite(ultimoUso) || !Number.isFinite(ultimoTs) || ultimoUso < limiteCritico) {
        return 0;
    }

    var inicioTrechoTs = ultimoTs;
    var anteriorTs = ultimoTs;

    for (var i = historicoCpu.length - 2; i >= 0; i--) {
        var ponto = historicoCpu[i];
        var ts = parseTimestampMs(ponto && ponto.timestamp);
        var uso = Number(ponto && ponto.cpu_percent);
        if (!Number.isFinite(ts) || !Number.isFinite(uso)) break;
        if ((anteriorTs - ts) > limiteGapMs) break;
        if (uso < limiteCritico) break;
        inicioTrechoTs = ts;
        anteriorTs = ts;
    }

    return Math.max(0, Math.round((ultimoTs - inicioTrechoTs) / 60000));
}

function reamostrarPontos(lista, maxPontos) {
    if (!Array.isArray(lista) || lista.length <= maxPontos) return lista || [];
    var passo = Math.ceil(lista.length / maxPontos);
    var saida = [];
    for (var i = 0; i < lista.length; i += passo) {
        saida.push(lista[i]);
    }
    var ultimo = lista[lista.length - 1];
    if (saida[saida.length - 1] !== ultimo) {
        saida.push(ultimo);
    }
    return saida;
}

function mediaNumerica(lista, col) {
    var nums = lista
        .map((r) => (r[col] == null || r[col] === "" ? NaN : Number(r[col])))
        .filter(Number.isFinite);
    if (!nums.length) return null;
    return Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2));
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
        var hist = doc && doc.cpu && doc.cpu.historico;
        if (!Array.isArray(hist) || !hist.length) return acc;
        acc.push({
            timestamp: datas[i],
            cpu_percent: mediaNumerica(hist, "cpu_percent"),
            cpu_fila: mediaNumerica(hist, "cpu_fila")
        });
        return acc;
    }, []);

    var labels = dias.map((r) => `${r.timestamp.slice(8, 10)}/${r.timestamp.slice(5, 7)}`);
    if (labels.length > 0) labels[labels.length - 1] = "Hoje";

    return {
        labels: labels,
        timestamps: dias.map((r) => r.timestamp),
        cpu_percent: dias.map((r) => r.cpu_percent),
        cpu_fila: dias.map((r) => r.cpu_fila)
    };
}

function montarSeriesCpu(periodo, histDoc, dashDoc) {
    var histBruto = Array.isArray(histDoc && histDoc.cpu && histDoc.cpu.historico) ? histDoc.cpu.historico : [];
    var janelas15m = Array.isArray(dashDoc && dashDoc.janelas_15m && dashDoc.janelas_15m.historico_15m)
        ? dashDoc.janelas_15m.historico_15m
        : [];

    var origem;
    if (periodo !== "24h" && histBruto.length > 0) {
        var ultimoTs = parseTimestampMs(histBruto[histBruto.length - 1].timestamp);
        var corteTs = Number.isFinite(ultimoTs) ? ultimoTs - PERIODOS_MS[periodo] : -Infinity;
        var filtrados = histBruto.filter((p) => {
            var t = parseTimestampMs(p && p.timestamp);
            return Number.isFinite(t) && t >= corteTs;
        });
        origem = reamostrarPontos(filtrados.length ? filtrados : histBruto.slice(-60), 90);
    } else {
        origem = janelas15m.slice(-(JANELAS_15M_POR_PERIODO[periodo] || 96));
    }

    var timestamps = origem.map((r) => (r && r.timestamp) || null);
    var labels = timestamps.map((ts) => (ts ? String(ts).slice(11, 16) : ""));
    if (labels.length > 0) {
        labels[labels.length - 1] = "Agora";
    }

    return {
        labels: labels,
        timestamps: timestamps,
        cpu_percent: origem.map((r) => (r && r.cpu_percent != null ? Number(r.cpu_percent) : null)),
        cpu_fila: origem.map((r) => (r && r.cpu_fila != null ? Number(r.cpu_fila) : null))
    };
}

function normalizarProcessosCpu(processosBrutos, nucleosLogicos) {
    if (!Array.isArray(processosBrutos)) return [];
    var nucleos = Number(nucleosLogicos);
    return processosBrutos
        .map((p) => {
            if (!p || typeof p !== "object") return null;
            var cpuBruto = p.cpu_percent != null ? Number(p.cpu_percent) : Number(p.cpu);
            var precisaNormalizar = Number.isFinite(cpuBruto) && cpuBruto > 100 && Number.isFinite(nucleos) && nucleos > 1;
            var cpuPct = Number.isFinite(cpuBruto)
                ? Number((precisaNormalizar ? cpuBruto / nucleos : cpuBruto).toFixed(1))
                : 0;
            var hist = Array.isArray(p.historico)
                ? p.historico.map((pt) => {
                    var v = Number(pt && pt.cpu_percent);
                    var val = Number.isFinite(v)
                        ? Number((precisaNormalizar && v > 100 ? v / nucleos : v).toFixed(1))
                        : null;
                    return { timestamp: pt && pt.timestamp ? pt.timestamp : null, cpu_percent: val };
                })
                : [];
            return {
                pid: p.pid,
                nome: p.nome || p.processo || "desconhecido",
                usuario: p.usuario || null,
                inicio: p.inicio || null,
                cpu_percent: cpuPct,
                delta_10m_pp: p.delta_10m_pp != null && Number.isFinite(Number(p.delta_10m_pp))
                    ? Number(p.delta_10m_pp)
                    : null,
                memory_percent: p.memory_percent != null ? Number(p.memory_percent) : (p.ram_percent != null ? Number(p.ram_percent) : 0),
                ram_mb: p.ram_mb != null ? Number(p.ram_mb) : null,
                historico: hist
            };
        })
        .filter(Boolean);
}

async function obterDadosCpu(req, res) {
    var idNorm = normalizarId(req.query.identificador);
    var periodo = String(req.query.periodo || "1h").toLowerCase();
    var forcarAtualizacao = Boolean(req.query && (req.query.atualizar === "1" || req.query.atualizar === "true"));

    if (!idNorm || idNorm.length > 255) {
        return res.status(400).json({ erro: "Informe um identificador de instância válido." });
    }
    if (!PERIODOS_VALIDOS.includes(periodo)) {
        return res.status(400).json({ erro: "Período inválido. Use 1h, 6h, 24h ou 7d." });
    }

    try {
        var [inst] = await agenteModel.buscarInstanciaComEmpresaPorIdentificador(idNorm);
        if (!inst) {
            return res.status(404).json({ erro: "Instância não encontrada." });
        }

        var prefixoGold = `${nomeSeguro(inst.id_empresa)}/${nomeSeguro(idNorm)}`;
        var [dash, limitesSql] = await Promise.all([
            lerJsonGold(`${prefixoGold}/dashboard.json`, { forcarAtualizacao: forcarAtualizacao }),
            dashboardCpuModel.buscarLimitesCpu(inst.id_instancia)
        ]);
        if (!dash) {
            return res.status(404).json({ erro: "Métricas Gold ainda não geradas para esta instância." });
        }

        var dataRef = (dash.maquina && dash.maquina.data_referencia)
            || String((dash.maquina && dash.maquina.ultimo_registro) || "").slice(0, 10);
        var histDoc = /^\d{4}-\d{2}-\d{2}$/.test(dataRef)
            ? await lerJsonGold(`${prefixoGold}/historico/${dataRef}.json`, { forcarAtualizacao: forcarAtualizacao }).catch(() => null)
            : null;

        var limites = mapearLimites(limitesSql);
        var ultimoRegTs = parseTimestampMs(dash.maquina && dash.maquina.ultimo_registro);
        var idadeSegundos = Number.isFinite(ultimoRegTs) ? Math.max(0, Math.round((Date.now() - ultimoRegTs) / 1000)) : null;
        var maxMinutosSemDado = Number(process.env.TELEMETRIA_MAX_MINUTOS) || 9;
        var desatualizado = idadeSegundos !== null && idadeSegundos > maxMinutosSemDado * 60;

        var histCpu = Array.isArray(histDoc && histDoc.cpu && histDoc.cpu.historico) ? histDoc.cpu.historico : [];
        var tempoAcimaLimiteMin = calcularTempoAcimaLimiteMin(histCpu, limites.critico);

        var cpuAtual = (dash.cpu && dash.cpu.atual) || {};
        var processosTop5 = normalizarProcessosCpu(
            dash.cpu && dash.cpu.processos_top5,
            cpuAtual.nucleos_logicos
        );

        var series = periodo === "7d"
            ? await montarSeries7Dias(prefixoGold, dataRef, { forcarAtualizacao: forcarAtualizacao })
            : montarSeriesCpu(periodo, histDoc, dash);

        return res.status(200).json({
            instancia: {
                id_instancia: inst.id_instancia,
                id_empresa: inst.id_empresa,
                empresa: inst.empresa,
                nome: inst.nome,
                identificador: inst.identificador
            },
            periodo: periodo,
            limites: limites,
            maquina: dash.maquina || {},
            cpu: {
                atual: cpuAtual,
                resumo: (dash.cpu && dash.cpu.resumo) || {},
                processos_top5: processosTop5
            },
            operacional: {
                idade_amostra_segundos: idadeSegundos,
                desatualizado: desatualizado,
                tempo_acima_limite_min: tempoAcimaLimiteMin
            },
            series: series
        });
    } catch (erro) {
        console.error("Erro ao consultar dados de CPU:", erro);
        return res.status(500).json({ erro: "Erro ao buscar métricas de CPU." });
    }
}

module.exports = { obterDadosCpu };
