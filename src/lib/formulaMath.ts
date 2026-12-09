export type Ast =
  | { op: "id"; name: string; month: string | null }
  | { op: "num"; value: number }
  | { op: "+" | "-" | "*" | "/"; left: Ast; right: Ast };

const OPS = new Set(["+", "-", "*", "/"]);

/**
 * Arithmetic of market ids. Operators must be separate tokens:
 * `brent - wti`, not `brent-wti` (ids themselves may contain hyphens).
 */
export function parseFormula(input: string): Ast {
  const tokens = input.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) throw new Error("Formula is empty");
  let i = 0;
  const parseExpr = (): Ast => {
    let left = parseTerm();
    while (i < tokens.length && (tokens[i] === "+" || tokens[i] === "-")) {
      const op = tokens[i++] as "+" | "-";
      left = { op, left, right: parseTerm() };
    }
    return left;
  };
  const parseTerm = (): Ast => {
    let left = parseFactor();
    while (i < tokens.length && (tokens[i] === "*" || tokens[i] === "/")) {
      const op = tokens[i++] as "*" | "/";
      left = { op, left, right: parseFactor() };
    }
    return left;
  };
  const parseFactor = (): Ast => {
    const tok = tokens[i++];
    if (!tok) throw new Error("Formula ended early");
    if (tok === "(") {
      const inner = parseExpr();
      if (tokens[i++] !== ")") throw new Error("Missing closing parenthesis");
      return inner;
    }
    if (OPS.has(tok)) throw new Error(`Operator '${tok}' is not between two series. Write 'brent - wti'.`);
    const num = tok.replace(",", ".");
    if (/^-?\d+(\.\d+)?$/.test(num)) return { op: "num", value: Number(num) };
    const dated = /^([A-Za-z][A-Za-z0-9-]*)@(\d{4}-\d{2})$/.exec(tok);
    if (dated) return { op: "id", name: dated[1], month: dated[2] };
    if (!/^[A-Za-z][A-Za-z0-9-]*$/.test(tok)) throw new Error(`'${tok}' is not a series id`);
    return { op: "id", name: tok, month: null };
  };
  const ast = parseExpr();
  if (i !== tokens.length) throw new Error(`Couldn't read '${tokens[i]}'`);
  return ast;
}

export function formulaIds(ast: Ast): string[] {
  if (ast.op === "id") return [ast.name];
  if (ast.op === "num") return [];
  return [...formulaIds(ast.left), ...formulaIds(ast.right)];
}

export function formulaTerm(ast: { name: string; month: string | null }): string {
  return ast.month ? `${ast.name}@${ast.month}` : ast.name;
}

export function formulaTerms(ast: Ast): { id: string; month: string | null; key: string }[] {
  if (ast.op === "num") return [];
  if (ast.op === "id") return [{ id: ast.name, month: ast.month, key: formulaTerm(ast) }];
  return [...formulaTerms(ast.left), ...formulaTerms(ast.right)];
}

export function evalFormula(ast: Ast, values: Record<string, number>): number | null {
  if (ast.op === "num") return ast.value;
  if (ast.op === "id") {
    const v = values[formulaTerm(ast)];
    return Number.isFinite(v) ? v : null;
  }
  const l = evalFormula(ast.left, values);
  const r = evalFormula(ast.right, values);
  if (l == null || r == null) return null;
  if (ast.op === "+") return l + r;
  if (ast.op === "-") return l - r;
  if (ast.op === "*") return l * r;
  if (r === 0) return null;
  return l / r;
}
