import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Agrega el valor 'geocoded_approx' al enum de locationSource.
 *
 * Lo usa el script `npm run geocode:installations`: cuando el proveedor solo
 * resuelve la vía (sin cruce ni placa) la coordenada sirve de borrador, pero el
 * técnico debe confirmarla. El CRM las muestra como "Geocodificado (aproximado)".
 */
export class AddApproximateLocationSource20261017140000 implements MigrationInterface {
    name = 'AddApproximateLocationSource20261017140000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            ALTER TABLE installations
            MODIFY COLUMN locationSource ENUM('manual','geocoded','geocoded_approx','gps') NULL
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        // Antes de encoger el enum hay que sacar los valores que desaparecen.
        await queryRunner.query(`
            UPDATE installations SET locationSource = 'geocoded'
            WHERE locationSource = 'geocoded_approx'
        `);

        await queryRunner.query(`
            ALTER TABLE installations
            MODIFY COLUMN locationSource ENUM('manual','geocoded','gps') NULL
        `);
    }
}
