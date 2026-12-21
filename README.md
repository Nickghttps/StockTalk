# StockTalk — controle de estoque que explica onde sua empresa perde dinheiro

Controle de estoque para pequenas empresas que ainda usam caderno ou planilha. Em vez de só mostrar números, o painel explica em frases simples: o que vai acabar, o que está parado prendendo dinheiro e o que está vencendo.

**Ao vivo:** https://stocktalk-6cc0.onrender.com
(a primeira abertura pode demorar alguns segundos — hospedagem gratuita)

Produto da **BusinessUtilitiesIA**, ao lado do [GeneratorJob](https://github.com/Nickghttps/generatorjob).

## O que faz

- **Painel explicativo por regras** (sem depender de IA): vai acabar em X dias no ritmo atual, abaixo do mínimo, sem estoque, parado há X dias com valor preso, vencendo em breve, mais vendidos e valor total em estoque — cada aviso com botão de ação.
- **Estoque completo**: cadastro rápido de produto, importação CSV, busca por nome/categoria, entrada/saída/ajuste com motivo, histórico de movimentações (quem mexeu, quando, saldo depois) e tela "Tá acabando" com sugestão de compra.
- **Exportação Excel completa**: .xlsx de verdade gerado no servidor, com resumo explicado, dashboard com 4 gráficos nativos editáveis, produtos com fórmulas de margem, movimentações, alertas com ação sugerida e aba "Como ler esta planilha".
- **Login por e-mail ou celular + senha**, dados isolados por empresa, perfil personalizável (nome, logo, setor, cidade, cor da marca).
- **Limites de plano de verdade** (produtos e usuários), com mensagens honestas. Nada de "ilimitado": teste grátis até 30 produtos/1 usuário; Essencial R$ 49/mês; Profissional R$ 99/mês.

## Arquitetura

- **Front-end:** HTML, CSS e JavaScript puro, leve e rápido no celular
- **Back-end:** Node.js puro, sem framework pesado (`server.js` + `lib/`)
- **Banco de dados:** Postgres (Neon), tabelas próprias (`st_*`)
- **Excel:** gerador OOXML próprio (`lib/excel.js`), sem biblioteca pesada
- **Segurança:** senha com hash (scrypt + salt), sessão em cookie assinado HttpOnly, limite de tentativas de login, movimentações de estoque em transação
- **Hospedagem:** Render
- **Pagamento:** manual (Pix no Brasil, PayPal no exterior), sem checkout automático por enquanto

## Como rodar localmente

Pré-requisito: Node.js 20 ou mais novo.

```
npm install
npm start
```

Abra http://localhost:3000 (landing) e http://localhost:3000/app (aplicativo).
Sem variáveis de ambiente já funciona com dados locais; em produção, use `DATABASE_URL` (Postgres). Veja `.env.example` — nenhuma chave fica no código.

## Limitações honestas

- Sem código de barras, NF-e, multi-loja, integração com marketplace/PDV e app nativo — ficam para depois, conforme a demanda.
- Alertas só dentro do app por enquanto.
- Cobrança manual; sem checkout automático nem cartão.

## Autor

Nicolas Gonçalves — Juiz de Fora, MG. BusinessUtilitiesIA · businessutilitiesia@gmail.com
