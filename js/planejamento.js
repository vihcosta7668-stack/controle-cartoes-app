// Planejamento financeiro: quanto dá para gastar por dia, qual cartão usar, quando pagar e o saldo esperado.
// Puro (sem DOM). Usa o ciclo e as faturas de calc.js e os pagamentos de planos.js; não duplica essas regras.
import { round2, addMeses, addDias, difDias, partes, ymd, diasNoMes } from './util.js';
import { vencDaCompra, cartaoPorId, resumoFatura, fechamentoFatura, minhaParte, vencSeguinte } from './calc.js';
import { salarioConfigurado, dataPagamento, PAGAMENTOS } from './planos.js';

export const MESES_PLANO = 4;

export function planejamentoVazio() {
  return {
    saldo: null, saldoEm: null, // dinheiro meu na conta e o dia em que foi conferido
    porDia: 0, reserva: 0,
    cartoesUso: [], // cartões do dia a dia, em ordem de preferência no empate
    fixosConta: [], // { id, desc, valor, dia } pagos pela conta todo mês (fora do cartão)
    reposicoes: [], // { id, desc, valor, estoque, estoqueEm, porCaixa, pausa: [0] } pausa = dias da semana sem uso (0 = domingo)
    salarios: {}, // { 'AAAA-MM|adiant': valor } quando o pagamento de um mês é diferente do padrão
    avulsos: [], // { id, data, desc, valor } valor > 0 entra, < 0 sai
    pagarEm: {}, // { 'cartao|venc': data } fatura paga em outro dia
    compras: [], // { id, desc, valor, cartao, data, vezes } compras planejadas
  };
}
// Completa planos salvos por versões anteriores, sem alterar o que veio.
export const planoDe = (dados) => ({ ...planejamentoVazio(), ...(dados.planejamento || {}) });

export function pendenciasConfig(dados) {
  const p = planoDe(dados); const out = [];
  if (p.saldo == null || !p.saldoEm) out.push('saldo');
  if (!(p.porDia > 0)) out.push('porDia');
  if (!cartoesDoPlano(dados, p).length) out.push('cartoesUso');
  if (!salarioConfigurado(dados.orcamento)) out.push('salario');
  return out;
}

const cartoesDoPlano = (dados, p) => p.cartoesUso.map((id) => cartaoPorId(dados, id)).filter(Boolean);
const diaSemana = (iso) => { const { y, m, d } = partes(iso); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };

// Cartão que deixa a compra feita em `data` vencer mais longe.
export function cartaoDoDia(dados, data, p = planoDe(dados)) {
  return cartoesDoPlano(dados, p).reduce((a, c) => (!a || vencDaCompra(c, data) > vencDaCompra(a, data) ? c : a), null);
}

// Dias em que é preciso repor (último dia com estoque).
export function datasReposicao(r, ate) {
  const pausa = r.pausa || []; const out = [];
  let resta = Math.floor(Number(r.estoque) || 0); const caixa = Math.floor(Number(r.porCaixa) || 0);
  if (!r.estoqueEm || pausa.length >= 7) return out;
  if (resta <= 0) { out.push(r.estoqueEm); resta = caixa; }
  if (resta <= 0) return out;
  for (let d = r.estoqueEm; d <= ate; d = addDias(d, 1)) {
    if (pausa.includes(diaSemana(d))) continue;
    if (--resta === 0) { out.push(d); if (caixa <= 0) break; resta = caixa; }
  }
  return out;
}

// Valor de cada parcela; a última absorve os centavos.
export function parcelasDaCompra(cartao, x) {
  const n = Math.max(1, Math.min(48, Math.round(Number(x.vezes) || 1)));
  const v = round2(x.valor); const base = Math.floor(Math.round(v * 100) / n) / 100;
  const primeira = vencDaCompra(cartao, x.data);
  return Array.from({ length: n }, (_, k) => ({ venc: vencSeguinte(cartao, primeira, k), valor: k === n - 1 ? round2(v - base * (n - 1)) : base }));
}

// Quanto do limite diário já foi usado hoje (minha parte do que está lançado, sem fixos nem parcelas antigas).
export function gastoNoDia(dados, dia) {
  return round2(dados.lancamentos.filter((l) => l.data === dia && l.tipo !== 'pagamento' && !l.fixo && (!l.parcela || l.parcela.n === 1))
    .reduce((s, l) => s + minhaParte(dados, l), 0));
}

/**
 * Projeta o saldo da conta dia a dia.
 * Compra no cartão só mexe no saldo quando a fatura é paga. De hoje em diante entra o limite por dia;
 * o que já foi lançado vem da própria fatura, então não conta duas vezes.
 */
export function projetar(dados, hoje, { meses = MESES_PLANO, ...troca } = {}) {
  const p = { ...planoDe(dados), ...troca };
  const { y, m } = partes(addMeses(hoje.slice(0, 7) + '-01', meses));
  const fim = ymd(y, m, diasNoMes(y, m));
  const ini = p.saldoEm; const eventos = [];
  const add = (data, tipo, desc, valor, x = {}) => { if (data > ini && data <= fim) eventos.push({ data, tipo, desc, valor: round2(valor), ...x }); };

  // entradas e contas pagas pela conta
  for (let mes = addMeses(ini.slice(0, 7) + '-01', 0); mes <= fim; mes = addMeses(mes, 1)) {
    const a = partes(mes); const ym = mes.slice(0, 7);
    if (salarioConfigurado(dados.orcamento)) for (const [tipo, nome] of PAGAMENTOS) {
      const pg = dados.orcamento.salario[tipo];
      add(dataPagamento(pg, a.y, a.m), 'entra', nome, Number(p.salarios[`${ym}|${tipo}`] ?? pg.valor));
    }
    for (const f of p.fixosConta) add(ymd(a.y, a.m, Math.min(Number(f.dia) || 1, diasNoMes(a.y, a.m))), 'sai', f.desc, -Number(f.valor), { ref: f.id });
  }
  for (const e of p.avulsos) add(e.data, Number(e.valor) >= 0 ? 'entra' : 'sai', e.desc, Number(e.valor), { ref: e.id });

  // o que ainda vai entrar em cada fatura
  const novo = new Map(); // 'cartao|venc' -> { dia, reposicao, compras }
  const somar = (c, venc, campo, v) => { const k = `${c.id}|${venc}`; const o = novo.get(k) || { dia: 0, reposicao: 0, compras: 0 }; o[campo] = round2(o[campo] + v); novo.set(k, o); };
  const dias = [];
  for (let d = hoje; d <= fim; d = addDias(d, 1)) {
    const c = cartaoDoDia(dados, d, p);
    const pode = d === hoje ? round2(Math.max(0, p.porDia - gastoNoDia(dados, d))) : round2(p.porDia);
    if (c) somar(c, vencDaCompra(c, d), 'dia', pode);
    dias.push({ data: d, cartao: c, troca: dias.length > 0 && dias[dias.length - 1].cartao?.id !== c?.id, pode, reposicoes: [], eventos: [], saldo: null });
  }
  // Estoque sem atualização há várias caixas vira uma compra só (a mais recente), não uma por caixa vencida.
  const aRepor = (r) => { const t = datasReposicao(r, fim); return t.slice(Math.max(0, t.filter((d) => d <= hoje).length - 1)); };
  for (const r of p.reposicoes) for (const d0 of aRepor(r)) {
    const d = d0 < hoje ? hoje : d0; const c = cartaoDoDia(dados, d, p); // estoque vencido: conta como compra de hoje
    if (!c) continue;
    somar(c, vencDaCompra(c, d), 'reposicao', Number(r.valor));
    dias[difDias(hoje, d)].reposicoes.push({ ...r, cartao: c, atrasada: d0 < hoje });
  }
  for (const x of p.compras) { const c = cartaoPorId(dados, x.cartao); if (c) for (const q of parcelasDaCompra(c, x)) somar(c, q.venc, 'compras', q.valor); }

  // faturas: minha parte do que já existe (lançado, parcelas e assinaturas) + o que ainda vai entrar
  const faturas = [];
  for (const c of dados.cartoes) {
    for (let v = vencSeguinte(c, addMeses(ini.slice(0, 7) + '-01', -1, c.vencimento), 0); v <= fim; v = vencSeguinte(c, v)) {
      const r = resumoFatura(dados, c.id, v, hoje);
      const n = novo.get(`${c.id}|${v}`) || { dia: 0, reposicao: 0, compras: 0 };
      // Só desconta o que foi pago até o dia do saldo: pagamento posterior ainda não saiu do saldo informado.
      const pagoAntes = round2(-r.pagamentos.filter((l) => (l.data || v) <= ini).reduce((t, l) => t + l.valor, 0));
      const devido = r.estado === 'fechada' ? r.total : r.totalGeral;
      const meuAntes = round2(-r.pagamentos.filter((l) => l.daMinhaParte && (l.data || v) <= ini).reduce((t, l) => t + l.valor, 0));
      const minha = round2(Math.max(0, r.minha - meuAntes));
      const certo = pagoAntes > 0.009 ? round2(Math.max(0, Math.min(minha, devido - pagoAntes))) : minha;
      const data = p.pagarEm[`${c.id}|${v}`] || v;
      const valor = round2(certo + n.dia + n.reposicao + n.compras);
      if (data <= ini || data > fim || valor <= 0.004) continue;
      const pend = r.estado === 'futura' || r.faltaPagar <= 0.009 ? { pendente: 0, pessoas: [] } : fechamentoFatura(dados, r, hoje);
      const f = { cartao: c, venc: v, data, certo, ...n, valor, pendente: pend.pendente, pessoas: pend.pessoas };
      faturas.push(f); add(data, 'fatura', `Fatura ${c.nome}`, -valor, { fatura: f });
    }
  }

  const ordem = { entra: 0, sai: 1, fatura: 2 };
  eventos.sort((a, b) => a.data.localeCompare(b.data) || ordem[a.tipo] - ordem[b.tipo]);
  let s = round2(p.saldo);
  for (const e of eventos) { s = round2(s + e.valor); e.saldo = s; }
  let i = 0; s = round2(p.saldo);
  while (i < eventos.length && eventos[i].data < hoje) s = eventos[i++].saldo;
  for (const d of dias) { while (i < eventos.length && eventos[i].data === d.data) { d.eventos.push(eventos[i]); s = eventos[i++].saldo; } d.saldo = s; }
  faturas.sort((a, b) => a.data.localeCompare(b.data));
  return { plano: p, dias, eventos, faturas, fim, menor: dias.reduce((a, d) => (d.saldo < a.saldo ? d : a), dias[0]) };
}

// Maior valor por dia (reais inteiros) que respeita a reserva. Dias que já ficariam abaixo dela
// mesmo sem gastar nada não dependem do limite diário e não entram na conta.
export function maximoPorDia(dados, hoje, op = {}) {
  const base = projetar(dados, hoje, { ...op, porDia: 0 }); const piso = Number(base.plano.reserva) || 0;
  const vale = base.dias.map((d) => d.saldo >= piso);
  const ok = (v) => projetar(dados, hoje, { ...op, porDia: v }).dias.every((d, i) => !vale[i] || d.saldo >= piso);
  if (!vale.some(Boolean)) return 0;
  let a = 0; let b = 5000;
  while (a < b) { const q = Math.ceil((a + b) / 2); if (ok(q)) a = q; else b = q - 1; }
  return a;
}

// Testa uma compra por cima do plano. Olha só os dias em que ela muda o saldo.
export function testarCompra(dados, hoje, x, op = {}) {
  const p = planoDe(dados); const c = cartaoPorId(dados, x.cartao);
  const parcelas = parcelasDaCompra(c, x);
  const ate = Math.min(24, Math.max(MESES_PLANO, (partes(parcelas.at(-1).venc).y - partes(hoje).y) * 12 + partes(parcelas.at(-1).venc).m - partes(hoje).m));
  const o = { meses: ate, ...op };
  const antes = projetar(dados, hoje, o); const depois = projetar(dados, hoje, { ...o, compras: [...p.compras, x] });
  const muda = depois.dias.map((d, i) => ({ data: d.data, antes: antes.dias[i].saldo, depois: d.saldo })).filter((d) => d.depois < d.antes - 0.004);
  const menor = muda.reduce((a, d) => (!a || d.depois < a.depois ? d : a), null);
  const piso = Number(p.reserva) || 0;
  const nivel = !menor || menor.depois >= piso ? 'ok' : (menor.depois >= 0 ? 'warn' : 'bad');
  const faturas = depois.faturas.filter((f) => parcelas.some((q) => q.venc === f.venc) && f.cartao.id === c.id)
    .map((f) => ({ ...f, saldoAntes: antes.dias[difDias(hoje, f.data)]?.saldo, saldoDepois: depois.dias[difDias(hoje, f.data)]?.saldo }));
  return { nivel, parcelas, menor, faturas, primeiroProblema: muda.find((d) => d.depois < (nivel === 'bad' ? 0 : piso)) || null, falta: menor ? round2(Math.max(0, piso - menor.depois)) : 0 };
}

// Se a compra não cabe com folga, o que resolveria. Cada opção é testada, nunca presumida.
export function alternativas(dados, hoje, x) {
  const p = planoDe(dados); const out = []; const cabe = (y, op) => testarCompra(dados, hoje, y, op).nivel === 'ok';
  if (cabe(x)) return out;
  for (const c of cartoesDoPlano(dados, p)) if (c.id !== x.cartao && cabe({ ...x, cartao: c.id })) { out.push({ tipo: 'cartao', cartao: c }); break; }
  if (!out.length) for (let k = 1; k <= 60; k++) { const d = addDias(x.data, k); const c = cartaoDoDia(dados, d, p); if (c && cabe({ ...x, data: d, cartao: c.id })) { out.push({ tipo: 'esperar', data: d, cartao: c }); break; } }
  for (let n = (Number(x.vezes) || 1) + 1; n <= 12; n++) if (cabe({ ...x, vezes: n })) { out.push({ tipo: 'parcelar', vezes: n }); break; }
  for (let v = Math.ceil(p.porDia) - 1; v >= 0; v--) if (cabe(x, { porDia: v })) { out.push({ tipo: 'porDia', valor: v }); break; }
  return out;
}

// Maior compra à vista, em reais inteiros, que mantém a reserva.
export function maiorCompra(dados, hoje, cartao, data = hoje) {
  const ok = (valor) => testarCompra(dados, hoje, { cartao, data, valor, vezes: 1 }).nivel === 'ok';
  let a = 0; let b = 50000; while (a < b) { const q = Math.ceil((a + b) / 2); if (ok(q)) a = q; else b = q - 1; }
  return a;
}
