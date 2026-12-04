var database = require("../database/config");

/**
 * Mapeamento centralizado dos componentes de rede no Banco de Dados.
 *
 * Quando novos componentes de rede forem inseridos na tabela `componente`
 * (e personalizados em `instancia_componente`), basta ajustar ou adicionar
 * os nomes exatos (`c.nome` ou `c.nome + " | " + c.metrica`) neste mapa
 * e na lista `NOMES_COMPONENTES_REDE_SELECT` abaixo.
 */
var MAPA_COMPONENTES_REDE_BD = {
    pingRotaExterna: {
        nomes: [
            "Latencia API Pagamento",
            "Latência API Pagamento",
            "Rede - Latencia",
            "Rede - Latência",
            "Rede - Ping Externo",
            "Ping Rota Externa",
            "Globalping - Latencia",
            "Globalping - Latência"
        ],
        metricas: ["tempo de resposta", "latencia", "latência", "ping externo", "ping rota externa"],
        unidadePadrao: "ms",
        operadorPadrao: ">="
    },
    conexoesEstablished: {
        nomes: [
            "Rede - Conexoes ESTABLISHED",
            "Rede - Conexões ESTABLISHED",
            "Rede - Conexoes Ativas",
            "Rede - Conexões Ativas",
            "Conexoes ESTABLISHED",
            "Conexões ESTABLISHED"
        ],
        metricas: ["conexoes established", "conexões established", "established", "conexoes ativas", "conexões ativas"],
        unidadePadrao: "%",
        operadorPadrao: "<="
    },
    perdaPacotesInterna: {
        nomes: [
            "Rede - Perda de Pacotes Local",
            "Rede - Perda de Pacotes Interna",
            "Rede - Perda de Pacotes",
            "Perda de Pacotes Local",
            "Perda de Pacotes Interna"
        ],
        metricas: ["perda de pacotes local", "perda de pacotes interna", "perda local", "perda de pacotes"],
        unidadePadrao: "pacotes",
        operadorPadrao: ">="
    },
    perdaPacotesExterna: {
        nomes: [
            "Rede - Perda de Pacotes Externa",
            "Globalping - Perda de Pacotes",
            "Perda de Pacotes Externa"
        ],
        metricas: ["perda de pacotes externa", "perda externa", "globalping perda"],
        unidadePadrao: "pacotes",
        operadorPadrao: ">="
    },
    volumeDownload: {
        nomes: [
            "Rede - Download",
            "Rede - Volume Download",
            "Volume Download"
        ],
        metricas: ["banda de download", "volume de download", "volume download", "download"],
        unidadePadrao: "MB/m",
        operadorPadrao: ">="
    },
    volumeUpload: {
        nomes: [
            "Rede - Upload",
            "Rede - Volume Upload",
            "Volume Upload"
        ],
        metricas: ["banda de upload", "volume de upload", "volume upload", "upload"],
        unidadePadrao: "MB/m",
        operadorPadrao: ">="
    },
    pacotesDownload: {
        nomes: [
            "Rede - Pacotes Download",
            "Pacotes de Rede - Download",
            "Pacotes Download"
        ],
        metricas: ["pacotes download", "pacotes de rede download", "pacotes recebidos"],
        unidadePadrao: "mil pacotes",
        operadorPadrao: "<="
    },
    pacotesUpload: {
        nomes: [
            "Rede - Pacotes Upload",
            "Pacotes de Rede - Upload",
            "Pacotes Upload"
        ],
        metricas: ["pacotes upload", "pacotes de rede upload", "pacotes enviados"],
        unidadePadrao: "mil pacotes",
        operadorPadrao: "<="
    }
};

/**
 * Consulta de limites de alerta de rede no MySQL (`componente` + `instancia_componente`).
 * Caso os nomes finais cadastrados no BD sigam outro padrão, basta atualizar a cláusula WHERE abaixo
 * e o objeto `MAPA_COMPONENTES_REDE_BD` acima.
 */
var SQL_BUSCAR_LIMITES_REDE = `
    SELECT c.id_componente,
           c.nome AS componente,
           c.metrica,
           c.unidade_medida,
           COALESCE(ic.alerta_moderado, c.alerta_moderado_padrao) AS alerta_moderado,
           COALESCE(ic.alerta_critico, c.alerta_critico_padrao) AS alerta_critico,
           CASE WHEN ic.id_instancia_componente IS NOT NULL THEN 1 ELSE 0 END AS personalizado
    FROM componente c
    LEFT JOIN instancia_componente ic
        ON ic.fk_componente = c.id_componente
       AND ic.fk_instancia = ?
       AND ic.ativo = 1
    WHERE (
           LOWER(c.nome) LIKE '%rede%'
        OR LOWER(c.nome) LIKE '%latenc%'
        OR LOWER(c.nome) LIKE '%ping%'
        OR LOWER(c.nome) LIKE '%pacote%'
        OR LOWER(c.nome) LIKE '%conex%'
        OR LOWER(c.nome) LIKE '%globalping%'
    )
      AND LOWER(c.nome) NOT LIKE '%disco%'
      AND LOWER(c.nome) NOT LIKE '%cpu%'
      AND LOWER(c.nome) NOT LIKE '%ram%'
      AND LOWER(c.nome) NOT LIKE '%swap%'
    ORDER BY c.id_componente ASC;
`;

function buscarInstanciaPorIdentificador(identificadorNormalizado) {
    return database.executar(`
        SELECT i.id_instancia,
               i.fk_empresa AS id_empresa,
               i.nome,
               i.descricao,
               i.identificador,
               i.ativo,
               e.razao_social AS empresa
        FROM instancia i
        INNER JOIN empresa e ON e.id_empresa = i.fk_empresa
        WHERE REPLACE(REPLACE(LOWER(i.identificador), '-', ''), '_', '') = ?
        LIMIT 1;
    `, [identificadorNormalizado]);
}

function buscarPrimeiraInstanciaAtivaEmpresa(idEmpresa) {
    return database.executar(`
        SELECT i.id_instancia,
               i.fk_empresa AS id_empresa,
               i.nome,
               i.descricao,
               i.identificador,
               i.ativo,
               e.razao_social AS empresa
        FROM instancia i
        INNER JOIN empresa e ON e.id_empresa = i.fk_empresa
        WHERE i.fk_empresa = ?
          AND i.ativo = 1
        ORDER BY i.id_instancia ASC
        LIMIT 1;
    `, [idEmpresa]);
}

function buscarLimitesRede(idInstancia) {
    return database.executar(SQL_BUSCAR_LIMITES_REDE, [idInstancia]);
}

module.exports = {
    MAPA_COMPONENTES_REDE_BD,
    buscarInstanciaPorIdentificador,
    buscarPrimeiraInstanciaAtivaEmpresa,
    buscarLimitesRede
};
