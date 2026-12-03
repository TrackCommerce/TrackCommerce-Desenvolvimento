var router = require("express").Router();
var { obterDadosRede } = require("../controllers/dashboardRedeController");

router.get("/rede", obterDadosRede);

module.exports = router;
