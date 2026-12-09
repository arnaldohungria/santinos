// Teste das vendas avulsas, SEM Cloudflare: usa um D1 falso em SQLite (node:sqlite).
// Rodar (Node 22.5+; sem instalar nada):  node worker/test/avulsas.test.mjs
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import { timingSafeEqual } from "node:crypto";
Object.defineProperty(globalThis.crypto.subtle, "timingSafeEqual", { value: (a, b) => timingSafeEqual(Buffer.from(a), Buffer.from(b)) });
const raiz = new URL("../", import.meta.url); // worker/

function criarD1() {
  const db = new DatabaseSync(":memory:");
  db.exec(fs.readFileSync(new URL("schema.sql", raiz), "utf8"));
  const stmt = (sql, params = []) => ({
    bind: (...p) => stmt(sql, p),
    first: async () => db.prepare(sql).get(...params) || null,
    all: async () => ({ results: db.prepare(sql).all(...params) }),
    run: async () => { const r = db.prepare(sql).run(...params); return { meta: { changes: Number(r.changes) } }; },
    _exec: () => db.prepare(sql).run(...params),
  });
  return { db, prepare: (sql) => stmt(sql), batch: async (l) => l.map((s) => s._exec()) };
}

const { default: worker } = await import(new URL("src/index.js", raiz));
const DB = criarD1();
const env = { DB, ADMIN_PASSWORD: "senha-de-teste-123", ALLOWED_ORIGIN: "https://www.santinos.com.br" };
const auth = "Basic " + Buffer.from("admin:senha-de-teste-123").toString("base64");
async function chama(metodo, rota, corpo, semAuth) {
  const h = { "content-type": "application/json", "CF-Connecting-IP": "8.8.8.8" };
  if (!semAuth) h.Authorization = auth;
  const r = await worker.fetch(new Request("https://w.test" + rota, { method: metodo, headers: h, body: corpo === undefined ? undefined : JSON.stringify(corpo) }), env);
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { s: r.status, j };
}
let falhas = 0;
const ok = (nome, cond, det) => { if (!cond) falhas++; console.log(cond ? "PASSOU" : "FALHOU", "-", nome, cond ? "" : "→ " + JSON.stringify(det)); };
const base = { data: "2026-12-08", itens: { defumado: 4, "extra-forte": 3 }, preco_centavos: 1500, forma: "pix" };

let r = await chama("POST", "/admin/pedidos/avulsa", base, true);
ok("sem senha → 401", r.s === 401, r);
r = await chama("POST", "/admin/pedidos/avulsa", { ...base, itens: {} });
ok("sem frascos → 400", r.s === 400, r);
r = await chama("POST", "/admin/pedidos/avulsa", { ...base, itens: { constructor: 1 } });
ok("produto inválido → 400", r.s === 400, r);
r = await chama("POST", "/admin/pedidos/avulsa", { ...base, itens: { suave: 1.5 } });
ok("quantidade fracionada → 400", r.s === 400, r);
r = await chama("POST", "/admin/pedidos/avulsa", { ...base, itens: { suave: -2 } });
ok("quantidade negativa → 400", r.s === 400, r);
r = await chama("POST", "/admin/pedidos/avulsa", { ...base, data: "2099-01-01" });
ok("data no futuro → 400", r.s === 400, r);
r = await chama("POST", "/admin/pedidos/avulsa", { ...base, data: "08/12/2026" });
ok("data em formato errado → 400", r.s === 400, r);
r = await chama("POST", "/admin/pedidos/avulsa", { ...base, preco_centavos: 0 });
ok("preço zero → 400", r.s === 400, r);
r = await chama("POST", "/admin/pedidos/avulsa", { ...base, forma: "cheque" });
ok("forma inválida → 400", r.s === 400, r);

r = await chama("POST", "/admin/pedidos/avulsa", { ...base, nome: "Galera do jiu-jitsu", cidade: "Itapetininga", obs: "<b>academia</b>" });
ok("registra venda → 200 com ref AV-", r.s === 200 && /^AV-[A-Z0-9]{6}$/.test(r.j.ref) && r.j.total_centavos === 7 * 1500 && r.j.frascos === 7, r);
const ref = r.j.ref;

r = await chama("GET", "/admin/pedidos");
const p = r.j.pedidos.find((x) => x.external_reference === ref);
ok("aparece como pago e entregue", p && p.status === "approved" && p.status_envio === "entregue", p);
ok("total, desconto e subtotal", p.total_centavos === 10500 && p.subtotal_centavos === 7 * 1990 && p.desconto_centavos === 7 * 1990 - 10500, p);
ok("sem taxa: líquido = total", p.taxa_centavos === 0 && p.liquido_centavos === 10500, p);
ok("marcada como avulsa, forma Pix", p.tipo_pagamento === "avulsa" && p.metodo_pagamento === "pix" && !p.mp_payment_id, p);
ok("data da venda ao meio-dia de Brasília", p.pago_em === "2026-12-08T15:00:00.000Z", p);
ok("itens e cidade gravados", JSON.stringify(p.itens) === JSON.stringify([{ id: "defumado", qtd: 4 }, { id: "extra-forte", qtd: 3 }]) && p.endereco.cidade === "Itapetininga", p);

r = await chama("POST", "/admin/pedidos/avulsa", { ...base, preco_centavos: undefined, itens: { suave: 2 } });
ok("preço padrão R$ 19,90 sem desconto", r.s === 200 && r.j.total_centavos === 3980, r);

// Avaliação: venda avulsa não tem e-mail, então não abre avaliação
r = await worker.fetch(new Request("https://w.test/avaliacoes", { method: "POST", headers: { "content-type": "application/json", "CF-Connecting-IP": "1.1.1.1", Origin: "https://www.santinos.com.br" }, body: JSON.stringify({ produto: "defumado", nota: 5, pedido: ref, email: "x@y.com", nome: "Fulano" }) }), env);
ok("não dá para avaliar venda avulsa", r.status >= 400, r.status);

// Apagar
DB.db.exec("INSERT INTO pedidos (external_reference, status, mp_payment_id, criado_em, atualizado_em) VALUES ('SNT-AAAAAA', 'approved', '123', 'x', 'x')");
r = await chama("DELETE", "/admin/pedidos/avulsa?ref=SNT-AAAAAA");
ok("não apaga pedido do site → 400", r.s === 400, r);
r = await chama("DELETE", "/admin/pedidos/avulsa?ref=AV-ZZZZZZ");
ok("venda inexistente → 404", r.s === 404, r);
r = await chama("DELETE", `/admin/pedidos/avulsa?ref=${ref}`);
ok("apaga venda avulsa → 200", r.s === 200, r);
r = await chama("GET", "/admin/pedidos");
ok("sumiu da lista e o pedido do site ficou", !r.j.pedidos.some((x) => x.external_reference === ref) && r.j.pedidos.some((x) => x.external_reference === "SNT-AAAAAA"), r.j.pedidos.map((x) => x.external_reference));

console.log(falhas ? `\n${falhas} FALHA(S)` : "\nTudo certo.");
process.exit(falhas ? 1 : 0);
