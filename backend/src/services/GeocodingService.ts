/**
 * Geocodificación de direcciones de instalación.
 *
 * Proveedores:
 *  - Google Geocoding (si existe GOOGLE_MAPS_API_KEY). Es el único que resuelve bien
 *    las direcciones colombianas "Calle 14 # 40B - 05" (calle + cruce + placa).
 *  - Nominatim (OpenStreetMap) como respaldo sin API key. Resuelve la calle pero
 *    suele ignorar el cruce, así que sus resultados se marcan como aproximados.
 */

export type GeocodePrecision = 'exacta' | 'aproximada' | 'centro';
export type GeocodeProvider = 'google' | 'nominatim';

export interface GeocodeSuggestion {
    label: string;
    latitude: number;
    longitude: number;
    /** exacta = placa/casa · aproximada = centro de manzana o vía · centro = solo ciudad/barrio */
    precision: GeocodePrecision;
    provider: GeocodeProvider;
    /** Barrio o comuna reportado por el proveedor (para auditar precisión en lote). */
    district: string | null;
}

const USER_AGENT = 'NexumCRM/1.0 (CRM ISP; geocodificacion de instalaciones)';
const TIMEOUT_MS = 12000;

/** Orden de precisión para filtrar: centro < aproximada < exacta */
export const PRECISION_RANK: Record<GeocodePrecision, number> = {
    centro: 0,
    aproximada: 1,
    exacta: 2,
};

const VIA_LONG: Record<string, string> = {
    CLL: 'Calle',
    CL: 'Calle',
    CALLE: 'Calle',
    CRA: 'Carrera',
    KR: 'Carrera',
    CARRERA: 'Carrera',
    AV: 'Avenida',
    AVDA: 'Avenida',
    AVENIDA: 'Avenida',
    DIAG: 'Diagonal',
    DIAGONAL: 'Diagonal',
    TRANS: 'Transversal',
    TRANSVERSAL: 'Transversal',
    TV: 'Transversal',
    CIR: 'Circular',
    CIRCULAR: 'Circular',
};

/** Palabras que empiezan la parte interna del inmueble (se descarta todo lo que sigue). */
const INTERIOR_KEYWORDS = /\b(APTO|APARTAMENTO|APT|AP|PISO|TORRE|TR|BLOQUE|BL|INTERIOR|INT|CASA|CS|MZ|MANZANA|LOTE|LOCAL|OFICINA|OF)\b/i;

const cleanToken = (value: string) => value.replace(/\s+/g, '').toUpperCase();

/** "CLL 12b #47 - 25" -> "Calle 12B # 47-25" */
export const normalizeAddress = (raw: string): string => {
    const input = (raw || '').trim();
    if (!input) return '';

    // Recorta la parte interna (apto, piso, torre, ...) antes de normalizar
    const interior = input.replace(/\.\s/g, '. ').split(INTERIOR_KEYWORDS)[0];
    const upper = interior.toUpperCase();

    // Vía + número, cruzamiento y placa. El guion es opcional: hay direcciones
    // escritas como "Calle 14 # 13c 47" o "Calle 14 # 41A40". La letra va pegada
    // al número (sin \s*) para no confundir la placa con un texto que la sigue
    // ("CLL 11A # 51 - 09 C19" -> placa 09, no 09C).
    const match = upper.match(
        /(CLL|CL|CALLE|CRA|KR|CARRERA|AV|AVDA|AVENIDA|DIAG|DIAGONAL|TRANS|TRANSVERSAL|TV|CIR|CIRCULAR)\.?\s*(\d+)\s*([A-Z]{0,2})\s*(?:#|NO|NUM|N°)?\s*(\d+)\s*([A-Z]{0,2})\s*(?:[-–]\s*)?(\d+)([A-Z]{0,2})/
    );

    if (!match) {
        // Sin formato reconocible: se limpian separadores y se deja tal cual
        return upper.replace(/#\s*/g, '# ').replace(/\s*-\s*/g, ' - ').replace(/\s+/g, ' ').trim();
    }

    const via = VIA_LONG[match[1].replace(/\./g, '')] || match[1];
    const viaNumero = cleanToken(match[2]) + cleanToken(match[3]);
    const cruce = cleanToken(match[4]) + cleanToken(match[5]);
    const placa = cleanToken(match[6]) + cleanToken(match[7]);

    return `${via} ${viaNumero} # ${cruce}-${placa}`;
};

export class GeocodingService {
    /** Google si hay key configurada; si no, Nominatim. */
    static getProvider(): GeocodeProvider {
        return process.env.GOOGLE_MAPS_API_KEY ? 'google' : 'nominatim';
    }

    /**
     * Devuelve sugerencias ordenadas por precisión. `address` puede venir cruda:
     * se normaliza antes de consultar.
     */
    static async search(
        rawAddress: string,
        options: { provider?: GeocodeProvider; limit?: number } = {}
    ): Promise<{ query: string; provider: GeocodeProvider; results: GeocodeSuggestion[] }> {
        const provider = options.provider ?? GeocodingService.getProvider();
        const limit = options.limit ?? 5;
        const normalized = normalizeAddress(rawAddress);
        const query = `${normalized}, Colombia`;

        const results =
            provider === 'google'
                ? await GeocodingService.searchGoogle(query, limit)
                : await GeocodingService.searchNominatim(query, limit);

        return { query, provider, results: results.sort((a, b) => PRECISION_RANK[b.precision] - PRECISION_RANK[a.precision]) };
    }

    private static async searchGoogle(query: string, limit: number): Promise<GeocodeSuggestion[]> {
        const key = process.env.GOOGLE_MAPS_API_KEY;
        if (!key) throw new Error('GOOGLE_MAPS_API_KEY no está configurada');

        const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
        url.searchParams.set('address', query);
        url.searchParams.set('components', 'country:CO');
        url.searchParams.set('language', 'es');
        url.searchParams.set('region', 'co');
        url.searchParams.set('key', key);

        const payload = await GeocodingService.fetchJson<{
            status: string;
            error_message?: string;
            results?: Array<{
                formatted_address: string;
                partial_match?: boolean;
                types?: string[];
                geometry: { location: { lat: number; lng: number }; location_type?: string };
                address_components?: Array<{ long_name: string; types: string[] }>;
            }>;
        }>(url.toString(), 'Google Geocoding', { method: 'GET' });

        if (payload.status === 'ZERO_RESULTS') return [];
        if (payload.status !== 'OK') {
            throw new Error(`Google Geocoding respondió ${payload.status}${payload.error_message ? `: ${payload.error_message}` : ''}`);
        }

        return (payload.results ?? []).slice(0, limit).map((item) => {
            const components = item.address_components ?? [];
            const pick = (type: string) => components.find((c) => c.types.includes(type))?.long_name ?? null;
            const district =
                pick('sublocality_level_1') || pick('neighborhood') || pick('sublocality') || pick('locality');

            return {
                label: item.formatted_address,
                latitude: item.geometry.location.lat,
                longitude: item.geometry.location.lng,
                precision: GeocodingService.googlePrecision(item.geometry.location_type, item.partial_match),
                provider: 'google' as GeocodeProvider,
                district,
            };
        });
    }

    private static googlePrecision(locationType?: string, partialMatch?: boolean): GeocodePrecision {
        // partial_match significa que Google ignoró o cambió parte de la dirección
        if (partialMatch) return 'centro';
        switch (locationType) {
            case 'ROOFTOP':
            case 'RANGE_INTERPOLATED':
                return 'exacta';
            case 'GEOMETRIC_CENTER':
                return 'aproximada';
            default:
                return 'centro';
        }
    }

    private static async searchNominatim(query: string, limit: number): Promise<GeocodeSuggestion[]> {
        const url = new URL('https://nominatim.openstreetmap.org/search');
        url.searchParams.set('q', query);
        url.searchParams.set('format', 'jsonv2');
        url.searchParams.set('limit', String(limit));
        url.searchParams.set('countrycodes', 'co');
        url.searchParams.set('addressdetails', '1');

        const payload = await GeocodingService.fetchJson<
            Array<{
                lat: string;
                lon: string;
                display_name: string;
                type?: string;
                class?: string;
                importance?: number;
                address?: Record<string, string>;
            }>
        >(url.toString(), 'Nominatim', {
            headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'es' },
        });

        return payload
            .map((item) => {
                const address = item.address ?? {};
                return {
                    label: item.display_name,
                    latitude: Number(item.lat),
                    longitude: Number(item.lon),
                    // Nominatim ignora el cruce/placa en Colombia: casi todo es aproximado
                    precision: (item.type === 'house' || item.type === 'building' ? 'exacta' : 'aproximada') as GeocodePrecision,
                    provider: 'nominatim' as GeocodeProvider,
                    district: address.suburb ?? address.neighbourhood ?? address.city_district ?? address.city ?? null,
                };
            })
            .filter((item) => Number.isFinite(item.latitude) && Number.isFinite(item.longitude));
    }

    private static async fetchJson<T>(url: string, providerLabel: string, init: RequestInit = {}): Promise<T> {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

        try {
            const response = await fetch(url, {
                ...init,
                headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'es', ...(init.headers ?? {}) },
                signal: controller.signal,
            });

            if (!response.ok) {
                throw new Error(`${providerLabel} respondió HTTP ${response.status}`);
            }

            return (await response.json()) as T;
        } catch (error: any) {
            if (error?.name === 'AbortError') {
                throw new Error(`${providerLabel} no respondió en ${TIMEOUT_MS / 1000}s`);
            }
            throw error;
        } finally {
            clearTimeout(timer);
        }
    }
}
