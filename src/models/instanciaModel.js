var database = require("../database/config");

function listar(id) {
    console.log("ACESSEI O INSTANCIA MODEL \n \n\t\t >> Se aqui der erro de 'Error: connect ECONNREFUSED',\n \t\t >> verifique suas credenciais de acesso ao banco\n \t\t >> e se o servidor de seu BD está rodando corretamente. \n")

    var instrucaoSql = `
        SELECT i.id_instancia, 
               i.nome,
               i.descricao,
               i.identificador,
               i.ativo,
               i.fk_empresa
        FROM instancia AS i
        JOIN empresa AS e ON i.fk_empresa = e.id_empresa
        JOIN usuario AS u ON u.fk_empresa = e.id_empresa
        WHERE u.id_usuario = ?;
    `;
    console.log("Executando a instrução SQL: \n" + instrucaoSql);
    return database.executar(instrucaoSql, [id]);
}

function pertenceAoUsuario(id, identificador) {
    return database.executar(`
        SELECT i.id_instancia FROM instancia i
        JOIN usuario u ON u.fk_empresa = i.fk_empresa
        WHERE u.id_usuario = ? AND REPLACE(i.identificador, '_', '-') = ?
        LIMIT 1`, [id, identificador.replace(/_/g, "-")]);
}

function editar(idInstancia, nome, identificador, descricao) {
    console.log("ACESSEI O INSTANCIA MODEL \n \n\t\t >> Se aqui der erro de 'Error: connect ECONNREFUSED',\n \t\t >> verifique suas credenciais de acesso ao banco\n \t\t >> e se o servidor de seu BD está rodando corretamente. \n\n function editar():", idInstancia, nome, identificador, descricao);

    var instrucao = `
        UPDATE instancia 
        SET nome = '${nome}', 
            identificador = '${identificador}', 
            descricao = '${descricao}'
        WHERE id_instancia = ${idInstancia};
    `;

    console.log("Executando a instrução SQL: \n" + instrucao);

    return database.executar(instrucao);
}

module.exports = {
    listar,
    pertenceAoUsuario,
    editar
}
