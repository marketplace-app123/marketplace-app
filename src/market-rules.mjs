export const categories = [
  'Moda', 'Casa', 'Antiquariato', 'Modernariato', 'Vintage', 'Collezionismo',
  'Giocattoli', 'Elettronica', 'Artigianato', 'Libri', 'Vinili', 'Altro',
];

export function parsePrice(value) {
  if (!/^\d{1,7}(?:[.,]\d{1,2})?$/.test(value.trim())) {
    throw new Error('Inserisci un prezzo valido in euro.');
  }
  const [whole, fraction = ''] = value.trim().split(/[.,]/);
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (cents > 100_000_000) throw new Error('Il prezzo supera il limite consentito.');
  return cents;
}

export function listingInput(input) {
  const title = input.title.trim();
  const description = input.description.trim();
  const city = input.city.trim();
  if (title.length < 3 || title.length > 120 || !description || description.length > 5000 ||
      city.length < 2 || city.length > 100 || !categories.includes(input.category) ||
      !['sale', 'wanted', 'lot'].includes(input.kind)) {
    throw new Error('Controlla titolo, descrizione, città, categoria e tipo di annuncio.');
  }
  return { title, description, city, category: input.category, kind: input.kind, price_cents: parsePrice(input.price) };
}

export function protectionFee(priceCents, { basisPoints = 500, fixedCents = 70 } = {}) {
  if (![priceCents, basisPoints, fixedCents].every(Number.isSafeInteger) ||
      priceCents < 0 || priceCents > 100_000_000 || basisPoints < 0 || basisPoints > 10_000 ||
      fixedCents < 0 || fixedCents > 100_000_000) throw new RangeError('Importi non validi');
  return Math.floor((priceCents * basisPoints + 5000) / 10000) + fixedCents;
}
