import type { ReactNode } from "react";

/**
 * A etiqueta usada em tabelas e páginas de detalhe.
 *
 * `tone` vem dos mapas visuais de cada domínio (status, prioridade, setup,
 * compromissos, testes e performance): fundo claro + texto
 * saturado, sem borda. O ponto herda a cor do texto, então a etiqueta se lê
 * pela cor antes da palavra.
 *
 * Sem `tone` a etiqueta é neutra — que é o padrão certo para categoria.
 */
export function Chip({ children, tone }: { children: ReactNode; tone?: string | undefined }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-semibold leading-5 ${
        tone ?? "bg-grey-soft text-muted-foreground"
      }`}
    >
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current opacity-70" />
      {children}
    </span>
  );
}
