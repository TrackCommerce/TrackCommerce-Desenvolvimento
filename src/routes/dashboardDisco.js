var router = require("express").Router();
var { obterDadosDisco } = require("../controllers/dashboardDiscoController");

router.get("/disco", obterDadosDisco);

module.exports = router;
