// =============================================================================
//  BANCO DE FORNECEDORES — Pesquisa de Preços
//
//  Rotas sob /api/fornecedores:
//    GET    /api/fornecedores           lista + categorias + cruzamento com Compras/Contratos
//    POST   /api/fornecedores           cadastra um fornecedor
//    PUT    /api/fornecedores/:id       substitui dados do fornecedor
//    PATCH  /api/fornecedores/:id       altera campos parciais (ex.: ativar/inativar)
//    DELETE /api/fornecedores/:id       exclui fornecedor
//    POST   /api/fornecedores/importar  importação em lote via Excel (env.DB.batch)
// =============================================================================

import { ErroDeValidacao, erro, json, lerCorpo, type Env } from './db';
import type {
  DadosFornecedor,
  Fornecedor,
  FornecedorHistorico,
  RespostaFornecedores,
  ResultadoImportacaoFornecedores,
} from '../src/lib/types';

interface FornecedorRow {
  id: number;
  razao_social: string;
  nome_fantasia: string | null;
  cnpj: string | null;
  cnpj_digitos: string | null;
  email_principal: string | null;
  emails_extras: string | null;
  telefone: string | null;
  contato_nome: string | null;
  categorias: string | null;
  palavras_chave: string | null;
  cidade_uf: string | null;
  observacoes: string | null;
  ativo: 0 | 1;
  texto_busca: string;
  criado_em: string;
  atualizado_em: string;
}

interface CompraItemHistoricoRow {
  id_compra: number;
  data_compra: string;
  fornecedor_nome: string | null;
  fornecedor_documento: string | null;
  descricao: string | null;
}

interface ContratoHistoricoRow {
  id: number;
  fornecedor: string;
  objeto: string | null;
  status: string;
  data_inicio: string | null;
}

const RE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i;

/** Remove acentos e normaliza para minúsculas — usado na busca e deduplicação. */
function normalizarTexto(valor: string | null | undefined): string {
  if (!valor) return '';
  return valor
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function limparDigitos(valor: string | null | undefined): string {
  return (valor ?? '').replace(/\D/g, '');
}

function formatarCnpjCpf(digitos: string): string {
  if (digitos.length === 14) {
    return `${digitos.slice(0, 2)}.${digitos.slice(2, 5)}.${digitos.slice(5, 8)}/${digitos.slice(8, 12)}-${digitos.slice(12)}`;
  }
  if (digitos.length === 11) {
    return `${digitos.slice(0, 3)}.${digitos.slice(3, 6)}.${digitos.slice(6, 9)}-${digitos.slice(9)}`;
  }
  return digitos;
}

function documentoValido(digitos: string): boolean {
  if (/^(\d)\1+$/.test(digitos)) return false;
  if (digitos.length === 11) {
    const dv = (base: string, peso: number) => {
      let soma = 0;
      for (const d of base) soma += Number(d) * peso--;
      const resto = (soma * 10) % 11;
      return resto === 10 ? 0 : resto;
    };
    const d1 = dv(digitos.slice(0, 9), 10);
    const d2 = dv(digitos.slice(0, 9) + d1, 11);
    return digitos.endsWith(`${d1}${d2}`);
  }
  if (digitos.length === 14) {
    const dv = (base: string, pesos: number[]) => {
      const soma = [...base].reduce((s, d, i) => s + Number(d) * pesos[i], 0);
      const resto = soma % 11;
      return resto < 2 ? 0 : 11 - resto;
    };
    const d1 = dv(digitos.slice(0, 12), [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
    const d2 = dv(digitos.slice(0, 12) + d1, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
    return digitos.endsWith(`${d1}${d2}`);
  }
  return false;
}

/** Separa múltiplos e-mails de uma string (;, ,, /, quebra de linha ou espaço). */
function extrairEmails(bruto: string | null | undefined): string[] {
  if (!bruto) return [];
  const partes = bruto
    .split(/[\s,;\/|]+/)
    .map((p) => p.trim().toLowerCase().replace(/^[<("']+|[>)"'.]+$/g, ''))
    .filter(Boolean);
  const vistos = new Set<string>();
  const saida: string[] = [];
  for (const item of partes) {
    if (RE_EMAIL.test(item) && !vistos.has(item)) {
      vistos.add(item);
      saida.push(item);
    }
  }
  return saida;
}

/** Limpa e deduplica listas separadas por vírgula ou ponto e vírgula. */
function normalizarListaTexto(bruto: string | null | undefined): string[] {
  if (!bruto) return [];
  const vistos = new Set<string>();
  const saida: string[] = [];
  for (const parte of bruto.split(/[,;\n|/]+/)) {
    const limpo = parte.trim().replace(/\s+/g, ' ');
    if (!limpo) continue;
    const chave = normalizarTexto(limpo);
    if (!vistos.has(chave)) {
      vistos.add(chave);
      saida.push(limpo);
    }
  }
  return saida;
}

function unirListasTexto(a: string | null | undefined, b: string | null | undefined): string | null {
  const todos = normalizarListaTexto([a ?? '', b ?? ''].filter(Boolean).join(', '));
  return todos.length ? todos.join(', ') : null;
}

function textoLimitado(
  valor: unknown,
  rotulo: string,
  obrigatorio = false,
  maximo = 2000,
): string | null {
  const texto = String(valor ?? '').trim();
  if (!texto) {
    if (obrigatorio) throw new ErroDeValidacao(`O campo "${rotulo}" é obrigatório.`);
    return null;
  }
  if (texto.length > maximo) {
    throw new ErroDeValidacao(`O campo "${rotulo}" é longo demais.`);
  }
  return texto;
}

interface FornecedorNormalizado {
  razao_social: string;
  nome_fantasia: string | null;
  cnpj: string | null;
  cnpj_digitos: string | null;
  email_principal: string | null;
  emails_extras: string | null;
  telefone: string | null;
  contato_nome: string | null;
  categorias: string | null;
  palavras_chave: string | null;
  cidade_uf: string | null;
  observacoes: string | null;
  ativo: 0 | 1;
  texto_busca: string;
}

function montarTextoBusca(f: Omit<FornecedorNormalizado, 'texto_busca'>): string {
  return normalizarTexto(
    [
      f.razao_social,
      f.nome_fantasia,
      f.cnpj,
      f.cnpj_digitos,
      f.email_principal,
      f.emails_extras,
      f.telefone,
      f.contato_nome,
      f.categorias,
      f.palavras_chave,
      f.cidade_uf,
      f.observacoes,
    ]
      .filter(Boolean)
      .join(' '),
  );
}

function validarFornecedor(
  corpo: Record<string, unknown>,
  opcoes: { estritoCnpj?: boolean } = {},
): FornecedorNormalizado {
  const razaoSocial = textoLimitado(corpo.razao_social, 'Razão Social / Empresa', true, 300)!;
  const nomeFantasia = textoLimitado(corpo.nome_fantasia, 'Nome Fantasia', false, 300);
  const cnpjBruto = textoLimitado(corpo.cnpj, 'CNPJ/CPF', false, 40);

  let cnpj: string | null = null;
  let cnpjDigitos: string | null = null;
  if (cnpjBruto) {
    const digitos = limparDigitos(cnpjBruto);
    if (digitos.length === 11 || digitos.length === 14) {
      if (opcoes.estritoCnpj && !documentoValido(digitos)) {
        throw new ErroDeValidacao('O CNPJ/CPF informado não é válido.');
      }
      cnpjDigitos = digitos;
      cnpj = formatarCnpjCpf(digitos);
    } else if (opcoes.estritoCnpj) {
      throw new ErroDeValidacao('Informe um CNPJ (14 dígitos) ou CPF (11 dígitos) válido.');
    } else {
      cnpj = cnpjBruto;
    }
  }

  const emailBrutoPrincipal = textoLimitado(corpo.email_principal, 'E-mail principal', false, 500);
  const emailBrutoExtras = textoLimitado(corpo.emails_extras, 'E-mails adicionais', false, 2000);
  const todosEmails = extrairEmails([emailBrutoPrincipal ?? '', emailBrutoExtras ?? ''].join('; '));

  if (opcoes.estritoCnpj && emailBrutoPrincipal && extrairEmails(emailBrutoPrincipal).length === 0) {
    throw new ErroDeValidacao('O e-mail principal informado não parece válido.');
  }

  const emailPrincipal = todosEmails[0] ?? null;
  const emailsExtras = todosEmails.length > 1 ? todosEmails.slice(1).join('; ') : null;

  const telefone = textoLimitado(corpo.telefone, 'Telefone / WhatsApp', false, 120);
  const contatoNome = textoLimitado(corpo.contato_nome, 'Pessoa de contato', false, 200);
  const categoriasLista = normalizarListaTexto(
    textoLimitado(corpo.categorias, 'Categorias', false, 1000),
  );
  const palavrasLista = normalizarListaTexto(
    textoLimitado(corpo.palavras_chave, 'Palavras-chave / Itens', false, 2000),
  );
  const cidadeUf = textoLimitado(corpo.cidade_uf, 'Cidade / UF', false, 120);
  const observacoes = textoLimitado(corpo.observacoes, 'Observações', false, 2000);

  const ativoRaw = corpo.ativo;
  const ativo: 0 | 1 =
    ativoRaw === false || ativoRaw === 0 || ativoRaw === '0' ? 0 : 1;

  const base = {
    razao_social: razaoSocial,
    nome_fantasia: nomeFantasia,
    cnpj,
    cnpj_digitos: cnpjDigitos,
    email_principal: emailPrincipal,
    emails_extras: emailsExtras,
    telefone,
    contato_nome: contatoNome,
    categorias: categoriasLista.length ? categoriasLista.join(', ') : null,
    palavras_chave: palavrasLista.length ? palavrasLista.join(', ') : null,
    cidade_uf: cidadeUf,
    observacoes,
    ativo,
  };

  return {
    ...base,
    texto_busca: montarTextoBusca(base),
  };
}

// -----------------------------------------------------------------------------
// Cruzamento com Compras e Contratos
// -----------------------------------------------------------------------------

interface EstatisticaFornecedor {
  empenhos: Set<number>;
  contratos: Set<number>;
  contratosVigentes: Set<number>;
  ultimaData: string | null;
}

function atualizarUltimaData(atual: string | null, candidata: string | null): string | null {
  if (!candidata) return atual;
  if (!atual || candidata > atual) return candidata;
  return atual;
}

function adicionarEstatistica(
  mapa: Map<string, EstatisticaFornecedor>,
  chave: string,
  dados: {
    idCompra?: number;
    idContrato?: number;
    vigente?: boolean;
    data?: string | null;
  },
) {
  if (!chave) return;
  let item = mapa.get(chave);
  if (!item) {
    item = {
      empenhos: new Set(),
      contratos: new Set(),
      contratosVigentes: new Set(),
      ultimaData: null,
    };
    mapa.set(chave, item);
  }
  if (dados.idCompra !== undefined) item.empenhos.add(dados.idCompra);
  if (dados.idContrato !== undefined) {
    item.contratos.add(dados.idContrato);
    if (dados.vigente) item.contratosVigentes.add(dados.idContrato);
  }
  item.ultimaData = atualizarUltimaData(item.ultimaData, dados.data ?? null);
}

function casaTermos(textoNormalizado: string, termos: string[]): boolean {
  if (termos.length === 0) return true;
  return termos.every((t) => textoNormalizado.includes(t));
}

async function listarFornecedores(env: Env, params: URLSearchParams): Promise<Response> {
  const buscaBruta = (params.get('busca') ?? '').trim();
  const categoriaFiltro = (params.get('categoria') ?? '').trim();
  const incluirInativos = params.get('incluir_inativos') === '1';

  const termosBusca = normalizarTexto(buscaBruta)
    .split(/\s+/)
    .filter(Boolean);
  const categoriaNormalizada = normalizarTexto(categoriaFiltro);

  const [resFornecedores, resComprasItens, resContratos] = await env.DB.batch([
    env.DB.prepare(
      `SELECT id, razao_social, nome_fantasia, cnpj, cnpj_digitos,
              email_principal, emails_extras, telefone, contato_nome,
              categorias, palavras_chave, cidade_uf, observacoes,
              ativo, texto_busca, criado_em, atualizado_em
         FROM fornecedores
        ORDER BY ativo DESC, razao_social COLLATE NOCASE ASC
        LIMIT 2000`,
    ),
    env.DB.prepare(
      `SELECT c.id AS id_compra, c.data_compra, c.fornecedor_nome, c.fornecedor_documento,
              i.descricao
         FROM compras c
         LEFT JOIN compra_itens i ON i.id_compra = c.id
        WHERE c.fornecedor_nome IS NOT NULL AND TRIM(c.fornecedor_nome) <> ''
        ORDER BY c.data_compra DESC
        LIMIT 3000`,
    ),
    env.DB.prepare(
      `SELECT id, fornecedor, objeto, status, data_inicio
         FROM contratos
        WHERE fornecedor IS NOT NULL AND TRIM(fornecedor) <> ''
        ORDER BY id DESC
        LIMIT 1000`,
    ),
  ]);

  const todosFornecedores = (resFornecedores.results ?? []) as unknown as FornecedorRow[];
  const comprasItens = (resComprasItens.results ?? []) as unknown as CompraItemHistoricoRow[];
  const contratos = (resContratos.results ?? []) as unknown as ContratoHistoricoRow[];

  // Índices rápidos para cruzar fornecedores cadastrados <-> histórico
  const porCnpjCadastrado = new Map<string, number>();
  const porNomeCadastrado = new Map<string, number>();
  const categoriasMap = new Map<string, string>();

  for (const f of todosFornecedores) {
    if (f.cnpj_digitos) porCnpjCadastrado.set(f.cnpj_digitos, f.id);
    porNomeCadastrado.set(normalizarTexto(f.razao_social), f.id);
    if (f.nome_fantasia) porNomeCadastrado.set(normalizarTexto(f.nome_fantasia), f.id);

    for (const cat of normalizarListaTexto(f.categorias)) {
      const chave = normalizarTexto(cat);
      if (!categoriasMap.has(chave)) categoriasMap.set(chave, cat);
    }
  }

  // Estatísticas globais (para selos "Já forneceu (X empenhos)" nos cards cadastrados)
  const statsPorCnpj = new Map<string, EstatisticaFornecedor>();
  const statsPorNome = new Map<string, EstatisticaFornecedor>();

  // Histórico filtrado pelos termos da busca/categoria ("Quem já forneceu itens parecidos")
  const termosHistorico = [
    ...termosBusca,
    ...(categoriaNormalizada ? categoriaNormalizada.split(/[\s/]+/).filter((t) => t.length >= 2) : []),
  ];
  const historicoMapa = new Map<
    string,
    {
      chave: string;
      nome: string;
      cnpj: string | null;
      cnpj_digitos: string | null;
      empenhos: Set<number>;
      contratos: Set<number>;
      contratosVigentes: Set<number>;
      ultimaData: string | null;
      itens: Set<string>;
      idCadastrado: number | null;
    }
  >();

  function obterOuCriarHistorico(
    nome: string,
    cnpjBruto: string | null,
  ) {
    const digitos = limparDigitos(cnpjBruto);
    const cnpjValidoDigitos = digitos.length === 11 || digitos.length === 14 ? digitos : null;
    const nomeNorm = normalizarTexto(nome);
    const chave = cnpjValidoDigitos ? `cnpj:${cnpjValidoDigitos}` : `nome:${nomeNorm}`;

    let registro = historicoMapa.get(chave);
    if (!registro) {
      const idCadastrado =
        (cnpjValidoDigitos ? porCnpjCadastrado.get(cnpjValidoDigitos) : undefined) ??
        porNomeCadastrado.get(nomeNorm) ??
        null;
      registro = {
        chave,
        nome: nome.trim(),
        cnpj: cnpjValidoDigitos ? formatarCnpjCpf(cnpjValidoDigitos) : cnpjBruto,
        cnpj_digitos: cnpjValidoDigitos,
        empenhos: new Set(),
        contratos: new Set(),
        contratosVigentes: new Set(),
        ultimaData: null,
        itens: new Set(),
        idCadastrado,
      };
      historicoMapa.set(chave, registro);
    }
    return registro;
  }

  for (const row of comprasItens) {
    const nome = (row.fornecedor_nome ?? '').trim();
    if (!nome) continue;
    const digitos = limparDigitos(row.fornecedor_documento);
    const cnpjDig = digitos.length === 11 || digitos.length === 14 ? digitos : null;
    const nomeNorm = normalizarTexto(nome);

    if (cnpjDig) {
      adicionarEstatistica(statsPorCnpj, cnpjDig, {
        idCompra: row.id_compra,
        data: row.data_compra,
      });
    }
    adicionarEstatistica(statsPorNome, nomeNorm, {
      idCompra: row.id_compra,
      data: row.data_compra,
    });

    if (termosHistorico.length > 0) {
      const alvo = normalizarTexto(`${nome} ${row.fornecedor_documento ?? ''} ${row.descricao ?? ''}`);
      if (casaTermos(alvo, termosHistorico)) {
        const reg = obterOuCriarHistorico(nome, row.fornecedor_documento);
        reg.empenhos.add(row.id_compra);
        reg.ultimaData = atualizarUltimaData(reg.ultimaData, row.data_compra);
        if (row.descricao && reg.itens.size < 4) {
          reg.itens.add(row.descricao.trim());
        }
      }
    }
  }

  for (const row of contratos) {
    const nome = (row.fornecedor ?? '').trim();
    if (!nome) continue;
    const nomeNorm = normalizarTexto(nome);
    const vigente = row.status === 'Vigente';

    adicionarEstatistica(statsPorNome, nomeNorm, {
      idContrato: row.id,
      vigente,
      data: row.data_inicio,
    });

    if (termosHistorico.length > 0) {
      const alvo = normalizarTexto(`${nome} ${row.objeto ?? ''}`);
      if (casaTermos(alvo, termosHistorico)) {
        const reg = obterOuCriarHistorico(nome, null);
        reg.contratos.add(row.id);
        if (vigente) reg.contratosVigentes.add(row.id);
        reg.ultimaData = atualizarUltimaData(reg.ultimaData, row.data_inicio);
        if (row.objeto && reg.itens.size < 4) {
          reg.itens.add(row.objeto.trim());
        }
      }
    }
  }

  // Filtra fornecedores cadastrados
  const fornecedoresFiltrados: Fornecedor[] = [];
  for (const f of todosFornecedores) {
    if (!incluirInativos && f.ativo === 0) continue;

    if (categoriaNormalizada) {
      const cats = normalizarListaTexto(f.categorias).map(normalizarTexto);
      if (!cats.includes(categoriaNormalizada)) continue;
    }

    if (termosBusca.length > 0) {
      const texto = f.texto_busca || normalizarTexto(
        `${f.razao_social} ${f.nome_fantasia ?? ''} ${f.cnpj ?? ''} ${f.email_principal ?? ''} ${f.emails_extras ?? ''} ${f.categorias ?? ''} ${f.palavras_chave ?? ''} ${f.contato_nome ?? ''}`,
      );
      if (!casaTermos(texto, termosBusca)) continue;
    }

    const stCnpj = f.cnpj_digitos ? statsPorCnpj.get(f.cnpj_digitos) : undefined;
    const stNome = statsPorNome.get(normalizarTexto(f.razao_social));
    const stFantasia = f.nome_fantasia ? statsPorNome.get(normalizarTexto(f.nome_fantasia)) : undefined;

    const empenhos = new Set<number>();
    const contratosSet = new Set<number>();
    const vigentesSet = new Set<number>();
    let ultimaCompra: string | null = null;

    for (const st of [stCnpj, stNome, stFantasia]) {
      if (!st) continue;
      st.empenhos.forEach((id) => empenhos.add(id));
      st.contratos.forEach((id) => contratosSet.add(id));
      st.contratosVigentes.forEach((id) => vigentesSet.add(id));
      ultimaCompra = atualizarUltimaData(ultimaCompra, st.ultimaData);
    }

    fornecedoresFiltrados.push({
      id: f.id,
      razao_social: f.razao_social,
      nome_fantasia: f.nome_fantasia,
      cnpj: f.cnpj,
      cnpj_digitos: f.cnpj_digitos,
      email_principal: f.email_principal,
      emails_extras: f.emails_extras,
      telefone: f.telefone,
      contato_nome: f.contato_nome,
      categorias: f.categorias,
      palavras_chave: f.palavras_chave,
      cidade_uf: f.cidade_uf,
      observacoes: f.observacoes,
      ativo: f.ativo,
      criado_em: f.criado_em,
      atualizado_em: f.atualizado_em,
      total_empenhos: empenhos.size,
      total_contratos: contratosSet.size,
      contratos_vigentes: vigentesSet.size,
      ultima_compra: ultimaCompra,
    });
  }

  const historico: FornecedorHistorico[] = [...historicoMapa.values()]
    .map((h) => ({
      chave: h.chave,
      nome: h.nome,
      cnpj: h.cnpj,
      cnpj_digitos: h.cnpj_digitos,
      origem: (
        h.empenhos.size > 0 && h.contratos.size > 0
          ? 'ambos'
          : h.empenhos.size > 0
            ? 'compras'
            : 'contratos'
      ) as FornecedorHistorico['origem'],
      total_empenhos: h.empenhos.size,
      total_contratos: h.contratos.size,
      contratos_vigentes: h.contratosVigentes.size,
      ultima_data: h.ultimaData,
      itens_exemplo: [...h.itens],
      id_fornecedor_cadastrado: h.idCadastrado,
    }))
    .sort((a, b) => {
      const pesoA = a.total_empenhos + a.total_contratos * 2;
      const pesoB = b.total_empenhos + b.total_contratos * 2;
      if (pesoB !== pesoA) return pesoB - pesoA;
      return a.nome.localeCompare(b.nome, 'pt-BR');
    })
    .slice(0, 50);

  const categorias = [...categoriasMap.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));

  const resposta: RespostaFornecedores = {
    fornecedores: fornecedoresFiltrados,
    categorias,
    historico,
  };
  return json(resposta);
}

// -----------------------------------------------------------------------------
// CRUD Individual
// -----------------------------------------------------------------------------

async function obterFornecedorPorId(env: Env, id: number): Promise<Fornecedor | null> {
  const row = await env.DB.prepare(
    `SELECT id, razao_social, nome_fantasia, cnpj, cnpj_digitos,
            email_principal, emails_extras, telefone, contato_nome,
            categorias, palavras_chave, cidade_uf, observacoes,
            ativo, criado_em, atualizado_em
       FROM fornecedores WHERE id = ?`,
  )
    .bind(id)
    .first<Omit<FornecedorRow, 'texto_busca'>>();
  if (!row) return null;
  return {
    ...row,
    total_empenhos: 0,
    total_contratos: 0,
    contratos_vigentes: 0,
    ultima_compra: null,
  };
}

async function criarFornecedor(request: Request, env: Env): Promise<Response> {
  const corpo = await lerCorpo(request);
  const f = validarFornecedor(corpo, { estritoCnpj: true });

  const criado = await env.DB.prepare(
    `INSERT INTO fornecedores (
       razao_social, nome_fantasia, cnpj, cnpj_digitos,
       email_principal, emails_extras, telefone, contato_nome,
       categorias, palavras_chave, cidade_uf, observacoes,
       ativo, texto_busca
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     RETURNING id`,
  )
    .bind(
      f.razao_social,
      f.nome_fantasia,
      f.cnpj,
      f.cnpj_digitos,
      f.email_principal,
      f.emails_extras,
      f.telefone,
      f.contato_nome,
      f.categorias,
      f.palavras_chave,
      f.cidade_uf,
      f.observacoes,
      f.ativo,
      f.texto_busca,
    )
    .first<{ id: number }>();

  if (!criado) return erro('Não foi possível cadastrar o fornecedor.', 500);
  const registro = await obterFornecedorPorId(env, criado.id);
  return json(registro, 201);
}

async function alterarFornecedor(
  request: Request,
  env: Env,
  id: number,
  parcial: boolean,
): Promise<Response> {
  const atual = await env.DB.prepare('SELECT * FROM fornecedores WHERE id = ?')
    .bind(id)
    .first<FornecedorRow>();
  if (!atual) return erro('Fornecedor não encontrado.', 404);

  const corpo = await lerCorpo(request);
  const mesclado: Record<string, unknown> = parcial
    ? {
        razao_social: atual.razao_social,
        nome_fantasia: atual.nome_fantasia,
        cnpj: atual.cnpj,
        email_principal: atual.email_principal,
        emails_extras: atual.emails_extras,
        telefone: atual.telefone,
        contato_nome: atual.contato_nome,
        categorias: atual.categorias,
        palavras_chave: atual.palavras_chave,
        cidade_uf: atual.cidade_uf,
        observacoes: atual.observacoes,
        ativo: atual.ativo,
        ...corpo,
      }
    : corpo;

  const f = validarFornecedor(mesclado, { estritoCnpj: !parcial || 'cnpj' in corpo });

  await env.DB.prepare(
    `UPDATE fornecedores
        SET razao_social = ?, nome_fantasia = ?, cnpj = ?, cnpj_digitos = ?,
            email_principal = ?, emails_extras = ?, telefone = ?, contato_nome = ?,
            categorias = ?, palavras_chave = ?, cidade_uf = ?, observacoes = ?,
            ativo = ?, texto_busca = ?
      WHERE id = ?`,
  )
    .bind(
      f.razao_social,
      f.nome_fantasia,
      f.cnpj,
      f.cnpj_digitos,
      f.email_principal,
      f.emails_extras,
      f.telefone,
      f.contato_nome,
      f.categorias,
      f.palavras_chave,
      f.cidade_uf,
      f.observacoes,
      f.ativo,
      f.texto_busca,
      id,
    )
    .run();

  const registro = await obterFornecedorPorId(env, id);
  return json(registro);
}

async function excluirFornecedor(env: Env, id: number): Promise<Response> {
  const r = await env.DB.prepare('DELETE FROM fornecedores WHERE id = ?').bind(id).run();
  if (!r.meta.changes) return erro('Fornecedor não encontrado.', 404);
  return json({ ok: true, id });
}

// -----------------------------------------------------------------------------
// Importação em lote via Excel (env.DB.batch)
// -----------------------------------------------------------------------------

async function importarFornecedores(request: Request, env: Env): Promise<Response> {
  const corpo = await lerCorpo(request);
  const itens = corpo.itens;
  const sobrescrever = corpo.sobrescrever === true;

  if (!Array.isArray(itens) || itens.length === 0) {
    throw new ErroDeValidacao('Nenhum fornecedor foi enviado para importação.');
  }
  if (itens.length > 500) {
    throw new ErroDeValidacao('Envie no máximo 500 fornecedores por lote.');
  }

  const existentesRes = await env.DB.prepare(
    `SELECT id, razao_social, nome_fantasia, cnpj, cnpj_digitos,
            email_principal, emails_extras, telefone, contato_nome,
            categorias, palavras_chave, cidade_uf, observacoes,
            ativo, texto_busca, criado_em, atualizado_em
       FROM fornecedores`,
  ).all<FornecedorRow>();

  const existentes = existentesRes.results ?? [];
  const porCnpj = new Map<string, FornecedorRow>();
  const porNome = new Map<string, FornecedorRow>();
  const porEmail = new Map<string, FornecedorRow>();

  for (const row of existentes) {
    if (row.cnpj_digitos) porCnpj.set(row.cnpj_digitos, row);
    porNome.set(normalizarTexto(row.razao_social), row);
    if (row.email_principal) porEmail.set(row.email_principal.toLowerCase(), row);
  }

  const statements: D1PreparedStatement[] = [];
  const avisos: string[] = [];
  let inseridos = 0;
  let atualizados = 0;
  let ignorados = 0;

  // Evita colisão de CNPJ dentro do mesmo lote
  const cnpjsNoLote = new Set<string>();

  for (let i = 0; i < itens.length; i++) {
    const bruto = itens[i] as DadosFornecedor | null;
    if (!bruto || typeof bruto !== 'object') {
      ignorados++;
      continue;
    }

    let novo: FornecedorNormalizado;
    try {
      novo = validarFornecedor(bruto as unknown as Record<string, unknown>, { estritoCnpj: false });
    } catch (e) {
      ignorados++;
      avisos.push(
        `Linha ${i + 1}: ${e instanceof Error ? e.message : 'registro inválido ignorado.'}`,
      );
      continue;
    }

    const existente =
      (novo.cnpj_digitos ? porCnpj.get(novo.cnpj_digitos) : undefined) ??
      porNome.get(normalizarTexto(novo.razao_social)) ??
      (novo.email_principal ? porEmail.get(novo.email_principal.toLowerCase()) : undefined);

    if (existente) {
      // Mescla e-mails, categorias e palavras-chave sem perder os antigos
      const emailsMesclados = extrairEmails(
        [
          existente.email_principal ?? '',
          existente.emails_extras ?? '',
          novo.email_principal ?? '',
          novo.emails_extras ?? '',
        ].join('; '),
      );
      const emailPrincipal = sobrescrever
        ? novo.email_principal ?? existente.email_principal
        : emailsMesclados[0] ?? existente.email_principal;
      const emailsExtrasLista = emailsMesclados.filter((e) => e !== emailPrincipal);
      const emailsExtras = emailsExtrasLista.length ? emailsExtrasLista.join('; ') : null;

      const cnpjDigitosFinal =
        existente.cnpj_digitos ??
        (novo.cnpj_digitos && !porCnpj.has(novo.cnpj_digitos) && !cnpjsNoLote.has(novo.cnpj_digitos)
          ? novo.cnpj_digitos
          : null);
      const cnpjFinal = cnpjDigitosFinal
        ? formatarCnpjCpf(cnpjDigitosFinal)
        : existente.cnpj ?? novo.cnpj;

      const mesclado = {
        razao_social: sobrescrever ? novo.razao_social : existente.razao_social,
        nome_fantasia: sobrescrever
          ? novo.nome_fantasia ?? existente.nome_fantasia
          : existente.nome_fantasia ?? novo.nome_fantasia,
        cnpj: cnpjFinal,
        cnpj_digitos: cnpjDigitosFinal,
        email_principal: emailPrincipal,
        emails_extras: emailsExtras,
        telefone: sobrescrever
          ? novo.telefone ?? existente.telefone
          : existente.telefone ?? novo.telefone,
        contato_nome: sobrescrever
          ? novo.contato_nome ?? existente.contato_nome
          : existente.contato_nome ?? novo.contato_nome,
        categorias: unirListasTexto(existente.categorias, novo.categorias),
        palavras_chave: unirListasTexto(existente.palavras_chave, novo.palavras_chave),
        cidade_uf: sobrescrever
          ? novo.cidade_uf ?? existente.cidade_uf
          : existente.cidade_uf ?? novo.cidade_uf,
        observacoes: sobrescrever
          ? novo.observacoes ?? existente.observacoes
          : existente.observacoes ?? novo.observacoes,
        ativo: existente.ativo,
      };
      const textoBusca = montarTextoBusca(mesclado);

      if (cnpjDigitosFinal) {
        cnpjsNoLote.add(cnpjDigitosFinal);
        porCnpj.set(cnpjDigitosFinal, { ...existente, ...mesclado, texto_busca: textoBusca });
      }

      statements.push(
        env.DB.prepare(
          `UPDATE fornecedores
              SET razao_social = ?, nome_fantasia = ?, cnpj = ?, cnpj_digitos = ?,
                  email_principal = ?, emails_extras = ?, telefone = ?, contato_nome = ?,
                  categorias = ?, palavras_chave = ?, cidade_uf = ?, observacoes = ?,
                  texto_busca = ?
            WHERE id = ?`,
        ).bind(
          mesclado.razao_social,
          mesclado.nome_fantasia,
          mesclado.cnpj,
          mesclado.cnpj_digitos,
          mesclado.email_principal,
          mesclado.emails_extras,
          mesclado.telefone,
          mesclado.contato_nome,
          mesclado.categorias,
          mesclado.palavras_chave,
          mesclado.cidade_uf,
          mesclado.observacoes,
          textoBusca,
          existente.id,
        ),
      );
      atualizados++;
    } else {
      let cnpjDigitosFinal = novo.cnpj_digitos;
      if (cnpjDigitosFinal && cnpjsNoLote.has(cnpjDigitosFinal)) {
        cnpjDigitosFinal = null;
      }
      if (cnpjDigitosFinal) cnpjsNoLote.add(cnpjDigitosFinal);

      statements.push(
        env.DB.prepare(
          `INSERT INTO fornecedores (
             razao_social, nome_fantasia, cnpj, cnpj_digitos,
             email_principal, emails_extras, telefone, contato_nome,
             categorias, palavras_chave, cidade_uf, observacoes,
             ativo, texto_busca
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          novo.razao_social,
          novo.nome_fantasia,
          novo.cnpj,
          cnpjDigitosFinal,
          novo.email_principal,
          novo.emails_extras,
          novo.telefone,
          novo.contato_nome,
          novo.categorias,
          novo.palavras_chave,
          novo.cidade_uf,
          novo.observacoes,
          novo.ativo,
          novo.texto_busca,
        ),
      );
      inseridos++;
    }
  }

  // Executa em lotes de 50 para ficar bem abaixo dos limites do Cloudflare D1
  const TAMANHO_LOTE = 50;
  for (let i = 0; i < statements.length; i += TAMANHO_LOTE) {
    const fatia = statements.slice(i, i + TAMANHO_LOTE);
    await env.DB.batch(fatia);
  }

  const resultado: ResultadoImportacaoFornecedores = {
    inseridos,
    atualizados,
    ignorados,
    total: itens.length,
    avisos: avisos.slice(0, 20),
  };
  return json(resultado);
}

// -----------------------------------------------------------------------------
// Roteador do módulo
// -----------------------------------------------------------------------------

export async function tratarFornecedores(
  request: Request,
  env: Env,
  partes: string[],
): Promise<Response> {
  const url = new URL(request.url);

  if (partes.length === 0) {
    if (request.method === 'GET') return await listarFornecedores(env, url.searchParams);
    if (request.method === 'POST') return await criarFornecedor(request, env);
    return erro('Método não permitido.', 405);
  }

  if (partes.length === 1 && partes[0] === 'importar') {
    if (request.method !== 'POST') return erro('Método não permitido.', 405);
    return await importarFornecedores(request, env);
  }

  if (partes.length === 1) {
    const id = Number(partes[0]);
    if (!Number.isInteger(id) || id <= 0) return erro('Identificador inválido.', 400);
    if (request.method === 'PUT') return await alterarFornecedor(request, env, id, false);
    if (request.method === 'PATCH') return await alterarFornecedor(request, env, id, true);
    if (request.method === 'DELETE') return await excluirFornecedor(env, id);
    return erro('Método não permitido.', 405);
  }

  return erro('Rota não encontrada.', 404);
}
