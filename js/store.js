// Armazenamento: uma Planilha Google, lida e gravada por um Apps Script (ver apps-script/Code.gs) com as
// mesmas funções de antes (carregar_pessoal/salvar_pessoal e carregar_comp/salvar_comp). O acesso é por uma
// chave que o script confere; ela fica no aparelho apenas cifrada (AES-GCM) com uma chave derivada do seu PIN.

const K = {
  cfg: 'cc_gs_cfg', ses: 'cc_gs_ses', cache: 'cc_gs_cache',
  comp: 'cc_gs_comp', compCache: 'cc_gs_comp_cache',
};
// Chaves das versões com GitHub e com Supabase: apagadas quando este aparelho entra na planilha.
const ANTIGAS = ['cc_cfg', 'cc_tok', 'cc_cache', 'cc_comp_cfg', 'cc_comp_tok', 'cc_comp_cache',
  'cc_sb_cfg', 'cc_sb_ses', 'cc_sb_cache', 'cc_sb_comp', 'cc_sb_comp_cache'];
import { PLANILHA } from './config.js';

const ITER = 310000;

const enc = new TextEncoder(); const dec = new TextDecoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

const lsGet = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sem espaço/privado */ } };
const lsDel = (k) => { try { localStorage.removeItem(k); } catch { /* idem */ } };

async function derivar(pin, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function cifrar(key, texto) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(texto));
  return { iv: b64(iv), ct: b64(ct) };
}
async function decifrar(key, blob) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(blob.iv) }, key, unb64(blob.ct));
  return dec.decode(pt);
}

// "Manter conectado": guarda no IndexedDB a chave AES já derivada do PIN, como CryptoKey NÃO exportável.
// A sessão continua cifrada no localStorage; o script do app consegue usar a chave, mas ninguém consegue
// copiar os bytes dela para fora do navegador. Quem abrir o app neste aparelho entra sem PIN.
const IDB = 'cc_chaves';
function idb(modo, fn) {
  return new Promise((ok, erro) => {
    const req = indexedDB.open(IDB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('k');
    req.onerror = () => erro(req.error);
    req.onsuccess = () => {
      const db = req.result; const tx = db.transaction('k', modo); const r = fn(tx.objectStore('k'));
      tx.oncomplete = () => { db.close(); ok(r?.result); };
      tx.onerror = () => { db.close(); erro(tx.error); };
    };
  });
}

export class ErroConflito extends Error {}
export class ErroLogin extends Error {}

function normalizarUrl(url) {
  const u = String(url || '').trim();
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(u)) throw new Error('Use o endereço do App da Web, no formato https://script.google.com/macros/s/…/exec (termina em /exec).');
  return u;
}

// ======================= sessão (chave de acesso + PIN) =======================
export class Sessao {
  constructor() { this.cfg = lsGet(K.cfg); this.key = null; this.ses = null; }

  get configurado() { return !!(this.cfg && lsGet(K.ses)); }
  get desbloqueado() { return !!this.ses; }
  get usuario() { return this.cfg ? { email: 'Planilha Google' } : null; }

  // Primeiro acesso neste aparelho: confere a chave no script e guarda tudo cifrado pelo PIN.
  async entrar({ url, chave, pin }) {
    if (!pin || pin.length < 6) throw new Error('Use um PIN/senha com pelo menos 6 caracteres.');
    const k = String(chave || '').trim();
    if (!k) throw new Error('Cole a chave de acesso.');
    this.cfg = { url: normalizarUrl(url || PLANILHA.url) };
    this.ses = { chave: k };
    await this.rpc('ping'); // erro de chave ou de endereço aparece aqui
    const salt = crypto.getRandomValues(new Uint8Array(16));
    this.key = await derivar(pin, salt);
    this.cfg.salt = b64(salt);
    lsSet(K.cfg, this.cfg);
    await this.guardar();
    ANTIGAS.forEach(lsDel);
  }

  async guardar() { if (this.key && this.ses) lsSet(K.ses, await cifrar(this.key, JSON.stringify(this.ses))); }
  async lerGuardada(key = this.key) {
    const b = lsGet(K.ses); if (!b || !key) return null;
    return JSON.parse(await decifrar(key, b));
  }

  async desbloquear(pin) {
    if (!this.configurado) throw new Error('Aparelho não configurado.');
    const key = await derivar(pin, unb64(this.cfg.salt));
    try { this.ses = await this.lerGuardada(key); } catch { throw new Error('PIN incorreto.'); }
    this.key = key;
  }
  bloquear() { this.ses = null; this.key = null; }

  async lembrar() { if (this.key) await idb('readwrite', (st) => st.put(this.key, K.ses)); }
  async esquecer() { try { await idb('readwrite', (st) => st.delete(K.ses)); } catch { /* sem IndexedDB */ } }
  // Abre sem PIN, se este aparelho foi marcado para manter conectado. Retorna true se abriu.
  async desbloquearSalvo() {
    if (!this.configurado) return false;
    let key;
    try { key = await idb('readonly', (st) => st.get(K.ses)); } catch { return false; }
    if (!key) return false;
    try { this.ses = await this.lerGuardada(key); } catch { await this.esquecer(); return false; }
    this.key = key;
    return true;
  }

  // O script responde sempre 200 com { ok, r } ou { ok:false, codigo, msg }. O corpo vai como text/plain
  // para o navegador não fazer a checagem prévia (CORS), que o Apps Script não responde.
  async rpc(nome, args = {}) {
    if (!this.ses) throw new ErroLogin('App bloqueado.');
    let resp;
    try {
      resp = await fetch(this.cfg.url, {
        method: 'POST', cache: 'no-store', redirect: 'follow',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ chave: this.ses.chave, fn: nome, args }),
      });
    } catch { throw new Error('Não consegui falar com a planilha. Confira a internet e o endereço do App da Web.'); }
    const texto = await resp.text();
    let j; try { j = JSON.parse(texto); } catch { throw new Error('A planilha não respondeu como esperado. Confira se o App da Web está implantado com acesso para "Qualquer pessoa".'); }
    if (j.ok) return j.r ?? null;
    if (j.codigo === 'conflito') throw new ErroConflito(j.msg);
    if (j.codigo === 'auth') throw new ErroLogin('Chave de acesso inválida. Confira a chave no menu "Controle de Cartões" da planilha.');
    throw new Error(j.msg || 'Erro na planilha.');
  }

  sair() {
    this.bloquear(); this.esquecer();
    Object.values(K).forEach(lsDel);
    this.cfg = null;
  }

  async lerCacheDe(k) {
    const c = lsGet(k); if (!c || !this.key) return null;
    try { return JSON.parse(await decifrar(this.key, c)); } catch { return null; }
  }
  async gravarCacheEm(k, obj) { if (this.key) lsSet(k, await cifrar(this.key, JSON.stringify(obj))); }
}

// ======================= dados pessoais =======================
export class Store {
  constructor(sessao) { this.s = sessao; this.revisao = null; }
  get configurado() { return this.s.configurado; }
  get desbloqueado() { return this.s.desbloqueado; }

  lerCache() { return this.s.lerCacheDe(K.cache); }
  gravarCache(obj) { return this.s.gravarCacheEm(K.cache, obj); }

  // Retorna { dados } ou { dados: null } se este usuário ainda não tem dados na planilha.
  async carregar() {
    const r = await this.s.rpc('carregar_pessoal');
    if (!r) { this.revisao = null; return { dados: null }; }
    this.revisao = r.revisao;
    await this.gravarCache({ dados: r.dados, revisao: this.revisao, pendente: false });
    return { dados: r.dados };
  }

  async salvar(dados) {
    dados.atualizadoEm = new Date().toISOString();
    this.revisao = await this.s.rpc('salvar_pessoal', { p_dados: dados, p_revisao: this.revisao });
    await this.gravarCache({ dados, revisao: this.revisao, pendente: false });
  }

  async marcarPendente(dados) { await this.gravarCache({ dados, revisao: this.revisao, pendente: true }); }
}

// ======================= casa e viagens (espaço do casal) =======================
export class StoreComp {
  constructor(sessao) { this.s = sessao; this.revisao = null; this.cfg = lsGet(K.comp); }
  get configurado() { return !!(this.cfg?.espaco && this.s.configurado); }
  get desbloqueado() { return this.s.desbloqueado; }

  // Cria o espaço (com os dados iniciais) ou entra num existente pelo código que a outra pessoa passou.
  async conectar({ nome, codigo, dadosIniciais }) {
    const eu = String(nome || '').trim();
    if (!eu) throw new Error('Informe seu nome.');
    let espaco; let cod = null;
    if (codigo) espaco = await this.s.rpc('entrar_espaco', { p_codigo: String(codigo).trim() });
    else { const r = await this.s.rpc('criar_espaco', { p_dados: dadosIniciais }); espaco = r.id; cod = r.codigo; }
    this.cfg = { espaco, eu, codigo: cod };
    lsSet(K.comp, this.cfg);
  }

  sair() { this.cfg = null; this.revisao = null; lsDel(K.comp); lsDel(K.compCache); }

  lerCache() { return this.s.lerCacheDe(K.compCache); }
  gravarCache(obj) { return this.s.gravarCacheEm(K.compCache, obj); }

  async carregar() {
    const r = await this.s.rpc('carregar_comp', { p_espaco: this.cfg.espaco });
    this.revisao = r.revisao;
    if (r.codigo && r.codigo !== this.cfg.codigo) { this.cfg.codigo = r.codigo; lsSet(K.comp, this.cfg); }
    await this.gravarCache({ dados: r.dados, revisao: this.revisao, pendente: false });
    return { dados: r.dados };
  }

  async salvar(dados) {
    dados.atualizadoEm = new Date().toISOString();
    this.revisao = await this.s.rpc('salvar_comp', { p_espaco: this.cfg.espaco, p_dados: dados, p_revisao: this.revisao });
    await this.gravarCache({ dados, revisao: this.revisao, pendente: false });
  }

  async marcarPendente(dados) { await this.gravarCache({ dados, revisao: this.revisao, pendente: true }); }
}
