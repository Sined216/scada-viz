import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evalExpr, evalBindingExpression } from '../src/expr.js';

test('evalExpr: числа и арифметика с приоритетами', () => {
  assert.equal(evalExpr('1 + 2 * 3'), 7);
  assert.equal(evalExpr('10 - 4 / 2'), 8);
  assert.equal(evalExpr('7 % 3'), 1);
  assert.equal(evalExpr('2 * (3 + 4)'), 14);
});

test('evalExpr: сравнения, логика, not, тернарный', () => {
  assert.equal(evalExpr('1 + 2 > 2'), true);
  assert.equal(evalExpr('2 * (3 + 4)'), 14);
  assert.equal(evalExpr('!false && true'), true);
  assert.equal(evalExpr('1 == 1'), true);
  assert.equal(evalExpr('1 != 1'), false);
  assert.equal(evalExpr('1 <= 1'), true);
  assert.equal(evalExpr('5 > 2 ? 10 : 20'), 10);
});

test('evalExpr: строки и булевы значения', () => {
  assert.equal(evalExpr('"abc" == "abc"'), true);
  assert.equal(evalExpr('true'), true);
  assert.equal(evalExpr('false'), false);
});

test('evalExpr: ошибки на битые выражения', () => {
  assert.throws(() => evalExpr('foo + 1'), /неизвестное имя/);
  assert.throws(() => evalExpr('(1 + 2'), /скобк/);
  assert.throws(() => evalExpr('1 2'), /лишн/);
});

test('evalBindingExpression: подстановка {тег} перед вычислением', () => {
  assert.equal(evalBindingExpression('{a} + 1', () => 41), 42);
  assert.equal(evalBindingExpression('{b}', () => 'x'), 'x');
  assert.equal(evalBindingExpression('{c}', () => true), true);
});
