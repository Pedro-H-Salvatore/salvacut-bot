(() => {
  'use strict';
  const E = window.SalvaCut;
  const KEY = 'salvacut.demo.bookings.v1';
  const log = document.getElementById('messages');
  const input = document.getElementById('message');
  let state = { step: 'idle' };
  let storageOK = true;
  function read() {
    try {
      const data = JSON.parse(localStorage.getItem(KEY) || '[]');
      if (!Array.isArray(data) || data.some(b => !b || typeof b.id !== 'string' || typeof b.name !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(b.date) || !Number.isInteger(b.start) || !Number.isInteger(b.minutes) || !E.config.services.some(s => s.id === b.service && s.minutes === b.minutes) || b.start < E.config.open || b.start + b.minutes > E.config.close)) throw new Error('Invalid storage');
      storageOK = true;
      return data;
    } catch { storageOK = false; return []; }
  }
  function save(bookings) {
    try { localStorage.setItem(KEY, JSON.stringify(bookings)); storageOK = true; return true; }
    catch { storageOK = false; return false; }
  }
  const serviceName = id => E.config.services.find(s => s.id === id)?.name || id;
  function dateLabel(date, long = false) {
    return new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', weekday: long ? 'long' : 'short', day: '2-digit', month: long ? 'long' : '2-digit' }).format(new Date(date + 'T12:00:00Z'));
  }
  function scroll() { log.scrollTop = log.scrollHeight; }
  function bubble(message, who = 'bot', success = false) {
    const div = document.createElement('div');
    div.className = `bubble ${who}${success ? ' success' : ''}`;
    div.textContent = message;
    log.append(div); scroll();
  }
  function options(items) {
    const row = document.createElement('div'); row.className = 'options';
    for (const item of items) {
      const button = document.createElement('button'); button.type = 'button';
      button.textContent = item.label; button.className = item.className || '';
      button.addEventListener('click', () => {
        if (button.disabled) return;
        row.querySelectorAll('button').forEach(b => b.disabled = true);
        bubble(item.label, 'user'); item.run();
      });
      row.append(button);
    }
    log.append(row); scroll();
  }
  function disableOldControls() {
    log.querySelectorAll('.options button, .name-form input, .name-form button').forEach(el => el.disabled = true);
  }
  function menu() {
    options([{ label: 'Agendar um horário', run: start }, { label: 'Onde fica?', run: () => handle('location') }, { label: 'Horário de funcionamento', run: () => handle('hours') }]);
  }
  function start() {
    disableOldControls(); state = { step: 'service' };
    bubble('Vamos reservar seu próximo cuidado. Qual serviço você quer fazer?');
    options(E.config.services.map(s => ({ label: `${s.name} · ${s.minutes} min`, run: () => pickService(s.id) })));
  }
  function pickService(id) { state = { step: 'date', service: id }; showDays(); }
  function showDays() {
    disableOldControls();
    const bookings = read();
    if (!storageOK) return bubble('Não consegui acessar as reservas deste navegador. O agendamento está indisponível até o armazenamento local voltar a funcionar.');
    const days = E.days(state.service, bookings);
    state.step = 'date';
    if (!days.length) {
      state = { step: 'idle' }; bubble('Não há vagas para esse serviço nos próximos 14 dias. Tente novamente mais tarde.'); return;
    }
    bubble(`${serviceName(state.service)} selecionado. Estes são os dias com vagas nos próximos 14 dias. Qual fica melhor para você?`);
    options(days.map(date => ({ label: dateLabel(date), run: () => pickDate(date) })));
  }
  function pickDate(date) {
    disableOldControls(); const bookings = read();
    if (!storageOK) return bubble('Não consegui consultar a agenda local. Tente novamente quando o armazenamento estiver disponível.');
    const slots = E.available(date, state.service, bookings);
    if (!slots.length) { bubble('Esse dia está fechado, fora do período de reservas ou sem vagas para o serviço escolhido.'); return showDays(); }
    state.date = date; state.step = 'time';
    bubble(`Horários livres para ${dateLabel(date, true)}. O serviço dura ${E.config.services.find(s => s.id === state.service).minutes} minutos.`);
    options(slots.map(slot => ({ label: slot.time, run: () => pickTime(slot.start) })));
    options([{ label: 'Escolher outro dia', run: showDays }]);
  }
  function pickTime(startMinute) {
    disableOldControls();
    if (!E.available(state.date, state.service, read()).some(s => s.start === startMinute) || !storageOK) { bubble('Essa vaga não está mais disponível ou a agenda não pôde ser consultada. Vamos atualizar.'); return showDays(); }
    state.start = startMinute; state.step = 'name';
    bubble(`${dateLabel(state.date)} às ${E.clock(startMinute)}. Em qual nome devo fazer a reserva? Preencha o campo abaixo. O horário será reservado só depois da confirmação.`);
    const form = document.createElement('form'); form.className = 'name-form composer'; form.style.marginBottom = '18px';
    const field = document.createElement('input'); field.placeholder = 'Seu nome'; field.setAttribute('aria-label', 'Nome para a reserva'); field.autocomplete = 'given-name'; field.required = true; field.minLength = 2; field.maxLength = 60;
    const button = document.createElement('button'); button.type = 'submit'; button.textContent = '→'; button.setAttribute('aria-label', 'Continuar com esse nome');
    form.append(field, button);
    form.addEventListener('submit', event => {
      event.preventDefault(); if (state.step !== 'name' || field.disabled) return;
      const name = field.value.trim();
      if (!/^[\p{L}][\p{L}\p{M} '\-]{1,59}$/u.test(name)) { field.setCustomValidity('Digite um nome de 2 a 60 caracteres, usando letras.'); field.reportValidity(); return; }
      state.name = name; field.disabled = true; button.disabled = true; bubble(name, 'user'); confirmSummary();
    });
    field.addEventListener('input', () => field.setCustomValidity(''));
    log.append(form); scroll(); field.focus();
  }
  function confirmSummary() {
    state.step = 'confirm';
    bubble(`Confira sua reserva:\n\n${serviceName(state.service)} · ${state.name}\n${dateLabel(state.date, true)} às ${E.clock(state.start)}\nAvenida Paulista, nº -1\n\nPosso confirmar? Os dados do estabelecimento são fictícios.`);
    options([{ label: 'Confirmar agendamento', className: 'primary', run: confirm }, { label: 'Recomeçar', run: start }]);
  }
  async function confirm() {
    if (state.step !== 'confirm') return;
    disableOldControls();
    const candidate = { ...state, id: typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}` };
    state.step = 'saving';
    const commit = () => {
      const bookings = read();
      if (!storageOK) return { ok: false, reason: 'Não foi possível ler a agenda local. Nenhum agendamento foi confirmado.' };
      const result = E.validateBooking(candidate, bookings);
      if (!result.ok) return result;
      if (!save([...bookings, result.booking])) return { ok: false, reason: 'Não foi possível salvar a reserva no navegador. Nenhum agendamento foi confirmado.' };
      return result;
    };
    try {
      const result = navigator.locks ? await navigator.locks.request('salvacut-booking', commit) : commit();
      if (!result.ok) { state = { ...candidate, step: 'date' }; bubble(result.reason); if (storageOK) showDays(); return; }
      state = { step: 'idle' };
      bubble(`Agendamento confirmado nesta demonstração! ✓\n\n${candidate.name}, esperamos você para ${serviceName(candidate.service).toLowerCase()} em ${dateLabel(candidate.date, true)}, às ${E.clock(candidate.start)}.\n\nA reserva aparece em “Seus agendamentos”. Ela está salva apenas neste navegador.`, 'bot', true);
      renderBookings(); menu();
    } catch { state = { step: 'idle' }; bubble('Não consegui concluir a reserva. Consulte “Seus agendamentos” antes de tentar novamente.'); renderBookings(); }
  }
  function renderBookings() {
    const container = document.getElementById('bookings'); container.replaceChildren();
    const bookings = read().filter(b => new Date(`${b.date}T${E.clock(b.start + b.minutes)}:00-03:00`) > new Date()).sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
    document.getElementById('booking-count').textContent = bookings.length;
    if (!storageOK || !bookings.length) {
      const p = document.createElement('p'); p.className = 'empty'; p.textContent = storageOK ? 'Sua próxima visita começa no chat.\nNenhum horário reservado por aqui ainda.' : 'Armazenamento indisponível. Não foi possível consultar as reservas.'; container.append(p); return;
    }
    bookings.forEach(b => {
      const item = document.createElement('div'); item.className = 'reservation';
      const title = document.createElement('strong'); title.textContent = serviceName(b.service);
      const detail = document.createElement('p'); detail.textContent = `${dateLabel(b.date)} · ${E.clock(b.start)}\n${b.name}`; detail.style.whiteSpace = 'pre-line';
      const button = document.createElement('button'); button.textContent = 'Cancelar reserva'; button.type = 'button';
      button.addEventListener('click', () => requestCancel(b));
      item.append(title, detail, button); container.append(item);
    });
  }
  function requestCancel(booking) {
    disableOldControls(); state = { step: 'cancel' };
    bubble(`Quer cancelar ${serviceName(booking.service).toLowerCase()} de ${booking.name}, em ${dateLabel(booking.date)} às ${E.clock(booking.start)}?`);
    options([{ label: 'Sim, cancelar reserva', className: 'danger', run: async () => {
      const remove = () => { const bookings = read(); return storageOK && save(bookings.filter(b => b.id !== booking.id)); };
      try {
        const ok = navigator.locks ? await navigator.locks.request('salvacut-booking', remove) : remove();
        bubble(ok ? 'Reserva cancelada. Esse horário voltou a ficar disponível na agenda de demonstração.' : 'Não consegui cancelar a reserva. Tente novamente.');
      } catch { bubble('Não consegui cancelar a reserva. Tente novamente.'); }
      state = { step: 'idle' }; renderBookings(); menu();
    } }, { label: 'Manter reserva', run: () => { state = { step: 'idle' }; bubble('Tudo certo, sua reserva foi mantida.'); menu(); } }]);
    scroll();
  }
  function resumeNote() {
    const notes = { service: 'Para continuar, escolha um serviço acima.', date: 'Sua escolha está mantida. Selecione um dia acima para continuar.', time: 'Sua escolha está mantida. Selecione um horário acima para continuar.', name: 'Para continuar a reserva, preencha o campo de nome acima.', confirm: 'Sua reserva ainda não foi confirmada. Use o botão de confirmação acima.', cancel: 'Use os botões acima para manter ou cancelar a reserva.' };
    if (notes[state.step]) bubble(notes[state.step]);
  }
  function handle(intent) {
    switch (intent) {
      case 'book': return start();
      case 'location': bubble('A SalvaCut fica na Avenida Paulista, nº -1.\n\nEsse endereço é totalmente fictício e serve apenas para demonstrar o atendimento.'); break;
      case 'hours': bubble('Na demonstração, atendemos de terça a sábado, das 10h às 22h. Domingo e segunda estamos fechados.\n\nO fechamento às 22h foi informado por você. A abertura às 10h e os dias de atendimento são hipóteses do protótipo.'); break;
      case 'unknown': bubble('Essa informação ainda não foi cadastrada para a SalvaCut. Posso informar a localização, os horários de funcionamento ou ajudar a agendar um serviço.'); break;
      case 'bookings': renderBookings(); bubble('Você pode consultar e cancelar as reservas feitas neste navegador em “Seus agendamentos”. No celular, essa seção fica abaixo do chat.'); break;
      case 'cancel':
        if (state.step !== 'idle') { disableOldControls(); state = { step: 'idle' }; bubble('Interrompi a seleção atual. Reservas já confirmadas continuam na seção “Seus agendamentos”, onde você pode cancelá-las.'); menu(); }
        else { bubble('Para cancelar uma reserva confirmada, use “Cancelar reserva” em “Seus agendamentos”. Vou pedir sua confirmação antes de cancelar.'); renderBookings(); }
        return;
      case 'hello': bubble('Olá! Sou o assistente da SalvaCut. Posso agendar um serviço, consultar horários livres e informar onde estamos e quando abrimos.'); if (state.step === 'idle') menu(); break;
      case 'thanks': bubble('Por nada! Quando precisar, estou por aqui para cuidar da sua próxima visita.'); break;
      default: bubble('Por aqui, posso ajudar com os serviços, os agendamentos, a localização e o funcionamento da SalvaCut. Esse assunto fica fora do meu atendimento. Quer consultar um horário para seu próximo corte?'); if (state.step === 'idle') menu();
    }
    resumeNote();
  }
  function typed(message) {
    bubble(message, 'user');
    const text = E.normalize(message);
    if (state.step === 'service') {
      const service = /corte.*barba|barba.*corte|combo/.test(text) ? 'combo' : /^(corte|barba)$/.test(text) ? text : null;
      if (service) { disableOldControls(); return pickService(service); }
    }
    if (state.step === 'date') {
      let date;
      if (text === 'hoje') date = E.today();
      if (text === 'amanha') date = E.addDays(E.today(), 1);
      const match = text.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/);
      if (match) date = `${match[3] || E.today().slice(0, 4)}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
      if (date) return pickDate(date);
    }
    if (state.step === 'time') {
      const match = text.match(/^(\d{1,2})(?:[:h](\d{2})?)?$/);
      if (match) {
        const minute = Number(match[1]) * 60 + Number(match[2] || 0);
        if (Number(match[1]) > 23 || Number(match[2] || 0) > 59) return bubble('Esse horário não é válido. Escolha uma das vagas exibidas acima.');
        if (!E.available(state.date, state.service, read()).some(s => s.start === minute)) return bubble('Esse horário está ocupado, já passou ou não comporta o serviço. Escolha uma das vagas exibidas acima.');
        return pickTime(minute);
      }
    }
    if (state.step === 'confirm' && /^(sim|confirmo|confirmar|pode confirmar)$/.test(text)) return confirm();
    handle(E.intent(message));
  }
  document.getElementById('chat-form').addEventListener('submit', event => {
    event.preventDefault(); const message = input.value.trim(); if (!message || state.step === 'saving') return;
    input.value = ''; typed(message);
  });
  document.querySelectorAll('[data-action]').forEach(button => button.addEventListener('click', () => {
    if (state.step === 'saving') return;
    bubble(button.textContent.replace(' ↗', ''), 'user'); handle(button.dataset.action);
  }));
  window.addEventListener('storage', event => { if (event.key === KEY || event.key === null) renderBookings(); });
  const label = document.createElement('div'); label.className = 'day-label'; label.textContent = 'HOJE · SEU ATENDIMENTO COMEÇA AQUI'; log.append(label);
  bubble('Bem-vindo à SalvaCut! ✂\nSeu próximo corte está a uma conversa de distância.\n\nPosso reservar um horário, informar nosso funcionamento ou te contar onde estamos. Como posso ajudar?');
  menu(); renderBookings();
})();
