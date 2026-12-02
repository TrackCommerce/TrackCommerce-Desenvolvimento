var fs = require("fs/promises");
var path = require("path");
var S3Client = null;
var GetObjectCommand = null;

try {
    var awsS3 = require("@aws-sdk/client-s3");
    S3Client = awsS3.S3Client;
    GetObjectCommand = awsS3.GetObjectCommand;
} catch (_erroSdk) {
    console.warn("[dashboardRedeController] @aws-sdk/client-s3 indisponível. Usando leitura local se disponível.");
}

var dashboardRedeModel = require("../models/dashboardRedeModel");

var TTL_CACHE_MS = 30 * 1000;
var cacheGoldRam = new Map();
var clienteS3Cache = null;

var PERIODOS_VALIDOS = ["1h", "6h", "24h", "7d"];
var JANELAS_POR_PERIODO = { "1h": 4, "6h": 24, "24h": 96 };

var SERIES_REDE = [
    ["perda_local_pacotes", "rede_perda_pacotes_local", "soma"],
    ["perda_externa_pacotes", "globalping_perda_pacotes", "media"],
    ["latencia_externa_ms", "globalping_latencia_ms", "media"],
    ["conexoes_established_pct", "rede_established_pct", "media"],
    ["volume_download_mb_m", "rede_download_mb_m", "media"],
    ["volume_upload_mb_m", "rede_upload_mb_m", "media"],
    ["pacotes_download_mil_m", "rede_download_mil_pacotes_m", "media"],
    ["pacotes_upload_mil_m", "rede_upload_mil_pacotes_m", "media"]
];

function normalizarId(valor) {
    return typeof valor === "string" ? valor.trim().toLowerCase().replace(/[-_]/g, "") : "";
}

function nomeSeguro(valor) {
    return String(valor || "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120);
}

function normalizarTextoComparacao(valor) {
    return String(valor || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .trim()
        .toLowerCase();
}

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

function obterBucketGold() {
    return (process.env.AWS_BUCKET_GOLD || process.env.AWS_BUCKET || "").trim();
}

async function lerJsonGoldEmRam(chave, { forcarAtualizacao = false } = {}) {
    var agora = Date.now();
    var emCache = cacheGoldRam.get(chave);
    if (!forcarAtualizacao && emCache && (agora - emCache.ts) < TTL_CACHE_MS) {
        return emCache.resultado;
    }

    var bucket = obterBucketGold();
    var resultado;

    try {
        if (bucket) {
            var s3 = obterClienteS3();
            if (!s3) {
                throw new Error("Cliente S3 indisponível no servidor.");
            }
            var resp = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: chave }));
            var texto = await resp.Body.transformToString();
            resultado = { ok: true, dados: JSON.parse(texto), origem: "s3", erro: null };
        } else {
            var dirBase = process.env.TRACKCOMMERCE_DIR || path.join(__dirname, "../../track-commerce");
            var caminhoLocal = path.join(dirBase, "gold", ...chave.split("/"));
            var conteudo = await fs.readFile(caminhoLocal, "utf8");
            resultado = { ok: true, dados: JSON.parse(conteudo), origem: "local", erro: null };
        }
    } catch (erro) {
        var naoEncontrado = erro.code === "ENOENT"
            || erro.name === "NoSuchKey"
            || (erro.$metadata && erro.$metadata.httpStatusCode === 404);
        if (naoEncontrado) {
            resultado = {
                ok: false,
                dados: null,
                origem: bucket ? "s3" : "local",
                naoEncontrado: true,
                erro: "Arquivo Gold ainda não encontrado para esta instância."
            };
        } else {
            resultado = {
                ok: false,
                dados: null,
                origem: "erro",
                naoEncontrado: false,
                erro: "Falha ao consultar o Bucket Gold no S3."
            };
        }
    }

    cacheGoldRam.set(chave, { ts: agora, resultado: resultado });
    return resultado;
}

function agregarColuna(lista, col, modo) {
    var nums = lista
        .map(function (reg) {
            var v = reg && reg[col];
            return v === null || v === undefined || v === "" ? NaN : Number(v);
        })
        .filter(Number.isFinite);

    if (!nums.length) return null;
    if (modo === "soma") {
        return Math.round(nums.reduce(function (a, b) { return a + b; }, 0));
    }
    var media = nums.reduce(function (a, b) { return a + b; }, 0) / nums.length;
    return Number(media.toFixed(2));
}

function extrairSeries(lista, formatarLabel, ultimoLabel) {
    var labels = lista.map(function (r) { return formatarLabel(r.timestamp); });
    if (labels.length) {
        labels[labels.length - 1] = ultimoLabel;
    }

    var saida = {
        labels: labels,
        timestamps: lista.map(function (r) { return r.timestamp ?? null; })
    };

    SERIES_REDE.forEach(function (item) {
        var dst = item[0];
        var src = item[1];
        saida[dst] = lista.map(function (r) {
            var v = r && r[src];
            return v === null || v === undefined || v === "" ? null : Number(v);
        });
    });

    return saida;
}

async function montarSeries7Dias(prefixoGold, dataRef, opcoes) {
    var base = dataRef ? new Date(`${dataRef}T12:00:00Z`) : new Date();
    if (Number.isNaN(base.getTime())) {
        base = new Date();
    }

    var datas = Array.from({ length: 7 }, function (_, idx) {
        var d = new Date(base);
        d.setUTCDate(base.getUTCDate() - (6 - idx));
        return d.toISOString().slice(0, 10);
    });

    var leituras = await Promise.all(
        datas.map(function (dia) {
            return lerJsonGoldEmRam(`${prefixoGold}/historico/${dia}.json`, opcoes);
        })
    );

    var dias = leituras.reduce(function (acc, leitura, idx) {
        var hist = leitura && leitura.ok && leitura.dados && leitura.dados.rede && leitura.dados.rede.historico;
        if (!Array.isArray(hist) || !hist.length) return acc;

        var registro = { timestamp: datas[idx] };
        SERIES_REDE.forEach(function (item) {
            var src = item[1];
            var modo = item[2];
            registro[src] = agregarColuna(hist, src, modo);
        });
        acc.push(registro);
        return acc;
    }, []);

    return extrairSeries(
        dias,
        function (dataStr) { return `${dataStr.slice(8, 10)}/${dataStr.slice(5, 7)}`; },
        "Hoje"
    );
}

function identificarChaveLimiteRede(linhaSql) {
    var nomeNorm = normalizarTextoComparacao(linhaSql.componente);
    var metricaNorm = normalizarTextoComparacao(linhaSql.metrica);
    var mapa = dashboardRedeModel.MAPA_COMPONENTES_REDE_BD;
    var chaves = Object.keys(mapa);

    // 1. Correspondência exata por nome cadastrado no mapa
    for (var i = 0; i < chaves.length; i++) {
        var chave = chaves[i];
        var cfg = mapa[chave];
        if (cfg.nomes.some(function (n) { return normalizarTextoComparacao(n) === nomeNorm; })) {
            return chave;
        }
    }

    // 2. Correspondência por métrica (ex.: c.nome = 'Rede' e c.metrica = 'Latencia' / 'Download' / 'Upload')
    for (var j = 0; j < chaves.length; j++) {
        var chaveMet = chaves[j];
        var cfgMet = mapa[chaveMet];
        if (metricaNorm && cfgMet.metricas.some(function (m) { return metricaNorm.includes(normalizarTextoComparacao(m)); })) {
            return chaveMet;
        }
    }

    return null;
}

function mapearLimitesRede(linhasSql) {
    var mapa = dashboardRedeModel.MAPA_COMPONENTES_REDE_BD;
    var limites = {};

    Object.keys(mapa).forEach(function (chave) {
        limites[chave] = {
            configurado: false,
            componente: null,
            metrica: null,
            atencao: null,
            critico: null,
            unidade: mapa[chave].unidadePadrao,
            operador: mapa[chave].operadorPadrao,
            personalizado: false
        };
    });

    (linhasSql || []).forEach(function (linha) {
        var chave = identificarChaveLimiteRede(linha);
        if (!chave) return;

        var atencao = Number(linha.alerta_moderado);
        var critico = Number(linha.alerta_critico);
        if (!Number.isFinite(atencao) || !Number.isFinite(critico)) return;

        var operador = critico < atencao ? "<=" : ">=";
        limites[chave] = {
            configurado: true,
            id_componente: linha.id_componente,
            componente: linha.componente,
            metrica: linha.metrica || null,
            atencao: atencao,
            critico: critico,
            unidade: linha.unidade_medida || mapa[chave].unidadePadrao,
            operador: operador,
            personalizado: Boolean(linha.personalizado)
        };
    });

    return limites;
}

function avaliarNivelValor(valor, limite) {
    if (!limite || !limite.configurado) return "estavel";
    var num = Number(valor);
    if (!Number.isFinite(num)) return "estavel";

    if (limite.operador === "<=") {
        if (num <= limite.critico) return "critico";
        if (num <= limite.atencao) return "atencao";
        return "estavel";
    }
    if (num >= limite.critico) return "critico";
    if (num >= limite.atencao) return "atencao";
    return "estavel";
}

function calcularStatusServidorRede(redeAtual, globalping, limites) {
    var niveis = [];

    if (redeAtual) {
        niveis.push(avaliarNivelValor(redeAtual.perda_pacotes_local, limites.perdaPacotesInterna));
        niveis.push(avaliarNivelValor(redeAtual.conexoes && redeAtual.conexoes.established_pct, limites.conexoesEstablished));
        niveis.push(avaliarNivelValor(redeAtual.pacotes_download_mil_m, limites.pacotesDownload));
        niveis.push(avaliarNivelValor(redeAtual.pacotes_upload_mil_m, limites.pacotesUpload));

        var downVal = redeAtual.volume_download_mb_m;
        if (limites.volumeDownload && limites.volumeDownload.configurado && /mbps/i.test(limites.volumeDownload.unidade || "")) {
            downVal = Number.isFinite(Number(redeAtual.download_bytes_s))
                ? (Number(redeAtual.download_bytes_s) * 8) / 1000000
                : (Number.isFinite(Number(downVal)) ? (Number(downVal) * 8) / 60 : null);
        }
        niveis.push(avaliarNivelValor(downVal, limites.volumeDownload));

        var upVal = redeAtual.volume_upload_mb_m;
        if (limites.volumeUpload && limites.volumeUpload.configurado && /mbps/i.test(limites.volumeUpload.unidade || "")) {
            upVal = Number.isFinite(Number(redeAtual.upload_bytes_s))
                ? (Number(redeAtual.upload_bytes_s) * 8) / 1000000
                : (Number.isFinite(Number(upVal)) ? (Number(upVal) * 8) / 60 : null);
        }
        niveis.push(avaliarNivelValor(upVal, limites.volumeUpload));
    }

    if (globalping) {
        niveis.push(avaliarNivelValor(globalping.latencia_externa_ms, limites.pingRotaExterna));
        niveis.push(avaliarNivelValor(globalping.perda_externa_pacotes, limites.perdaPacotesExterna));
    }

    if (niveis.includes("critico")) return "critico";
    if (niveis.includes("atencao")) return "atencao";
    return "estavel";
}

async function obterDadosRede(req, res) {
    var idNorm = normalizarId(req.query && req.query.identificador);
    var idEmpresaQuery = Number(req.query && req.query.idEmpresa);
    var periodo = String((req.query && req.query.periodo) || "1h").toLowerCase();
    var forcarAtualizacao = req.query && (req.query.atualizar === "1" || req.query.atualizar === "true");

    if (!PERIODOS_VALIDOS.includes(periodo)) {
        return res.status(400).json({ erro: "Período inválido. Use 1h, 6h, 24h ou 7d." });
    }

    if (!idNorm && (!Number.isInteger(idEmpresaQuery) || idEmpresaQuery <= 0)) {
        return res.status(400).json({ erro: "Nenhuma instância selecionada. Selecione um servidor no Painel." });
    }

    if (idNorm.length > 255) {
        return res.status(400).json({ erro: "Identificador de instância inválido." });
    }

    var instancia = null;
    try {
        var linhasInst = idNorm
            ? await dashboardRedeModel.buscarInstanciaPorIdentificador(idNorm)
            : await dashboardRedeModel.buscarPrimeiraInstanciaAtivaEmpresa(idEmpresaQuery);
        instancia = linhasInst && linhasInst[0] ? linhasInst[0] : null;
    } catch (erroBd) {
        console.error("[dashboardRedeController] Erro ao buscar instância no MySQL:", erroBd.message || erroBd);
        return res.status(503).json({
            erro: "Não foi possível consultar a instância no banco de dados.",
            fontes: { banco: false, gold: false }
        });
    }

    if (!instancia) {
        return res.status(404).json({
            erro: "Instância não encontrada no banco de dados.",
            fontes: { banco: true, gold: false }
        });
    }

    var idCanonico = normalizarId(instancia.identificador);
    var prefixoGold = `${nomeSeguro(instancia.id_empresa)}/${nomeSeguro(idCanonico)}`;

    var limites = mapearLimitesRede([]);
    var limitesOk = true;
    var erroLimites = null;

    var [resLimites, leituraDash] = await Promise.all([
        dashboardRedeModel.buscarLimitesRede(instancia.id_instancia)
            .then(function (linhas) { return { ok: true, linhas: linhas }; })
            .catch(function (erroLim) {
                console.error("[dashboardRedeController] Erro ao consultar limites de rede:", erroLim.message || erroLim);
                return { ok: false, linhas: [], erro: "Não foi possível carregar os limites de alerta do banco de dados." };
            }),
        lerJsonGoldEmRam(`${prefixoGold}/dashboard.json`, { forcarAtualizacao: forcarAtualizacao })
    ]);

    if (resLimites.ok) {
        limites = mapearLimitesRede(resLimites.linhas);
    } else {
        limitesOk = false;
        erroLimites = resLimites.erro;
    }

    var instanciaPayload = {
        id_instancia: instancia.id_instancia,
        id_empresa: instancia.id_empresa,
        empresa: instancia.empresa,
        nome: instancia.nome,
        descricao: instancia.descricao || null,
        identificador: instancia.identificador,
        ativo: Number(instancia.ativo) === 1
    };

    if (!leituraDash.ok || !leituraDash.dados) {
        var msgGold = leituraDash.naoEncontrado
            ? "Métricas Gold ainda não foram geradas no S3 para esta instância."
            : (leituraDash.erro || "Falha ao ler métricas de rede no Bucket Gold.");

        return res.status(200).json({
            instancia: instanciaPayload,
            periodo: periodo,
            atualizadoEm: new Date().toISOString(),
            statusServidor: "estavel",
            fontes: {
                banco: true,
                limites: limitesOk,
                gold: false,
                origemGold: leituraDash.origem || "erro"
            },
            erroLimites: erroLimites,
            limites: limites,
            maquina: null,
            blocos: {
                perdaPacotes: { ok: false, dados: null, erro: msgGold },
                conexoes: { ok: false, dados: null, erro: msgGold },
                trafego: { ok: false, dados: null, erro: msgGold },
                globalping: { ok: false, dados: null, erro: msgGold }
            },
            series: {
                ok: false,
                erro: msgGold,
                periodo: periodo,
                labels: [],
                timestamps: []
            }
        });
    }

    var dash = leituraDash.dados;
    var redeGold = dash.rede || {};
    var redeAtual = redeGold.atual || null;
    var globalpingGold = redeGold.globalping || null;
    var tendenciasGold = redeGold.tendencias || {};

    var seriesDados = null;
    var seriesOk = true;
    var seriesErro = null;

    try {
        if (periodo === "7d") {
            seriesDados = await montarSeries7Dias(prefixoGold, dash.maquina && dash.maquina.data_referencia, {
                forcarAtualizacao: forcarAtualizacao
            });
            if (!seriesDados.labels.length) {
                seriesOk = false;
                seriesErro = "Sem histórico diário disponível para os últimos 7 dias no Bucket Gold.";
            }
        } else {
            var janelasRede = redeGold.janelas_15m && Array.isArray(redeGold.janelas_15m.historico_15m)
                ? redeGold.janelas_15m.historico_15m
                : null;
            var janelasGeral = dash.janelas_15m && Array.isArray(dash.janelas_15m.historico_15m)
                ? dash.janelas_15m.historico_15m
                : [];
            var janelasBase = (janelasRede && janelasRede.length) ? janelasRede : janelasGeral;
            var recorte = janelasBase.slice(-JANELAS_POR_PERIODO[periodo]);

            seriesDados = extrairSeries(
                recorte,
                function (ts) { return String(ts || "").slice(11, 16); },
                "Agora"
            );

            if (!seriesDados.labels.length) {
                seriesOk = false;
                seriesErro = "Sem janelas temporais de rede disponíveis no Bucket Gold para este período.";
            }
        }
    } catch (erroSeries) {
        console.error("[dashboardRedeController] Erro ao montar séries temporais:", erroSeries.message || erroSeries);
        seriesOk = false;
        seriesErro = "Erro ao processar a série temporal no Bucket Gold.";
        seriesDados = { labels: [], timestamps: [] };
    }

    var temRedeAtual = Boolean(redeAtual);
    var temGlobalping = Boolean(globalpingGold && (
        globalpingGold.latencia_externa_ms !== null && globalpingGold.latencia_externa_ms !== undefined
        || globalpingGold.perda_externa_pacotes !== null && globalpingGold.perda_externa_pacotes !== undefined
        || globalpingGold.perda_externa_pct !== null && globalpingGold.perda_externa_pct !== undefined
    ));

    var statusServidor = calcularStatusServidorRede(redeAtual, temGlobalping ? globalpingGold : null, limites);

    return res.status(200).json({
        instancia: instanciaPayload,
        periodo: periodo,
        atualizadoEm: new Date().toISOString(),
        statusServidor: statusServidor,
        fontes: {
            banco: true,
            limites: limitesOk,
            gold: true,
            origemGold: leituraDash.origem
        },
        erroLimites: erroLimites,
        limites: limites,
        maquina: dash.maquina || {},
        blocos: {
            perdaPacotes: temRedeAtual
                ? {
                    ok: true,
                    dados: {
                        perdaLocalPacotes: redeAtual.perda_pacotes_local ?? null,
                        perdaLocalPct: redeAtual.perda_pacotes_pct ?? null,
                        perdaExternaPacotes: temGlobalping ? (globalpingGold.perda_externa_pacotes ?? null) : null,
                        perdaExternaPct: temGlobalping ? (globalpingGold.perda_externa_pct ?? null) : null,
                        latenciaExternaMs: temGlobalping ? (globalpingGold.latencia_externa_ms ?? null) : null,
                        regiao: (globalpingGold && globalpingGold.regiao) || "BR",
                        tendenciaLocal: tendenciasGold.perda_local_pct || null,
                        tendenciaExterna: tendenciasGold.perda_externa_pct || null
                    },
                    erro: null
                }
                : { ok: false, dados: null, erro: "Métricas de perda de pacotes ausentes no Bucket Gold." },
            conexoes: (temRedeAtual && redeAtual.conexoes)
                ? {
                    ok: true,
                    dados: {
                        established: redeAtual.conexoes.established ?? null,
                        timeWait: redeAtual.conexoes.time_wait ?? null,
                        closeWait: redeAtual.conexoes.close_wait ?? null,
                        total: redeAtual.conexoes.total ?? null,
                        establishedPct: redeAtual.conexoes.established_pct ?? null,
                        timeWaitPct: redeAtual.conexoes.time_wait_pct ?? null,
                        closeWaitPct: redeAtual.conexoes.close_wait_pct ?? null,
                        tendenciaEstablished: tendenciasGold.conexoes_established_pct || null
                    },
                    erro: null
                }
                : { ok: false, dados: null, erro: "Métricas de conexões TCP ausentes no Bucket Gold." },
            trafego: temRedeAtual
                ? {
                    ok: true,
                    dados: {
                        volumeDownloadMbM: redeAtual.volume_download_mb_m ?? null,
                        volumeUploadMbM: redeAtual.volume_upload_mb_m ?? null,
                        pacotesDownloadMilM: redeAtual.pacotes_download_mil_m ?? null,
                        pacotesUploadMilM: redeAtual.pacotes_upload_mil_m ?? null,
                        downloadBytesS: redeAtual.download_bytes_s ?? null,
                        uploadBytesS: redeAtual.upload_bytes_s ?? null,
                        tendenciaVolumeDownload: tendenciasGold.volume_download_pct || null,
                        tendenciaVolumeUpload: tendenciasGold.volume_upload_pct || null,
                        tendenciaPacotesDownload: tendenciasGold.pacotes_download_pct || null,
                        tendenciaPacotesUpload: tendenciasGold.pacotes_upload_pct || null
                    },
                    erro: null
                }
                : { ok: false, dados: null, erro: "Métricas de tráfego de rede ausentes no Bucket Gold." },
            globalping: temGlobalping
                ? {
                    ok: true,
                    dados: {
                        regiao: globalpingGold.regiao || "BR",
                        targetHost: globalpingGold.target_host || null,
                        latenciaExternaMs: globalpingGold.latencia_externa_ms ?? null,
                        perdaExternaPacotes: globalpingGold.perda_externa_pacotes ?? null,
                        perdaExternaPct: globalpingGold.perda_externa_pct ?? null
                    },
                    erro: null
                }
                : { ok: false, dados: null, erro: "Leitura Globalping ainda não registrada no Bucket Gold." }
        },
        series: Object.assign({ ok: seriesOk, erro: seriesErro, periodo: periodo }, seriesDados)
    });
}

module.exports = {
    obterDadosRede,
    mapearLimitesRede,
    calcularStatusServidorRede
};
