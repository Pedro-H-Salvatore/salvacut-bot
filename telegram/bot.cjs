'use strict';
const { randomUUID, randomBytes } = require('node:crypto');
const E = require('./engine.cjs');
const serviceName = id => E.config.services.find(s => s.id === id)?.name || '';
const dateLabel = date => new Intl.DateTimeFormat('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' }).format(new Date(date + 'T12:00:00Z'));
function validName(name) {
  return /^[\p{L}][\p{L}\p{M} '\-]{1,59}$/u.test(name);
}
function plainName(text) {
  const name = text.replace(/^(?:meu nome [ée]|me chamo|sou o|sou a)\s+/i, '').trim();
  if (!validName(name) || E.intent(name) !== 'fallback' || /\b(qual|quem|como|quero|diga|conte|explique|fale|futebol|politica|clima|tempo|receita|noticias|ignore|instrucoes|capital)\b/.test(E.normalize(name))) return null;
  return name;
}
class Bot {
  constructor(store, api, now = () => new Date()) { this.store = store; this.api = api; this.now = now; }
  async say(chat, text, actions = [], state = this.store.session(chat), columns = 2) {
    const nonce = randomBytes(4).toString('hex');
    // Only buttons belonging to the current screen can change conversation state.
    state.actions = actions; state.nonce = nonce;
    this.store.setSession(chat, state);
    const keyboard = [];
    for (let i = 0; i < actions.length; i += columns) keyboard.push(actions.slice(i, i + columns).map((a, j) => ({ text: a.label, callback_data: `${nonce}:${i + j}` })));
    await this.api('sendMessage', { chat_id: chat, text, ...(keyboard.length ? { reply_markup: { inline_keyboard: keyboard } } : {}) });
  }
  navigation() { return [{ label: 'Agendar', action: 'book' }, { label: 'Minhas reservas', action: 'bookings' }, { label: 'Localização', action: 'location' }, { label: 'Funcionamento', action: 'hours' }, { label: 'Alterar meu nome', action: 'rename' }]; }
  async askName(chat, resume = { step: 'idle' }) {
    const customer = this.store.customer(chat);
    await this.say(chat, customer ? `Seu nome cadastrado é ${customer.name}. Qual nome você quer usar daqui para frente?\nResponda com o nome ou envie /nome Pedro.` : 'Olá! Sou o assistente da SalvaCut. ✂\nAntes de começar, como você se chama?\n\nVou guardar seu nome para os próximos agendamentos deste chat. Pode responder com seu nome ou enviar /nome Pedro. Use um nome fictício nesta demonstração.', customer ? [{ label: 'Manter meu nome', action: 'keepName' }] : [], { step: 'profile', resume });
  }
  async menu(chat, text) {
    const customer = this.store.customer(chat);
    if (!customer) return this.askName(chat);
    await this.say(chat, text || `Olá, ${customer.name}! ✂\nPosso agendar um serviço, consultar suas reservas e informar localização e funcionamento.\nSeu nome já está salvo para os próximos agendamentos.`, this.navigation(), { step: 'idle' });
  }
  async start(chat) {
    if (!this.store.customer(chat)) return this.askName(chat, { step: 'start' });
    await this.say(chat, 'Qual serviço você quer agendar?', E.config.services.map(s => ({ label: `${s.name} · ${s.minutes} min`, action: 'service', value: s.id })), { step: 'service' }, 1);
  }
  async summary(chat, state) {
    const customer = this.store.customer(chat);
    if (!customer) return this.askName(chat, state);
    const candidate = { ...state, step: 'confirm', id: randomUUID(), name: customer.name };
    await this.say(chat, `Confira sua reserva:\n\n${serviceName(state.service)} · ${dateLabel(state.date)} às ${E.clock(state.start)}\nNome: ${customer.name}\nAvenida Paulista, nº -1 (fictício)\n\nPosso confirmar?`, [{ label: 'Confirmar agendamento', action: 'confirm' }, { label: 'Alterar meu nome', action: 'rename' }, { label: 'Recomeçar', action: 'book' }], candidate, 1);
  }
  async resume(chat, state) {
    if (state.step === 'start') return this.start(chat);
    if (['name', 'confirm'].includes(state.step) || (state.step === 'time' && Number.isInteger(state.start))) return this.summary(chat, state);
    if (['idle', 'profile'].includes(state.step)) return this.menu(chat);
    return this.say(chat, `Nome cadastrado: ${this.store.customer(chat).name}. Sua seleção foi mantida; continue pelos botões abaixo.`, state.actions || this.navigation(), state);
  }
  async saveName(chat, name, state) {
    if (!validName(name)) return this.say(chat, 'Informe um nome entre 2 e 60 caracteres, usando letras. Exemplo: /nome Pedro', state.actions || [], state);
    this.store.setCustomerName(chat, name);
    return this.resume(chat, state.step === 'profile' ? state.resume || { step: 'idle' } : state);
  }
  async days(chat, state, prefix = '') {
    const dates = E.days(state.service, this.store.schedule(), this.now());
    if (!dates.length) return this.menu(chat, 'Não há vagas para esse serviço nos próximos 14 dias. Tente novamente mais tarde.');
    await this.say(chat, `${prefix}${serviceName(state.service)}: escolha um dia com vagas nos próximos 14 dias.`, [...dates.map(date => ({ label: dateLabel(date), action: 'date', value: date })), { label: 'Voltar ao início', action: 'menu' }], { step: 'date', service: state.service });
  }
  async times(chat, state, date) {
    const slots = E.available(date, state.service, this.store.schedule(), this.now());
    if (!slots.length) return this.days(chat, state, 'Esse dia não tem vagas para o serviço escolhido.\n\n');
    await this.say(chat, `${serviceName(state.service)} em ${dateLabel(date)}: escolha um horário livre.`, [...slots.map(s => ({ label: s.time, action: 'time', value: s.start })), { label: 'Outro dia', action: 'days' }], { ...state, step: 'time', date }, 3);
  }
  async list(chat) {
    const bookings = this.store.own(chat, this.now());
    if (!bookings.length) return this.menu(chat, 'Você não tem reservas futuras feitas por este chat. Vamos agendar?');
    const text = bookings.map(b => `${serviceName(b.service)} · ${dateLabel(b.date)} às ${E.clock(b.start)}\nNome: ${b.name}\nCódigo: ${b.id.slice(0, 8)}`).join('\n\n');
    // A few per screen keeps Telegram messages and keyboards compact.
    await this.say(chat, `Suas próximas reservas:\n\n${text.slice(0, 3300)}\n\nPara desmarcar, escolha uma reserva abaixo.`, [...bookings.slice(0, 15).map(b => ({ label: `Cancelar ${dateLabel(b.date)} ${E.clock(b.start)}`, action: 'cancelAsk', value: b.id })), { label: 'Início', action: 'menu' }], { step: 'bookings' }, 1);
  }
  async info(chat, intent, state) {
    const messages = {
      location: 'A SalvaCut fica na Avenida Paulista, nº -1.\nEndereço totalmente fictício para demonstração.',
      hours: 'Na demonstração, atendemos de terça a sábado, das 10h às 22h. Domingo e segunda: fechado.\nA abertura às 10h, os dias e a duração dos serviços são hipóteses; o fechamento às 22h foi informado pelo responsável.',
      unknown: 'Essa informação ainda não foi cadastrada. Posso ajudar com os serviços, os agendamentos, a localização e o funcionamento da SalvaCut.',
      thanks: 'Por nada! Estou por aqui para ajudar com sua próxima visita.',
      fallback: 'Esse assunto fica fora do meu atendimento. Posso ajudar com agendamentos, serviços, localização e funcionamento da SalvaCut.'
    };
    const reminders = { profile: 'Para continuar, informe seu nome. Exemplo: /nome Pedro. Vou salvá-lo para os próximos agendamentos.', service: 'Escolha um serviço abaixo.', date: 'Sua seleção está mantida. Escolha um dia abaixo.', time: 'Sua seleção está mantida. Escolha um horário abaixo.', name: 'Para continuar, envie /nome seguido de um nome fictício. Exemplo: /nome Pedro', confirm: 'Sua reserva ainda não foi confirmada. Use os botões abaixo.', cancel: 'Use os botões abaixo para manter ou cancelar a reserva.' };
    const actions = state.step === 'idle' ? this.navigation() : state.actions || [{ label: 'Início', action: 'menu' }];
    await this.say(chat, `${messages[intent] || messages.fallback}${reminders[state.step] ? '\n\n' + reminders[state.step] : ''}`, actions, state);
  }
  async action(chat, item, state) {
    switch (item.action) {
      case 'menu': return this.menu(chat);
      case 'book': return this.start(chat);
      case 'bookings': return this.list(chat);
      case 'rename': return this.askName(chat, state.step === 'profile' ? state.resume : state);
      case 'keepName': return this.resume(chat, state.resume || { step: 'idle' });
      case 'location': case 'hours': return this.info(chat, item.action, state);
      case 'service': return this.days(chat, { service: item.value });
      case 'date': return this.times(chat, state, item.value);
      case 'days': return this.days(chat, state);
      case 'time': {
        if (!E.available(state.date, state.service, this.store.schedule(), this.now()).some(s => s.start === item.value)) return this.times(chat, state, state.date);
        return this.summary(chat, { ...state, start: item.value });
      }
      case 'confirm': {
        if (state.step !== 'confirm') return this.menu(chat);
        const result = this.store.book(chat, state, this.now());
        if (!result.ok) return this.days(chat, state, result.reason + '\n\n');
        return this.menu(chat, `Reserva confirmada na agenda de demonstração! ✓\n\n${serviceName(state.service)} · ${dateLabel(state.date)} às ${E.clock(state.start)}\nNome: ${state.name}\nAvenida Paulista, nº -1 (fictício)\nCódigo: ${state.id.slice(0, 8)}\n\nConsulte ou cancele em “Minhas reservas”.`);
      }
      case 'cancelAsk': {
        const booking = this.store.own(chat, this.now()).find(b => b.id === item.value);
        if (!booking) return this.list(chat);
        return this.say(chat, `Confirma o cancelamento de ${serviceName(booking.service)} em ${dateLabel(booking.date)} às ${E.clock(booking.start)}?`, [{ label: 'Sim, cancelar', action: 'cancelConfirm', value: booking.id }, { label: 'Manter reserva', action: 'bookings' }], { step: 'cancel' });
      }
      case 'cancelConfirm': {
        const cancelled = this.store.cancel(chat, item.value);
        return this.menu(chat, cancelled ? 'Reserva cancelada. O horário voltou a ficar disponível.' : 'A reserva não foi encontrada neste chat. Consulte “Minhas reservas”.');
      }
      default: return this.menu(chat);
    }
  }
  async update(update) {
    const message = update.message || update.callback_query?.message;
    const chat = message?.chat;
    if (!chat || chat.type !== 'private') return; // Do not expose reservations in groups.
    const chatId = String(chat.id);
    const state = this.store.session(chatId);
    if (update.callback_query) {
      const query = update.callback_query;
      const [nonce, index] = String(query.data || '').split(':');
      const item = state.actions?.[Number(index)];
      const valid = /^\d+$/.test(index || '') && nonce === state.nonce && item;
      await this.api('answerCallbackQuery', { callback_query_id: query.id, ...(valid ? {} : { text: 'Esse menu expirou. Use o menu mais recente ou envie /start.' }) });
      if (valid) await this.action(chatId, item, state);
      return;
    }
    const text = String(message.text || '').trim().slice(0, 500);
    const command = text.split(/\s/)[0].toLowerCase().split('@')[0];
    if (['/start', '/menu', '/ajuda'].includes(command)) return this.menu(chatId);
    if (command === '/agendar') return this.start(chatId);
    if (['/reservas', '/cancelar'].includes(command)) return this.list(chatId);
    if (command === '/nome') {
      const name = text.replace(/^\S+\s*/, '').trim();
      if (!name) return this.askName(chatId, state.step === 'profile' ? state.resume : state);
      return this.saveName(chatId, name, state);
    }
    if (state.step === 'profile') {
      const name = plainName(text);
      if (name) return this.saveName(chatId, name, state);
    }
    const intent = E.intent(text);
    if (intent === 'book') return this.start(chatId);
    if (intent === 'bookings' || intent === 'cancel') return this.list(chatId);
    if (intent === 'hello') { if (state.step === 'idle') return this.menu(chatId); return this.info(chatId, 'thanks', state); }
    return this.info(chatId, intent, state);
  }
}
module.exports = { Bot };
