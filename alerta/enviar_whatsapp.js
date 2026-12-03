// Alerta por WhatsApp: abre o painel publicado, monta o resumo da situação, gera o PDF do relatório
// e envia para os números de WA_DESTINOS pela API em Nuvem do WhatsApp (Meta).
// Variáveis: WA_TOKEN (segredo), WA_PHONE_ID, WA_DESTINOS (segredo, números com DDI separados por vírgula), SITE,
// WA_TEMPLATE (opcional: modelo aprovado na Meta, permite envio fora da janela de 24 h) e WA_LANG (padrão pt_BR).
const {chromium} = require('playwright');
const fs = require('fs');
const SITE = process.env.SITE || 'https://painel-de-monitoramento.github.io/painel-cheias-brumadinho/';
const {WA_TOKEN, WA_PHONE_ID, WA_DESTINOS, WA_TEMPLATE} = process.env, WA_LANG = process.env.WA_LANG || 'pt_BR';
const API = `https://graph.facebook.com/v21.0/${WA_PHONE_ID}`;

async function api(caminho, corpo, json = true) {
  const r = await fetch(`${API}/${caminho}`, {method: 'POST', headers: {Authorization: `Bearer ${WA_TOKEN}`, ...(json ? {'Content-Type': 'application/json'} : {})}, body: json ? JSON.stringify(corpo) : corpo});
  const t = await r.json().catch(() => ({}));
  if (!r.ok) { const e = t.error || {}; throw new Error(`${r.status} ${e.code || ''} ${e.message || JSON.stringify(t)}`); }
  return t;
}

(async () => {
  if (!process.env.DRY && (!WA_TOKEN || !WA_PHONE_ID || !WA_DESTINOS)) throw new Error('Faltam WA_TOKEN, WA_PHONE_ID ou WA_DESTINOS');
  const destinos = (WA_DESTINOS || '').split(',').map(s => s.replace(/\D/g, '')).filter(Boolean);
  const px = process.env.HTTPS_PROXY || process.env.https_proxy;
  const b = await chromium.launch(px ? {proxy: {server: px}, args: ['--ignore-certificate-errors']} : {});
  const ctx = await b.newContext({acceptDownloads: true, timezoneId: 'America/Sao_Paulo', locale: 'pt-BR', viewport: {width: 1400, height: 900}});
  const p = await ctx.newPage();
  await p.goto(SITE, {waitUntil: 'networkidle', timeout: 120000});
  await p.waitForFunction(() => window.Painel && window.Painel.estado() && document.getElementById('bnV').textContent !== '...', null, {timeout: 180000});
  await p.waitForTimeout(8000);

  // resumo calculado no próprio painel (mesmos números da tela)
  const r = await p.evaluate(async () => {
    const D = window.Painel.estado(), C = window.C || {}, N = D.niveis_nomes || ['Normal', 'Atenção', 'Alerta', 'Alerta máximo', 'Emergência'];
    const f = (v, d = 0) => v == null || isNaN(v) ? 'sem dado' : Number(v).toLocaleString('pt-BR', {minimumFractionDigits: d, maximumFractionDigits: d});
    const tend = D.af.tendencia_cm_h, tt = tend == null ? '' : tend > 0.5 ? ', subindo' : tend < -0.5 ? ', descendo' : ', estável';
    let prob = null;
    try {
      const P = window.Probabilidade, H = await (await fetch('historico.json')).json();
      let E; try { E = await P.conjunto(D.zonas.Z1.fim_acumulado); } catch (e) { E = P.deterministico(D); }
      const R = P.calcular(D, H, E), k = Math.min(4, R.ultimo), pc = R.pCota[k], fo = R.fora[k];
      prob = {ate: P.dm(R.dias[k]), p5: P.pctF(pc[0], fo[0]), p7: P.pctF(pc[1], fo[1]), conj: !E.reserva};
    } catch (e) { prob = null; }
    return {nivelN: D.nivel.atual, nivel: D.nivel.atual == null ? 'Indeterminado' : N[D.nivel.atual], causa: D.nivel.causa || '',
      af: `${f(D.af.h, 2)} m${tt}`, bv: `${f(D.bv.q, 0)} m³/s`, zonas: Object.entries(D.zonas).map(([z, v]) => `${z} ${f(v.P5, 0)} mm`).join(' · '),
      prev: (D.previsao || []).slice(-1).map(x => `${N[x.nivel]} até ${x.d.slice(8, 10)}/${x.d.slice(5, 7)}`)[0] || '', prob,
      quando: new Date().toLocaleString('pt-BR', {timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'})};
  });
  if (process.env.HORARIO) r.quando = process.env.HORARIO;   // boletim das horas cheias
  const ic = r.nivelN == null ? '❔' : r.nivelN === 0 ? '✅' : r.nivelN === 1 ? '⚠️' : '❗';
  const linhas = [
    `*Cheias do Paraopeba em Brumadinho*`,
    `*Situação de ${r.quando}*`,
    ``,
    `• *Nível da sede:* ${ic} *${r.nivel}*`,
    r.causa ? `(${r.causa})` : null,
    `• *Régua de Alberto Flores:* ${r.af}`,
    `• *Vazão em Belo Vale:* ${r.bv}`,
    `• *Chuva de 5 dias:* ${r.zonas}`,
    r.prev ? `• *Regra de chuva prevista:* ${r.prev}` : null,
    r.prob ? (r.prob.p5 === r.prob.p7 ? `• *Probabilidade de enchente até ${r.prob.ate}:* ${r.prob.p5}` : `• *Probabilidade de enchente até ${r.prob.ate}:* régua ≥ 5 m ${r.prob.p5}; ≥ 7 m ${r.prob.p7}`) : null,
    ``,
    `Relatório completo em anexo. Painel ao vivo: ${SITE}`,
  ].filter(x => x !== null);
  const texto = linhas.join('\n');
  console.log(texto);

  // PDF pelo botão do painel
  const dl = p.waitForEvent('download', {timeout: 120000});
  await p.click('#btnPdf');
  const d = await dl, nome = d.suggestedFilename(), arq = `/tmp/${nome}`;
  await d.saveAs(arq); await b.close();
  console.log('PDF', nome, fs.statSync(arq).size, 'bytes');
  if (process.env.DRY) return;

  const fd = new FormData();
  fd.append('messaging_product', 'whatsapp'); fd.append('type', 'application/pdf');
  fd.append('file', new Blob([fs.readFileSync(arq)], {type: 'application/pdf'}), nome);
  const media = await api('media', fd, false);

  // modelo aprovado: cabeçalho com o PDF e as mesmas informações da mensagem em 7 variáveis (sem quebras de linha)
  const v = x => String(x || 'sem dado').replace(/\s+/g, ' ').trim();
  const pr = r.prob ? `até ${r.prob.ate}, ` + (r.prob.p5 === r.prob.p7 ? r.prob.p5 : `régua ≥ 5 m ${r.prob.p5}; ≥ 7 m ${r.prob.p7}`) : 'sem dado';
  const vars = [r.quando, `${ic} *${r.nivel}*` + (r.causa ? ` (${r.causa})` : ''), r.af, r.bv, r.zonas, r.prev || 'sem previsão', pr].map(v);
  const modelo = n => ({messaging_product: 'whatsapp', to: n, type: 'template', template: {name: WA_TEMPLATE, language: {code: WA_LANG}, components: [
    {type: 'header', parameters: [{type: 'document', document: {id: media.id, filename: nome}}]},
    {type: 'body', parameters: vars.map(text => ({type: 'text', text}))}]}});

  let falhas = 0;
  for (const n of destinos) {
    const fim = n.slice(-4);
    try {
      if (WA_TEMPLATE) await api('messages', modelo(n));
      else {
        await api('messages', {messaging_product: 'whatsapp', to: n, type: 'text', text: {body: texto, preview_url: false}});
        await api('messages', {messaging_product: 'whatsapp', to: n, type: 'document', document: {id: media.id, filename: nome}});
      }
      console.log(`Enviado para final ${fim}`);
    } catch (e) {
      falhas++;
      console.log(`::warning::Falha no envio para final ${fim}: ${e.message}`);
      if (/131047|re-engagement|24 hours/i.test(e.message)) console.log('::notice::Fora da janela de 24 h: a pessoa precisa mandar uma mensagem para o número do robô antes de receber texto e PDF.');
    }
  }
  if (falhas === destinos.length) process.exit(1);
})().catch(e => { console.error(e); process.exit(1); });
