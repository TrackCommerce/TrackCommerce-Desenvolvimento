var express = require("express");
var router = express.Router();
var alertasController = require("../controllers/alertasController");

router.get("/empresa/:idEmpresa", alertasController.listarPorEmpresa);
router.get("/instancia/:idInstancia/retrospectiva", alertasController.retrospectivaInstancia);

module.exports = router;
