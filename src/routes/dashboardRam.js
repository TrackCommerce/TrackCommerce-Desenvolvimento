var router = require("express").Router();
var { obterDadosRam } = require("../controllers/dashboardRamController");

router.get("/ram", obterDadosRam);

module.exports = router;