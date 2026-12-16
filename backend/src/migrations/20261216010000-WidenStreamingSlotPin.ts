import { MigrationInterface, QueryRunner } from "typeorm";

export class WidenStreamingSlotPin20261216010000 implements MigrationInterface {
    name = 'WidenStreamingSlotPin20261216010000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        // Prime Video usa PIN de 5 dígitos; Netflix sigue con 4
        await queryRunner.query(`ALTER TABLE netflix_slots MODIFY COLUMN pin VARCHAR(5) NOT NULL`);
        await queryRunner.query(`
            UPDATE netflix_slots s
            JOIN netflix_accounts a ON a.id = s.accountId
            SET s.pin = LPAD(s.pin, 5, '0')
            WHERE a.platform = 'prime_video' AND CHAR_LENGTH(s.pin) < 5
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE netflix_slots MODIFY COLUMN pin VARCHAR(4) NOT NULL`);
    }
}
