var express = require("express");
var router = express.Router();
var instanciaController = require("../controllers/instanciaController");
var sessaoDashboard = require("../sessao-dashboard");

router.get(`/listar/:id`, sessaoDashboard.exigir, function(req,res) {
    instanciaController.listar(req,res)
})

router.get("/detalhes/:idInstancia", sessaoDashboard.exigir, function (req, res) {
    instanciaController.detalhes(req, res);
});

router.put("/editar/:idInstancia", sessaoDashboard.exigir, function (req, res) {
    instanciaController.editar(req, res);
});

router.delete("/remover/:idInstancia", sessaoDashboard.exigir, function (req, res) {
    instanciaController.remover(req, res);
});


module.exports = router;
