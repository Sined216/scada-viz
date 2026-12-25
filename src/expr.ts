// Мини-вычислитель выражений для динамики (§6.1 scada-decisions.md).
// Подмножество: числа, строки, true/false, арифметика (+ - * / %), сравнения
// (== != < > <= >=), логика (&& || !), скобки, тернарный ?:.
// Безопасен по построению: нет вызова функций, доступа к объектам, присваивания.
// Тег-ссылки `{имя}` подставляются ДО разбора (см. evalBindingExpression).

type Val = number | string | boolean;

interface Tok { t: string; v?: Val }

function tokenize(s: string): Tok[] {
  const tokens: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    const num = s.slice(i).match(/^(\d+\.?\d*|\.\d+)([eE][+\-]?\d+)?/);
    if (num) { tokens.push({ t: 'num', v: parseFloat(num[0]) }); i += num[0].length; continue; }
    if (c === '"' || c === "'") {
      const q = c; let j = i + 1; let out = '';
      while (j < s.length && s[j] !== q) { out += s[j]; j++; }
      tokens.push({ t: 'str', v: out }); i = j + 1; continue;
    }
    const two = s.slice(i, i + 2);
    if (['==', '!=', '<=', '>=', '&&', '||'].includes(two)) { tokens.push({ t: two }); i += 2; continue; }
    if ('+-*/%()<>!?:'.includes(c)) { tokens.push({ t: c }); i++; continue; }
    const id = s.slice(i).match(/^[A-Za-z_][A-Za-z0-9_]*/);
    if (id) { tokens.push({ t: 'id', v: id[0] }); i += id[0].length; continue; }
    throw new Error(`непонятный символ в выражении: "${c}"`);
  }
  return tokens;
}

const truthy = (v: Val): boolean => !!v;
const num = (v: Val): number => (typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : parseFloat(v as string) || 0);

export function evalExpr(src: string): Val {
  const toks = tokenize(src);
  let p = 0;
  const peek = (): Tok | undefined => toks[p];
  const next = (): Tok => toks[p++];
  const fail = (m: string): never => { throw new Error(m); };

  function parseTernary(): Val {
    const cond = parseOr();
    if (peek()?.t === '?') {
      next();
      const a = parseOr();
      if (next()?.t !== ':') fail('нет ":" в тернарном выражении');
      const b = parseTernary();
      return truthy(cond) ? a : b;
    }
    return cond;
  }
  function parseOr(): Val {
    let l = parseAnd();
    while (peek()?.t === '||') { next(); const r = parseAnd(); l = truthy(l) || truthy(r); }
    return l;
  }
  function parseAnd(): Val {
    let l = parseNot();
    while (peek()?.t === '&&') { next(); const r = parseNot(); l = truthy(l) && truthy(r); }
    return l;
  }
  function parseNot(): Val {
    if (peek()?.t === '!') { next(); return !truthy(parseNot()); }
    return parseCmp();
  }
  function parseCmp(): Val {
    let l = parseAdd();
    while (['==', '!=', '<', '>', '<=', '>='].includes(peek()?.t ?? '')) {
      const op = next().t;
      const r = parseAdd();
      l = op === '==' ? l === r : op === '!=' ? l !== r : op === '<' ? num(l) < num(r)
        : op === '>' ? num(l) > num(r) : op === '<=' ? num(l) <= num(r) : num(l) >= num(r);
    }
    return l;
  }
  function parseAdd(): Val {
    let l = parseMul();
    while (peek()?.t === '+' || peek()?.t === '-') { const op = next().t; const r = parseMul(); l = num(l) + (op === '+' ? num(r) : -num(r)); }
    return l;
  }
  function parseMul(): Val {
    let l = parseUnary();
    while (peek()?.t === '*' || peek()?.t === '/' || peek()?.t === '%') {
      const op = next().t; const r = parseUnary();
      l = op === '*' ? num(l) * num(r) : op === '/' ? num(l) / num(r) : num(l) % num(r);
    }
    return l;
  }
  function parseUnary(): Val {
    if (peek()?.t === '-') { next(); return -num(parseUnary()); }
    if (peek()?.t === '+') { next(); return num(parseUnary()); }
    return parsePrimary();
  }
  function parsePrimary(): Val {
    const tk = next();
    if (!tk) fail('выражение оборвано');
    if (tk.t === 'num' || tk.t === 'str') return tk.v as Val;
    if (tk.t === 'id') {
      if (tk.v === 'true') return true;
      if (tk.v === 'false') return false;
      fail(`неизвестное имя: ${tk.v}`);
    }
    if (tk.t === '(') { const v = parseTernary(); if (next()?.t !== ')') fail('нет закрывающей скобки'); return v; }
    return fail(`неожиданный токен: ${tk.t}`);
  }

  const result = parseTernary();
  if (p < toks.length) fail(`лишнее после выражения: ${toks[p].t}`);
  return result;
}

// Замена {тег} на литерал, затем вычисление. resolve(path) -> текущее значение тега.
// Ссылка может быть полем переменной-UDT: {ao.rValue}, {ao.Speed.iMode}, {ao.aTemps[0]}.
export function evalBindingExpression(src: string, resolve: (path: string) => unknown): Val {
  const sub = src.replace(/\{([\w.$]+(?:\[\d+\])*)\}/g, (_m, tag: string) => {
    const v = resolve(tag);
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    if (typeof v === 'string') return JSON.stringify(v);
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    return '0';
  });
  return evalExpr(sub);
}
