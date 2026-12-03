import { parsePrice } from '../../src/market-rules.mjs';

const api = 'https://panel.sendcloud.sc/api/v3/';
const cap = /^\d{5}$/;
const carrierPattern = /^[a-z0-9][a-z0-9_-]{0,40}$/;
const deliveryType = { home: 'home_delivery', pickup: 'service_point' };

export class ShippingInputError extends Error {}

function postalCode(value) {
  if (typeof value !== 'string' || !cap.test(value)) throw new ShippingInputError('Inserisci un CAP italiano valido.');
  return value;
}

function parcel(input) {
  const { weightGrams, lengthCm, widthCm, heightCm } = input ?? {};
  const values = [weightGrams, lengthCm, widthCm, heightCm];
  if (!values.every(value => Number.isSafeInteger(value) && value > 0) ||
      weightGrams > 50000 || Math.max(lengthCm,widthCm,heightCm) > 250) {
    throw new ShippingInputError('Peso o dimensioni del pacco non validi.');
  }
  return {
    weight: { value: (weightGrams / 1000).toFixed(3), unit: 'kg' },
    dimensions: { length: String(lengthCm), width: String(widthCm), height: String(heightCm), unit: 'cm' },
  };
}

function quote(item, delivery) {
  const requiresServicePoint = item.requirements?.is_service_point_required === true;
  if (typeof item.code !== 'string' || !item.code.trim() ||
      (delivery === 'home' && requiresServicePoint)) return null;
  const options = item.quotes ?? [];
  const total = options.length === 1 ? options[0].price?.total : null;
  if (item.quote_error || total?.currency !== 'EUR' || typeof total.value !== 'string' ||
      !/^\d{1,7}(?:\.\d{1,2})?$/.test(total.value)) return null;
  return {
    id: item.code,
    name: item.name,
    carrier: item.carrier?.code,
    cents: parsePrice(total.value),
    requiresServicePoint,
  };
}

export function sendcloud({ apiKey, apiSecret, request = fetch }) {
  if (!apiKey || !apiSecret) throw new Error('Credenziali Sendcloud mancanti.');
  const authorization = 'Basic ' + Buffer.from(apiKey + ':' + apiSecret).toString('base64');

  async function call(path, { method = 'GET', body } = {}) {
    const response = await request(new URL(path, api), {
      method,
      headers: { Authorization: authorization, Accept: 'application/json',
        ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error('Sendcloud HTTP ' + response.status);
    return response.json();
  }

  async function servicePoints({ postal, carriers = [] }) {
    if (!Array.isArray(carriers) || carriers.length > 12 || carriers.some(code => typeof code !== 'string' || !carrierPattern.test(code))) {
      throw new ShippingInputError('Elenco corrieri non valido.');
    }
    const params = new URLSearchParams({ country_code: 'IT', address_postal_code: postalCode(postal), limit: '20' });
    if (carriers.length) carriers.forEach(code => params.append('carrier_code',code));
    else params.set('use_integration_carriers','true');
    const { data } = await call('service-points?' + params);
    return (data?.results ?? [])
      .filter(point => /^\d{1,20}$/.test(String(point.id ?? '')) && !point.is_expired && point.address?.country_code === 'IT')
      .map(point => ({
        id: String(point.id), name: point.name, carrier: point.carrier?.code,
        type: point.general_shop_type, address: point.address, position: point.position,
      }));
  }

  return {
    async rates({ fromPostalCode, toPostalCode, packages, delivery, servicePointId }) {
      if (!Array.isArray(packages) || packages.length < 1 || packages.length > 6 ||
          !Object.hasOwn(deliveryType,delivery)) throw new ShippingInputError('Configurazione spedizione non valida.');
      if (delivery === 'pickup' && !/^\d{1,20}$/.test(String(servicePointId ?? ''))) {
        throw new ShippingInputError('Seleziona un punto di ritiro.');
      }
      const originPostal = postalCode(fromPostalCode);
      const destinationPostal = postalCode(toPostalCode);
      const parcels = packages.map(parcel);
      const point = delivery === 'pickup'
        ? (await servicePoints({ postal: destinationPostal })).find(item => item.id === String(servicePointId))
        : null;
      if (delivery === 'pickup' && !point) {
        throw new ShippingInputError('Punto di ritiro non disponibile. Ripeti la ricerca.');
      }
      const body = {
        from_address: { country_code: 'IT', postal_code: originPostal },
        to_address: { country_code: 'IT', postal_code: destinationPostal },
        parcels,
        functionalities: { last_mile: deliveryType[delivery] },
        calculate_quotes: true,
        ...(delivery === 'pickup' && { to_service_point: { id: String(servicePointId) } }),
      };
      const { data } = await call('shipping-options', { method: 'POST', body });
      return (data ?? []).map(item => quote(item, delivery))
        .filter(rate => rate && (!point?.carrier || point.carrier === rate.carrier))
        .sort((a,b) => a.cents - b.cents)
        .map(rate => point && typeof point.name === 'string'
          ? { ...rate, pickupPointName: point.name.trim().slice(0,160) || null }
          : rate);
    },

    servicePoints,

    async tracking(trackingCode) {
      if (typeof trackingCode !== 'string' || !/^[a-z0-9][a-z0-9 ._-]{0,79}$/i.test(trackingCode)) {
        throw new Error('Codice di tracciamento non valido.');
      }
      const data = await call('parcels/tracking/' + encodeURIComponent(trackingCode) + '?exclude_informative_events=true');
      return (data.events ?? []).map(event => ({
        at: event.event_at, phase: event.phase, exception: event.exception, status: event.status_type,
      }));
    },
  };
}
