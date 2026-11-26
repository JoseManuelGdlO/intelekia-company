const test = require('node:test');
const assert = require('node:assert/strict');
const { createGooglePlaces } = require('../lib/googlePlaces');

test('estado explica qué falta', () => {
  assert.deepEqual(createGooglePlaces({ apiKey: 'k' }).estado(), { ok: true });
  assert.match(createGooglePlaces({ apiKey: '' }).estado().motivo, /GOOGLE_PLACES_API_KEY/);
});

test('buscarNegocios manda el textQuery correcto y mapea los resultados', async () => {
  const llamadas = [];
  const fetchImpl = async (url, opts) => {
    llamadas.push({ url, method: opts.method, headers: opts.headers, body: JSON.parse(opts.body) });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        places: [
          { id: 'ChIJ1', displayName: { text: 'Consultorio Dental Sonrisas' }, formattedAddress: 'Calle 1, Durango' },
        ],
      }),
    };
  };
  const client = createGooglePlaces({ apiKey: 'k', fetchImpl });
  const resultado = await client.buscarNegocios({ query: 'consultorio dental en Durango, México' });

  assert.deepEqual(resultado, [{ placeId: 'ChIJ1', nombre: 'Consultorio Dental Sonrisas', direccion: 'Calle 1, Durango' }]);
  assert.equal(llamadas[0].url, 'https://places.googleapis.com/v1/places:searchText');
  assert.equal(llamadas[0].method, 'POST');
  assert.equal(llamadas[0].headers['X-Goog-Api-Key'], 'k');
  assert.equal(llamadas[0].headers['X-Goog-FieldMask'], 'places.id,places.displayName,places.formattedAddress');
  assert.deepEqual(llamadas[0].body, { textQuery: 'consultorio dental en Durango, México' });
});

test('buscarNegocios devuelve arreglo vacío cuando Google no regresa "places"', async () => {
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({}) });
  const client = createGooglePlaces({ apiKey: 'k', fetchImpl });
  assert.deepEqual(await client.buscarNegocios({ query: 'x' }), []);
});

test('detalleNegocio mapea teléfono, sitio web, calificación y hasta 3 reseñas', async () => {
  const llamadas = [];
  const fetchImpl = async (url, opts) => {
    llamadas.push({ url, headers: opts.headers });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        internationalPhoneNumber: '+52 618 123 4567',
        websiteUri: 'https://sonrisas.example.com',
        rating: 4.2,
        userRatingCount: 18,
        reviews: [
          { text: { text: 'Muy buena atención' } },
          { text: { text: 'Se tardan en contestar el teléfono' } },
          { text: { text: 'Excelente servicio' } },
          { text: { text: 'Una reseña de más que no debe aparecer' } },
        ],
      }),
    };
  };
  const client = createGooglePlaces({ apiKey: 'k', fetchImpl });
  const detalle = await client.detalleNegocio({ placeId: 'ChIJ1' });

  assert.deepEqual(detalle, {
    placeId: 'ChIJ1',
    telefono: '+52 618 123 4567',
    sitioWeb: 'https://sonrisas.example.com',
    calificacion: 4.2,
    totalResenas: 18,
    resenas: ['Muy buena atención', 'Se tardan en contestar el teléfono', 'Excelente servicio'],
  });
  assert.equal(llamadas[0].url, 'https://places.googleapis.com/v1/places/ChIJ1');
  assert.equal(llamadas[0].headers['X-Goog-FieldMask'], 'internationalPhoneNumber,websiteUri,rating,userRatingCount,reviews');
});

test('detalleNegocio pone telefono null cuando Google no lo tiene', async () => {
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({ rating: 3.5 }) });
  const client = createGooglePlaces({ apiKey: 'k', fetchImpl });
  const detalle = await client.detalleNegocio({ placeId: 'ChIJ2' });
  assert.equal(detalle.telefono, null);
  assert.equal(detalle.sitioWeb, null);
  assert.equal(detalle.totalResenas, null);
  assert.deepEqual(detalle.resenas, []);
});

test('lanza con prefijo Google Places si falta la API key, sin llamar a fetch', async () => {
  let llamado = false;
  const fetchImpl = async () => { llamado = true; return { ok: true, status: 200, json: async () => ({}) }; };
  await assert.rejects(createGooglePlaces({ apiKey: '', fetchImpl }).buscarNegocios({ query: 'x' }), /GOOGLE_PLACES_API_KEY/);
  assert.equal(llamado, false);
});

test('lanza con prefijo Google Places si la API responde error', async () => {
  const fetchImpl = async () => ({ ok: false, status: 403, json: async () => ({ error: { message: 'API key not valid' } }) });
  await assert.rejects(
    createGooglePlaces({ apiKey: 'k', fetchImpl }).buscarNegocios({ query: 'x' }),
    /Google Places: respondió 403 \(API key not valid\)/
  );
});

test('lanza con prefijo Google Places si no hay conexión', async () => {
  const fetchImpl = async () => { throw new Error('ECONNRESET'); };
  await assert.rejects(createGooglePlaces({ apiKey: 'k', fetchImpl }).detalleNegocio({ placeId: 'ChIJ1' }), /Google Places: no se pudo conectar \(ECONNRESET\)/);
});
