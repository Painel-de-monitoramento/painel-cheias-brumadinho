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

  // Mapa das zonas de contribuição: o mesmo SVG do painel (#map), com estilos embutidos, convertido localmente para JPEG
  async function mapaZonas() {
    const sv = document.getElementById('map');
    if (!sv || !sv.childElementCount || !sv.viewBox || !sv.viewBox.baseVal) return null;
    try {
      const b = sv.viewBox.baseVal, ex = 150, vb = {x: b.x - ex, y: b.y, width: b.width + ex, height: b.height}, w = 1400, h = Math.round(w * vb.height / vb.width), ns = 'http://www.w3.org/2000/svg';
      // margem extra à esquerda para o rótulo da sede, que no painel ultrapassa o quadro
      const cl = sv.cloneNode(true); cl.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.width} ${vb.height}`); cl.setAttribute('xmlns', ns); cl.setAttribute('width', w); cl.setAttribute('height', h); cl.removeAttribute('class');
      cl.querySelectorAll('title').forEach(e => e.remove());
      const st = document.createElementNS(ns, 'style'), fo = 'Helvetica,Arial,sans-serif';
      st.textContent = `.zl{font:700 18px ${fo};fill:#111}.zv{font:600 14px ${fo};fill:#111}.ml{font:600 13px ${fo};fill:#111;paint-order:stroke;stroke:#fff;stroke-width:4px;stroke-linejoin:round}.zs{font:500 11px ${fo};fill:#333;paint-order:stroke;stroke:#fff;stroke-width:3px}`;
      cl.insertBefore(st, cl.firstChild);
      const im = new Image(); im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(cl)); await im.decode();
      const cv = document.createElement('canvas'); cv.width = w * 2; cv.height = h * 2;
      const cx = cv.getContext('2d'); cx.fillStyle = '#ffffff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(im, 0, 0, cv.width, cv.height);
      return {src: cv.toDataURL('image/jpeg', 0.92), ar: h / w};
    } catch (e) { console.error(e); return null; }
  }

  // Probabilidade de enchente: mesmo cálculo da aba "Probabilidade de enchente" (probabilidade.js)
  async function probabilidade(doc, d, y, o) {
    const {TS, M, CW, titulo, espaco, rgb, t} = o, P = window.Probabilidade;
    const par = (s, yy) => { doc.setFont('helvetica', 'normal'); doc.setFontSize(8.6); doc.setTextColor(30); const ls = doc.splitTextToSize(t(s), CW); doc.text(ls, M, yy, {align: 'justify', maxWidth: CW}); return yy + ls.length * 3.7 + 2; };
    y = espaco(y, 90); y = titulo('Probabilidade de enchente nos próximos dias', y) + 3;
    if (!P) return par('Cálculo de probabilidade indisponível nesta página. Consulte a aba Probabilidade de enchente.', y);
    let H, E, falhaE = null, R;
    try {
      H = await C.json('historico.json');
      try { E = await P.conjunto(d.zonas.Z1.fim_acumulado); }
      catch (e) { falhaE = e.message; let u = null; try { u = JSON.parse(localStorage.getItem('ens:ultimo')); } catch (x) { /* sem cache */ }
        E = u && (Date.now() - Date.parse(u.obtido)) < 36 * 36e5 ? u : P.deterministico(d); }
      R = P.calcular(d, H, E);
      if (R.ultimo < 0) throw new Error('a previsão disponível não cobre nem o dia de hoje com horas suficientes');
    } catch (e) { return par(`Não foi possível calcular a probabilidade: ${e.message}.`, y); }
    const {dm, pct, pcc, pctF, pccF, classe, classeF, SIT: SP, N: NP, PMIN} = P;
    const k5 = Math.min(4, R.ultimo), k10 = Math.min(9, R.ultimo), d5 = R.dias[k5], d10 = R.dias[k10], n5 = k5 + 1, n10 = k10 + 1, txd = n => `${n} ${n === 1 ? 'dia' : 'dias'}`;
    const fo5 = R.fora[k5], fo10 = R.fora[k10], L = d.limites;
    y = par(`Base do cálculo: chuva medida até ${C.hm(d.zonas.Z1.fim_acumulado)} de ${dm(R.hoje)}, ${E.reserva ? E.modelo : 'previsão por conjunto ' + E.modelo}${E.membros > 1 ? ` com ${E.membros} cenários` : ''}, régua de Alberto Flores em ${f(R.h0, 2)} m e vazão de ${f(R.qb, 0)} m³/s, solo ${R.umido ? 'úmido (limites de chuva reduzidos em ' + R.adj + ' mm)' : 'normal'}.`, y);
    const c5 = R.chuva[k5], pico = R.chuva.slice(0, k10 + 1).reduce((a, c, k) => c && (!a || c[1] > a[1][1]) ? [k, c] : a, null);
    y = par(`Até ${dm(d5)}, a probabilidade de a régua de Alberto Flores atingir ${f(L.AF[0], 1)} m (água na planície) é ${fo5[0] && R.pCota[k5][0] < 0.01 ? pctF(R.pCota[k5][0], true) : `${classe(R.pCota[k5][0])[1].toLowerCase()}, de ${pct(R.pCota[k5][0])}`}, e a de atingir ${f(L.AF[1], 1)} m (edificações da beira-rio) é ${fo5[1] && R.pCota[k5][1] < 0.01 ? pctF(R.pCota[k5][1], true) : `de ${pct(R.pCota[k5][1])}`}. `
      + `Em ${txd(n10)} essas probabilidades são ${pctF(R.pCota[k10][0], fo10[0])} e ${pctF(R.pCota[k10][1], fo10[1])}. `
      + (pico ? `A maior chuva de 5 dias prevista na bacia ocorre em ${dm(R.dias[pico[0]])}, com ${f(pico[1][1], 0)} mm no cenário central e ${f(pico[1][2], 0)} mm em 1 a cada 10 cenários, ${pico[1][2] < PMIN ? 'abaixo' : pico[1][1] < PMIN ? 'com o cenário central abaixo, mas os cenários mais chuvosos acima' : 'acima'} dos ${PMIN} mm a partir dos quais houve enchente no histórico.` : ''), y) + 1;
    const cel = (p, fo) => { const c = classeF(p, fo); return {content: t(`${pccF(p, fo)}\n${c[1]}`), cor: c[2]}; };
    const linhas = [0, 1, 2, 3].map(i => [`${NP[i + 1]}\nrégua >= ${f(L.AF[i], 1)} m`, SP[i + 1], cel(R.pCota[k5][i], fo5[i]), cel(R.pCota[k10][i], fo10[i])])
      .concat([['Regra de chuva\naciona Atenção', 'Chuva de 5 dias no limite de Atenção em duas zonas (gatilho antecipado do estudo)', {content: pcc(R.pRegra[k5][0])}, {content: pcc(R.pRegra[k10][0])}],
               ['Regra de chuva\naciona Alerta', 'Chuva de 5 dias no limite de Alerta em duas zonas', {content: pcc(R.pRegra[k5][1])}, {content: pcc(R.pRegra[k10][1])}]]);
    doc.autoTable({...TS, startY: y, head: [['Nível', 'O que significa', `Próximos ${txd(n5)} (até ${dm(d5)})`, `Próximos ${txd(n10)} (até ${dm(d10)})`].map(t)],
      body: linhas.map(r => r.map(c => typeof c === 'string' ? t(c) : {content: t(c.content), cor: c.cor})), columnStyles: {0: {cellWidth: 32}, 2: {cellWidth: 36}, 3: {cellWidth: 36}},
      didParseCell: hk => { if (hk.section !== 'body') return; if (hk.column.index === 0 && hk.row.index < 4) { const k = hk.row.index + 1; hk.cell.styles.fillColor = rgb(C.HEX[k]); hk.cell.styles.textColor = rgb(C.TXT[k]); hk.cell.styles.fontStyle = 'bold'; }
        const cor = hk.cell.raw && hk.cell.raw.cor; if (cor) { hk.cell.styles.fillColor = rgb(cor); hk.cell.styles.textColor = cor === '#f2c230' ? [17, 17, 17] : [255, 255, 255]; hk.cell.styles.fontStyle = 'bold'; } }});
    y = doc.lastAutoTable.finalY + 4;
    const w = [];
    if (falhaE) w.push(`Previsão por conjunto indisponível (${falhaE}). ${E.reserva ? 'O cálculo usou a previsão determinística do painel: a incerteza da chuva não está representada e a probabilidade fica menos confiável.' : `Usado o conjunto obtido em ${C.dtf(new Date(E.obtido).toLocaleString('sv', {timeZone: 'America/Sao_Paulo'}))}.`}`);
    if (R.ultimo < 9) w.push(`A previsão disponível cobre só até ${dm(R.dias[R.ultimo])}; o período foi encurtado para ${txd(n10)}.`);
    if ([...fo5, ...fo10].some(Boolean)) w.push(`* Risco baixo: em parte ou em todos os cenários a chuva prevista fica abaixo de ${PMIN} mm, faixa sem enchente no histórico, onde o modelo não calcula probabilidade. Isso não significa probabilidade zero.`);
    w.push('Método: chuva medida somada à previsão por conjunto, regra de chuva e relação chuva-vazão do estudo RT-BRU-HID-001 Rev04, com o erro do modelo somado à incerteza da chuva. Classes: muito baixa (< 5%), baixa (5% a 20%), moderada (20% a 50%), alta (50% a 80%) e muito alta (> 80%).');
    doc.setFontSize(7.8); doc.setTextColor(70); const ls = doc.splitTextToSize(t(w.join(' ')), CW); doc.text(ls, M, y + 2, {align: 'justify', maxWidth: CW}); doc.setTextColor(30);
    return y + ls.length * 3.4 + 6;
  }

  async function gerar() {
    const D = window.Painel && window.Painel.estado();
    if (!D) { alert('Aguarde o carregamento dos dados para exportar o relatório.'); return; }
    if (!window.jspdf || !window.jspdf.jsPDF) { alert('Biblioteca de PDF indisponível. Recarregue a página e tente de novo.'); return; }
    const d = D, N = d.niveis_nomes, L = d.limites, HEX = C.HEX, TXT = C.TXT, CINZA = C.CINZA;
    const st = d.nivel.status || 'valido', n0 = d.nivel.atual, n = st === 'indeterminado' && !n0 ? null : n0;
    const doc = new window.jspdf.jsPDF({unit: 'mm', format: 'a4', compress: true});
    const W = 210, PH = 297, M = 14, CW = W - 2 * M, CINZA_CAB = [228, 232, 235];
    const TS = {theme: 'grid', margin: {left: M, right: M, bottom: 18}, styles: {fontSize: 8.3, cellPadding: 1.5, textColor: [25, 25, 25], lineColor: [190, 198, 204], lineWidth: 0.2, valign: 'middle', halign: 'center'},
      headStyles: {fillColor: CINZA_CAB, textColor: [17, 17, 17], fontStyle: 'bold', halign: 'center'}};
    const pinta = col => ({didParseCell: hk => { if (hk.section !== 'body' || hk.column.index !== col) return; const k = N.indexOf(String(hk.cell.raw).split(' (')[0]);
      if (k >= 0) { hk.cell.styles.fillColor = rgb(HEX[k]); hk.cell.styles.textColor = rgb(TXT[k]); hk.cell.styles.fontStyle = 'bold'; } }});
    const titulo = (s, y) => { doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(17, 17, 17); doc.text(t(s), M, y); doc.setFont('helvetica', 'normal'); return y + 3; };
    const espaco = (y, need) => { if (y + need > PH - 20) { doc.addPage(); return 18; } return y; };
    const agora = new Date().toLocaleString('pt-BR', {timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'});
    const ref = d.verificado || d.coleta || d.atualizado;

    // cabeçalho
    doc.setFillColor(...CINZA_CAB); doc.rect(0, 0, W, 25, 'F');
    doc.setTextColor(17, 17, 17); doc.setFont('helvetica', 'bold'); doc.setFontSize(14);
    doc.text(t('Monitoramento de cheias do Rio Paraopeba em Brumadinho/MG'), M, 11);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    doc.text(t('Relatório de situação. Níveis de controle e regra de decisão do estudo RT-BRU-HID-001 Rev04'), M, 18);
    let y = 32; doc.setTextColor(30); doc.setFontSize(9);
    doc.text(t(`Dados verificados em ${C.dtf(ref)} (horário de Brasília). Relatório gerado em ${agora}.`), M, y); y += 4.5;
    doc.text(t(`Situação da coleta: ${txt('upd')}.`), M, y, {maxWidth: CW, align: 'justify'}); y += 5;
    const aviso = document.getElementById('warn');
    if (aviso && !aviso.hidden && aviso.textContent.trim()) {
      const ls = doc.splitTextToSize(t('Aviso: ' + aviso.textContent.trim()), CW - 6);
      doc.setFillColor(253, 241, 226); doc.setDrawColor(240, 138, 36); doc.rect(M, y, CW, ls.length * 3.8 + 3, 'FD');
      doc.setTextColor(120, 60, 10); doc.text(ls, M + 3, y + 4, {align: 'justify', maxWidth: CW - 6}); doc.setTextColor(30); y += ls.length * 3.8 + 6;
    }
    // nível da sede
    const cor = n == null ? CINZA : HEX[n], ct = n == null ? '#ffffff' : TXT[n];
    doc.setFillColor(...rgb(cor)); doc.roundedRect(M, y, 62, 17, 2, 2, 'F');
    doc.setTextColor(...rgb(ct)); doc.setFont('helvetica', 'bold'); const rot = t(txt('bnV') || (n == null ? 'Indeterminado' : N[n]));
    doc.setFontSize(rot.length > 16 ? 12 : 16); doc.text(rot, M + 31, y + 10.8, {align: 'center'});
    doc.setTextColor(30); doc.setFontSize(10); doc.text(t('Nível de controle da sede'), M + 68, y + 4.5);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.6);
    const ln = doc.splitTextToSize(t([txt('bnT'), txt('bnS')].filter(Boolean).join(' ')), CW - 68);
    doc.text(ln, M + 68, y + 9, {align: 'justify', maxWidth: CW - 68}); y += Math.max(21, ln.length * 3.6 + 11);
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
      headStyles: {...TS.headStyles, fontSize: 7.4}, columnStyles: {0: {cellWidth: 36}, 1: {cellWidth: 16}, 2: {cellWidth: 11}, 3: {cellWidth: 11}, 4: {fontStyle: 'bold', cellWidth: 12},
        5: {cellWidth: 13}, 6: {cellWidth: 15}, 7: {cellWidth: 17}, 8: {cellWidth: 26}, 9: {cellWidth: 25}}, ...pinta(9)});
    y = doc.lastAutoTable.finalY + 2; doc.setFontSize(7.4); doc.setTextColor(90);
    doc.text(t(`Limites na ordem Atenção / Alerta / Alerta máximo / Emergência${d.solo.umido ? `, reduzidos em ${d.ajuste_umido} mm por solo úmido` : ''}.`), M, y + 2.5); doc.setTextColor(30); y += 8;

    // mapa das zonas de contribuição: mapa à esquerda, legenda e nota à direita, ocupando o espaço livre da página
    const mz = await mapaZonas();
    if (mz) {
      const livre = PH - 20 - y - 8; let mh = Math.min(112, livre);
      if (mh < 58) { doc.addPage(); y = 18; mh = 112; }
      let mw = mh / mz.ar; const LW = 58; if (mw > CW - LW - 5) { mw = CW - LW - 5; mh = mw * mz.ar; }
      y = titulo('Mapa das zonas de contribuição', y) + 1;
      doc.addImage(mz.src, 'JPEG', M, y, mw, mh, undefined, 'FAST');
      doc.setDrawColor(190, 198, 204); doc.setLineWidth(0.2); doc.rect(M, y, mw, mh);
      const lx = M + mw + 5, lw = CW - mw - 5; let ly = y + 1;
      doc.setFont('helvetica', 'bold'); doc.setFontSize(8.2); doc.setTextColor(17, 17, 17); doc.text(t('Nível da zona (chuva de 5 dias)'), lx, ly + 2.6); ly += 6;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.8); doc.setTextColor(30); doc.setDrawColor(17, 17, 17);
      const item = (desenha, s) => { desenha(lx, ly); const ls = doc.splitTextToSize(t(s), lw - 6); doc.text(ls, lx + 5.2, ly + 2.6); ly += Math.max(5, ls.length * 3.4 + 1.6); };
      N.forEach((nm, i) => item((x, yy) => { doc.setFillColor(...rgb(HEX[i])); doc.rect(x, yy, 3.6, 3.6, 'F'); }, nm));
      ly += 2; doc.setFont('helvetica', 'bold'); doc.setFontSize(8.2); doc.setTextColor(17, 17, 17); doc.text(t('Estações usadas no cálculo'), lx, ly + 2.6); ly += 6;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.8); doc.setTextColor(30);
      item((x, yy) => { doc.setFillColor(17, 17, 17); doc.rect(x + 0.3, yy + 0.3, 3, 3, 'F'); }, 'Sede de Brumadinho');
      item((x, yy) => { doc.setFillColor(255, 255, 255); doc.rect(x + 1.1, yy - 0.3, 1.4, 4.2, 'FD'); }, 'Régua de Alberto Flores (cota)');
      item((x, yy) => { doc.setFillColor(255, 255, 255); doc.lines([[1.8, 1.8], [-1.8, 1.8], [-1.8, -1.8]], x + 1.8, yy, [1, 1], 'FD', true); }, 'Medição de vazão em Belo Vale');
      item((x, yy) => { doc.setFillColor(46, 125, 79); doc.setDrawColor(20, 83, 45); doc.circle(x + 1.8, yy + 1.8, 1.5, 'FD'); }, 'Pluviômetro em uso, transmitindo');
      item((x, yy) => { doc.setFillColor(255, 255, 255); doc.setDrawColor(138, 153, 163); doc.circle(x + 1.8, yy + 1.8, 1.5, 'FD'); }, 'Pluviômetro em uso, sem transmissão recente');
      doc.setDrawColor(17, 17, 17); ly += 3;
      doc.setFontSize(7.4); doc.setTextColor(90);
      const nt = doc.splitTextToSize(t('Cor de cada zona conforme o nível indicado pela chuva acumulada em 5 dias, com o total em mm, o número de pluviômetros e a parcela medida. Constam somente as estações usadas no cálculo.'), lw);
      doc.text(nt, lx, ly + 2, {align: 'justify', maxWidth: lw}); doc.setTextColor(30);
      y += mh + 7;
    }
    y = espaco(y, 30); y = titulo('Previsão pela regra de chuva (chuva observada somada à prevista, 5 dias)', y);
    if (d.previsao && d.previsao.length) doc.autoTable({...TS, startY: y, head: [['Dia', 'Z1 (mm)', 'Z2 (mm)', 'Z3 (mm)', 'Observação', 'Nível']],
      body: d.previsao.map(p => [C.ddm(p.d), f(p.P5.Z1), f(p.P5.Z2), f(p.P5.Z3), p.parcial ? 'previsão parcial' : '-', N[p.nivel]].map(t)),
      columnStyles: {1: {}, 2: {}, 3: {}}, ...pinta(5)});
    else { doc.setFontSize(9); doc.text(t('Previsão indisponível ou desatualizada nesta atualização.'), M, y + 3); }
    y = (d.previsao && d.previsao.length ? doc.lastAutoTable.finalY : y + 4) + 7;

    // gráficos
    const [gAF, gBV, gZ1, gZ2, gZ3] = await Promise.all([grafico('gAF', 1100, 330), grafico('gBV', 1100, 330), grafico('gZ1', 1100, 290), grafico('gZ2', 1100, 290), grafico('gZ3', 1100, 290)]);
    const img = (src, s, h) => { if (!src) return; y = espaco(y, h + 8); y = titulo(s, y) + 1; doc.addImage(src, 'JPEG', M, y, CW, h, undefined, 'FAST'); y += h + 6; };
    img(gAF, 'Régua de Alberto Flores (m)', CW * 0.3);
    img(gBV, 'Vazão em Belo Vale (m³/s)', CW * 0.3);
    img(gZ1, `Z1 ${Z.Z1?.nome || ''}: chuva diária e chuva de 5 dias (mm)`, CW * 290 / 1100);
    img(gZ2, `Z2 ${Z.Z2?.nome || ''}: chuva diária e chuva de 5 dias (mm)`, CW * 290 / 1100);
    img(gZ3, `Z3 ${Z.Z3?.nome || ''}: chuva diária e chuva de 5 dias (mm)`, CW * 290 / 1100);

    // estações e quadro de níveis
    y = espaco(y, 40); y = titulo('Estações telemétricas', y);
    doc.autoTable({...TS, startY: y, head: [['Estação', 'Código', 'Zona', 'Papel', 'Última leitura', 'Nível (m)', 'Vazão (m³/s)', 'Chuva 24 h (mm)', 'Situação']].map(r => r.map(t)),
      body: (d.estacoes || []).map(e => [e.nome, e.cod, e.zona, e.papel, e.ultimo ? C.dtf(String(e.ultimo).replace(' ', 'T')) : 'sem dado', f(e.nivel, 2), f(e.vazao, 1), f(e.chuva24, 1),
        e.coleta_ok === false ? 'Falha na coleta' : e.ok ? 'Transmitindo' : 'Sem transmissão'].map(t)),
      styles: {...TS.styles, fontSize: 7, cellPadding: 0.9}, headStyles: {...TS.headStyles, fontSize: 7}, columnStyles: {0: {cellWidth: 42, halign: 'left'}, 3: {cellWidth: 24}, 4: {cellWidth: 20}}});
    y = doc.lastAutoTable.finalY + 6;
    y = espaco(y, 40); y = titulo('Quadro de níveis de controle (solo normal)', y);
    doc.autoTable({...TS, startY: y, head: [['Nível', 'Régua Alberto Flores', 'Vazão Belo Vale', 'Chuva 5 dias Z1 / Z2 / Z3', 'Situação esperada']].map(r => r.map(t)),
      body: [1, 2, 3, 4].map(i => [N[i], `${f(L.AF[i - 1], 1)} m`, `${f(L.BV[i - 1])} m³/s`, `${L.Z1[i - 1]} / ${L.Z2[i - 1]} / ${L.Z3[i - 1]} mm`, SIT[i]].map(t)), ...pinta(0)});
    y = doc.lastAutoTable.finalY + 6;
    y = await probabilidade(doc, d, y, {TS, M, CW, PH, titulo, espaco, rgb, t, f});
    y = espaco(y, 30); y = titulo('Fontes e limitações', y); doc.setFontSize(8.4); doc.setTextColor(30);
    const ps = doc.splitTextToSize(t(FONTES + ' ' + NOTA), CW); doc.text(ps, M, y + 2, {align: 'justify', maxWidth: CW});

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
