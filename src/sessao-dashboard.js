const crypto = require("crypto");

// Sessões mantidas apenas no processo; reiniciar o servidor exige novo login.
const sessoes = new Map();
const duracao = 8 * 60 * 60 * 1000;
const cookie = "trackcommerce_sessao";

function obterToken(req) {
    const item = (req.headers.cookie || "").split(";").map(v => v.trim())
        .find(v => v.startsWith(`${cookie}=`));
    return item ? item.slice(cookie.length + 1) : "";
}

function criar(req, res, idUsuario) {
    sessoes.delete(obterToken(req));
    const agora = Date.now();
    for (const [token, sessao] of sessoes) {
        if (sessao.expira <= agora) sessoes.delete(token);
    }
    const token = crypto.randomBytes(32).toString("hex");
    sessoes.set(token, { idUsuario, expira: agora + duracao });
    res.cookie(cookie, token, {
        httpOnly: true, sameSite: "strict", secure: req.secure,
        maxAge: duracao, path: "/"
    });
}

function exigir(req, res, next) {
    const token = obterToken(req);
    const sessao = sessoes.get(token);
    if (!sessao || sessao.expira <= Date.now()) {
        sessoes.delete(token);
        return res.status(401).json({ erro: "Sessão expirada. Entre novamente." });
    }
    req.idUsuarioAutenticado = sessao.idUsuario;
    next();
}

module.exports = { criar, exigir };
