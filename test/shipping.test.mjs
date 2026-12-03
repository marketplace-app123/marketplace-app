import test from 'node:test';
import assert from 'node:assert/strict';
import { sendcloud } from '../backend/shipping/sendcloud.mjs';

test('quotes use Italian CAP, package measurements and authoritative EUR totals', async () => {
  const options = code => ({ code, name: code, carrier: { code:'mio-corriere' }, requirements: {}, quotes: [] });
  const result = sendcloud({
    apiKey: 'fixture', apiSecret: 'example',
    request: async (target, spec) => {
      if (target.pathname.endsWith('/service-points')) {
        assert.equal(target.searchParams.get('address_postal_code'),'00144');
        return Response.json({ data:{ results:[
          { id:12345, name:'Punto di prova', address:{ country_code:'IT' }, carrier:{ code:'mio-corriere' } },
          { id:12346, is_expired:true, address:{ country_code:'IT' } },
        ] } });
      }
      assert.equal(target.href,'https://panel.sendcloud.sc/api/v3/shipping-options');
      assert.equal(spec.method,'POST');
      const body = JSON.parse(spec.body);
      assert.equal(body.from_address.postal_code,'27050');
      assert.equal(body.to_address.postal_code,'00144');
      assert.equal(body.parcels[0].weight.value,'2.450');
      if (body.functionalities.last_mile === 'service_point') {
        assert.equal(body.to_service_point.id,'12345');
      } else {
        assert.equal(body.functionalities.last_mile,'home_delivery');
        assert.equal(body.to_service_point, undefined);
      }
      const priced = (code, value, currency) => ({ ...options(code), quotes:[{ price:{ total:{ value,currency } } }] });
      const pickup = { ...priced('P','4.00','EUR'), requirements: { is_service_point_required:true } };
      return Response.json({ data:[
        options('unknown'), priced('B','12.00','EUR'), priced('A','7.50','EUR'),
        priced('X','2.50','GBP'), priced('','1.00','EUR'), pickup,
      ] });
    },
  });
  const input = {
    fromPostalCode:'27050',toPostalCode:'00144',delivery:'pickup',servicePointId:'12345',
    packages:[{ weightGrams:2450,lengthCm:30,widthCm:20,heightCm:10 }],
  };
  const pickupRates = await result.rates(input);
  assert.deepEqual(pickupRates.map(item => [item.id,item.cents]),[['P',400],['A',750],['B',1200]]);
  assert.ok(pickupRates.every(item => item.pickupPointName === 'Punto di prova'));
  assert.deepEqual((await result.rates({ ...input,delivery:'home' })).map(item => item.id),['A','B']);
  await assert.rejects(result.rates({ ...input,toPostalCode:'144' }),/CAP/);
  await assert.rejects(result.rates({ ...input,servicePointId:null }),/ritiro/);
  await assert.rejects(result.rates({ ...input,servicePointId:'12346' }),/non disponibile/);
  await assert.rejects(result.rates({ ...input,servicePointId:'99999' }),/non disponibile/);

});

test('pickup search skips expired points and tracking discards private provider fields', async () => {
  const client = sendcloud({
    apiKey:'fixture',apiSecret:'example',
    request: async url => {
      if (url.pathname.endsWith('/service-points')) {
        assert.equal(url.searchParams.get('country_code'),'IT');
        assert.equal(url.searchParams.get('address_postal_code'),'00144');
        assert.deepEqual(url.searchParams.getAll('carrier_code'),['a','b']);
        return Response.json({ data:{ results:[
          { id:1,name:'Punto A',address:{ country_code:'IT' },general_shop_type:'locker' },
          { id:2,is_expired:true,address:{ country_code:'IT' } },
        ] } });
      }
      assert.equal(url.pathname,'/api/v3/parcels/tracking/TEST-123');
      return Response.json({ from_address:{ email:'private@example.test' },
        events:[{ phase:'delivered',status_type:'success' }] });
    },
  });
  assert.equal((await client.servicePoints({ postal:'00144',carriers:['a','b'] })).length,1);
  assert.deepEqual(await client.tracking('TEST-123'),[{ at:undefined,phase:'delivered',exception:undefined,status:'success' }]);
  await assert.rejects(client.tracking('../something'),/non valido/);
});
