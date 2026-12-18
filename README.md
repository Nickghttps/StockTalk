# StockTalk — controle de estoque que explica onde sua empresa perde dinheiro

Segundo produto do Nicolas, ao lado do [GeneratorJob](https://generatorjob.onrender.com).
MVP construído em 17/12/2026 a partir do plano em `~/workspace/your_files/plano-app-estoque.md`.
**Ainda não publicado**: nada foi criado no GitHub/Render e nenhum dinheiro foi gasto.

## O que tem no MVP

- **Landing page** (PT-BR): posicionamento, como funciona, planos com limites exatos
  (teste grátis até 30 produtos/1 usuário; Avulso R$ 29; Essencial R$ 49/mês, 300 produtos/2 usuários;
  Profissional R$ 99/mês, 2.000 produtos/5 usuários; cliente fundador metade nos 3 primeiros meses;
  pacote com GeneratorJob R$ 79/mês e R$ 159/mês), botões diretos de pagamento com valor
  (sem "testar antes" nos planos pagos) e formas de pagamento manuais: Pix, PayPal e USDT a combinar.
- **App** (`/app`): login por empresa (e-mail OU celular com DDD + senha, número normalizado para +55DDDnumero; Google preparado por variáveis de ambiente),
  dados isolados por empresa, perfil personalizável (nome, logo, setor, cidade/UF, WhatsApp,
  descrição, cor da marca), caixa única de opções no topo, visual escuro azul-marinho + laranja,
  responsivo no celular.
- **Estoque**: cadastro rápido de produto (nome, SKU/código opcional, categoria, unidade,
  custo/venda opcionais, estoque mínimo, validade opcional), importação CSV,
  busca, entrada/saída/ajuste em poucos cliques com motivo, histórico de movimentações
  (quem mexeu, quando, saldo depois), tela "Tá acabando" com sugestão de compra e lista
  copiável para o fornecedor.
- **Painel explicativo por regras** (sem depender de IA): avisos em frases simples com botão
  de ação — vai acabar em X dias no ritmo atual, abaixo do mínimo, sem estoque, parado há X dias
  com valor preso, vencendo em breve, mais vendidos do período e valor total em estoque.
- **Exportação Excel completa** (`GET /api/export.xlsx`, botão "Exportar para Excel" no painel,
  em Produtos, na Conta e nas Opções): .xlsx de verdade gerado em `lib/excel.js` sem biblioteca
  pesada (OOXML próprio). Abas Resumo (indicadores explicados em frase simples + dashboard com
  4 gráficos nativos editáveis do Excel — valor por categoria, mais vendidos, entradas x saídas
  por mês e situação do estoque — alimentados por tabelas visíveis na própria aba), Produtos
  (saldo, preços, valor e margem em fórmulas, situação, filtros e total), Movimentações
  (histórico completo), Alertas e recomendações (prioridade, significado e ação sugerida) e
  Como ler esta planilha. Formatação azul-marinho/laranja, moeda/quantidade/data de verdade,
  só dados da empresa logada. A exportação CSV de produtos continua existindo.
- **Limites de plano de verdade** (produtos e usuários), com mensagens honestas. Nada de "ilimitado".
- **Armazenamento**: Postgres se `DATABASE_URL` existir (tabelas `st_*` criadas automaticamente,
  podendo dividir o banco com o GeneratorJob); senão, JSON local em `.data/db.json`.
- Código preparado para i18n/moedas depois (mensagens centralizadas em `lib/messages.js`,
  textos da landing em dicionário), mas o MVP é PT-BR/BRL.

## Como rodar localmente

Requer Node.js 20 ou mais novo.

```bash
cd ~/workspace/goals/app-estoque-girocerto/hidden_files/site
npm install
npm start
```

Abra http://localhost:3000 (landing) e http://localhost:3000/app (aplicativo).
Sem nenhuma variável de ambiente já funciona: dados em `.data/db.json` e login Google desligado.
Para usar outra porta: `PORT=4000 npm start`.

Variáveis de ambiente (ver `.env.example`): `DATABASE_URL`, `SESSION_SECRET`,
`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `ADMIN_TOKEN`, `DATA_DIR`.
Nenhuma chave ou senha fica no código — só no ambiente.

### Trocar o plano de uma empresa (cobrança manual)

Depois que o cliente pagar (Pix/PayPal/USDT), o plano é liberado manualmente:

```bash
curl -X PUT https://SEU-SITE/api/admin/companies/ID_DA_EMPRESA/plan \
  -H "x-admin-token: SEU_ADMIN_TOKEN" -H "content-type: application/json" \
  -d '{"plan":"essencial"}'
```

Planos válidos: `teste`, `essencial`, `profissional`. Sem `ADMIN_TOKEN` definido, a rota fica desligada.

## Passo a passo para publicar (quando o Nicolas decidir)

Nada disso foi feito ainda. Custo: R$ 0 nos planos gratuitos.

1. **Conferir o nome** (grátis): busca no Google/Instagram por "StockTalk" e disponibilidade
   de domínio `.com.br`. Domínio próprio só depois do primeiro cliente pagante.
2. **GitHub**: criar um repositório novo (ex.: `stocktalk`) na conta Nickghttps e enviar esta pasta
   (sem `node_modules/` e sem `.data/` — já estão no `.gitignore`). Antes do push, varrer o código
   em busca de chaves/segredos, como no GeneratorJob. Nenhum dado de empresa vai para o repositório.
3. **Banco de dados gratuito**: criar um Postgres no Neon ou Supabase e copiar a connection string.
   Pode ser o mesmo banco do GeneratorJob (as tabelas do StockTalk têm prefixo `st_`).
   ⚠️ Sem banco, o Render free apaga os dados a cada reinício — produção precisa de `DATABASE_URL`.
4. **Render**: New → Blueprint apontando para o repositório (o `render.yaml` já está pronto) ou
   New → Web Service (build `npm install`, start `npm start`). Preencher as variáveis:
   `DATABASE_URL` (passo 3), `SESSION_SECRET` (uma frase longa e secreta, inventada na hora,
   nunca enviada por chat), `ADMIN_TOKEN` (outra frase secreta) e, se quiser login Google,
   `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` (passo 5). Deploy é manual:
   **Manual Deploy → Deploy latest commit**, igual ao GeneratorJob.
5. **Login Google (opcional)**: no Google Cloud Console, criar um cliente OAuth "Aplicativo da Web"
   (pode ser no mesmo projeto GeneratorJob), com origem `https://stocktalk.onrender.com` e
   redirecionamento `https://stocktalk.onrender.com/auth/google/callback`. Colar ID e segredo
   direto no Render, sem passar por chat. Sem isso, o login por e-mail ou celular + senha funciona normalmente.
6. **Testar ao vivo**: criar uma empresa de teste, cadastrar produtos, movimentar, conferir o painel,
   apagar os dados de teste. Só então divulgar na prospecção.

## Limitações honestas do MVP

- Caminho Postgres e fluxo real do Google OAuth foram implementados seguindo o padrão testado do
  GeneratorJob, mas **não foram testados ao vivo** (sem banco/credenciais na construção).
  Testar de verdade ao publicar (passos 3–6 acima).
- Render free "dorme" sem acesso: a primeira abertura pode demorar 30–50 segundos.
- Sem código de barras, NF-e, multi-loja, integração com marketplace/PDV e app nativo —
  ficam para depois, conforme o plano.
- Alertas só dentro do app por enquanto (WhatsApp/e-mail entram se os clientes pedirem).
- Importação CSV e logo têm limite de tamanho (~1 MB de texto / ~300 KB de imagem).
- Cobrança é manual (Pix/PayPal/USDT); não há checkout automático nem cartão.

## Estrutura

```
server.js          rotas da API e páginas
lib/store.js       Postgres ou JSON local (mesma interface)
lib/auth.js        senha (scrypt), sessão assinada, Google OAuth, rate limit
lib/insights.js    painel de avisos por regras
lib/csv.js         importação/exportação CSV
lib/excel.js       exportação .xlsx explicada, com gráficos nativos (OOXML próprio)
lib/messages.js    mensagens centralizadas (preparado p/ i18n)
public/landing.html  página pública
public/app.html      aplicativo (app.css + app.js)
render.yaml          configuração do Render
.env.example         variáveis de ambiente (só nomes)
```
