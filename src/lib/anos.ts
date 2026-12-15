/** Primeiro exercício com dados no painel. */
export const ANO_INICIO = 2026;

/**
 * Exercícios disponíveis nos seletores (do mais recente para o mais antigo).
 * Mantém apenas a partir de 2026 e já libera 2027 para planejamento e transição.
 */
export function anosDisponiveis(anoAtual = new Date().getFullYear()): number[] {
  const ultimo = Math.max(2027, anoAtual);
  const inicio = Math.min(ANO_INICIO, ultimo);
  const lista: number[] = [];
  for (let a = ultimo; a >= inicio; a--) {
    lista.push(a);
  }
  return lista;
}

/** Exercício padrão ao abrir uma tela (ano atual quando dentro do intervalo). */
export function anoPadrao(anoAtual = new Date().getFullYear()): number {
  const lista = anosDisponiveis(anoAtual);
  return lista.includes(anoAtual) ? anoAtual : lista[0];
}
