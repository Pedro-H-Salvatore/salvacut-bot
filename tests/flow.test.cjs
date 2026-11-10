const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
class Element {
  constructor(tag) { this.tag = tag; this.children = []; this.listeners = {}; this.style = {}; this.value = ''; this.textContent = ''; this.className = ''; this.disabled = false; }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children = items; }
  setAttribute() {}
  setCustomValidity() {}
  reportValidity() {}
  focus() {}
  addEventListener(type, fn) { this.listeners[type] = fn; }
  async fire(type) { return this.listeners[type]?.({ preventDefault() {} }); }
  querySelectorAll(selector) {
    const result = [];
    function visit(node, ancestors) {
      for (const child of node.children) {
        if (selector.split(',').some(s => {
          const parts = s.trim().split(' ');
          return child.tag === parts.at(-1) && (parts.length === 1 || ancestors.concat(node).some(p => p.className.split(' ').includes(parts[0].slice(1))));
        })) result.push(child);
        visit(child, ancestors.concat(node));
      }
    }
    visit(this, []); return result;
  }
}
function setup({ failWrite = false } = {}) {
  const ids = Object.fromEntries(['messages', 'message', 'bookings', 'booking-count', 'chat-form'].map(id => [id, new Element(id === 'message' ? 'input' : 'div')]));
  let stored = '[]';
  const date = new Date('2026-11-09T15:00:00Z');
  class TestDate extends Date { constructor(...args) { super(...(args.length ? args : [date])); } }
  const context = vm.createContext({ Date: TestDate, Intl, crypto: { randomUUID: () => 'demo-reservation' }, navigator: {}, console,
    document: { getElementById: id => ids[id], createElement: tag => new Element(tag), querySelectorAll: () => [] },
    localStorage: { getItem: () => stored, setItem: (_, value) => { if (failWrite) throw new Error('Storage denied'); stored = value; } },
    addEventListener() {}
  });
  context.window = context;
  for (const file of ['engine.js', 'app.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../web', file), 'utf8'), context);
  const buttons = () => ids.messages.querySelectorAll('button').filter(b => !b.disabled);
  const click = async label => { const b = buttons().find(b => b.textContent === label); assert.ok(b, `Missing button ${label}`); await b.fire('click'); };
  const say = async value => { ids.message.value = value; await ids['chat-form'].fire('submit'); };
  const transcript = () => ids.messages.children.map(c => c.textContent).join('\n');
  return { ids, buttons, click, say, transcript, stored: () => JSON.parse(stored) };
}
async function reachConfirmation(app) {
  await app.click('Agendar um horário'); await app.click('Corte · 30 min');
  await app.click(app.buttons()[0].textContent); await app.click('10:00');
  await app.say('Quem ganhou o jogo?');
  assert.match(app.transcript(), /assunto fica fora/);
  const form = app.ids.messages.children.find(c => c.className.includes('name-form'));
  assert.ok(!form.children[0].disabled, 'Fallback should preserve the name form');
  form.children[0].value = 'Cliente Teste'; await form.fire('submit');
}
test('booking flow preserves state on fallback, persists, blocks slot, cancels', async () => {
  const app = setup(); await reachConfirmation(app); await app.click('Confirmar agendamento');
  assert.equal(app.stored().length, 1); assert.equal(app.ids['booking-count'].textContent, 1);
  assert.match(app.transcript(), /Agendamento confirmado/);
  await app.click('Agendar um horário'); await app.click('Corte · 30 min'); await app.click(app.buttons()[0].textContent);
  assert.ok(!app.buttons().some(b => b.textContent === '10:00'));
  const cancel = app.ids.bookings.querySelectorAll('button')[0]; await cancel.fire('click'); await app.click('Sim, cancelar reserva');
  assert.equal(app.stored().length, 0);
  await app.click('Agendar um horário'); await app.click('Corte · 30 min'); await app.click(app.buttons()[0].textContent);
  assert.ok(app.buttons().some(b => b.textContent === '10:00'));
});
test('failed persistence never produces a confirmation', async () => {
  const app = setup({ failWrite: true }); await reachConfirmation(app); await app.click('Confirmar agendamento');
  assert.equal(app.stored().length, 0);
  assert.doesNotMatch(app.transcript(), /Agendamento confirmado/);
  assert.match(app.transcript(), /Nenhum agendamento foi confirmado/);
});
