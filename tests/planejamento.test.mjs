// Dados inventados. Rodar: node --test tests/planejamento.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../js/planejamento.js';

const HOJE = '2030-03-04'; // segunda-feira
const lanc = (o) => ({ id: o.desc, tipo: 'compra', parcela: null, fixo: false, divisao: [], grupo: null, origem: 'manual', refVenc: null, ...o });
const base = (plano = {}, lancamentos = []) => ({
  pessoas: [{ id: 'eu', nome: 'Eu' }, { id: 'ana', nome: 'Ana' }], regras: [], faturas: [], grupos: [], cobrancas: [], config: {},
  cartoes: [{ id: 'roxo', nome: 'Roxo', fechamento: 11, vencimento: 18 }, { id: 'laranja', nome: 'Laranja', fechamento: 28, vencimento: 5 }],
  orcamento: { salario: { adiant: { dia: 15, valor: 1000 }, saldo: { dia: 29, valor: 1000 }, contasNo: 'saldo' } },
  lancamentos,
  planejamento: { ...P.planejamentoVazio(), saldo: 1000, saldoEm: HOJE, porDia: 10, reserva: 200, cartoesUso: ['roxo', 'laranja'], ...plano },
});
const doDia = (r, d) => r.dias.find((x) => x.data === d);

test('usa o cartão que vence mais longe e marca o dia da troca', () => {
  const r = P.projetar(base(), HOJE);
  assert.equal(doDia(r, '2030-03-10').cartao.id, 'laranja');
  assert.equal(doDia(r, '2030-03-11').cartao.id, 'roxo');
  assert.ok(doDia(r, '2030-03-11').troca);
  assert.equal(doDia(r, '2030-03-28').cartao.id, 'laranja');
});

test('compra no cartão só sai do saldo no pagamento da fatura', () => {
  const r = P.projetar(base(), HOJE);
  assert.equal(doDia(r, '2030-03-14').saldo, 1000);
  assert.equal(doDia(r, '2030-03-15').saldo, 2000);
  assert.equal(doDia(r, '2030-03-29').saldo, 3000);
  // laranja de 04 a 10/03 = 7 dias x 10, vence 05/04; roxo de 11 a 27/03 = 17 dias x 10, vence 18/04
  assert.equal(doDia(r, '2030-04-05').saldo, 2930);
  assert.equal(r.faturas.find((f) => f.venc === '2030-04-18').valor, 170);
});

test('só a minha parte da fatura entra e a dos outros aparece como pendente', () => {
  const d = base({}, [lanc({ desc: 'Mercado', cartao: 'laranja', venc: '2030-04-05', data: '2030-03-02', valor: 100, divisao: [{ pessoa: 'ana', valor: 40, pago: false }] })]);
  const f = P.projetar(d, HOJE).faturas.find((x) => x.venc === '2030-04-05');
  assert.equal(f.certo, 60); assert.equal(f.pendente, 40);
});

test('o que já foi gasto hoje reduz o limite de hoje, sem contar duas vezes', () => {
  const d = base({}, [lanc({ desc: 'Lanche', cartao: 'laranja', venc: '2030-04-05', data: HOJE, valor: 4 })]);
  const r = P.projetar(d, HOJE);
  assert.equal(r.dias[0].pode, 6);
  assert.equal(r.faturas.find((x) => x.venc === '2030-04-05').valor, 70);
});

test('fatura paga depois do dia do saldo ainda sai dele; paga antes, não', () => {
  const compra = lanc({ desc: 'Tênis', cartao: 'roxo', venc: '2030-03-18', data: '2030-02-20', valor: 300 });
  const pg = (data) => lanc({ desc: 'Pagamento', tipo: 'pagamento', cartao: 'roxo', venc: '2030-03-18', refVenc: '2030-03-18', data, valor: -300 });
  const s = (data) => doDia(P.projetar(base({}, [compra, pg(data)]), '2030-03-20'), '2030-03-20').saldo;
  assert.equal(s('2030-03-18'), 1700);
  assert.equal(s('2030-03-04'), 2000);
});

test('conta mensal no dia 30 cai no último dia do mês curto; salário do mês pode ser trocado', () => {
  const d = base({ saldoEm: '2030-02-04', fixosConta: [{ id: 'a', desc: 'Aula', valor: 50, dia: 30 }], salarios: { '2030-02|adiant': 700 } });
  const r = P.projetar(d, '2030-02-04');
  assert.ok(doDia(r, '2030-02-28').eventos.some((e) => e.desc === 'Aula' && e.valor === -50));
  assert.ok(doDia(r, '2030-02-15').eventos.some((e) => e.valor === 700));
});

test('reposição: último dia de estoque, pulando os dias de pausa', () => {
  const r = { valor: 80, estoque: 7, estoqueEm: HOJE, porCaixa: 6, pausa: [0] };
  assert.deepEqual(P.datasReposicao(r, '2030-03-20'), ['2030-03-11', '2030-03-18']);
  assert.deepEqual(P.datasReposicao({ ...r, pausa: [0, 1, 2, 3, 4, 5, 6] }, '2030-03-20'), []);
});

test('parcelas somam o valor exato e seguem o ciclo do cartão', () => {
  const c = base().cartoes[1];
  const q = P.parcelasDaCompra(c, { valor: 100, vezes: 3, data: '2030-03-28' });
  assert.deepEqual(q, [{ venc: '2030-05-05', valor: 33.33 }, { venc: '2030-06-05', valor: 33.33 }, { venc: '2030-07-05', valor: 33.34 }]);
});

test('compra: cabe, aperta ou não cabe; alternativas sugeridas realmente cabem', () => {
  const d = base({ saldo: 100, porDia: 50 }); const x = (valor) => ({ desc: 'x', cartao: 'laranja', data: HOJE, valor, vezes: 1 });
  // 05/04: 100 + 2000 - 350 = 1750
  assert.equal(P.testarCompra(d, HOJE, x(100)).nivel, 'ok');
  assert.equal(P.testarCompra(d, HOJE, x(5000)).nivel, 'bad');
  const y = x(1650); assert.equal(P.testarCompra(d, HOJE, y).nivel, 'warn');
  const alt = P.alternativas(d, HOJE, y); assert.ok(alt.length);
  for (const a of alt) {
    const z = { ...y, ...(a.cartao ? { cartao: a.cartao.id } : {}), ...(a.data ? { data: a.data } : {}), ...(a.vezes ? { vezes: a.vezes } : {}) };
    assert.equal(P.testarCompra(d, HOJE, z, a.tipo === 'porDia' ? { porDia: a.valor } : {}).nivel, 'ok');
  }
  const m = P.maiorCompra(d, HOJE, 'laranja');
  assert.equal(P.testarCompra(d, HOJE, x(m)).nivel, 'ok'); assert.notEqual(P.testarCompra(d, HOJE, x(m + 1)).nivel, 'ok');
});

test('máximo por dia respeita a reserva e um real a mais não', () => {
  const d = base(); const m = P.maximoPorDia(d, HOJE);
  const menor = (v) => Math.min(...P.projetar(d, HOJE, { porDia: v }).dias.map((x) => x.saldo));
  assert.ok(menor(m) >= 200); assert.ok(menor(m + 1) < 200);
});

test('sem configuração, informa o que falta', () => {
  const d = base(); delete d.planejamento; d.orcamento = null;
  assert.deepEqual(P.pendenciasConfig(d), ['saldo', 'porDia', 'cartoesUso', 'salario']);
});

test('estoque sem atualização há várias caixas conta uma compra só, não uma por caixa', () => {
  const r = { id: 'r', valor: 80, estoque: 6, estoqueEm: '2030-01-07', porCaixa: 6, pausa: [] };
  const dias = P.projetar(base({ reposicoes: [r] }), HOJE).dias;
  assert.equal(dias[0].reposicoes.length, 1);
  assert.ok(dias[0].reposicoes[0].atrasada);
  assert.ok(dias[1].reposicoes.length === 0);
});
