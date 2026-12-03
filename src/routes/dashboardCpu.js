var router = require("express").Router();
var { obterDadosCpu } = require("../controllers/dashboardCpuController");

router.get("/cpu", obterDadosCpu);

module.exports = router;
