// Mensagens do StockTalk centralizadas num objeto só.
// MVP em PT-BR; quando entrarem outros idiomas (como no GeneratorJob),
// basta trocar este objeto pelo do idioma escolhido — o resto do código
// não guarda texto solto para o usuário.

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const num = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });

export const fmtMoney = (v) => brl.format(Number(v) || 0);
export const fmtNum = (v) => num.format(Number(v) || 0);

export const MSG = {
  // erros gerais
  naoLogado: 'Você precisa entrar na sua conta para continuar.',
  corpoInvalido: 'Não consegui ler os dados enviados. Confira e tente de novo.',
  corpoGrande: 'Os dados enviados são grandes demais. Reduza a imagem ou o arquivo e tente de novo.',
  rotaNaoEncontrada: 'Página ou recurso não encontrado.',
  erroInterno: 'Algo deu errado aqui do nosso lado. Tente de novo em instantes.',

  // conta / login
  nomeEmpresaObrigatorio: 'Informe o nome da empresa.',
  emailInvalido: 'Informe um e-mail válido.',
  identificadorInvalido: 'Informe um e-mail válido ou um celular com DDD, por exemplo (32) 99999-9999.',
  identificadorJaCadastrado: 'Este e-mail ou celular já tem uma conta. Faça login.',
  senhaCurta: 'A senha precisa ter pelo menos 6 caracteres.',
  emailJaCadastrado: 'Este e-mail já tem uma conta. Faça login.',
  loginIncorreto: 'E-mail/celular ou senha incorretos.',
  nomeObrigatorio: 'Informe o nome.',
  logoInvalida: 'A logo precisa ser uma imagem (PNG, JPG, WEBP ou GIF) de até 300 KB ou um endereço https válido.',
  corInvalida: 'A cor precisa estar no formato #RRGGBB, por exemplo #F97316.',
  muitasTentativas: 'Muitas tentativas seguidas. Espere alguns minutos e tente de novo.',
  somenteDono: 'Só o dono da conta pode fazer isso.',
  limiteUsuarios: (limite) =>
    `Seu plano permite até ${limite} usuário${limite === 1 ? '' : 's'} (contando você). Para adicionar mais gente da equipe, fale com a gente para mudar de plano.`,
  usuarioNaoEncontrado: 'Usuário não encontrado.',
  naoApagarDono: 'O dono da conta não pode ser removido.',

  // produtos
  produtoNomeObrigatorio: 'Informe o nome do produto.',
  produtoNaoEncontrado: 'Produto não encontrado.',
  numeroInvalido: (campo) => `O campo ${campo} precisa ser um número válido, maior ou igual a zero.`,
  validadeInvalida: 'A data de validade não é válida. Use o formato AAAA-MM-DD.',
  limiteProdutos: (limite) =>
    `Você chegou ao limite de ${limite} produtos do seu plano. Para cadastrar mais, fale com a gente para mudar de plano — nada do que já está cadastrado é apagado.`,

  // movimentações
  tipoMovimentoInvalido: 'Tipo de movimentação inválido. Use entrada, saída ou ajuste.',
  quantidadePositiva: 'A quantidade precisa ser maior que zero.',
  quantidadeAjuste: 'No ajuste, informe o saldo final (zero ou mais).',
  saidaMaiorQueEstoque: (saldo) =>
    `Não dá para tirar mais do que tem: o estoque atual é ${fmtNum(saldo)}. Se o saldo estiver errado, use um ajuste para corrigir.`,

  // importação CSV
  csvVazio: 'Nenhum texto de planilha (CSV) foi enviado.',
  csvSemCabecalho: 'Não encontrei a coluna do nome do produto na primeira linha. A planilha precisa de um cabeçalho com pelo menos "nome".',
  csvLinhaSemNome: (linha) => `Linha ${linha}: produto sem nome, foi pulada.`,
  csvLimitePlano: (limite) =>
    `A importação parou ao atingir o limite de ${limite} produtos do seu plano. Os produtos restantes não foram importados.`,

  // admin
  adminDesligado: 'Administração não configurada neste servidor.',
  adminTokenInvalido: 'Token de administração inválido.',
  planoInvalido: 'Plano inválido. Use teste, essencial ou profissional.',
  empresaNaoEncontrada: 'Empresa não encontrada.',
};
