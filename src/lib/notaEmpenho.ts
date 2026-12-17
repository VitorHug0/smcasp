import type { CompraItem } from './types';

export interface NotaEmpenhoExtraida {
  numero_empenho: string;
  numero_processo: string;
  data_compra: string;
  fornecedor_nome: string;
  fornecedor_documento: string;
  valor_total: number;
  itens: CompraItem[];
  avisos: string[];
  texto: string;
}

const MAX_PDF = 5 * 1024 * 1024;
const decoderLatin1 = new TextDecoder('latin1');

function desescaparPdf(valor: string): string {
  return valor
    .replace(/\\([nrtbf()\\])/g, (_, c: string) => ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' }[c] ?? c))
    .replace(/\\([0-7]{1,3})/g, (_, octal: string) => String.fromCharCode(parseInt(octal, 8)))
    .replace(/\\\r?\n/g, '');
}

function stringsDeOperadores(conteudo: string): string[] {
  const saida: string[] = [];
  const re = /(\((?:\\.|[^\\)])*\)|<([0-9A-Fa-f\s]+)>)(?=\s*(?:Tj|'|"))/g;
  let encontro: RegExpExecArray | null;
  while ((encontro = re.exec(conteudo))) {
    if (encontro[1].startsWith('(')) saida.push(desescaparPdf(encontro[1].slice(1, -1)));
    else {
      const hex = (encontro[2] ?? '').replace(/\s/g, '');
      const bytes = new Uint8Array(Math.floor(hex.length / 2));
      for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
      const utf16 = bytes.length > 2 && bytes[0] === 0xfe && bytes[1] === 0xff;
      saida.push(new TextDecoder(utf16 ? 'utf-16be' : 'latin1').decode(utf16 ? bytes.slice(2) : bytes));
    }
  }
  const arrays = conteudo.matchAll(/\[((?:.|\r|\n)*?)\]\s*TJ/g);
  for (const array of arrays) {
    const partes = [...array[1].matchAll(/\((?:\\.|[^\\)])*\)/g)]
      .map((p) => desescaparPdf(p[0].slice(1, -1)));
    if (partes.length) saida.push(partes.join(''));
  }
  return saida.filter((s) => s.trim());
}

/**
 * Reordena os blocos de texto pela posição em que aparecem na página. Algumas
 * notas da Prefeitura gravam os campos no stream fora da ordem visual; sem as
 * coordenadas, o número do empenho pode aparecer depois da data e os valores
 * dos itens antes de sua descrição.
 */
function textosDeOperadores(conteudo: string): string[] {
  const blocos = [...conteudo.matchAll(/BT([\s\S]*?)ET/g)];
  if (!blocos.length) return stringsDeOperadores(conteudo);

  const posicionados = blocos.flatMap((encontro, ordem) => {
    const bloco = encontro[1];
    const textos = stringsDeOperadores(bloco);
    if (!textos.length) return [];

    const deslocamentos = [...bloco.matchAll(/(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+Td\b/g)];
    const matrizes = [...bloco.matchAll(
      /-?\d+(?:\.\d+)?\s+-?\d+(?:\.\d+)?\s+-?\d+(?:\.\d+)?\s+-?\d+(?:\.\d+)?\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+Tm\b/g,
    )];
    const posicao = deslocamentos.at(-1) ?? matrizes.at(-1);
    const x = posicao ? Number(posicao[1]) : 0;
    const y = posicao ? Number(posicao[2]) : -ordem;
    return textos.map((texto) => ({ texto, x, y, ordem }));
  });

  posicionados.sort((a, b) => {
    if (Math.abs(a.y - b.y) <= 1) return a.x === b.x ? a.ordem - b.ordem : a.x - b.x;
    return b.y - a.y;
  });
  return posicionados.map((item) => item.texto);
}

async function inflar(bytes: Uint8Array): Promise<string | null> {
  try {
    const copia = Uint8Array.from(bytes).buffer;
    const fluxo = new Blob([copia]).stream().pipeThrough(new DecompressionStream('deflate'));
    return decoderLatin1.decode(await new Response(fluxo).arrayBuffer());
  } catch {
    return null;
  }
}

/**
 * Extrator deliberadamente pequeno para PDFs com texto nativo. Ele lê os
 * operadores de texto de streams simples/Flate e não renderiza páginas.
 * OCR e PDFs com fontes mapeadas de modo proprietário ficam para uma futura
 * estratégia que implemente a mesma interface.
 */
export async function extrairTextoPdf(arquivo: File): Promise<{ texto: string; hash: string }> {
  if (arquivo.size === 0 || arquivo.size > MAX_PDF) {
    throw new Error('O PDF deve ter no máximo 5 MB.');
  }
  if (arquivo.type && arquivo.type !== 'application/pdf') {
    throw new Error('Selecione um arquivo PDF válido.');
  }
  const buffer = await arquivo.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (decoderLatin1.decode(bytes.slice(0, 5)) !== '%PDF-') {
    throw new Error('O arquivo não possui uma assinatura PDF válida.');
  }

  const bruto = decoderLatin1.decode(bytes);
  const partes: string[] = [...textosDeOperadores(bruto)];
  const marcador = /stream\r?\n/g;
  let encontro: RegExpExecArray | null;
  while ((encontro = marcador.exec(bruto))) {
    const fim = bruto.indexOf('endstream', encontro.index + encontro[0].length);
    if (fim < 0) break;
    const cabecalho = bruto.slice(Math.max(0, encontro.index - 300), encontro.index);
    if (/\/FlateDecode/.test(cabecalho)) {
      let inicio = encontro.index + encontro[0].length;
      let final = fim;
      if (bytes[final - 1] === 10) final--;
      if (bytes[final - 1] === 13) final--;
      const descompactado = await inflar(bytes.slice(inicio, final));
      if (descompactado) partes.push(...textosDeOperadores(descompactado));
    }
    marcador.lastIndex = fim + 9;
  }

  const texto = partes.join('\n').replace(/\u0000/g, '').replace(/[ \t]+/g, ' ').trim();
  if (!texto) {
    throw new Error('Não foi possível extrair texto nativo deste PDF. Preencha os dados manualmente ou use outro arquivo.');
  }
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { texto, hash };
}

function valorBR(valor: string | undefined): number {
  if (!valor) return 0;
  const limpo = valor.replace(/R\$\s*/i, '').replace(/\./g, '').replace(',', '.').replace(/[^\d.-]/g, '');
  const numero = Number(limpo);
  return Number.isFinite(numero) ? Math.round(numero * 100) / 100 : 0;
}

function dataISO(valor: string | undefined): string {
  const m = valor?.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
}

function capturar(texto: string, rotulo: string, fim: string): string {
  const m = texto.match(new RegExp(`${rotulo}\\s*[:.-]?\\s*([\\s\\S]*?)(?=${fim}|$)`, 'i'));
  return (m?.[1] ?? '').replace(/\s+/g, ' ').trim();
}

function trechoEntre(texto: string, inicio: RegExp, fim: RegExp): string {
  const comeco = texto.search(inicio);
  if (comeco < 0) return '';
  const restante = texto.slice(comeco);
  const terminoRelativo = restante.search(fim);
  return terminoRelativo > 0 ? restante.slice(0, terminoRelativo) : restante;
}

function itensDaTabela(texto: string): CompraItem[] {
  const secao = trechoEntre(
    texto,
    /Especifica[^\n]*es/i,
    /Valor\s+Empenho|Hist.rico\s+do\s+Empenho|Fonte:/i,
  );
  if (!secao) return [];

  const linhas = secao.split('\n').map((linha) => linha.trim()).filter(Boolean);
  const fimCabecalho = linhas.findIndex((linha) => /^Valor\s+Total$/i.test(linha));
  if (fimCabecalho < 0) return [];

  const dados = linhas.slice(fimCabecalho + 1);
  const itens: CompraItem[] = [];
  let i = 0;
  const iniciaItem = (indice: number) =>
    /^\d+$/.test(dados[indice] ?? '') && /^\d{3,}$/.test(dados[indice + 1] ?? '');

  while (i < dados.length) {
    if (/^Total\s*:?$/i.test(dados[i])) break;
    if (!iniciaItem(i)) {
      i++;
      continue;
    }

    const codigo = dados[i + 1];
    const inicioDescricao = i + 2;
    let unidadeIndice = inicioDescricao;
    while (unidadeIndice < dados.length) {
      const unidade = dados[unidadeIndice];
      const quantidade = dados[unidadeIndice + 1] ?? '';
      const unitario = dados[unidadeIndice + 2] ?? '';
      const total = dados[unidadeIndice + 3] ?? '';
      if (
        /^[A-Z]{1,8}$/i.test(unidade) &&
        /^\d+(?:[.,]\d+)?$/.test(quantidade) &&
        /^\d[\d.]*,\d{2,4}$/.test(unitario) &&
        /^\d[\d.]*,\d{2}$/.test(total)
      ) break;
      unidadeIndice++;
    }
    if (unidadeIndice >= dados.length - 3) {
      i++;
      continue;
    }

    const descricao = dados.slice(inicioDescricao, unidadeIndice);
    const unidade = dados[unidadeIndice];
    const quantidade = valorBR(dados[unidadeIndice + 1]);
    const valorUnitario = valorBR(dados[unidadeIndice + 2]);
    const valorTotal = valorBR(dados[unidadeIndice + 3]);
    i = unidadeIndice + 4;

    // Neste modelo a continuação da descrição é impressa abaixo dos valores,
    // antes da próxima linha numerada da tabela.
    while (i < dados.length && !iniciaItem(i) && !/^Total\s*:?$/i.test(dados[i])) {
      descricao.push(dados[i]);
      i++;
    }

    itens.push({
      codigo,
      descricao: descricao.join(' ').replace(/\s+/g, ' ').trim(),
      unidade,
      quantidade,
      valor_unitario: valorUnitario,
      valor_total: valorTotal || Math.round(quantidade * valorUnitario * 100) / 100,
    });
  }
  return itens;
}

/** Interpreta o texto sem inventar campos ausentes. */
export function interpretarNotaEmpenho(textoOriginal: string): NotaEmpenhoExtraida {
  const texto = textoOriginal.replace(/\r/g, '\n').replace(/\n{2,}/g, '\n');
  const rotulosGerais = 'N[ºo°.]?\\s*(?:do\\s+)?Processo|Data|Fornecedor|Credor|CNPJ|CPF|ITEM\\s*\\d+|TOTAL';
  const dadosEmpenho = trechoEntre(texto, /Dados\s+do\s+Empenho/i, /Dados\s+do\s+Or.amento/i);
  const dadosCredor = trechoEntre(texto, /Dados\s+do\s+Credor/i, /Especifica[^\n]*es/i);
  const numeroEmpenho = (
    dadosEmpenho.match(/\bE\d+\/\d{4}\b/i)?.[0] ??
    texto.match(/\bE\d+\/\d{4}\b/i)?.[0] ??
    capturar(texto, 'N[ºo°.]?\\s*(?:do\\s+)?Empenho', rotulosGerais).split(' ')[0] ??
    ''
  );
  const numeroProcesso = (
    dadosEmpenho.match(/\bPMC\.\d{4}\.\d{8}-\d{2}\b/i)?.[0] ??
    texto.match(/\bPMC\.\d{4}\.\d{8}-\d{2}\b/i)?.[0] ??
    capturar(texto, 'N[ºo°.]?\\s*(?:do\\s+)?Processo(?:\\s+de\\s+Compra)?', 'Data|Fornecedor|Credor|CNPJ|CPF|ITEM\\s*\\d+|TOTAL').split(' ')[0] ??
    ''
  );
  const data = dataISO(
    dadosEmpenho.match(/\b\d{2}\/\d{2}\/\d{4}\b/)?.[0] ??
    texto.match(/\b\d{2}\/\d{2}\/\d{4}\b/)?.[0],
  );
  const fornecedor = (
    dadosCredor.match(/Nome:\s*\n?\s*([^\n]+)/i)?.[1]?.trim() ??
    capturar(texto, '(?:Fornecedor|Credor)', 'CNPJ|CPF|ITEM\\s*\\d+|TOTAL')
  );
  const documento = (
    dadosCredor.match(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/)?.[0] ??
    dadosCredor.match(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/)?.[0] ??
    ''
  );

  const blocos = [...texto.matchAll(/ITEM\s*\d+([\s\S]*?)(?=ITEM\s*\d+|\n\s*TOTAL\s*:|$)/gi)];
  const itensRotulados = blocos.map((m): CompraItem => {
    const bloco = m[1];
    const codigo = capturar(bloco, 'C[oó]digo', 'Descri[cç][aã]o|Unidade|Quantidade|Valor\\s+unit[aá]rio|Valor\\s+total');
    const descricao = capturar(bloco, 'Descri[cç][aã]o', 'Unidade|Quantidade|Valor\\s+unit[aá]rio|Valor\\s+total');
    const unidade = capturar(bloco, 'Unidade', 'Quantidade|Valor\\s+unit[aá]rio|Valor\\s+total');
    const quantidade = valorBR(capturar(bloco, 'Quantidade', 'Valor\\s+unit[aá]rio|Valor\\s+total'));
    const unitario = valorBR(capturar(bloco, 'Valor\\s+unit[aá]rio', 'Valor\\s+total'));
    const totalInformado = valorBR(capturar(bloco, 'Valor\\s+total', '$'));
    return {
      codigo: codigo || null,
      descricao,
      unidade: unidade || null,
      quantidade,
      valor_unitario: unitario,
      valor_total: totalInformado || Math.round(quantidade * unitario * 100) / 100,
    };
  }).filter((item) => item.descricao || item.codigo);
  const itens = itensRotulados.length ? itensRotulados : itensDaTabela(texto);

  const totalDocumento = valorBR(texto.match(/(?:^|\n)\s*TOTAL\s*:\s*(?:R\$\s*)?([\d.]+,\d{2})/i)?.[1]);
  const totalItens = Math.round(itens.reduce((s, i) => s + i.valor_total, 0) * 100) / 100;
  const avisos: string[] = [];
  if (!numeroEmpenho) avisos.push('Nº do Empenho');
  if (!numeroProcesso) avisos.push('Nº do Processo');
  if (!data) avisos.push('Data');
  if (!fornecedor) avisos.push('Fornecedor');
  if (!itens.length) avisos.push('Itens');
  if (totalDocumento && totalItens && Math.abs(totalDocumento - totalItens) > 0.01) {
    avisos.push('O total identificado não confere com a soma dos itens');
  }
  return {
    numero_empenho: numeroEmpenho,
    numero_processo: numeroProcesso,
    data_compra: data,
    fornecedor_nome: fornecedor,
    fornecedor_documento: documento,
    itens,
    valor_total: totalDocumento || totalItens,
    avisos,
    texto,
  };
}

function dividirBlocosNotaEmpenho(textoOriginal: string): string[] {
  const texto = textoOriginal.replace(/\r/g, '\n').replace(/\n{2,}/g, '\n').trim();
  if (!texto) return [];

  // Cada Nota de Empenho do SIM/AVMB inicia uma seção "Dados do Empenho".
  const marcadoresDados = [...texto.matchAll(/(?:^|\n)\s*Dados\s+do\s+Empenho\b/gi)];
  if (marcadoresDados.length >= 2) {
    return marcadoresDados
      .map((m, idx) => {
        const inicio = m.index ?? 0;
        const fim = marcadoresDados[idx + 1]?.index ?? texto.length;
        return texto.slice(inicio, fim).trim();
      })
      .filter(Boolean);
  }

  // Fallback para PDFs agrupados que repitam o título "NOTA DE EMPENHO".
  const marcadoresTitulo = [...texto.matchAll(/(?:^|\n)\s*NOTA\s+DE\s+EMPENHO\b/gi)];
  if (marcadoresTitulo.length >= 2) {
    return marcadoresTitulo
      .map((m, idx) => {
        const inicio = m.index ?? 0;
        const fim = marcadoresTitulo[idx + 1]?.index ?? texto.length;
        return texto.slice(inicio, fim).trim();
      })
      .filter(Boolean);
  }

  return [texto];
}

/**
 * Interpreta um texto que pode conter uma ou várias Notas de Empenho agrupadas
 * no mesmo PDF, devolvendo cada empenho separado.
 */
export function interpretarNotasEmpenho(textoOriginal: string): NotaEmpenhoExtraida[] {
  const blocos = dividirBlocosNotaEmpenho(textoOriginal);
  if (!blocos.length) return [interpretarNotaEmpenho(textoOriginal)];

  const notas = blocos.map((bloco) => interpretarNotaEmpenho(bloco));
  if (notas.length <= 1) return notas;

  const validas = notas.filter(
    (nota) => Boolean(nota.numero_empenho || nota.itens.length > 0 || nota.valor_total > 0),
  );
  return validas.length ? validas : notas;
}

export async function processarNotasEmpenho(arquivo: File): Promise<{
  notas: NotaEmpenhoExtraida[];
  hash: string;
  nome: string;
}> {
  const { texto, hash } = await extrairTextoPdf(arquivo);
  return { notas: interpretarNotasEmpenho(texto), hash, nome: arquivo.name };
}

export async function processarNotaEmpenho(arquivo: File) {
  const { notas, hash } = await processarNotasEmpenho(arquivo);
  return { dados: notas[0], hash };
}
