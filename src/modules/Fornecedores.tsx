import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Check,
  Copy,
  Edit3,
  FileSpreadsheet,
  History,
  Mail,
  MessageCircle,
  Phone,
  Plus,
  Power,
  Search,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { api, ErroDaApi } from '../lib/api';
import { usePodeEditar } from '../lib/permissoes';
import type { Fornecedor, FornecedorHistorico } from '../lib/types';
import { BotaoCopiar } from '../components/BotaoCopiar';
import { Botao } from '../components/ui/Botao';
import { AvisoErro, Carregando, Falha, Vazio } from '../components/ui/Estados';
import { Etiqueta } from '../components/ui/Etiqueta';
import {
  FormularioFornecedorModal,
  type PrePreenchimentoFornecedor,
} from '../components/fornecedores/FormularioFornecedorModal';
import { ImportarPlanilhaModal } from '../components/fornecedores/ImportarPlanilhaModal';

function emailsDoFornecedor(f: Fornecedor): string[] {
  const todos: string[] = [];
  const vistos = new Set<string>();
  const bruto = [f.email_principal ?? '', f.emails_extras ?? ''].join('; ');
  for (const parte of bruto.split(/[;,\s]+/)) {
    const limpo = parte.trim().toLowerCase();
    if (limpo && limpo.includes('@') && !vistos.has(limpo)) {
      vistos.add(limpo);
      todos.push(limpo);
    }
  }
  return todos;
}

function linkWhatsApp(telefone: string | null): string | null {
  if (!telefone) return null;
  const digitos = telefone.replace(/\D/g, '');
  if (digitos.length < 10) return null;
  const comDdi = digitos.startsWith('55') ? digitos : `55${digitos}`;
  return `https://wa.me/${comDdi}`;
}

async function copiarTexto(texto: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(texto);
      return true;
    }
  } catch {
    /* cai para o método alternativo */
  }
  try {
    const caixa = document.createElement('textarea');
    caixa.value = texto;
    caixa.setAttribute('readonly', '');
    caixa.style.position = 'fixed';
    caixa.style.opacity = '0';
    document.body.appendChild(caixa);
    caixa.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(caixa);
    return ok;
  } catch {
    return false;
  }
}

export function Fornecedores() {
  const podeEditar = usePodeEditar();

  const [buscaDigitada, setBuscaDigitada] = useState('');
  const [buscaAplicada, setBuscaAplicada] = useState('');
  const [categoriaSelecionada, setCategoriaSelecionada] = useState('');
  const [incluirInativos, setIncluirInativos] = useState(false);

  const [fornecedores, setFornecedores] = useState<Fornecedor[]>([]);
  const [categorias, setCategorias] = useState<string[]>([]);
  const [historico, setHistorico] = useState<FornecedorHistorico[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [erroAcao, setErroAcao] = useState<string | null>(null);

  // Seleção de fornecedores para pesquisa de preços (CCO)
  const [selecionados, setSelecionados] = useState<Set<number>>(new Set());
  const [mostrarPreviaEmails, setMostrarPreviaEmails] = useState(false);
  const [feedbackCopia, setFeedbackCopia] = useState<'outlook' | 'gmail' | null>(null);
  const timerCopia = useRef<number | undefined>(undefined);

  // Modais
  const [modalFormAberto, setModalFormAberto] = useState(false);
  const [editando, setEditando] = useState<Fornecedor | null>(null);
  const [prePreencher, setPrePreencher] = useState<PrePreenchimentoFornecedor | null>(null);
  const [modalImportarAberto, setModalImportarAberto] = useState(false);

  // Debounce leve na busca
  useEffect(() => {
    const t = window.setTimeout(() => setBuscaAplicada(buscaDigitada.trim()), 250);
    return () => window.clearTimeout(t);
  }, [buscaDigitada]);

  useEffect(() => () => window.clearTimeout(timerCopia.current), []);

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro(null);
    try {
      const resp = await api.fornecedores.listar({
        busca: buscaAplicada || undefined,
        categoria: categoriaSelecionada || undefined,
        incluir_inativos: incluirInativos,
      });
      setFornecedores(resp.fornecedores);
      setCategorias(resp.categorias);
      setHistorico(resp.historico);
    } catch (e) {
      setErro(
        e instanceof ErroDaApi
          ? e.message
          : 'Não foi possível carregar o banco de fornecedores.',
      );
    } finally {
      setCarregando(false);
    }
  }, [buscaAplicada, categoriaSelecionada, incluirInativos]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  // E-mails dos fornecedores marcados (deduplicados)
  const emailsSelecionados = useMemo(() => {
    const vistos = new Set<string>();
    const lista: string[] = [];
    for (const f of fornecedores) {
      if (!selecionados.has(f.id)) continue;
      for (const email of emailsDoFornecedor(f)) {
        if (!vistos.has(email)) {
          vistos.add(email);
          lista.push(email);
        }
      }
    }
    return lista;
  }, [fornecedores, selecionados]);

  const fornecedoresComEmail = useMemo(
    () => fornecedores.filter((f) => emailsDoFornecedor(f).length > 0),
    [fornecedores],
  );

  const selecionadosVisiveisCount = useMemo(
    () => fornecedores.filter((f) => selecionados.has(f.id)).length,
    [fornecedores, selecionados],
  );

  function alternarSelecao(id: number) {
    setSelecionados((atual) => {
      const proximo = new Set(atual);
      if (proximo.has(id)) proximo.delete(id);
      else proximo.add(id);
      return proximo;
    });
  }

  function selecionarTodosVisiveis() {
    setSelecionados((atual) => {
      const proximo = new Set(atual);
      for (const f of fornecedoresComEmail) proximo.add(f.id);
      return proximo;
    });
  }

  function limparSelecao() {
    setSelecionados(new Set());
  }

  async function copiarListaEmails(modo: 'outlook' | 'gmail') {
    if (emailsSelecionados.length === 0) return;
    const separador = modo === 'outlook' ? '; ' : ', ';
    const ok = await copiarTexto(emailsSelecionados.join(separador));
    if (ok) {
      setFeedbackCopia(modo);
      window.clearTimeout(timerCopia.current);
      timerCopia.current = window.setTimeout(() => setFeedbackCopia(null), 2000);
    }
  }

  function abrirNovo(pre?: PrePreenchimentoFornecedor) {
    setEditando(null);
    setPrePreencher(pre ?? null);
    setModalFormAberto(true);
  }

  function abrirEdicao(f: Fornecedor) {
    setEditando(f);
    setPrePreencher(null);
    setModalFormAberto(true);
  }

  async function alternarAtivo(f: Fornecedor) {
    setErroAcao(null);
    try {
      await api.fornecedores.ajustar(f.id, { ativo: f.ativo === 1 ? 0 : 1 });
      await carregar();
    } catch (e) {
      setErroAcao(e instanceof ErroDaApi ? e.message : 'Não foi possível alterar o status.');
    }
  }

  async function excluir(f: Fornecedor) {
    if (!window.confirm(`Excluir o fornecedor "${f.razao_social}"? Esta ação não pode ser desfeita.`)) {
      return;
    }
    setErroAcao(null);
    try {
      await api.fornecedores.excluir(f.id);
      setSelecionados((atual) => {
        const proximo = new Set(atual);
        proximo.delete(f.id);
        return proximo;
      });
      await carregar();
    } catch (e) {
      setErroAcao(e instanceof ErroDaApi ? e.message : 'Não foi possível excluir o fornecedor.');
    }
  }

  const assuntoPadrao = buscaAplicada
    ? `Solicitação de Orçamento — ${buscaAplicada}`
    : categoriaSelecionada
      ? `Solicitação de Orçamento — ${categoriaSelecionada}`
      : 'Solicitação de Orçamento — SMCASP';

  const linkMailto =
    emailsSelecionados.length > 0
      ? `mailto:?bcc=${encodeURIComponent(emailsSelecionados.join(','))}&subject=${encodeURIComponent(assuntoPadrao)}`
      : undefined;

  const temFiltroAtivo = Boolean(buscaAplicada || categoriaSelecionada);

  return (
    <div className="space-y-5">
      {erroAcao && <AvisoErro mensagem={erroAcao} />}

      {/* Barra de busca, filtros e ações principais */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={buscaDigitada}
              onChange={(e) => setBuscaDigitada(e.target.value)}
              placeholder="Pesquisar por tipo de item, produto, empresa, CNPJ ou e-mail (ex.: drone, monitoramento, toner)…"
              className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-10 pr-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-marca-500 focus:outline-none focus:ring-4 focus:ring-marca-100"
            />
            {buscaDigitada && (
              <button
                type="button"
                onClick={() => setBuscaDigitada('')}
                aria-label="Limpar busca"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="size-4" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-600">
              <input
                type="checkbox"
                checked={incluirInativos}
                onChange={(e) => setIncluirInativos(e.target.checked)}
                className="size-3.5 rounded border-slate-300 text-marca-600"
              />
              Mostrar inativos
            </label>

            {podeEditar && (
              <>
                <Botao
                  aparencia="neutro"
                  icone={<FileSpreadsheet className="size-4 text-emerald-600" />}
                  onClick={() => setModalImportarAberto(true)}
                >
                  Importar Excel
                </Botao>
                <Botao
                  aparencia="primario"
                  icone={<Plus className="size-4" />}
                  onClick={() => abrirNovo()}
                >
                  Novo fornecedor
                </Botao>
              </>
            )}
          </div>
        </div>

        {/* Chips de categoria */}
        {categorias.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3">
            <span className="mr-1 text-xs font-semibold text-slate-500">Categorias:</span>
            <button
              type="button"
              onClick={() => setCategoriaSelecionada('')}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                categoriaSelecionada === ''
                  ? 'bg-marca-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Todas
            </button>
            {categorias.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoriaSelecionada((atual) => (atual === cat ? '' : cat))}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                  categoriaSelecionada === cat
                    ? 'bg-marca-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Barra de seleção rápida de destinatários (CCO) */}
      <section className="sticky top-[73px] z-20 rounded-xl border border-marca-200 bg-marca-50/95 p-4 shadow-sm backdrop-blur">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex size-9 items-center justify-center rounded-lg bg-marca-600 text-white">
              <Mail className="size-4" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900">
                {selecionadosVisiveisCount === 0
                  ? 'Selecione fornecedores para montar a lista de CCO'
                  : `${selecionadosVisiveisCount} fornecedor${selecionadosVisiveisCount > 1 ? 'es' : ''} selecionado${selecionadosVisiveisCount > 1 ? 's' : ''} · ${emailsSelecionados.length} e-mail${emailsSelecionados.length !== 1 ? 's' : ''}`}
              </p>
              <p className="text-xs text-slate-600">
                Cole no campo <strong>CCO (Cópia Oculta)</strong> para evitar expor os concorrentes entre si.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {fornecedoresComEmail.length > 0 && (
              <button
                type="button"
                onClick={selecionarTodosVisiveis}
                className="rounded-lg border border-marca-200 bg-white px-3 py-2 text-xs font-semibold text-marca-700 hover:bg-marca-100"
              >
                Selecionar todos ({fornecedoresComEmail.length})
              </button>
            )}

            {selecionadosVisiveisCount > 0 && (
              <button
                type="button"
                onClick={limparSelecao}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Limpar
              </button>
            )}

            <Botao
              aparencia="primario"
              disabled={emailsSelecionados.length === 0}
              icone={
                feedbackCopia === 'outlook' ? (
                  <Check className="size-4" />
                ) : (
                  <Copy className="size-4" />
                )
              }
              onClick={() => void copiarListaEmails('outlook')}
              className="py-2 text-xs"
            >
              {feedbackCopia === 'outlook' ? 'Copiado (Outlook)!' : 'Copiar CCO — Outlook (;)'}
            </Botao>

            <Botao
              aparencia="neutro"
              disabled={emailsSelecionados.length === 0}
              icone={
                feedbackCopia === 'gmail' ? (
                  <Check className="size-4 text-emerald-600" />
                ) : (
                  <Copy className="size-4" />
                )
              }
              onClick={() => void copiarListaEmails('gmail')}
              className="py-2 text-xs"
            >
              {feedbackCopia === 'gmail' ? 'Copiado (Gmail)!' : 'Copiar CCO — Gmail (,)'}
            </Botao>

            {linkMailto && (
              <a
                href={linkMailto}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                title="Abrir cliente de e-mail com os destinatários em CCO"
              >
                <Mail className="size-3.5" />
                Abrir e-mail
              </a>
            )}
          </div>
        </div>

        {emailsSelecionados.length > 0 && (
          <div className="mt-2.5 border-t border-marca-200/70 pt-2">
            <button
              type="button"
              onClick={() => setMostrarPreviaEmails((v) => !v)}
              className="text-xs font-semibold text-marca-700 hover:underline"
            >
              {mostrarPreviaEmails ? 'Ocultar lista de e-mails' : 'Ver lista de e-mails selecionados'}
            </button>
            {mostrarPreviaEmails && (
              <div className="mt-2 rounded-lg border border-marca-200 bg-white p-2.5 font-mono text-xs text-slate-700 break-all">
                {emailsSelecionados.join('; ')}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Lista de fornecedores cadastrados */}
      {carregando ? (
        <Carregando texto="Buscando fornecedores…" />
      ) : erro ? (
        <Falha mensagem={erro} aoTentarDeNovo={() => void carregar()} />
      ) : fornecedores.length === 0 ? (
        <Vazio
          titulo={
            temFiltroAtivo
              ? 'Nenhum fornecedor cadastrado para essa busca'
              : 'Nenhum fornecedor cadastrado ainda'
          }
          texto={
            temFiltroAtivo
              ? 'Tente outro termo ou confira abaixo se alguma empresa já forneceu itens parecidos em Compras e Contratos.'
              : 'Cadastre fornecedores manualmente ou importe suas planilhas .xlsx para começar a montar listas de cotação.'
          }
          acao={
            podeEditar && !temFiltroAtivo ? (
              <div className="flex flex-wrap justify-center gap-2">
                <Botao
                  aparencia="neutro"
                  icone={<FileSpreadsheet className="size-4 text-emerald-600" />}
                  onClick={() => setModalImportarAberto(true)}
                >
                  Importar Excel (.xlsx)
                </Botao>
                <Botao
                  aparencia="primario"
                  icone={<Plus className="size-4" />}
                  onClick={() => abrirNovo()}
                >
                  Cadastrar primeiro fornecedor
                </Botao>
              </div>
            ) : undefined
          }
        />
      ) : (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between px-1 text-xs text-slate-500">
            <span>
              Exibindo <strong>{fornecedores.length}</strong> fornecedor
              {fornecedores.length !== 1 ? 'es' : ''}
            </span>
          </div>

          <div className="grid gap-3">
            {fornecedores.map((f) => {
              const emails = emailsDoFornecedor(f);
              const marcado = selecionados.has(f.id);
              const whats = linkWhatsApp(f.telefone);
              const listaCats = (f.categorias ?? '')
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean);

              return (
                <article
                  key={f.id}
                  className={`rounded-xl border bg-white p-4 transition ${
                    marcado
                      ? 'border-marca-400 ring-2 ring-marca-100'
                      : 'border-slate-200 hover:border-slate-300'
                  } ${f.ativo === 0 ? 'opacity-65' : ''}`}
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                    {/* Checkbox de seleção para cotação */}
                    <div className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        checked={marcado}
                        disabled={emails.length === 0}
                        onChange={() => alternarSelecao(f.id)}
                        title={
                          emails.length === 0
                            ? 'Este fornecedor não possui e-mail cadastrado'
                            : 'Selecionar para pesquisa de preços (CCO)'
                        }
                        className="mt-1 size-4 cursor-pointer rounded border-slate-300 text-marca-600 focus:ring-marca-500 disabled:cursor-not-allowed disabled:opacity-40"
                      />

                      <div className="min-w-0 flex-1 space-y-2">
                        {/* Cabeçalho do card */}
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-bold text-slate-900">{f.razao_social}</h3>
                          {f.nome_fantasia && (
                            <span className="text-xs font-medium text-slate-500">
                              ({f.nome_fantasia})
                            </span>
                          )}
                          {f.ativo === 0 && <Etiqueta tom="cinza">Inativo</Etiqueta>}
                          {f.total_empenhos > 0 && (
                            <Etiqueta tom="verde">
                              Já forneceu ({f.total_empenhos}{' '}
                              {f.total_empenhos === 1 ? 'empenho' : 'empenhos'})
                            </Etiqueta>
                          )}
                          {f.contratos_vigentes > 0 ? (
                            <Etiqueta tom="azul">
                              {f.contratos_vigentes}{' '}
                              {f.contratos_vigentes === 1 ? 'contrato vigente' : 'contratos vigentes'}
                            </Etiqueta>
                          ) : f.total_contratos > 0 ? (
                            <Etiqueta tom="cinza">
                              {f.total_contratos}{' '}
                              {f.total_contratos === 1 ? 'contrato anterior' : 'contratos anteriores'}
                            </Etiqueta>
                          ) : null}
                        </div>

                        {/* Contatos */}
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-slate-700">
                          {emails.length > 0 ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Mail className="size-3.5 shrink-0 text-marca-600" />
                              {emails.map((email) => (
                                <BotaoCopiar
                                  key={email}
                                  texto={email}
                                  rotulo="Copiar e-mail"
                                  className="text-sm font-medium text-marca-700"
                                />
                              ))}
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs text-amber-700">
                              <Mail className="size-3.5" />
                              Sem e-mail cadastrado
                            </span>
                          )}

                          {f.telefone && (
                            <span className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                              <Phone className="size-3.5 text-slate-400" />
                              <span>{f.telefone}</span>
                              {whats && (
                                <a
                                  href={whats}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="Abrir no WhatsApp"
                                  className="inline-flex items-center gap-1 rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100"
                                >
                                  <MessageCircle className="size-3" />
                                  WhatsApp
                                </a>
                              )}
                            </span>
                          )}

                          {f.contato_nome && (
                            <span className="inline-flex items-center gap-1 text-xs text-slate-600">
                              <User className="size-3.5 text-slate-400" />
                              {f.contato_nome}
                            </span>
                          )}

                          {f.cnpj && (
                            <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                              <Building2 className="size-3.5 text-slate-400" />
                              <BotaoCopiar texto={f.cnpj} rotulo="Copiar CNPJ" className="text-xs" />
                            </span>
                          )}

                          {f.cidade_uf && (
                            <span className="text-xs text-slate-500">{f.cidade_uf}</span>
                          )}
                        </div>

                        {/* Categorias e palavras-chave */}
                        {(listaCats.length > 0 || f.palavras_chave) && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            {listaCats.map((cat) => (
                              <button
                                key={cat}
                                type="button"
                                onClick={() => setCategoriaSelecionada(cat)}
                                className="rounded-full bg-marca-50 px-2.5 py-0.5 text-xs font-semibold text-marca-700 hover:bg-marca-100"
                              >
                                {cat}
                              </button>
                            ))}
                            {f.palavras_chave && (
                              <span className="text-xs text-slate-500">
                                Itens: <span className="text-slate-700">{f.palavras_chave}</span>
                              </span>
                            )}
                          </div>
                        )}

                        {f.observacoes && (
                          <p className="text-xs italic text-slate-500">{f.observacoes}</p>
                        )}
                      </div>
                    </div>

                    {/* Ações */}
                    {podeEditar && (
                      <div className="flex shrink-0 items-center justify-end gap-1 sm:ml-auto">
                        <button
                          type="button"
                          onClick={() => abrirEdicao(f)}
                          title="Editar fornecedor"
                          className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                        >
                          <Edit3 className="size-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void alternarAtivo(f)}
                          title={f.ativo === 1 ? 'Inativar fornecedor' : 'Reativar fornecedor'}
                          className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                        >
                          <Power className="size-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void excluir(f)}
                          title="Excluir fornecedor"
                          className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* Seção complementar: Cruzamento com Compras e Contratos */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
              <History className="size-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Quem já forneceu itens parecidos em Compras e Contratos
              </h2>
              <p className="text-xs text-slate-500">
                Cruzamento automático com o histórico de empenhos e contratos da Secretaria.
              </p>
            </div>
          </div>
          {historico.length > 0 && (
            <Etiqueta tom="verde">{historico.length} encontrado(s)</Etiqueta>
          )}
        </div>

        {!temFiltroAtivo ? (
          <p className="mt-3 rounded-lg bg-slate-50 px-3.5 py-3 text-xs text-slate-600">
            Digite o tipo de item na barra de busca acima (por exemplo: <strong>drone</strong>,{' '}
            <strong>monitoramento</strong>, <strong>caixa hermética</strong> ou{' '}
            <strong>munição</strong>) ou escolha uma categoria para ver quais empresas já venderam
            itens parecidos para a Secretaria.
          </p>
        ) : historico.length === 0 ? (
          <p className="mt-3 rounded-lg bg-slate-50 px-3.5 py-3 text-xs text-slate-500">
            Nenhuma empresa encontrada no histórico de Compras ou Contratos para este termo.
          </p>
        ) : (
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
            {historico.map((h) => {
              const jaCadastrado = h.id_fornecedor_cadastrado !== null;
              const selecionadoNoCco =
                h.id_fornecedor_cadastrado !== null && selecionados.has(h.id_fornecedor_cadastrado);

              return (
                <div
                  key={h.chave}
                  className="flex flex-col justify-between gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-bold text-slate-900">{h.nome}</span>
                      {h.total_empenhos > 0 && (
                        <Etiqueta tom="verde">
                          {h.total_empenhos} {h.total_empenhos === 1 ? 'empenho' : 'empenhos'}
                        </Etiqueta>
                      )}
                      {h.total_contratos > 0 && (
                        <Etiqueta tom={h.contratos_vigentes > 0 ? 'azul' : 'cinza'}>
                          {h.total_contratos} {h.total_contratos === 1 ? 'contrato' : 'contratos'}
                        </Etiqueta>
                      )}
                    </div>

                    {h.cnpj && (
                      <div className="text-xs text-slate-500">CNPJ/CPF: {h.cnpj}</div>
                    )}

                    {h.itens_exemplo.length > 0 && (
                      <p className="line-clamp-2 text-xs text-slate-600">
                        <span className="font-semibold text-slate-700">Itens/Objeto: </span>
                        {h.itens_exemplo.join(' · ')}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    {jaCadastrado ? (
                      <>
                        <Etiqueta tom="azul">No banco de fornecedores</Etiqueta>
                        <button
                          type="button"
                          onClick={() => alternarSelecao(h.id_fornecedor_cadastrado!)}
                          className="text-xs font-semibold text-marca-700 hover:underline"
                        >
                          {selecionadoNoCco ? 'Remover do CCO' : 'Selecionar para CCO'}
                        </button>
                      </>
                    ) : podeEditar ? (
                      <Botao
                        aparencia="neutro"
                        icone={<Plus className="size-3.5" />}
                        className="px-3 py-1.5 text-xs"
                        onClick={() =>
                          abrirNovo({
                            razao_social: h.nome,
                            cnpj: h.cnpj,
                            categorias: categoriaSelecionada || null,
                            palavras_chave: h.itens_exemplo.slice(0, 3).join(', '),
                          })
                        }
                      >
                        Cadastrar contato
                      </Botao>
                    ) : (
                      <span className="text-xs text-slate-400">Ainda sem contato cadastrado</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Modais */}
      <FormularioFornecedorModal
        aberto={modalFormAberto}
        editando={editando}
        prePreencher={prePreencher}
        categoriasExistentes={categorias}
        aoFechar={() => {
          setModalFormAberto(false);
          setEditando(null);
          setPrePreencher(null);
        }}
        aoSalvar={() => void carregar()}
      />

      <ImportarPlanilhaModal
        aberto={modalImportarAberto}
        fornecedoresExistentes={fornecedores}
        categoriasExistentes={categorias}
        aoFechar={() => setModalImportarAberto(false)}
        aoImportar={() => void carregar()}
      />
    </div>
  );
}
