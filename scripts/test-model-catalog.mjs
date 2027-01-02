import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = ts.transpileModule(
  readFileSync(new URL('../src/utils/modelCategory.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.ES2022 } },
).outputText;
const {
  getCanonicalModelKey,
  getCanonicalModelDisplayName,
  getCanonicalModelSublabel,
} = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

test('Gemini 4 effort tiers fold into their canonical model', () => {
  for (const id of ['gemini-4-carbon-low', 'gemini-4-carbon-medium', 'gemini-4-carbon-high', 'gemini-4-carbon-disabled', 'gemini-4-carbon']) {
    assert.equal(getCanonicalModelKey(id), 'gemini-4-carbon', id);
  }
  for (const id of ['gemini-4-argon-low', 'gemini-4-argon-medium', 'gemini-4-argon-high', 'gemini-4-argon']) {
    assert.equal(getCanonicalModelKey(id), 'gemini-4-argon', id);
  }
  for (const id of ['gemini-4-hydrogen-low', 'gemini-4-hydrogen-medium', 'gemini-4-hydrogen-high', 'gemini-4-hydrogen-xhigh', 'gemini-4-hydrogen']) {
    assert.equal(getCanonicalModelKey(id), 'gemini-4-hydrogen', id);
  }
  assert.equal(getCanonicalModelDisplayName('gemini-4-carbon-high'), 'Gemini 4 Carbon');
  assert.equal(getCanonicalModelDisplayName('gemini-4-argon-high'), 'Gemini 4 Argon');
  assert.equal(getCanonicalModelDisplayName('gemini-4-hydrogen-xhigh'), 'Gemini 4 Hydrogen');
  for (const id of ['gemini-4-neon-xhigh', 'gemini-4-neon-high', 'gemini-4-neon']) {
    assert.equal(getCanonicalModelKey(id), 'gemini-4-neon', id);
  }
  assert.equal(getCanonicalModelDisplayName('gemini-4-neon-xhigh'), 'Gemini 4 Neon');
  assert.equal(getCanonicalModelSublabel('gemini-4-neon'), 'Shared quota pool: High / XHigh');
  assert.equal(getCanonicalModelSublabel('gemini-4-argon'), 'Shared quota pool: Low / Medium / High');
  assert.equal(getCanonicalModelSublabel('gemini-4-hydrogen'), 'Shared quota pool: Low / Medium / High / Extra');
});

test('Orchestrator identities stay separate from their planner models', () => {
  assert.equal(getCanonicalModelKey('gemini-pro-orchestrator'), 'gemini-pro-orchestrator');
  assert.equal(getCanonicalModelKey('gemini-pro-orchestrator-g1-pro'), 'gemini-pro-orchestrator-argon');
  assert.equal(getCanonicalModelKey('gemini-pro-orchestrator-argon'), 'gemini-pro-orchestrator-argon');
  assert.equal(getCanonicalModelDisplayName('gemini-pro-orchestrator'), 'Orchestrator (Carbon)');
  assert.equal(getCanonicalModelDisplayName('gemini-pro-orchestrator-argon'), 'Orchestrator (Argon)');
  assert.notEqual(getCanonicalModelKey('gemini-pro-orchestrator'), getCanonicalModelKey('gemini-4-carbon'));
  assert.notEqual(getCanonicalModelKey('gemini-pro-orchestrator-argon'), getCanonicalModelKey('gemini-4-argon'));
});

test('Claude 5.5 tiers stay on 5.5 instead of collapsing into 4.6', () => {
  for (const id of ['claude-sonnet-5-5', 'claude-sonnet-5-5-low', 'claude-sonnet-5-5-medium', 'claude-sonnet-5-5-high', 'claude-sonnet-5.5-thinking']) {
    assert.equal(getCanonicalModelKey(id), 'claude-sonnet-5-5', id);
  }
  for (const id of ['claude-opus-5-5', 'claude-opus-5-5-low', 'claude-opus-5-5-medium', 'claude-opus-5-5-high', 'claude-opus-5.5-thinking']) {
    assert.equal(getCanonicalModelKey(id), 'claude-opus-5-5', id);
  }
  assert.equal(getCanonicalModelKey('claude-opus-4-6-thinking'), 'claude-opus-4-6-thinking');
  assert.equal(getCanonicalModelKey('claude-sonnet-4-6'), 'claude-sonnet-4-6');
  assert.equal(getCanonicalModelKey('claude-opus-5'), 'claude-opus-5');
  assert.equal(getCanonicalModelKey('claude-sonnet-5-high'), 'claude-sonnet-5');
});

test('image variants never collapse into a chat Flash or Pro family', () => {
  for (const id of ['gemini-3.1-flash-image', 'gemini-3.1-flash-lite-image', 'gemini-3.8-flash-image', 'gemini-3-pro-image', 'gemini-2.5-flash-image']) {
    assert.equal(getCanonicalModelKey(id), 'gemini-3.1-flash-image', id);
  }
});
