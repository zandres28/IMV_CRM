/**
 * Llena las coordenadas de las instalaciones a partir de la dirección del cliente.
 *
 *   npm run geocode:installations -- --dry-run --limit 5   # revisa sin guardar
 *   npm run geocode:installations                          # guarda lo exacto y lo aproximado
 *   npm run geocode:installations -- --min-precision=exacta
 *   npm run geocode:installations -- --force                # re-geocodifica las que ya tienen punto
 *   npm run geocode:installations -- --provider=nominatim
 *
 * Proveedor por defecto: Google Geocoding si GOOGLE_MAPS_API_KEY está definida en
 * el entorno; si no, Nominatim (OSM), que en direcciones colombianas suele resolver
 * solo la vía y por eso queda marcado como 'geocoded_approx'.
 *
 * Idempotente: omite las instalaciones que ya tienen coordenada salvo --force.
 */

import 'reflect-metadata';
import { AppDataSource } from '../config/database';
import { Installation } from '../entities/Installation';
import {
    GeocodePrecision,
    GeocodeProvider,
    GeocodingService,
    PRECISION_RANK,
} from '../services/GeocodingService';

interface Options {
    dryRun: boolean;
    force: boolean;
    limit: number | null;
    minPrecision: GeocodePrecision;
    provider?: GeocodeProvider;
}

interface RowReport {
    installationId: number;
    clientId: number | null;
    clientName: string;
    address: string;
    query: string;
    precision: GeocodePrecision | null;
    district: string | null;
    latitude: number | null;
    longitude: number | null;
    saved: boolean;
    reason: string;
}

const parseArgs = (argv: string[]): Options => {
    const get = (flag: string) => argv.find((arg) => arg.startsWith(`--${flag}=`))?.split('=')[1];
    const minPrecision = (get('min-precision') ?? 'aproximada') as GeocodePrecision;

    if (!['exacta', 'aproximada', 'centro'].includes(minPrecision)) {
        throw new Error(`--min-precision inválido: ${minPrecision} (use exacta | aproximada | centro)`);
    }

    const provider = get('provider') as GeocodeProvider | undefined;
    if (provider && !['google', 'nominatim'].includes(provider)) {
        throw new Error(`--provider inválido: ${provider} (use google | nominatim)`);
    }

    const limit = get('limit');

    return {
        dryRun: argv.includes('--dry-run'),
        force: argv.includes('--force'),
        limit: limit ? Number(limit) : null,
        minPrecision,
        provider,
    };
};

const humanPrecision = (precision: GeocodePrecision | null) =>
    ({ exacta: 'exacta', aproximada: 'aprox.', centro: 'centro' } as Record<string, string>)[precision ?? ''] ?? '-';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const main = async () => {
    const options = parseArgs(process.argv.slice(2));
    const provider = options.provider ?? GeocodingService.getProvider();
    const delayMs = provider === 'nominatim' ? 1200 : 120;

    console.log(`Proveedor: ${provider}${provider === 'nominatim' ? ' (OpenStreetMap, sin key)' : ''}`);
    console.log(
        `Modo: ${options.dryRun ? 'DRY-RUN (no guarda)' : 'ESCRITURA'} · precisión mínima: ${
            options.minPrecision
        } · ${options.force ? 're-geocodifica todo' : 'solo sin coordenada'}\n`
    );

    if (provider === 'google' && !process.env.GOOGLE_MAPS_API_KEY) {
        console.warn('  ⚠ GOOGLE_MAPS_API_KEY no está configurada: se usará Google igual y fallará.\n');
    }

    await AppDataSource.initialize();
    const repository = AppDataSource.getRepository(Installation);

    const installations = await repository.find({
        where: { isDeleted: false },
        relations: ['client'],
        order: { id: 'ASC' },
    });

    const pending = installations
        .filter((installation) => options.force || installation.latitude === null || installation.latitude === undefined)
        .filter((installation) => !!installation.client?.installationAddress)
        .slice(0, options.limit ?? undefined);

    const omitted = installations.filter(
        (installation) => !options.force && installation.latitude !== null && installation.latitude !== undefined
    ).length;

    console.log(
        `Instalaciones activas: ${installations.length} · por geocodificar: ${pending.length} · ya ubicadas (omitidas): ${omitted}\n`
    );

    const reports: RowReport[] = [];
    const minRank = PRECISION_RANK[options.minPrecision];

    for (let index = 0; index < pending.length; index++) {
        const installation = pending[index];
        const client = installation.client;
        const address = [client?.installationAddress, client?.city, 'Colombia'].filter(Boolean).join(', ');
        const clientName = (client?.fullName ?? '').trim();

        const report: RowReport = {
            installationId: installation.id,
            clientId: client?.id ?? null,
            clientName,
            address: client?.installationAddress ?? '',
            query: address,
            precision: null,
            district: null,
            latitude: null,
            longitude: null,
            saved: false,
            reason: '',
        };

        try {
            const { query, results } = await GeocodingService.search(address, { provider });
            report.query = query;

            const best = results.find((result) => PRECISION_RANK[result.precision] >= minRank);

            if (!best) {
                report.reason = results.length
                    ? `sin resultado >= ${options.minPrecision} (mejor: ${results[0].precision})`
                    : 'sin resultados';
            } else {
                report.precision = best.precision;
                report.district = best.district;
                report.latitude = best.latitude;
                report.longitude = best.longitude;
                report.reason = best.label.slice(0, 70);

                if (!options.dryRun) {
                    installation.latitude = best.latitude;
                    installation.longitude = best.longitude;
                    installation.locationSource = best.precision === 'exacta' ? 'geocoded' : 'geocoded_approx';
                    installation.locationUpdatedAt = new Date();
                    await repository.save(installation);
                }
                report.saved = true;
            }
        } catch (error: any) {
            report.reason = `error: ${String(error?.message ?? error).slice(0, 90)}`;
        }

        reports.push(report);
        const counter = `${String(index + 1).padStart(3)}/${pending.length}`;
        const status = report.saved ? `OK  ${humanPrecision(report.precision)}` : `SKIP`;
        console.log(
            `[${counter}] inst ${String(report.installationId).padStart(3)} ${status.padEnd(10)} ${report.address.padEnd(
                30
            )} ${report.latitude !== null ? `${report.latitude.toFixed(6)}, ${report.longitude!.toFixed(6)}` : ''}`
        );
        if (!report.saved) console.log(`             └ ${report.reason}`);

        if (index < pending.length - 1) await sleep(delayMs);
    }

    const saved = reports.filter((report) => report.saved);
    const exact = saved.filter((report) => report.precision === 'exacta').length;
    const skipped = reports.filter((report) => !report.saved);

    console.log(`\n=== Resumen ===`);
    console.log(`Guardadas: ${options.dryRun ? 0 : saved.length}${options.dryRun ? ` (dry-run: ${saved.length} candidatas)` : ''}`);
    console.log(`  · exactas: ${exact} → locationSource='geocoded'`);
    console.log(`  · aproximadas: ${saved.length - exact} → locationSource='geocoded_approx'`);
    console.log(`Omitidas por dirección ausente o ya ubicadas: ${installations.length - pending.length}`);

    if (skipped.length) {
        console.log(`\nRequieren ubicación manual (${skipped.length}):`);
        skipped.forEach((report) =>
            console.log(`  · inst ${report.installationId} ${report.clientName} — ${report.address || 'sin dirección'}: ${report.reason}`)
        );
    }

    await AppDataSource.destroy();
};

main().catch((error) => {
    console.error('Falló la geocodificación:', error);
    process.exit(1);
});
