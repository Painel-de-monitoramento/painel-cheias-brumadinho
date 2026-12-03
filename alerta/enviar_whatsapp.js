// Alerta de cheias: abre o painel publicado, monta o resumo da situação, gera o PDF do relatório e envia
// pelo Telegram (gratuito) e, como reforço, pela API em Nuvem do WhatsApp (WA_DESTINOS).
// Telegram: TG_TOKEN (segredo, chave do robô); quem toca em Iniciar no robô passa a receber. TG_DESTINO (variável,
// opcional): canais (@canal) ou ids fixos, separados por vírgula.
// Variáveis: WA_TOKEN (segredo), WA_PHONE_ID, WA_DESTINOS (segredo, números com DDI separados por vírgula), SITE,
// WA_TEMPLATE (opcional: modelo aprovado na Meta, permite envio fora da janela de 24 h) e WA_LANG (padrão pt_BR).
const {chromium} = require('playwright');
const fs = require('fs');
const SITE = process.env.SITE || 'https://painel-de-monitoramento.github.io/painel-cheias-brumadinho/';
const {WA_TOKEN, WA_PHONE_ID, WA_DESTINOS, WA_TEMPLATE, TG_TOKEN, TG_DESTINO} = process.env, WA_LANG = process.env.WA_LANG || 'pt_BR';
const API = `https://graph.facebook.com/v21.0/${WA_PHONE_ID}`;

async function api(caminho, corpo, json = true) {
  const r = await fetch(`${API}/${caminho}`, {method: 'POST', headers: {Authorization: `Bearer ${WA_TOKEN}`, ...(json ? {'Content-Type': 'application/json'} : {})}, body: json ? JSON.stringify(corpo) : corpo});
  const t = await r.json().catch(() => ({}));
  if (!r.ok) { const e = t.error || {}; throw new Error(`${r.status} ${e.code || ''} ${e.message || JSON.stringify(t)}`); }
  return t;
}

(async () => {
  const destinos = (WA_DESTINOS || '').split(',').map(s => s.replace(/\D/g, '')).filter(Boolean);
  const px = process.env.HTTPS_PROXY || process.env.https_proxy;
  const b = await chromium.launch({...(process.env.PW_CHANNEL ? {channel: process.env.PW_CHANNEL} : {}), ...(px ? {proxy: {server: px}, args: ['--ignore-certificate-errors']} : {})});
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
  // o relógio aciona o envio alguns minutos antes da hora cheia; aqui espera a hora exata do boletim
  const mh = /^(\d{2})\/(\d{2}), (\d{2}):(\d{2})$/.exec(process.env.HORARIO || '');
  if (mh) {
    const agora = new Date(), alvo = Date.UTC(agora.getUTCFullYear(), +mh[2] - 1, +mh[1], +mh[3] + 3, +mh[4]);
    const espera = alvo - Date.now();
    if (espera > 0 && espera < 20 * 60 * 1000) { console.log(`Aguardando ${Math.round(espera / 1000)} s até ${process.env.HORARIO}`); await new Promise(r => setTimeout(r, espera)); }
  }
  let ok = 0, tentativas = 0, tgOk = 0;

  // Telegram (gratuito): cada pessoa toca em "Iniciar" no robô uma única vez e passa a receber sempre.
  // Os inscritos ficam em tg/inscritos.bin (cache do GitHub Actions, cifrado com a chave do robô);
  // TG_DESTINO (opcional) acrescenta canais ou ids fixos. Os ids nunca aparecem no log público.
  let tgDest = 0;
  if (TG_TOKEN) {
    const crypto = require('crypto'), K = crypto.createHash('sha256').update('inscritos:' + TG_TOKEN).digest();
    const ARQ = 'tg/inscritos.bin';
    const ler = () => { try { const x = fs.readFileSync(ARQ), d = crypto.createDecipheriv('aes-256-gcm', K, x.subarray(0, 12)); d.setAuthTag(x.subarray(12, 28)); return JSON.parse(Buffer.concat([d.update(x.subarray(28)), d.final()]).toString()); } catch (e) { return []; } };
    const gravar = l => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', K, iv), y = Buffer.concat([c.update(JSON.stringify(l)), c.final()]); fs.mkdirSync('tg', {recursive: true}); fs.writeFileSync(ARQ, Buffer.concat([iv, c.getAuthTag(), y])); };
    const tg = async (m, corpo) => { const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/${m}`, {method: 'POST', body: corpo}); const t = await r.json().catch(() => ({})); if (!t.ok) { const e = new Error(`${r.status} ${t.description || ''}`); e.code = t.error_code; throw e; } return t.result; };
    const inscritos = new Set(ler().map(String)), antes = inscritos.size;
    try {   // quem tocou em "Iniciar" (ou mandou qualquer mensagem) nas últimas 24 h
      const eu = await tg('getMe', new URLSearchParams());
      const up = await tg('getUpdates', new URLSearchParams({allowed_updates: '["message"]', limit: '100'}));
      console.log(`Telegram: robô @${eu.username}, ${up.length} mensagem(ns) nova(s)`);
      for (const u of up) if (u.message && u.message.chat && u.message.chat.type === 'private') inscritos.add(String(u.message.chat.id));
      if (up.length) await tg('getUpdates', new URLSearchParams({offset: String(up[up.length - 1].update_id + 1), limit: '1'}));
    } catch (e) { console.log(`::warning::Telegram: não foi possível ler novos inscritos: ${e.message}`); }
    console.log(`Telegram: ${inscritos.size} inscrito(s)${inscritos.size > antes ? `, ${inscritos.size - antes} novo(s)` : ''}`);
    const fixos = (TG_DESTINO || '').split(',').map(x => x.trim()).filter(Boolean);
    const html = texto.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\*([^*\n]+)\*/g, '<b>$1</b>');
    let i = 0;
    for (const chat of [...fixos, ...inscritos]) {
      const rot = fixos.includes(chat) ? chat : `inscrito ${++i}`;
      tentativas++; tgDest++;
      try {
        const fd = new FormData();
        fd.append('chat_id', chat); fd.append('caption', html); fd.append('parse_mode', 'HTML');
        fd.append('document', new Blob([fs.readFileSync(arq)], {type: 'application/pdf'}), nome);
        await tg('sendDocument', fd);
        ok++; tgOk++; console.log(`Telegram: enviado para ${rot}`);
      } catch (e) {
        console.log(`::warning::Telegram: falha para ${rot}: ${e.message}`);
        if (e.code === 403 && !fixos.includes(chat)) { inscritos.delete(chat); console.log(`Telegram: ${rot} bloqueou o robô e foi retirado da lista`); }
      }
    }
    gravar([...inscritos]);
  }

  // WhatsApp (reforço): só entrega para quem falou com o robô nas últimas 24 h, salvo com modelo aprovado
  if (WA_TOKEN && WA_PHONE_ID && destinos.length) {
    let media = null;
    try {
      const fd = new FormData();
      fd.append('messaging_product', 'whatsapp'); fd.append('type', 'application/pdf');
      fd.append('file', new Blob([fs.readFileSync(arq)], {type: 'application/pdf'}), nome);
      media = await api('media', fd, false);
    } catch (e) { console.log(`::warning::WhatsApp: falha ao enviar o PDF: ${e.message}`); }

    // modelo aprovado: cabeçalho com o PDF e as mesmas informações da mensagem em 7 variáveis (sem quebras de linha)
    const v = x => String(x || 'sem dado').replace(/\s+/g, ' ').trim();
    const pr = r.prob ? `até ${r.prob.ate}, ` + (r.prob.p5 === r.prob.p7 ? r.prob.p5 : `régua ≥ 5 m ${r.prob.p5}; ≥ 7 m ${r.prob.p7}`) : 'sem dado';
    const vars = [r.quando, `${ic} *${r.nivel}*` + (r.causa ? ` (${r.causa})` : ''), r.af, r.bv, r.zonas, r.prev || 'sem previsão', pr].map(v);
    const modelo = n => ({messaging_product: 'whatsapp', to: n, type: 'template', template: {name: WA_TEMPLATE, language: {code: WA_LANG}, components: [
      {type: 'header', parameters: [{type: 'document', document: {id: media.id, filename: nome}}]},
      {type: 'body', parameters: vars.map(text => ({type: 'text', text}))}]}});

    for (const n of destinos) {
      const fim = n.slice(-4);
      tentativas++;
      try {
        if (WA_TEMPLATE && media) await api('messages', modelo(n));
        else {
          await api('messages', {messaging_product: 'whatsapp', to: n, type: 'text', text: {body: texto, preview_url: false}});
          if (media) await api('messages', {messaging_product: 'whatsapp', to: n, type: 'document', document: {id: media.id, filename: nome}});
        }
        ok++; console.log(`WhatsApp: enviado para final ${fim}`);
      } catch (e) {
        console.log(`::warning::WhatsApp: falha no envio para final ${fim}: ${e.message}`);
        if (/131047|re-engagement|24 hours/i.test(e.message)) console.log('::notice::WhatsApp fora da janela de 24 h: a pessoa precisa mandar uma mensagem para o número do robô.');
      }
    }
  }

  if (!tentativas) { console.log('::warning::Nenhum destino ainda: ninguém tocou em Iniciar no robô do Telegram e o WhatsApp não está configurado'); return; }
  // falha (e o relógio tenta de novo) se o Telegram, canal principal, tinha destinos e nenhum envio deu certo
  const tgFalhou = tgDest > 0 && !tgOk;
  if (!ok || tgFalhou) process.exit(1);
})().catch(e => { console.error(e); process.exit(1); });
