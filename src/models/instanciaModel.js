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
    const idCanonico = String(identificador || "").trim().toLowerCase().replace(/[-_]/g, "");
    return database.executar(`
        SELECT i.id_instancia, i.fk_empresa, i.identificador, i.nome FROM instancia i
        JOIN usuario u ON u.fk_empresa = i.fk_empresa
        WHERE u.id_usuario = ? AND LOWER(REPLACE(REPLACE(i.identificador, '_', ''), '-', '')) = ?
        LIMIT 1`, [id, idCanonico]);
}

function buscarPorIdDoUsuario(idUsuario, idInstancia) {
    var instrucaoSql = `
        SELECT i.id_instancia,
               i.nome,
               i.descricao,
               i.identificador,
               i.ativo,
               i.fk_empresa
        FROM instancia AS i
        JOIN usuario AS u ON u.fk_empresa = i.fk_empresa
        WHERE u.id_usuario = ? AND i.id_instancia = ?
        LIMIT 1;
    `;
    return database.executar(instrucaoSql, [idUsuario, idInstancia]);
}

function listarRegrasAlerta(idInstancia) {
    var instrucaoSql = `
        SELECT c.id_componente,
               c.nome,
               c.metrica,
               c.unidade_medida,
               c.alerta_moderado_padrao,
               c.alerta_critico_padrao,
               COALESCE(ic.alerta_moderado, c.alerta_moderado_padrao) AS alerta_moderado,
               COALESCE(ic.alerta_critico, c.alerta_critico_padrao) AS alerta_critico,
               COALESCE(ic.ativo, 1) AS ativo
        FROM componente AS c
        LEFT JOIN instancia_componente AS ic
               ON ic.fk_componente = c.id_componente
              AND ic.fk_instancia = ?
        ORDER BY c.id_componente ASC;
    `;
    return database.executar(instrucaoSql, [idInstancia]);
}

function listarCatalogoComponentes() {
    var instrucaoSql = `
        SELECT id_componente,
               nome,
               metrica,
               unidade_medida,
               alerta_moderado_padrao,
               alerta_critico_padrao
        FROM componente
        ORDER BY id_componente ASC;
    `;
    return database.executar(instrucaoSql);
}

function editar(idInstancia, nome, identificador, descricao) {
    var instrucao = `
        UPDATE instancia
        SET nome = ?,
            identificador = ?,
            descricao = ?
        WHERE id_instancia = ?;
    `;
    return database.executar(instrucao, [nome, identificador, descricao, idInstancia]);
}

function salvarRegraAlerta(idInstancia, idComponente, alertaModerado, alertaCritico, ativo) {
    var instrucao = `
        INSERT INTO instancia_componente (
            fk_instancia,
            fk_componente,
            alerta_moderado,
            alerta_critico,
            ativo
        ) VALUES (?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
            alerta_moderado = VALUES(alerta_moderado),
            alerta_critico = VALUES(alerta_critico),
            ativo = VALUES(ativo);
    `;
    return database.executar(instrucao, [
        idInstancia,
        idComponente,
        alertaModerado,
        alertaCritico,
        ativo ? 1 : 0
    ]);
}

function remover(idInstancia) {
    var instrucao = `
        DELETE FROM instancia
        WHERE id_instancia = ?;
    `;
    return database.executar(instrucao, [idInstancia]);
}

module.exports = {
    listar,
    pertenceAoUsuario,
    buscarPorIdDoUsuario,
    listarRegrasAlerta,
    listarCatalogoComponentes,
    editar,
    salvarRegraAlerta,
    remover
}
