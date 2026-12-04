
//  var ambiente_processo = 'producao';
var ambiente_processo = 'desenvolvimento';

var caminho_env = ambiente_processo === 'producao' ? '.env' : '.env.dev';
// Acima, temos o uso do operador ternário para definir o caminho do arquivo .env
// A sintaxe do operador ternário é: condição ? valor_se_verdadeiro : valor_se_falso

require("dotenv").config({ path: caminho_env });

var express = require("express");
var cors = require("cors");
var fs = require("fs/promises");
var path = require("path");
const { S3Client, GetObjectCommand } = require("@aws-sdk/client-s3");
const sessaoDashboard = require("./src/sessao-dashboard");
const instanciaModel = require("./src/models/instanciaModel");

const s3Config = {
    region: process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || "us-east-1"
};
if (process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY) {
    s3Config.credentials = {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
        sessionToken: process.env.AWS_SESSION_TOKEN || undefined
    };
}
const s3 = new S3Client(s3Config);
var PORTA_APP = process.env.APP_PORT;
var HOST_APP = process.env.APP_HOST;

var app = express();

var cargoRouter = require("./src/routes/cargo");
var permissoesRouter = require("./src/routes/permissoes")
var usuariosRouter = require("./src/routes/usuario")
var instanciaRouter = require("./src/routes/instancia");
var agenteRouter = require("./src/routes/agente");
let cadastrarInstanciaRouter = require("./src/routes/cadastro-instancia");
let buscarInstancia = require("./src/routes/lista-instancia")
var gestorRouter = require("./src/routes/gestor");
var centralStatusRouter = require("./src/routes/centralStatus");
var alertasRouter = require("./src/routes/alertas");
var dashboardDiscoRouter = require("./src/routes/dashboardDisco");
var dashboardRedeRouter = require("./src/routes/dashboardRede");
var dashboardCpuRouter = require("./src/routes/dashboardCpu");
var dashboardRamRouter = require("./src/routes/dashboardRam");

app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, "public")));


app.use(cors());

app.use("/permissoes", permissoesRouter)
app.use("/usuario", usuariosRouter)
app.use("/instancia", instanciaRouter);
app.use("/agente", agenteRouter);
app.use("/cadastrarInstancia", cadastrarInstanciaRouter);
app.use("/listarInstancias", buscarInstancia);
app.use("/cargo", cargoRouter);
app.use("/gestor", gestorRouter);
app.use("/gestores", gestorRouter);
app.use("/central-status", centralStatusRouter);
app.use("/alertas", alertasRouter);
app.use("/api/dashboard", dashboardDiscoRouter);
app.use("/api/dashboard", dashboardRedeRouter);
app.use("/api/dashboard", dashboardCpuRouter);

async function lerJsonGoldGeral(chaveRelativa) {
    const bucket = (process.env.AWS_BUCKET_GOLD || process.env.AWS_BUCKET || "").trim();
    const prefixo = (process.env.AWS_GOLD_PREFIX || process.env.GOLD_PREFIX || "")
        .trim()
        .replace(/^\/+|\/+$/g, "");
    const chave = prefixo ? `${prefixo}/${chaveRelativa}` : chaveRelativa;

    if (bucket) {
        const resposta = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: chave }));
        const conteudo = await resposta.Body.transformToString();
        return JSON.parse(conteudo);
    }

    const dirBase = process.env.TRACKCOMMERCE_DIR || path.join(__dirname, "track-commerce");
    const caminhoLocal = path.join(dirBase, "gold", ...chaveRelativa.split("/"));
    const conteudoLocal = await fs.readFile(caminhoLocal, "utf8");
    return JSON.parse(conteudoLocal);
}

function numeroNaoNegativo(valor, padrao = 0, maximo = Infinity) {
    const num = Number(valor);
    if (valor === null || valor === undefined || valor === "" || !Number.isFinite(num) || num < 0) {
        return padrao;
    }
    return num > maximo ? maximo : num;
}

function montarPayloadDashboardGeral(dash, hist, instancia) {
    const maquina = dash.maquina || {};
    const cpuAtual = (dash.cpu && dash.cpu.atual) || {};
    const ramAtual = (dash.ram && dash.ram.atual) || {};
    const discoAtual = (dash.disco && dash.disco.atual) || {};
    const redeAtual = (dash.rede && dash.rede.atual) || {};

    const processosBrutos = Array.isArray(dash.processos)
        ? dash.processos
        : (Array.isArray(dash.cpu && dash.cpu.processos_top5) ? dash.cpu.processos_top5 : []);

    const processos = processosBrutos
        .map((p) => {
            const pid = Number.parseInt(p && p.pid, 10);
            const nome = String((p && (p.nome || p.processo)) || "").trim();
            if (!Number.isInteger(pid) || pid < 0 || !nome) return null;
            return {
                pid,
                nome,
                cpu: numeroNaoNegativo(p.cpu !== undefined ? p.cpu : p.cpu_percent, 0),
                ram: numeroNaoNegativo(
                    p.ram !== undefined ? p.ram : (p.memory_percent !== undefined ? p.memory_percent : p.ram_percent),
                    0,
                    100
                )
            };
        })
        .filter(Boolean);

    return {
        ...dash,
        maquina: {
            ...maquina,
            hostname: maquina.hostname || maquina.nome || instancia.nome || instancia.identificador,
            ultimo_registro: maquina.ultimo_registro || new Date().toISOString().slice(0, 19).replace("T", " ")
        },
        cpu: {
            ...(dash.cpu || {}),
            atual: {
                ...cpuAtual,
                uso_percent: numeroNaoNegativo(cpuAtual.uso_percent, 0, 100)
            },
            historico: Array.isArray(hist && hist.cpu && hist.cpu.historico) ? hist.cpu.historico : []
        },
        ram: {
            ...(dash.ram || {}),
            atual: {
                ...ramAtual,
                uso_percent: numeroNaoNegativo(ramAtual.uso_percent, 0, 100),
                total_gb: numeroNaoNegativo(ramAtual.total_gb, 0),
                usada_gb: numeroNaoNegativo(ramAtual.usada_gb, 0),
                disponivel_gb: numeroNaoNegativo(ramAtual.disponivel_gb, 0)
            },
            historico: Array.isArray(hist && hist.ram && hist.ram.historico) ? hist.ram.historico : []
        },
        disco: {
            ...(dash.disco || {}),
            atual: {
                ...discoAtual,
                uso_percent: numeroNaoNegativo(discoAtual.uso_percent, 0, 100),
                total_gb: numeroNaoNegativo(discoAtual.total_gb, 0),
                usada_gb: numeroNaoNegativo(discoAtual.usada_gb, 0),
                livre_gb: numeroNaoNegativo(discoAtual.livre_gb, 0)
            },
            historico: Array.isArray(hist && hist.disco && hist.disco.historico) ? hist.disco.historico : []
        },
        rede: {
            ...(dash.rede || {}),
            atual: {
                ...redeAtual,
                download_bytes_s: numeroNaoNegativo(redeAtual.download_bytes_s, 0),
                upload_bytes_s: numeroNaoNegativo(redeAtual.upload_bytes_s, 0)
            },
            historico: Array.isArray(hist && hist.rede && hist.rede.historico) ? hist.rede.historico : []
        },
        processos
    };
}
app.use("/api/dashboard", dashboardRamRouter);

app.get("/api/dashboard/local", sessaoDashboard.exigir, async (req, res) => {
    try {
        const identificador = String((req.query && req.query.identificador) || "").trim();

        if (!identificador || identificador.length > 255) {
            return res.status(400).json({
                erro: "Identificador inválido"
            });
        }

        const autorizadas = await instanciaModel.pertenceAoUsuario(req.idUsuarioAutenticado, identificador);
        if (!autorizadas.length) return res.status(404).json({ erro: "Instância não encontrada" });

        const instancia = autorizadas[0];
        const idEmpresa = String(instancia.fk_empresa || "").replace(/[^a-zA-Z0-9_-]/g, "_");
        const idCanonico = String(instancia.identificador || identificador)
            .trim()
            .toLowerCase()
            .replace(/[-_]/g, "")
            .replace(/[^a-z0-9]/g, "");

        if (!idEmpresa || !idCanonico) {
            return res.status(400).json({ erro: "Identificador inválido" });
        }

        const baseRelativa = `${idEmpresa}/${idCanonico}`;
        const dash = await lerJsonGoldGeral(`${baseRelativa}/dashboard.json`);

        const dataRef = (dash.maquina && dash.maquina.data_referencia)
            || String((dash.maquina && dash.maquina.ultimo_registro) || "").slice(0, 10);

        let hist = null;
        if (/^\d{4}-\d{2}-\d{2}$/.test(dataRef)) {
            try {
                hist = await lerJsonGoldGeral(`${baseRelativa}/historico/${dataRef}.json`);
            } catch (erroHist) {
                const histAusente = erroHist.code === "ENOENT"
                    || erroHist.name === "NoSuchKey"
                    || erroHist.$metadata?.httpStatusCode === 404;
                if (!histAusente) {
                    console.warn("Aviso ao consultar histórico Gold:", erroHist.name || erroHist.message);
                }
            }
        }

        return res.json(montarPayloadDashboardGeral(dash, hist, instancia));

    } catch (erro) {
        if (erro.code === "ENOENT" || erro.name === "NoSuchKey" || erro.$metadata?.httpStatusCode === 404) {
            return res.status(404).json({ erro: "Métricas não disponíveis" });
        }
        console.error("Erro ao consultar métricas Gold:", erro.name || "Erro");

        return res.status(503).json({
            erro: "Não foi possível consultar as métricas"
        });
    }
});

//app.get("/api/dashboard/local", (req, res) => {
// const arquivo = path.join(
//__dirname,
//"dados-locais",
//  "dashboard-local.json"
//);

//  res.sendFile(arquivo);
//});


app.listen(PORTA_APP, function () {
    console.log(`
########  #####     ##      ######  ##   ##   ####    ######   ##   ##  ##   ##  ######  #####    ######  ######
   ##     ##  ##   ####    ##       ##  ##   ##  ##   ##  ##  ### ###  ### ###  ##      ##  ##  ##      ##
   ##     ##  ##  ##  ##   ##       ## ##   ##        ##  ##  #######  #######  ##      #####   ##      ##
   ##     #####   ######   ##       ####    ##        ##  ##  ## # ##  ## # ##  #####   ##  ##  ##      #####
   ##     ## ##   ##  ##   ##       ## ##   ##        ##  ##  ##   ##  ##   ##  ##      ##  ##  ##      ##
   ##     ##  ##  ##  ##   ##       ##  ##   ##  ##   ##  ##  ##   ##  ##   ##  ##      ##  ##  ##      ##
   ##     ##  ##  ##  ##    ######  ##   ##   ####    ######  ##   ##  ##   ##  ######  ##  ##   ######  ######
    \n\n\n                                                                                                 
    Servidor do seu site já está rodando! Acesse o caminho a seguir para visualizar .: http://${HOST_APP}:${PORTA_APP} :. \n\n
    Você está rodando sua aplicação em ambiente de .:${process.env.AMBIENTE_PROCESSO}:. \n\n
    \tSe .:desenvolvimento:. você está se conectando ao banco local. \n
    \tSe .:producao:. você está se conectando ao banco remoto. \n\n
    \t\tPara alterar o ambiente, comente ou descomente as linhas 1 ou 2 no arquivo 'app.js'\n\n`);
});
