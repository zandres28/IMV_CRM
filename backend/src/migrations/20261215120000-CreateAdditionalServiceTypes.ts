import { MigrationInterface, QueryRunner } from "typeorm";

export class CreateAdditionalServiceTypes20261215120000 implements MigrationInterface {
    name = 'CreateAdditionalServiceTypes20261215120000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            CREATE TABLE additional_service_types (
                id INT NOT NULL AUTO_INCREMENT,
                name VARCHAR(100) NOT NULL,
                isActive BOOLEAN NOT NULL DEFAULT TRUE,
                created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
                updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
                PRIMARY KEY (id),
                UNIQUE INDEX UQ_additional_service_types_name (name)
            ) ENGINE=InnoDB
        `);

        await queryRunner.query(`
            INSERT INTO additional_service_types (name) VALUES ('Netflix'), ('Tele Latino'), ('Otro')
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE additional_service_types`);
    }
}
