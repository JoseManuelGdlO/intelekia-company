const BASE = 'https://places.googleapis.com/v1';
const TEXT_SEARCH_FIELD_MASK = 'places.id,places.displayName,places.formattedAddress';
const DETAILS_FIELD_MASK = 'internationalPhoneNumber,websiteUri,rating,userRatingCount,reviews';
const MAX_RESENAS = 3;

function createGooglePlaces({ apiKey, fetchImpl = (...a) => fetch(...a) }) {
  function estado() {
    return apiKey ? { ok: true } : { ok: false, motivo: 'Falta configurar GOOGLE_PLACES_API_KEY en backend/.env' };
  }

  async function llamar(ruta, { method = 'GET', fieldMask, body } = {}) {
    const check = estado();
    if (!check.ok) throw new Error(check.motivo);
    let res;
    try {
      res = await fetchImpl(`${BASE}${ruta}`, {
        method,
        headers: {
          'X-Goog-Api-Key': apiKey,
          'Content-Type': 'application/json',
          'X-Goog-FieldMask': fieldMask,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      throw new Error(`Google Places: no se pudo conectar (${err.message})`);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Google Places: respondió ${res.status}${data?.error?.message ? ` (${data.error.message})` : ''}`);
    return data;
  }

  async function buscarNegocios({ query }) {
    const data = await llamar('/places:searchText', {
      method: 'POST',
      fieldMask: TEXT_SEARCH_FIELD_MASK,
      body: { textQuery: query },
    });
    return (data.places || []).map((p) => ({
      placeId: p.id,
      nombre: p.displayName?.text || '',
      direccion: p.formattedAddress || '',
    }));
  }

  async function detalleNegocio({ placeId }) {
    const data = await llamar(`/places/${encodeURIComponent(placeId)}`, { fieldMask: DETAILS_FIELD_MASK });
    return {
      placeId,
      telefono: data.internationalPhoneNumber || null,
      sitioWeb: data.websiteUri || null,
      calificacion: typeof data.rating === 'number' ? data.rating : null,
      totalResenas: typeof data.userRatingCount === 'number' ? data.userRatingCount : null,
      resenas: (data.reviews || [])
        .slice(0, MAX_RESENAS)
        .map((r) => r.text?.text || '')
        .filter(Boolean),
    };
  }

  return { estado, buscarNegocios, detalleNegocio };
}

module.exports = { createGooglePlaces };
