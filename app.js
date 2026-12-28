// Monitor de Investimentos — versão online (só consulta).
// Os números são calculados pelo programa do computador e gravados na
// coleção "site" do Firestore; aqui só são lidos e desenhados.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup,
  signInWithRedirect, signOut,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, doc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const $ = (id) => document.getElementById(id);
const TELAS_FIXAS = ["tela-login", "tela-carregando", "tela-sem-permissao"];
const TELAS_DADOS = ["dashboard", "acoes", "fundos", "patrimonio", "dividendos"];
function mostrarFixa(tela) {
  [...TELAS_FIXAS, ...TELAS_DADOS.map((t) => `tela-${t}`)].forEach((t) => { $(t).hidden = t !== tela; });
  $("abas").hidden = true;
}

// ── Formatação ──────────────────────────────
const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const brlCurto = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", notation: "compact", maximumFractionDigits: 1 });
let oculto = localStorage.getItem("ocultar") === "1";
const dinheiro = (v) => (v == null ? "—" : oculto ? "R$ •••••" : brl.format(v));
const dinheiroCurto = (v) => (v == null ? "—" : oculto ? "•••" : brlCurto.format(v));
const num = (s) => { if (s == null || s === "" || s === "—") return null; const v = parseFloat(String(s).replace(",", ".")); return Number.isFinite(v) ? v : null; };
const dec = (v, casas = 1) => (v == null ? "—" : v.toFixed(casas).replace(".", ","));
const pct = (v) => (v == null ? "—" : `${v >= 0 ? "+" : ""}${dec(v)}%`);
const classeSinal = (v) => (v == null ? "" : v >= 0 ? "pos" : "neg");
const pctCor = (v) => `<span class="${classeSinal(v)}">${pct(v)}</span>`;
const dataBR = (iso) => { if (!iso) return ""; const [a, m, d] = iso.slice(0, 10).split("-"); return `${d}/${m}/${a}`; };
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const semAcento = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
function selo(status) {
  const s = String(status || "");
  const classe = s.includes("BOM") ? "bom" : s.includes("MÉDIO") ? "medio" : s.includes("RUIM") ? "ruim" : "cinza";
  const texto = s.replace(/^[^A-Za-zÀ-ú]+/, "") || "—";
  return `<span class="selo ${classe}">${esc(texto)}</span>`;
}
function textoAtualizado(meta) {
  if (!meta?.quando) return "";
  const q = meta.quando;
  return `Atualizado em ${q.toLocaleDateString("pt-BR")} às ${q.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}${meta.computador ? ` (${meta.computador})` : ""}`;
}

// ── Dica (tooltip) ──────────────────────────
const dica = $("dica");
function mostrarDica(html, x, y) {
  dica.innerHTML = html; dica.hidden = false;
  const r = dica.getBoundingClientRect();
  dica.style.left = `${Math.min(window.innerWidth - r.width - 8, Math.max(8, x - r.width / 2))}px`;
  dica.style.top = `${Math.max(8, y - r.height - 12)}px`;
}
const esconderDica = () => { dica.hidden = true; };
window.addEventListener("scroll", esconderDica, { passive: true });

// ── Login ───────────────────────────────────
$("btn-entrar").onclick = async () => {
  $("erro-login").hidden = true;
  const prov = new GoogleAuthProvider();
  try {
    await signInWithPopup(auth, prov);
  } catch (e) {
    if (e.code === "auth/popup-blocked" || e.code === "auth/operation-not-supported-in-this-environment") {
      await signInWithRedirect(auth, prov);
      return;
    }
    if (e.code !== "auth/popup-closed-by-user" && e.code !== "auth/cancelled-popup-request") {
      $("erro-login").textContent = `Não foi possível entrar: ${e.message}`;
      $("erro-login").hidden = false;
    }
  }
};
$("btn-sair").onclick = () => signOut(auth);
$("btn-copiar-uid").onclick = () => navigator.clipboard?.writeText($("uid").textContent);
$("btn-olho").onclick = () => {
  oculto = !oculto;
  localStorage.setItem("ocultar", oculto ? "1" : "0");
  atualizarOlho();
  desenharTela();
};
function atualizarOlho() {
  $("btn-olho").textContent = oculto ? "🙈" : "👁";
  $("btn-olho").title = oculto ? "Mostrar valores" : "Ocultar valores";
}
atualizarOlho();

// ── Dados (atualizam sozinhos quando o programa grava) ──
const dados = {};      // nome do documento -> conteúdo
const metas = {};      // nome do documento -> {quando, computador}
let leituras = [];
let bloqueado = false;

onAuthStateChanged(auth, (usuario) => {
  leituras.forEach((parar) => parar());
  leituras = [];
  bloqueado = false;
  Object.keys(dados).forEach((k) => delete dados[k]);
  $("topo-acoes").hidden = !usuario;
  if (!usuario) { mostrarFixa("tela-login"); return; }
  mostrarFixa("tela-carregando");
  for (const nome of ["resumo", "acoes", "fundos", "patrimonio", "dividendos", "scores", "precos"]) {
    leituras.push(onSnapshot(doc(db, "site", nome), (snap) => {
      if (!snap.exists()) return;
      const f = snap.data();
      dados[nome] = JSON.parse(f.dados);
      metas[nome] = { quando: f.gerado_em?.toDate?.(), computador: f.computador };
      desenharTela();
    }, (erro) => {
      if (erro.code === "permission-denied") {
        bloqueado = true;
        $("uid").textContent = usuario.uid;
        $("email-logado").textContent = `Conta: ${usuario.email}`;
        mostrarFixa("tela-sem-permissao");
      } else {
        $("tela-carregando").innerHTML = `<p class="erro">Erro ao ler os dados: ${esc(erro.message)}</p>`;
        mostrarFixa("tela-carregando");
      }
    }));
  }
});

// ── Navegação ───────────────────────────────
const telaAtual = () => { const t = location.hash.slice(1); return TELAS_DADOS.includes(t) ? t : "dashboard"; };
window.addEventListener("hashchange", () => { window.scrollTo(0, 0); desenharTela(); });

function desenharTela() {
  if (bloqueado) return;
  const tela = telaAtual();
  const precisa = { dashboard: "resumo", acoes: "acoes", fundos: "fundos", patrimonio: "patrimonio", dividendos: "dividendos" }[tela];
  if (!dados[precisa]) { if (!dados.resumo && !dados.acoes && !dados.fundos) mostrarFixa("tela-carregando"); return; }
  TELAS_FIXAS.forEach((t) => { $(t).hidden = true; });
  TELAS_DADOS.forEach((t) => { $(`tela-${t}`).hidden = t !== tela; });
  $("abas").hidden = false;
  document.querySelectorAll("#abas a").forEach((a) => a.classList.toggle("ativa", a.dataset.tela === tela));
  esconderDica();
  if (tela === "dashboard") desenharDashboard();
  if (tela === "acoes") desenharAcoes();
  if (tela === "fundos") desenharFundos();
  if (tela === "patrimonio") desenharPatrimonio();
  if (tela === "dividendos") desenharDividendosTela();
}

function ligarAlternar(id, aoMudar) {
  document.querySelectorAll(`#${id} button`).forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll(`#${id} button`).forEach((x) => {
        x.classList.toggle("ativo", x === b); x.setAttribute("aria-selected", x === b);
      });
      aoMudar(b.dataset.modo ?? b.dataset.v);
    };
  });
}

// ── Gráficos (SVG) ──────────────────────────
// Linha: 2px, lavado de 10%, ponto final com anel; cruz + dica ao passar o mouse
function graficoLinha(alvo, pts, { fmt, fmtEixo, altura = 190, dominio } = {}) {
  if (pts.length < 2) { alvo.innerHTML = '<p class="vazio">Poucos pontos ainda.</p>'; return; }
  const W = 520, H = altura, E = 46, D = 12, T = 14, B = 24;
  const tempos = pts.map((p) => new Date(p.data).getTime());
  const t0 = Math.min(...tempos), t1 = Math.max(...tempos);
  let lo, hi;
  if (dominio) [lo, hi] = dominio;
  else {
    const vals = pts.map((p) => p.valor);
    lo = Math.min(...vals); hi = Math.max(...vals);
    const folga = (hi - lo) * 0.08 || Math.abs(hi) * 0.05 || 1; lo -= folga; hi += folga;
  }
  const x = (t) => E + ((t - t0) / (t1 - t0 || 1)) * (W - E - D);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const caminho = pts.map((p, i) => `${i ? "L" : "M"}${x(tempos[i]).toFixed(1)},${y(p.valor).toFixed(1)}`).join("");
  const area = `${caminho}L${x(tempos.at(-1)).toFixed(1)},${H - B}L${x(tempos[0]).toFixed(1)},${H - B}Z`;
  const marcas = dominio ? [lo, (lo + hi) / 2, hi] : [lo + (hi - lo) * 0.1, (lo + hi) / 2, hi - (hi - lo) * 0.1];
  const ultimo = pts.at(-1);
  alvo.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" role="img">
      ${marcas.map((v) => `<line x1="${E}" x2="${W - D}" y1="${y(v)}" y2="${y(v)}" stroke="var(--grade)" stroke-width="1"/>
        <text x="${E - 6}" y="${y(v) + 4}" text-anchor="end">${fmtEixo(v)}</text>`).join("")}
      <text x="${E}" y="${H - 6}">${dataBR(pts[0].data)}</text>
      <text x="${W - D}" y="${H - 6}" text-anchor="end">${dataBR(ultimo.data)}</text>
      <path d="${area}" fill="var(--accent-lavado)"/>
      <path d="${caminho}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      <line class="cruz" y1="${T}" y2="${H - B}" stroke="var(--fg2)" stroke-width="1" visibility="hidden"/>
      <circle class="ponto-hover" r="4" fill="var(--accent)" stroke="var(--card)" stroke-width="2" visibility="hidden"/>
      <circle cx="${x(tempos.at(-1))}" cy="${y(ultimo.valor)}" r="4" fill="var(--accent)" stroke="var(--card)" stroke-width="2"/>
      <rect class="alvo" x="${E}" y="0" width="${W - E - D}" height="${H}" fill="transparent"/>
    </svg>`;
  const svg = alvo.querySelector("svg");
  const cruz = svg.querySelector(".cruz"), ph = svg.querySelector(".ponto-hover");
  const mover = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    let i = 0, melhor = Infinity;
    tempos.forEach((t, k) => { const dd = Math.abs(x(t) - px); if (dd < melhor) { melhor = dd; i = k; } });
    const cx = x(tempos[i]), cy = y(pts[i].valor);
    cruz.setAttribute("x1", cx); cruz.setAttribute("x2", cx); cruz.setAttribute("visibility", "visible");
    ph.setAttribute("cx", cx); ph.setAttribute("cy", cy); ph.setAttribute("visibility", "visible");
    mostrarDica(`${dataBR(pts[i].data)}<br><b>${fmt(pts[i].valor)}</b>`, r.left + (cx / W) * r.width, r.top + (cy / H) * r.height);
  };
  const sair = () => { cruz.setAttribute("visibility", "hidden"); ph.setAttribute("visibility", "hidden"); esconderDica(); };
  const alvoHover = svg.querySelector(".alvo");
  alvoHover.addEventListener("pointermove", mover);
  alvoHover.addEventListener("pointerdown", mover);
  alvoHover.addEventListener("pointerleave", sair);
}

// Histórico de score: um ponto por dia (o último do dia), escala 0–100
function graficoScore(alvo, serie) {
  const porDia = new Map();
  (serie || []).forEach(([d, s]) => { if (s != null) porDia.set(d, s); });
  const pts = [...porDia].map(([data, valor]) => ({ data, valor }));
  if (pts.length < 2) {
    alvo.innerHTML = `<p class="vazio">O gráfico aparece a partir do segundo dia de histórico${pts.length ? ` (hoje: ${dec(pts[0].valor)})` : ""}.</p>`;
    return;
  }
  graficoLinha(alvo, pts, { fmt: (v) => `score ${dec(v)}`, fmtEixo: (v) => v.toFixed(0), altura: 150, dominio: [0, 100] });
}

// ── Dashboard ───────────────────────────────
let modoDashboard = "atual";
ligarAlternar("modo-dashboard", (m) => { modoDashboard = m; desenharDashboard(); });

function desenharDashboard() {
  const d = dados.resumo[modoDashboard];
  $("atualizado-dashboard").textContent = textoAtualizado(metas.resumo);
  desenharCartoes(d.patrimonio);
  const pts = (d.evolucao?.pontos || []).filter((p) => p.valor != null);
  graficoLinha($("grafico-evolucao"), pts, { fmt: dinheiro, fmtEixo: dinheiroCurto });
  $("tabela-evolucao").innerHTML = pts.length ? `<table><tr><th>Data</th><th class="num">Valor</th></tr>
    ${pts.slice().reverse().map((p) => `<tr><td>${dataBR(p.data)}</td><td class="num">${dinheiro(p.valor)}</td></tr>`).join("")}</table>` : "";
  desenharDividendos(d.dividendos_mensal || []);
  desenharAlocacao(d.alocacao || []);
  desenharAlertas(d.alertas || []);
  desenharTopAcoes(d.top_acoes_bom || []);
  desenharEventos(d.proximos_eventos || []);
}

function desenharCartoes(p) {
  const varDiv = p.div_var_vs_ano_anterior;
  const cartoes = [
    { rotulo: "Patrimônio", valor: dinheiro(p.total), detalhe: `Investido ${dinheiro(p.total_investido)}` },
    { rotulo: "Ganho", valor: dinheiro(p.ganho_total), detalhe: pctCor(p.ganho_pct), classe: classeSinal(p.ganho_total) },
    { rotulo: "Dividendos no ano", valor: dinheiro(p.dividendos_ano),
      detalhe: `Ano anterior ${dinheiro(p.dividendos_ano_anterior)}${varDiv != null ? ` · ${pctCor(varDiv)}` : ""}` },
    { rotulo: "Dividendos (total)", valor: dinheiro(p.dividendos_total_historico), detalhe: "desde o início" },
  ];
  $("cartoes").innerHTML = cartoes.map((c) => `
    <div class="cartao"><div class="rotulo">${c.rotulo}</div>
      <div class="valor ${c.classe || ""}">${c.valor}</div><div class="detalhe">${c.detalhe}</div></div>`).join("");
}

// Colunas: ≤ 24px, ponta arredondada de 4px, só o maior valor rotulado
// itens: [{rotulo, eixo (texto curto embaixo), valor}]
function graficoColunas(alvo, itens, rotuloAria) {
  if (!itens.length) { alvo.innerHTML = '<p class="vazio">Sem lançamentos no período.</p>'; return; }
  const W = 520, H = 190, E = 46, D = 8, T = 18, B = 24;
  const maxV = Math.max(...itens.map((m) => m.valor || 0)) || 1;
  const faixa = (W - E - D) / itens.length;
  const larg = Math.min(24, faixa * 0.6);
  const y = (v) => T + (1 - Math.max(0, v) / maxV) * (H - T - B);
  const iMax = itens.findIndex((m) => (m.valor || 0) === maxV);
  const passo = Math.ceil(itens.length / 12);   // no máximo ~12 rótulos no eixo
  const coluna = (m, i) => {
    const v = m.valor || 0;
    const cx = E + faixa * i + faixa / 2, topo = y(v), alt = H - B - topo;
    if (alt <= 0) return "";
    const r = Math.min(4, alt, larg / 2), x0 = cx - larg / 2, x1 = cx + larg / 2, base = H - B;
    return `<path d="M${x0},${base}V${topo + r}Q${x0},${topo} ${x0 + r},${topo}H${x1 - r}Q${x1},${topo} ${x1},${topo + r}V${base}Z" fill="var(--accent)"/>`;
  };
  alvo.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(rotuloAria)}">
      <line x1="${E}" x2="${W - D}" y1="${H - B}" y2="${H - B}" stroke="var(--grade)" stroke-width="1"/>
      <line x1="${E}" x2="${W - D}" y1="${y(maxV)}" y2="${y(maxV)}" stroke="var(--grade)" stroke-width="1"/>
      <text x="${E - 6}" y="${y(maxV) + 4}" text-anchor="end">${dinheiroCurto(maxV)}</text>
      <text x="${E - 6}" y="${H - B + 4}" text-anchor="end">0</text>
      ${itens.map(coluna).join("")}
      ${itens.map((m, i) => (i % passo ? "" : `<text x="${E + faixa * i + faixa / 2}" y="${H - 6}" text-anchor="middle">${esc(m.eixo)}</text>`)).join("")}
      ${iMax >= 0 ? `<text class="rotulo-dado" x="${E + faixa * iMax + faixa / 2}" y="${y(maxV) - 5}" text-anchor="middle">${dinheiroCurto(maxV)}</text>` : ""}
      ${itens.map((m, i) => `<rect class="alvo-col" data-i="${i}" x="${E + faixa * i}" y="0" width="${faixa}" height="${H}" fill="transparent"/>`).join("")}
    </svg>`;
  alvo.querySelectorAll(".alvo-col").forEach((el) => {
    const mostrarCol = (ev) => {
      const m = itens[+el.dataset.i];
      mostrarDica(`${esc(m.rotulo)}<br><b>${dinheiro(m.valor || 0)}</b>`, ev.clientX, ev.clientY);
    };
    el.addEventListener("pointermove", mostrarCol);
    el.addEventListener("pointerdown", mostrarCol);
    el.addEventListener("pointerleave", esconderDica);
  });
}
const tabelaValores = (titulo, itens) => `<table><tr><th>${titulo}</th><th class="num">Valor</th></tr>
  ${itens.map((m) => `<tr><td>${esc(m.rotulo)}</td><td class="num">${dinheiro(m.valor || 0)}</td></tr>`).join("")}</table>`;

function desenharDividendos(meses) {
  const itens = meses.map((m) => ({ rotulo: m.mes_label, eixo: String(m.mes_label).slice(0, 3), valor: m.valor || 0 }));
  graficoColunas($("grafico-dividendos"), itens, "Dividendos por mês");
  $("tabela-dividendos").innerHTML = itens.length ? tabelaValores("Mês", itens) : "";
}

// Barras horizontais (alocação, por tipo, por ativo)
function barrasHorizontais(itens) {
  const maxV = Math.max(...itens.map((i) => i.valor || 0)) || 1;
  return `<div class="barras">${itens.map((i) => `
    <div class="barra-linha" title="${esc(i.nome)}: ${dinheiro(i.valor)}">
      <span class="rot">${esc(i.nome)}</span>
      <div class="barra-fundo"><div class="barra" style="width:${(Math.max(0, i.valor || 0) / maxV) * 100}%"></div></div>
      <span class="pct">${i.texto}</span>
    </div>`).join("")}</div>`;
}

function desenharAlocacao(itens) {
  const alvo = $("alocacao");
  if (!itens.length) { alvo.innerHTML = '<p class="vazio">Sem posições.</p>'; return; }
  const maxP = Math.max(...itens.map((i) => i.percentual || 0)) || 1;
  alvo.innerHTML = `<div class="barras">${itens.map((i) => `
    <div class="barra-linha" title="${esc(i.categoria)}: ${dinheiro(i.valor)}">
      <span>${esc(i.categoria)}</span>
      <div class="barra-fundo"><div class="barra" style="width:${((i.percentual || 0) / maxP) * 100}%"></div></div>
      <span class="pct">${dec(i.percentual || 0)}%</span>
    </div>`).join("")}</div>`;
}

function desenharAlertas(lista) {
  $("alertas").innerHTML = lista.length
    ? `<ul class="lista">${lista.map((a) => `<li><span><b>${esc(a.ticker)}</b> ${esc(a.descricao)}</span>
        <span class="meta">${esc(a.tipo)}</span></li>`).join("")}</ul>`
    : '<p class="vazio">Nenhum alerta.</p>';
}

function desenharTopAcoes(lista) {
  $("top-acoes").innerHTML = lista.length
    ? `<ul class="lista">${lista.map((a) => `<li><span><b>${esc(a.ticker)}</b> <span class="meta">${esc(a.setor)}</span></span>
        <span>score ${a.score != null ? a.score.toFixed(0) : "—"} · ${pctCor(a.var_1a)} em 1 ano</span></li>`).join("")}</ul>`
    : '<p class="vazio">Nenhuma ação BOM agora.</p>';
}

function desenharEventos(lista) {
  $("eventos").innerHTML = lista.length
    ? `<ul class="lista">${lista.map((e) => `<li><span>${esc(e.descricao)}</span>
        <span class="meta">${esc(e.data)}${e.dias_ate != null ? ` · em ${e.dias_ate} dia${e.dias_ate === 1 ? "" : "s"}` : ""}</span></li>`).join("")}</ul>`
    : '<p class="vazio">Nada nos próximos 30 dias.</p>';
}

// ── Gráfico de preço de cada ação (como o do programa) ──
// Preço, médias de 20 e 100 pregões, Bollinger (MM20 ± 3 desvios), volume
// com a média de 20, picos/vales (P/V) e as datas das suas compras (C).
// Cores: 3 primeiros tons validados da paleta escura (inclusive daltonismo).
const COR_SERIE = { preco: "#338ced", mm20: "#e76624", mm100: "#00a888" };
const PERIODOS = [["1 mês", 30], ["3 meses", 90], ["6 meses", 180], ["1 ano", 365]];
const periodoAcao = {};
const camadas = { mm20: true, mm100: true, bollinger: true, marcas: true };
const volCurto = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });

function media(c, n, i) {
  if (i < n - 1) return null;
  let s = 0; for (let k = i - n + 1; k <= i; k++) s += c[k];
  return s / n;
}
function desvio(c, n, i, m) {
  if (i < n - 1) return null;
  let s = 0; for (let k = i - n + 1; k <= i; k++) s += (c[k] - m) ** 2;
  return Math.sqrt(s / (n - 1));
}

function graficoPreco(alvo, ticker) {
  const pr = dados.precos?.acoes?.[ticker];
  if (!pr) { alvo.innerHTML = '<p class="vazio">O gráfico aparece depois da próxima atualização de ações.</p>'; return; }
  const c = pr.c, v = pr.v, n = c.length;
  const [a0, m0, d0] = pr.d0.split("-").map(Number);
  const ms = [Date.UTC(a0, m0 - 1, d0)];
  pr.dd.forEach((d) => ms.push(ms.at(-1) + d * 86400000));
  const iso = (i) => new Date(ms[i]).toISOString().slice(0, 10);
  const mm20 = c.map((_, i) => media(c, 20, i));
  const mm100 = c.map((_, i) => media(c, 100, i));
  const bbS = c.map((_, i) => (mm20[i] == null ? null : mm20[i] + 3 * desvio(c, 20, i, mm20[i])));
  const bbI = c.map((_, i) => (mm20[i] == null ? null : mm20[i] - 3 * desvio(c, 20, i, mm20[i])));
  const vm20 = v.map((_, i) => media(v, 20, i));

  const dias = periodoAcao[ticker] ?? 365;
  const corte = ms[n - 1] - dias * 86400000;
  let i0 = ms.findIndex((t) => t >= corte); if (i0 < 0 || i0 > n - 2) i0 = Math.max(0, n - 2);
  const idx = []; for (let i = i0; i < n; i++) idx.push(i);

  // largura real do espaço: textos com o mesmo tamanho no celular e no computador
  const W = Math.max(300, Math.round(alvo.clientWidth || 640)), E = 54, D = 50, T = 18, HP = W < 500 ? 200 : 260, G = 10, HV = 60, B = 22;
  const H = T + HP + G + HV + B;
  const x = (i) => E + ((i - i0) / (n - 1 - i0 || 1)) * (W - E - D);
  const visiveis = [c];
  if (camadas.mm20) visiveis.push(mm20);
  if (camadas.mm100) visiveis.push(mm100);
  if (camadas.bollinger) visiveis.push(bbS, bbI);
  let lo = Infinity, hi = -Infinity;
  visiveis.forEach((s) => idx.forEach((i) => { if (s[i] != null) { lo = Math.min(lo, s[i]); hi = Math.max(hi, s[i]); } }));
  const folga = (hi - lo) * 0.05 || hi * 0.02 || 1; lo -= folga; hi += folga;
  const y = (p) => T + (1 - (p - lo) / (hi - lo)) * HP;
  const vMax = Math.max(...idx.map((i) => v[i] || 0)) || 1;
  const yv = (q) => T + HP + G + HV - (q / vMax) * HV;

  const linha = (s, yf) => { let d = "", dentro = false;
    idx.forEach((i) => { if (s[i] == null) { dentro = false; return; } d += `${dentro ? "L" : "M"}${x(i).toFixed(1)},${yf(s[i]).toFixed(1)}`; dentro = true; });
    return d; };
  let banda = "";
  if (camadas.bollinger) {
    const ok = idx.filter((i) => bbS[i] != null);
    if (ok.length > 1) banda = `M${ok.map((i) => `${x(i).toFixed(1)},${y(bbS[i]).toFixed(1)}`).join("L")}L${ok.slice().reverse().map((i) => `${x(i).toFixed(1)},${y(bbI[i]).toFixed(1)}`).join("L")}Z`;
  }
  const marcas = [];
  if (camadas.marcas) {
    const posicao = (data) => { const k = ms.findIndex((t, j) => j >= i0 && iso(j) >= data); return k < 0 ? null : k; };
    (dados.precos.eventos?.[ticker] || []).forEach((e) => { const k = posicao(e.d); if (k != null && e.d >= iso(i0)) marcas.push({ k, rot: e.tipo === "PICO" ? "P" : "V", topo: true, nome: e.tipo === "PICO" ? "Pico" : "Vale" }); });
    (dados.precos.aportes?.[ticker] || []).forEach((d) => { const k = posicao(d); if (k != null && d >= iso(i0)) marcas.push({ k, rot: "C", topo: false, nome: "Compra" }); });
  }
  const gradeV = [lo + (hi - lo) * 0.1, (lo + hi) / 2, hi - (hi - lo) * 0.1];
  const meio = idx[Math.floor(idx.length / 2)];
  const dataCurta = (i) => { const [a, m, d] = iso(i).split("-"); return `${d}/${m}/${a.slice(2)}`; };
  const larguraVol = Math.max(1, Math.min(24, ((W - E - D) / idx.length) * 0.7));

  const botoesPeriodo = PERIODOS.map(([rot, d]) => `<button class="${d === dias ? "ativo" : ""}" data-periodo="${d}">${rot}</button>`).join("");
  const chip = (k, rot, estilo) => `<button class="chip ${camadas[k] ? "" : "desligado"}" data-camada="${k}" aria-pressed="${camadas[k]}"><i style="${estilo}"></i>${rot}</button>`;
  alvo.innerHTML = `
    <div class="controles-grafico">
      <div class="alternar periodo">${botoesPeriodo}</div>
      <div class="chips">
        <span class="chip fixo"><i style="background:${COR_SERIE.preco}"></i>Preço</span>
        ${chip("mm20", "MM 20", `background:${COR_SERIE.mm20}`)}
        ${chip("mm100", "MM 100", `background:${COR_SERIE.mm100}`)}
        ${chip("bollinger", "Bollinger", `background:${COR_SERIE.preco};opacity:.35`)}
        ${chip("marcas", "P/V · compras", "border:1.5px dashed var(--fg2);background:none")}
      </div>
    </div>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Gráfico de preço de ${esc(ticker)}">
      ${gradeV.map((g) => `<line x1="${E}" x2="${W - D}" y1="${y(g)}" y2="${y(g)}" stroke="var(--grade)" stroke-width="1"/>
        <text x="${E - 6}" y="${y(g) + 4}" text-anchor="end">${dec(g, g < 10 ? 2 : 1)}</text>`).join("")}
      ${banda ? `<path d="${banda}" fill="${COR_SERIE.preco}" fill-opacity="0.10"/>` : ""}
      ${camadas.mm100 ? `<path d="${linha(mm100, y)}" fill="none" stroke="${COR_SERIE.mm100}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>` : ""}
      ${camadas.mm20 ? `<path d="${linha(mm20, y)}" fill="none" stroke="${COR_SERIE.mm20}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>` : ""}
      ${marcas.map((m) => `<line x1="${x(m.k)}" x2="${x(m.k)}" y1="${T}" y2="${T + HP}" stroke="var(--fg2)" stroke-width="1.5" stroke-dasharray="6 4"/>
        <text x="${x(m.k)}" y="${m.topo ? T - 5 : T + HP + 8}" text-anchor="middle" class="rotulo-dado">${m.rot}</text>`).join("")}
      <path d="${linha(c, y)}" fill="none" stroke="${COR_SERIE.preco}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${x(n - 1)}" cy="${y(c[n - 1])}" r="4" fill="${COR_SERIE.preco}" stroke="var(--card)" stroke-width="2"/>
      <text x="${x(n - 1) + 8}" y="${y(c[n - 1]) + 4}" class="rotulo-dado">${dec(c[n - 1], 2)}</text>
      <text x="${E}" y="${T + HP + G + 10}">Volume</text>
      ${idx.map((i) => `<rect x="${(x(i) - larguraVol / 2).toFixed(1)}" y="${yv(v[i] || 0).toFixed(1)}" width="${larguraVol.toFixed(1)}" height="${(T + HP + G + HV - yv(v[i] || 0)).toFixed(1)}" fill="#4a5063"/>`).join("")}
      <path d="${linha(vm20, yv)}" fill="none" stroke="var(--fg2)" stroke-width="1.5" stroke-dasharray="6 4"/>
      <text x="${E}" y="${H - 5}">${dataCurta(i0)}</text>
      <text x="${x(meio)}" y="${H - 5}" text-anchor="middle">${dataCurta(meio)}</text>
      <text x="${W - D}" y="${H - 5}" text-anchor="end">${dataCurta(n - 1)}</text>
      <line class="cruz" y1="${T}" y2="${T + HP + G + HV}" stroke="var(--fg2)" stroke-width="1" visibility="hidden"/>
      <circle class="ponto-hover" r="4" fill="${COR_SERIE.preco}" stroke="var(--card)" stroke-width="2" visibility="hidden"/>
      <rect class="alvo" x="${E}" y="0" width="${W - E - D}" height="${H}" fill="transparent"/>
    </svg>`;

  alvo.querySelectorAll("[data-periodo]").forEach((b) => { b.onclick = () => { periodoAcao[ticker] = +b.dataset.periodo; graficoPreco(alvo, ticker); }; });
  alvo.querySelectorAll("[data-camada]").forEach((b) => { b.onclick = () => { camadas[b.dataset.camada] = !camadas[b.dataset.camada]; graficoPreco(alvo, ticker); }; });
  const svg = alvo.querySelector("svg");
  const cruz = svg.querySelector(".cruz"), ph = svg.querySelector(".ponto-hover");
  const mover = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    const i = Math.max(i0, Math.min(n - 1, Math.round(i0 + ((px - E) / (W - E - D)) * (n - 1 - i0))));
    const cx = x(i), cy = y(c[i]);
    cruz.setAttribute("x1", cx); cruz.setAttribute("x2", cx); cruz.setAttribute("visibility", "visible");
    ph.setAttribute("cx", cx); ph.setAttribute("cy", cy); ph.setAttribute("visibility", "visible");
    const m = marcas.filter((mk) => mk.k === i).map((mk) => mk.nome).join(", ");
    mostrarDica(`${dataBR(iso(i))}${m ? ` · ${m}` : ""}<br>Preço <b>${dec(c[i], 2)}</b>` +
      (mm20[i] != null ? `<br>MM 20 ${dec(mm20[i], 2)}` : "") + (mm100[i] != null ? `<br>MM 100 ${dec(mm100[i], 2)}` : "") +
      `<br>Volume ${volCurto.format(v[i] || 0)}`, r.left + (cx / W) * r.width, r.top + (cy / H) * r.height);
  };
  const sair = () => { cruz.setAttribute("visibility", "hidden"); ph.setAttribute("visibility", "hidden"); esconderDica(); };
  const alvoHover = svg.querySelector(".alvo");
  alvoHover.addEventListener("pointermove", mover);
  alvoHover.addEventListener("pointerdown", mover);
  alvoHover.addEventListener("pointerleave", sair);
}

// ── Lista de ativos (comum a ações e fundos) ──
// Cada linha é um botão; tocando, abrem os detalhes e os gráficos.
// Ações: gráfico de preço em cima e o do score recolhido; fundos: o do score.
const abertos = { acoes: new Set(), fundos: new Set() };
function desenharLista(tipo, linhas, opcoes) {
  const { chave, cabecalho, detalhes, serie, precos } = opcoes;
  const alvo = $(`lista-${tipo}`);
  alvo.innerHTML = linhas.map((l, i) => {
    const k = chave(l);
    const aberto = abertos[tipo].has(k);
    const score = `<div class="grafico" data-grafico="${i}"></div>`;
    return `<div class="item-ativo"><button aria-expanded="${aberto}" data-i="${i}">${cabecalho(l)}</button>
      ${aberto ? `<div class="detalhes">${precos ? `<div class="grafico" data-preco="${i}"></div>` : ""}${detalhes(l)}
        ${precos ? `<details class="score-det"><summary>Score ao longo do tempo</summary>${score}</details>`
                 : `<h4>Score ao longo do tempo</h4>${score}`}</div>` : ""}</div>`;
  }).join("") || '<p class="vazio">Nenhum resultado com esses filtros.</p>';
  alvo.querySelectorAll(".item-ativo > button").forEach((b) => {
    b.onclick = () => {
      const k = chave(linhas[+b.dataset.i]);
      abertos[tipo].has(k) ? abertos[tipo].delete(k) : abertos[tipo].add(k);
      desenharLista(tipo, linhas, opcoes);
    };
  });
  alvo.querySelectorAll("[data-preco]").forEach((g) => graficoPreco(g, chave(linhas[+g.dataset.preco])));
  alvo.querySelectorAll("[data-grafico]").forEach((g) => graficoScore(g, serie(linhas[+g.dataset.grafico])));
}

function ordenar(linhas, campo, nome) {
  const copia = linhas.slice();
  if (campo === "nome") return copia.sort((a, b) => nome(a).localeCompare(nome(b), "pt-BR"));
  const valor = campo === "tend" ? (l) => num(String(l.tendencia).replace(/[^\d.+-]/g, "")) : (l) => num(l[campo]);
  return copia.sort((a, b) => (valor(b) ?? -Infinity) - (valor(a) ?? -Infinity));
}

// ── Ações ───────────────────────────────────
const filtroAcoes = { texto: "", status: "", carteira: "", ordem: "score" };
ligarAlternar("status-acoes", (v) => { filtroAcoes.status = v; desenharAcoes(); });
$("busca-acoes").oninput = (e) => { filtroAcoes.texto = semAcento(e.target.value); desenharAcoes(); };
$("carteira-acoes").onchange = (e) => { filtroAcoes.carteira = e.target.value; desenharAcoes(); };
$("ordem-acoes").onchange = (e) => { filtroAcoes.ordem = e.target.value; desenharAcoes(); };

const nomeAcao = (l) => l.ticker_exibe || l.ticker_completo;
function desenharAcoes() {
  const tab = dados.acoes.tabela;
  $("atualizado-acoes").textContent = textoAtualizado(metas.acoes);
  if (!tab) { $("lista-acoes").innerHTML = '<p class="vazio">Sem resultado de ações ainda.</p>'; return; }
  const f = filtroAcoes;
  let linhas = tab.linhas.filter((l) =>
    (!f.status || String(l.status).includes(f.status)) &&
    (!f.carteira || l.carteira === f.carteira) &&
    (!f.texto || semAcento(`${l.ticker_completo} ${l.setor}`).includes(f.texto)));
  linhas = ordenar(linhas, f.ordem, nomeAcao);
  $("contagem-acoes").textContent = `${linhas.length} de ${tab.linhas.length} ações`;
  const scores = dados.scores?.acoes || {};
  desenharLista("acoes", linhas, {
    chave: (l) => l.ticker_completo,
    serie: (l) => scores[l.ticker_completo],
    precos: true,
    cabecalho: (l) => {
      const bdrBaixa = String(l.bdr || "").startsWith("💧");
      const carteira = l.carteira === "Sim" ? '<span class="marca-carteira">● na carteira</span>'
        : l.carteira === "Possível" ? '<span class="marca-carteira">○ possível</span>' : "";
      return `
        <span class="nome">${esc(l.prefixo_alerta)}${esc(nomeAcao(l))}${l.sufixo_atipicidade ? ` ${esc(l.sufixo_atipicidade)}` : ""}${bdrBaixa ? " 💧" : ""}${carteira}</span>
        <span class="direita">${esc(l.score ? dec(num(l.score)) : "—")}${selo(l.status)}</span>
        <span class="sub2">${esc(l.setor || "")}${l.nota ? ` · 📝 ${esc(l.nota)}` : ""}</span>
        <span class="direita sub2">Tend. 7d <b>${esc(l.tendencia)}</b></span>
        <span class="linha2"><span>Preço <b>${esc(dec(num(l.preco), 2))}</b></span><span>1 ano ${pctCor(num(l.var_1a))}</span>
          <span>6m ${pctCor(num(l.var_6m))}</span><span>Dia ${pctCor(num(l.var_dia))}</span></span>`;
    },
    detalhes: (l) => `<dl>
        <div><dt>% da máx. 52 sem.</dt><dd>${dec(num(l.pct_max))}%</dd></div>
        <div><dt>Volatilidade</dt><dd>${dec(num(l.volatilidade))}%</dd></div>
        <div><dt>Maior queda (1 ano)</dt><dd>${dec(num(l.maior_queda))}%</dd></div>
        <div><dt>3 meses</dt><dd>${pctCor(num(l.var_3m))}</dd></div>
        <div><dt>1 mês</dt><dd>${pctCor(num(l.var_1m))}</dd></div>
        <div><dt>RSI (14)</dt><dd>${dec(num(l.rsi), 0)}</dd></div>
        <div><dt>Beta</dt><dd>${dec(num(l.beta), 2)}</dd></div>
        <div><dt>Alpha 1 ano</dt><dd>${pctCor(num(l.alpha_1a))}</dd></div>
        ${l.bdr ? `<div class="largo"><dt>BDR</dt><dd>${esc(l.bdr)}</dd></div>` : ""}
        ${l.movimento_relevante ? `<div class="largo"><dt>Movimento relevante</dt><dd>${esc(l.movimento_relevante)}</dd></div>` : ""}
      </dl>`,
  });
}

// ── Fundos ──────────────────────────────────
const filtroFundos = { texto: "", status: "", categoria: "", carteira: "", ordem: "score" };
ligarAlternar("status-fundos", (v) => { filtroFundos.status = v; desenharFundos(); });
$("busca-fundos").oninput = (e) => { filtroFundos.texto = semAcento(e.target.value); desenharFundos(); };
$("categoria-fundos").onchange = (e) => { filtroFundos.categoria = e.target.value; desenharFundos(); };
$("carteira-fundos").onchange = (e) => { filtroFundos.carteira = e.target.value; desenharFundos(); };
$("ordem-fundos").onchange = (e) => { filtroFundos.ordem = e.target.value; desenharFundos(); };

function desenharFundos() {
  const tab = dados.fundos.tabela;
  const cats = dados.fundos.categorias || {};
  $("atualizado-fundos").textContent = textoAtualizado(metas.fundos);
  if (!tab) { $("lista-fundos").innerHTML = '<p class="vazio">Sem resultado de fundos ainda.</p>'; return; }
  // opções de categoria a partir dos dados
  const sel = $("categoria-fundos");
  const opcoes = [...new Set(Object.values(cats).filter(Boolean))].sort();
  if (sel.options.length !== opcoes.length + 1) {
    sel.innerHTML = '<option value="">Categoria: todas</option>' + opcoes.map((c) => `<option>${esc(c)}</option>`).join("");
    sel.value = filtroFundos.categoria;
  }
  const f = filtroFundos;
  let linhas = tab.linhas.filter((l) =>
    (!f.status || String(l.status).includes(f.status)) &&
    (!f.categoria || cats[l.nome] === f.categoria) &&
    (!f.carteira || l.carteira_valor === f.carteira) &&
    (!f.texto || semAcento(l.nome).includes(f.texto)));
  linhas = ordenar(linhas, f.ordem, (l) => l.nome);
  $("contagem-fundos").textContent = `${linhas.length} de ${tab.linhas.length} fundos`;
  const scores = dados.scores?.fundos || {};
  const linhaRent = (rot, v) => `<div><dt>${rot}</dt><dd>${pctCor(num(v))}</dd></div>`;
  desenharLista("fundos", linhas, {
    chave: (l) => l.nome,
    serie: (l) => scores[l.nome],
    cabecalho: (l) => `
      <span class="nome">${esc(l.nome)}${l.carteira_valor ? '<span class="marca-carteira">● na carteira</span>' : ""}</span>
      <span class="direita">${esc(l.score ? dec(num(l.score)) : "—")}${selo(l.status)}</span>
      <span class="sub2">${esc(cats[l.nome] || "")}</span>
      <span class="direita sub2">Tend. 7d <b>${esc(l.tendencia)}</b></span>
      <span class="linha2"><span>Mês ${pctCor(num(l.rent_mes))}</span><span>Ano ${pctCor(num(l.rent_ano))}</span>
        <span>12m ${pctCor(num(l.rent_12m))}</span><span>36m ${pctCor(num(l.rent_36m))}</span></span>`,
    detalhes: (l) => `<dl>
        ${linhaRent("3 meses", l.rent_3m)}${linhaRent("6 meses", l.rent_6m)}${linhaRent("24 meses", l.rent_24m)}
        ${linhaRent("48 meses", l.rent_48m)}${linhaRent("60 meses", l.rent_60m)}
        ${linhaRent("De 12 a 24 meses", l.pct_12_24)}${linhaRent("De 24 a 36 meses", l.pct_24_36)}
        ${linhaRent("De 36 a 48 meses", l.pct_36_48)}${linhaRent("De 48 a 60 meses", l.pct_48_60)}
      </dl>`,
  });
}

// ── Patrimônio ──────────────────────────────
// Números prontos do programa (construir_painel_patrimonio / construir_tabela_patrimonio).
let modoPatrimonio = "atual";
const filtroPatr = { texto: "", situacao: "Ativa", tipo: "", ordem: "valor" };
ligarAlternar("modo-patrimonio", (m) => { modoPatrimonio = m; desenharPatrimonio(); });
ligarAlternar("situacao-patrimonio", (v) => { filtroPatr.situacao = v; desenharPatrimonio(); });
$("busca-patrimonio").oninput = (e) => { filtroPatr.texto = semAcento(e.target.value); desenharPatrimonio(); };
$("tipo-patrimonio").onchange = (e) => { filtroPatr.tipo = e.target.value; desenharPatrimonio(); };
$("ordem-patrimonio").onchange = (e) => { filtroPatr.ordem = e.target.value; desenharPatrimonio(); };

const fracPct = (f) => (f == null ? null : f * 100);   // o programa guarda 0,1458 = 14,58%
const dataISO = (br) => { const [d, m, a] = String(br || "").split("/"); return a ? `${a}-${m}-${d}` : ""; };
function tempo(dias) {
  if (dias == null) return "";
  if (dias < 60) return `${dias} dia${dias === 1 ? "" : "s"}`;
  const meses = Math.round(dias / 30.44), a = Math.floor(meses / 12), m = meses % 12;
  if (!a) return `${meses} meses`;
  return `${a} ano${a > 1 ? "s" : ""}${m ? ` e ${m} ${m > 1 ? "meses" : "mês"}` : ""}`;
}
function preencherSelect(sel, opcoes, rotuloTodos, atual) {
  const chave = opcoes.join("|");
  if (sel.dataset.chave === chave) return;
  sel.dataset.chave = chave;
  sel.innerHTML = `<option value="">${rotuloTodos}</option>` + opcoes.map((o) => `<option>${esc(o)}</option>`).join("");
  sel.value = opcoes.includes(atual) ? atual : "";
}

function desenharPatrimonio() {
  const doc = dados.patrimonio;
  const painel = modoPatrimonio === "historico" ? doc.painel_historico : doc.painel_atual;
  $("atualizado-patrimonio").textContent = textoAtualizado(metas.patrimonio);
  const t = painel.totais, rot = painel.labels_topo || {};
  const hist = modoPatrimonio === "historico";
  const cap = (s) => (s ? s.charAt(0) + s.slice(1).toLowerCase() : "");
  $("cartoes-patrimonio").innerHTML = [
    { rotulo: cap(rot.saldo) || "Saldo", valor: dinheiro(t.saldo), detalhe: `${cap(rot.capital) || "Capital"} ${dinheiro(t.capital)}` },
    { rotulo: cap(rot.ganho) || "Ganho", valor: dinheiro(t.ganho), detalhe: pctCor(fracPct(t.ganho_pct)), classe: classeSinal(t.ganho) },
    ...(hist ? [{ rotulo: "Das posições", valor: dinheiro(t.ganho_invest), detalhe: "compra e venda", classe: classeSinal(t.ganho_invest) },
                { rotulo: "Dos dividendos", valor: dinheiro(t.ganho_dividendos), detalhe: "recebidos" }] : []),
  ].map((c) => `<div class="cartao"><div class="rotulo">${esc(c.rotulo)}</div>
      <div class="valor ${c.classe || ""}">${c.valor}</div><div class="detalhe">${c.detalhe}</div></div>`).join("");

  const linhasCat = painel.linhas || [];
  $("categorias-patrimonio").innerHTML = linhasCat.length ? `<table>
    <tr><th>Categoria</th><th class="num">${hist ? "Capital" : "Investido"}</th><th class="num">Saldo</th><th class="num">% do saldo</th>
      ${hist ? '<th class="num">Dividendos</th>' : ""}<th class="num">Ganho</th></tr>
    ${linhasCat.map((l) => `<tr><td>${esc(l.categoria)}</td><td class="num">${dinheiro(l.capital)}</td>
      <td class="num">${dinheiro(l.saldo)}</td><td class="num">${dec(fracPct(l.pct_saldo))}%</td>
      ${hist ? `<td class="num">${dinheiro(l.dividendos)}</td>` : ""}
      <td class="num"><span class="${classeSinal(l.ganho_total)}">${dinheiro(l.ganho_total)}</span><br>${pctCor(fracPct(l.ganho_total_pct))}</td></tr>`).join("")}
  </table>` : '<p class="vazio">Sem posições.</p>';
  $("nota-patrimonio").textContent = painel.tem_usd && painel.cotacao_usd
    ? `Posições em dólar convertidas a R$ ${dec(painel.cotacao_usd, 2)}.` : "";

  const tab = doc.tabela;
  const linhasT = tab?.linhas || [];
  preencherSelect($("tipo-patrimonio"), [...new Set(linhasT.map((l) => l.tipo).filter(Boolean))].sort(), "Tipo: todos", filtroPatr.tipo);
  const f = filtroPatr;
  let linhas = linhasT.filter((l) =>
    (!f.situacao || l.situacao === f.situacao) && (!f.tipo || l.tipo === f.tipo) &&
    (!f.texto || semAcento(`${l.nome} ${l.ticker} ${l.tipo}`).includes(f.texto)));
  const chaveOrdem = { valor: (l) => l.valor_atual_brl, pct: (l) => l.rendimento_pct, rend: (l) => l.rendimento }[f.ordem];
  if (chaveOrdem) linhas.sort((a, b) => (chaveOrdem(b) ?? -Infinity) - (chaveOrdem(a) ?? -Infinity));
  else if (f.ordem === "data") linhas.sort((a, b) => dataISO(b.data_inicio_fmt).localeCompare(dataISO(a.data_inicio_fmt)));
  else linhas.sort((a, b) => String(a.nome).localeCompare(String(b.nome), "pt-BR"));
  const soma = linhas.reduce((s, l) => s + (l.valor_atual_brl || 0), 0);
  $("contagem-patrimonio").textContent = `${linhas.length} de ${linhasT.length} posições · ${f.situacao === "Finalizada" ? "valor final" : "saldo"} ${dinheiro(soma)}`;
  $("lista-patrimonio").innerHTML = linhas.map((l) => {
    const fim = l.situacao === "Finalizada";
    return `<div class="item-ativo"><div class="cab">
      <span class="nome">${l.alerta_texto ? "⚠️ " : ""}${esc(l.nome || l.ticker || "—")}</span>
      <span class="direita">${dinheiro(l.valor_atual_brl)}</span>
      <span class="sub2">${esc(l.tipo)}${l.moeda === "USD" ? " · US$" : ""}${fim ? ' · <span class="selo cinza">finalizada</span>' : ""}</span>
      <span class="direita sub2"><span class="${classeSinal(l.rendimento)}">${dinheiro(l.rendimento)}</span> · ${pctCor(fracPct(l.rendimento_pct))}</span>
      <span class="linha2"><span>Investido <b>${dinheiro(l.valor_inicio_brl)}</b></span>
        <span>Desde ${esc(l.data_inicio_fmt)}${fim && l.data_fim_fmt ? ` até ${esc(l.data_fim_fmt)}` : ""} (${tempo(l.tempo_dias)})</span>
        ${l.vencimento ? `<span>Vence ${esc(l.vencimento)}</span>` : ""}
        ${l.n_aportes > 1 ? `<span>${l.n_aportes} aportes</span>` : ""}</span>
      ${l.alerta_texto ? `<span class="linha2 alerta">⚠️ ${esc(l.alerta_texto)}</span>` : ""}
    </div></div>`;
  }).join("") || '<p class="vazio">Nenhuma posição com esses filtros.</p>';
}

// ── Dividendos ──────────────────────────────
const filtroDiv = { texto: "", ano: "", tipo: "" };
$("busca-dividendos").oninput = (e) => { filtroDiv.texto = semAcento(e.target.value); desenharDividendosTela(); };
$("ano-dividendos").onchange = (e) => { filtroDiv.ano = e.target.value; desenharDividendosTela(); };
$("tipo-dividendos").onchange = (e) => { filtroDiv.tipo = e.target.value; desenharDividendosTela(); };
const MESES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
// "(finalizado)BOLSA - ASAI3" -> nome "ASAI3", encerrado
function ativoDiv(l) {
  const encerrado = String(l.ativo || "").startsWith("(finalizado)");
  const nome = l.ticker || String(l.ativo || "").replace(/^\(finalizado\)/, "").trim() || "—";
  return { nome, encerrado };
}
function somarPor(linhas, chave) {
  const m = new Map();
  linhas.forEach((l) => { const k = chave(l); m.set(k, (m.get(k) || 0) + (l.valor_brl || 0)); });
  return m;
}

function desenharDividendosTela() {
  const doc = dados.dividendos;
  $("atualizado-dividendos").textContent = textoAtualizado(metas.dividendos);
  const todas = (doc.tabela?.linhas || []).map((l) => ({ ...l, iso: dataISO(l.data_fmt), ...ativoDiv(l) }));
  if (!todas.length) {
    ["cartoes-dividendos", "grafico-periodo-dividendos", "tipos-dividendos", "ativos-dividendos", "lista-dividendos"].forEach((id) => { $(id).innerHTML = ""; });
    $("lista-dividendos").innerHTML = '<p class="vazio">Nenhum dividendo lançado.</p>';
    return;
  }
  const anos = [...new Set(todas.map((l) => l.iso.slice(0, 4)).filter(Boolean))].sort().reverse();
  preencherSelect($("ano-dividendos"), anos, "Ano: todos", filtroDiv.ano);
  preencherSelect($("tipo-dividendos"), [...new Set(todas.map((l) => l.tipo).filter(Boolean))].sort(), "Tipo: todos", filtroDiv.tipo);
  const f = filtroDiv;
  const linhas = todas.filter((l) => (!f.ano || l.iso.startsWith(f.ano)) && (!f.tipo || l.tipo === f.tipo) &&
    (!f.texto || semAcento(`${l.nome} ${l.ativo} ${l.tipo}`).includes(f.texto)))
    .sort((a, b) => b.iso.localeCompare(a.iso));
  const total = linhas.reduce((s, l) => s + (l.valor_brl || 0), 0);

  // cartões: total do filtro; este ano x ano anterior (mesmo período, sem o filtro de ano)
  const semAno = todas.filter((l) => (!f.tipo || l.tipo === f.tipo) && (!f.texto || semAcento(`${l.nome} ${l.ativo} ${l.tipo}`).includes(f.texto)));
  const hoje = new Date().toISOString().slice(0, 10), anoAtual = hoje.slice(0, 4), anoAnt = String(+anoAtual - 1);
  const noAno = semAno.filter((l) => l.iso.startsWith(anoAtual)).reduce((s, l) => s + (l.valor_brl || 0), 0);
  const antAteHoje = semAno.filter((l) => l.iso.startsWith(anoAnt) && l.iso.slice(5) <= hoje.slice(5)).reduce((s, l) => s + (l.valor_brl || 0), 0);
  const antTotal = semAno.filter((l) => l.iso.startsWith(anoAnt)).reduce((s, l) => s + (l.valor_brl || 0), 0);
  const varAno = antAteHoje > 0 ? (noAno / antAteHoje - 1) * 100 : null;
  const doze = new Date(); doze.setFullYear(doze.getFullYear() - 1);
  const ult12 = semAno.filter((l) => l.iso > doze.toISOString().slice(0, 10)).reduce((s, l) => s + (l.valor_brl || 0), 0);
  $("cartoes-dividendos").innerHTML = [
    { rotulo: f.ano ? `Total em ${f.ano}` : "Total recebido", valor: dinheiro(total), detalhe: `${linhas.length} lançamento${linhas.length === 1 ? "" : "s"}` },
    { rotulo: `Em ${anoAtual}`, valor: dinheiro(noAno), detalhe: varAno != null ? `${pctCor(varAno)} vs. mesmo período de ${anoAnt}` : "" },
    { rotulo: `Em ${anoAnt}`, valor: dinheiro(antTotal), detalhe: "ano inteiro" },
    { rotulo: "Últimos 12 meses", valor: dinheiro(ult12), detalhe: `média ${dinheiro(ult12 / 12)}/mês` },
  ].map((c) => `<div class="cartao"><div class="rotulo">${esc(c.rotulo)}</div>
      <div class="valor">${c.valor}</div><div class="detalhe">${c.detalhe}</div></div>`).join("");

  // por ano (ou por mês, com um ano escolhido)
  let itens;
  if (f.ano) {
    const porMes = somarPor(linhas, (l) => l.iso.slice(5, 7));
    itens = MESES.map((m, i) => { const k = String(i + 1).padStart(2, "0"); return { rotulo: `${m}/${f.ano}`, eixo: m, valor: porMes.get(k) || 0 }; });
  } else {
    const porAno = somarPor(linhas, (l) => l.iso.slice(0, 4));
    itens = [...porAno.keys()].sort().map((a) => ({ rotulo: a, eixo: a, valor: porAno.get(a) }));
  }
  $("titulo-periodo-dividendos").textContent = f.ano ? `Por mês em ${f.ano}` : "Por ano";
  graficoColunas($("grafico-periodo-dividendos"), itens, $("titulo-periodo-dividendos").textContent);
  $("tabela-periodo-dividendos").innerHTML = tabelaValores(f.ano ? "Mês" : "Ano", itens);

  const fatia = (v) => (total > 0 ? `${dec((v / total) * 100)}%` : "");
  const porTipo = [...somarPor(linhas, (l) => l.tipo)].sort((a, b) => b[1] - a[1]);
  $("tipos-dividendos").innerHTML = porTipo.length ? barrasHorizontais(porTipo.map(([nome, valor]) => ({ nome, valor, texto: fatia(valor) }))) : '<p class="vazio">—</p>';
  const porAtivo = [...somarPor(linhas, (l) => l.nome)].sort((a, b) => b[1] - a[1]);
  const top = porAtivo.slice(0, 10).map(([nome, valor]) => ({ nome, valor, texto: dinheiroCurto(valor) }));
  $("ativos-dividendos").innerHTML = (top.length ? `<div class="barras-largas">${barrasHorizontais(top)}</div>` : '<p class="vazio">—</p>') +
    (porAtivo.length > 10 ? `<details><summary>Ver todos (${porAtivo.length})</summary>${tabelaValores("Ativo", porAtivo.map(([rotulo, valor]) => ({ rotulo, valor })))}</details>` : "");

  $("contagem-dividendos").textContent = `${linhas.length} de ${todas.length} lançamentos`;
  $("lista-dividendos").innerHTML = linhas.length ? `<table>
    <tr><th>Data</th><th>Ativo</th><th class="num">Valor</th></tr>
    ${linhas.map((l) => `<tr><td class="data">${esc(l.data_fmt)}</td>
      <td>${esc(l.nome)}<br><span class="meta">${esc(l.tipo)}</span></td>
      <td class="num">${dinheiro(l.valor_brl)}${l.moeda === "USD" ? `<br><span class="meta">US$ ${oculto ? "•••" : dec(l.valor_origem, 2)}</span>` : ""}</td></tr>`).join("")}
  </table>` : '<p class="vazio">Nenhum lançamento com esses filtros.</p>';
}

// Permite instalar como app no celular (ver sw.js; não usa cache)
if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
