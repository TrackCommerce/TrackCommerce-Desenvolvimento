var alertasS3Service = require("./alertasS3Service");

var MESES_ABREV = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
var PERIODOS_VALIDOS = ["12m", "6m", "30d", "1d"];
var TIMEZONE_BRASILIA = "America/Sao_Paulo";

function obterPartesBrasilia(data) {
    var ref = (data instanceof Date && !Number.isNaN(data.getTime())) ? data : new Date();
    try {
        var fmt = new Intl.DateTimeFormat("en-CA", {
            timeZone: TIMEZONE_BRASILIA,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hourCycle: "h23"
        });
        var mapa = {};
        fmt.formatToParts(ref).forEach(function (parte) {
            if (parte.type !== "literal") {
                mapa[parte.type] = Number(parte.value);
            }
        });
        if (Number.isFinite(mapa.year) && Number.isFinite(mapa.month) && Number.isFinite(mapa.day)) {
            return {
                ano: mapa.year,
                mes: mapa.month,
                dia: mapa.day,
                hora: Number.isFinite(mapa.hour) ? mapa.hour : 0,
                minuto: Number.isFinite(mapa.minute) ? mapa.minute : 0,
                segundo: Number.isFinite(mapa.second) ? mapa.second : 0
            };
        }
    } catch (_erroIntl) {
        // Fallback para UTC-3 caso o ambiente Node não possua tabela IANA completa
    }
    var brt = new Date(ref.getTime() - 3 * 3600000);
    return {
        ano: brt.getUTCFullYear(),
        mes: brt.getUTCMonth() + 1,
        dia: brt.getUTCDate(),
        hora: brt.getUTCHours(),
        minuto: brt.getUTCMinutes(),
        segundo: brt.getUTCSeconds()
    };
}

/**
 * Converte um instante para um Date cujos campos locais espelham o relógio de Brasília (America/Sao_Paulo),
 * mantendo consistência com parseDataAlerta() independente do fuso do servidor.
 */
function converterParaRelogioBrasilia(data) {
    var ref = (data instanceof Date && !Number.isNaN(data.getTime())) ? data : new Date();
    var p = obterPartesBrasilia(ref);
    return new Date(p.ano, p.mes - 1, p.dia, p.hora, p.minuto, p.segundo, ref.getMilliseconds());
}

function normalizarPeriodo(periodo) {
    var p = String(periodo || "6m").trim();
    return PERIODOS_VALIDOS.includes(p) ? p : "6m";
}

function pad2(num) {
    return String(num).padStart(2, "0");
}

function formatarDataISO(data) {
    return `${data.getFullYear()}-${pad2(data.getMonth() + 1)}-${pad2(data.getDate())}`;
}

function tituloPeriodoFinanceiro(periodo) {
    if (periodo === "12m") return "Prejuízo Últimos 12 Meses";
    if (periodo === "30d") return "Prejuízo Últimos 30 Dias";
    if (periodo === "1d") return "Prejuízo Último Dia (24h)";
    return "Prejuízo Últimos 6 Meses";
}

function mesesEquivalentesPeriodo(periodo) {
    if (periodo === "12m") return 12;
    if (periodo === "30d") return 1;
    if (periodo === "1d") return 1 / 30;
    return 6;
}

/**
 * Gera os intervalos (buckets) temporais para o período selecionado.
 */
function criarBucketsPeriodo(periodo, agora) {
    var ref = converterParaRelogioBrasilia(agora);
    var p = normalizarPeriodo(periodo);
    var buckets = [];
    var i;

    if (p === "12m" || p === "6m") {
        var totalMeses = p === "12m" ? 12 : 6;
        for (i = totalMeses - 1; i >= 0; i--) {
            var dMes = new Date(ref.getFullYear(), ref.getMonth() - i, 1);
            var inicioMes = new Date(dMes.getFullYear(), dMes.getMonth(), 1, 0, 0, 0, 0);
            var fimMes = i === 0
                ? ref
                : new Date(dMes.getFullYear(), dMes.getMonth() + 1, 0, 23, 59, 59, 999);
            var anoCurto = String(dMes.getFullYear()).slice(-2);
            buckets.push({
                label: p === "12m" ? `${MESES_ABREV[dMes.getMonth()]}/${anoCurto}` : MESES_ABREV[dMes.getMonth()],
                inicio: inicioMes,
                fim: fimMes
            });
        }
    } else if (p === "30d") {
        for (i = 29; i >= 0; i--) {
            var dDia = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - i);
            var inicioDia = new Date(dDia.getFullYear(), dDia.getMonth(), dDia.getDate(), 0, 0, 0, 0);
            var fimDia = i === 0
                ? ref
                : new Date(dDia.getFullYear(), dDia.getMonth(), dDia.getDate(), 23, 59, 59, 999);
            buckets.push({
                label: `${pad2(dDia.getDate())}/${pad2(dDia.getMonth() + 1)}`,
                inicio: inicioDia,
                fim: fimDia
            });
        }
    } else {
        var baseHora = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate(), ref.getHours(), 0, 0, 0);
        for (i = 23; i >= 0; i--) {
            var dHora = new Date(baseHora.getTime() - i * 3600000);
            var fimHora = i === 0 ? ref : new Date(dHora.getTime() + 3600000 - 1);
            buckets.push({
                label: `${pad2(dHora.getHours())}h`,
                inicio: dHora,
                fim: fimHora
            });
        }
    }

    return {
        periodo: p,
        inicioJanela: buckets[0].inicio,
        fimJanela: ref,
        buckets: buckets
    };
}

/**
 * Processa alertas.json (gerado pelo Java) aplicando isolamento por empresa e a regra:
 * - Alertas e Possíveis Downtimes abrem no início e permanecem abertos nos períodos seguintes até DataFimAlerta;
 * - Se a instância estiver com ativo = 0 no BD, nunca abre novos eventos e fecha qualquer evento que ainda estivesse em aberto.
 * - Se a instância estiver em Possível Downtime no momento, não exibe alertas atuais por componente.
 */
function processarBlocosAlertas({ instancias, alertasJson, periodo, agora }) {
    var referencia = converterParaRelogioBrasilia(agora);
    var janela = criarBucketsPeriodo(periodo, agora);
    var buckets = janela.buckets;
    var inicioJanela = janela.inicioJanela;

    var listaInstancias = Array.isArray(instancias) ? instancias : [];
    var mapaPorIdNorm = new Map();
    var statsPorId = new Map();

    listaInstancias.forEach(function (inst) {
        var norm = alertasS3Service.normalizarIdentificador(inst.identificador);
        if (!norm) return;
        var ativa = Number(inst.ativo) === 1;
        var registro = {
            idInstancia: inst.id_instancia,
            nome: inst.nome || inst.identificador,
            identificador: inst.identificador,
            ativo: ativa ? 1 : 0,
            cpu: 0,
            ram: 0,
            disco: 0,
            rede: 0,
            total: 0,
            downtimes: 0,
            emDowntimeAgora: false,
            emAlertaAgora: false,
            temCriticoAberto: false,
            temModeradoAberto: false,
            alertasComponentesAgora: { cpu: null, ram: null, disco: null, rede: null },
            detalheAlerta: null,
            detalheDowntime: null
        };
        mapaPorIdNorm.set(norm, registro);
        statsPorId.set(inst.id_instancia, registro);
    });

    var serieAlertas = new Array(buckets.length).fill(0);
    var serieDowntimes = new Array(buckets.length).fill(0);
    var moderados = { CPU: 0, RAM: 0, DISCO: 0, REDE: 0 };
    var criticos = { CPU: 0, RAM: 0, DISCO: 0, REDE: 0 };
    var totalAlertas = 0;
    var totalDowntimes = 0;

    var maquinas = alertasS3Service.extrairListaMaquinas(alertasJson);

    maquinas.forEach(function (maq) {
        var uuidNorm = alertasS3Service.normalizarIdentificador(maq && maq.uuid);
        var inst = mapaPorIdNorm.get(uuidNorm);
        if (!inst) return; // Isolamento estrito às instâncias da empresa

        var instAtiva = inst.ativo === 1;
        var alertasMaq = Array.isArray(maq.alertas) ? maq.alertas : [];

        alertasMaq.forEach(function (item) {
            if (!item) return;
            var dtInicio = alertasS3Service.parseDataAlerta(item.DataInicioAlerta);
            if (!dtInicio) return;

            var dtFimOriginal = alertasS3Service.parseDataAlerta(item.DataFimAlerta);
            var tipoUpper = String(item.Tipo_alerta || "").trim().toUpperCase();
            var ehDowntime = tipoUpper === "POSSIVEL_DOWNTIME";

            var emAberto = false;
            var dtFimEfetivo;

            if (!instAtiva) {
                // Instância com ativo = 0: contabiliza apenas histórico já encerrado (com DataFimAlerta).
                if (!dtFimOriginal) {
                    return;
                }
                dtFimEfetivo = dtFimOriginal;
            } else {
                emAberto = !dtFimOriginal;
                dtFimEfetivo = dtFimOriginal || referencia;
            }

            if (dtFimEfetivo < inicioJanela || dtInicio > referencia) {
                return;
            }

            // Contagem por bucket temporal: permanece aberto do início até o encerramento
            for (var idx = 0; idx < buckets.length; idx++) {
                var b = buckets[idx];
                if (dtInicio <= b.fim && dtFimEfetivo >= b.inicio) {
                    if (ehDowntime) {
                        serieDowntimes[idx] += 1;
                    } else {
                        serieAlertas[idx] += 1;
                    }
                }
            }

            if (ehDowntime) {
                totalDowntimes += 1;
                inst.downtimes += 1;
                if (emAberto && instAtiva) {
                    inst.emDowntimeAgora = true;
                    inst.detalheDowntime = `Possível Downtime desde ${alertasS3Service.formatarDataBR(dtInicio, true)}`;
                }
            } else {
                totalAlertas += 1;
                var catKey = alertasS3Service.categorizarComponente(item.ComponenteEmAlerta).toUpperCase();
                if (!Object.prototype.hasOwnProperty.call(moderados, catKey)) {
                    catKey = "CPU";
                }
                var severidade = alertasS3Service.mapearSeveridade(tipoUpper);
                var ehCritico = severidade === "Crítico";

                if (ehCritico) {
                    criticos[catKey] += 1;
                } else {
                    moderados[catKey] += 1;
                }

                inst[catKey.toLowerCase()] += 1;
                inst.total += 1;

                if (emAberto && instAtiva) {
                    inst.emAlertaAgora = true;
                    var compChave = catKey.toLowerCase();
                    if (ehCritico) {
                        inst.temCriticoAberto = true;
                        inst.alertasComponentesAgora[compChave] = "critico";
                    } else {
                        inst.temModeradoAberto = true;
                        if (inst.alertasComponentesAgora[compChave] !== "critico") {
                            inst.alertasComponentesAgora[compChave] = "moderado";
                        }
                    }
                    inst.detalheAlerta = `${item.ComponenteEmAlerta || catKey} (${severidade}) desde ${alertasS3Service.formatarDataBR(dtInicio, true)}`;
                }
            }
        });
    });

    // Situação Atual: somente instâncias com ativo == 1
    var ativas = [];
    var emAlertaLista = [];
    var emDowntimeLista = [];
    var tabela = [];

    statsPorId.forEach(function (inst) {
        if (inst.ativo === 1) {
            ativas.push(inst);
            if (inst.emDowntimeAgora) {
                inst.alertasComponentesAgora = { cpu: null, ram: null, disco: null, rede: null };
                emDowntimeLista.push({
                    idInstancia: inst.idInstancia,
                    nome: inst.nome,
                    identificador: inst.identificador,
                    detalheSituacao: inst.detalheDowntime || "Possível Downtime detectado"
                });
            } else if (inst.emAlertaAgora) {
                emAlertaLista.push({
                    idInstancia: inst.idInstancia,
                    nome: inst.nome,
                    identificador: inst.identificador,
                    detalheSituacao: inst.detalheAlerta || "Alerta ativo no momento"
                });
            }
        }

        if (inst.ativo === 1 || inst.total > 0 || inst.downtimes > 0) {
            var situacaoTabela = "Estável";
            if (inst.ativo === 0) {
                situacaoTabela = "Inativa";
            } else if (inst.emDowntimeAgora) {
                situacaoTabela = "Possível Downtime";
            } else if (inst.temCriticoAberto) {
                situacaoTabela = "Crítico";
            } else if (inst.temModeradoAberto) {
                situacaoTabela = "Moderado";
            }

            var qtdComponentesEmAlertaAgora = ["cpu", "ram", "disco", "rede"].reduce(function (acc, comp) {
                return acc + (inst.alertasComponentesAgora[comp] ? 1 : 0);
            }, 0);

            tabela.push({
                idInstancia: inst.idInstancia,
                nome: inst.nome,
                identificador: inst.identificador,
                ativo: inst.ativo,
                cpu: inst.cpu,
                ram: inst.ram,
                disco: inst.disco,
                rede: inst.rede,
                total: inst.total,
                downtimes: inst.downtimes,
                situacao: situacaoTabela,
                alertasComponentesAgora: inst.alertasComponentesAgora,
                qtdComponentesEmAlertaAgora: qtdComponentesEmAlertaAgora
            });
        }
    });

    var prioridadeSituacao = {
        "Possível Downtime": 1,
        "Crítico": 2,
        "Moderado": 3,
        "Estável": 4,
        "Inativa": 5
    };

    tabela.sort(function (a, b) {
        var prioA = prioridadeSituacao[a.situacao] || 99;
        var prioB = prioridadeSituacao[b.situacao] || 99;
        if (prioA !== prioB) return prioA - prioB;

        var compA = Number(a.qtdComponentesEmAlertaAgora || 0);
        var compB = Number(b.qtdComponentesEmAlertaAgora || 0);
        if (compB !== compA) return compB - compA;

        var totA = Number(a.total || 0);
        var totB = Number(b.total || 0);
        if (totB !== totA) return totB - totA;

        return String(a.nome || "").localeCompare(String(b.nome || ""), "pt-BR", { sensitivity: "base" });
    });

    return {
        situacaoAtual: {
            totalAtivas: ativas.length,
            totalProblemas: emAlertaLista.length + emDowntimeLista.length,
            emAlerta: emAlertaLista,
            emDowntime: emDowntimeLista
        },
        graficoTemporal: {
            periodo: janela.periodo,
            labels: buckets.map(function (b) { return b.label; }),
            alertas: serieAlertas,
            downtimes: serieDowntimes,
            totalAlertas: totalAlertas,
            totalDowntimes: totalDowntimes
        },
        tabelaInstancias: tabela,
        componentes: {
            moderados: moderados,
            criticos: criticos
        }
    };
}

/**
 * Consolida os dados financeiros já calculados pelo pricing.py no pricing_history.json (Bucket Gold).
 */
function processarBlocosFinanceiros({ pricingJson, instancias, periodo, agora }) {
    var referencia = converterParaRelogioBrasilia(agora);
    var p = normalizarPeriodo(periodo);

    var mapaNomes = new Map();
    (Array.isArray(instancias) ? instancias : []).forEach(function (inst) {
        var norm = alertasS3Service.normalizarIdentificador(inst.identificador);
        if (norm) mapaNomes.set(norm, inst);
    });

    var fimDateStr = formatarDataISO(referencia);
    var inicioDate;
    if (p === "12m") {
        inicioDate = new Date(referencia.getFullYear(), referencia.getMonth() - 11, 1);
    } else if (p === "30d") {
        inicioDate = new Date(referencia.getFullYear(), referencia.getMonth(), referencia.getDate() - 29);
    } else if (p === "1d") {
        inicioDate = new Date(referencia.getFullYear(), referencia.getMonth(), referencia.getDate() - 1);
    } else {
        inicioDate = new Date(referencia.getFullYear(), referencia.getMonth() - 5, 1);
    }
    var inicioDateStr = formatarDataISO(inicioDate);
    var anoAtual = referencia.getFullYear();
    var anoAnterior = anoAtual - 1;

    var entradasPricing = (pricingJson && Array.isArray(pricingJson.instancias)) ? pricingJson.instancias : [];
    var instanciasReq = [];
    var taxasValidas = [];

    var periodoInstancias = 0;
    var periodoDowntime = 0;
    var diasGerais = new Set();
    var diasPeriodo = new Set();

    var totaisAnosAnteriores = {};
    var anoAtualInstancias = 0;
    var anoAtualDowntime = 0;
    var diasAnoAtual = new Set();
    var anoAnteriorInstancias = 0;
    var anoAnteriorDowntime = 0;
    var temDadosAnoAnterior = false;

    entradasPricing.forEach(function (instEntry) {
        if (!instEntry) return;
        var ident = instEntry.instancia || "";
        var norm = alertasS3Service.normalizarIdentificador(ident);
        var instBd = mapaNomes.get(norm);
        var nomeExibicao = (instBd && instBd.nome) || ident || "Instância";

        var historico = Array.isArray(instEntry.historico_precos) ? instEntry.historico_precos.slice() : [];
        historico.sort(function (a, b) {
            return String((a && a.date) || "").localeCompare(String((b && b.date) || ""));
        });

        // Último registro dessa instância para o KPI de Prejuízo por Requisição
        var ultimoReg = historico.length > 0 ? historico[historico.length - 1] : null;
        if (ultimoReg) {
            var costsUlt = ultimoReg.costs || {};
            var infoUlt = ultimoReg.info || {};
            var rate = ultimoReg.rate_used !== undefined && ultimoReg.rate_used !== null
                ? Number(ultimoReg.rate_used)
                : null;
            if (rate !== null && !Number.isNaN(rate)) {
                taxasValidas.push(rate);
            }
            instanciasReq.push({
                identificador: ident,
                nome: nomeExibicao,
                dataReferencia: ultimoReg.date || null,
                rateUsed: rate !== null && !Number.isNaN(rate) ? rate : 0,
                qtdMediaEstablished: Number(infoUlt.qtd_media_established ?? infoUlt.avg_established ?? costsUlt.qtd_media_established ?? 0),
                downtimeMinutos: Number(costsUlt.tempo_downtime_minutos ?? infoUlt.tempo_downtime_minutos ?? 0),
                prejuizoDowntimeUltimoDia: Number(costsUlt.prejuizo_downtime ?? costsUlt.estimated_revenue_loss ?? 0),
                valorPorInstanciaUltimoDia: Number(costsUlt.valor_por_instancia ?? 0)
            });
        }

        // Para período '1d', considera apenas a data mais recente dentro da janela [ontem, hoje]
        var registrosPeriodoInst = historico.filter(function (reg) {
            var dStr = reg && reg.date ? String(reg.date).slice(0, 10) : "";
            return dStr && dStr >= inicioDateStr && dStr <= fimDateStr;
        });
        if (p === "1d" && registrosPeriodoInst.length > 1) {
            var ultimaData1d = registrosPeriodoInst[registrosPeriodoInst.length - 1].date;
            registrosPeriodoInst = registrosPeriodoInst.filter(function (reg) {
                return reg.date === ultimaData1d;
            });
        }

        registrosPeriodoInst.forEach(function (reg) {
            var costs = reg.costs || {};
            diasPeriodo.add(reg.date);
            periodoInstancias += Number(costs.valor_por_instancia || 0);
            periodoDowntime += Number(costs.prejuizo_downtime ?? costs.estimated_revenue_loss ?? 0);
        });

        historico.forEach(function (reg) {
            if (!reg || !reg.date) return;
            var dStr = String(reg.date).slice(0, 10);
            var matchAno = /^(\d{4})-/.exec(dStr);
            if (!matchAno) return;
            var anoReg = Number(matchAno[1]);

            var costs = reg.costs || {};
            var valInst = Number(costs.valor_por_instancia || 0);
            var valDown = Number(costs.prejuizo_downtime ?? costs.estimated_revenue_loss ?? 0);

            diasGerais.add(dStr);

            if (anoReg === anoAtual) {
                diasAnoAtual.add(dStr);
                anoAtualInstancias += valInst;
                anoAtualDowntime += valDown;
            }

            if (anoReg < anoAtual) {
                if (!totaisAnosAnteriores[anoReg]) {
                    totaisAnosAnteriores[anoReg] = { instancias: 0, downtime: 0 };
                }
                totaisAnosAnteriores[anoReg].instancias += valInst;
                totaisAnosAnteriores[anoReg].downtime += valDown;
            }

            if (anoReg === anoAnterior) {
                temDadosAnoAnterior = true;
                anoAnteriorInstancias += valInst;
                anoAnteriorDowntime += valDown;
            }
        });
    });

    var mediaRate = taxasValidas.length > 0
        ? taxasValidas.reduce(function (a, b) { return a + b; }, 0) / taxasValidas.length
        : 0;

    var anosAnterioresLista = Object.keys(totaisAnosAnteriores);
    var qtdAnosAnteriores = anosAnterioresLista.length;
    var somaAnosAnterioresInst = 0;
    var somaAnosAnterioresDown = 0;
    anosAnterioresLista.forEach(function (anoKey) {
        somaAnosAnterioresInst += totaisAnosAnteriores[anoKey].instancias;
        somaAnosAnterioresDown += totaisAnosAnteriores[anoKey].downtime;
    });

    var mediaAnualInstancias = qtdAnosAnteriores > 0 ? (somaAnosAnterioresInst / qtdAnosAnteriores) : 0;
    var mediaAnualDowntime = qtdAnosAnteriores > 0 ? (somaAnosAnterioresDown / qtdAnosAnteriores) : 0;

    return {
        prejuizoRequisicao: {
            possuiDados: instanciasReq.length > 0,
            mediaRateUsed: Number(mediaRate.toFixed(6)),
            qtdInstancias: instanciasReq.length,
            instancias: instanciasReq
        },
        prejuizoFinanceiro: {
            possuiDados: diasGerais.size > 0,
            tituloPeriodo: tituloPeriodoFinanceiro(p),
            mesesEquivalentes: mesesEquivalentesPeriodo(p),
            diasApuradosPeriodo: diasPeriodo.size,
            diasApuradosHistorico: diasGerais.size,
            periodo: {
                instancias: Number(periodoInstancias.toFixed(2)),
                downtime: Number(periodoDowntime.toFixed(2)),
                total: Number((periodoInstancias + periodoDowntime).toFixed(2))
            },
            anoAtual: {
                possuiDados: diasAnoAtual.size > 0,
                ano: anoAtual,
                diasApurados: diasAnoAtual.size,
                instancias: Number(anoAtualInstancias.toFixed(2)),
                downtime: Number(anoAtualDowntime.toFixed(2)),
                total: Number((anoAtualInstancias + anoAtualDowntime).toFixed(2))
            },
            referencias: {
                media_todos: {
                    possuiDados: qtdAnosAnteriores > 0,
                    qtdAnos: qtdAnosAnteriores,
                    instancias: Number(mediaAnualInstancias.toFixed(2)),
                    downtime: Number(mediaAnualDowntime.toFixed(2)),
                    total: Number((mediaAnualInstancias + mediaAnualDowntime).toFixed(2))
                },
                ano_anterior: {
                    possuiDados: temDadosAnoAnterior,
                    ano: anoAnterior,
                    instancias: Number(anoAnteriorInstancias.toFixed(2)),
                    downtime: Number(anoAnteriorDowntime.toFixed(2)),
                    total: Number((anoAnteriorInstancias + anoAnteriorDowntime).toFixed(2))
                }
            }
        }
    };
}

module.exports = {
    normalizarPeriodo,
    obterPartesBrasilia,
    converterParaRelogioBrasilia,
    criarBucketsPeriodo,
    processarBlocosAlertas,
    processarBlocosFinanceiros
};
