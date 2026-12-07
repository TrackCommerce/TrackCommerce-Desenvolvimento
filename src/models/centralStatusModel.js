var database = require("../database/config");

/**
 * Busca os dados básicos e o cargo de um usuário para validar o acesso à Central de Status.
 */
function buscarUsuarioParaAcesso(idUsuario) {
    var idNumerico = Number(idUsuario);
    if (!Number.isInteger(idNumerico) || idNumerico <= 0) {
        return Promise.resolve([]);
    }

    var instrucaoSql = `
        SELECT
            u.id_usuario,
            u.nome,
            u.email,
            u.fk_empresa,
            u.fk_cargo,
            c.nome_cargo,
            c.nivel
        FROM usuario u
        LEFT JOIN cargo c ON u.fk_cargo = c.id_cargo
        WHERE u.id_usuario = ?
        LIMIT 1;
    `;
    console.log("Executando a instrução SQL (Central de Status): \n" + instrucaoSql);
    return database.executar(instrucaoSql, [idNumerico]);
}

/**
 * Lista todas as instâncias da empresa (ativas e inativas) para isolamento e regra de fechamento na Central de Status.
 * Não realiza cálculos de valor_por_established (responsabilidade do pricing.py).
 */
function listarInstanciasEmpresa(idEmpresa) {
    var idNumerico = Number(idEmpresa);
    if (!Number.isInteger(idNumerico) || idNumerico <= 0) {
        return Promise.resolve([]);
    }

    var instrucaoSql = `
        SELECT
            i.id_instancia,
            i.fk_empresa,
            i.nome,
            i.descricao,
            i.identificador,
            i.ativo,
            e.razao_social AS empresa
        FROM instancia i
        INNER JOIN empresa e ON e.id_empresa = i.fk_empresa
        WHERE i.fk_empresa = ?
        ORDER BY i.nome ASC;
    `;
    console.log("Executando a instrução SQL (Central de Status - Instâncias): \n" + instrucaoSql);
    return database.executar(instrucaoSql, [idNumerico]);
}

module.exports = {
    buscarUsuarioParaAcesso,
    listarInstanciasEmpresa
};
