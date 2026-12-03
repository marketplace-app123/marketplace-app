import snapshot from '../data/official-fairs.json';

export const tucanoAddress = 'Tucano Fiere · Strada Provinciale 1 n. 38, Codevilla (PV)';
const catalogUrl = 'https://raw.githubusercontent.com/marketplace-app123/marketplace-app/eventiefiere-market-v3/data/official-fairs.json';
const date = new Intl.DateTimeFormat('it-IT', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome' });
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;

export const officialCalendar = snapshot.source;
export const fairDate = day => date.format(new Date(day + 'T12:00:00Z'));

function upcoming(events) {
  const cutoff = today.format(new Date());
  return events.flatMap(event => {
    const days = event.days.filter(day => day >= cutoff);
    return days.length ? [{ ...event, days }] : [];
  });
}

export function bundledFairs() {
  return upcoming(snapshot.events);
}

export async function publishedFairs() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    return await fetchCalendar(controller.signal);
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchCalendar(signal) {
  const response = await fetch(catalogUrl, { signal });
  if (!response.ok) throw new Error('Calendario temporaneamente indisponibile');
  const data = await response.json();
  if (data.source !== officialCalendar || !Array.isArray(data.events) ||
      !data.events.every(event => typeof event.id === 'string' && typeof event.name === 'string' &&
        Array.isArray(event.days) && event.days.every(day => dayPattern.test(day) && Number.isFinite(Date.parse(day))))) {
    throw new Error('Calendario ufficiale non riconosciuto');
  }
  return upcoming(data.events);
}
