var database = require("../database/config");

function listarInstanciasDaEmpresa(idEmpresa) {
    return database.executar(`
        SELECT
            i.id_instancia,
            i.fk_empresa,
            i.nome,
            i.descricao,
            i.identificador,
            i.valor_por_established,
            i.ativo,
            e.razao_social AS empresa
        FROM instancia i
        INNER JOIN empresa e ON e.id_empresa = i.fk_empresa
        WHERE i.fk_empresa = ? AND i.ativo = 1
        ORDER BY i.nome ASC;
    `, [idEmpresa]);
}

function buscarInstanciaDaEmpresa(idInstancia, idEmpresa) {
    return database.executar(`
        SELECT
            i.id_instancia,
            i.fk_empresa,
            i.nome,
            i.descricao,
            i.identificador,
            i.valor_por_established,
            i.ativo,
            e.razao_social AS empresa
        FROM instancia i
        INNER JOIN empresa e ON e.id_empresa = i.fk_empresa
        WHERE i.id_instancia = ? AND i.fk_empresa = ?
        LIMIT 1;
    `, [idInstancia, idEmpresa]);
}

module.exports = {
    listarInstanciasDaEmpresa,
    buscarInstanciaDaEmpresa
};
