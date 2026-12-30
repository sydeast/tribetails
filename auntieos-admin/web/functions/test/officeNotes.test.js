const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const gen = require('../generate.js');
const { officeNotesIn, fieldsOf, DRAFT_FORMAT } = require('../officeNotes.js');
const { modelReply } = require('./fixtures/modelReply');
const MYTRIBE = path.join(__dirname, '..', '..', '..', '..', 'mytribe', 'functions');
const { cases } = JSON.parse(fs.readFileSync(path.join(MYTRIBE, 'test', 'fixtures', 'officeNotesCases.json'), 'utf8'));
const text = (t) => ({ content: [{ type: 'text', text: t }], stop_reason: 'end_turn', usage: {} });

describe('officeNotesIn (#2911)', () => {
  for (const c of cases) {
    it(c.name, () => assert.deepStrictEqual(officeNotesIn(c.text, { type: c.type }), c.found));
  }
  it('names a sentence of the office notes that is in the message too', () => {
    const notes = 'Only Biscuit has a record here.';
    assert.deepStrictEqual(officeNotesIn(`Biscuit ate. ${notes}`, { type: 'visit_report', notes }), [notes]);
    assert.deepStrictEqual(officeNotesIn('Biscuit ate.', { type: 'visit_report', notes }), []);
  });
  it('carries the same rules as the send side', () => {
    const block = (file) => {
      const m = />>> shared with [\w.]+\n([\s\S]*?)\/\/ <<< shared/.exec(fs.readFileSync(file, 'utf8'));
      assert.ok(m, `no shared block in ${file}`);
      return m[1];
    };
    assert.strictEqual(
      block(path.join(__dirname, '..', 'officeNotes.js')),
      block(path.join(MYTRIBE, 'src', 'lib', 'officeNotes.ts')),
    );
  });
});

describe('fieldsOf', () => {
  it('reads the fields asked for from the last text block', () => {
    const resp = { content: [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: '{"message":" Hi ","office_notes":""}' }] };
    assert.deepStrictEqual(fieldsOf(resp, ['message', 'office_notes']), { message: 'Hi', office_notes: '' });
  });
  for (const [name, t] of [
    ['plain text', 'Hi Dana'], ['half an object', '{"message":"Hi'], ['a list', '["Hi"]'],
    ['a missing field', '{"message":"Hi"}'], ['a field that is not text', '{"message":1,"office_notes":""}'],
  ]) {
    it(`is null for ${name}`, () => assert.strictEqual(fieldsOf(text(t), ['message', 'office_notes']), null));
  }
  it('is null for no answer', () => assert.strictEqual(fieldsOf(undefined, ['message']), null));
});

describe('a generate hands over the message alone (#2911)', () => {
  const NOTE = 'The Kin on file are Biscuit and Waffle, so I left the third name out.';
  const CLEAN = 'Hi there,\n\nBiscuit had a lovely morning.';
  const TYPES = ['email', 'sms', 'push', 'general', 'social_post', 'blog_post'];
  function setup(answers) {
    const calls = [];
    const saved = [];
    const empty = { exists: false, docs: [], data: () => undefined };
    const query = { where: () => query, orderBy: () => query, limit: () => query, get: async () => empty };
    const db = {
      collection: () => ({
        ...query,
        doc: () => ({ id: 'd1', get: async () => empty, set: async (row) => { saved.push(row); } }),
      }),
    };
    const anthropic = {
      messages: {
        async create(req) {
          calls.push(req);
          const a = answers[Math.min(calls.length - 1, answers.length - 1)];
          return typeof a === 'string' ? text(a) : text(modelReply(req, a.message, a.notes));
        },
      },
    };
    const go = async (communication_type, extra = {}) => {
      const error = console.error;
      const logged = [];
      console.error = (...x) => logged.push(x.join(' '));
      try {
        // A blog or social post has no reader to look up, and the other kinds
        // are tested for it in generate.test.js.
        return await gen.runGenerate(
          { db, anthropic, model: 'm', voiceSource: 'VOICE', ownWriting: null },
          { communication_type, recipient: '', raw_notes: 'morning went well', ...extra },
        );
      } finally {
        console.error = error;
        assert.ok(!logged.some((l) => l.includes('Biscuit')), 'the log carries no words of the draft');
      }
    };
    return { calls, saved, go };
  }
  for (const type of TYPES) {
    it(`${type}: notes in their own field reach neither the answer nor the saved draft`, async () => {
      const t = setup([{ message: CLEAN, notes: NOTE }]);
      const out = await t.go(type);
      assert.strictEqual(out.generated_copy, CLEAN);
      assert.strictEqual(t.saved[0].generated_copy, CLEAN);
      assert.ok(!JSON.stringify([out, t.saved]).includes('on file'));
      assert.deepStrictEqual(t.calls[0].output_config, { format: DRAFT_FORMAT });
    });
    it(`${type}: notes put in the message are sent back once, then thrown away`, async () => {
      const t = setup([{ message: `${NOTE}\n\n${CLEAN}`, notes: NOTE }]);
      await assert.rejects(
        () => t.go(type),
        (e) => e.status === 422 && e.extra.code === 'draft_has_office_notes' && !e.message.includes('Biscuit'),
      );
      assert.strictEqual(t.calls.length, 2);
      assert.ok(t.calls[1].messages[0].content.includes(NOTE), 'the model is told which words were wrong');
      assert.strictEqual(t.saved.length, 0);
    });
  }
  it('a clean second try is the draft', async () => {
    const t = setup([{ message: `${NOTE}\n\n${CLEAN}` }, { message: CLEAN }]);
    assert.strictEqual((await t.go('email')).generated_copy, CLEAN);
    assert.strictEqual(t.saved.length, 1);
  });
  it('an answer that is not the shape asked for is refused, not read as the draft', async () => {
    const t = setup([`${NOTE}\n\n${CLEAN}`]);
    await assert.rejects(() => t.go('email'), (e) => e.status === 502 && e.extra.code === 'ai_unusable_reply');
    assert.strictEqual(t.saved.length, 0);
  });
  it('notes with no message are not a draft', async () => {
    const t = setup([{ message: '  ', notes: NOTE }]);
    await assert.rejects(() => t.go('email'), (e) => e.extra.code === 'ai_empty_result');
  });
  it('LAINA is held to the same rule, in her name', async () => {
    const t = setup([{ message: `${NOTE}\n\n${CLEAN}` }]);
    await assert.rejects(() => t.go('email', { voice: 'laina' }), (e) => /^LAINA's draft/.test(e.message));
  });
  it('a title that explains itself is no title', async () => {
    const reply = (title) => ({ messages: { create: async () => text(JSON.stringify({ title })) } });
    assert.strictEqual(await gen.generateTitle(reply('Cats At The Door'), 'x', 'm'), 'Cats At The Door');
    assert.strictEqual(await gen.generateTitle(reply('Cats\nI kept it to three words'), 'x', 'm'), '');
    assert.strictEqual(await gen.generateTitle(reply('The raw notes were thin'), 'x', 'm'), '');
    assert.strictEqual(await gen.generateTitle({ messages: { create: async () => text('Cats At The Door') } }, 'x', 'm'), '');
  });
  it('the prompt names nobody in the office', () => {
    const m = gen.buildUserMessage({ communicationType: 'email', rawNotes: 'n' });
    assert.ok(m.includes('RAW NOTES FROM THE OFFICE'));
  });
});
