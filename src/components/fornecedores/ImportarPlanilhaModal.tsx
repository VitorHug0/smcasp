import { useMemo, useRef, useState } from 'react';
import { CheckCircle2, FileSpreadsheet, Upload } from 'lucide-react';
import { api, ErroDaApi } from '../../lib/api';
import {
  CATEGORIAS_FORNECEDOR_SUGERIDAS,
  type DadosFornecedor,
  type Fornecedor,
  type ResultadoImportacaoFornecedores,
} from '../../lib/types';
import { Botao } from '../ui/Botao';
import { AvisoErro } from '../ui/Estados';
import { Etiqueta } from '../ui/Etiqueta';
import { Modal } from '../ui/Modal';

interface Props {
  aberto: boolean;
  fornecedoresExistentes: Fornecedor[];
  categoriasExistentes: string[];
  aoFechar: () => void;
  aoImportar: () => void;
}

type CampoMapeavel =
  | 'razao_social'
  | 'nome_fantasia'
  | 'cnpj'
  | 'email'
  | 'telefone'
  | 'contato_nome'
  | 'categorias'
  | 'palavras_chave'
  | 'cidade_uf'
  | 'observacoes';

const CAMPOS_OPCOES: Array<{ chave: CampoMapeavel; rotulo: string; obrigatorio?: boolean }> = [
  { chave: 'razao_social', rotulo: 'Empresa / Razão Social', obrigatorio: true },
  { chave: 'email', rotulo: 'E-mail(s)' },
  { chave: 'cnpj', rotulo: 'CNPJ / CPF' },
  { chave: 'categorias', rotulo: 'Categoria / Ramo' },
  { chave: 'palavras_chave', rotulo: 'Itens / Produtos / Palavras-chave' },
  { chave: 'telefone', rotulo: 'Telefone / WhatsApp' },
  { chave: 'contato_nome', rotulo: 'Pessoa de contato' },
  { chave: 'nome_fantasia', rotulo: 'Nome Fantasia' },
  { chave: 'cidade_uf', rotulo: 'Cidade / UF' },
  { chave: 'observacoes', rotulo: 'Observações' },
];

const RE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i;

function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function extrairEmails(bruto: string): string[] {
  if (!bruto) return [];
  const vistos = new Set<string>();
  const saida: string[] = [];
  for (const parte of bruto.split(/[\s,;\/|]+/)) {
    const limpo = parte.trim().toLowerCase().replace(/^[<("']+|[>)"'.]+$/g, '');
    if (RE_EMAIL.test(limpo) && !vistos.has(limpo)) {
      vistos.add(limpo);
      saida.push(limpo);
    }
  }
  return saida;
}

function limparDigitos(valor: string): string {
  return valor.replace(/\D/g, '');
}

function detectarMapeamento(cabecalhos: string[]): Record<CampoMapeavel, string> {
  const mapa: Record<CampoMapeavel, string> = {
    razao_social: '',
    nome_fantasia: '',
    cnpj: '',
    email: '',
    telefone: '',
    contato_nome: '',
    categorias: '',
    palavras_chave: '',
    cidade_uf: '',
    observacoes: '',
  };

  const regras: Array<[CampoMapeavel, RegExp]> = [
    ['cnpj', /\b(cnpj|cpf|documento|doc)\b/],
    ['email', /\b(e-?mail|emails|correio|mail)\b/],
    ['telefone', /\b(telefone|fone|celular|whatsapp|whats|tel)\b/],
    ['nome_fantasia', /\b(fantasia|nome fantasia)\b/],
    ['razao_social', /\b(razao|empresa|fornecedor|nome|contratada)\b/],
    ['contato_nome', /\b(contato|vendedor|responsavel|representante|atendente)\b/],
    ['categorias', /\b(categoria|ramo|segmento|grupo|area|tipo|especialidade)\b/],
    ['palavras_chave', /\b(item|itens|produto|produtos|servico|servicos|objeto|descricao|palavra|material)\b/],
    ['cidade_uf', /\b(cidade|municipio|uf|estado|localidade)\b/],
    ['observacoes', /\b(obs|observa|nota|anotacao|comentario)\b/],
  ];

  for (const cabecalho of cabecalhos) {
    const norm = normalizar(cabecalho);
    for (const [campo, regex] of regras) {
      if (!mapa[campo] && regex.test(norm)) {
        mapa[campo] = cabecalho;
        break;
      }
    }
  }

  return mapa;
}

function unirTextos(a: string | null | undefined, b: string | null | undefined): string | null {
  const vistos = new Set<string>();
  const lista: string[] = [];
  for (const parte of [a ?? '', b ?? ''].join(', ').split(/[,;\n|/]+/)) {
    const limpo = parte.trim();
    if (!limpo) continue;
    const chave = normalizar(limpo);
    if (!vistos.has(chave)) {
      vistos.add(chave);
      lista.push(limpo);
    }
  }
  return lista.length ? lista.join(', ') : null;
}

interface LinhaPrevia {
  dados: DadosFornecedor;
  emails: string[];
  status: 'novo' | 'atualizar';
}

export function ImportarPlanilhaModal({
  aberto,
  fornecedoresExistentes,
  categoriasExistentes,
  aoFechar,
  aoImportar,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [nomeArquivo, setNomeArquivo] = useState('');
  const [abas, setAbas] = useState<string[]>([]);
  const [abaSelecionada, setAbaSelecionada] = useState('');
  const [planilhasPorAba, setPlanilhasPorAba] = useState<Record<string, Record<string, string>[]>>({});
  const [cabecalhosPorAba, setCabecalhosPorAba] = useState<Record<string, string[]>>({});

  const [mapeamento, setMapeamento] = useState<Record<CampoMapeavel, string>>({
    razao_social: '',
    nome_fantasia: '',
    cnpj: '',
    email: '',
    telefone: '',
    contato_nome: '',
    categorias: '',
    palavras_chave: '',
    cidade_uf: '',
    observacoes: '',
  });
  const [categoriaPadrao, setCategoriaPadrao] = useState('');
  const [sobrescrever, setSobrescrever] = useState(false);

  const [lendoArquivo, setLendoArquivo] = useState(false);
  const [importando, setImportando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [resultado, setResultado] = useState<ResultadoImportacaoFornecedores | null>(null);

  function limparEstado() {
    setNomeArquivo('');
    setAbas([]);
    setAbaSelecionada('');
    setPlanilhasPorAba({});
    setCabecalhosPorAba({});
    setCategoriaPadrao('');
    setSobrescrever(false);
    setErro(null);
    setResultado(null);
    if (inputRef.current) inputRef.current.value = '';
  }

  function fechar() {
    if (importando) return;
    limparEstado();
    aoFechar();
  }

  async function lerArquivo(arquivo: File) {
    setLendoArquivo(true);
    setErro(null);
    setResultado(null);
    try {
      const XLSX = await import('xlsx');
      const buffer = await arquivo.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array', raw: false });

      const dadosAbas: Record<string, Record<string, string>[]> = {};
      const cabsAbas: Record<string, string[]> = {};
      const nomesAbas: string[] = [];

      for (const nome of workbook.SheetNames) {
        const sheet = workbook.Sheets[nome];
        if (!sheet) continue;
        const linhas = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
          defval: '',
          raw: false,
        });
        if (linhas.length === 0) continue;

        const cabecalhos = Object.keys(linhas[0]).filter((c) => !c.startsWith('__EMPTY'));
        const colunasValidas = cabecalhos.length > 0 ? cabecalhos : Object.keys(linhas[0]);

        dadosAbas[nome] = linhas.map((l) => {
          const obj: Record<string, string> = {};
          for (const col of colunasValidas) {
            obj[col] = String(l[col] ?? '').trim();
          }
          return obj;
        });
        cabsAbas[nome] = colunasValidas;
        nomesAbas.push(nome);
      }

      if (nomesAbas.length === 0) {
        setErro('A planilha selecionada está vazia ou não possui colunas reconhecíveis.');
        return;
      }

      const primeira = nomesAbas[0];
      setNomeArquivo(arquivo.name);
      setAbas(nomesAbas);
      setAbaSelecionada(primeira);
      setPlanilhasPorAba(dadosAbas);
      setCabecalhosPorAba(cabsAbas);
      setMapeamento(detectarMapeamento(cabsAbas[primeira]));
    } catch {
      setErro('Não foi possível ler o arquivo. Verifique se é um arquivo Excel (.xlsx, .xls) ou CSV válido.');
    } finally {
      setLendoArquivo(false);
    }
  }

  function trocarAba(novaAba: string) {
    setAbaSelecionada(novaAba);
    setMapeamento(detectarMapeamento(cabecalhosPorAba[novaAba] ?? []));
  }

  const cabecalhosAtuais = cabecalhosPorAba[abaSelecionada] ?? [];
  const linhasAtuais = planilhasPorAba[abaSelecionada] ?? [];

  // Agrupa e deduplica as linhas da planilha por CNPJ ou Razão Social
  const previa = useMemo<LinhaPrevia[]>(() => {
    if (!linhasAtuais.length || !mapeamento.razao_social) return [];

    const existentesCnpj = new Set(
      fornecedoresExistentes.map((f) => f.cnpj_digitos).filter(Boolean) as string[],
    );
    const existentesNome = new Set(fornecedoresExistentes.map((f) => normalizar(f.razao_social)));
    const existentesEmail = new Set(
      fornecedoresExistentes
        .map((f) => f.email_principal?.toLowerCase())
        .filter(Boolean) as string[],
    );

    const agrupado = new Map<string, { dados: DadosFornecedor; emails: string[] }>();

    for (const linha of linhasAtuais) {
      const razao = (linha[mapeamento.razao_social] ?? '').trim();
      const emailBruto = mapeamento.email ? linha[mapeamento.email] ?? '' : '';
      const emailsLinha = extrairEmails(emailBruto);

      // Se a linha não tem nome mas tem e-mail, ignora (precisa de empresa)
      if (!razao) continue;

      const cnpjBruto = mapeamento.cnpj ? (linha[mapeamento.cnpj] ?? '').trim() : '';
      const digitos = limparDigitos(cnpjBruto);
      const cnpjDig = digitos.length === 11 || digitos.length === 14 ? digitos : '';
      const chave = cnpjDig ? `cnpj:${cnpjDig}` : `nome:${normalizar(razao)}`;

      const catLinha = unirTextos(
        mapeamento.categorias ? linha[mapeamento.categorias] : null,
        categoriaPadrao.trim() || null,
      );
      const palavrasLinha = mapeamento.palavras_chave ? linha[mapeamento.palavras_chave] || null : null;
      const telefoneLinha = mapeamento.telefone ? linha[mapeamento.telefone] || null : null;
      const contatoLinha = mapeamento.contato_nome ? linha[mapeamento.contato_nome] || null : null;
      const fantasiaLinha = mapeamento.nome_fantasia ? linha[mapeamento.nome_fantasia] || null : null;
      const cidadeLinha = mapeamento.cidade_uf ? linha[mapeamento.cidade_uf] || null : null;
      const obsLinha = mapeamento.observacoes ? linha[mapeamento.observacoes] || null : null;

      const existenteNoLote = agrupado.get(chave);
      if (existenteNoLote) {
        for (const em of emailsLinha) {
          if (!existenteNoLote.emails.includes(em)) existenteNoLote.emails.push(em);
        }
        existenteNoLote.dados.email_principal = existenteNoLote.emails[0] ?? null;
        existenteNoLote.dados.emails_extras =
          existenteNoLote.emails.length > 1 ? existenteNoLote.emails.slice(1).join('; ') : null;
        existenteNoLote.dados.categorias = unirTextos(existenteNoLote.dados.categorias, catLinha);
        existenteNoLote.dados.palavras_chave = unirTextos(
          existenteNoLote.dados.palavras_chave,
          palavrasLinha,
        );
        existenteNoLote.dados.telefone = existenteNoLote.dados.telefone || telefoneLinha;
        existenteNoLote.dados.contato_nome = existenteNoLote.dados.contato_nome || contatoLinha;
        existenteNoLote.dados.nome_fantasia = existenteNoLote.dados.nome_fantasia || fantasiaLinha;
        existenteNoLote.dados.cidade_uf = existenteNoLote.dados.cidade_uf || cidadeLinha;
        existenteNoLote.dados.observacoes = existenteNoLote.dados.observacoes || obsLinha;
      } else {
        agrupado.set(chave, {
          emails: [...emailsLinha],
          dados: {
            razao_social: razao,
            nome_fantasia: fantasiaLinha,
            cnpj: cnpjBruto || null,
            email_principal: emailsLinha[0] ?? null,
            emails_extras: emailsLinha.length > 1 ? emailsLinha.slice(1).join('; ') : null,
            telefone: telefoneLinha,
            contato_nome: contatoLinha,
            categorias: catLinha,
            palavras_chave: palavrasLinha,
            cidade_uf: cidadeLinha,
            observacoes: obsLinha,
            ativo: true,
          },
        });
      }
    }

    return [...agrupado.values()].map(({ dados, emails }) => {
      const dig = limparDigitos(dados.cnpj ?? '');
      const jaExiste =
        (dig && existentesCnpj.has(dig)) ||
        existentesNome.has(normalizar(dados.razao_social)) ||
        (dados.email_principal ? existentesEmail.has(dados.email_principal.toLowerCase()) : false);
      return {
        dados,
        emails,
        status: jaExiste ? 'atualizar' : 'novo',
      };
    });
  }, [linhasAtuais, mapeamento, categoriaPadrao, fornecedoresExistentes]);

  const resumo = useMemo(() => {
    let novos = 0;
    let atualizar = 0;
    let totalEmails = 0;
    for (const item of previa) {
      if (item.status === 'novo') novos++;
      else atualizar++;
      totalEmails += item.emails.length;
    }
    return { novos, atualizar, totalEmails };
  }, [previa]);

  async function confirmarImportacao() {
    if (previa.length === 0) return;
    setImportando(true);
    setErro(null);
    try {
      const acumulado: ResultadoImportacaoFornecedores = {
        inseridos: 0,
        atualizados: 0,
        ignorados: 0,
        total: 0,
        avisos: [],
      };
      const TAMANHO_CHUNK = 300;
      for (let i = 0; i < previa.length; i += TAMANHO_CHUNK) {
        const lote = previa.slice(i, i + TAMANHO_CHUNK).map((p) => p.dados);
        const r = await api.fornecedores.importar(lote, sobrescrever);
        acumulado.inseridos += r.inseridos;
        acumulado.atualizados += r.atualizados;
        acumulado.ignorados += r.ignorados;
        acumulado.total += r.total;
        acumulado.avisos.push(...r.avisos);
      }
      setResultado(acumulado);
      aoImportar();
    } catch (err) {
      setErro(
        err instanceof ErroDaApi
          ? err.message
          : 'Não foi possível concluir a importação dos fornecedores.',
      );
    } finally {
      setImportando(false);
    }
  }

  const sugestoesCategoria = Array.from(
    new Set([...categoriasExistentes, ...CATEGORIAS_FORNECEDOR_SUGERIDAS]),
  ).sort((a, b) => a.localeCompare(b, 'pt-BR'));

  return (
    <Modal
      aberto={aberto}
      titulo="Importar fornecedores do Excel (.xlsx)"
      descricao="A planilha é lida no seu navegador. Múltiplos e-mails por célula e linhas repetidas do mesmo fornecedor são agrupados automaticamente."
      largura="grande"
      aoFechar={fechar}
      rodape={
        resultado ? (
          <Botao aparencia="primario" onClick={fechar}>
            Concluir
          </Botao>
        ) : (
          <>
            <Botao aparencia="neutro" onClick={fechar} disabled={importando}>
              Cancelar
            </Botao>
            <Botao
              aparencia="primario"
              onClick={confirmarImportacao}
              disabled={previa.length === 0 || lendoArquivo}
              carregando={importando}
            >
              Importar {previa.length > 0 ? `${previa.length} fornecedor${previa.length > 1 ? 'es' : ''}` : ''}
            </Botao>
          </>
        )
      }
    >
      <div className="space-y-5">
        {erro && <AvisoErro mensagem={erro} />}

        {resultado ? (
          <div className="space-y-4 rounded-xl border border-emerald-200 bg-emerald-50 p-5">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 size-6 shrink-0 text-emerald-600" />
              <div>
                <h3 className="text-base font-bold text-emerald-900">Importação concluída!</h3>
                <p className="mt-1 text-sm text-emerald-800">
                  <strong>{resultado.inseridos}</strong> novo(s) cadastrado(s),{' '}
                  <strong>{resultado.atualizados}</strong> atualizado(s)/mesclado(s)
                  {resultado.ignorados > 0 ? ` e ${resultado.ignorados} ignorado(s)` : ''}.
                </p>
              </div>
            </div>
            {resultado.avisos.length > 0 && (
              <ul className="list-disc space-y-1 pl-5 text-xs text-amber-800">
                {resultado.avisos.map((av, idx) => (
                  <li key={idx}>{av}</li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <>
            {/* Passo 1: Selecionar arquivo */}
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5 text-center">
              <input
                ref={inputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => {
                  const arq = e.target.files?.[0];
                  if (arq) void lerArquivo(arq);
                }}
              />
              <FileSpreadsheet className="mx-auto size-9 text-marca-600" />
              <p className="mt-2 text-sm font-semibold text-slate-800">
                {nomeArquivo ? nomeArquivo : 'Selecione uma planilha Excel (.xlsx, .xls ou .csv)'}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {nomeArquivo
                  ? `${linhasAtuais.length} linha(s) encontrada(s) na aba "${abaSelecionada}"`
                  : 'Você poderá conferir e ajustar o mapeamento das colunas antes de salvar.'}
              </p>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                <Botao
                  aparencia="neutro"
                  icone={<Upload className="size-4" />}
                  carregando={lendoArquivo}
                  onClick={() => inputRef.current?.click()}
                >
                  {nomeArquivo ? 'Escolher outro arquivo' : 'Selecionar planilha'}
                </Botao>
                {abas.length > 1 && (
                  <select
                    value={abaSelecionada}
                    onChange={(e) => trocarAba(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700"
                  >
                    {abas.map((aba) => (
                      <option key={aba} value={aba}>
                        Aba: {aba}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            {/* Passo 2: Mapeamento de colunas */}
            {cabecalhosAtuais.length > 0 && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-slate-800">
                    1. Conferir colunas da planilha
                  </h3>
                  <p className="text-xs text-slate-500">
                    Detectamos automaticamente as colunas prováveis. Ajuste se necessário.
                  </p>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  {CAMPOS_OPCOES.map((campo) => (
                    <label key={campo.chave} className="block text-xs">
                      <span className="mb-1 block font-semibold text-slate-700">
                        {campo.rotulo}
                        {campo.obrigatorio && <span className="ml-1 text-red-600">*</span>}
                      </span>
                      <select
                        value={mapeamento[campo.chave]}
                        onChange={(e) =>
                          setMapeamento((m) => ({ ...m, [campo.chave]: e.target.value }))
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
                      >
                        <option value="">— Não importar —</option>
                        {cabecalhosAtuais.map((cab) => (
                          <option key={cab} value={cab}>
                            {cab}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>

                <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 sm:grid-cols-2">
                  <label className="block text-xs">
                    <span className="mb-1 block font-semibold text-slate-700">
                      Categoria padrão para este lote (opcional)
                    </span>
                    <input
                      type="text"
                      list="lista-cat-importacao"
                      value={categoriaPadrao}
                      onChange={(e) => setCategoriaPadrao(e.target.value)}
                      placeholder="Ex.: Monitoramento, Informática / TI"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
                    />
                    <datalist id="lista-cat-importacao">
                      {sugestoesCategoria.map((c) => (
                        <option key={c} value={c} />
                      ))}
                    </datalist>
                  </label>

                  <div className="flex items-center pt-4">
                    <label className="inline-flex cursor-pointer items-start gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={sobrescrever}
                        onChange={(e) => setSobrescrever(e.target.checked)}
                        className="mt-0.5 size-4 rounded border-slate-300 text-marca-600"
                      />
                      <span>
                        <strong>Sobrescrever</strong> campos de fornecedores já cadastrados
                        <span className="block text-slate-500">
                          Desmarcado: apenas mescla e-mails/itens e preenche campos vazios.
                        </span>
                      </span>
                    </label>
                  </div>
                </div>

                {/* Passo 3: Prévia */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-800">
                      2. Prévia dos fornecedores extraídos
                    </h3>
                    <div className="flex flex-wrap gap-1.5">
                      <Etiqueta tom="verde">{resumo.novos} novo(s)</Etiqueta>
                      <Etiqueta tom="azul">{resumo.atualizar} atualização(ões)</Etiqueta>
                      <Etiqueta tom="cinza">{resumo.totalEmails} e-mail(s) válidos</Etiqueta>
                    </div>
                  </div>

                  {previa.length === 0 ? (
                    <p className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
                      Selecione a coluna <strong>Empresa / Razão Social</strong> para visualizar a prévia.
                    </p>
                  ) : (
                    <div className="max-h-60 overflow-auto rounded-lg border border-slate-200">
                      <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                        <thead className="sticky top-0 bg-slate-50 text-slate-600">
                          <tr>
                            <th className="px-3 py-2 font-semibold">Situação</th>
                            <th className="px-3 py-2 font-semibold">Empresa</th>
                            <th className="px-3 py-2 font-semibold">E-mails extraídos</th>
                            <th className="px-3 py-2 font-semibold">Categoria / Itens</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 bg-white">
                          {previa.slice(0, 50).map((item, idx) => (
                            <tr key={idx}>
                              <td className="px-3 py-2">
                                <Etiqueta tom={item.status === 'novo' ? 'verde' : 'azul'}>
                                  {item.status === 'novo' ? 'Novo' : 'Mesclar'}
                                </Etiqueta>
                              </td>
                              <td className="px-3 py-2">
                                <div className="font-semibold text-slate-800">
                                  {item.dados.razao_social}
                                </div>
                                {item.dados.cnpj && (
                                  <div className="text-[11px] text-slate-500">{item.dados.cnpj}</div>
                                )}
                              </td>
                              <td className="px-3 py-2 text-slate-700">
                                {item.emails.length > 0 ? (
                                  item.emails.join('; ')
                                ) : (
                                  <span className="text-slate-400">Sem e-mail</span>
                                )}
                              </td>
                              <td className="px-3 py-2 text-slate-600">
                                {[item.dados.categorias, item.dados.palavras_chave]
                                  .filter(Boolean)
                                  .join(' · ') || '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {previa.length > 50 && (
                        <div className="border-t border-slate-100 bg-slate-50 px-3 py-1.5 text-center text-[11px] text-slate-500">
                          Exibindo os primeiros 50 de {previa.length} fornecedores. Todos serão importados.
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
