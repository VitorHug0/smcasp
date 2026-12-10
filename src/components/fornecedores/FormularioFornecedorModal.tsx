import { useEffect, useState, type FormEvent } from 'react';
import { api, ErroDaApi } from '../../lib/api';
import {
  CATEGORIAS_FORNECEDOR_SUGERIDAS,
  type DadosFornecedor,
  type Fornecedor,
} from '../../lib/types';
import { Botao } from '../ui/Botao';
import { CampoTexto } from '../ui/Campo';
import { AvisoErro } from '../ui/Estados';
import { Modal } from '../ui/Modal';

export interface PrePreenchimentoFornecedor {
  razao_social?: string;
  cnpj?: string | null;
  palavras_chave?: string | null;
  categorias?: string | null;
}

interface Props {
  aberto: boolean;
  editando: Fornecedor | null;
  prePreencher?: PrePreenchimentoFornecedor | null;
  categoriasExistentes: string[];
  aoFechar: () => void;
  aoSalvar: () => void;
}

function normalizarTag(valor: string): string {
  return valor
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function FormularioFornecedorModal({
  aberto,
  editando,
  prePreencher,
  categoriasExistentes,
  aoFechar,
  aoSalvar,
}: Props) {
  const [razaoSocial, setRazaoSocial] = useState('');
  const [nomeFantasia, setNomeFantasia] = useState('');
  const [cnpj, setCnpj] = useState('');
  const [emailPrincipal, setEmailPrincipal] = useState('');
  const [emailsExtras, setEmailsExtras] = useState('');
  const [telefone, setTelefone] = useState('');
  const [contatoNome, setContatoNome] = useState('');
  const [categorias, setCategorias] = useState('');
  const [palavrasChave, setPalavrasChave] = useState('');
  const [cidadeUf, setCidadeUf] = useState('');
  const [observacoes, setObservacoes] = useState('');
  const [ativo, setAtivo] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (!aberto) return;
    setErro(null);
    if (editando) {
      setRazaoSocial(editando.razao_social);
      setNomeFantasia(editando.nome_fantasia ?? '');
      setCnpj(editando.cnpj ?? '');
      setEmailPrincipal(editando.email_principal ?? '');
      setEmailsExtras(editando.emails_extras ?? '');
      setTelefone(editando.telefone ?? '');
      setContatoNome(editando.contato_nome ?? '');
      setCategorias(editando.categorias ?? '');
      setPalavrasChave(editando.palavras_chave ?? '');
      setCidadeUf(editando.cidade_uf ?? '');
      setObservacoes(editando.observacoes ?? '');
      setAtivo(editando.ativo === 1);
    } else {
      setRazaoSocial(prePreencher?.razao_social ?? '');
      setNomeFantasia('');
      setCnpj(prePreencher?.cnpj ?? '');
      setEmailPrincipal('');
      setEmailsExtras('');
      setTelefone('');
      setContatoNome('');
      setCategorias(prePreencher?.categorias ?? '');
      setPalavrasChave(prePreencher?.palavras_chave ?? '');
      setCidadeUf('');
      setObservacoes('');
      setAtivo(true);
    }
  }, [aberto, editando, prePreencher]);

  const sugestoesCategorias = Array.from(
    new Map(
      [...categoriasExistentes, ...CATEGORIAS_FORNECEDOR_SUGERIDAS].map((c) => [
        normalizarTag(c),
        c,
      ]),
    ).values(),
  ).sort((a, b) => a.localeCompare(b, 'pt-BR'));

  function alternarCategoria(cat: string) {
    const lista = categorias
      .split(/[,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const chave = normalizarTag(cat);
    const jaTem = lista.some((item) => normalizarTag(item) === chave);
    const novaLista = jaTem
      ? lista.filter((item) => normalizarTag(item) !== chave)
      : [...lista, cat];
    setCategorias(novaLista.join(', '));
  }

  const categoriasMarcadas = new Set(
    categorias
      .split(/[,;]+/)
      .map(normalizarTag)
      .filter(Boolean),
  );

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!razaoSocial.trim()) {
      setErro('Informe o nome ou razão social do fornecedor.');
      return;
    }

    const dados: DadosFornecedor = {
      razao_social: razaoSocial.trim(),
      nome_fantasia: nomeFantasia.trim() || null,
      cnpj: cnpj.trim() || null,
      email_principal: emailPrincipal.trim() || null,
      emails_extras: emailsExtras.trim() || null,
      telefone: telefone.trim() || null,
      contato_nome: contatoNome.trim() || null,
      categorias: categorias.trim() || null,
      palavras_chave: palavrasChave.trim() || null,
      cidade_uf: cidadeUf.trim() || null,
      observacoes: observacoes.trim() || null,
      ativo,
    };

    setSalvando(true);
    setErro(null);
    try {
      if (editando) {
        await api.fornecedores.alterar(editando.id, dados);
      } else {
        await api.fornecedores.criar(dados);
      }
      aoSalvar();
      aoFechar();
    } catch (err) {
      setErro(err instanceof ErroDaApi ? err.message : 'Não foi possível salvar o fornecedor.');
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Modal
      aberto={aberto}
      titulo={editando ? 'Editar fornecedor' : 'Novo fornecedor'}
      descricao="Cadastre os contatos e tipos de itens fornecidos para agilizar a pesquisa de preços."
      largura="grande"
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao aparencia="neutro" onClick={aoFechar} disabled={salvando}>
            Cancelar
          </Botao>
          <Botao aparencia="primario" form="form-fornecedor" type="submit" carregando={salvando}>
            {editando ? 'Salvar alterações' : 'Cadastrar fornecedor'}
          </Botao>
        </>
      }
    >
      <form id="form-fornecedor" onSubmit={enviar} className="space-y-4">
        {erro && <AvisoErro mensagem={erro} />}

        <div className="grid gap-4 sm:grid-cols-2">
          <CampoTexto
            rotulo="Razão social / Empresa"
            valor={razaoSocial}
            aoMudar={setRazaoSocial}
            obrigatorio
            placeholder="Ex.: Tech Segurança Ltda"
          />
          <CampoTexto
            rotulo="Nome fantasia"
            valor={nomeFantasia}
            aoMudar={setNomeFantasia}
            placeholder="Como a empresa é conhecida"
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <CampoTexto
            rotulo="CNPJ / CPF"
            valor={cnpj}
            aoMudar={setCnpj}
            placeholder="00.000.000/0001-00"
            ajuda="Usado para cruzar com Compras e evitar duplicados."
          />
          <CampoTexto
            rotulo="Pessoa de contato"
            valor={contatoNome}
            aoMudar={setContatoNome}
            placeholder="Ex.: Maria (Comercial)"
          />
          <CampoTexto
            rotulo="Telefone / WhatsApp"
            valor={telefone}
            aoMudar={setTelefone}
            placeholder="(19) 99999-9999"
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <CampoTexto
            rotulo="E-mail principal"
            tipo="email"
            valor={emailPrincipal}
            aoMudar={setEmailPrincipal}
            placeholder="orcamento@empresa.com.br"
          />
          <CampoTexto
            rotulo="E-mails adicionais"
            valor={emailsExtras}
            aoMudar={setEmailsExtras}
            placeholder="licitacao@empresa.com.br; vendas@empresa.com.br"
            ajuda="Separe vários e-mails com ponto e vírgula (;) ou vírgula."
          />
        </div>

        <div className="space-y-2">
          <CampoTexto
            rotulo="Categorias / Ramos"
            valor={categorias}
            aoMudar={setCategorias}
            placeholder="Ex.: Monitoramento, Informática / TI"
            ajuda="Clique nas sugestões abaixo ou escreva novas categorias separadas por vírgula."
          />
          <div className="flex flex-wrap gap-1.5">
            {sugestoesCategorias.map((cat) => {
              const marcada = categoriasMarcadas.has(normalizarTag(cat));
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => alternarCategoria(cat)}
                  className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                    marcada
                      ? 'bg-marca-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {marcada ? '✓ ' : '+ '}
                  {cat}
                </button>
              );
            })}
          </div>
        </div>

        <CampoTexto
          rotulo="Palavras-chave / Tipos de itens fornecidos"
          valor={palavrasChave}
          aoMudar={setPalavrasChave}
          placeholder="Ex.: drone, bateria, câmera IP, caixa hermética, nobreak, cabo de rede"
          ajuda="Termos usados na busca para encontrar esta empresa na pesquisa de preços."
          linhas={2}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <CampoTexto
            rotulo="Cidade / UF"
            valor={cidadeUf}
            aoMudar={setCidadeUf}
            placeholder="Ex.: Campinas / SP"
          />
          <div className="flex items-end pb-2">
            <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm font-medium text-slate-700">
              <input
                type="checkbox"
                checked={ativo}
                onChange={(e) => setAtivo(e.target.checked)}
                className="size-4 rounded border-slate-300 text-marca-600 focus:ring-marca-500"
              />
              Fornecedor ativo para cotações
            </label>
          </div>
        </div>

        <CampoTexto
          rotulo="Observações"
          valor={observacoes}
          aoMudar={setObservacoes}
          placeholder="Ex.: Responde rápido, atende dispensa/AMIL, pedido mínimo..."
          linhas={2}
        />
      </form>
    </Modal>
  );
}
