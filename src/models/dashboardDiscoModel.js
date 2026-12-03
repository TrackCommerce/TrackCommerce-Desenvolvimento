var database = require("../database/config");

function buscarLimitesDisco(idInstancia) {
    return database.executar(`
        SELECT c.nome AS componente,
               COALESCE(ic.alerta_moderado, c.alerta_moderado_padrao) AS alerta_moderado,
               COALESCE(ic.alerta_critico, c.alerta_critico_padrao) AS alerta_critico
        FROM componente c
        LEFT JOIN instancia_componente ic
            ON ic.fk_componente = c.id_componente AND ic.fk_instancia = ? AND ic.ativo = 1
        WHERE (c.nome = 'Armazenamento' AND c.unidade_medida = '%')
           OR c.nome IN (
               'Leitura de Disco',
               'Escrita de Disco',
               'Disco - Latencia',
               'Disco - IOPS',
               'CPU - IOwait',
               'Swap - Paginacao'
           );
    `, [idInstancia]);
}

module.exports = { buscarLimitesDisco };
