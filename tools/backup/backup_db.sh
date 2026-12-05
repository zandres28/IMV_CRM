#!/bin/bash

# Script de Backup Manual de Base de Datos
# Uso: ./backup_db.sh

set -e

# Configuración
DB_CONTAINER="imv_crm-db-1"
DB_USER="root"
# El password se toma del propio contenedor: el literal que había antes quedó obsoleto
# y hacía fallar el dump (creaba un .gz vacío).
DB_PASSWORD=$(docker exec "$DB_CONTAINER" sh -c 'printf "%s" "$MYSQL_ROOT_PASSWORD"')
[ -n "$DB_PASSWORD" ] || { echo "❌ No pude leer MYSQL_ROOT_PASSWORD de $DB_CONTAINER"; exit 1; }
DB_NAME="imv_crm"
BACKUP_DIR="./backups"
DATE=$(date +"%Y%m%d_%H%M%S")
BACKUP_FILE="${BACKUP_DIR}/backup_${DB_NAME}_${DATE}.sql"

# Crear directorio de backups si no existe
mkdir -p "$BACKUP_DIR"

echo "========================================="
echo "🔄 Iniciando backup de base de datos..."
echo "========================================="
echo "Fecha: $(date)"
echo "Base de datos: $DB_NAME"
echo "Archivo: $BACKUP_FILE"
echo ""

# Realizar el backup
docker exec $DB_CONTAINER mysqldump \
    -u $DB_USER \
    -p$DB_PASSWORD \
    --single-transaction \
    --routines \
    --triggers \
    --events \
    $DB_NAME > "$BACKUP_FILE"

# Comprimir el backup
echo "📦 Comprimiendo backup..."
gzip "$BACKUP_FILE"
BACKUP_FILE="${BACKUP_FILE}.gz"

# Un dump vacío es el modo de falla silenciosa: validar antes de dar por bueno el backup
gzip -t "$BACKUP_FILE" || { echo "❌ gzip inválido: $BACKUP_FILE"; exit 1; }
zcat "$BACKUP_FILE" | grep -q "CREATE TABLE" || { echo "❌ Dump sin tablas: $BACKUP_FILE"; rm -f "$BACKUP_FILE"; exit 1; }

# Obtener tamaño del archivo
SIZE=$(du -h "$BACKUP_FILE" | cut -f1)

echo ""
echo "========================================="
echo "✅ Backup completado exitosamente!"
echo "========================================="
echo "Archivo: $BACKUP_FILE"
echo "Tamaño: $SIZE"
echo ""

# Limpiar backups antiguos (mantener los últimos 30)
echo "🧹 Limpiando backups antiguos (manteniendo los últimos 30)..."
cd "$BACKUP_DIR"
ls -t backup_*.sql.gz 2>/dev/null | tail -n +31 | xargs -r rm
BACKUPS_COUNT=$(ls -1 backup_*.sql.gz 2>/dev/null | wc -l)
echo "Backups totales: $BACKUPS_COUNT"
echo ""
echo "✨ Proceso completado!"
