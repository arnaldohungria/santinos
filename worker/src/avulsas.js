/* Vendas avulsas: vendas feitas fora do site (em mãos, Pix direto, dinheiro), lançadas pelo painel.
 * Ficam na mesma tabela "pedidos" para entrar no dashboard, nos relatórios e no CSV.
 * Marca: external_reference "AV-XXXXXX", tipo_pagamento "avulsa", mp_payment_id NULL.
 * Não conflitam com o Mercado Pago (a sincronização só grava referências SNT-).
 * Não permitem avaliação no site: a avaliação exige o e-mail do pedido, e a venda avulsa não guarda e-mail.
 */
import { PRECOS } from "./catalogo.js";

export const FORMAS_AVULSA = ["pix", "dinheiro", "cartao", "outro"];
const RE_REF = /^AV-[A-Z0-9]{6}$/;
const LETRAS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const erro = (status, msg) => ({ status, corpo: { erro: msg } });

function texto(v, max) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

// Hoje no horário de Brasília (UTC−3, sem horário de verão).
const hojeBRT = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);

function novaRef() {
  const b = crypto.getRandomValues(new Uint8Array(6));
  return "AV-" + Array.from(b, (x) => LETRAS[x % LETRAS.length]).join("");
}

export async function registrarAvulsa(b, env) {
  if (!b || typeof b !== "object") return erro(400, "Dados inválidos.");

  const data = typeof b.data === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.data) ? b.data : null;
  if (!data || Number.isNaN(Date.parse(data + "T12:00:00Z"))) return erro(400, "Data inválida.");
  if (data > hojeBRT()) return erro(400, "A data da venda não pode ser no futuro.");
  if (data < "2021-01-01") return erro(400, "Data inválida.");

  if (!b.itens || typeof b.itens !== "object" || Array.isArray(b.itens)) return erro(400, "Informe os frascos vendidos.");
  const itens = [];
  for (const [id, v] of Object.entries(b.itens)) {
    if (!PRECOS[id]) return erro(400, "Produto inválido.");
    if (v === "" || v === null || v === 0) continue;
    if (!Number.isInteger(v) || v < 0 || v > 999) return erro(400, "Quantidade inválida.");
    itens.push({ id, qtd: v });
  }
  const qtd = itens.reduce((s, i) => s + i.qtd, 0);
  if (!qtd) return erro(400, "Informe quantos frascos foram vendidos.");

  const preco = b.preco_centavos === undefined ? 1990 : b.preco_centavos;
  if (!Number.isInteger(preco) || preco < 1 || preco > 100000) return erro(400, "Preço por frasco inválido.");

  const forma = FORMAS_AVULSA.includes(b.forma) ? b.forma : null;
  if (!forma) return erro(400, "Escolha a forma de pagamento.");

  const nome = texto(b.nome, 80);
  const whatsapp = texto(b.whatsapp, 30);
  const cidade = texto(b.cidade, 60);
  const obs = texto(b.obs, 500);

  // O preço de tabela vira "subtotal"; a diferença para o preço combinado aparece como desconto.
  const tabela = itens.reduce((s, i) => s + i.qtd * PRECOS[i.id].preco, 0);
  const total = qtd * preco;
  const subtotal = Math.max(tabela, total);
  const desconto = subtotal - total;
  const quando = `${data}T15:00:00.000Z`; // meio-dia em Brasília
  const agora = new Date().toISOString();

  for (let tentativa = 0; tentativa < 5; tentativa++) {
    const ref = novaRef();
    const r = await env.DB.prepare(
      `INSERT INTO pedidos (
        external_reference, mp_payment_id, pagamento_criado_em, status, status_detail,
        nome, whatsapp, endereco_json, itens_json,
        subtotal_centavos, frete_centavos, frete_rotulo, desconto_centavos,
        total_centavos, liquido_centavos, taxa_centavos,
        metodo_pagamento, tipo_pagamento, parcelas, pago_em,
        status_envio, enviado_em, obs, criado_em, atualizado_em
      ) VALUES (?1, NULL, ?2, 'approved', 'venda_avulsa', ?3, ?4, ?5, ?6, ?7, 0, 'Venda avulsa (em mãos)', ?8,
        ?9, ?9, 0, ?10, 'avulsa', 1, ?2, 'entregue', ?2, ?11, ?2, ?12)
      ON CONFLICT(external_reference) DO NOTHING`
    )
      .bind(ref, quando, nome, whatsapp, cidade ? JSON.stringify({ cidade }) : null, JSON.stringify(itens),
        subtotal, desconto, total, forma, obs, agora)
      .run();
    if (r.meta && r.meta.changes) return { status: 200, corpo: { ok: true, ref, total_centavos: total, frascos: qtd } };
  }
  return erro(500, "Não consegui gerar o número da venda. Tente de novo.");
}

export async function apagarAvulsa(url, env) {
  const ref = String(url.searchParams.get("ref") || "").toUpperCase();
  if (!RE_REF.test(ref)) return erro(400, "Só vendas avulsas (AV-) podem ser apagadas.");
  const r = await env.DB.prepare(
    "DELETE FROM pedidos WHERE external_reference = ?1 AND tipo_pagamento = 'avulsa' AND mp_payment_id IS NULL"
  )
    .bind(ref)
    .run();
  if (!r.meta || !r.meta.changes) return erro(404, "Venda avulsa não encontrada.");
  return { status: 200, corpo: { ok: true } };
}
