var express = require("express");
var router = express.Router();
var alertasController = require("../controllers/alertasController");

router.get("/empresa/:idEmpresa", alertasController.listarPorEmpresa);
router.get("/empresa/:idEmpresa/relatorios", alertasController.listarRelatoriosEmpresa);
router.get("/empresa/:idEmpresa/relatorio-pdf", alertasController.baixarRelatorioPdfEmpresa);
router.get("/instancia/:idInstancia/retrospectiva", alertasController.retrospectivaInstancia);
router.get("/instancia/:idInstancia/relatorio-pdf", alertasController.baixarRelatorioPdf);

module.exports = router;
