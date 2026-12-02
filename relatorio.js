// Exportação do relatório de situação em PDF (painel em tempo real).
// Usa o estado exibido na página (D, calculado por painel.js com motor.js e aovivo.js) e os gráficos já desenhados.
// Bibliotecas locais em vendor/ (jsPDF e jsPDF-AutoTable), carregadas com SRI; nada é enviado a servidores externos.
(() => {
  const btn = document.getElementById('btnPdf');
  if (!btn) return;
  const NOTA = 'Este relatório reproduz a situação exibida no painel no momento da geração. Ferramenta independente de monitoramento e apoio à avaliação hidrológica: os níveis não representam alertas oficiais e não substituem as orientações da Defesa Civil (199) e dos órgãos competentes.';
  const FONTES = 'Cota, vazão e chuva: telemetria da ANA (dados brutos e provisórios) e, quando configurado, pluviômetros do CEMADEN. Chuva estimada e prevista: modelo meteorológico. Critérios: níveis de controle e regra de decisão do estudo RT-BRU-HID-001 Rev04.';
  const SIT = ['Sem risco de inundação', 'Água na planície e nas áreas baixas da beira-rio', 'Edificações da beira-rio atingidas', 'Centro alagado (referência 2012)', 'Nível de 2022 ou superior'];
  const ESTADO = {ok: '', parcial: 'parcial', desatualizada: 'desatualizada', indisponivel: 'indisponível'};
  const FONTE = {medicao: 'Medição', modelo: 'Modelo', misto: 'Misto', 'sem dado': 'Sem dado'};
  // fonte padrão do PDF (WinAnsi): troca caracteres que ela não desenha
  const t = s => String(s ?? '').replace(/³/g, '3').replace(/²/g, '2').replace(/≥/g, '>=').replace(/≤/g, '<=').replace(/≈/g, '~').replace(/[–—]/g, '-').replace(/…/g, '...').replace(/ /g, ' ');
  const f = (v, d = 0) => v == null || isNaN(v) ? 'sem dado' : Number(v).toLocaleString('pt-BR', {minimumFractionDigits: d, maximumFractionDigits: d});
  const rgb = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const txt = id => (document.getElementById(id)?.textContent || '').replace(/\s+/g, ' ').trim();

  async function grafico(id, w, h) {
    const gd = document.getElementById(id);
    if (!gd || !gd.data || !window.Plotly) return null;
    // SVG em data: URL e conversão local para JPEG: compatível com a CSP do site (img-src 'self' data:), sem blob:
    try {
      const svg = await Plotly.toImage(gd, {format: 'svg', width: w, height: h});
      const im = new Image(); im.src = svg; await im.decode();
      const cv = document.createElement('canvas'); cv.width = w * 2; cv.height = h * 2;
      const cx = cv.getContext('2d'); cx.fillStyle = '#ffffff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(im, 0, 0, cv.width, cv.height);
      return cv.toDataURL('image/jpeg', 0.9);
    } catch (e) { console.error(e); return null; }
  }

  async function gerar() {
    const D = window.Painel && window.Painel.estado();
    if (!D) { alert('Aguarde o carregamento dos dados para exportar o relatório.'); return; }
    if (!window.jspdf || !window.jspdf.jsPDF) { alert('Biblioteca de PDF indisponível. Recarregue a página e tente de novo.'); return; }
    const d = D, N = d.niveis_nomes, L = d.limites, HEX = C.HEX, TXT = C.TXT, CINZA = C.CINZA;
    const st = d.nivel.status || 'valido', n0 = d.nivel.atual, n = st === 'indeterminado' && !n0 ? null : n0;
    const doc = new window.jspdf.jsPDF({unit: 'mm', format: 'a4', compress: true});
    const W = 210, PH = 297, M = 14, CW = W - 2 * M;
    const TS = {theme: 'grid', margin: {left: M, right: M, bottom: 18}, styles: {fontSize: 8.3, cellPadding: 1.5, textColor: [25, 25, 25], lineColor: [205, 212, 216], lineWidth: 0.2, valign: 'middle'},
      headStyles: {fillColor: [17, 17, 17], textColor: 255, fontStyle: 'bold'}};
    const pinta = col => ({didParseCell: hk => { if (hk.section !== 'body' || hk.column.index !== col) return; const k = N.indexOf(String(hk.cell.raw).split(' (')[0]);
      if (k >= 0) { hk.cell.styles.fillColor = rgb(HEX[k]); hk.cell.styles.textColor = rgb(TXT[k]); hk.cell.styles.fontStyle = 'bold'; } }});
    const titulo = (s, y) => { doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(17, 17, 17); doc.text(t(s), M, y); doc.setFont('helvetica', 'normal'); return y + 3; };
    const espaco = (y, need) => { if (y + need > PH - 20) { doc.addPage(); return 18; } return y; };
    const agora = new Date().toLocaleString('pt-BR', {timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'});
    const ref = d.verificado || d.coleta || d.atualizado;

    // cabeçalho
    doc.setFillColor(17, 17, 17); doc.rect(0, 0, W, 25, 'F');
    doc.setTextColor(255); doc.setFont('helvetica', 'bold'); doc.setFontSize(14);
    doc.text(t('Monitoramento de cheias do Rio Paraopeba em Brumadinho/MG'), M, 11);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    doc.text(t('Relatório de situação. Níveis de controle e regra de decisão do estudo RT-BRU-HID-001 Rev04'), M, 18);
    let y = 32; doc.setTextColor(30); doc.setFontSize(9);
    doc.text(t(`Dados verificados em ${C.dtf(ref)} (horário de Brasília). Relatório gerado em ${agora}.`), M, y); y += 4.5;
    doc.text(t(`Situação da coleta: ${txt('upd')}.`), M, y, {maxWidth: CW}); y += 5;
    const aviso = document.getElementById('warn');
    if (aviso && !aviso.hidden && aviso.textContent.trim()) {
      const ls = doc.splitTextToSize(t('Aviso: ' + aviso.textContent.trim()), CW - 6);
      doc.setFillColor(253, 241, 226); doc.setDrawColor(240, 138, 36); doc.rect(M, y, CW, ls.length * 3.8 + 3, 'FD');
      doc.setTextColor(120, 60, 10); doc.text(ls, M + 3, y + 4); doc.setTextColor(30); y += ls.length * 3.8 + 6;
    }
    // nível da sede
    const cor = n == null ? CINZA : HEX[n], ct = n == null ? '#ffffff' : TXT[n];
    doc.setFillColor(...rgb(cor)); doc.roundedRect(M, y, 62, 17, 2, 2, 'F');
    doc.setTextColor(...rgb(ct)); doc.setFont('helvetica', 'bold'); const rot = t(txt('bnV') || (n == null ? 'Indeterminado' : N[n]));
    doc.setFontSize(rot.length > 16 ? 12 : 16); doc.text(rot, M + 31, y + 10.8, {align: 'center'});
    doc.setTextColor(30); doc.setFontSize(10); doc.text(t('Nível de controle da sede'), M + 68, y + 4.5);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.6);
    const ln = doc.splitTextToSize(t([txt('bnT'), txt('bnS')].filter(Boolean).join(' ')), CW - 68);
    doc.text(ln, M + 68, y + 9); y += Math.max(21, ln.length * 3.6 + 11);
    // indicadores principais
    doc.autoTable({...TS, startY: y, head: [['Régua em Alberto Flores', 'Vazão em Belo Vale', 'Maior chuva de 5 dias', 'Umidade do solo']],
      body: [[`${txt('kAF')}\n${txt('kAFt')}`, `${txt('kBV')}\n${txt('kBVt')}`, `${txt('kP5')}\n${txt('kP5t')}`, `${txt('kSolo')}\n${txt('kSolot')}`].map(t)],
      styles: {...TS.styles, fontSize: 8.5}, columnStyles: {0: {cellWidth: CW / 4}, 1: {cellWidth: CW / 4}, 2: {cellWidth: CW / 4}, 3: {cellWidth: CW / 4}}});
    y = doc.lastAutoTable.finalY + 6;
    y = titulo('Situação de cada indicador', y);
    doc.autoTable({...TS, startY: y, head: [['Indicador', 'Leitura', 'Observação', 'Nível indicado']],
      body: d.nivel.indicadores.map(i => [i.nome, i.idade_h != null ? C.idh(i.idade_h) : '-', [i.estado in ESTADO ? ESTADO[i.estado] : (i.estado || ''), i.estado !== 'ok' ? i.motivo || '' : ''].filter(Boolean).join(': ') || '-',
        i.nivel == null ? 'Sem dado' : N[i.nivel] + (i.estado && i.estado !== 'ok' ? ` (${ESTADO[i.estado] || i.estado})` : '')].map(t)),
      columnStyles: {3: {cellWidth: 38}}, ...pinta(3)});
    y = doc.lastAutoTable.finalY + 6;
    y = espaco(y, 25); y = titulo('Painel de alertas', y);
    const TIPO = {nivel: 'Nível', previsao: 'Previsão', dado: 'Dados', cenario: 'Cenário'};
    doc.autoTable({...TS, startY: y, head: [['Tipo', 'Descrição']],
      body: (d.alertas.length ? d.alertas.map(a => [TIPO[a.tipo] || a.tipo, a.texto]) : [['-', 'Nenhum alerta ativo. Todos os indicadores estão abaixo do limite de Atenção.']]).map(r => r.map(t)), columnStyles: {0: {cellWidth: 24}}});
    y = doc.lastAutoTable.finalY + 6;
    y = espaco(y, 35); y = titulo('Chuva acumulada por zona (mm)', y);
    const Z = d.zonas;
    doc.autoTable({...TS, startY: y, head: [['Zona', 'Fonte', '24 h', '72 h', '5 dias', '30 dias', 'Prev. 72 h', 'Medida em 5 dias', 'Limites 5 dias', 'Nível']],
      body: Object.keys(Z).map(z => { const v = Z[z]; return [`${z} ${v.nome}`, FONTE[v.fonte] || v.fonte, f(v.P24), f(v.P72), f(v.P5), f(v.P30), f(v.prev72), `${f((v.cob5_medida ?? 0) * 100)}%`, (v.limites || []).join(' / '),
        v.nivel == null ? 'Sem dado' : N[v.nivel] + (v.estado && v.estado !== 'ok' ? ` (${ESTADO[v.estado] || v.estado})` : '')].map(t); }),
      headStyles: {...TS.headStyles, fontSize: 7.4}, columnStyles: {0: {cellWidth: 36}, 1: {cellWidth: 16}, 2: {halign: 'right', cellWidth: 11}, 3: {halign: 'right', cellWidth: 11}, 4: {halign: 'right', fontStyle: 'bold', cellWidth: 12},
        5: {halign: 'right', cellWidth: 13}, 6: {halign: 'right', cellWidth: 15}, 7: {halign: 'right', cellWidth: 17}, 8: {cellWidth: 26}, 9: {cellWidth: 25}}, ...pinta(9)});
    y = doc.lastAutoTable.finalY + 2; doc.setFontSize(7.4); doc.setTextColor(90);
    doc.text(t(`Limites na ordem Atenção / Alerta / Alerta máximo / Emergência${d.solo.umido ? `, reduzidos em ${d.ajuste_umido} mm por solo úmido` : ''}.`), M, y + 2.5); doc.setTextColor(30); y += 8;
    y = espaco(y, 30); y = titulo('Previsão pela regra de chuva (chuva observada somada à prevista, 5 dias)', y);
    if (d.previsao && d.previsao.length) doc.autoTable({...TS, startY: y, head: [['Dia', 'Z1 (mm)', 'Z2 (mm)', 'Z3 (mm)', 'Observação', 'Nível']],
      body: d.previsao.map(p => [C.ddm(p.d), f(p.P5.Z1), f(p.P5.Z2), f(p.P5.Z3), p.parcial ? 'previsão parcial' : '-', N[p.nivel]].map(t)),
      columnStyles: {1: {halign: 'right'}, 2: {halign: 'right'}, 3: {halign: 'right'}}, ...pinta(5)});
    else { doc.setFontSize(9); doc.text(t('Previsão indisponível ou desatualizada nesta atualização.'), M, y + 3); }

    // gráficos
    const [gAF, gBV, gZ1, gZ2, gZ3] = await Promise.all([grafico('gAF', 1000, 400), grafico('gBV', 1000, 400), grafico('gZ1', 1000, 340), grafico('gZ2', 1000, 340), grafico('gZ3', 1000, 340)]);
    doc.addPage(); y = 18;
    const img = (src, s, h) => { if (!src) return; y = espaco(y, h + 8); y = titulo(s, y) + 1; doc.addImage(src, 'JPEG', M, y, CW, h, undefined, 'FAST'); y += h + 6; };
    img(gAF, 'Régua de Alberto Flores (m)', CW * 0.4);
    img(gBV, 'Vazão em Belo Vale (m³/s)', CW * 0.4);
    img(gZ1, `Z1 ${Z.Z1?.nome || ''}: chuva diária e chuva de 5 dias (mm)`, CW * 0.34);
    img(gZ2, `Z2 ${Z.Z2?.nome || ''}: chuva diária e chuva de 5 dias (mm)`, CW * 0.34);
    img(gZ3, `Z3 ${Z.Z3?.nome || ''}: chuva diária e chuva de 5 dias (mm)`, CW * 0.34);

    // estações e quadro de níveis
    y = espaco(y, 40); y = titulo('Estações telemétricas', y);
    doc.autoTable({...TS, startY: y, head: [['Estação', 'Código', 'Zona', 'Papel', 'Última leitura', 'Nível (m)', 'Vazão (m³/s)', 'Chuva 24 h (mm)', 'Situação']].map(r => r.map(t)),
      body: (d.estacoes || []).map(e => [e.nome, e.cod, e.zona, e.papel, e.ultimo ? C.dtf(String(e.ultimo).replace(' ', 'T')) : 'sem dado', f(e.nivel, 2), f(e.vazao, 1), f(e.chuva24, 1),
        e.coleta_ok === false ? 'Falha na coleta' : e.ok ? 'Transmitindo' : 'Sem transmissão'].map(t)),
      styles: {...TS.styles, fontSize: 7.6}, columnStyles: {5: {halign: 'right'}, 6: {halign: 'right'}, 7: {halign: 'right'}}});
    y = doc.lastAutoTable.finalY + 6;
    y = espaco(y, 40); y = titulo('Quadro de níveis de controle (solo normal)', y);
    doc.autoTable({...TS, startY: y, head: [['Nível', 'Régua Alberto Flores', 'Vazão Belo Vale', 'Chuva 5 dias Z1 / Z2 / Z3', 'Situação esperada']].map(r => r.map(t)),
      body: [1, 2, 3, 4].map(i => [N[i], `${f(L.AF[i - 1], 1)} m`, `${f(L.BV[i - 1])} m³/s`, `${L.Z1[i - 1]} / ${L.Z2[i - 1]} / ${L.Z3[i - 1]} mm`, SIT[i]].map(t)), ...pinta(0)});
    y = doc.lastAutoTable.finalY + 6;
    y = espaco(y, 30); y = titulo('Fontes e limitações', y); doc.setFontSize(8.4);
    const ps = doc.splitTextToSize(t(FONTES + ' ' + NOTA), CW); doc.text(ps, M, y + 2);

    const tp = doc.getNumberOfPages();
    for (let i = 1; i <= tp; i++) {
      doc.setPage(i); doc.setFontSize(7.4); doc.setTextColor(110); doc.setDrawColor(200); doc.line(M, PH - 12, W - M, PH - 12);
      doc.text(t('Painel elaborado por Yuri Silva Mendes Vieira · painel-de-monitoramento.github.io/painel-cheias-brumadinho'), M, PH - 8);
      doc.text(t(`Página ${i} de ${tp}`), W - M, PH - 8, {align: 'right'});
    }
    const m = String(ref || '').match(/(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    doc.save(`Relatorio_Situacao_Cheias_Brumadinho_${m ? `${m[1]}-${m[2]}-${m[3]}_${m[4]}h${m[5]}` : 'Atual'}.pdf`);
  }

  btn.addEventListener('click', async () => {
    if (btn.disabled) return;
    const old = btn.textContent; btn.disabled = true; btn.textContent = 'Gerando PDF';
    try { await gerar(); } catch (e) { console.error(e); alert('Não foi possível gerar o PDF: ' + (e && e.message ? e.message : e)); }
    finally { btn.disabled = false; btn.textContent = old; }
  });
})();
