import { MigrationInterface, QueryRunner } from "typeorm";

export class AddPlatformToNetflixAccounts20261216000000 implements MigrationInterface {
    name = 'AddPlatformToNetflixAccounts20261216000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            ALTER TABLE netflix_accounts
            ADD COLUMN platform VARCHAR(50) NOT NULL DEFAULT 'netflix' AFTER email,
            ADD INDEX IDX_netflix_accounts_platform (platform)
        `);

        await queryRunner.query(`
            INSERT INTO additional_service_types (name)
            SELECT 'Prime Video'
            WHERE NOT EXISTS (SELECT 1 FROM additional_service_types WHERE name = 'Prime Video')
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE netflix_accounts DROP INDEX IDX_netflix_accounts_platform, DROP COLUMN platform`);
        await queryRunner.query(`DELETE FROM additional_service_types WHERE name = 'Prime Video'`);
    }
}
