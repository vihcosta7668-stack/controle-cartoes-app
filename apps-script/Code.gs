/**
 * Controle de Cartões — armazenamento em Planilha Google.
 *
 * Cole este arquivo em Extensões > Apps Script de uma planilha sua e implante como App da Web
 * (passo a passo no README). O app guarda todos os dados como um JSON dividido em pedaços nas abas
 * "_dados" (cartões) e "_casa" (casa e viagens). As outras abas (Lançamentos, Me devem, Cobranças,
 * Pessoas) são só para você olhar: o script as reescreve a cada gravação, e mexer nelas não muda o app.
 *
 * Acesso: toda chamada precisa da chave de acesso, guardada nas propriedades do script (não na planilha).
 * Sem a chave, o script responde "auth" e não devolve nada.
 */

const TAM = 40000;                       // limite da célula é 50.000 caracteres
const ABA = { pessoal: '_dados', casa: '_casa' };

// ---------------------------------------------------------------- menu (chave de acesso)
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Controle de Cartões')
    .addItem('Mostrar a chave de acesso', 'mostrarChave')
    .addItem('Gerar uma chave nova (desconecta os aparelhos)', 'novaChave')
    .addToUi();
}
function chaveAtual_() { return PropertiesService.getScriptProperties().getProperty('CHAVE'); }
function gerarChave_() {
  const k = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('CHAVE', k);
  return k;
}
function mostrarChave() {
  const k = chaveAtual_() || gerarChave_();
  SpreadsheetApp.getUi().alert('Chave de acesso', 'Cole esta chave no app, junto com o endereço do App da Web. Não compartilhe.\n\n' + k, SpreadsheetApp.getUi().ButtonSet.OK);
}
function novaChave() {
  const ui = SpreadsheetApp.getUi();
  if (ui.alert('Gerar uma chave nova?', 'Todos os aparelhos conectados vão precisar da chave nova.', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  ui.alert('Chave nova', gerarChave_(), ui.ButtonSet.OK);
}

// ---------------------------------------------------------------- web app
function doGet() { return saida_({ ok: true, msg: 'Controle de Cartões. Abra o app para usar.' }); }

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    const chave = chaveAtual_();
    if (!chave || !req || String(req.chave) !== chave) return saida_({ ok: false, codigo: 'auth', msg: 'Chave de acesso inválida.' });
    const rota = ROTAS[req.fn];
    if (!rota) return saida_({ ok: false, codigo: 'erro', msg: 'Função desconhecida.' });
    const lock = LockService.getScriptLock();
    lock.waitLock(25000);
    try { return saida_({ ok: true, r: rota(req.args || {}) }); } finally { lock.releaseLock(); }
  } catch (err) {
    if (err && err.conflito) return saida_({ ok: false, codigo: 'conflito', msg: 'Os dados foram alterados em outro aparelho.' });
    return saida_({ ok: false, codigo: 'erro', msg: String((err && err.message) || err) });
  }
}
function saida_(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }

const ROTAS = {
  ping: () => 'ok',
  carregar_pessoal: () => ler_(ABA.pessoal),
  salvar_pessoal: (a) => { const rev = gravar_(ABA.pessoal, a.p_dados, a.p_revisao); try { visoes_(a.p_dados); } catch (e) { /* só visualização */ } return rev; },
  criar_espaco: (a) => {
    if (ler_(ABA.casa)) throw new Error('Casa e viagens já existem nesta planilha. Use "Entrar com código".');
    const codigo = Utilities.getUuid().replace(/-/g, '').slice(0, 8).toUpperCase();
    PropertiesService.getScriptProperties().setProperty('CODIGO_CASA', codigo);
    const revisao = gravar_(ABA.casa, a.p_dados, null);
    return { id: 'casal', codigo: codigo, revisao: revisao };
  },
  entrar_espaco: (a) => {
    const cod = PropertiesService.getScriptProperties().getProperty('CODIGO_CASA');
    if (!cod || String(a.p_codigo || '').trim().toUpperCase() !== cod) throw new Error('Código não encontrado.');
    return 'casal';
  },
  carregar_comp: () => {
    const r = ler_(ABA.casa);
    if (!r) throw new Error('Casa e viagens ainda não foram criadas.');
    r.codigo = PropertiesService.getScriptProperties().getProperty('CODIGO_CASA');
    return r;
  },
  salvar_comp: (a) => gravar_(ABA.casa, a.p_dados, a.p_revisao),
};

// ---------------------------------------------------------------- armazenamento (JSON em pedaços)
// Linha 1: A = "revisao", B = número. Linhas 3 em diante: um pedaço do JSON por linha, coluna A.
function aba_(nome) {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(nome);
  if (!sh) {
    sh = ss.insertSheet(nome);
    sh.getRange(1, 1).setValue('revisao');
    sh.getRange(1, 2).setValue(0);
    sh.getRange(2, 1).setValue('Aba técnica do app: não edite. Os dados ficam em JSON nas linhas abaixo.');
  }
  return sh;
}
function ler_(nome) {
  const sh = aba_(nome);
  const n = sh.getLastRow();
  if (n < 3) return null;
  const pedacos = sh.getRange(3, 1, n - 2, 1).getValues().map((r) => r[0]);
  return { revisao: Number(sh.getRange(1, 2).getValue()) || 0, dados: JSON.parse(pedacos.join('')) };
}
// Mesma regra do banco antigo: revisão nula só vale se ainda não há dados; senão tem que ser a atual.
function gravar_(nome, dados, revBase) {
  if (!dados || typeof dados !== 'object' || Array.isArray(dados)) throw new Error('Dados inválidos.');
  const sh = aba_(nome);
  const existe = sh.getLastRow() >= 3;
  const atual = Number(sh.getRange(1, 2).getValue()) || 0;
  if (revBase === null || revBase === undefined) { if (existe) throw { conflito: true }; }
  else if (!existe || Number(revBase) !== atual) throw { conflito: true };
  const texto = JSON.stringify(dados);
  const pedacos = [];
  for (let i = 0; i < texto.length; i += TAM) pedacos.push([texto.slice(i, i + TAM)]);
  const fim = sh.getLastRow();
  if (fim >= 3) sh.getRange(3, 1, fim - 2, 1).clearContent();
  sh.getRange(3, 1, pedacos.length, 1).setNumberFormat('@').setValues(pedacos);
  const nova = atual + 1;
  sh.getRange(1, 2).setValue(nova);
  return nova;
}

// ---------------------------------------------------------------- abas só para olhar
function visoes_(d) {
  const nomePessoa = {};
  (d.pessoas || []).forEach((p) => { nomePessoa[p.id] = p.nome; });
  const nome = (id) => nomePessoa[id] || id;
  const nomeCartao = {};
  (d.cartoes || []).forEach((c) => { nomeCartao[c.id] = c.nome; });

  const lanc = [['Data', 'Descrição', 'Cartão', 'Vence', 'Valor', 'Tipo', 'Parcela', 'Fixo', 'Divisão']];
  (d.lancamentos || []).slice().sort((a, b) => String(b.data).localeCompare(String(a.data))).forEach((l) => {
    lanc.push([
      l.data || '', l.desc || '', nomeCartao[l.cartao] || l.cartao || '', l.venc || '', Number(l.valor) || 0, l.tipo || '',
      l.parcela ? l.parcela.n + '/' + l.parcela.total : '', l.fixo ? 'sim' : '',
      (l.divisao || []).map((x) => nome(x.pessoa) + ' ' + Number(x.valor).toFixed(2).replace('.', ',') + (x.pago ? ' (pago)' : ' (aberto)')).join('; '),
    ]);
  });
  escrever_('Lançamentos', lanc, [5]);

  const aberto = {};
  (d.lancamentos || []).forEach((l) => (l.divisao || []).forEach((x) => {
    if (x.pago || x.pessoa === 'eu') return;
    const o = aberto[x.pessoa] || (aberto[x.pessoa] = { total: 0, qtd: 0 });
    o.total += Number(x.valor) || 0; o.qtd += 1;
  }));
  const dev = [['Pessoa', 'Em aberto (R$)', 'Lançamentos', 'Obs.']];
  Object.keys(aberto).sort((a, b) => aberto[b].total - aberto[a].total).forEach((id) => dev.push([nome(id), Math.round(aberto[id].total * 100) / 100, aberto[id].qtd, '']));
  dev.push(['', '', '', 'Soma simples das divisões ainda não pagas; o app também conta parcelas previstas e grupos.']);
  escrever_('Me devem', dev, [2]);

  const cob = [['Enviada em', 'Pessoa', 'Cartão', 'Vence', 'Total']];
  (d.cobrancas || []).slice().sort((a, b) => String(b.em).localeCompare(String(a.em))).forEach((c) => cob.push([c.em || '', nome(c.pessoa), nomeCartao[c.cartao] || c.cartao || '', c.venc || '', Number(c.total) || 0]));
  escrever_('Cobranças', cob, [5]);

  const pes = [['Nome', 'Telefone']];
  (d.pessoas || []).forEach((p) => pes.push([p.nome || '', p.telefone || '']));
  escrever_('Pessoas', pes, []);
}
function escrever_(nome, linhas, colsMoeda) {
  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName(nome) || ss.insertSheet(nome);
  sh.clear();
  sh.getRange(1, 1, linhas.length, linhas[0].length).setValues(linhas);
  sh.getRange(1, 1, 1, linhas[0].length).setFontWeight('bold');
  sh.setFrozenRows(1);
  (colsMoeda || []).forEach((c) => { if (linhas.length > 1) sh.getRange(2, c, linhas.length - 1, 1).setNumberFormat('#,##0.00'); });
}
