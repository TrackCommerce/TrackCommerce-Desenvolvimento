/**
 * Gerador de Relatório Executivo — Retrospectiva dos Últimos 30 Dias (PDF)
 * Renderização 100% em JavaScript no navegador usando jsPDF + jspdf-autotable.
 *
 * Página 1: Visão Executiva (Foco: Geraldo — Gestor de Infraestrutura/TI)
 *   - Farol de Saúde do Servidor + 4 Mini-Faróis por Componente
 *   - KPIs dos últimos 30 dias (Estabilidade, Alertas, MTTR, Tendência da Quinzena, Billing)
 *   - Dois gráficos de 100% de quadrados (Waffle 10x10):
 *       W1: Distribuição de Alertas por Componente
 *       W2: Saúde do Tempo nos Últimos 30 Dias
 *   - Destaques e Recomendações em linguagem abstraída
 *
 * Página 2: Anexo Operacional (Apoio: Luciana — Analista de Infraestrutura/TI)
 *   - Resumo por componente e lista dos incidentes dos últimos 30 dias
 */

(function (global) {
    const CORES_RGB = {
        navy: [20, 33, 61],
        laranja: [255, 90, 31],
        textoEscuro: [30, 41, 59],
        textoCinza: [100, 116, 139],
        borda: [226, 232, 240],
        fundoCard: [248, 250, 252],
        branco: [255, 255, 255],
        verde: [16, 185, 129],
        verdeSuave: [209, 250, 229],
        amarelo: [245, 158, 11],
        amareloSuave: [254, 243, 199],
        vermelho: [239, 68, 68],
        vermelhoSuave: [254, 226, 226],
        cinzaLuz: [203, 213, 225]
    };

    function hexParaRgb(hex) {
        const limpo = String(hex || "#64748b").replace("#", "");
        if (limpo.length !== 6) return [100, 116, 139];
        return [
            parseInt(limpo.slice(0, 2), 16),
            parseInt(limpo.slice(2, 4), 16),
            parseInt(limpo.slice(4, 6), 16)
        ];
    }

    function rgbFarol(cor) {
        if (cor === "vermelho") return CORES_RGB.vermelho;
        if (cor === "amarelo") return CORES_RGB.amarelo;
        return CORES_RGB.verde;
    }

    function rgbFarolSuave(cor) {
        if (cor === "vermelho") return CORES_RGB.vermelhoSuave;
        if (cor === "amarelo") return CORES_RGB.amareloSuave;
        return CORES_RGB.verdeSuave;
    }

    function nomeArquivoSeguro(texto) {
        return String(texto || "servidor")
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .replace(/[^a-zA-Z0-9_-]+/g, "-")
            .replace(/^-+|-+$/g, "")
            .toLowerCase() || "servidor";
    }

    function desenharFarolPrincipal(doc, x, y, w, h, farolGeral) {
        // Caixa externa
        doc.setFillColor(...CORES_RGB.fundoCard);
        doc.setDrawColor(...CORES_RGB.borda);
        doc.roundedRect(x, y, w, h, 3, 3, "FD");

        // Corpo do semáforo à esquerda
        const sx = x + 6;
        const sy = y + 4;
        const sw = 12;
        const sh = h - 8;
        doc.setFillColor(...CORES_RGB.navy);
        doc.roundedRect(sx, sy, sw, sh, 3, 3, "F");

        const luzes = ["vermelho", "amarelo", "verde"];
        const espaco = sh / 3;
        luzes.forEach((luz, idx) => {
            const cy = sy + espaco * idx + espaco / 2;
            const ativa = farolGeral.cor === luz;
            if (ativa) {
                doc.setFillColor(...rgbFarol(luz));
            } else {
                doc.setFillColor(51, 65, 85);
            }
            doc.circle(sx + sw / 2, cy, 3.3, "F");
        });

        // Texto e status ao lado do semáforo
        const tx = sx + sw + 6;
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8);
        doc.setTextColor(...CORES_RGB.textoCinza);
        doc.text("FAROL DE SAÚDE (ÚLTIMOS 30 DIAS)", tx, y + 7);

        // Badge colorido com o status
        const badgeRgb = rgbFarol(farolGeral.cor);
        const badgeSuave = rgbFarolSuave(farolGeral.cor);
        doc.setFillColor(...badgeSuave);
        doc.roundedRect(tx, y + 9.5, 34, 7.5, 2, 2, "F");
        doc.setFont("helvetica", "bold");
        doc.setFontSize(10);
        doc.setTextColor(...badgeRgb);
        doc.text(String(farolGeral.status || "Estável").toUpperCase(), tx + 3, y + 14.8);

        // Frase resumo abstraída
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8.5);
        doc.setTextColor(...CORES_RGB.textoEscuro);
        const linhas = doc.splitTextToSize(farolGeral.resumo || "", w - (tx - x) - 5);
        doc.text(linhas, tx, y + 22);
    }

    function desenharMiniFaroisComponentes(doc, x, y, w, h, faroisComponentes) {
        doc.setFillColor(...CORES_RGB.fundoCard);
        doc.setDrawColor(...CORES_RGB.borda);
        doc.roundedRect(x, y, w, h, 3, 3, "FD");

        doc.setFont("helvetica", "bold");
        doc.setFontSize(8);
        doc.setTextColor(...CORES_RGB.textoCinza);
        doc.text("FAROL POR COMPONENTE (30 DIAS)", x + 5, y + 7);

        const lista = (faroisComponentes || []).slice(0, 4);
        const linhaH = (h - 11) / Math.max(1, lista.length);

        lista.forEach((comp, idx) => {
            const cy = y + 12 + idx * linhaH;
            doc.setFillColor(...rgbFarol(comp.cor));
            doc.circle(x + 8, cy, 2.2, "F");

            doc.setFont("helvetica", "bold");
            doc.setFontSize(8.5);
            doc.setTextColor(...CORES_RGB.textoEscuro);
            doc.text(comp.nome, x + 13, cy + 1);

            doc.setFont("helvetica", "normal");
            doc.setFontSize(8);
            doc.setTextColor(...rgbFarol(comp.cor));
            const resumoComp = `${comp.status} (${comp.total})`;
            doc.text(resumoComp, x + w - 5, cy + 1, { align: "right" });
        });
    }

    function desenharCardsKPI(doc, x, y, w, kpis, financeiro) {
        const cards = [
            {
                titulo: "ESTABILIDADE (30D)",
                valor: `${Number(kpis.estabilidadePct || 0).toFixed(1)}%`,
                sub: "sem alerta crítico",
                cor: kpis.estabilidadePct >= 99 ? CORES_RGB.verde : (kpis.estabilidadePct >= 95 ? CORES_RGB.amarelo : CORES_RGB.vermelho)
            },
            {
                titulo: "TOTAL DE ALERTAS",
                valor: String(kpis.totalAlertas || 0),
                sub: `${kpis.criticos || 0} críticos • ${kpis.avisos || 0} avisos`,
                cor: CORES_RGB.navy
            },
            {
                titulo: "TEMPO MÉDIO NORMALIZ.",
                valor: kpis.tempoMedioNormalizacaoTexto || "N/A",
                sub: `${Number(kpis.taxaResolucaoPct || 0).toFixed(0)}% resolvidos`,
                cor: CORES_RGB.textoEscuro
            },
            {
                titulo: "TENDÊNCIA DA QUINZENA",
                valor: kpis.tendenciaQuinzena.direcao === "melhora"
                    ? "Melhorando"
                    : (kpis.tendenciaQuinzena.direcao === "piora" ? "Em alta" : "Estável"),
                sub: kpis.tendenciaQuinzena.texto || "",
                cor: kpis.tendenciaQuinzena.direcao === "melhora"
                    ? CORES_RGB.verde
                    : (kpis.tendenciaQuinzena.direcao === "piora" ? CORES_RGB.vermelho : CORES_RGB.textoCinza)
            }
        ];

        if (financeiro && financeiro.impactoTotalDowntime30d !== null) {
            cards.push({
                titulo: "IMPACTO ESTIMADO (30D)",
                valor: `US$ ${Number(financeiro.impactoTotalDowntime30d).toFixed(2)}`,
                sub: `${financeiro.downtimeMinutos30d} min downtime`,
                cor: CORES_RGB.laranja
            });
        }

        const gap = 3;
        const cardW = (w - gap * (cards.length - 1)) / cards.length;
        const cardH = 22;

        cards.forEach((c, idx) => {
            const cx = x + idx * (cardW + gap);
            doc.setFillColor(...CORES_RGB.branco);
            doc.setDrawColor(...CORES_RGB.borda);
            doc.roundedRect(cx, y, cardW, cardH, 2.5, 2.5, "FD");

            doc.setFont("helvetica", "bold");
            doc.setFontSize(6.5);
            doc.setTextColor(...CORES_RGB.textoCinza);
            doc.text(c.titulo, cx + 3, y + 5.5);

            doc.setFont("helvetica", "bold");
            doc.setFontSize(cards.length > 4 ? 11 : 13);
            doc.setTextColor(...c.cor);
            doc.text(c.valor, cx + 3, y + 13.2);

            doc.setFont("helvetica", "normal");
            doc.setFontSize(6.5);
            doc.setTextColor(...CORES_RGB.textoCinza);
            const subLinhas = doc.splitTextToSize(c.sub, cardW - 6);
            doc.text(subLinhas[0] || "", cx + 3, y + 19);
        });

        return cardH;
    }

    /**
     * Desenha um gráfico de 100% de quadrados (Waffle Chart 10x10 = 100 quadradinhos)
     * com legenda limpa à direita.
     */
    function desenharWaffle10x10(doc, x, y, w, h, titulo, subtitulo, segmentos) {
        doc.setFillColor(...CORES_RGB.fundoCard);
        doc.setDrawColor(...CORES_RGB.borda);
        doc.roundedRect(x, y, w, h, 3, 3, "FD");

        doc.setFont("helvetica", "bold");
        doc.setFontSize(8);
        doc.setTextColor(...CORES_RGB.navy);
        doc.text(titulo, x + 5, y + 7);

        doc.setFont("helvetica", "normal");
        doc.setFontSize(7);
        doc.setTextColor(...CORES_RGB.textoCinza);
        doc.text(subtitulo, x + 5, y + 11.2);

        // Montar vetor de 100 células com a cor de cada segmento
        const celulas = [];
        (segmentos || []).forEach(seg => {
            const qtd = Math.max(0, Number(seg.quadrados) || 0);
            const rgb = hexParaRgb(seg.corHex);
            for (let i = 0; i < qtd && celulas.length < 100; i++) {
                celulas.push(rgb);
            }
        });
        while (celulas.length < 100) {
            celulas.push(CORES_RGB.cinzaLuz);
        }

        // Grade 10x10
        const gx = x + 5;
        const gy = y + 15;
        const tamCelula = 3.5;
        const gapCelula = 0.85;

        for (let idx = 0; idx < 100; idx++) {
            const linha = Math.floor(idx / 10);
            const coluna = idx % 10;
            const cx = gx + coluna * (tamCelula + gapCelula);
            const cy = gy + linha * (tamCelula + gapCelula);
            doc.setFillColor(...celulas[idx]);
            doc.roundedRect(cx, cy, tamCelula, tamCelula, 0.7, 0.7, "F");
        }

        // Legenda à direita da grade
        const lx = gx + 10 * (tamCelula + gapCelula) + 4;
        const lw = x + w - lx - 3;
        let ly = gy + 3;

        (segmentos || []).forEach(seg => {
            doc.setFillColor(...hexParaRgb(seg.corHex));
            doc.roundedRect(lx, ly - 2.6, 3, 3, 0.6, 0.6, "F");

            doc.setFont("helvetica", "bold");
            doc.setFontSize(7.5);
            doc.setTextColor(...CORES_RGB.textoEscuro);
            const nomeLinhas = doc.splitTextToSize(seg.nome, lw - 5);
            doc.text(nomeLinhas[0] || "", lx + 4.5, ly);

            doc.setFont("helvetica", "normal");
            doc.setFontSize(7);
            doc.setTextColor(...CORES_RGB.textoCinza);
            const extra = seg.quantidade !== undefined
                ? `${seg.percentual}% (${seg.quantidade})`
                : `${seg.percentual}% (${seg.quadrados} quad.)`;
            doc.text(extra, lx + 4.5, ly + 3.6);
            ly += 10.5;
        });
    }

    function desenharRodapes(doc, dados) {
        const totalPaginas = doc.getNumberOfPages();
        for (let p = 1; p <= totalPaginas; p++) {
            doc.setPage(p);
            doc.setDrawColor(...CORES_RGB.borda);
            doc.line(14, 286, 196, 286);
            doc.setFont("helvetica", "normal");
            doc.setFontSize(7.5);
            doc.setTextColor(...CORES_RGB.textoCinza);
            doc.text(
                `TrackCommerce • Retrospectiva 30 dias (${dados.periodo.inicioFormatado} a ${dados.periodo.fimFormatado})`,
                14,
                291
            );
            doc.text(`Página ${p} de ${totalPaginas}`, 196, 291, { align: "right" });
        }
    }

    function montarDocumentoPDF(dados) {
        if (!global.jspdf || !global.jspdf.jsPDF) {
            throw new Error("Biblioteca jsPDF não carregada. Verifique sua conexão ou recarregue a página.");
        }

        const { jsPDF } = global.jspdf;
        const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
        const margem = 14;
        const larguraUtil = 210 - margem * 2; // 182mm

        // ==================== PÁGINA 1: VISÃO EXECUTIVA (GERALDO) ====================
        // Banner superior
        doc.setFillColor(...CORES_RGB.navy);
        doc.rect(0, 0, 210, 34, "F");
        doc.setFillColor(...CORES_RGB.laranja);
        doc.rect(0, 34, 210, 1.8, "F");

        doc.setFont("helvetica", "bold");
        doc.setFontSize(16);
        doc.setTextColor(...CORES_RGB.branco);
        doc.text("TrackCommerce — Retrospectiva Mensal (30 dias)", margem, 13);

        doc.setFont("helvetica", "normal");
        doc.setFontSize(9.5);
        doc.setTextColor(226, 232, 240);
        doc.text(`Servidor: ${dados.servidor.nome}  |  Empresa: ${dados.servidor.empresa}`, margem, 21);

        doc.setFontSize(8.5);
        doc.text(
            `Período analisado: ${dados.periodo.inicioFormatado} até ${dados.periodo.fimFormatado}  •  Emitido em: ${dados.periodo.emitidoEm}`,
            margem,
            28
        );

        let y = 41;

        // Faixa opcional de ficha técnica (quando atual.json existe no Gold)
        if (dados.servidor.fichaTecnica) {
            const ft = dados.servidor.fichaTecnica;
            const partes = [];
            if (ft.os) partes.push(`SO: ${ft.os}`);
            if (ft.nucleosLogicos) partes.push(`vCPUs: ${ft.nucleosLogicos}`);
            if (ft.ramTotalGb) partes.push(`RAM: ${ft.ramTotalGb} GB`);
            if (ft.discoTotalGb) partes.push(`Disco: ${ft.discoTotalGb} GB`);
            if (ft.usoAtual && ft.usoAtual.cpu !== null) {
                partes.push(`Foto atual: CPU ${ft.usoAtual.cpu}% • RAM ${ft.usoAtual.ram ?? "-"}% • Disco ${ft.usoAtual.disco ?? "-"}%`);
            }
            if (partes.length > 0) {
                doc.setFillColor(241, 245, 249);
                doc.roundedRect(margem, y, larguraUtil, 8, 2, 2, "F");
                doc.setFont("helvetica", "normal");
                doc.setFontSize(7.5);
                doc.setTextColor(...CORES_RGB.textoEscuro);
                doc.text(partes.join("   |   "), margem + 3, y + 5.2);
                y += 11;
            }
        }

        // Farol Principal + Mini-Faróis por Componente
        const hFarol = 36;
        const wFarolPrincipal = 104;
        const wMiniFarois = larguraUtil - wFarolPrincipal - 4;
        desenharFarolPrincipal(doc, margem, y, wFarolPrincipal, hFarol, dados.farolGeral);
        desenharMiniFaroisComponentes(doc, margem + wFarolPrincipal + 4, y, wMiniFarois, hFarol, dados.faroisComponentes);
        y += hFarol + 5;

        // Cards KPI
        const hKpi = desenharCardsKPI(doc, margem, y, larguraUtil, dados.kpis, dados.financeiro);
        y += hKpi + 6;

        // Dois Gráficos de 100% de Quadrados (Waffle 10x10) lado a lado
        const hWaffle = 63;
        const wWaffle = (larguraUtil - 4) / 2;
        desenharWaffle10x10(
            doc,
            margem,
            y,
            wWaffle,
            hWaffle,
            "DISTRIBUIÇÃO DE ALERTAS (100%)",
            "Cada quadrado = 1% dos alertas nos 30 dias",
            dados.waffleComponentes.segmentos
        );
        desenharWaffle10x10(
            doc,
            margem + wWaffle + 4,
            y,
            wWaffle,
            hWaffle,
            "SAÚDE DO TEMPO NOS 30 DIAS (100%)",
            "Cada quadrado = 1% do período monitorado",
            dados.waffleTempo.segmentos
        );
        y += hWaffle + 6;

        // Síntese Executiva & Recomendações (linguagem abstraída para o Geraldo)
        const hResumo = 276 - y;
        doc.setFillColor(...CORES_RGB.fundoCard);
        doc.setDrawColor(...CORES_RGB.borda);
        doc.roundedRect(margem, y, larguraUtil, Math.max(40, hResumo), 3, 3, "FD");

        doc.setFont("helvetica", "bold");
        doc.setFontSize(9);
        doc.setTextColor(...CORES_RGB.navy);
        doc.text("SÍNTESE EXECUTIVA E RECOMENDAÇÕES", margem + 5, y + 7.5);

        let ry = y + 13.5;
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8);
        doc.setTextColor(...CORES_RGB.textoCinza);
        doc.text("Principais destaques:", margem + 5, ry);
        ry += 4.5;

        doc.setFont("helvetica", "normal");
        doc.setFontSize(8.5);
        doc.setTextColor(...CORES_RGB.textoEscuro);
        (dados.destaques || []).forEach(txt => {
            const linhas = doc.splitTextToSize(`• ${txt}`, larguraUtil - 12);
            doc.text(linhas, margem + 6, ry);
            ry += linhas.length * 4.3 + 1;
        });

        ry += 2;
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8);
        doc.setTextColor(...CORES_RGB.textoCinza);
        doc.text("Recomendações para o próximo ciclo:", margem + 5, ry);
        ry += 4.5;

        doc.setFont("helvetica", "normal");
        doc.setFontSize(8.5);
        doc.setTextColor(...CORES_RGB.textoEscuro);
        (dados.recomendacoes || []).forEach(txt => {
            if (ry > 272) return;
            const linhas = doc.splitTextToSize(`• ${txt}`, larguraUtil - 12);
            doc.text(linhas, margem + 6, ry);
            ry += linhas.length * 4.3 + 1;
        });

        // ==================== PÁGINA 2: ANEXO OPERACIONAL (LUCIANA) ====================
        doc.addPage();

        doc.setFillColor(...CORES_RGB.navy);
        doc.rect(0, 0, 210, 20, "F");
        doc.setFont("helvetica", "bold");
        doc.setFontSize(12);
        doc.setTextColor(...CORES_RGB.branco);
        doc.text(`Detalhamento Operacional — ${dados.servidor.nome}`, margem, 12.5);

        let y2 = 28;
        doc.setFont("helvetica", "bold");
        doc.setFontSize(10);
        doc.setTextColor(...CORES_RGB.navy);
        doc.text("Resumo por Componente (Últimos 30 dias)", margem, y2);

        if (typeof doc.autoTable === "function") {
            doc.autoTable({
                startY: y2 + 3,
                margin: { left: margem, right: margem },
                head: [["Componente", "Farol", "Total", "Críticos", "Avisos", "Reincid.", "Maior Duração"]],
                body: (dados.faroisComponentes || []).map(c => [
                    c.nome,
                    c.status,
                    String(c.total),
                    String(c.criticos),
                    String(c.avisos),
                    String(c.reincidentes),
                    c.maiorDuracaoTexto
                ]),
                headStyles: { fillColor: CORES_RGB.navy, fontSize: 8.5 },
                styles: { fontSize: 8, cellPadding: 2.5 },
                alternateRowStyles: { fillColor: CORES_RGB.fundoCard }
            });

            y2 = (doc.lastAutoTable ? doc.lastAutoTable.finalY : y2 + 40) + 10;
            doc.setFont("helvetica", "bold");
            doc.setFontSize(10);
            doc.setTextColor(...CORES_RGB.navy);
            doc.text("Principais Incidentes Registrados nos Últimos 30 Dias", margem, y2);

            const linhasInc = (dados.incidentes || []).length > 0
                ? dados.incidentes.map(inc => [
                    inc.dataInicio,
                    inc.duracaoTexto,
                    inc.componente,
                    inc.tipo,
                    inc.severidade,
                    inc.status
                ])
                : [["-", "-", "-", "Nenhum incidente registrado nos últimos 30 dias.", "-", "-"]];

            doc.autoTable({
                startY: y2 + 3,
                margin: { left: margem, right: margem },
                head: [["Início", "Duração", "Componente", "Tipo", "Severidade", "Status"]],
                body: linhasInc,
                headStyles: { fillColor: CORES_RGB.navy, fontSize: 8 },
                styles: { fontSize: 7.5, cellPadding: 2.2 },
                alternateRowStyles: { fillColor: CORES_RGB.fundoCard }
            });
        }

        desenharRodapes(doc, dados);
        return doc;
    }

    async function gerarRelatorioMensalPDF(idInstancia, nomeServidorFallback, botaoEl) {
        const idEmpresa = Number(sessionStorage.getItem("FK_EMPRESA") || sessionStorage.getItem("ID_EMPRESA"));
        if (!Number.isSafeInteger(idEmpresa) || idEmpresa <= 0) {
            alert("Faça login novamente para identificar sua empresa antes de gerar o relatório.");
            return;
        }

        const textoOriginal = botaoEl ? botaoEl.innerHTML : null;
        if (botaoEl) {
            botaoEl.disabled = true;
            botaoEl.innerHTML = "<span>Gerando PDF...</span>";
        }

        try {
            const resposta = await fetch(
                `/alertas/instancia/${encodeURIComponent(idInstancia)}/retrospectiva?empresa=${encodeURIComponent(idEmpresa)}`
            );
            if (!resposta.ok) {
                const erroBody = await resposta.json().catch(() => ({}));
                throw new Error(erroBody.mensagem || `Falha ao buscar retrospectiva (HTTP ${resposta.status}).`);
            }

            const dados = await resposta.json();
            const doc = montarDocumentoPDF(dados);
            const slugServidor = nomeArquivoSeguro(dados.servidor.nome || nomeServidorFallback);
            const dataArq = new Date().toISOString().slice(0, 10);
            doc.save(`retrospectiva-30d-${slugServidor}-${dataArq}.pdf`);
        } catch (erro) {
            console.error("Erro ao gerar relatório PDF:", erro);
            alert(erro.message || "Não foi possível gerar o relatório em PDF.");
        } finally {
            if (botaoEl && textoOriginal !== null) {
                botaoEl.disabled = false;
                botaoEl.innerHTML = textoOriginal;
            }
        }
    }

    global.gerarRelatorioMensalPDF = gerarRelatorioMensalPDF;
})(window);
