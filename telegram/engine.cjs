(function (root) {
  'use strict';
  const config = {
    name: 'SalvaCut', address: 'Avenida Paulista, nº -1',
    timezone: 'America/Sao_Paulo', open: 10 * 60, close: 22 * 60,
    weekdays: [2, 3, 4, 5, 6], horizon: 14,
    services: [{ id: 'corte', name: 'Corte', minutes: 30 }, { id: 'barba', name: 'Barba', minutes: 30 }, { id: 'combo', name: 'Corte + barba', minutes: 60 }]
  };
  const normalize = value => String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  function today(now = new Date()) {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: config.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
    const get = type => parts.find(p => p.type === type).value;
    return `${get('year')}-${get('month')}-${get('day')}`;
  }
  function addDays(date, count) {
    const d = new Date(date + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + count);
    return d.toISOString().slice(0, 10);
  }
  const weekday = date => new Date(date + 'T12:00:00Z').getUTCDay();
  const clock = minutes => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  function available(date, serviceId, bookings, now = new Date()) {
    const service = config.services.find(s => s.id === serviceId);
    const start = today(now);
    if (!service || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < start || date >= addDays(start, config.horizon) || !config.weekdays.includes(weekday(date))) return [];
    if (new Date(date + 'T12:00:00Z').toISOString().slice(0, 10) !== date) return [];
    const result = [];
    for (let minute = config.open; minute + service.minutes <= config.close; minute += 30) {
      const time = clock(minute);
      // São Paulo currently uses UTC-03:00; the prototype is scoped to this locale.
      if (new Date(`${date}T${time}:00-03:00`) <= now) continue;
      if (bookings.some(b => b.date === date && minute < b.start + b.minutes && minute + service.minutes > b.start)) continue;
      result.push({ time, start: minute });
    }
    return result;
  }
  function days(serviceId, bookings, now = new Date()) {
    return Array.from({ length: config.horizon }, (_, i) => addDays(today(now), i)).filter(date => available(date, serviceId, bookings, now).length);
  }
  function validateBooking(candidate, bookings, now = new Date()) {
    if (typeof candidate.name !== 'string' || candidate.name.trim().length < 2 || candidate.name.trim().length > 60 || !/\p{L}/u.test(candidate.name)) return { ok: false, reason: 'Informe um nome entre 2 e 60 caracteres.' };
    const service = config.services.find(s => s.id === candidate.service);
    const slot = available(candidate.date, candidate.service, bookings, now).find(s => s.start === candidate.start);
    if (!service || !slot) return { ok: false, reason: 'Esse horário não está mais disponível. Escolha outro horário livre.' };
    return { ok: true, booking: { id: candidate.id, name: candidate.name.trim(), service: service.id, date: candidate.date, start: slot.start, minutes: service.minutes } };
  }
  function intent(message) {
    const text = normalize(message);
    if (/\b(cancelar|cancela|desmarcar|desmarca)\b/.test(text)) return 'cancel';
    if (/\b(endereco|localizacao|local|onde|fica|chegar|paulista)\b/.test(text)) return 'location';
    if (/\b(funcionamento|abre|abrem|fecha|fecham|abertura|fechamento)\b|que horas/.test(text)) return 'hours';
    if (/\b(preco|precos|valor|valores|custa|quanto|pagamento|pagar|pix|estacionamento|telefone|contato)\b/.test(text)) return 'unknown';
    if (/\b(meus agendamentos|minhas reservas|minha reserva|meu agendamento|marcados)\b/.test(text)) return 'bookings';
    if (/\b(agendar|agendamento|marcar|reservar|reserva|corte|cortar|barba|horario|horarios|disponibilidade|disponivel|disponiveis|vaga|vagas)\b/.test(text)) return 'book';
    if (/^(oi|ola|bom dia|boa tarde|boa noite|opa|e ai|ajuda|menu)[!?. ]*$/.test(text)) return 'hello';
    if (/^(obrigad[oa]|valeu|obg)[!?. ]*$/.test(text)) return 'thanks';
    return 'fallback';
  }
  const api = { config, normalize, today, addDays, clock, available, days, validateBooking, intent };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SalvaCut = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
