var fs = require("fs/promises");
var path = require("path");
var S3Client = null;
var GetObjectCommand = null;
var ListObjectsV2Command = null;
try {
    var awsS3 = require("@aws-sdk/client-s3");
    S3Client = awsS3.S3Client;
    GetObjectCommand = awsS3.GetObjectCommand;
    ListObjectsV2Command = awsS3.ListObjectsV2Command;
} catch (_erroSdk) {
    console.warn("[alertasS3Service] @aws-sdk/client-s3 não instalado (rode 'npm install'). Usando fallback local se disponível.");
}

var TTL_CACHE_MS = 30 * 1000;
var cacheLeitura = new Map();
var clienteS3Cache = null;

var CATEGORIAS = [
    { chave: "cpu", nome: "Processamento (CPU)", corHex: "#ef4444" },
    { chave: "ram", nome: "Memória RAM", corHex: "#f59e0b" },
    { chave: "disco", nome: "Armazenamento (Disco)", corHex: "#3b82f6" },
    { chave: "rede", nome: "Rede / Latência", corHex: "#10b981" }
];

var MAPA_CATEGORIAS = CATEGORIAS.reduce(function (acc, item) {
    acc[item.chave] = item;
    return acc;
}, {});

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

function normalizarIdentificador(valor) {
    if (valor === null || valor === undefined) return "";
    return String(valor).trim().toLowerCase().replace(/[-_]/g, "");
}

function parseDataAlerta(texto) {
    if (!texto || typeof texto !== "string") return null;
    var limpo = texto.trim();
    var match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(limpo);
    if (match) {
        return new Date(
            Number(match[1]),
            Number(match[2]) - 1,
            Number(match[3]),
            Number(match[4]),
            Number(match[5]),
            Number(match[6] || 0)
        );
    }
    var iso = new Date(limpo);
    return Number.isNaN(iso.getTime()) ? null : iso;
}

function pad2(num) {
    return String(num).padStart(2, "0");
}

function formatarDataBR(data, incluirHora) {
    if (!(data instanceof Date) || Number.isNaN(data.getTime())) return "-";
    var dia = `${pad2(data.getDate())}/${pad2(data.getMonth() + 1)}/${data.getFullYear()}`;
    if (incluirHora === false) return dia;
    return `${dia} ${pad2(data.getHours())}:${pad2(data.getMinutes())}:${pad2(data.getSeconds())}`;
}

function formatarDuracao(minutos) {
    if (minutos === null || minutos === undefined || Number.isNaN(minutos)) return "-";
    var total = Math.max(0, Math.round(minutos));
    if (total < 1) return "< 1 min";
    if (total < 60) return `${total} min`;
    var horas = Math.floor(total / 60);
    var resto = total % 60;
    if (horas < 24) return resto > 0 ? `${horas}h ${resto}min` : `${horas}h`;
    var dias = Math.floor(horas / 24);
    var horasResto = horas % 24;
    return horasResto > 0 ? `${dias}d ${horasResto}h` : `${dias}d`;
}

function categorizarComponente(nomeComponente) {
    var txt = String(nomeComponente || "").trim().toLowerCase();
    if (!txt) return "cpu";
    if (txt === "instancia" || /downtime/.test(txt)) return "downtime";
    if (/disco|armazenamento|leitura|escrita|\bhd\b|\bssd\b|iops/.test(txt)) return "disco";
    if (/\bram\b|mem[oó]ria|swap/.test(txt)) return "ram";
    if (/cpu|processamento|\bload\b|iowait/.test(txt)) return "cpu";
    if (/rede|lat[eê]ncia|conex|download|upload|globalping|ping|pacote|established/.test(txt)) return "rede";
    return "cpu";
}

function mapearSeveridade(tipoAlerta) {
    var upper = String(tipoAlerta || "").toUpperCase();
    if (upper === "CRITICO" || upper === "CRÍTICO" || upper === "POSSIVEL_DOWNTIME") {
        return "Crítico";
    }
    return "Aviso";
}

function derivarTipoAlerta(componente, tipoAlerta) {
    var upper = String(tipoAlerta || "").toUpperCase();
    var comp = String(componente || "").toLowerCase();
    if (upper === "POSSIVEL_DOWNTIME") return "Possível indisponibilidade";
    if (/iowait/.test(comp)) return "Espera de I/O (CPU) elevada";
    if (/load/.test(comp)) return "Load Average elevado";
    if (/cpu|processamento/.test(comp)) return upper === "CRITICO" ? "Sobrecarga de CPU" : "Pico de uso de CPU";
    if (/swap.*pagina|pagina/.test(comp)) return "Paginação de Swap elevada";
    if (/swap/.test(comp)) return upper === "CRITICO" ? "Uso crítico de Swap" : "Uso elevado de Swap";
    if (/ram|mem[oó]ria/.test(comp)) return upper === "CRITICO" ? "Uso crítico de RAM" : "Uso elevado de RAM";
    if (/disco.*lat[eê]ncia|lat[eê]ncia.*disco/.test(comp)) return "Latência de disco elevada";
    if (/iops/.test(comp)) return "IOPS de disco elevado";
    if (/leitura/.test(comp)) return "I/O de leitura elevado";
    if (/escrita/.test(comp)) return "I/O de escrita elevado";
    if (/disco|armazenamento/.test(comp)) return "Espaço em disco elevado";
    if (/established/.test(comp)) return "Queda na taxa de conexões ESTABLISHED";
    if (/perda.*pacote.*extern/.test(comp)) return "Perda de pacotes externa";
    if (/perda.*pacote/.test(comp)) return "Perda de pacotes local";
    if (/pacote.*download/.test(comp)) return "Alto volume de pacotes de download";
    if (/pacote.*upload/.test(comp)) return "Alto volume de pacotes de upload";
    if (/download/.test(comp)) return "Alto tráfego de download";
    if (/upload/.test(comp)) return "Alto tráfego de upload";
    if (/ping|lat[eê]ncia/.test(comp)) return "Pico de latência";
    if (/rede/.test(comp)) return "Anomalia de rede";
    return componente || "Alerta de monitoramento";
}

/**
 * Distribui quantidades em exatamente 100 quadrados (Método dos Maiores Restos),
 * garantindo que a soma final seja rigorosamente 100 sem perda por arredondamento.
 */
function distribuir100Quadrados(itens) {
    var total = itens.reduce(function (soma, item) {
        return soma + Math.max(0, Number(item.valor) || 0);
    }, 0);

    if (total <= 0) {
        return itens.map(function (item) {
            return Object.assign({}, item, { percentual: 0, quadrados: 0 });
        });
    }

    var calculados = itens.map(function (item, idx) {
        var valor = Math.max(0, Number(item.valor) || 0);
        var exato = (valor / total) * 100;
        var base = Math.floor(exato);
        return {
            idx: idx,
            item: item,
            exato: exato,
            base: base,
            resto: exato - base
        };
    });

    var somaBases = calculados.reduce(function (s, c) { return s + c.base; }, 0);
    var faltam = 100 - somaBases;

    var ordenadosPorResto = calculados.slice().sort(function (a, b) {
        if (b.resto !== a.resto) return b.resto - a.resto;
        return b.exato - a.exato;
    });

    for (var i = 0; i < faltam && i < ordenadosPorResto.length; i++) {
        ordenadosPorResto[i].base += 1;
    }

    return calculados.map(function (c) {
        return Object.assign({}, c.item, {
            percentual: Number(c.exato.toFixed(1)),
            quadrados: c.base
        });
    });
}

function deduplicarLista(itens) {
    var vistos = new Set();
    var resultado = [];
    (itens || []).forEach(function (item) {
        var limpo = String(item || "").replace(/^\/+/, "").trim();
        if (limpo && !vistos.has(limpo)) {
            vistos.add(limpo);
            resultado.push(limpo);
        }
    });
    return resultado;
}

/**
 * Lê um JSON diretamente em memória RAM a partir do Bucket Gold (S3) sem gravar em disco,
 * retornando status detalhado para permitir tratamento isolado de erros por KPI.
 */
async function lerJsonDoS3OuLocalDetalhado(chavesS3, caminhoLocalOpcional, chaveCache, opcoes) {
    var opts = opcoes || {};
    var forcarAtualizacao = Boolean(opts.forcarAtualizacao);
    var agoraMs = Date.now();

    if (!forcarAtualizacao) {
        var emCache = cacheLeitura.get(chaveCache);
        if (emCache && (agoraMs - emCache.ts) < TTL_CACHE_MS) {
            return emCache.valor;
        }
    }

    var bucket = (process.env.AWS_BUCKET_GOLD || process.env.AWS_BUCKET || "").trim();
    var chavesUnicas = deduplicarLista(chavesS3);

    if (bucket) {
        if (!S3Client || !GetObjectCommand) {
            return {
                ok: false,
                dados: null,
                origem: "erro_sdk",
                erro: "Dependência @aws-sdk/client-s3 indisponível no servidor."
            };
        }

        var s3 = obterClienteS3();
        var ultimoErroS3 = null;

        for (var i = 0; i < chavesUnicas.length; i++) {
            var chave = chavesUnicas[i];
            try {
                var resp = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: chave }));
                var texto = await resp.Body.transformToString("utf-8");
                var json = JSON.parse(texto);
                var sucessoS3 = { ok: true, dados: json, origem: "s3", chave: chave, erro: null };
                cacheLeitura.set(chaveCache, { ts: agoraMs, valor: sucessoS3 });
                return sucessoS3;
            } catch (erro) {
                var nomeErro = erro && (erro.name || erro.Code || "");
                if (nomeErro === "NoSuchKey" || nomeErro === "NotFound") {
                    continue;
                }
                ultimoErroS3 = (erro && erro.message) || "Erro ao consultar o Bucket Gold.";
                console.warn(`[alertasS3Service] Falha S3 ao ler s3://${bucket}/${chave}:`, ultimoErroS3);
            }
        }

        if (ultimoErroS3) {
            return {
                ok: false,
                dados: null,
                origem: "erro_s3",
                erro: ultimoErroS3
            };
        }

        if (opts.permitirFallbackLocal && caminhoLocalOpcional) {
            try {
                var conteudoLocalS3 = await fs.readFile(caminhoLocalOpcional, "utf-8");
                var parsedLocalS3 = JSON.parse(conteudoLocalS3);
                var resLocalS3 = { ok: true, dados: parsedLocalS3, origem: "local", erro: null };
                cacheLeitura.set(chaveCache, { ts: agoraMs, valor: resLocalS3 });
                return resLocalS3;
            } catch (_erroLocalS3) {
                // Arquivo local ausente: mantém s3_vazio
            }
        }

        var vazioS3 = { ok: true, dados: null, origem: "s3_vazio", erro: null };
        cacheLeitura.set(chaveCache, { ts: agoraMs, valor: vazioS3 });
        return vazioS3;
    }

    if (caminhoLocalOpcional) {
        try {
            var conteudoLocal = await fs.readFile(caminhoLocalOpcional, "utf-8");
            var parsed = JSON.parse(conteudoLocal);
            var sucessoLocal = { ok: true, dados: parsed, origem: "local", erro: null };
            cacheLeitura.set(chaveCache, { ts: agoraMs, valor: sucessoLocal });
            return sucessoLocal;
        } catch (erroLocal) {
            if (erroLocal && erroLocal.code === "ENOENT") {
                return { ok: true, dados: null, origem: "local_vazio", erro: null };
            }
            return {
                ok: false,
                dados: null,
                origem: "erro_local",
                erro: (erroLocal && erroLocal.message) || "Erro ao ler arquivo JSON local."
            };
        }
    }

    return {
        ok: false,
        dados: null,
        origem: "sem_config_s3",
        erro: "Bucket Gold não configurado (AWS_BUCKET_GOLD/AWS_BUCKET)."
    };
}

async function lerJsonDoS3OuLocal(chavesS3, caminhoLocalOpcional, chaveCache) {
    var resultado = await lerJsonDoS3OuLocalDetalhado(chavesS3, caminhoLocalOpcional, chaveCache, {
        permitirFallbackLocal: true
    });
    return resultado.dados;
}

function obterPrefixoGoldConfigurado() {
    return (process.env.AWS_GOLD_PREFIX || process.env.GOLD_PREFIX || "")
        .trim()
        .replace(/^\/+|\/+$/g, "");
}

function montarChavesAlertas(idEmpresa) {
    var prefixo = obterPrefixoGoldConfigurado();
    var chaveCustom = (process.env.ALERTAS_S3_KEY || "").trim();
    var chaves = [];

    if (idEmpresa !== undefined && idEmpresa !== null && String(idEmpresa).trim() !== "") {
        var emp = String(idEmpresa).trim();
        if (chaveCustom) {
            chaves.push(chaveCustom.replace(/\{empresa\}/g, emp));
        }
        if (prefixo) {
            chaves.push(`${prefixo}/${emp}/alertas.json`);
        }
        chaves.push(`${emp}/alertas.json`);
        if (prefixo !== "track-commerce/gold") {
            chaves.push(`track-commerce/gold/${emp}/alertas.json`);
        }
        return deduplicarLista(chaves);
    }

    if (chaveCustom) {
        chaves.push(chaveCustom);
    }
    if (prefixo) {
        chaves.push(`${prefixo}/alertas.json`);
    }
    chaves.push("alertas.json");
    return deduplicarLista(chaves);
}

async function lerAlertasEmpresaDetalhado(idEmpresa, opcoes) {
    var emp = idEmpresa !== undefined && idEmpresa !== null ? String(idEmpresa).trim() : "";
    var chaves = montarChavesAlertas(emp || null);
    var caminhoLocal = (process.env.ALERTAS_JSON_LOCAL || "").trim()
        || (emp
            ? path.resolve(__dirname, `../../../TrackCommerce-Log/codigo-log/track-commerce/gold/${emp}/alertas.json`)
            : path.resolve(__dirname, "../../../TrackCommerce-Log/codigo-log/track-commerce/gold/alertas.json"));
    var chaveCache = emp ? `alertas_json_${emp}` : "alertas_json";

    return lerJsonDoS3OuLocalDetalhado(chaves, caminhoLocal, chaveCache, opcoes);
}

async function lerAlertasJson(idEmpresa) {
    var emp = idEmpresa !== undefined && idEmpresa !== null ? String(idEmpresa).trim() : "";
    var chaves = montarChavesAlertas(emp || null);
    var caminhoLocal = (process.env.ALERTAS_JSON_LOCAL || "").trim()
        || (emp
            ? path.resolve(__dirname, `../../../TrackCommerce-Log/codigo-log/track-commerce/gold/${emp}/alertas.json`)
            : path.resolve(__dirname, "../../../TrackCommerce-Log/codigo-log/track-commerce/gold/alertas.json"));
    var chaveCache = emp ? `alertas_json_${emp}` : "alertas_json";

    return lerJsonDoS3OuLocal(chaves, caminhoLocal, chaveCache);
}

async function lerAtualInstancia(idEmpresa, identificador) {
    var idNorm = normalizarIdentificador(identificador);
    if (!idNorm) return null;
    var emp = String(idEmpresa);
    var prefixo = (process.env.AWS_GOLD_PREFIX || process.env.GOLD_PREFIX || "").replace(/^\/+|\/+$/g, "");
    var chaves = [
        `${emp}/${idNorm}/atual.json`,
        `${emp}/${idNorm}/dashboard.json`
    ];
    if (prefixo) {
        chaves.push(`${prefixo}/${emp}/${idNorm}/atual.json`);
        chaves.push(`${prefixo}/${emp}/${idNorm}/dashboard.json`);
    }
    var local = path.resolve(__dirname, `../../../TrackCommerce-Captura/track-commerce/gold/${emp}/${idNorm}/atual.json`);
    return lerJsonDoS3OuLocal(chaves, local, `atual_${emp}_${idNorm}`);
}

function montarChavesPricing(idEmpresa) {
    var emp = String(idEmpresa).trim();
    var prefixo = obterPrefixoGoldConfigurado();
    var chaves = [];
    if (prefixo) {
        chaves.push(`${prefixo}/${emp}/pricing_history.json`);
    }
    chaves.push(`${emp}/pricing_history.json`);
    if (prefixo !== "track-commerce/gold") {
        chaves.push(`track-commerce/gold/${emp}/pricing_history.json`);
    }
    return deduplicarLista(chaves);
}

async function lerPricingEmpresaDetalhado(idEmpresa, opcoes) {
    var emp = String(idEmpresa).trim();
    var chaves = montarChavesPricing(emp);
    var local = path.resolve(__dirname, `../../../TrackCommerce-Captura/track-commerce/gold/${emp}/pricing_history.json`);
    return lerJsonDoS3OuLocalDetalhado(chaves, local, `pricing_${emp}`, opcoes);
}

async function lerPricingEmpresa(idEmpresa) {
    var emp = String(idEmpresa).trim();
    var chaves = montarChavesPricing(emp);
    var local = path.resolve(__dirname, `../../../TrackCommerce-Captura/track-commerce/gold/${emp}/pricing_history.json`);
    return lerJsonDoS3OuLocal(chaves, local, `pricing_${emp}`);
}

function diasDoPeriodo(periodo) {
    if (periodo === "7d") return 7;
    if (periodo === "30d" || periodo === "mes") return 30;
    return 1; // 24h padrão
}

function extrairListaMaquinas(alertasJson) {
    if (!alertasJson || !alertasJson.AlertasDias || !Array.isArray(alertasJson.AlertasDias.maquinas)) {
        return [];
    }
    return alertasJson.AlertasDias.maquinas;
}

/**
 * Traduz e filtra o alertas.json para o formato esperado pela tela alertas.html / alertas.js,
 * garantindo isolamento estrito às instâncias da empresa vindas do MySQL.
 */
function adaptarAlertasEmpresa(alertasJson, instancias, periodo, agora) {
    var referencia = agora instanceof Date ? agora : new Date();
    var dias = diasDoPeriodo(periodo);
    var inicioJanela = new Date(referencia.getTime() - dias * 24 * 60 * 60 * 1000);

    var mapaInstancias = new Map();
    (instancias || []).forEach(function (inst) {
        var norm = normalizarIdentificador(inst.identificador);
        if (norm) mapaInstancias.set(norm, inst);
    });

    var maquinas = extrairListaMaquinas(alertasJson);
    var listaBruta = [];

    maquinas.forEach(function (maq) {
        var uuidNorm = normalizarIdentificador(maq.uuid);
        var inst = mapaInstancias.get(uuidNorm);
        if (!inst) return; // Isolamento multi-empresa: ignora máquinas de outras empresas

        var alertasMaq = Array.isArray(maq.alertas) ? maq.alertas : [];
        alertasMaq.forEach(function (item) {
            var dtInicio = parseDataAlerta(item.DataInicioAlerta);
            if (!dtInicio) return;
            var dtFim = parseDataAlerta(item.DataFimAlerta);

            // Inclui alertas que iniciaram na janela, terminaram na janela ou ainda estão abertos
            var emAberto = !dtFim;
            var sobrepoeJanela = dtInicio >= inicioJanela || (dtFim && dtFim >= inicioJanela) || emAberto;
            if (!sobrepoeJanela) return;

            var tipoUpper = String(item.Tipo_alerta || "").toUpperCase();
            var categoria = tipoUpper === "POSSIVEL_DOWNTIME"
                ? "downtime"
                : categorizarComponente(item.ComponenteEmAlerta);
            var severidade = mapearSeveridade(tipoUpper);
            var status = emAberto ? "Pendente" : "Resolvido";
            var fimEfetivo = dtFim || referencia;
            var duracaoMin = Math.max(0, (fimEfetivo.getTime() - dtInicio.getTime()) / 60000);
            var nomeCategoria = (MAPA_CATEGORIAS[categoria] && MAPA_CATEGORIAS[categoria].nome) || "Instância";

            listaBruta.push({
                idInstancia: inst.id_instancia,
                identificador: inst.identificador,
                uuidNorm: uuidNorm,
                data: formatarDataBR(dtInicio, true),
                dataISO: dtInicio.toISOString(),
                dataFim: dtFim ? formatarDataBR(dtFim, true) : null,
                duracaoMin: Number(duracaoMin.toFixed(1)),
                duracaoTexto: emAberto ? `${formatarDuracao(duracaoMin)} (em aberto)` : formatarDuracao(duracaoMin),
                servidor: inst.nome,
                componenteOriginal: item.ComponenteEmAlerta || "Desconhecido",
                componente: item.ComponenteEmAlerta || nomeCategoria,
                categoria: categoria,
                tipo: derivarTipoAlerta(item.ComponenteEmAlerta, item.Tipo_alerta),
                severidade: severidade,
                status: status,
                chaveJira: item.chaveJira || null,
                valorPico: item.valorPico !== undefined ? item.valorPico : null,
                unidade: item.UnidadeGravada || "",
                _tsInicio: dtInicio.getTime()
            });
        });
    });

    // Ordenar do mais recente para o mais antigo
    listaBruta.sort(function (a, b) { return b._tsInicio - a._tsInicio; });

    // Calcular reincidência: mesmo servidor + mesma categoria ocorrendo > 1 vez na janela
    var contagemChave = {};
    listaBruta.forEach(function (alerta) {
        var k = `${alerta.uuidNorm}|${alerta.categoria}`;
        contagemChave[k] = (contagemChave[k] || 0) + 1;
    });

    var alertas = listaBruta.map(function (alerta) {
        var k = `${alerta.uuidNorm}|${alerta.categoria}`;
        var copia = Object.assign({}, alerta, { reincidente: contagemChave[k] > 1 });
        delete copia._tsInicio;
        delete copia.uuidNorm;
        return copia;
    });

    var total = alertas.length;
    var abertos = alertas.filter(function (a) { return a.status !== "Resolvido"; }).length;
    var resolvidos = total - abertos;
    var reincidentes = alertas.filter(function (a) { return a.reincidente; }).length;

    var totalCategorias = alertas.filter(function (a) { return Boolean(MAPA_CATEGORIAS[a.categoria]); }).length;
    var distribuicao = CATEGORIAS.map(function (cat) {
        var qtd = alertas.filter(function (a) { return a.categoria === cat.chave; }).length;
        return {
            chave: cat.chave,
            nome: cat.nome,
            cor: cat.corHex,
            quantidade: qtd,
            porcentagem: totalCategorias > 0 ? Math.round((qtd / totalCategorias) * 100) : 0
        };
    });

    return {
        periodo: periodo || "24h",
        atualizadoEm: (alertasJson && alertasJson.AlertasDias && alertasJson.AlertasDias.data) || null,
        kpis: {
            total: total,
            abertos: abertos,
            taxaReincidencia: total > 0 ? Number(((reincidentes / total) * 100).toFixed(1)) : 0,
            taxaResolucao: total > 0 ? Number(((resolvidos / total) * 100).toFixed(1)) : 0
        },
        distribuicao: distribuicao,
        alertas: alertas
    };
}

/**
 * Funde intervalos sobrepostos [inicioMs, fimMs] e devolve o total de minutos sem contagem dupla.
 */
function somarMinutosUniaoIntervalos(intervalos) {
    if (!intervalos || intervalos.length === 0) return 0;
    var ordenados = intervalos
        .filter(function (iv) { return iv.fim > iv.inicio; })
        .sort(function (a, b) { return a.inicio - b.inicio; });
    if (ordenados.length === 0) return 0;

    var fundidos = [Object.assign({}, ordenados[0])];
    for (var i = 1; i < ordenados.length; i++) {
        var atual = ordenados[i];
        var ultimo = fundidos[fundidos.length - 1];
        if (atual.inicio <= ultimo.fim) {
            if (atual.fim > ultimo.fim) ultimo.fim = atual.fim;
        } else {
            fundidos.push(Object.assign({}, atual));
        }
    }

    var totalMs = fundidos.reduce(function (soma, iv) {
        return soma + (iv.fim - iv.inicio);
    }, 0);
    return totalMs / 60000;
}

function classificarFarolComponente(stats) {
    if (stats.criticos >= 3 || stats.abertosCriticos > 0 || stats.possiveisDowntimes > 0) {
        return { cor: "vermelho", status: "Crítico" };
    }
    if (stats.criticos >= 1 || stats.total >= 3 || stats.abertos > 0) {
        return { cor: "amarelo", status: "Atenção" };
    }
    return { cor: "verde", status: "Estável" };
}

function classificarFarolGeral(kpis, possiveisDowntimes, abertosCriticos) {
    if (kpis.criticos > 5 || abertosCriticos > 0 || possiveisDowntimes > 0 || kpis.estabilidadePct < 95) {
        return {
            cor: "vermelho",
            status: "Crítico",
            resumo: "O servidor exigiu atenção crítica nos últimos 30 dias e demanda ação corretiva prioritária."
        };
    }
    if (kpis.criticos >= 1 || kpis.totalAlertas >= 5 || kpis.abertos > 0 || kpis.estabilidadePct < 99) {
        return {
            cor: "amarelo",
            status: "Atenção",
            resumo: "O servidor operou com estabilidade moderada, registrando oscilações que merecem acompanhamento preventivo."
        };
    }
    return {
        cor: "verde",
        status: "Estável",
        resumo: kpis.totalAlertas === 0
            ? "Excelente desempenho: nenhum incidente de hardware registrado nos últimos 30 dias."
            : "Operação saudável nos últimos 30 dias, com poucas ocorrências e rápida normalização."
    };
}

function extrairFinanceiro30Dias(pricingJson, identificadorNorm, inicioJanela, fimJanela) {
    if (!pricingJson || !Array.isArray(pricingJson.instancias)) return null;
    var entrada = pricingJson.instancias.find(function (inst) {
        return normalizarIdentificador(inst.instancia) === identificadorNorm;
    });
    if (!entrada || !Array.isArray(entrada.historico_precos)) return null;

    var registrosValidos = entrada.historico_precos.filter(function (reg) {
        if (!reg || !reg.date) return false;
        var dt = parseDataAlerta(`${reg.date} 12:00:00`);
        return dt && dt >= inicioJanela && dt <= fimJanela;
    });

    if (registrosValidos.length === 0) return null;

    var custoInfra = 0;
    var perdaDowntime = 0;
    var impactoTotal = 0;
    var downtimeMin = 0;
    var custoMensalRef = null;

    registrosValidos.forEach(function (reg) {
        var costs = reg.costs || {};
        var info = reg.info || {};
        custoInfra += Number(costs.infra_cost_during_downtime || 0);
        perdaDowntime += Number(costs.estimated_revenue_loss || 0);
        impactoTotal += Number(costs.total_estimated_downtime_cost || 0);
        downtimeMin += Number(info.downtime_minutes || 0);
        if (costs.monthly_cost !== undefined && costs.monthly_cost !== null) {
            custoMensalRef = Number(costs.monthly_cost);
        }
    });

    return {
        diasApurados: registrosValidos.length,
        custoMensalEstimado: custoMensalRef !== null ? Number(custoMensalRef.toFixed(2)) : null,
        custoInfraDowntime30d: Number(custoInfra.toFixed(2)),
        perdaReceitaDowntime30d: Number(perdaDowntime.toFixed(2)),
        impactoTotalDowntime30d: Number(impactoTotal.toFixed(2)),
        downtimeMinutos30d: Number(downtimeMin.toFixed(1))
    };
}

/**
 * Monta a retrospectiva completa dos últimos 30 dias a partir do clique do usuário,
 * pronta para renderização em PDF no front-end (jsPDF).
 */
function montarRetrospectiva30Dias({ instancia, alertasJson, atualJson, pricingJson, agora }) {
    var referencia = agora instanceof Date ? agora : new Date();
    var MS_DIA = 24 * 60 * 60 * 1000;
    var totalMinutosJanela = 30 * 24 * 60;
    var inicioJanela = new Date(referencia.getTime() - 30 * MS_DIA);
    var meioJanela = new Date(referencia.getTime() - 15 * MS_DIA);

    var idNorm = normalizarIdentificador(instancia.identificador);
    var maquinas = extrairListaMaquinas(alertasJson);
    var maqEncontrada = maquinas.find(function (m) {
        return normalizarIdentificador(m.uuid) === idNorm;
    });

    var alertasBrutos = (maqEncontrada && Array.isArray(maqEncontrada.alertas)) ? maqEncontrada.alertas : [];
    var incidentes = [];
    var intervalosCriticos = [];
    var intervalosTodos = [];
    var porDia = {};
    var statsComp = {};

    CATEGORIAS.forEach(function (cat) {
        statsComp[cat.chave] = {
            chave: cat.chave,
            nome: cat.nome,
            corHex: cat.corHex,
            total: 0,
            criticos: 0,
            avisos: 0,
            abertos: 0,
            abertosCriticos: 0,
            possiveisDowntimes: 0,
            duracaoTotalMin: 0,
            maiorDuracaoMin: 0
        };
    });

    var alertasUltimos15d = 0;
    var alertas15dAnteriores = 0;
    var somaDuracaoEncerradosMin = 0;
    var qtdEncerrados = 0;
    var possiveisDowntimes = 0;
    var abertosCriticos = 0;
    var maiorIncidente = null;

    alertasBrutos.forEach(function (item) {
        var dtInicio = parseDataAlerta(item.DataInicioAlerta);
        if (!dtInicio) return;
        var dtFim = parseDataAlerta(item.DataFimAlerta);
        var emAberto = !dtFim;
        var fimReal = dtFim || referencia;

        // Ignorar alertas fora da janela [agora - 30d, agora]
        if (fimReal < inicioJanela || dtInicio > referencia) return;

        var inicioRecortado = dtInicio < inicioJanela ? inicioJanela : dtInicio;
        var fimRecortado = fimReal > referencia ? referencia : fimReal;
        var duracaoJanelaMin = Math.max(0, (fimRecortado.getTime() - inicioRecortado.getTime()) / 60000);
        var duracaoRealMin = Math.max(0, (fimReal.getTime() - dtInicio.getTime()) / 60000);

        var categoria = categorizarComponente(item.ComponenteEmAlerta);
        var upper = String(item.Tipo_alerta || "").toUpperCase();
        var severidade = mapearSeveridade(upper);
        var ehCritico = severidade === "Crítico";
        var ehDowntime = upper === "POSSIVEL_DOWNTIME";

        if (ehDowntime) possiveisDowntimes += 1;
        if (emAberto && ehCritico) abertosCriticos += 1;

        var st = statsComp[categoria];
        st.total += 1;
        if (ehCritico) st.criticos += 1;
        else st.avisos += 1;
        if (emAberto) st.abertos += 1;
        if (emAberto && ehCritico) st.abertosCriticos += 1;
        if (ehDowntime) st.possiveisDowntimes += 1;
        st.duracaoTotalMin += duracaoJanelaMin;
        if (duracaoRealMin > st.maiorDuracaoMin) st.maiorDuracaoMin = duracaoRealMin;

        intervalosTodos.push({ inicio: inicioRecortado.getTime(), fim: fimRecortado.getTime() });
        if (ehCritico) {
            intervalosCriticos.push({ inicio: inicioRecortado.getTime(), fim: fimRecortado.getTime() });
        }

        if (!emAberto) {
            somaDuracaoEncerradosMin += duracaoRealMin;
            qtdEncerrados += 1;
        }

        if (dtInicio >= meioJanela) alertasUltimos15d += 1;
        else alertas15dAnteriores += 1;

        var diaChave = formatarDataBR(dtInicio, false);
        porDia[diaChave] = (porDia[diaChave] || 0) + 1;

        var registro = {
            dataInicio: formatarDataBR(dtInicio, true),
            dataFim: dtFim ? formatarDataBR(dtFim, true) : "Em aberto",
            duracaoMin: Number(duracaoRealMin.toFixed(1)),
            duracaoTexto: emAberto ? `${formatarDuracao(duracaoRealMin)} (aberto)` : formatarDuracao(duracaoRealMin),
            componente: item.ComponenteEmAlerta || st.nome,
            categoria: categoria,
            tipo: derivarTipoAlerta(item.ComponenteEmAlerta, upper),
            severidade: severidade,
            status: emAberto ? "Pendente" : "Resolvido",
            chaveJira: item.chaveJira || "-",
            _tsInicio: dtInicio.getTime()
        };

        if (!maiorIncidente || duracaoRealMin > maiorIncidente.duracaoMin) {
            maiorIncidente = registro;
        }
        incidentes.push(registro);
    });

    incidentes.sort(function (a, b) { return b._tsInicio - a._tsInicio; });

    var totalAlertas = incidentes.length;
    var criticos = incidentes.filter(function (i) { return i.severidade === "Crítico"; }).length;
    var avisos = totalAlertas - criticos;
    var abertos = incidentes.filter(function (i) { return i.status !== "Resolvido"; }).length;
    var resolvidos = totalAlertas - abertos;

    // Reincidência: total de ocorrências repetidas na mesma categoria (acima da 1ª)
    var reincidentesTotal = 0;
    var faroisComponentes = CATEGORIAS.map(function (cat) {
        var st = statsComp[cat.chave];
        var reincidentesComp = st.total > 1 ? st.total : 0;
        reincidentesTotal += reincidentesComp;
        var farol = classificarFarolComponente(st);
        return {
            chave: cat.chave,
            nome: cat.nome,
            corHex: cat.corHex,
            cor: farol.cor,
            status: farol.status,
            total: st.total,
            criticos: st.criticos,
            avisos: st.avisos,
            abertos: st.abertos,
            reincidentes: st.total > 1 ? st.total - 1 : 0,
            duracaoTotalMin: Number(st.duracaoTotalMin.toFixed(1)),
            maiorDuracaoMin: Number(st.maiorDuracaoMin.toFixed(1)),
            maiorDuracaoTexto: st.total > 0 ? formatarDuracao(st.maiorDuracaoMin) : "-"
        };
    });

    // Saúde do tempo nos 30 dias (sem contagem dupla entre intervalos simultâneos)
    var minCritico = Math.min(totalMinutosJanela, somarMinutosUniaoIntervalos(intervalosCriticos));
    var minQualquerAlerta = Math.min(totalMinutosJanela, somarMinutosUniaoIntervalos(intervalosTodos));
    var minAvisoExclusivo = Math.max(0, minQualquerAlerta - minCritico);
    var minEstavel = Math.max(0, totalMinutosJanela - minQualquerAlerta);

    var estabilidadePct = Number((((totalMinutosJanela - minCritico) / totalMinutosJanela) * 100).toFixed(1));
    var tempoMedioMin = qtdEncerrados > 0 ? Number((somaDuracaoEncerradosMin / qtdEncerrados).toFixed(1)) : null;

    // Tendência da quinzena (últimos 15d vs 15d anteriores)
    var variacaoPct = 0;
    var direcaoTendencia = "estavel";
    var textoTendencia = "Estável na quinzena";
    if (alertas15dAnteriores === 0 && alertasUltimos15d === 0) {
        textoTendencia = "Sem alertas nas duas quinzenas";
    } else if (alertas15dAnteriores === 0 && alertasUltimos15d > 0) {
        variacaoPct = 100;
        direcaoTendencia = "piora";
        textoTendencia = `Aumento recente (${alertasUltimos15d} nos últimos 15d)`;
    } else {
        variacaoPct = Math.round(((alertasUltimos15d - alertas15dAnteriores) / alertas15dAnteriores) * 100);
        if (variacaoPct <= -10) {
            direcaoTendencia = "melhora";
            textoTendencia = `Melhora de ${Math.abs(variacaoPct)}% vs. 15d anteriores`;
        } else if (variacaoPct >= 10) {
            direcaoTendencia = "piora";
            textoTendencia = `Aumento de ${variacaoPct}% vs. 15d anteriores`;
        } else {
            direcaoTendencia = "estavel";
            textoTendencia = "Estável vs. 15d anteriores";
        }
    }

    var kpis = {
        estabilidadePct: estabilidadePct,
        totalAlertas: totalAlertas,
        criticos: criticos,
        avisos: avisos,
        abertos: abertos,
        resolvidos: resolvidos,
        taxaResolucaoPct: totalAlertas > 0 ? Number(((resolvidos / totalAlertas) * 100).toFixed(1)) : 100,
        taxaReincidenciaPct: totalAlertas > 0 ? Number(((reincidentesTotal / totalAlertas) * 100).toFixed(1)) : 0,
        tempoMedioNormalizacaoMin: tempoMedioMin,
        tempoMedioNormalizacaoTexto: tempoMedioMin !== null ? formatarDuracao(tempoMedioMin) : "N/A",
        tendenciaQuinzena: {
            alertasUltimos15d: alertasUltimos15d,
            alertas15dAnteriores: alertas15dAnteriores,
            variacaoPct: variacaoPct,
            direcao: direcaoTendencia,
            texto: textoTendencia
        }
    };

    var farolGeral = classificarFarolGeral(kpis, possiveisDowntimes, abertosCriticos);

    // Waffle W1: Distribuição de alertas por componente (100 quadrados)
    var segmentosW1;
    if (totalAlertas === 0) {
        segmentosW1 = [{
            chave: "sem_alertas",
            nome: "Sem incidentes nos últimos 30 dias",
            corHex: "#10b981",
            quantidade: 0,
            percentual: 100,
            quadrados: 100
        }];
    } else {
        segmentosW1 = distribuir100Quadrados(CATEGORIAS.map(function (cat) {
            return {
                chave: cat.chave,
                nome: cat.nome,
                corHex: cat.corHex,
                quantidade: statsComp[cat.chave].total,
                valor: statsComp[cat.chave].total
            };
        })).map(function (seg) {
            delete seg.valor;
            return seg;
        });
    }

    // Waffle W2: Saúde do tempo nos 30 dias (100 quadrados)
    var segmentosW2 = distribuir100Quadrados([
        { chave: "estavel", nome: "Operação Estável", corHex: "#10b981", valor: minEstavel, minutos: Math.round(minEstavel) },
        { chave: "aviso", nome: "Em Aviso / Moderado", corHex: "#f59e0b", valor: minAvisoExclusivo, minutos: Math.round(minAvisoExclusivo) },
        { chave: "critico", nome: "Em Estado Crítico", corHex: "#ef4444", valor: minCritico, minutos: Math.round(minCritico) }
    ]).map(function (seg) {
        delete seg.valor;
        return seg;
    });

    // Ficha técnica opcional do atual.json
    var fichaTecnica = null;
    if (atualJson && atualJson.maquina) {
        fichaTecnica = {
            hostname: atualJson.maquina.hostname || null,
            os: atualJson.maquina.os || null,
            nucleosLogicos: (atualJson.cpu && atualJson.cpu.atual && atualJson.cpu.atual.nucleos_logicos) || null,
            ramTotalGb: (atualJson.ram && atualJson.ram.atual && atualJson.ram.atual.total_gb) || null,
            discoTotalGb: (atualJson.disco && atualJson.disco.atual && atualJson.disco.atual.total_gb) || null,
            ultimoRegistro: atualJson.maquina.ultimo_registro || null,
            usoAtual: {
                cpu: (atualJson.cpu && atualJson.cpu.atual && atualJson.cpu.atual.uso_percent) ?? null,
                ram: (atualJson.ram && atualJson.ram.atual && atualJson.ram.atual.uso_percent) ?? null,
                disco: (atualJson.disco && atualJson.disco.atual && atualJson.disco.atual.uso_percent) ?? null
            }
        };
    }

    var financeiro = extrairFinanceiro30Dias(pricingJson, idNorm, inicioJanela, referencia);

    // Destaques & recomendações executivas (linguagem abstraída para o Geraldo)
    var destaques = [];
    var recomendacoes = [];

    if (totalAlertas === 0) {
        destaques.push("Nenhum alerta foi disparado nos últimos 30 dias para este servidor.");
        recomendacoes.push("Manter o monitoramento preventivo ativo e os limiares atuais revisados antes de períodos promocionais.");
    } else {
        var topComp = faroisComponentes.slice().sort(function (a, b) { return b.total - a.total; })[0];
        if (topComp && topComp.total > 0) {
            var pctTop = Math.round((topComp.total / totalAlertas) * 100);
            destaques.push(`${topComp.nome} concentrou ${pctTop}% dos alertas do período (${topComp.total} de ${totalAlertas} ocorrências).`);
        }

        var diaMaisCritico = Object.keys(porDia).sort(function (a, b) { return porDia[b] - porDia[a]; })[0];
        if (diaMaisCritico) {
            destaques.push(`Maior concentração diária registrada em ${diaMaisCritico}, com ${porDia[diaMaisCritico]} alerta(s).`);
        }

        if (maiorIncidente) {
            destaques.push(`Incidente mais prolongado: ${maiorIncidente.componente} (${maiorIncidente.severidade}), durando ${maiorIncidente.duracaoTexto}.`);
        }

        if (abertos > 0) {
            recomendacoes.push(`Há ${abertos} alerta(s) ainda em aberto neste servidor — priorizar atuação imediata da equipe técnica.`);
        }
        if (topComp && topComp.chave === "ram" && topComp.total >= 2) {
            recomendacoes.push("Avaliar capacidade de Memória RAM ou processos com crescimento contínuo antes do próximo pico comercial.");
        } else if (topComp && topComp.chave === "cpu" && topComp.total >= 2) {
            recomendacoes.push("Investigar carga de processamento nos horários de pico e avaliar escalonamento de vCPUs.");
        } else if (topComp && topComp.chave === "disco" && topComp.total >= 2) {
            recomendacoes.push("Revisar políticas de limpeza de logs, rotação de arquivos e capacidade de armazenamento.");
        } else if (topComp && topComp.chave === "rede" && topComp.total >= 2) {
            recomendacoes.push("Verificar rotas de rede, conexões simultâneas e latência externa com a equipe de infraestrutura.");
        }
        if (direcaoTendencia === "piora") {
            recomendacoes.push("O volume de alertas cresceu na última quinzena — recomenda-se revisão preventiva com o Analista de TI.");
        } else if (direcaoTendencia === "melhora") {
            recomendacoes.push("Os alertas reduziram na última quinzena, indicando estabilização após ajustes recentes.");
        }
        if (recomendacoes.length === 0) {
            recomendacoes.push("Manter acompanhamento periódico e revisar limiares de alerta junto à equipe técnica.");
        }
    }

    var incidentesLimpos = incidentes.slice(0, 40).map(function (inc) {
        var copia = Object.assign({}, inc);
        delete copia._tsInicio;
        return copia;
    });

    return {
        periodo: {
            dias: 30,
            inicioISO: inicioJanela.toISOString(),
            fimISO: referencia.toISOString(),
            inicioFormatado: formatarDataBR(inicioJanela, false),
            fimFormatado: formatarDataBR(referencia, false),
            emitidoEm: formatarDataBR(referencia, true)
        },
        servidor: {
            idInstancia: instancia.id_instancia,
            nome: instancia.nome,
            descricao: instancia.descricao || "",
            identificador: instancia.identificador,
            empresa: instancia.empresa,
            idEmpresa: instancia.fk_empresa,
            fichaTecnica: fichaTecnica
        },
        farolGeral: farolGeral,
        faroisComponentes: faroisComponentes,
        kpis: kpis,
        waffleComponentes: {
            semAlertas: totalAlertas === 0,
            totalAlertas: totalAlertas,
            segmentos: segmentosW1
        },
        waffleTempo: {
            totalMinutos: totalMinutosJanela,
            segmentos: segmentosW2
        },
        financeiro: financeiro,
        destaques: destaques,
        recomendacoes: recomendacoes,
        incidentes: incidentesLimpos
    };
}

var MESES_PT = [
    "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
    "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"
];

var REGEX_MES_CODIGO = /^(\d{4})-(0[1-9]|1[0-2])$/;

function validarCodigoMes(mesCodigo) {
    return typeof mesCodigo === "string" && REGEX_MES_CODIGO.test(mesCodigo.trim());
}

function formatarRotuloMes(mesCodigo) {
    var match = REGEX_MES_CODIGO.exec(String(mesCodigo || "").trim());
    if (!match) return "Relatório Mensal";
    var ano = match[1];
    var indiceMes = Number(match[2]) - 1;
    var nomeMes = MESES_PT[indiceMes] || match[2];
    return `Relatório ${nomeMes}/${ano}`;
}

function formatarCompetenciaMes(mesCodigo) {
    var match = REGEX_MES_CODIGO.exec(String(mesCodigo || "").trim());
    if (!match) return String(mesCodigo || "");
    var ano = match[1];
    var indiceMes = Number(match[2]) - 1;
    return `${MESES_PT[indiceMes] || match[2]}/${ano}`;
}

function obterDiretorioLocalRelatorios() {
    var custom = (process.env.RELATORIOS_DIR_LOCAL || process.env.RELATORIOS_SAIDA_LOCAL || "").trim();
    if (custom) return path.resolve(custom);
    return path.resolve(__dirname, "../../../TrackCommerce-Log/codigo-relatorio/relatorios-gerados");
}

function obterPrefixoGoldRelatorios() {
    return (process.env.GOLD_PREFIX || process.env.AWS_GOLD_PREFIX || "")
        .trim()
        .replace(/^\/+|\/+$/g, "");
}

function montarChavesPdfRelatorio(idEmpresa, identificador, mesCodigo) {
    var emp = String(idEmpresa).trim();
    var idNorm = normalizarIdentificador(identificador);
    var prefixo = obterPrefixoGoldRelatorios();
    var relativa = `${emp}/${idNorm}/relatorios/${mesCodigo}.pdf`;
    var chaves = [];
    if (prefixo) {
        chaves.push(`${prefixo}/${relativa}`);
    }
    chaves.push(relativa);
    return chaves;
}

function montarChavesPdfRelatorioEmpresa(idEmpresa, mesCodigo) {
    var emp = String(idEmpresa).trim();
    var prefixo = obterPrefixoGoldRelatorios();
    var relativa = `${emp}/relatorios/${mesCodigo}.pdf`;
    var chaves = [];
    if (prefixo) {
        chaves.push(`${prefixo}/${relativa}`);
    }
    chaves.push(relativa);
    return chaves;
}

/**
 * Lista os PDFs mensais CONSOLIDADOS da empresa (todos os servidores) armazenados no S3 Gold em:
 *   <idEmpresa>/relatorios/<YYYY-MM>.pdf
 * (com fallback para diretório local em ambiente de desenvolvimento).
 */
async function listarRelatoriosEmpresa(idEmpresa) {
    var emp = String(idEmpresa).trim();
    var meses = [];

    function registrarMes(mesCodigo, origem) {
        if (!validarCodigoMes(mesCodigo)) return;
        var jaExiste = meses.some(function (item) { return item.mes === mesCodigo; });
        if (!jaExiste) {
            meses.push({
                mes: mesCodigo,
                competencia: formatarCompetenciaMes(mesCodigo),
                rotulo: formatarRotuloMes(mesCodigo),
                origem: origem
            });
        }
    }

    var bucket = (process.env.AWS_BUCKET_GOLD || process.env.AWS_BUCKET || "").trim();
    var encontrouNoS3 = false;

    if (bucket && S3Client && ListObjectsV2Command) {
        var s3 = obterClienteS3();
        var prefixoGold = obterPrefixoGoldRelatorios();
        var prefixosBusca = [];
        if (prefixoGold) prefixosBusca.push(`${prefixoGold}/${emp}/relatorios/`);
        prefixosBusca.push(`${emp}/relatorios/`);

        var regexChave = /\/relatorios\/(\d{4}-\d{2})\.pdf$/i;

        for (var p = 0; p < prefixosBusca.length; p++) {
            var prefixoAtual = prefixosBusca[p];
            var continuationToken = undefined;
            try {
                do {
                    var resp = await s3.send(new ListObjectsV2Command({
                        Bucket: bucket,
                        Prefix: prefixoAtual,
                        ContinuationToken: continuationToken
                    }));
                    var objetos = Array.isArray(resp.Contents) ? resp.Contents : [];
                    objetos.forEach(function (obj) {
                        var match = regexChave.exec(String(obj.Key || ""));
                        if (match) {
                            encontrouNoS3 = true;
                            registrarMes(match[1], "s3");
                        }
                    });
                    continuationToken = resp.IsTruncated ? resp.NextContinuationToken : undefined;
                } while (continuationToken);
            } catch (erro) {
                console.warn(`[alertasS3Service] Falha S3 ao listar relatórios da empresa em s3://${bucket}/${prefixoAtual}:`, erro.message);
            }
        }
    }

    // Fallback local (<RELATORIOS_DIR_LOCAL>/<idEmpresa>/relatorios/*.pdf)
    if (!encontrouNoS3) {
        var pastaRel = path.join(obterDiretorioLocalRelatorios(), emp, "relatorios");
        try {
            var arquivos = await fs.readdir(pastaRel);
            arquivos.forEach(function (arq) {
                var matchArq = /^(\d{4}-\d{2})\.pdf$/i.exec(arq);
                if (matchArq) {
                    registrarMes(matchArq[1], "local");
                }
            });
        } catch (_erroDir) {
            // Diretório local ausente para esta empresa
        }
    }

    // Ordena do mês mais recente para o mais antigo
    meses.sort(function (a, b) {
        return b.mes.localeCompare(a.mes);
    });

    return {
        idEmpresa: Number(idEmpresa),
        fonte: encontrouNoS3 ? "s3" : "local",
        meses: meses
    };
}

/**
 * Baixa o PDF mensal CONSOLIDADO da empresa (todos os servidores) a partir do S3 Gold (com fallback local).
 */
async function baixarRelatorioPdfEmpresa(idEmpresa, mesCodigo) {
    if (!validarCodigoMes(mesCodigo)) {
        return null;
    }

    var emp = String(idEmpresa).trim();
    var nomeArquivo = `relatorio-empresa-${emp}-${mesCodigo}.pdf`;
    var bucket = (process.env.AWS_BUCKET_GOLD || process.env.AWS_BUCKET || "").trim();

    if (bucket && S3Client && GetObjectCommand) {
        var s3 = obterClienteS3();
        var chaves = montarChavesPdfRelatorioEmpresa(emp, mesCodigo);
        for (var i = 0; i < chaves.length; i++) {
            var chave = chaves[i];
            try {
                var resp = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: chave }));
                var bytes = await resp.Body.transformToByteArray();
                return {
                    buffer: Buffer.from(bytes),
                    nomeArquivo: nomeArquivo,
                    origem: "s3",
                    chave: chave
                };
            } catch (erro) {
                var nomeErro = erro && (erro.name || erro.Code || "");
                if (nomeErro === "NoSuchKey" || nomeErro === "NotFound") {
                    continue;
                }
                console.warn(`[alertasS3Service] Falha S3 ao baixar s3://${bucket}/${chave}:`, erro.message);
            }
        }
    }

    var caminhoLocal = path.join(obterDiretorioLocalRelatorios(), emp, "relatorios", `${mesCodigo}.pdf`);
    try {
        var bufferLocal = await fs.readFile(caminhoLocal);
        return {
            buffer: bufferLocal,
            nomeArquivo: nomeArquivo,
            origem: "local",
            chave: caminhoLocal
        };
    } catch (_erroLocal) {
        return null;
    }
}

/**
 * Baixa o PDF mensal pronto de uma instância específica (mantido para retrocompatibilidade).
 */
async function baixarRelatorioPdf(idEmpresa, identificador, mesCodigo) {
    if (!validarCodigoMes(mesCodigo)) {
        return null;
    }

    var emp = String(idEmpresa).trim();
    var idNorm = normalizarIdentificador(identificador);
    if (!idNorm) return null;

    var nomeArquivo = `relatorio-${idNorm}-${mesCodigo}.pdf`;
    var bucket = (process.env.AWS_BUCKET_GOLD || process.env.AWS_BUCKET || "").trim();

    if (bucket && S3Client && GetObjectCommand) {
        var s3 = obterClienteS3();
        var chaves = montarChavesPdfRelatorio(emp, idNorm, mesCodigo);
        for (var i = 0; i < chaves.length; i++) {
            var chave = chaves[i];
            try {
                var resp = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: chave }));
                var bytes = await resp.Body.transformToByteArray();
                return {
                    buffer: Buffer.from(bytes),
                    nomeArquivo: nomeArquivo,
                    origem: "s3",
                    chave: chave
                };
            } catch (erro) {
                var nomeErro = erro && (erro.name || erro.Code || "");
                if (nomeErro === "NoSuchKey" || nomeErro === "NotFound") {
                    continue;
                }
                console.warn(`[alertasS3Service] Falha S3 ao baixar s3://${bucket}/${chave}:`, erro.message);
            }
        }
    }

    var caminhoLocal = path.join(obterDiretorioLocalRelatorios(), emp, idNorm, "relatorios", `${mesCodigo}.pdf`);
    try {
        var bufferLocal = await fs.readFile(caminhoLocal);
        return {
            buffer: bufferLocal,
            nomeArquivo: nomeArquivo,
            origem: "local",
            chave: caminhoLocal
        };
    } catch (_erroLocal) {
        return null;
    }
}

module.exports = {
    normalizarIdentificador,
    parseDataAlerta,
    formatarDataBR,
    formatarDuracao,
    categorizarComponente,
    mapearSeveridade,
    extrairListaMaquinas,
    distribuir100Quadrados,
    validarCodigoMes,
    formatarRotuloMes,
    formatarCompetenciaMes,
    lerAlertasJson,
    lerAlertasEmpresaDetalhado,
    lerAtualInstancia,
    lerPricingEmpresa,
    lerPricingEmpresaDetalhado,
    adaptarAlertasEmpresa,
    montarRetrospectiva30Dias,
    listarRelatoriosEmpresa,
    baixarRelatorioPdfEmpresa,
    baixarRelatorioPdf
};
