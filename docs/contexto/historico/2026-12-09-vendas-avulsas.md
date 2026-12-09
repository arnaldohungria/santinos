# 2026-12-09 — Vendas avulsas no painel

## Por quê
Enquanto a regularização sanitária não sai, o Arnaldo vende para conhecidos (ex.: 7 frascos na academia de jiu-jitsu
em 08/12, a R$ 15). Ele pediu para lançar essas vendas no painel e ter o controle junto com as do site.

## O que mudou
- **Aba Pedidos → "Registrar venda avulsa"**: data, frascos por sabor, preço por frasco (padrão R$ 19,90), forma
  (Pix, dinheiro, cartão, outro) e, opcionais, cliente, WhatsApp, cidade (padrão Itapetininga) e observação.
- A venda vira uma linha na tabela `pedidos`: referência `AV-XXXXXX`, `status = approved`, `status_envio = entregue`,
  `tipo_pagamento = avulsa`, `metodo_pagamento` = forma, sem taxa (líquido = total), horário = meio-dia de Brasília.
  O preço de tabela vira o subtotal e a diferença para o preço combinado aparece como **"Desconto (preço combinado)"**.
- Entra no dashboard, relatórios e CSV. Forma aparece como "Avulsa · Pix" etc.
- Na gaveta do pedido: sem endereço/envio; botão **"Apagar esta venda avulsa"** (só apaga `AV-` sem pagamento do MP).
- Venda avulsa sem nome nem WhatsApp não aparece na aba Clientes. Não permite avaliação no site (não guarda e-mail).
- Código: `worker/src/avulsas.js` (rota `/admin/pedidos/avulsa`), `admin/views/pedidos.js`, `admin/drawer.js`, `admin/dados.js`.
- Testes: `node worker/test/avulsas.test.mjs` (22 verificações). Os antigos continuam passando.

## Como publicar (o Arnaldo roda; o merge só publica a tela)
Sem migração. No PowerShell, na pasta `worker` do clone:
```
git pull
npx.cmd wrangler deploy
```
Até o deploy, o formulário avisa "falta publicar o Worker".

## Como testar
Pedidos → Registrar venda avulsa → preencher → a venda aparece na lista, no dashboard e no período certo. Abrir → Apagar.
Conferido em 09/12 com Worker local (D1 falso), a 375 px.

## Como reverter
`git revert` do PR + deploy. Vendas já lançadas ficam no banco (`DELETE FROM pedidos WHERE tipo_pagamento = 'avulsa'` remove).

## Pendências
Lançar a venda da academia de 08/12 (7 frascos a R$ 15; sabores a confirmar com o Arnaldo).
