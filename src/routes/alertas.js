var express = require("express");
var router = express.Router();
var alertasController = require("../controllers/alertasController");

router.get("/empresa/:idEmpresa", alertasController.listarPorEmpresa);
router.get("/empresa/:idEmpresa/relatorios", alertasController.listarRelatoriosEmpresa);
router.get("/instancia/:idInstancia/retrospectiva", alertasController.retrospectivaInstancia);
router.get("/instancia/:idInstancia/relatorio-pdf", alertasController.baixarRelatorioPdf);

module.exports = router;
