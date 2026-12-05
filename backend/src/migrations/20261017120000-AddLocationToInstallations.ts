import { MigrationInterface, QueryRunner } from "typeorm";

export class AddLocationToInstallations20261017120000 implements MigrationInterface {
    name = 'AddLocationToInstallations20261017120000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            ALTER TABLE installations
            ADD COLUMN latitude DECIMAL(10,7) NULL,
            ADD COLUMN longitude DECIMAL(11,7) NULL,
            ADD COLUMN locationSource ENUM('manual','geocoded','gps') NULL,
            ADD COLUMN locationUpdatedAt DATETIME NULL
        `);

        // El mapa filtra por estado y solo dibuja puntos ya ubicados.
        await queryRunner.query(`
            CREATE INDEX IDX_installations_status_location
            ON installations (serviceStatus, latitude)
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX IDX_installations_status_location ON installations`);
        await queryRunner.query(`
            ALTER TABLE installations
            DROP COLUMN locationUpdatedAt,
            DROP COLUMN locationSource,
            DROP COLUMN longitude,
            DROP COLUMN latitude
        `);
    }
}
