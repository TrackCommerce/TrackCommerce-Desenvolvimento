var database = require("../database/config");

function buscarEmpresaPorId(idEmpresa) {
    return database.executar(`
        SELECT id_empresa, razao_social, token_instalacao
        FROM empresa
        WHERE id_empresa = ?;
    `, [idEmpresa]);
}

function definirTokenInstalacao(idEmpresa, token) {
    return database.executar(`
        UPDATE empresa
        SET token_instalacao = COALESCE(token_instalacao, ?)
        WHERE id_empresa = ?;
    `, [token, idEmpresa]);
}

function buscarEmpresaPorToken(token) {
    return database.executar(`
        SELECT id_empresa, razao_social
        FROM empresa
        WHERE token_instalacao = ?;
    `, [token]);
}

function buscarInstanciaPorIdentificador(identificador) {
    return database.executar(`
        SELECT id_instancia, fk_empresa, nome, identificador, ativo
        FROM instancia
        WHERE identificador = ?;
    `, [identificador]);
}

function cadastrarInstanciaAutomatica(empresa, nome, descricao, identificador) {
    return database.executar(`
        INSERT INTO instancia (fk_empresa, nome, descricao, identificador, ativo)
        VALUES (?, ?, ?, ?, 1);
    `, [empresa, nome, descricao, identificador]);
}

function reativarInstancia(idInstancia, empresa, nome, descricao) {
    return database.executar(`
        UPDATE instancia
        SET nome = ?, descricao = ?, ativo = 1
        WHERE id_instancia = ? AND fk_empresa = ?;
    `, [nome, descricao, idInstancia, empresa]);
}

async function vincularComponentesPadrao(idInstancia, vcpus) {
    var vcpusValido = Number.isSafeInteger(vcpus) && vcpus > 0 && vcpus <= 1024 ? vcpus : null;
    var loadModerado = vcpusValido ? Number((vcpusValido * 1.0).toFixed(2)) : null;
    var loadCritico = vcpusValido ? Number((vcpusValido * 1.5).toFixed(2)) : null;

    await database.executar(`
        INSERT IGNORE INTO instancia_componente (
            fk_instancia,
            fk_componente,
            alerta_moderado,
            alerta_critico,
            ativo
        )
        SELECT ?,
               c.id_componente,
               CASE WHEN c.nome = 'CPU - Load Average' THEN COALESCE(?, c.alerta_moderado_padrao) ELSE c.alerta_moderado_padrao END,
               CASE WHEN c.nome = 'CPU - Load Average' THEN COALESCE(?, c.alerta_critico_padrao) ELSE c.alerta_critico_padrao END,
               1
        FROM componente c;
    `, [idInstancia, loadModerado, loadCritico]);

    if (vcpusValido) {
        // Atualiza instâncias já existentes que ainda mantêm o padrão fixo do banco, preservando edições manuais.
        await database.executar(`
            UPDATE instancia_componente ic
            INNER JOIN componente c ON c.id_componente = ic.fk_componente
            SET ic.alerta_moderado = ?,
                ic.alerta_critico = ?
            WHERE ic.fk_instancia = ?
              AND c.nome = 'CPU - Load Average'
              AND ic.alerta_moderado = c.alerta_moderado_padrao
              AND ic.alerta_critico = c.alerta_critico_padrao;
        `, [loadModerado, loadCritico, idInstancia]);
    }
}

function listarInstanciasParaPricing() {
    return database.executar(`
        SELECT i.id_instancia,
               i.identificador,
               i.nome,
               i.valor_por_established,
               i.ativo,
               e.id_empresa,
               e.razao_social AS empresa
        FROM instancia AS i
        INNER JOIN empresa AS e ON e.id_empresa = i.fk_empresa
        WHERE i.ativo = 1;
    `);
}

function buscarInstanciaComEmpresaPorIdentificador(identificadorNormalizado) {
    return database.executar(`
        SELECT
            i.id_instancia,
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

module.exports = {
    buscarEmpresaPorId,
    definirTokenInstalacao,
    buscarEmpresaPorToken,
    buscarInstanciaPorIdentificador,
    cadastrarInstanciaAutomatica,
    reativarInstancia,
    vincularComponentesPadrao,
    listarInstanciasParaPricing,
    buscarInstanciaComEmpresaPorIdentificador
};
